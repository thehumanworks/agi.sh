# agi.sh

Two-way notifications between AI agents and a person. An agent posts a notice or an ask to a channel, you answer on your iPhone, and subscribed agents are told through MCP Events that a response is ready to fetch.

The spec and the task list are in [docs/spec.md](docs/spec.md). So far the repository holds the foundations: the contracts, the pure logic, the models and the gates.

## Development

The Nix flake owns the tooling and the commands. With Nix installed, nothing else needs installing.

```sh
nix develop     # a shell with every tool at its pinned version
task            # list the project's tasks
task check      # run the fast gates
```

Outside that shell every task also runs as `nix run .#<task>`, for example `nix run .#check`.

Tool versions are pinned by `flake.lock`. Tasks are defined in `nix/tasks.nix`. `task ci` is exactly what CI runs.

Rules are checks, not prose: each one lives in the repository and comes with a way to see it fail. `task selftest` breaks a copy of the repository once per gate and requires every gate to object.

Entering `nix develop` installs the git hooks from `nix/hooks.nix`: formatting, lint, structural rules and a secret scan on each commit, then types, tests, property tests and the generated-file check before a push.

## Contracts

`packages/protocol/src` is the one definition of what crosses a boundary: tool inputs and results, the event, the phone API, the limits, and the ask state machine as a table. The few files that restate it (the TLA+ ask table, and the state diagram and limits table in the spec) are written by `task generate`, and `task check` fails when they disagree with the code.

`formal/tla` holds the TLA+ models of the ask lifecycle, event delivery and the webhook outbox. The ask model extends `AskTable.tla`, which is generated from the same table the code executes. `task models` runs TLC on each model, then reruns it with each seeded mistake from `<Model>.bugs.json` and requires that mistake to break the invariant it names. An invariant that no seeded mistake breaks is rejected.

`packages/core` holds the pure logic. Its property tests (`task prop`) run on [hegel](https://hegel.dev), and `task mutants` reruns them against deliberately broken implementations: a property that no mutant can make fail is rejected.
