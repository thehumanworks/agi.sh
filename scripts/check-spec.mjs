// Structural rules for docs/spec.md, so the task list cannot rot:
// every task has its three parts, every dependency exists, the dependency
// graph has no cycle, and every property, model and proof in the catalogues
// is used by at least one task. Property tests and models may only name
// properties and invariants the spec defines, and the documents may only name
// commands the flake defines.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const path = process.argv[2] ?? "docs/spec.md";
const spec = readFileSync(path, "utf8");
const problems = [];

const headings = [...spec.matchAll(/^\*\*([A-Z]\d+)\. .+?\*\*.*$/gm)].map((m) => m[1]);
const tasks = new Map();
const taskPattern =
  /^\*\*([A-Z]\d+)\. (.+?)\*\*(.*)\n- Depends on: (.*)\n- Do: (.*)\n- Verify: (.*)$/gm;
for (const m of spec.matchAll(taskPattern)) {
  tasks.set(m[1], { title: m[2], dependsOn: m[4], verify: m[6] });
}

for (const id of headings) {
  if (!tasks.has(id))
    problems.push(`${id}: needs "Depends on", "Do" and "Verify" lines, in that order`);
}
const seen = new Set();
for (const id of headings) {
  if (seen.has(id)) problems.push(`${id}: task ID is used twice`);
  seen.add(id);
}

function dependenciesOf(text) {
  const ids = new Set();
  for (const m of text.matchAll(/\b([A-Z])(\d+) to ([A-Z])(\d+)\b/g)) {
    for (let n = Number(m[2]); n <= Number(m[4]); n += 1) ids.add(`${m[1]}${n}`);
  }
  for (const m of text.matchAll(/\b([A-Z]\d+)\b/g)) ids.add(m[1]);
  return ids;
}

const graph = new Map();
for (const [id, task] of tasks) {
  const deps = dependenciesOf(task.dependsOn);
  graph.set(id, deps);
  for (const dep of deps) {
    if (!tasks.has(dep)) problems.push(`${id}: depends on ${dep}, which is not a task`);
  }
}

const state = new Map();
function visit(id, trail) {
  if (state.get(id) === "done") return;
  if (state.get(id) === "open") {
    problems.push(`dependency cycle: ${[...trail, id].join(" -> ")}`);
    return;
  }
  state.set(id, "open");
  for (const dep of graph.get(id) ?? []) {
    if (tasks.has(dep)) visit(dep, [...trail, id]);
  }
  state.set(id, "done");
}
for (const id of tasks.keys()) visit(id, []);

const start = spec.indexOf("## 8. Tasks");
const end = spec.indexOf("## 9. Risks");
if (start < 0 || end < 0) {
  problems.push('sections "## 8. Tasks" and "## 9. Risks" must both exist');
} else {
  const taskText = spec.slice(start, end);
  for (const prefix of ["PBT", "TLA", "LEAN"]) {
    const defined = new Set(
      [...spec.matchAll(new RegExp(`^\\| (${prefix}-\\d+) \\|`, "gm"))].map((m) => m[1]),
    );
    const used = new Set(
      [...taskText.matchAll(new RegExp(`\\b${prefix}-\\d+\\b`, "g"))].map((m) => m[0]),
    );
    for (const id of defined) {
      if (!used.has(id)) problems.push(`${id}: in the catalogue but no task uses it`);
    }
    for (const id of used) {
      if (!defined.has(id)) problems.push(`${id}: used by a task but not in the catalogue`);
    }
  }
}

const invariants = [...spec.matchAll(/^\| (I\d+) \|/gm)].map((m) => m[1]);
for (const id of invariants) {
  const uses = spec.match(new RegExp(`\\b${id}\\b`, "g")) ?? [];
  if (uses.length < 2) problems.push(`${id}: defined but never referenced`);
}

// A property test title names the property and invariants it checks (an
// ast-grep rule requires that). Each name has to exist in the spec.
function propertyTestsUnder(dir) {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...propertyTestsUnder(full));
    else if (/\.prop\.test\.tsx?$/.test(entry.name)) found.push(full);
  }
  return found;
}
const properties = new Set([...spec.matchAll(/^\| (PBT-\d+) \|/gm)].map((m) => m[1]));
const known = new Set([...properties, ...invariants]);
let propertyTests = 0;
for (const root of ["packages", "apps"]) {
  let files = [];
  try {
    files = propertyTestsUnder(root);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    for (const m of source.matchAll(/\b(?:test|it)(?:\.\w+)?\(\s*(["'`])(.*?)\1/g)) {
      propertyTests += 1;
      for (const id of m[2].match(/\b(?:PBT-\d+|I\d+)\b/g) ?? []) {
        if (!known.has(id))
          problems.push(`${file}: "${m[2]}" names ${id}, which the spec does not define`);
      }
    }
  }
}

// The models: the catalogue in 5.8 and the files in formal/tla name the same
// models, and a model's invariants are named after invariants the spec defines.
const catalogued = new Set([...spec.matchAll(/^\| TLA-\d+ \| `(\w+)`/gm)].map((m) => m[1]));
let modelFiles = [];
try {
  modelFiles = readdirSync("formal/tla");
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const modelled = new Set(
  modelFiles.filter((name) => name.endsWith(".cfg")).map((name) => name.slice(0, -4)),
);
for (const model of modelled) {
  if (!catalogued.has(model))
    problems.push(`formal/tla/${model}.cfg: the spec's model catalogue has no ${model}`);
}
for (const model of catalogued) {
  if (!modelled.has(model))
    problems.push(`${model}: in the model catalogue but formal/tla has no ${model}.cfg`);
}
for (const name of modelFiles.filter((file) => /\.(tla|cfg|json)$/.test(file))) {
  const source = readFileSync(join("formal/tla", name), "utf8");
  for (const m of source.matchAll(/\b(I\d+)_\w+/g)) {
    if (!invariants.includes(m[1])) {
      problems.push(
        `formal/tla/${name}: ${m[0]} is named after ${m[1]}, which the spec does not define`,
      );
    }
  }
}

// Commands. A document may only name a task the flake defines. The task list
// in section 8 is exempt, because a task there may name a command it adds.
const defined = new Set(
  [...readFileSync("nix/tasks.nix", "utf8").matchAll(/^ {2}([a-z][\w-]*) = self:/gm)].map(
    (m) => m[1],
  ),
);
const documents = [["docs/spec.md", start < 0 ? spec : spec.slice(0, start)]];
for (const name of ["README.md", "AGENTS.md"]) {
  try {
    documents.push([name, readFileSync(name, "utf8")]);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}
const commandPatterns = [
  /`(?:[A-Z_]+=\S+ )*(?:nix develop -c )?task ([a-z][\w-]*)/g,
  /^\s*(?:[A-Z_]+=\S+ )*(?:nix develop -c )?task ([a-z][\w-]*)/gm,
  /nix run \.#([a-z][\w-]*)/g,
];
let commands = 0;
for (const [name, text] of documents) {
  for (const pattern of commandPatterns) {
    for (const m of text.matchAll(pattern)) {
      commands += 1;
      if (!defined.has(m[1])) {
        problems.push(`${name}: names the task "${m[1]}", which nix/tasks.nix does not define`);
      }
    }
  }
}

if (problems.length > 0) {
  for (const problem of problems) console.error(`spec: ${problem}`);
  process.exit(1);
}
console.log(
  `spec: ${tasks.size} tasks, ${invariants.length} invariants, ${propertyTests} property tests and ${modelled.size} models named after them, ${commands} commands that exist, structure holds`,
);
