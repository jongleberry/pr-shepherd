import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./github/review-items.mts", () => ({ fetchReviewItems: vi.fn() }));

import { createPrShepherd, PrShepherdValidationError } from "./api.mts";
import { fetchReviewItems } from "./github/review-items.mts";
import { createPrShepherdMcpServer } from "./mcp/server.mts";

const mockFetch = vi.mocked(fetchReviewItems);
const COMMENT = {
  type: "comment" as const,
  id: "IC_1",
  author: "alice",
  authorType: "User" as const,
  url: "https://example/1",
  body: "full body",
};

describe("show API and MCP tool", () => {
  beforeEach(() => {
    mockFetch.mockReset();
    mockFetch.mockResolvedValue([COMMENT, null]);
  });

  it("reads the named repository and reports the missing ID", async () => {
    const result = await createPrShepherd().show({ pr: "acme/widgets#3", ids: ["IC_1", "gone"] });

    expect(mockFetch).toHaveBeenCalledWith(3, { owner: "acme", name: "widgets" }, ["IC_1", "gone"]);
    expect(result).toEqual({
      pr: 3,
      repo: "acme/widgets",
      items: [COMMENT],
      notFound: ["gone"],
    });
  });

  it("surfaces the same items in both MCP channels", async () => {
    const server = createPrShepherdMcpServer() as unknown as {
      _registeredTools: Record<
        string,
        {
          handler: (input: unknown) => Promise<{
            content: { text: string }[];
            structuredContent: unknown;
          }>;
        }
      >;
    };
    const response = await server._registeredTools["show"]!.handler({
      pr: "acme/widgets#3",
      ids: ["IC_1", "gone"],
    });

    expect(response.structuredContent).toMatchObject({ items: [COMMENT], notFound: ["gone"] });
    expect(response.content[0]!.text).toContain("> full body");
    expect(response.content[0]!.text).toContain("- `gone`");
  });

  it.each([
    ["no input", undefined],
    ["no ids", { pr: "acme/widgets#3" }],
    ["an empty list", { pr: "acme/widgets#3", ids: [] }],
    ["an empty ID", { pr: "acme/widgets#3", ids: [""] }],
    ["too many IDs", { pr: "acme/widgets#3", ids: Array.from({ length: 101 }, (_, i) => `I${i}`) }],
    ["a bad PR", { pr: "nope", ids: ["IC_1"] }],
  ])("rejects %s before reading GitHub", (_label, input) => {
    expect(() => createPrShepherd().show(input as never)).toThrow(PrShepherdValidationError);
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
