// The flake owns the Node and pnpm versions. This fails when package.json or
// .nvmrc say something different from the tools actually on PATH.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const nvmrc = readFileSync(".nvmrc", "utf8").trim();
// Asked from outside the project: inside it, pnpm switches itself to the
// packageManager version and would always appear to agree.
const pnpmVersion = execFileSync("pnpm", ["--version"], { encoding: "utf8", cwd: tmpdir() }).trim();
const nodeMajor = process.versions.node.split(".")[0];

const problems = [];
if (pkg.packageManager !== `pnpm@${pnpmVersion}`) {
  problems.push(
    `package.json packageManager is "${pkg.packageManager}" but pnpm on PATH is ${pnpmVersion}`,
  );
}
if (nvmrc !== nodeMajor) {
  problems.push(`.nvmrc says ${nvmrc} but node on PATH is ${process.versions.node}`);
}

if (problems.length > 0) {
  for (const problem of problems) console.error(`versions: ${problem}`);
  process.exit(1);
}
console.log(`versions: node ${process.versions.node}, pnpm ${pnpmVersion}`);
