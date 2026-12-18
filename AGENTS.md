# Working in this repository

The environment is the rulebook. Do not look for conventions in prose: run the gates and read what they say.

- `nix develop` gives every tool at its pinned version and installs the git hooks. `task` on its own lists every command.
- `task ci` is exactly what CI runs. If it passes, the change is acceptable.
- `task format` fixes formatting. `task generate` rewrites the generated files after a contract, a limit or the ask table changes.
- A rule is a check in the repository (`biome.json`, `rules/ast-grep`, `scripts/check-*.mjs`, `nix/hooks.nix`), never a sentence here. To add one, add the check and a way to see it fail: a rule test, a mutant, a seeded mistake in a model, or a case in `task selftest`.
- What the product must do is in `docs/spec.md`. Its invariants, I1 to I11, are the names the tests and the models use.
