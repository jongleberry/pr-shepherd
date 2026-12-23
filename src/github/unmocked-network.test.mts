import { expect, it } from "vitest";
import { githubFetch } from "./github-fetch.mts";

// Guards `test-helpers/state-dir.setup.mts`: a request no test stubbed must not leave the machine.
it("fails an unstubbed GitHub request instead of sending it", async () => {
  await expect(githubFetch("https://api.github.com/rate_limit")).rejects.toThrow(
    "Unmocked network request in a test: https://api.github.com/rate_limit",
  );
});
