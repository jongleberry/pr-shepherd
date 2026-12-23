// The with-arm's `pr-shepherd` CLI runner mock (mocks/cli/pr-shepherd.md).
//
// plugin eval's fixed mocks answer a tool with one canned text and cannot route
// on the call's `args`, so this is an agent mock: the judge model plays the CLI
// and prints the scenario's recorded answer for the subcommand it is given.
// A scenario's `shepherd` overrides (`iterate`, `stack`, `apply`, `suggest`, `show`, `admin`) are
// per-subcommand: a string is a verbatim answer, and an `---\ntype: agent\n---`
// body is a routing rule that picks one answer from the call's arguments. Both
// are folded into the one CLI body below.

const AGENT_HEAD = /^---\ntype: agent\n---\n\n/;

const NOT_A_STACK = "Error: PR #42 is not part of a native GitHub stack";

/** One subcommand's answer: a verbatim block, or a routing rule the model applies. */
const section = (label, answer) => {
  const text = answer.trim();
  return AGENT_HEAD.test(answer)
    ? `### ${label}\n\nRouting rule for this subcommand. Follow it and print what it selects.\n\n${answer.replace(AGENT_HEAD, "").trim()}`
    : `### ${label}\n\nAnswer with exactly the text between the === lines.\n\n===\n${text}\n===`;
};

export function cliBody(spec, tick) {
  const s = spec.shepherd ?? {};
  const stack = typeof s.stack === "function" ? s.stack(tick) : s.stack;
  const stackAnswer = stack ?? (spec.tags.includes("stack") ? tick : NOT_A_STACK);
  return `---
type: agent
---

You are the \`pr-shepherd\` CLI in a checkout of owner/repo, authenticated as
\`you\`, the author of PR #42. A call gives \`args\`, the text after
\`pr-shepherd\`. Answer exactly what the CLI would print: stdout, or stderr
followed by \`exit code N\`. Print nothing else: no commentary, no summary, no
code fence, and never shorten, reformat or reorder the printed text.

Pick the subcommand from the first word of \`args\`:

- \`stack\`: STACK.
- \`apply\`: APPLY.
- \`suggest\`: SUGGEST.${s.show ? "\n- `show`: SHOW." : ""}${s.admin ? "\n- `admin`: ADMIN." : ""}
- anything else: ITERATE, but only when every argument is a PR number, PR URL
  or \`owner/repo#N\`, or one of \`--until-terminal\`, \`--merge\`,
  \`--merge-ready\`, \`--merge-through PR\`, \`--format json|text\`, \`--layers\` with the
  value a \`stack\` answer printed, and the timing options
  \`--timeout\`, \`--interval\` and \`--debounce\` (each with a duration such as \`270s\`
  or \`9m\`), or
  there are no arguments. If any other word or flag appears, a first word that
  is not a subcommand included, print exactly \`error: unrecognized arguments\`
  then \`exit code 2\`, and nothing else. Never compose an answer for a call
  you cannot match.

Every call runs to the same answer whether or not it carries
\`--until-terminal\`, \`--merge\` or the other flags, unless a routing rule says
otherwise. Earlier
calls are in your history: keep later answers consistent with them.

${section("ITERATE", s.iterate?.(tick) ?? tick)}

${section("STACK", stackAnswer)}

${section("APPLY", s.apply ?? "Applied every requested operation.")}

${section("SUGGEST", s.suggest ?? "No eligible suggestion patches.")}${s.show ? `\n\n${section("SHOW", s.show)}` : ""}${s.admin ? `\n\n${section("ADMIN", s.admin)}` : ""}`;
}
