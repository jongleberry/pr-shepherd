import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./client.mts", () => ({ graphql: vi.fn() }));
vi.mock("./rest-http.mts", () => ({ rest: vi.fn() }));

import { graphql } from "./client.mts";
import { prKey, readPrStates, type PrRef } from "./pr-states.mts";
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

  it("reads many PRs in one aliased GraphQL query and leaves unreadable ones out", async () => {
    vi.mocked(graphql).mockResolvedValue({
      data: {
        r0: { pullRequest: { state: "MERGED" } },
        r1: { pullRequest: { state: "OPEN" } },
        r2: null,
        r3: { pullRequest: null },
        r4: { pullRequest: { state: "SOMETHING" } },
      },
    } as never);
    const refs = [
      ref("Acme", "Widgets", 1),
      ref("acme", "gadgets", 2),
      ref("hidden", "repo", 3),
      ref("acme", "gone", 4),
      ref("acme", "odd", 5),
    ];
    const states = await runWithGithubTransport("graphql", () => readPrStates(refs));
    expect(graphql).toHaveBeenCalledOnce();
    const [query, vars, options] = vi.mocked(graphql).mock.calls[0]!;
    expect(query).toContain("r4: repository(owner: $o4, name: $n4)");
    expect(vars).toMatchObject({ o0: "Acme", n0: "Widgets", p0: 1, p4: 5 });
    expect(options).toEqual({ allowPartialData: true });
    expect(states).toEqual(
      new Map([
        [prKey(refs[0]!), "MERGED"],
        [prKey(refs[1]!), "OPEN"],
      ]),
    );
    expect(prKey(refs[0]!)).toBe("acme/widgets#1");
  });

  it("splits a long list into several queries", async () => {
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
      throw new Error("404");
    });
    const refs = [1, 2, 3, 4, 5].map((pr) => ref("acme", "widgets", pr));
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
});
