# The tasks of the project. Each one becomes `task <name>` in the dev shell
# and `nix run .#<name>` from anywhere.
#
# A task is a function of `self` (the set of built tasks) so one task can call
# another by store path: ''${self.typecheck}/bin/agi-typecheck''.
{ pkgs, lib }:
{
  install = self: {
    description = "Install the JavaScript dependencies exactly as locked";
    text = ''
      pnpm install --frozen-lockfile
    '';
  };

  versions = self: {
    description = "Check that package.json and .nvmrc agree with the flake's Node and pnpm";
    text = ''
      node scripts/check-versions.mjs
    '';
  };

  typecheck = self: {
    description = "Typecheck every package";
    text = ''
      ensure_deps
      pnpm -r exec tsc --noEmit
    '';
  };

  test = self: {
    description = "Run unit and integration tests";
    text = ''
      ensure_deps
      pnpm -r --if-present run test
    '';
  };

  format = self: {
    description = "Format every file in place and apply safe lint fixes";
    text = ''
      biome check --write --colors=off .
      find . -name '*.nix' -not -path './node_modules/*' -print0 | xargs -0 nixfmt
    '';
  };

  lint = self: {
    description = "Check formatting and lint rules (Biome, nixfmt)";
    text = ''
      biome ci --colors=off .
      find . -name '*.nix' -not -path './node_modules/*' -print0 | xargs -0 nixfmt --check
    '';
  };

  rules = self: {
    description = "Check the structural rules (ast-grep) and the spec's own structure";
    text = ''
      for rule in rules/ast-grep/*.yml; do
        id="$(basename "$rule" .yml)"
        if [ ! -f "rules/ast-grep-tests/$id-test.yml" ]; then
          echo "rules: $id has no test file in rules/ast-grep-tests" >&2
          exit 1
        fi
      done
      ast-grep test
      ast-grep scan
      node scripts/check-spec.mjs
    '';
  };

  selftest = self: {
    description = "Prove the gates can fail: break a copy of the repository and expect each gate to object";
    text = ''
      tmp="$(mktemp -d)"
      trap 'rm -rf "$tmp"' EXIT
      git ls-files -z | tar --null -T - -cf - | tar -xf - -C "$tmp"
      cd "$tmp"
      git init -q
      git add -A

      # expect_fail <what> <text the gate must print> <command...>
      expect_fail() {
        local what="$1" needle="$2" out
        shift 2
        if out="$("$@" 2>&1)"; then
          echo "selftest: FAILED, the gate passed on $what" >&2
          exit 1
        fi
        if ! grep -q -- "$needle" <<<"$out"; then
          echo "selftest: FAILED, the gate rejected $what but never mentioned $needle" >&2
          exit 1
        fi
        echo "selftest: ok, the gate rejects $what ($needle)"
      }
      restore() {
        git checkout -q -- . && git clean -qfd
      }

      printf 'import { LIMITS } from "./limits.ts";\nexport const   x = 1\n' > packages/protocol/src/selftest.ts
      git add -A
      expect_fail "an unused import with bad formatting" "noUnusedImports" ${self.lint}/bin/agi-lint
      git rm -qf packages/protocol/src/selftest.ts

      printf 'export const now = Date.now();\n' > packages/protocol/src/selftest.ts
      git add -A
      expect_fail "a clock read in a pure package" "core-no-ambient-time" ${self.rules}/bin/agi-rules
      git rm -qf packages/protocol/src/selftest.ts

      jq '.devDependencies.typescript = "^7.1.2"' package.json > package.json.new
      mv package.json.new package.json
      expect_fail "a dependency version range" "exact-dependency-versions" ${self.rules}/bin/agi-rules
      restore

      sed -i.bak '/^- Verify: on a clean clone/d' docs/spec.md
      rm -f docs/spec.md.bak
      expect_fail "a spec task with no Verify line" "spec: F1" ${self.rules}/bin/agi-rules
      restore

      ${self.lint}/bin/agi-lint >/dev/null
      ${self.rules}/bin/agi-rules >/dev/null
      echo "selftest: ok, both gates pass on the untouched copy"
    '';
  };

  check = self: {
    description = "Run every fast gate: versions, formatting, lint, structural rules, types";
    text = ''
      ${self.versions}/bin/agi-versions
      ${self.lint}/bin/agi-lint
      ${self.rules}/bin/agi-rules
      ${self.typecheck}/bin/agi-typecheck
    '';
  };

  ci = self: {
    description = "Run everything CI runs";
    text = ''
      ${self.check}/bin/agi-check
      ${self.selftest}/bin/agi-selftest
      ${self.test}/bin/agi-test
    '';
  };
}
