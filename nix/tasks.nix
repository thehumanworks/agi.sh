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
    description = "Format the Nix files in place";
    text = ''
      find . -name '*.nix' -not -path './node_modules/*' -print0 | xargs -0 nixfmt
    '';
  };

  check = self: {
    description = "Run every fast gate: versions, formatting, types";
    text = ''
      ${self.versions}/bin/agi-versions
      find . -name '*.nix' -not -path './node_modules/*' -print0 | xargs -0 nixfmt --check
      ${self.typecheck}/bin/agi-typecheck
    '';
  };

  ci = self: {
    description = "Run everything CI runs";
    text = ''
      ${self.check}/bin/agi-check
      ${self.test}/bin/agi-test
    '';
  };
}
