import { assertValidStackHeads } from "./merge-request-stack-heads.mts";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { link, mkdir, rename, unlink, writeFile } from "./guarded-fs.mts";
import { dirname } from "node:path";
import { resolvePrStatePath } from "./base.mts";
import type { RestMergeOptions, RestMergeResponse } from "../github/rest-merge.mts";
import {
  restMergeStackGuardKey,
  validateRestMergeStackGuard,
} from "../github/rest-merge-stack-guard.mts";

export interface MergeRequestRecord {
  version: 1;
  options: RestMergeOptions;
  startedAtUnix: number;
  /** The second just before the submit PUT that GitHub answered `enqueued`; an acknowledged removal must be later. */
  submittedAtUnix?: number;
  uuid?: string;
  response?: RestMergeResponse;
  uncertain?: true;
  /** A `default` request whose asynchronous status read was refused and could not be routed. */
  statusUnreadable?: true;
  /** The synchronous fallback was sent for this request; its outcome is not yet confirmed. */
  syncMergeSent?: true;
  /** The UUID of the unreadable `default` request this one superseded; it may still execute. */
  supersededUuid?: string;
  /** Identifies the one consumable source of a permanently recorded successor. */
  replacementToken?: string;
  /** Unique per fresh claim, so a successor never shares a generation with the request it replaced. */
  claimId?: string;
  /** Changes on every readable status write, so an older refused read can tell it was overtaken. */
  statusRevision?: string;
  /**
   * Native-stack layer heads validated at submission, kept whether or not the caller passed an
   * `expectedStack`, so every pending resume can tell whether a lower layer has since moved.
   */
  stackHeads?: Array<{ pr: number; headRefOid: string }>;
}
type Key = { owner: string; repo: string; pr: number };
export const mergeRequestPath = (key: Key) => resolvePrStatePath(key, "merge-async.json");
export const mergeRequestGeneration = (record: MergeRequestRecord) =>
  createHash("sha256")
    .update(
      JSON.stringify([
        record.options.requireSha,
        record.options.mergeAction,
        record.options.mergeMethod,
        record.startedAtUnix,
        record.replacementToken,
        ...(record.options.expectedStack
          ? [restMergeStackGuardKey(record.options.expectedStack)]
          : []),
        ...(record.claimId ? [{ claimId: record.claimId }] : []),
      ]),
    )
    .digest("hex")
    .slice(0, 24);
export const mergeRequestStatusPath = (key: Key, record: MergeRequestRecord) =>
  resolvePrStatePath(key, `merge-async-status-${mergeRequestGeneration(record)}.json`);

