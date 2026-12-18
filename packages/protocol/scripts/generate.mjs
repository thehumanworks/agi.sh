// Writes the files that are derived from the contracts in src/, or with
// --check reports the ones that are out of date. The schemas, the limits and
// the ask table in src/ are the definition; nothing generated is edited by hand.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import * as z from "zod";
import * as protocol from "../src/index.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const check = process.argv.includes("--check");

const jsonSchema = (schema) =>
  z.toJSONSchema(schema, { target: "draft-2020-12", unrepresentable: "throw", io: "input" });
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const mapValues = (object, f) =>
  Object.fromEntries(Object.entries(object).map(([key, value]) => [key, f(value)]));

/** Path from the repository root, then the content. */
const outputs = new Map();
const schemaDir = "packages/protocol/schema";

outputs.set(
  `${schemaDir}/tools.json`,
  json(
    mapValues(protocol.TOOLS, (tool) => ({
      description: tool.description,
      inputSchema: jsonSchema(tool.input),
      outputSchema: jsonSchema(tool.result),
    })),
  ),
);

outputs.set(
  `${schemaDir}/events.json`,
  json({
    [protocol.ASK_RESOLVED.name]: {
      description: protocol.ASK_RESOLVED.description,
      argumentsSchema: jsonSchema(protocol.ASK_RESOLVED.arguments),
      payloadSchema: jsonSchema(protocol.ASK_RESOLVED.payload),
    },
  }),
);

outputs.set(
  `${schemaDir}/api.json`,
  json({
    operations: mapValues(protocol.API, (operation) => ({
      method: operation.method,
      path: operation.path,
      bodySchema: jsonSchema(operation.body),
      ...("result" in operation ? { resultSchema: jsonSchema(operation.result) } : {}),
    })),
    problemSchema: jsonSchema(protocol.Problem),
  }),
);

outputs.set(
  `${schemaDir}/messages.json`,
  json({
    channel: jsonSchema(protocol.Channel),
    message: jsonSchema(protocol.Message),
    form: jsonSchema(protocol.Form),
    response: jsonSchema(protocol.Response),
  }),
);

outputs.set(
  `${schemaDir}/ask-machine.json`,
  json({
    states: protocol.ASK_STATES,
    initial: protocol.ASK_INITIAL_STATE,
    final: protocol.ASK_FINAL_STATES,
    operations: protocol.ASK_OPERATIONS,
    transitions: protocol.ASK_TRANSITIONS,
  }),
);

// The same table as a TLA+ module, for the models in formal/tla to extend.
const tlaSet = (values) => `{${values.map((value) => JSON.stringify(value)).join(", ")}}`;
const tlaRule = (length) => "-".repeat(length);
outputs.set(
  "formal/tla/AskTable.tla",
  [
    `${tlaRule(30)} MODULE AskTable ${tlaRule(30)}`,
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
  ].join("\n"),
);

// The parts of the spec that restate the code are written from the code.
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

const count = (n) => new Intl.NumberFormat("en-US").format(n);
const { LIMITS } = protocol;
const limitRows = [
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
    "Agent HTML (release 3)",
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
    `Holds ${LIMITS.waitSeconds.default} seconds by default and ${count(LIMITS.waitSeconds.max)} at most. The upper bound is provisional until the phase P measurements`,
  ],
  [
    "List page",
    `${LIMITS.listPageSize.default} messages by default, ${LIMITS.listPageSize.max} at most`,
  ],
  ["Idempotency key", `Matches \`${LIMITS.idempotencyKey.pattern.source}\``],
];
const limitsTable = [
  "| Limit | Value |",
  "| --- | --- |",
  ...limitRows.map(([limit, value]) => `| ${limit} | ${value} |`),
].join("\n");

const stateDiagram = [
  "```mermaid",
  "stateDiagram-v2",
  `    [*] --> ${protocol.ASK_INITIAL_STATE}`,
  ...protocol.ASK_TRANSITIONS.map((row) => `    ${row.from} --> ${row.to}: ${row.operation}`),
  ...protocol.ASK_FINAL_STATES.map((state) => `    ${state} --> [*]`),
  "```",
].join("\n");

const specPath = "docs/spec.md";
outputs.set(
  specPath,
  withBlock(
    withBlock(readFileSync(join(root, specPath), "utf8"), "ask-states", stateDiagram),
    "limits",
    limitsTable,
  ),
);

const stale = [];
for (const [path, content] of outputs) {
  const file = join(root, path);
  const current = existsSync(file) ? readFileSync(file, "utf8") : null;
  if (current === content) continue;
  if (check) {
    stale.push(`${path} is ${current === null ? "missing" : "out of date"}`);
  } else {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
    console.log(`generate: wrote ${path}`);
  }
}

// Nothing may sit in the generated directory unless this script made it.
const absoluteSchemaDir = join(root, schemaDir);
for (const name of existsSync(absoluteSchemaDir) ? readdirSync(absoluteSchemaDir) : []) {
  const path = relative(root, join(absoluteSchemaDir, name));
  if (!outputs.has(path)) stale.push(`${path} is not generated by anything, remove it`);
}

if (stale.length > 0) {
  for (const problem of stale) console.error(`generate: ${problem}`);
  console.error("generate: run `task generate` (or `nix run .#generate`) and commit the result");
  process.exit(1);
}
console.log(`generate: ${outputs.size} generated files are current`);
