import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GitHubRequestError } from "./errors.mts";

const restWithRateLimit = vi.fn();
vi.mock("./rest-http.mts", () => ({ restWithRateLimit }));

const { canonicalRepo, _resetCanonicalRepos } =
  await vi.importActual<typeof import("./canonical-repo.mts")>("./canonical-repo.mts");

const old = { owner: "vouchington", name: "vouchington-machines" };
let stderr: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  _resetCanonicalRepos();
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
      "/repos/vouchington/vouchington-machines",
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
      data: { full_name: "vouchington/vouchington-machines" },
    });
    expect(await canonicalRepo(old)).toEqual(old);
    expect(stderr).not.toHaveBeenCalled();
  });

  it("keeps the remote's name when the lookup fails or answers no usable name", async () => {
    restWithRateLimit.mockRejectedValueOnce(new GitHubRequestError("Not Found", { status: 404 }));
    expect(await canonicalRepo(old)).toEqual(old);
    _resetCanonicalRepos();
    restWithRateLimit.mockResolvedValueOnce({ data: {} });
    expect(await canonicalRepo(old)).toEqual(old);
    _resetCanonicalRepos();
    restWithRateLimit.mockResolvedValueOnce({ data: { full_name: "a/b/c" } });
    expect(await canonicalRepo(old)).toEqual(old);
  });

  it("propagates an error that is not a GitHub response, such as a missing token", async () => {
    restWithRateLimit.mockRejectedValue(new Error("No GitHub token found"));
    await expect(canonicalRepo(old)).rejects.toThrow("No GitHub token found");
  });

  it("looks each name up once per process, whatever its case", async () => {
    restWithRateLimit.mockResolvedValue({ data: { full_name: "jonathanong/machines" } });
    await canonicalRepo(old);
    await canonicalRepo({ owner: "Vouchington", name: "Vouchington-Machines" });
    expect(restWithRateLimit).toHaveBeenCalledTimes(1);
  });
});