export async function readMergeRequest(key: Key): Promise<MergeRequestRecord | null> {
  let raw: string;
  try {
    raw = await readFile(mergeRequestPath(key), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  const record = parseMergeRequest(raw);
  try {
    const status = parseMergeRequest(await readFile(mergeRequestStatusPath(key, record), "utf8"));
    if (mergeRequestGeneration(status) !== mergeRequestGeneration(record))
      throw new Error("Asynchronous merge status does not match its persisted intent");
    return status;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return record;
    throw error;
  }
}

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function parseMergeRequest(raw: string): MergeRequestRecord {
  const record = JSON.parse(raw) as MergeRequestRecord;
  if (
    record?.version !== 1 ||
    !/^[0-9a-f]{40}$/.test(record.options?.requireSha ?? "") ||
    !["direct_merge", "merge_queue", "default"].includes(record.options.mergeAction) ||
    !Number.isSafeInteger(record.startedAtUnix) ||
    (record.submittedAtUnix !== undefined && !Number.isSafeInteger(record.submittedAtUnix)) ||
    (record.uuid !== undefined && !/^[0-9a-f-]{36}$/i.test(record.uuid)) ||
    (record.supersededUuid !== undefined && !/^[0-9a-f-]{36}$/i.test(record.supersededUuid)) ||
    [record.replacementToken, record.claimId, record.statusRevision].some(
      (token) => token !== undefined && !UUID_V4.test(token),
    )
  ) {
    throw new Error(
      "Invalid asynchronous merge state; outcome must be reconciled before another request",
    );
  }
  assertValidStackHeads(record.stackHeads);
  if (record.options.expectedStack !== undefined) {
    validateRestMergeStackGuard(record.options.expectedStack);
    if (record.options.expectedStack.prefix.at(-1)?.headRefOid !== record.options.requireSha)
      throw new Error(
        "Invalid asynchronous merge state: expectedStack head differs from guarded SHA",
      );
  }
  return record;
}

/** Persist intent exclusively before contacting GitHub; another process cannot submit it twice. */
export async function claimMergeRequest(key: Key, record: MergeRequestRecord): Promise<boolean> {
  await mkdir(dirname(mergeRequestPath(key)), { recursive: true });
  try {
    await writeFile(mergeRequestPath(key), `${JSON.stringify(record)}\n`, { flag: "wx" });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  }
}

/**
 * Consume one durable successor of a failed request, an enqueue guarded by an older head, or an
 * enqueue whose queue removal the caller acknowledged (`removalAcknowledged`).
 */
export async function replaceFailedMergeRequest(
  key: Key,
  previous: MergeRequestRecord,
  next: MergeRequestRecord,
  removalAcknowledged = false,
): Promise<boolean> {
  if (
    previous.uncertain ||
    (previous.response?.status !== "failed" &&
      !(
        previous.response?.status === "enqueued" &&
        (removalAcknowledged || previous.options.requireSha !== next.options.requireSha)
      ))
  )
    return false;
  const stem = resolvePrStatePath(key, `merge-async-successor-${mergeRequestGeneration(previous)}`);
  const candidate = { ...next, replacementToken: randomUUID() };
  const source = `${stem}-${candidate.replacementToken}.json`;
  let created = false;
  let published = false;
  try {
    await writeFile(source, `${JSON.stringify(candidate)}\n`, { flag: "wx" });
    created = true;
    if (JSON.stringify(await readMergeRequest(key)) !== JSON.stringify(previous)) return false;
    let persisted: MergeRequestRecord = candidate;
    try {
      // Publish only complete bytes. This permanent marker must never be consumed or rewritten.
      await link(source, `${stem}.json`);
      published = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      persisted = parseMergeRequest(await readFile(`${stem}.json`, "utf8"));
      if (!persisted.replacementToken)
        throw new Error("Merge successor has no recovery token; reconcile its outcome");
      if (
        persisted.options.requireSha !== next.options.requireSha ||
        persisted.options.mergeAction !== next.options.mergeAction ||
        persisted.options.mergeMethod !== next.options.mergeMethod ||
        restMergeStackGuardKey(persisted.options.expectedStack) !==
          restMergeStackGuardKey(next.options.expectedStack)
      )
        return false;
    }
    if (JSON.stringify(await readMergeRequest(key)) !== JSON.stringify(previous)) return false;
    try {
      // Never recreate this source: its absence means another caller already consumed the intent.
      await rename(`${stem}-${persisted.replacementToken}.json`, mergeRequestPath(key));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw error;
    }
    return true;
  } finally {
    if (created && !published) await unlink(source).catch(() => {});
  }
}

export async function writeMergeRequest(key: Key, record: MergeRequestRecord): Promise<void> {
  await writeRecord(mergeRequestPath(key), record);
}

/** A delayed status poll can update only its own intent, never a later main request. */
export async function writeMergeRequestStatus(key: Key, record: MergeRequestRecord): Promise<void> {
  await writeRecord(mergeRequestStatusPath(key, record), record);
}

async function writeRecord(destination: string, record: MergeRequestRecord): Promise<void> {
  const temporary = `${destination}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, `${JSON.stringify(record)}\n`);
    await rename(temporary, destination);
  } finally {
    await unlink(temporary).catch(() => {});
  }
}
