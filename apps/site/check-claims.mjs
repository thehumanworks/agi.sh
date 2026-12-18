import { lstatSync } from "node:fs";
import copy from "./copy.json" with { type: "json" };
import matrix from "./support-matrix.json" with { type: "json" };

const evidence = {
  "Claude Code": "docs/proofs/P4.md",
  Pi: "docs/proofs/P5.md",
  Codex: "docs/proofs/X1.md",
};

export function checkClaims(content, support, root = new URL("../../", import.meta.url)) {
  const { clients, ...connect } = content.connect;
  if (/\bproven\b/i.test(JSON.stringify({ ...content, connect }))) {
    throw new Error("Unscoped 'proven' claim in copy: use the support matrix for each client");
  }
  const names = new Set([
    ...Object.keys(evidence),
    ...Object.keys(support),
    ...Object.keys(clients),
  ]);
  for (const name of names) {
    const entry = support[name];
    if (!Object.hasOwn(evidence, name) || !entry || !clients[name]?.length) {
      throw new Error(`${name}: expected matching setup steps and a support status`);
    }
    if (!["documented", "not supported", "proven"].includes(entry.status)) {
      throw new Error(`${name}: unknown support status`);
    }
    const claim = /\bproven\b/i.test(JSON.stringify(clients[name]));
    if (entry.status === "proven" || claim) {
      if (
        entry.status !== "proven" ||
        entry.proof !== evidence[name] ||
        !lstatSync(new URL(entry.proof, root), { throwIfNoEntry: false })?.isFile()
      ) {
        throw new Error(`${name}: 'proven' needs a matching support entry and ${evidence[name]}`);
      }
    }
  }
}

if (import.meta.main) {
  checkClaims(copy, matrix);
  console.log("claims: every client has setup steps and every proven claim links to its proof");
}
