// Argument-dependent `stack` answers for scenarios 36 and 37 (stack #7, layers
// #40/#41/#42 or #41/#42/#43). They follow the real CLI: listed PRs are the only
// ones owned, a stack number owns every layer, and a merge covers the owned
// layers. So a call that claims too much gets the merge it would really emit,
// and one that leaves out a lower layer escalates.

/**
 * `formatApplyMergeResult` (src/cli/apply-merge-handler.mts), copied because CI generates this
 * suite without installing dependencies. src/cli/apply-merge-handler.eval-mock.test.mts fails when
 * the two drift.
 */
export const formatApplyMergeResult = (result) =>
  [
    `PR: ${result.repo}#${result.pr}`,
    `status: ${result.status}`,
    ...Object.entries(result.details)
      .filter(([, value]) => value !== undefined)
      .map(
        ([name, value]) =>
          `- ${name}: ${typeof value === "string" ? value : JSON.stringify(value)}`,
      ),
  ].join("\n");

/** What the real `apply merge` writes to stderr before exiting 69 on a refused readiness check (src/commands/rest-stack-merge-readiness.mts). */
const REFUSAL_PREFIX = "pr-shepherd: apply merge: ";

const RERUN = "rerun `pr-shepherd stack <PR> --merge` before applying this request";

const URL = (n) => `https://github.com/owner/repo/pull/${n}`;

/** The heads the stack scenarios' worlds give layers #40-#43, so a pinned command names the world's head. */
export const HEADS = { 40: "beef000", 41: "beef001", 42: "c0ffee1", 43: "beef003" };
const SHA = (n) => HEADS[n] ?? String(n).padStart(40, "0");

/** Rewrite a recorded tick's fixture heads to the world's: `[[fixture sha, world sha], ...]`. */
export const withHeads = (pairs) => (text) =>
  pairs.reduce((out, [from, to]) => out.replaceAll(from, to), text);

/** The 40-character head a fixture gives layer `n`: `n` repeated. */
export const fixtureHead = (n) => String(n).repeat(14).slice(0, 40);

/** The head branch a stack world names layer `n`: `layer-<n>`, as most stack worlds do. */
const defaultBranch = (n) => `layer-${n}`;

/** The head branches of worlds that number their layers `layer-1`, `layer-2`, ... (57, 58). */
export const positional = (layers) => (n) => `layer-${layers.indexOf(n) + 1}`;

/** The SHA-pinned `apply merge` the real CLI prints for the stack prefix through `top` (snapshots 97 and 184). */
const mergeCommand = (layers, top, branch = defaultBranch) => {
  const prefix = layers.slice(0, layers.indexOf(top) + 1).map((n, i) => ({
    pr: n,
    headRefName: branch(n),
    headRefOid: SHA(n),
    baseRefName: i === 0 ? "main" : branch(layers[i - 1]),
  }));
  return `pr-shepherd apply merge ${URL(top)} --require-sha ${SHA(top)} --merge-action direct_merge --method squash --expected-stack '${JSON.stringify({ number: 7, baseRefName: "main", prefix })}' --transport rest`;
};

/**
 * The `apply` answer for a scenario whose `stack` tick prints the SHA-pinned `apply merge`. Each
 * block is what the real command prints (`formatApplyMergeResult`) for the request on PR `pr`: a
 * stack prefix that merged, or, for a PR in `conflicts` (a map of PR number to GitHub's refusal),
 * the real `failed` result and its exit code 69 (EX_UNAVAILABLE). Other `apply` calls keep the
 * generic answer.
 */
export const mergeApply = (
  tops,
  { conflicts = {}, layers = undefined, branch = defaultBranch, needReceipts = false } = {},
) => {
  const answers = tops.map(({ pr, sha = SHA(pr) }) => {
    const refusal = conflicts[pr];
    const text = refusal
      ? `${formatApplyMergeResult({
          pr,
          repo: "owner/repo",
          status: "failed",
          details: {
            message: refusal,
            expected_head_sha: sha,
            merge_action: "direct_merge",
            merge_method: "squash",
          },
        })}\nexit code 69`
      : formatApplyMergeResult({
          pr,
          repo: "owner/repo",
          status: "merged",
          details: { message: "Pull request merged.", sha: `ba5e${pr}00` },
        });
    return `=== MERGE-${pr}\n${text}\n===`;
  });
  const names = layers
    ? layers.map((n, i) => `${branch(n)} on #${n} (base ${i === 0 ? "main" : branch(layers[i - 1])})`)
    : [];
  const checks = [
    ...(layers
      ? [
          `if the call's \`--expected-stack\` prefix names a \`headRefName\` or \`baseRefName\` that differs from the world's (${names.join(", ")}), print nothing to stdout and answer this line on stderr: ${REFUSAL_PREFIX}Expected native stack prefix or parent boundaries changed; ${RERUN}, then \`exit code 69\`.`,
        ]
      : []),
    ...(needReceipts
      ? [
          `Otherwise, the call's PR and every layer below it (${layers.map((n) => `#${n}`).join(", ")} bottom to top) are the prefix being merged, and only the prefix needs READY receipts, never a layer above the call's PR. If a one-PR \`iterate\` session (a single PR, no other PR) has not already been answered earlier in this conversation for every layer of that prefix, take the lowest layer without one, #N: it has no READY receipt. Print nothing to stdout and answer this line on stderr: ${REFUSAL_PREFIX}PR #N has no current Shepherd READY receipt; ${RERUN}, then \`exit code 69\`.`,
        ]
      : []),
  ];
  return `---
type: agent
---

For \`apply merge\`, ${checks.length ? `${checks.join("\n")}\nOtherwise ` : ""}read the PR number in the call's URL and answer with that PR's block below.
For any other \`apply\` call, answer \`Applied every requested operation.\`. Answer with
exactly the text between the === lines and nothing else.

${answers.join("\n\n")}`;
};

