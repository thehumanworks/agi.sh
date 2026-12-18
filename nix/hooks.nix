# The git hooks. Fast checks run on every commit against the staged files;
# the slower ones run before a push. CI runs all of it again, so a skipped
# hook never lets a change merge.
{
  pkgs,
  lib,
  tasks,
}:
let
  biome = lib.getExe pkgs.biome;
  astGrep = lib.getExe pkgs.ast-grep;

  # With staged changes, scan only those. With a clean index (a run over all
  # files, as `nix flake check` does), scan the whole history instead.
  scanSecrets = pkgs.writeShellApplication {
    name = "agi-hook-secrets";
    runtimeInputs = [
      pkgs.git
      pkgs.gitleaks
    ];
    text = ''
      if git diff --cached --quiet; then
        gitleaks git --redact --no-banner --log-level warn .
      else
        gitleaks git --pre-commit --staged --redact --no-banner --log-level warn .
      fi
    '';
  };
in
{
  format-and-lint = {
    enable = true;
    name = "biome: format and lint";
    entry = "${biome} check --colors=off --no-errors-on-unmatched --files-ignore-unknown=true";
    files = "\\.(ts|tsx|js|mjs|cjs|jsx|json|jsonc|css)$";
  };

  nix-format = {
    enable = true;
    name = "nixfmt: Nix formatting";
    entry = "${lib.getExe pkgs.nixfmt} --check";
    files = "\\.nix$";
  };

  structural-rules = {
    enable = true;
    name = "ast-grep: structural rules";
    entry = "${astGrep} scan";
    files = "\\.(ts|tsx|json|yml|yaml)$";
  };

  workflows = {
    enable = true;
    name = "actionlint: workflows";
    entry = lib.getExe pkgs.actionlint;
    files = "^\\.github/workflows/";
  };

  rule-tests = {
    enable = true;
    name = "ast-grep: rule tests";
    entry = "${astGrep} test";
    files = "^(rules/|sgconfig\\.yml$)";
    pass_filenames = false;
  };

  spec-structure = {
    enable = true;
    name = "spec: structure, names and commands";
    entry = "${lib.getExe pkgs.nodejs_24} scripts/check-spec.mjs";
    files = "^(docs/spec\\.md|README\\.md|AGENTS\\.md|nix/tasks\\.nix|scripts/check-spec\\.mjs|.*\\.prop\\.test\\.tsx?|formal/tla/.*)$";
    pass_filenames = false;
  };

  secrets = {
    enable = true;
    name = "gitleaks: no secrets";
    entry = lib.getExe scanSecrets;
    pass_filenames = false;
    always_run = true;
  };

  typecheck = {
    enable = true;
    name = "typecheck";
    entry = "${tasks.typecheck}/bin/agi-typecheck";
    stages = [ "pre-push" ];
    pass_filenames = false;
    always_run = true;
  };

  tests = {
    enable = true;
    name = "tests";
    entry = "${tasks.test}/bin/agi-test";
    stages = [ "pre-push" ];
    pass_filenames = false;
    always_run = true;
  };

  generated-files = {
    enable = true;
    name = "generated files are current";
    entry = "${tasks.generated}/bin/agi-generated";
    stages = [ "pre-push" ];
    pass_filenames = false;
    always_run = true;
  };

  models = {
    enable = true;
    name = "TLA+ models";
    entry = "${tasks.models}/bin/agi-models";
    files = "^(formal/|scripts/check-models\\.mjs$|packages/protocol/src/ask-machine\\.ts$)";
    stages = [ "pre-push" ];
    pass_filenames = false;
  };

  property-tests = {
    enable = true;
    name = "property tests";
    entry = "${tasks.prop}/bin/agi-prop";
    stages = [ "pre-push" ];
    pass_filenames = false;
    always_run = true;
  };
}
