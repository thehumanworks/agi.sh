{
  description = "agi.sh: two-way notifications between agents and you";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    git-hooks = {
      url = "github:cachix/git-hooks.nix";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs =
    {
      self,
      nixpkgs,
      git-hooks,
    }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "aarch64-darwin"
      ];
      forAllSystems =
        f:
        nixpkgs.lib.genAttrs systems (
          system:
          f (
            import ./nix/project.nix {
              pkgs = nixpkgs.legacyPackages.${system};
              gitHooks = git-hooks.lib.${system};
              src = self;
            }
          )
        );
    in
    {
      # Every task is a package (the script) and an app (`nix run .#<task>`).
      packages = forAllSystems (project: project.tasks // { default = project.taskRunner; });

      apps = forAllSystems (
        project:
        (builtins.mapAttrs (name: script: {
          type = "app";
          program = "${script}/bin/${script.meta.mainProgram}";
          meta.description = script.meta.description;
        }) project.tasks)
        // {
          default = {
            type = "app";
            program = "${project.taskRunner}/bin/task";
            meta.description = "List the project's tasks, or run one: nix run . -- <task>";
          };
        }
      );

      devShells = forAllSystems (project: {
        default = project.devShell;
      });

      # `nix flake check` builds every task, which runs shellcheck on each script.
      # It also runs the pre-commit hooks over every file.
      checks = forAllSystems (
        project:
        project.tasks
        // {
          task-runner = project.taskRunner;
          hooks = project.hooks;
        }
      );

      formatter = forAllSystems (project: project.formatter);
    };
}
