// Writes the files that restate the code, or with --check reports the ones
// that are out of date. The ask table and the limits in packages/protocol/src
// are the definition; nothing generated is edited by hand.
//
//   formal/tla/AskTable.tla   the ask table, for the AskLifecycle model
//   docs/spec.md              the state diagram in 4.2 and the limits in 4.9
import { readFileSync, writeFileSync } from "node:fs";
import * as protocol from "../packages/protocol/src/index.ts";

const check = process.argv.includes("--check");
const { LIMITS } = protocol;

const tlaSet = (values) => `{${values.map((value) => JSON.stringify(value)).join(", ")}}`;
const askTable = [
  `${"-".repeat(30)} MODULE AskTable ${"-".repeat(30)}`,
  "\\* Generated from packages/protocol/src/ask-machine.ts by `task generate`.",
  "\\* Do not edit. Change the table in the code, then regenerate.",
  "",
  `States == ${tlaSet(protocol.ASK_STATES)}`,
  `InitialState == ${JSON.stringify(protocol.ASK_INITIAL_STATE)}`,
  `FinalStates == ${tlaSet(protocol.ASK_FINAL_STATES)}`,
  `Operations == ${tlaSet(protocol.ASK_OPERATIONS)}`,
  "",
  "Transitions == {",
  protocol.ASK_TRANSITIONS.map(
    (row) =>
      `  [from |-> ${JSON.stringify(row.from)}, operation |-> ${JSON.stringify(row.operation)}, to |-> ${JSON.stringify(row.to)}]`,
  ).join(",\n"),
  "}",
  "=".repeat(77),
  "",
].join("\n");

const stateDiagram = [
  "```mermaid",
  "stateDiagram-v2",
  `    [*] --> ${protocol.ASK_INITIAL_STATE}`,
  ...protocol.ASK_TRANSITIONS.map((row) => `    ${row.from} --> ${row.to}: ${row.operation}`),
  ...protocol.ASK_FINAL_STATES.map((state) => `    ${state} --> [*]`),
  "```",
].join("\n");

const count = (n) => new Intl.NumberFormat("en-US").format(n);
const limitsTable = [
  ["Limit", "Value"],
  ["---", "---"],
  ["Channel name", `Matches \`${LIMITS.channelName.pattern.source}\``],
  ["Title", `${count(LIMITS.titleMaxLength)} characters`],
  ["Body", `${count(LIMITS.bodyMaxLength)} characters, shown as plain text`],
  ["Sender label", `${count(LIMITS.fromLabelMaxLength)} characters`],
  [
    "Choice options",
    `${LIMITS.choiceOptions.min} to ${LIMITS.choiceOptions.max}, each label up to ${count(LIMITS.optionLabelMaxLength)} characters`,
  ],
  ["Button label", `${count(LIMITS.buttonLabelMaxLength)} characters`],
  ["Text answer", `${count(LIMITS.textAnswerMaxLength)} characters`],
  [
    "Agent HTML (release 2)",
    `${LIMITS.agentHtmlMaxBytes / 1024} KiB, values ${LIMITS.agentHtmlValuesMaxBytes / 1024} KiB`,
  ],
  [
    "Ask deadline",
    `${LIMITS.askDeadlineSeconds.default / 3600} hours by default, ${LIMITS.askDeadlineSeconds.max / 86_400} days at most`,
  ],
  ["Posting rate", `${count(LIMITS.postsPerMinutePerOwner)} messages a minute per owner`],
  ["Retention", `${count(LIMITS.retentionDays)} days`],
  [
    "Wait call",
    `Holds ${LIMITS.waitSeconds.default} seconds by default and ${count(LIMITS.waitSeconds.max)} at most. Send progress immediately and every 25 seconds when requested ([P4](proofs/P4.md))`,
  ],
  [
    "List page",
    `${LIMITS.listPageSize.default} messages by default, ${LIMITS.listPageSize.max} at most`,
  ],
  ["Idempotency key", `Matches \`${LIMITS.idempotencyKey.pattern.source}\``],
]
  .map((cells) => `| ${cells.join(" | ")} |`)
  .join("\n");

/** Replace what sits between a pair of markers in a document. */
function withBlock(text, name, body) {
  const open = `<!-- generated:${name} -->`;
  const close = `<!-- /generated:${name} -->`;
  const start = text.indexOf(open);
  const end = text.indexOf(close);
  if (start < 0 || end < start) {
    throw new Error(`docs/spec.md needs the markers ${open} and ${close}, in that order`);
  }
  return `${text.slice(0, start + open.length)}\n\n${body}\n\n${text.slice(end)}`;
}

const read = (path) => {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
};

const spec = readFileSync("docs/spec.md", "utf8");
const outputs = [
  ["formal/tla/AskTable.tla", askTable],
  ["docs/spec.md", withBlock(withBlock(spec, "ask-states", stateDiagram), "limits", limitsTable)],
];

const stale = outputs.filter(([path, content]) => read(path) !== content).map(([path]) => path);
if (check && stale.length > 0) {
  for (const path of stale) console.error(`generate: ${path} is out of date`);
  console.error("generate: run `task generate` (or `nix run .#generate`) and commit the result");
  process.exit(1);
}
for (const [path, content] of outputs) {
  if (stale.includes(path)) {
    writeFileSync(path, content);
    console.log(`generate: wrote ${path}`);
  }
}
console.log(`generate: ${outputs.length} generated files are current`);
