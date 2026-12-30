import type { Command } from "../args";
import { apply } from "./apply";
import { info, search, stacks } from "./catalog";
import { completionCommand } from "./completion";
import { diff } from "./diff";
import { doctor } from "./doctor";
import { importCommand } from "./import";
import { merge } from "./merge";
import { generate, plan } from "./plan";
import { scan } from "./scan";
import { bundle, readme, share } from "./share";
import { ui } from "./ui";
import { schema, validate } from "./validate";

/** Every command. The help shows them in this order, by group. */
export const COMMANDS: readonly Command[] = [
  ui,
  plan,
  generate,
  importCommand,
  merge,
  validate,
  diff,
  apply,
  scan,
  doctor,
  share,
  readme,
  bundle,
  stacks,
  search,
  info,
  schema,
  completionCommand(() => COMMANDS),
];