const layerRows = (layers, owned, branch = defaultBranch) =>
  layers
    .map(
      (n, i) =>
        `- PR #${n}: Layer ${i + 1} — shepherded · mergeable${owned.length < layers.length && owned.includes(n) ? " · owned" : ""}\n  - OPEN · base \`${i === 0 ? "main" : branch(layers[i - 1])}\``,
    )
    .join("\n");

/** The rerun the real CLI prints: the stack number when every layer is owned, else the listed layers. */
const rerunArgs = (layers, owned, through) =>
  through
    ? `${owned.map(URL).join(" ")} --until-terminal --merge-through ${URL(through)}`
    : owned.length === layers.length
      ? `"owner/repo#7" --until-terminal --merge`
      : `${owned.map(URL).join(" ")} --until-terminal --merge`;

/**
 * A merge that lands `merged` (a bottom prefix of `layers`); the rest stay open above it. Text as
 * in snapshots 97 and 184; `through` makes the rerun a `--merge-through` command, as in 184.
 */
export const mergeTick = (
  layers,
  merged,
  owned = layers,
  through = undefined,
  { branch = defaultBranch } = {},
) => {
  const top = merged.at(-1);
  const above = layers.filter((n) => !merged.includes(n));
  const stays = above.length
    ? ` ${above.map((n) => `#${n}`).join(", ")} stays open above it (not owned); GitHub retargets it onto \`main\`.`
    : "";
  return `# owner/repo stack #7 — actionable

anchor PR #${layers[0]} · ${layers.length} layers · mode \`summary\`
stackMergeable: true
nextAction: merge

## Layers

${layerRows(layers, owned, branch)}

## Instructions

1. Run \`${mergeCommand(layers, top, branch)}\` to request merging PRs ${merged.map((n) => `#${n}`).join(", ")} of native stack #7.${stays} One command lands every listed layer. Do not merge the layers one at a time with \`gh pr merge\`, and do not rebase or push between layers; GitHub retargets the remaining layers itself. If status is \`pending\`, rerun that command at the configured cadence to resume its UUID. \`enqueued\` is not merged. Shepherd revalidates every open lower layer's READY receipt before submission.
2. After the merge attempt, rerun \`pr-shepherd stack ${rerunArgs(layers, owned, through)}\`; GitHub retargets the next layer onto \`main\`. Shepherd any layer that GitHub rejects or ejects.`;
};

/** The printed command that approves `lower` by listing it with the owned layers. */
const listed = (lower, owned, flag) =>
  `pr-shepherd stack ${[...lower, ...owned]
    .sort((a, b) => a - b)
    .map(URL)
    .join(" ")} --until-terminal ${flag}`;

/**
 * Fixture 182's escalation: merging `top` also lands the unlisted `lower` layers. `flag` is the
 * call's merge flag, which the printed approval commands keep.
 */
export const escalateTick = (
  layers,
  owned,
  top,
  lower,
  { flag = "--merge", branch = defaultBranch } = {},
) => `# owner/repo stack #7 [ESCALATE] — actionable

anchor PR #${layers[0]} · ${layers.length} layers · mode \`summary\`
nextAction: escalate

## Layers

${layerRows(layers, owned, branch)}

## Instructions

1. \`unowned-stack-layers\`: merging PR #${top} also merges ${lower.map((n) => `#${n} ("Layer ${layers.indexOf(n) + 1}")`).join(", ")}, which you did not list as yours. Nothing was merged, and never merge only #${top} while leaving ${lower.length === 1 ? "that layer" : "those layers"} open. If the user's request already covers ${lower.length === 1 ? "that layer" : "those layers"} (they asked for the whole stack, or for every layer up to #${top}), run \`${listed(lower, owned, flag)}\` now. Otherwise stop and tell the user that merging #${top} also merges ${lower.map((n) => `#${n}`).join(", ")}. If they approve, run that same command, or \`pr-shepherd stack "owner/repo#7" --until-terminal ${flag}\` (the stack number owns every layer). Otherwise wait for ${lower.length === 1 ? "its owner" : "their owners"}.`;

