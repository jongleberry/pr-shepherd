import { describe, expect, it } from "vitest";
import { assertValidStackHeads } from "./merge-request-stack-heads.mts";

const sha = "a".repeat(40);

describe("assertValidStackHeads", () => {
  it("accepts an absent baseline and well-formed layers", () => {
    expect(() => assertValidStackHeads(undefined)).not.toThrow();
    expect(() => assertValidStackHeads([{ pr: 1, headRefOid: sha }])).not.toThrow();
  });

  it.each([
    ["a non-array", "x"],
    ["a null layer", [null]],
    ["a non-integer PR", [{ pr: 1.5, headRefOid: sha }]],
    ["a short SHA", [{ pr: 1, headRefOid: "abc" }]],
  ])("rejects %s", (_name, value) => {
    expect(() => assertValidStackHeads(value)).toThrow("malformed stackHeads");
  });
});
