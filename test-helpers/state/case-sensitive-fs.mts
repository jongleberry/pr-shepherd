import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** A case-insensitive filesystem (the macOS default) cannot hold two casings of one folder. */
export const caseSensitiveFs = (() => {
  const probe = mkdtempSync(join(tmpdir(), "shepherd-case-probe-"));
  writeFileSync(join(probe, "Probe"), "");
  const sensitive = !existsSync(join(probe, "probe"));
  rmSync(probe, { recursive: true, force: true });
  return sensitive;
})();
