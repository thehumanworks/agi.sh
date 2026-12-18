# The project definition: the tools, and the tasks that use them.
# flake.nix turns this into packages, apps, the dev shell and checks.
{
  pkgs,
  gitHooks,
  src,
}:
let
  inherit (pkgs) lib;

  # Every tool the project runs, pinned by flake.lock.
  tools = [
    pkgs.nodejs_24
    pkgs.pnpm
    pkgs.git
    pkgs.jq
    pkgs.nixfmt
    pkgs.biome
    pkgs.ast-grep
    pkgs.coreutils
    pkgs.findutils
    pkgs.gnutar
    pkgs.gnused
    pkgs.gitleaks
    pkgs.tlaplus
    pkgs.actionlint
    pkgs.shellcheck
  ];

  taskDefs = import ./tasks.nix { inherit pkgs lib hooks; };

  # The git hooks, defined in nix/hooks.nix. Entering the dev shell installs them.
  hooks = gitHooks.run {
    inherit src;
    hooks = import ./hooks.nix { inherit pkgs lib tasks; };
  };

  # Shared opening lines for every task: run from the repository root.
  preamble = ''
    root="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
    cd "$root"

    # Install when the lockfile is newer than the last install. pnpm leaves its
    # own marker untouched when nothing changed, so the marker is touched here.
    ensure_deps() {
      if [ ! -f node_modules/.modules.yaml ] || [ pnpm-lock.yaml -nt node_modules/.modules.yaml ]; then
        pnpm install --frozen-lockfile
        touch node_modules/.modules.yaml
      fi
    }
  '';

  tasks = lib.fix (
    self:
    builtins.mapAttrs (
      name: def:
      let
        resolved = def self;
      in
      pkgs.writeShellApplication {
        name = "agi-${name}";
        runtimeInputs = tools;
        text = preamble + resolved.text;
        meta = {
          inherit (resolved) description;
          mainProgram = "agi-${name}";
        };
      }
    ) taskDefs
  );

  # `task <name>` inside the dev shell, without waiting on a Nix evaluation.
  taskRunner = pkgs.writeShellApplication {
    name = "task";
    text = ''
      list() {
        echo "Tasks (run as: task <name>, or from anywhere: nix run .#<name>)"
        echo
        ${lib.concatStringsSep "\n" (
          lib.mapAttrsToList (
            name: script:
            "printf '  %-14s %s\\n' ${lib.escapeShellArg name} ${lib.escapeShellArg script.meta.description}"
          ) tasks
        )}
      }

      case "''${1:-}" in
        "" | -l | --list | help)
          list
          ;;
      ${lib.concatStringsSep "\n" (
        lib.mapAttrsToList (name: script: ''
          ${name})
            shift
            exec ${script}/bin/agi-${name} "$@"
            ;;'') tasks
      )}
        *)
          echo "task: no task named '$1'" >&2
          echo >&2
          list >&2
          exit 2
          ;;
      esac
    '';
  };

  devShell = pkgs.mkShell {
    packages = tools ++ [ taskRunner ];
    shellHook = ''
      ${hooks.shellHook}
      echo "agi.sh dev shell. Run 'task' to list the project's tasks."
    '';
  };
in
{
  inherit
    tools
    tasks
    taskRunner
    devShell
    hooks
    ;
  formatter = pkgs.nixfmt-tree;
}
