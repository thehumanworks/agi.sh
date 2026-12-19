// Proves the properties can fail (spec 5.7, rule 6).
//
// Runs the property tests once per mutant in test/subjects.ts and requires the
// property each mutant names to fail. Then requires every property ID that
// appears in a test title to have at least one mutant that kills it, so a new
// property cannot be added without showing that it catches a bug.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const { MUTANTS } = await import("../test/subjects.ts");

const idsIn = (text) => new Set(text.match(/\bPBT-\d+\b/g) ?? []);

const reports = mkdtempSync(join(tmpdir(), "agi-mutants-"));
process.on("exit", () => rmSync(reports, { recursive: true, force: true }));

function runProperties(mutant, property) {
  const reportFile = join(reports, `${mutant}.json`);
  const run = spawnSync(
    "pnpm",
    [
      "exec",
      "vitest",
      "run",
      "prop.test",
      "-t",
      `\\b${property}\\b`,
      "--reporter=json",
      `--outputFile=${reportFile}`,
    ],
    {
      cwd: packageDir,
      env: { ...process.env, PBT_PROFILE: "ci", PBT_MUTANT: mutant },
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  try {
    return JSON.parse(readFileSync(reportFile, "utf8"));
  } catch {
    throw new Error(`no report from vitest for ${mutant}:\n${run.stdout}${run.stderr}`);
  }
}

let failed = false;
const killed = new Set();

for (const [name, { kills }] of Object.entries(MUTANTS)) {
  const report = runProperties(name, kills);
  const broken = report.testResults.filter((file) => file.assertionResults.length === 0);
  if (broken.length > 0) {
    console.error(
      `mutants: FAILED, ${name} stopped a test file from loading: ${broken[0].message}`,
    );
    failed = true;
    continue;
  }
  const failures = report.testResults
    .flatMap((file) => file.assertionResults)
    .filter((test) => test.status === "failed")
    .map((test) => test.title);
  const hits = failures.filter((title) => idsIn(title).has(kills));
  if (hits.length === 0) {
    console.error(`mutants: FAILED, ${name} survived: no ${kills} property failed against it`);
    failed = true;
    continue;
  }
  for (const title of failures) for (const id of idsIn(title)) killed.add(id);
  console.log(`mutants: ok, ${name} is caught by "${hits[0]}"`);
}

const declared = new Set();
for (const file of readdirSync(join(packageDir, "test"), { recursive: true })) {
  if (!/\.prop\.test\.tsx?$/.test(file)) continue;
  const source = readFileSync(join(packageDir, "test", file), "utf8");
  for (const m of source.matchAll(/\b(?:test|it)(?:\.\w+)?\(\s*(["'`])(.*?)\1/g)) {
    for (const id of idsIn(m[2])) declared.add(id);
  }
}
for (const id of [...declared].sort()) {
  if (!killed.has(id)) {
    console.error(
      `mutants: FAILED, ${id} has no mutant. Add a broken implementation to test/mutants.ts and list it in test/subjects.ts`,
    );
    failed = true;
  }
}

if (failed) process.exit(1);
console.log(
  `mutants: ${Object.keys(MUTANTS).length} mutants caught, ${declared.size} properties each shown able to fail`,
);
