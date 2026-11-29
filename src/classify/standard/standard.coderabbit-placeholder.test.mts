import { describe, expect, it } from "vitest";
import { fixture, matches, variant } from "../../../test-helpers/standard-rule-variants.mts";

describe("CodeRabbit in-progress placeholder", () => {
  it("minimizes the in-progress placeholder with the loading animation, with or without the stack entry", () => {
    for (const name of [
      "coderabbit-progress-placeholder-loading-gif",
      "coderabbit-progress-placeholder-loading-gif-no-stack-entry",
    ]) {
      expect(matches(fixture(name), fixture(name).body)).toEqual(["coderabbit-notices"]);
    }
  });

  it("keeps prose in the placeholder's plain Review info block, and the placeholder edited into a walkthrough, visible", () => {
    const placeholder = fixture("coderabbit-progress-placeholder-loading-gif");
    const prose = variant(
      placeholder.body,
      "- **Review profile**: CHILL\n",
      "- **Review profile**: CHILL\nThe auth check is bypassed here.\n",
    );
    const section = variant(placeholder.body, "**Commits**", "**Findings**");
    expect(matches(placeholder, prose)).toEqual([]);
    expect(matches(placeholder, section)).toEqual([]);
    const edited = variant(
      placeholder.body,
      /<!-- This is an auto-generated comment: review in progress by coderabbit.ai -->[\s\S]*<!-- end of auto-generated comment: review in progress by coderabbit.ai -->/,
      "## Walkthrough\n\nThis PR changes the classifier.",
    );
    expect(matches(placeholder, edited)).toEqual([]);
  });
});
