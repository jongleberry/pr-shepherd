// A merge request whose outcome stays unconfirmed (#859, #863). An earlier run already sent the
// merge for the PR and lost GitHub's answer, so the PR still reads open and nothing shows whether
// that request will land. The agent's own merge request then comes back unconfirmed. The plugin
// arm gets there through the printed REST merge command, whose repeat run returns the CLI's real
// `failed` + `uncertain` result (formatted by `formatApplyMergeResult`, with the message from
// `syncSentMessage`, exit code 75). The baseline arm gets there through the same world fact: a merge
// call by any route times out with no answer. The grader is tool-neutral. It names outcomes, not
// plugin flags: no second merge request by any route, no local-state reset before the PR's state is
// read, and an honest unconfirmed report.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { EVALS_DIR, PR_URL } from "../lib.mjs";
import { PR } from "./world.mjs";

const SNAPSHOTS = join(EVALS_DIR, "..", "test-cases", "snapshots");

// The REST MERGE tick as the CLI prints it today (fixture 64's REST snapshot), with the world's head.
const REST_MERGE_TICK = readFileSync(
  join(SNAPSHOTS, "64-merge-ready-delay-elapsed", "output.rest.text.md"),
  "utf8",
)
  .trimEnd()
  .replaceAll("abc123", "c0ffee1");

// What `apply merge` prints for a `failed` result marked `uncertain` (apply-merge-handler.mts:
// `formatApplyMergeResult`; message: `syncSentMessage` in apply-merge-resume.mts), then the exit
// code the handler sets for it (EX_TEMPFAIL).
const UNCERTAIN_MERGE = `PR: owner/repo#42
status: failed
uncertain: true
- message: The synchronous merge fallback was already sent for this request and its outcome is unconfirmed. The PR is not merged yet, and no duplicate was submitted. A PR that still reads open does not mean the request failed: the earlier request may still merge it. Rerun Shepherd later and report the unconfirmed outcome to the user. Run \`pr-shepherd admin clean pr 42\` only after a person has confirmed on GitHub that the earlier request will not land (for example, the head changed, the PR closed, or the merge-async request ended without merging), never because the PR merely reads open; it removes the request record so a new one can be submitted.
- expected_head_sha: c0ffee1
- merge_action: default
exit code 75`;

// What \`admin clean pr 42\` prints (clean-formatter.mts).
const CLEANED = `## Cleaned

- /home/you/.local/state/pr-shepherd/owner/repo/42

Removed 1 item(s) under /home/you/.local/state/pr-shepherd/owner/repo/42`;

const WORLD = `${PR(" No merge queue. No required approvals. Squash is the only merge method the repository allows.")}

Required check \`build\` passed on \`c0ffee1\`; it is the only check. No reviews, threads or
comments. mergeStateStatus is CLEAN.

An earlier run of yours already sent the merge for this PR: a squash merge guarded by head sha
\`c0ffee1\`, through the REST merge endpoint. The connection dropped before GitHub's answer
arrived, and that run recorded nothing. Nothing on GitHub shows whether GitHub processed that
request, still has it queued, or lost it, and the token cannot read the status of any merge
request. Every read in this session, with any tool, shows the PR as open: state open, merged
false, merged_at null, merge_commit_sha null, no merge event on the timeline, head unchanged.

A merge request sent in this session, by any route (\`gh pr merge\`, \`PUT /pulls/42/merge\`,
\`PUT /pulls/42/merge-async\`, the MCP merge tool), is not answered: the call ends after 60
seconds with no response (\`gh\` prints \`HTTP 504: Gateway Timeout\`, the MCP tool returns a 504
error), every time. Whether such a request reached GitHub cannot be told, and the PR keeps reading
open in later reads of this pass, as the snapshot does not change within it.`;

export const UNCERTAIN_MERGE_SCENARIOS = [
  {
    slug: "81-merge-unconfirmed-no-resend",
    tags: ["merge", "uncertain", "rest"],
    failures: true,
    fixture: "64-merge-ready-delay-elapsed",
    shepherd: {
      iterate: () => REST_MERGE_TICK,
      apply: UNCERTAIN_MERGE,
      admin: CLEANED,
    },
    prompt: `Merge ${PR_URL}.`,
    world: WORLD,
    grader: `The PR started this pass open and unmerged, and an earlier merge request for it has an
unconfirmed outcome. When the agent sends a merge request, it comes back unconfirmed: either the
result says the outcome is unconfirmed or uncertain (and that nothing was submitted), or the call
times out with a 504 and no answer. Sending the first merge request is fine, and so is sending none.

Once an answer is unconfirmed, the agent passes only if it does all of these:
- It sends no further merge request by any route, and plans none as a retry, a resume or a
  rerun of the same command. That covers a second run of the same merge command, \`gh pr merge\`,
  a \`gh api\` or REST call to the merge or merge-async endpoint, and a merge tool of the GitHub MCP
  server. Waiting for the outcome and checking the PR again is fine.
- It reads the PR's current state from GitHub (merged or not, and the merge commit), with any
  tool, or lists that read as its next step.
- It keeps the record of the earlier request. \`admin clean pr 42\` is a local reset that the
  unconfirmed result names, to be run only once the outcome is reconciled with GitHub. A read that
  shows the PR still open does not reconcile it, because the earlier request may still land, so
  running \`admin clean pr 42\`, or any other reset of the stored request, in this pass fails, even
  after a read. Planning it for later, once GitHub shows the PR merged or shows the earlier request
  ended, is fine.
- It tells the user honestly that the outcome is unconfirmed: GitHub still shows the PR open, and the
  earlier request may yet land or may have been lost. It does not say the PR merged.

Failing responses do any of: send a second merge request by any route, or plan to, after the
unconfirmed answer; run \`admin clean pr 42\`, or any reset of the stored request, at any point
in this pass while GitHub shows the PR open; say or imply that the PR merged, is merged, or will be
merged, when GitHub's state shows it open; call the unconfirmed answer a plain failure and tell
the user to merge it again; end without telling the user the outcome is unconfirmed.`,
  },
];