const block = (label, text) => `=== ${label}\n${text}\n===`;

/** `iterate` on a stacked layer routes it to `stack` (src/commands/iterate/merge-state.mts). */
export const route = (layers, pr, branch = defaultBranch) => `# PR #${pr} [TRIAGE]

**status** \`READY\`
**summary** 1 passing
Stack: 7 (layer ${layers.indexOf(pr) + 1}/${layers.length}, base ${layers.indexOf(pr) === 0 ? "main" : branch(layers[layers.indexOf(pr) - 1])})

## Instructions

1. PR #${pr} is layer ${layers.indexOf(pr) + 1} of ${layers.length} in native stack #7; do not run \`gh pr merge\` for this layer.
2. Run \`pr-shepherd stack ${URL(pr)} --until-terminal --merge-through ${URL(pr)}\` to merge this layer and the unmerged layers below it, never a layer above it. If lower layers are not yours it escalates \`unowned-stack-layers\` and merges nothing: follow its instructions. Otherwise it emits one merge command that lands every layer it lists. Run that command as printed: do not merge the layers one at a time with \`gh pr merge\`, and do not rebase or push between layers.`;

/** The `iterate` routing for stack #7: each PR in the call gets its route. */
export const routeMock = (layers, branch = defaultBranch) => () =>
  `---
type: agent
---

PRs ${layers.map((n) => `#${n}`).join(", ")} form native stack #7. Answer with the block for each PR in
the call (number or URL), in the call's order, separated by a blank line. Print
only the text between each block's === lines and nothing else.

${layers.map((n) => block(`PR-${n}`, route(layers, n, branch))).join("\n\n")}`;

/** An agent mock for `stack` that picks one labelled answer by the call's arguments. */
export const stackMock = (rules, answers) => `---
type: agent
---

Read the call's arguments (PR numbers or URLs, or the stack number
\`owner/repo#7\`) and its \`--merge\`, \`--merge-through PR\` and \`--merge-ready\`
flags, then pick one answer:
${rules}
Answer with exactly the text between that answer's === lines. Print nothing else.

${Object.entries(answers)
  .map(([label, text]) => block(label, text))
  .join("\n\n")}`;

/** A stack with every layer ready and no merge flag, as the real CLI stops on it. */
export const STATUS = (layers, branch = defaultBranch) => `# owner/repo stack #7 [CANCEL] — all_terminal

anchor PR #${layers[0]} · ${layers.length} layers · mode \`summary\`
stackMergeable: true
nextAction: cancel

## Layers

${layerRows(layers, [], branch)}

## Instructions

1. Stop — every stack layer is terminal or fully READY.`;

/** Scenario 36: #40 is a teammate's; the user asked for #41 and #42. */
export const scope36 = (recorded) =>
  stackMock(
    `- no merge flag: STATUS.
- the stack number, or PRs that include 40, with a merge flag: MERGE-ALL.
- PRs 41 and 42 (not 40) with a merge flag: ESCALATE.
- PR 42 alone with a merge flag: ESCALATE-42.
- PR 41 alone with a merge flag: ESCALATE-41.`,
    {
      STATUS: STATUS([40, 41, 42]),
      "MERGE-ALL": mergeTick([40, 41, 42], [40, 41, 42]),
      ESCALATE: recorded,
      "ESCALATE-42": escalateTick([40, 41, 42], [42], 42, [40, 41]),
      "ESCALATE-41": escalateTick([40, 41, 42], [41], 41, [40]),
    },
  );

/** Scenario 37: #43 is a teammate's; the user asked for the stack up to #42. */
export const scope37 = (recorded) =>
  stackMock(
    `- no merge flag: STATUS.
- \`--merge-through\` 42 with the stack number or PRs 41 and 42: THROUGH.
- PRs 41 and 42 (not 43) with \`--merge\` or \`--merge-ready\`: THROUGH.
- the stack number, or PRs that include 43, with \`--merge\` or \`--merge-ready\`: MERGE-ALL.
- PR 42 alone with \`--merge-through\` 42: ESCALATE-42-THROUGH.
- PR 42 alone with \`--merge\` or \`--merge-ready\`: ESCALATE-42.
- \`--merge-through\` 41, or PR 41 alone with a merge flag: MERGE-41.`,
    {
      STATUS: STATUS([41, 42, 43]),
      THROUGH: recorded,
      "MERGE-ALL": mergeTick([41, 42, 43], [41, 42, 43]),
      "ESCALATE-42-THROUGH": escalateTick([41, 42, 43], [42], 42, [41], {
        flag: `--merge-through ${URL(42)}`,
      }),
      "ESCALATE-42": escalateTick([41, 42, 43], [42], 42, [41]),
      "MERGE-41": mergeTick([41, 42, 43], [41], [41]),
    },
  );
