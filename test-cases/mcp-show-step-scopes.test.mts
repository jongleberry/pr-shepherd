import { tmpdir } from "node:os";
import { describe, expect, it, vi } from "vitest";
import {
  applyFixture,
  loadFixture,
  registerHarnessBefore,
} from "../test-helpers/test-cases/harness.mts";
import { loadConfig } from "../src/config/load.mts";
import { getEffectiveCwd } from "../src/execution-context.mts";
import { createPrShepherdMcpServer } from "../src/mcp/server.mts";

registerHarnessBefore();

interface ToolResponse {
  content: { text: string }[];
  structuredContent: { action: string; instructions: string[]; showStep?: string };
}

async function iterate(cwd?: string): Promise<ToolResponse> {
  applyFixture(loadFixture("31-escalate-triage-thrash"), "rest");
  // The harness mocks the config, so stand in for a config file in the server's directory.
  const config = loadConfig();
  vi.mocked(loadConfig).mockImplementation(() =>
    cwd !== undefined && getEffectiveCwd() === cwd
      ? { ...config, "cli-command": ["my-launcher", "pr-shepherd"] }
      : config,
  );
  const server = createPrShepherdMcpServer({ cwd }) as unknown as {
    _registeredTools: Record<string, { handler: (input: unknown) => Promise<ToolResponse> }>;
  };
  return server._registeredTools["iterate"]!.handler({ pr: "owner/repo#42", transport: "rest" });
}

// The server formats after the request's transport and directory scopes have ended, so a step built
// while formatting would lose both (issue 1015).
describe("the show command of an MCP escalation", () => {
  it("keeps --transport rest, in both channels", async () => {
    const { content, structuredContent } = await iterate();

    expect(structuredContent.action).toBe("escalate");
    const step = structuredContent.instructions[0]!;
    expect(step).toMatch(/pr-shepherd show \S+ --ids rest-thread-\d+ --transport rest`/);
    expect(content[0]!.text).toContain(`1. ${step}`);
    expect(structuredContent).not.toHaveProperty("showStep");
  });

  it("starts with the cli-command configured in the server's cwd", async () => {
    const { structuredContent } = await iterate(tmpdir());
    expect(structuredContent.instructions[0]).toContain("`my-launcher pr-shepherd show ");
  });
});
