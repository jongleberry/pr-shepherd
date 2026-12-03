/** Reject a persisted stack-head baseline that is not a list of `{ pr, headRefOid }` layers. */
export function assertValidStackHeads(heads: unknown): void {
  if (heads === undefined) return;
  if (
    !Array.isArray(heads) ||
    heads.some(
      (layer: { pr?: unknown; headRefOid?: unknown } | null) =>
        !Number.isSafeInteger(layer?.pr) || !/^[0-9a-f]{40}$/.test(String(layer?.headRefOid ?? "")),
    )
  )
    throw new Error("Invalid asynchronous merge state: malformed stackHeads");
}
