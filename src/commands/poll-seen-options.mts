/**
 * Seen-state options for one poll tick. The loop can discard or refresh a tick's result, so
 * edited-comment markers are written only for the result it returns.
 */
export function pollTickSeenOptions(debounceSeconds: number, pastDebounce: boolean) {
  return { persistSeen: debounceSeconds === 0 || pastDebounce, deferEditedCommentMarkers: true };
}

/**
 * When a TRIAGE settle window that starts now ends. A bounded poll's `--timeout` covers the
 * debounce, so the window never runs past the poll deadline (pass `Infinity` for
 * `--until-terminal`). A window cut to nothing still runs the one tick that persists seen
 * markers, so that tick can start at the deadline, as the last WAIT tick can.
 */
export function debounceDeadline(debounceMs: number, pollStartedAt: number, timeoutMs: number) {
  return Math.min(Date.now() + debounceMs, pollStartedAt + timeoutMs);
}
