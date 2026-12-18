{
  description = "agi.sh: two-way notifications between agents and you";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  };

  outputs =
    { self, nixpkgs }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "aarch64-darwin"
      ];
      forAllSystems =
        f:
        nixpkgs.lib.genAttrs systems (
          system: f (import ./nix/project.nix { pkgs = nixpkgs.legacyPackages.${system}; })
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
      checks = forAllSystems (project: project.tasks // { task-runner = project.taskRunner; });

      formatter = forAllSystems (project: project.formatter);
    };
}
