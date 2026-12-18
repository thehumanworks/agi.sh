// Runs TLC on every model in formal/tla, and proves each model can fail.
//
// A model is <Name>.tla with <Name>.cfg next to it. It takes a constant Bug,
// "none" in the .cfg. <Name>.bugs.json maps each seeded mistake to the one
// invariant or property it must break.
//
// The rules, all checked here:
//   1. The model as configured has no violation.
//   2. With each seeded mistake, TLC reports a violation of exactly the named
//      invariant or property.
//   3. Every invariant and property the model checks (TypeOK aside) is broken
//      by at least one seeded mistake. A check that cannot fail proves nothing.
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = "formal/tla";
// A gate must not hang. A run that goes past this is stopped and reported.
const timeoutSeconds = Number(process.env.MODEL_TIMEOUT_SECONDS ?? 180);
const only = process.argv.slice(2);
const scratch = mkdtempSync(join(tmpdir(), "agi-tlc-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));

/** The names listed under INVARIANT(S) and PROPERTY/PROPERTIES in a TLC config. */
function parseConfig(text) {
  const sections = { INVARIANTS: [], PROPERTIES: [] };
  const keywords =
    /^(SPECIFICATION|CONSTANTS?|INVARIANTS?|PROPERT(?:Y|IES)|CHECK_DEADLOCK|INIT|NEXT|SYMMETRY|VIEW|CONSTRAINTS?|ACTION_CONSTRAINTS?)\b(.*)$/;
  let current = null;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\\\*.*$/, "").trim();
    if (line === "") continue;
    const keyword = line.match(keywords);
    let rest = line;
    if (keyword) {
      current = keyword[1].startsWith("INVARIANT")
        ? "INVARIANTS"
        : keyword[1].startsWith("PROPERT")
          ? "PROPERTIES"
          : null;
      rest = keyword[2].trim();
    }
    if (current !== null && rest !== "") sections[current].push(...rest.split(/\s+/));
  }
  return sections;
}

/** The config for one seeded mistake: the same constants, checking only what it must break. */
function configFor(text, bug, expected, kind) {
  if (!text.includes('Bug = "none"')) throw new Error('the .cfg must set Bug = "none"');
  const kept = [];
  let skipping = false;
  for (const line of text.replace('Bug = "none"', `Bug = "${bug}"`).split("\n")) {
    if (/^(INVARIANTS?|PROPERT(?:Y|IES))\b/.test(line)) skipping = true;
    else if (/^[A-Z_]+\b/.test(line)) skipping = false;
    if (!skipping) kept.push(line);
  }
  return `${kept.join("\n")}\n${kind === "INVARIANTS" ? "INVARIANT" : "PROPERTY"} ${expected}\n`;
}

// Runs go one at a time. TLC unpacks its standard modules into Java's
// temporary directory, and runs that overlap there corrupt one another.
function tlc(model, configPath, label) {
  return new Promise((resolve) => {
    const child = spawn(
      "tlc",
      [
        "-workers",
        "1",
        "-metadir",
        join(scratch, `${label}.states`),
        "-config",
        configPath,
        `${model}.tla`,
      ],
      {
        cwd: dir,
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, JAVA_TOOL_OPTIONS: `-Djava.io.tmpdir=${scratch}` },
      },
    );
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
    });
    child.stderr.on("data", (chunk) => {
      output += chunk;
    });
    // On a timeout, ask the JVM for a thread dump first, so the report shows
    // what it was doing, then stop it.
    const timer = setTimeout(() => {
      output += `\nStopped: no result after ${timeoutSeconds} seconds.\n`;
      child.kill("SIGQUIT");
      setTimeout(() => child.kill("SIGKILL"), 3000);
    }, timeoutSeconds * 1000);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, output });
    });
  });
}

/** What TLC said was violated, as a list of names. Empty when nothing was. */
function violations(output, properties) {
  const named = [...output.matchAll(/(?:Invariant|Action property) (\S+) is violated/g)].map(
    (m) => m[1],
  );
  if (named.length > 0) return named;
  // TLC does not name a liveness property it finds violated.
  if (/Temporal properties were violated/.test(output)) return properties;
  return [];
}

// The end of a run's output. A run that was stopped ends in a thread dump, which is long.
const tail = (output) =>
  output
    .trim()
    .split("\n")
    .slice(output.includes("Stopped: no result") ? -400 : -25)
    .join("\n");

async function checkModel(model) {
  const problems = [];
  const configText = readFileSync(join(dir, `${model}.cfg`), "utf8");
  const config = parseConfig(configText);
  const checked = [...config.INVARIANTS, ...config.PROPERTIES];
  let bugs = {};
  try {
    bugs = JSON.parse(readFileSync(join(dir, `${model}.bugs.json`), "utf8"));
  } catch {
    problems.push(`${model}.bugs.json is missing or is not JSON`);
  }

  const run = await tlc(model, join(process.cwd(), dir, `${model}.cfg`), model);
  if (run.code === 0 && /Model checking completed. No error has been found/.test(run.output)) {
    const states = [...run.output.matchAll(/([\d,]+) distinct states found/g)].at(-1)?.[1];
    console.log(`models: ok, ${model} holds ${checked.join(", ")} over ${states} states`);
  } else {
    problems.push(`${model}: TLC did not pass the model\n${tail(run.output)}`);
  }

  for (const [bug, expected] of Object.entries(bugs)) {
    const kind = config.INVARIANTS.includes(expected)
      ? "INVARIANTS"
      : config.PROPERTIES.includes(expected)
        ? "PROPERTIES"
        : null;
    if (kind === null) {
      problems.push(
        `${model}: seeded mistake "${bug}" names ${expected}, which ${model}.cfg does not check`,
      );
      continue;
    }
    const path = join(scratch, `${model}.${bug}.cfg`);
    writeFileSync(path, configFor(configText, bug, expected, kind));
    const seeded = await tlc(model, path, `${model}.${bug}`);
    const found = violations(seeded.output, [expected]);
    if (found.length === 1 && found[0] === expected) {
      console.log(`models: ok, ${model} with "${bug}" breaks ${expected}`);
    } else {
      problems.push(
        `${model}: seeded mistake "${bug}" should break ${expected}, but TLC ${
          found.length > 0 ? `reported ${found.join(", ")}` : "found no violation of it"
        }\n${tail(seeded.output)}`,
      );
    }
  }

  const broken = new Set(Object.values(bugs));
  for (const name of checked) {
    if (name !== "TypeOK" && !broken.has(name)) {
      problems.push(
        `${model}: nothing shows that ${name} can fail. Add a seeded mistake to ${model}.tla and name it in ${model}.bugs.json`,
      );
    }
  }
  return problems;
}

const models = readdirSync(dir)
  .filter((name) => name.endsWith(".cfg"))
  .map((name) => name.slice(0, -".cfg".length))
  .filter((model) => only.length === 0 || only.includes(model))
  .sort();
if (models.length === 0) {
  console.error(`models: no model matches ${only.join(", ") || `${dir}/*.cfg`}`);
  process.exit(1);
}

let failed = false;
for (const model of models) {
  for (const problem of await checkModel(model)) {
    console.error(`models: FAILED, ${problem}`);
    failed = true;
  }
}
if (failed) process.exit(1);
console.log(`models: ${models.length} checked, and every invariant shown able to fail`);
