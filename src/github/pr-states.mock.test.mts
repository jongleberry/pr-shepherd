import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./client.mts", () => ({ graphql: vi.fn() }));
vi.mock("./rest-http.mts", () => ({ rest: vi.fn() }));

import { graphql } from "./client.mts";
import { GitHubRequestError } from "./errors.mts";
import { readPrStates, type PrRef } from "./pr-states.mts";
import { rest } from "./rest-http.mts";
import { runWithGithubTransport } from "./transport.mts";

const ref = (owner: string, repo: string, pr: number): PrRef => ({ owner, repo, pr });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("readPrStates", () => {
  it("reads nothing for no PRs", async () => {
    expect(await readPrStates([])).toEqual(new Map());
    expect(graphql).not.toHaveBeenCalled();
  });

  it("reads each repository in one query bound to its owner and name, leaving unreadable PRs out", async () => {
    vi.mocked(graphql)
      .mockResolvedValueOnce({
        data: { repository: { s0: { state: "MERGED" }, s1: { state: "OPEN" }, s2: null } },
      } as never)
      .mockResolvedValueOnce({ data: { repository: null } } as never)
      .mockResolvedValueOnce({
        data: { repository: { s0: { state: "SOMETHING" } } },
      } as never);
    const refs = [
      ref("Acme", "Widgets", 1),
      ref("acme", "widgets", 2),
      ref("acme", "widgets", 3),
      ref("hidden", "repo", 4),
      ref("acme", "odd", 5),
    ];
    const states = await runWithGithubTransport("graphql", () => readPrStates(refs));
    expect(graphql).toHaveBeenCalledTimes(3);
    const [query, vars, options] = vi.mocked(graphql).mock.calls[0]!;
    expect(query).toContain("repository(owner: $owner, name: $name)");
    expect(query).toContain("s2: pullRequest(number: $p2)");
    expect(vars).toEqual({ owner: "Acme", name: "Widgets", p0: 1, p1: 2, p2: 3 });
    expect(options).toEqual({ allowPartialData: true });
    expect(vi.mocked(graphql).mock.calls[1]![1]).toMatchObject({ owner: "hidden", name: "repo" });
    expect(states).toEqual(
      new Map([
        ["acme/widgets#1", "MERGED"],
        ["acme/widgets#2", "OPEN"],
      ]),
    );
  });

  it("splits a long repository into several queries", async () => {
    vi.mocked(graphql).mockResolvedValue({ data: {} } as never);
    const refs = Array.from({ length: 85 }, (_, index) => ref("acme", "widgets", index + 1));
    await runWithGithubTransport("graphql", () => readPrStates(refs));
    expect(graphql).toHaveBeenCalledTimes(3);
  });

  it("reads each PR with REST when the transport is REST, treating a merge date as merged", async () => {
    vi.mocked(rest).mockImplementation(async (_method, path) => {
      if (path.endsWith("/pulls/1")) return { state: "closed", merged_at: "2026-01-01T00:00:00Z" };
      if (path.endsWith("/pulls/2")) return { state: "closed", merged_at: null };
      if (path.endsWith("/pulls/3")) return { state: "open" };
      if (path.endsWith("/pulls/4")) return { state: "weird" };
      if (path.endsWith("/pulls/5")) {
        throw new GitHubRequestError("not found", { status: 404 });
      }
      throw new GitHubRequestError("forbidden", { status: 403 });
    });
    const refs = [1, 2, 3, 4, 5, 6].map((pr) => ref("acme", "widgets", pr));
    const states = await runWithGithubTransport("rest", () => readPrStates(refs));
    expect(graphql).not.toHaveBeenCalled();
    expect(vi.mocked(rest).mock.calls[0]).toEqual(["GET", "/repos/acme/widgets/pulls/1"]);
    expect(states).toEqual(
      new Map([
        ["acme/widgets#1", "MERGED"],
        ["acme/widgets#2", "CLOSED"],
        ["acme/widgets#3", "OPEN"],
      ]),
    );
  });

  it("answers a REST pull with no state field as unknown", async () => {
    vi.mocked(rest).mockResolvedValue({});
    const states = await runWithGithubTransport("rest", () =>
      readPrStates([ref("acme", "widgets", 1)]),
    );
    expect(states.size).toBe(0);
  });

  it.each([
    ["a bad token", new GitHubRequestError("bad credentials", { status: 401 })],
    ["a rate limit", new GitHubRequestError("slow down", { status: 429, retryAfterSeconds: 30 })],
    [
      "a 403 rate limit",
      new GitHubRequestError("API rate limit exceeded", {
        status: 403,
        responseMessage: "API rate limit exceeded",
      }),
    ],
    ["a server error", new GitHubRequestError("bad gateway", { status: 502 })],
    ["a network failure", new Error("socket hang up")],
  ])("fails the read on %s instead of reporting every PR unknown", async (_name, error) => {
    vi.mocked(rest).mockRejectedValue(error);
    await expect(
      runWithGithubTransport("rest", () => readPrStates([ref("acme", "widgets", 1)])),
    ).rejects.toBe(error);
  });
});
