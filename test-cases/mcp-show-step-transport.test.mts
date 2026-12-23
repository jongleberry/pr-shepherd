import { describe, expect, it } from "vitest";
import {
  applyFixture,
  loadFixture,
  registerHarnessBefore,
} from "../test-helpers/test-cases/harness.mts";
import { createPrShepherdMcpServer } from "../src/mcp/server.mts";

registerHarnessBefore();

interface ToolResponse {
  content: { text: string }[];
  structuredContent: { action: string; instructions: string[]; showStep?: string };
}

describe("MCP iterate with transport: rest", () => {
  // The server formats after the request's transport scope has ended, so a step built while
  // formatting would lose the flag (issue 1015).
  it("keeps --transport rest in an escalation's show command, in both channels", async () => {
    applyFixture(loadFixture("31-escalate-triage-thrash"), "rest");
    const server = createPrShepherdMcpServer() as unknown as {
      _registeredTools: Record<string, { handler: (input: unknown) => Promise<ToolResponse> }>;
    };

    const { content, structuredContent } = await server._registeredTools["iterate"]!.handler({
      pr: "owner/repo#42",
      transport: "rest",
    });

    expect(structuredContent.action).toBe("escalate");
    const step = structuredContent.instructions[0]!;
    expect(step).toMatch(/pr-shepherd show \S+ --ids rest-thread-\d+ --transport rest`/);
    expect(content[0]!.text).toContain(`1. ${step}`);
    expect(structuredContent).not.toHaveProperty("showStep");
  });
});
