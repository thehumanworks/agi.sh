# The tasks of the project. Each one becomes `task <name>` in the dev shell
# and `nix run .#<name>` from anywhere.
#
# A task is a function of `self` (the set of built tasks) so one task can call
# another by store path: ''${self.typecheck}/bin/agi-typecheck''.
{
  pkgs,
  lib,
  hooks,
}:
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
      pnpm -r --if-present run typecheck
    '';
  };

  test = self: {
    description = "Run unit and integration tests";
    text = ''
      ensure_deps
      node --test scripts/sync-secrets.test.mjs
      pnpm -r --if-present run test
      ${self.proof-worker}/bin/agi-proof-worker
      pnpm -F proofs events:check --local
    '';
  };

  sync-secrets = self: {
    description = "Copy Worker secrets from Doppler (use --dry-run to list names)";
    text = ''
      scripts/sync-secrets.sh "$@"
    '';
  };

  proof-worker = self: {
    description = "Bundle the proof Worker for upload";
    text = ''
      ensure_deps
      ${lib.getExe pkgs.esbuild} proofs/worker/worker.mjs --bundle --format=esm \
        --conditions=workerd,worker --minify --outfile=proofs/worker/dist/worker.mjs
    '';
  };

  prop = self: {
    description = "Run the property tests (hegel). PBT_PROFILE picks dev, ci or nightly";
    text = ''
      ensure_deps
      pnpm -r --if-present run test:prop "$@"
    '';
  };

  mutants = self: {
    description = "Prove the properties can fail: each must catch a deliberately broken implementation";
    text = ''
      ensure_deps
      pnpm -r --if-present run mutants
    '';
  };

  models = self: {
    description = "Check the TLA+ models with TLC, and that a seeded mistake breaks each invariant";
    text = ''
      node scripts/check-models.mjs "$@"
    '';
  };

  generate = self: {
    description = "Regenerate what restates the code: the TLA+ ask table and two parts of the spec";
    text = ''
      ensure_deps
      node scripts/generate.mjs
    '';
  };

  generated = self: {
    description = "Check that the generated files match the code they come from";
    text = ''
      ensure_deps
      node scripts/generate.mjs --check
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
    description = "Check formatting and lint rules (Biome, nixfmt, actionlint)";
    text = ''
      biome ci --colors=off .
      find . -name '*.nix' -not -path './node_modules/*' -print0 | xargs -0 nixfmt --check
      actionlint
    '';
  };

  rules = self: {
    description = "Check the structural rules (ast-grep), and the spec's structure, names and commands";
    text = ''
      for rule in rules/ast-grep/*.yml; do
        id="$(basename "$rule" .yml)"
        if [ ! -f "rules/ast-grep-tests/$id-test.yml" ]; then
          echo "rules: $id has no test file in rules/ast-grep-tests" >&2
          exit 1
        fi
      done
      ast-grep test
      # Hidden directories are skipped unless named.
      ast-grep scan . .github
      node scripts/check-spec.mjs
      node apps/site/check-claims.mjs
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

      sed -i.bak 's/^task check /task chekc /' README.md
      rm -f README.md.bak
      expect_fail "a document naming a command that does not exist" "chekc" ${self.rules}/bin/agi-rules
      restore

      sed -i.bak 's/^      - uses: actions\/checkout@[0-9a-f]* # \(v[0-9.]*\)$/      - uses: actions\/checkout@\1/' .github/workflows/ci.yml
      rm -f .github/workflows/ci.yml.bak
      expect_fail "a workflow action pinned to a tag" "workflow-actions-pinned" ${self.rules}/bin/agi-rules
      restore

      # The copy borrows the installed dependencies, so the gates that run code work in it.
      ensure_deps_at() {
        (cd "$1" && ensure_deps)
      }
      ensure_deps_at "$root"
      for dir in . packages/core packages/protocol; do
        ln -s "$root/$dir/node_modules" "$dir/node_modules"
      done

      sed -i.bak 's/titleMaxLength: 120,/titleMaxLength: 121,/' packages/protocol/src/limits.ts
      rm -f packages/protocol/src/limits.ts.bak
      expect_fail "a limit changed without regenerating" "docs/spec.md is out of date" ${self.generated}/bin/agi-generated
      restore

      # The chain from the code to the model: a wrong move in the code's table
      # reaches the generated TLA+ table, and TLC objects.
      sed -i.bak 's/^  { from: "open", operation: "cancel", to: "cancelled" },$/&\n  { from: "cancelled", operation: "answer", to: "answered" },/' packages/protocol/src/ask-machine.ts
      rm -f packages/protocol/src/ask-machine.ts.bak
      ${self.generate}/bin/agi-generate >/dev/null
      expect_fail "a state machine that lets an answer leave a final state" "AskLifecycle: TLC did not pass the model" ${self.models}/bin/agi-models AskLifecycle
      restore

      sed -i.bak 's/^test("PBT-1 I1 IDs sort by creation time"/test("PBT-999 IDs sort by creation time"/' packages/core/test/ids.prop.test.ts
      rm -f packages/core/test/ids.prop.test.ts.bak
      expect_fail "a property test naming a property the spec does not have" "PBT-999" ${self.rules}/bin/agi-rules
      restore

      ${self.lint}/bin/agi-lint >/dev/null
      ${self.rules}/bin/agi-rules >/dev/null
      ${self.generated}/bin/agi-generated >/dev/null
      echo "selftest: ok, the gates pass on the untouched copy"

      # The git hooks, installed into the copy exactly as the dev shell installs them.
      git config user.email "selftest@example.invalid"
      git config user.name "selftest"
      git commit -qm "baseline"
      bash ${pkgs.writeText "install-hooks.sh" hooks.shellHook} >/dev/null 2>&1

      printf 'export const   x = 1\n' > packages/protocol/src/selftest.ts
      git add -A
      expect_fail "a commit with a badly formatted file" "biome: format and lint\\.*Failed" git commit -m "bad format"
      git rm -qf packages/protocol/src/selftest.ts

      {
        printf '%s%s\n' '-----BEGIN ' 'PRIVATE KEY-----'
        head -c 96 /dev/urandom | base64 | tr -d '\n'
        printf '\n%s%s\n' '-----END ' 'PRIVATE KEY-----'
      } > leaked.pem
      git add -A
      expect_fail "a commit that contains a private key" "gitleaks: no secrets\\.*Failed" git commit -m "leak"
      git rm -qf leaked.pem

      printf 'export const selftest = 1;\n' > packages/protocol/src/selftest.ts
      git add -A
      git commit -qm "clean change" >/dev/null 2>&1
      echo "selftest: ok, the hook accepts a clean commit"
    '';
  };

  check = self: {
    description = "Run every fast gate: versions, formatting, lint, structural rules, generated files, types";
    text = ''
      ${self.versions}/bin/agi-versions
      ${self.lint}/bin/agi-lint
      ${self.rules}/bin/agi-rules
      ${self.generated}/bin/agi-generated
      ${self.typecheck}/bin/agi-typecheck
    '';
  };

  ci = self: {
    description = "Run everything CI runs";
    text = ''
      ${self.check}/bin/agi-check
      ${self.selftest}/bin/agi-selftest
      ${self.test}/bin/agi-test
      PBT_PROFILE=ci ${self.prop}/bin/agi-prop
      ${self.mutants}/bin/agi-mutants
      ${self.models}/bin/agi-models
    '';
  };
}
