import { runShow } from "../commands/show.mts";
import { EXIT } from "../exit-codes.mts";
import { getFlag, parseCommonArgs, parseList } from "./args.mts";
import { rejectStrayArguments } from "./resolve-validators.mts";
import { formatShowResult } from "./show-formatter.mts";
import { rejectUnknownFlags } from "./unknown-flags.mts";

export async function handleShow(args: string[]): Promise<void> {
  if (rejectUnknownFlags(args, "show", ["--ids"])) return;
  const { prNumber, global: globalOpts, extra } = parseCommonArgs(args);
  if (rejectStrayArguments(extra, "show", "--ids")) return;
  const ids = parseList(getFlag(extra, "--ids"));
  if (ids.length === 0) {
    process.stderr.write("pr-shepherd: show: --ids is required (--ids A,B).\n");
    process.exitCode = EXIT.USAGE;
    return;
  }
  const result = await runShow({ ...globalOpts, prNumber, ids });
  process.stdout.write(
    globalOpts.format === "json"
      ? `${JSON.stringify(result, null, 2)}\n`
      : `${formatShowResult(result)}\n`,
  );
  if (result.notFound) process.exitCode = EXIT.UNAVAILABLE;
}
