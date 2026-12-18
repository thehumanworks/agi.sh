# agi.sh

Two-way notifications between AI agents and a person. An agent posts a notice or an ask to a channel, you answer on your iPhone, and subscribed agents are told through MCP Events that a response is ready to fetch.

The build has not started yet. The spec and the task list are in [docs/spec.md](docs/spec.md).

## Development

The Nix flake owns the tooling and the commands. With Nix installed, nothing else needs installing.

```sh
nix develop     # a shell with every tool at its pinned version
task            # list the project's tasks
task check      # run the fast gates
```

Outside that shell every task also runs as `nix run .#<task>`, for example `nix run .#check`.

Tool versions are pinned by `flake.lock`. Tasks are defined in `nix/tasks.nix`.

Entering `nix develop` installs the git hooks from `nix/hooks.nix`: formatting, lint, structural rules and a secret scan on each commit, then types and tests before a push.
