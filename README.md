# agi.sh

Two-way notifications between AI agents and a person. An agent posts a notice or an ask to a channel, you answer on your iPhone, and subscribed agents are told through MCP Events that a response is ready to fetch.

The build has not started yet. The spec and the task list are in [docs/spec.md](docs/spec.md).

## Development

Needs Node 24 and pnpm 12.

```sh
pnpm install
pnpm check
```

`pnpm check` typechecks every package. The `test`, `test:prop`, `formal:tla` and `formal:lean` scripts exist at the root and fill in as their tasks land (section 8 of the spec).
