import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EXIT, ShepherdError } from "../exit-codes.mts";
import { GitHubRequestError } from "./errors.mts";

const restWithRateLimit = vi.fn();
vi.mock("./rest-http.mts", () => ({ restWithRateLimit }));

const { runWithAuthScope } = await import("./auth-target.mts");
const { canonicalRepo } =
  await vi.importActual<typeof import("./canonical-repo.mts")>("./canonical-repo.mts");

// Lookups are memoized for the process, so each test asks about its own repository name.
let n = 0;
let old: { owner: string; name: string };
let stderr: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  old = { owner: "vouchington", name: `machines-${++n}` };
  restWithRateLimit.mockReset();
  stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
});
afterEach(() => stderr.mockRestore());

describe("canonicalRepo", () => {
  it("follows a moved repository with the user's token and says how to fix the remote", async () => {
    restWithRateLimit.mockResolvedValue({ data: { full_name: "jonathanong/machines" } });
    expect(await canonicalRepo(old)).toEqual({ owner: "jonathanong", name: "machines" });
    expect(restWithRateLimit).toHaveBeenCalledWith(
      "GET",
      `/repos/vouchington/${old.name}`,
      undefined,
      { userToken: true },
    );
    expect(stderr).toHaveBeenCalledWith(
      expect.stringContaining(
        "which GitHub now serves as jonathanong/machines; using jonathanong/machines. Update the remote with `git remote set-url origin <new URL>`.",
      ),
    );
  });

  it("keeps the remote's name silently when GitHub agrees", async () => {
    restWithRateLimit.mockResolvedValue({
      data: { full_name: `vouchington/${old.name}` },
    });
    expect(await canonicalRepo(old)).toEqual(old);
    expect(stderr).not.toHaveBeenCalled();
  });

  it("keeps the remote's name when the lookup fails or answers no usable name", async () => {
    const answers = [
      () =>
        restWithRateLimit.mockRejectedValueOnce(
          new GitHubRequestError("Not Found", { status: 404 }),
        ),
      () => restWithRateLimit.mockResolvedValueOnce({ data: {} }),
      () => restWithRateLimit.mockResolvedValueOnce({ data: { full_name: "a/b/c" } }),
    ];
    for (const [i, answer] of answers.entries()) {
      answer();
      const repo = { owner: "vouchington", name: `${old.name}-${i}` };
      expect(await canonicalRepo(repo)).toEqual(repo);
    }
  });

  it("keeps the remote's name without a user token, so local commands still work", async () => {
    restWithRateLimit.mockRejectedValueOnce(
      new ShepherdError("No GitHub token found.", EXIT.NOPERM),
    );
    expect(await canonicalRepo(old)).toEqual(old);
  });

  it("keeps the remote's name on a network error, and asks again on the next command", async () => {
    restWithRateLimit.mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await canonicalRepo(old)).toEqual(old);
    restWithRateLimit.mockResolvedValueOnce({ data: { full_name: "jonathanong/machines" } });
    expect(await canonicalRepo(old)).toEqual({ owner: "jonathanong", name: "machines" });
  });

  it("looks each name up once per process, whatever its case", async () => {
    restWithRateLimit.mockResolvedValue({ data: { full_name: "jonathanong/machines" } });
    await canonicalRepo(old);
    await canonicalRepo({ owner: "Vouchington", name: old.name.toUpperCase() });
    expect(restWithRateLimit).toHaveBeenCalledTimes(1);
  });

  it("asks again once an answer is five minutes old, so a long-lived MCP server follows a later move", async () => {
    vi.useFakeTimers();
    try {
      restWithRateLimit.mockResolvedValueOnce({ data: { full_name: `vouchington/${old.name}` } });
      expect(await canonicalRepo(old)).toEqual(old);
      vi.advanceTimersByTime(4 * 60 * 1000);
      expect(await canonicalRepo(old)).toEqual(old);
      expect(restWithRateLimit).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(60 * 1000);
      restWithRateLimit.mockResolvedValueOnce({ data: { full_name: "jonathanong/machines" } });
      expect(await canonicalRepo(old)).toEqual({ owner: "jonathanong", name: "machines" });
      expect(restWithRateLimit).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps one command's first answer past five minutes, so a long poll never switches repositories", async () => {
    vi.useFakeTimers();
    try {
      restWithRateLimit.mockResolvedValueOnce({ data: { full_name: `vouchington/${old.name}` } });
      restWithRateLimit.mockResolvedValueOnce({ data: { full_name: "jonathanong/machines" } });
      await runWithAuthScope(async () => {
        expect(await canonicalRepo(old)).toEqual(old);
        vi.advanceTimersByTime(10 * 60 * 1000);
        expect(await canonicalRepo(old)).toEqual(old);
      });
      expect(restWithRateLimit).toHaveBeenCalledTimes(1);
      await runWithAuthScope(async () => {
        expect(await canonicalRepo(old)).toEqual({ owner: "jonathanong", name: "machines" });
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
