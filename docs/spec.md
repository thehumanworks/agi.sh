# agi.sh v1 spec: two-way notifications between agents and you

| | |
| --- | --- |
| Status | Agreed baseline, merged 18 December 2026. Changes arrive as pull requests. |
| Date | 18 December 2026 |
| Supersedes | The direction plan page, on the phone app and on sign-in |
| Name | agi.sh |

## 1. What we are building

An agent posts a message to a channel you own. The message is either a **notice** (one way) or an **ask** (a question with a small form). Your iPhone shows it and you answer. The answer is stored against the message ID, and every agent subscribed to that channel is told through MCP Events that a response is ready to fetch.

```mermaid
sequenceDiagram
    participant A as Agent
    participant N as agi.sh on Cloudflare
    participant P as Your iPhone
    A->>N: post_ask (channel, form)
    N-->>A: message_id
    N->>P: push notification
    P->>N: your answer
    N-->>A: event ask.resolved (message_id)
    A->>N: get_response (message_id)
    N-->>A: the stored answer
```

Agents that cannot receive events make one call, `wait_for_response`, that stays open until you answer.

## 2. Decisions this spec is built on

| # | Decision | Your answer | What it means for the build |
| --- | --- | --- | --- |
| 1 | Build it all on Cloudflare | Accepted | Workers, Durable Objects with SQLite, Access. Two pieces cannot live there: Apple's push service, which is the only way to reach the phone, and a macOS build machine to produce the IPA. |
| 2 | Phone app | Rejected as a web app | Native iPhone app built with Expo (not Swift), latest Expo SDK, Liquid Glass, installed on your iPhone Air from an IPA. No App Store submission. |
| 3 | Agent-written HTML in a sandbox, plus ready-made forms | Accepted | Ready-made forms first, sandboxed HTML as its own release (see assumption 2). |
| 4 | MCP Events as the main return path, a wait call as fallback | Accepted | One event type, `ask.resolved`. One fallback tool, `wait_for_response`. |
| 5 | Local terminal agents first, cloud agents second | Accepted | Claude Code and Pi are built and proven first. Codex cloud tasks follow within the same first release (see assumption 1). |
| 6 | Owner plus a token per agent | Rejected | No pasted tokens anywhere. Sign-in is OAuth through your Cloudflare Zero Trust organisation, and MCP clients register themselves. |
| 7 | Built for you first, shaped for more users later | Accepted | A sign-in flow, no sign-up flow. Every record carries its owner. |
| 8 | First release limited to agent asks and your answers | Accepted | You cannot start a conversation with an agent from the phone in v1. |
| 9 | Hostname | Accepted | `agi.thehuman.sh` |

### Assumptions where your answers left room

Correct any of these and only the task order changes, not the design.

- **Assumption 1, settled. Codex is in release 1.** I first read decision 5 as putting Codex in a second release. On 18 December 2026 you moved webhook delivery, and then the Codex layer on top of it, into release 1. Local agents are still built and proven first, and phase X sits in front of phase A.
- **Assumption 2. Agent-written HTML is release 2.** It is the riskiest surface (someone else's markup on your phone), so it gets its own threat model and release.
- **Assumption 3. The product follows the ntfy idea** of channels you post to, with answers added. This was never confirmed.
- **Assumption 4. Sign-in uses Cloudflare Access managed OAuth** on the service itself: Access is the OAuth server, clients register dynamically, and the Worker receives a signed identity assertion. Its documentation says it accepts private URL schemes for native apps, so the iPhone app uses the same flow. If a proof in phase P fails, the fallback is our own OAuth server in the Worker (`@cloudflare/workers-oauth-provider`) with Access as its identity provider.
- **Assumption 5. Agents act as you.** With one owner and no per-agent tokens, every signed-in client has the owner's rights. A message can carry a self-declared `from` label ("Claude Code, repo x") for display only.
- **Assumption 6. Push goes straight from the Worker to Apple's push service**, not through Expo's push service, to keep the moving parts on Cloudflare.
- **Assumption 7. Install a private IPA without the App Store.** [P6](proofs/P6.md) used the paired Mac and Xcode's automatic development signing. Expo internal distribution is also approved, but a cloud-built device IPA needs an ad hoc profile. The Linux development machines cannot build iOS apps.

## 3. Scope

### Releases

| Release | Contains | Phases |
| --- | --- | --- |
| 1 | Channels, notices, asks with ready-made forms, the iPhone app with push, stored responses, events over stream and poll for Claude Code and Pi, events by signed webhook for any HTTPS receiver, Codex cloud tasks through a plugin, the wait fallback, the product webpage | F, P, C, S, M, W, X, A |
| 2 | Agent-written HTML forms in a sandbox | H |

### In scope for v1

- One owner (you), any number of channels, any number of connected agents.
- Agent interface over MCP (Streamable HTTP). Phone interface over a small HTTPS API.
- Sign-in through Cloudflare Zero Trust for agents and for the phone app.
- Signed webhook delivery of `ask.resolved` to an HTTPS receiver that subscribes, with retries from a durable outbox.
- Codex cloud tasks, through a plugin and those webhooks.
- A public product webpage at `https://agi.thehuman.sh/`.

### Out of scope for v1

- Messages you start from the phone (decision 8).
- Sign-up, sharing a channel with another person, teams.
- App Store or TestFlight distribution, Android, iPad layouts, a web client.
- Attachments, images and files in messages.
- A command-line client for shell scripts. It fits the design (same OAuth sign-in) and is the natural next addition.
- Waking an agent that has exited. The response stays stored and is fetched when the agent next looks.
- Delivery through your existing MCP portal. Whether a portal passes events through is unknown.

## 4. How it works

### 4.1 Concepts

| Thing | Meaning |
| --- | --- |
| Owner | The signed-in person. Identified by the subject of the Access identity assertion. |
| Channel | A named stream of messages belonging to one owner, for example `deploys`. Created on first post. Can be muted or archived from the phone. |
| Message | A notice or an ask, with a stable ID returned to the agent when it posts. |
| Form | What an ask shows: approve or deny, a choice, short text, or (release 2) agent-written HTML. |
| Response | Your answer to an ask. Stored once, against the message ID, and never changed. |
| Event | A record that an ask was resolved. Appended to the owner's event log and delivered to subscribers. |
| Device | An iPhone registered to receive push notifications. |

IDs are prefixed and sortable by creation time: `msg_`, `rsp_`, `evt_`, `dev_`, `sub_`.

### 4.2 Life of an ask

An agent posts an ask, and it is open. Then exactly one thing happens to it: you answer it, its deadline passes (`expire`), or the agent withdraws it (`cancel`).

<!-- generated:ask-states -->

```mermaid
stateDiagram-v2
    [*] --> open
    open --> answered: answer
    open --> expired: expire
    open --> cancelled: cancel
    answered --> [*]
    expired --> [*]
    cancelled --> [*]
```

<!-- /generated:ask-states -->

The diagram is generated from the table the code executes, `packages/protocol/src/ask-machine.ts`, so it cannot disagree with it.

A notice has no lifecycle. It is posted, pushed and listed.

### 4.3 Invariants

These are the promises the system makes. Tests, models and proofs refer to them by number.

| # | Invariant |
| --- | --- |
| I1 | Every message has one owner and one channel, fixed when it is created. |
| I2 | An ask is in exactly one of: open, answered, expired, cancelled. The last three are final and never change. |
| I3 | A response exists for a message if and only if that message is an answered ask. There is at most one response per message. |
| I4 | Each move into a final state appends exactly one `ask.resolved` event, in the same transaction. No event exists without its move. |
| I5 | Event positions strictly increase within an owner's log. An event's ID never changes, however often it is delivered. |
| I6 | A subscriber that resumes from a cursor it was given receives every later matching event, in order, unless it is told history was truncated. |
| I7 | Repeating a write with the same idempotency key has the effect of doing it once and returns the same result. |
| I8 | No read or write crosses owners. |
| I9 | `wait_for_response` never misses an answer: if the ask is resolved before the call returns, the call returns that result, not `open`. |
| I10 | A webhook delivery is attempted only for an active, unexpired subscription whose owner still has access. Every attempt for one event carries the same event ID. Attempts are bounded. |
| I11 | Release 2. Agent-written HTML cannot make network requests, navigate, or read anything outside its own document. Its only output is one values object. |

### 4.4 Architecture

```mermaid
flowchart LR
    subgraph Agents
      CC[Claude Code]
      PI[Pi]
      CX[Codex cloud task]
      WH[Webhook receiver]
    end
    subgraph Cloudflare
      AC[Access: sign-in and OAuth]
      W[Worker at agi.thehuman.sh]
      DO[(Inbox Durable Object per owner, SQLite)]
      SITE[Product page, static assets]
    end
    APNS[Apple push service]
    APP[iPhone app]
    CC -- MCP over HTTP --> AC
    PI -- MCP over HTTP --> AC
    CX -- MCP over HTTP --> AC
    APP -- HTTPS API --> AC
    AC --> W
    W --> DO
    W --> SITE
    DO -- push --> APNS
    APNS --> APP
    DO -. signed webhook .-> WH
    WH -.- CX
```

- **Worker.** One Worker serves the public product page at `/`, the MCP endpoint at `/mcp` and the phone API at `/api/v1/*`. Its `workers.dev` address and preview URLs are switched off so nothing bypasses Access.
- **Access.** One Access application with managed OAuth protects `/mcp` and `/api/*`. Its policy allows only the owner. The Worker also verifies the identity assertion on every request.
- **Inbox Durable Object.** One per owner, backed by SQLite. It is the single source of truth, serialises writes, and uses alarms for expiry, push retries, retention and webhook retries.
- **Events.** The official MCP TypeScript SDK and its events extension serve `ask.resolved`. The event type reads from the stored event log, so any Worker instance can serve any subscriber, and a subscriber that reconnects resumes from its cursor. Long streams will be cut by the platform from time to time; correctness rests on cursor resume, not on a connection staying up.
- **Core logic.** State machine, validation, cursors, limits and payload building live in a package with no Workers imports. This is what the property tests and the formal models target, and it runs under Node as well as in the Worker.

### 4.5 Agent interface (MCP)

| Tool | Input | Result |
| --- | --- | --- |
| `post_notice` | `channel`, `body`, optional `title`, `priority`, `from`, `idempotency_key` | `message_id` |
| `post_ask` | `channel`, `title`, `form`, optional `body`, `expires_in_s`, `priority`, `from`, `idempotency_key` | `message_id`, `expires_at` |
| `get_response` | `message_id` | `status`, and `response` when answered |
| `wait_for_response` | `message_id`, optional `timeout_s` | Same as `get_response`. Returns `open` on timeout so the agent can call again. |
| `cancel_ask` | `message_id` | `status` |
| `list_messages` | optional `channel`, `status`, `limit`, `cursor` | Messages and a next cursor. Lets an agent recover after a gap. |
| `list_channels` | none | Channels |

Ready-made forms:

| Kind | Agent supplies | You see | Stored response |
| --- | --- | --- | --- |
| `approve` | Optional button labels, `allow_comment` | Two buttons and an optional note | `{ decision: "approved" or "denied", comment? }` |
| `choice` | 2 to 10 options of `{ id, label }`, `multiple` | A list to pick from | `{ selected: [id, ...] }` |
| `text` | Optional `placeholder`, `multiline`, `max_length` | A text field | `{ text }` |
| `html` (release 2) | HTML and a schema of expected values | The page in a sandbox | `{ values }` |

The one event type:

```text
name        ask.resolved
arguments   { channel?: string, message_id?: string }   no arguments means all your channels
payload     { message_id, channel, outcome: "answered" | "expired" | "cancelled" }
delivery    poll, push and signed webhook
replay      yes, the cursor is a position in the owner's event log
```

The payload carries identifiers only. The answer itself is fetched with `get_response`, so event text never carries content written by someone else into an agent's context.

### 4.6 Phone interface (HTTPS API)

| Method and path | Purpose |
| --- | --- |
| `GET /api/v1/me` | Who is signed in |
| `GET /api/v1/messages` | List, filtered by channel and status, paged |
| `GET /api/v1/messages/{id}` | One message with its form and, if answered, its response |
| `POST /api/v1/messages/{id}/response` | Answer an ask. Takes an `Idempotency-Key` header. The first valid answer wins; later ones get a conflict with the final state. |
| `DELETE /api/v1/messages/{id}` | Delete a message |
| `GET /api/v1/channels` | List channels |
| `PATCH /api/v1/channels/{slug}` | Title, mute, archive |
| `POST /api/v1/devices` | Register this phone for push |
| `DELETE /api/v1/devices/{id}` | Remove it |

### 4.7 Sign-in

- **Agents.** The agent's MCP client gets a 401 from `/mcp`, discovers the OAuth server, registers itself, and opens your browser to the Access sign-in. In Claude Code this is the `/mcp` command. Nothing is copied or pasted.
- **Phone.** The app runs the same authorisation code flow with PKCE in the system sign-in sheet and returns through the private URL `sh.thehuman.agi:/oauth/callback`. Tokens are kept in the Keychain and refreshed silently.
- **Sessions.** Short access tokens (15 minutes) and a long grant, as Access recommends for agents. Access re-checks its policy at each refresh, so removing the owner from the policy ends every session.
- **No sign-up.** The sign-in screen has one button. Someone not in the Access policy is refused by Access.
- **Owner.** One email address, the one you sign in to Zero Trust with. It is set in the Access policy and held in the secrets store as `OWNER_EMAIL`, not in this repository. Your organisation offers three login methods today (one-time PIN, Google and one OIDC provider); the application keeps only one-time PIN, so sign-in is a single step.

### 4.8 Push

The Worker signs a provider token with an Apple push key held as a Worker secret and posts to Apple's push service. A notification's collapse ID is the message ID, so a retry never shows twice. Asks and notices use different notification categories so the phone can offer actions. Muted channels store the message and send nothing.

### 4.9 Limits and targets

<!-- generated:limits -->

| Limit | Value |
| --- | --- |
| Channel name | Matches `^[a-z0-9-]{1,48}$` |
| Title | 120 characters |
| Body | 4,000 characters, shown as plain text |
| Sender label | 80 characters |
| Choice options | 2 to 10, each label up to 80 characters |
| Button label | 24 characters |
| Text answer | 2,000 characters |
| Agent HTML (release 2) | 64 KiB, values 16 KiB |
| Ask deadline | 24 hours by default, 7 days at most |
| Posting rate | 60 messages a minute per owner |
| Retention | 30 days |
| Wait call | Holds 50 seconds by default and 600 at most. Send progress immediately and every 25 seconds when requested ([P4](proofs/P4.md)) |
| List page | 50 messages by default, 100 at most |
| Idempotency key | Matches `^[A-Za-z0-9_.:-]{8,128}$` |

<!-- /generated:limits -->

The table above is generated from `packages/protocol/src/limits.ts`, which every schema takes its bounds from.

| Target | Value |
| --- | --- |
| Post to notification on the lock screen | Within 5 seconds, 95th percentile |
| Answer to event on an open stream | Within 2 seconds, 95th percentile |
| Answer to return of an open wait call | Within 1 second |

### 4.10 Security rules

- Every request under `/mcp` and `/api` must carry a valid Access identity assertion. The Worker checks signature, audience, issuer and expiry itself.
- Every query is scoped to the owner from that assertion. The Durable Object is addressed by owner ID.
- Message text from agents is displayed as plain text. No markup is interpreted outside the release 2 sandbox.
- Event payloads carry identifiers only.
- Logs never contain message bodies, answers, tokens or push keys.
- Secrets live in Doppler and in Worker secrets, never in the repository.
- Webhook destinations must be HTTPS, public, verified by a signed challenge, and are never followed through redirects.
- Agent HTML (release 2) follows I11.

## 5. Engineering requirements

These apply to every task. A task is not done until they hold.

### 5.1 Repository layout

```text
apps/worker        Cloudflare Worker and the Inbox Durable Object
apps/mobile        Expo iPhone app
apps/site          Product webpage, built to static files the Worker serves
packages/core      Pure logic: state machine, validation, cursors, limits, signing. No Workers imports.
packages/protocol  Shared schemas and types for tools, API and events
formal/tla         TLA+ models, their configurations and their seeded mistakes
nix/               The project definition: tools, tasks and git hooks
rules/             Structural rules (ast-grep) and their tests
scripts/           The checks the tasks run
plugins/codex      Codex plugin
proofs/            Throwaway code for phase P
docs/              This spec, decision records, runbooks, proof evidence
```

One pnpm workspace inside a Nix flake. The flake provides every tool and defines every command (5.2).

### 5.2 Tools, versions and commands

The Nix flake is the project definition. `flake.nix` and `nix/` provide every tool at a version pinned by `flake.lock`, and define every command as a task: `task <name>` inside `nix develop`, or `nix run .#<name>` from anywhere. `task` on its own lists them. Nothing else needs installing, and no command lives only in a document.

Packages from npm are pinned to exact versions by `pnpm-lock.yaml`. A structural rule rejects a version range in any `package.json`, and `task versions` fails when `package.json` or `.nvmrc` disagree with the flake's Node and pnpm.

Three of the things we depend on are in beta: MCP Events in Claude Code, Expo SDK 59, and hegel. An upgrade of any dependency, or of `flake.lock`, is its own pull request.

| Dependency | Pinned by | Note |
| --- | --- | --- |
| Node, pnpm, Biome, ast-grep, gitleaks, the TLA+ tools, actionlint | `flake.lock` | |
| `@hegeldev/hegel`, vitest, zod, TypeScript | `pnpm-lock.yaml` | hegel is beta, breaking changes possible |
| `@modelcontextprotocol/server` | `pnpm-lock.yaml`, 2.6.0 in the P2 proof | The events extension is marked experimental. MCP protocol revision 2026-07-28 is required for events |
| `wrangler`, `@cloudflare/vitest-pool-workers` | `pnpm-lock.yaml`, once S1 adds them | |
| Expo SDK | `pnpm-lock.yaml`, 59.0.5 with React Native 0.89.1 | [P6: phone and simulator](proofs/P6.md). Move to the stable 59 release when it ships |

### 5.3 Rules the environment enforces

A requirement that a machine can check is a check, not a sentence in this document. Each rule below lives in the repository, runs in `task ci`, and comes with a way to see it fail: a rule test, a mutant, a seeded mistake in a model, or a case in `task selftest`.

| Rule | Where it lives |
| --- | --- |
| Formatting and lint for TypeScript, JavaScript, JSON and CSS, with no unused variables or imports and no explicit `any` | `biome.json` |
| Nix files are formatted, and workflows pass actionlint | `nix/tasks.nix` |
| TypeScript is strict, with `noUncheckedIndexedAccess`, in every package | `tsconfig.base.json` |
| `packages/core` and `packages/protocol` import no runtime, read no clock, use no ambient randomness and do no I/O | `rules/ast-grep/core-*.yml` |
| A type or lint suppression carries its reason | `rules/ast-grep/ts-suppression-needs-reason*.yml` |
| Dependencies are exact versions | `rules/ast-grep/exact-dependency-versions.yml` |
| The apps never render raw HTML | `rules/ast-grep/no-raw-html.yml` |
| A GitHub Action is pinned to a commit | `rules/ast-grep/workflow-actions-pinned.yml` |
| A property test uses hegel and names the property or invariant it checks, and that name exists in this document | `rules/ast-grep/prop-test-*.yml`, `scripts/check-spec.mjs` |
| A property can fail: some deliberately broken implementation makes it fail | `task mutants` |
| A model invariant can fail: some seeded mistake breaks exactly that invariant | `task models` |
| Generated files match the code they come from: the TLA+ ask table and the generated parts of this document | `task generated` |
| This document keeps its structure: every task has its three parts, dependencies exist and form no cycle, every catalogue entry is used, every model in the catalogue exists, and every command named outside the task list exists | `scripts/check-spec.mjs` |
| No secret is committed | gitleaks, in the commit hook and in `nix flake check` |

Every ast-grep rule must have a test file, or `task rules` fails. Rules for code that does not exist yet arrive with that code, such as `expo-doctor` with the app (M1).

### 5.4 Git hooks

Entering `nix develop` installs the hooks. They are defined in `nix/hooks.nix` and run the same tools, at the same versions, as CI.

| Hook | Runs |
| --- | --- |
| pre-commit | On the staged files: Biome, nixfmt, the structural rules and their tests, actionlint, the spec check, gitleaks |
| pre-push | Typecheck, unit tests, property tests on the `dev` profile, the generated-file check, and TLC when a model or the ask table changed |

Hooks are a convenience, CI is the gate. Skipping a hook locally never lets a change merge.

### 5.5 CI

One workflow, `.github/workflows/ci.yml`, runs on every pull request and on `main`. Its one job, `ci`, is required for merge and has two steps: `nix flake check`, which builds every task and runs the commit hooks over every file, and `nix run .#ci`, which runs every gate. The workflow has no logic of its own, so what passes locally passes there.

`task ci` runs `check` (versions, lint, structural rules, generated files, types), then `selftest`, `test`, `prop` on the `ci` profile, `mutants` and `models`.

Gates join `task ci` together with the code they cover: integration tests inside the Workers runtime (S1), the app's typecheck, component tests and `expo-doctor` (M1), the site build, browser tests and Lighthouse budget (phase W).

A nightly run executes every property with 10,000 cases.

### 5.6 Test levels

| Level | Tool | Used for |
| --- | --- | --- |
| Unit | vitest | Small pure functions, tables of cases |
| Property | hegel under vitest, in Node | The invariants in 4.3 |
| Integration | vitest in the Workers runtime | Worker, Durable Object, alarms, API and MCP handlers |
| End to end | Scripted MCP client against staging | The whole loop |
| Device | Checklist with screenshots or a recording | Push, sign-in, Liquid Glass, forms |
| Harness | A real Claude Code, Pi or Codex session, transcript kept | The claims on the product page |

Evidence for device and harness checks is stored in `docs/proofs/<task id>.md`.

### 5.7 Property-based testing with hegel

hegel (`@hegeldev/hegel`) is the property-based testing engine for this project. It is documented for Node, Bun, Deno and browsers, not for the Workers runtime, which is one reason the logic lives in `packages/core` and runs under Node.

Rules:

1. Every invariant in 4.3 that can be stated over inputs has at least one hegel property, and the test title names the invariant.
2. Anything with state is tested with hegel's stateful runner (`hegel.stateful.run`): rules for each operation, invariants checked after every step.
3. The store is tested against a simple in-memory model: the same random operations go to both and the visible results must match.
4. Profiles: `dev` runs 200 cases per property, `ci` is derandomised so failures reproduce, `nightly` runs 10,000.
5. A failure that hegel finds is shrunk and committed as an explicit example on that property, so it runs first forever after.
6. A property must be able to fail. `task mutants` runs the properties against deliberately broken implementations and rejects a property that none of them makes fail.
7. Async properties use `hegel.testAsync`. Time and randomness are injected, never read from the environment.

Property catalogue:

| ID | Property | Style | Invariant |
| --- | --- | --- | --- |
| PBT-1 | IDs are unique and sort by creation time | Plain | I1 |
| PBT-2 | `validateResponse` accepts every response generated from a form and rejects every mutation that breaks it. Arbitrary JSON never makes it throw. | Plain | I3 |
| PBT-3 | Any sequence of post, answer, cancel, expire and replayed operations keeps the ask state machine within I2, I3, I4 and I7 | Stateful | I2, I3, I4, I7 |
| PBT-4 | Each contract schema accepts every valid value unchanged, refuses a value broken in one way, holds its limits exactly, and never throws on arbitrary JSON | Plain | 4.5, 4.6, 4.9 |
| PBT-5 | The SQLite store and the in-memory model give the same results for any operation sequence across two owners | Stateful, model-based | I1, I8 |
| PBT-6 | Reading events from any cursor with any page size yields exactly the later events, once each, in order. Filters return exactly the matching events. | Plain | I5, I6 |
| PBT-7 | Cursors round-trip. An arbitrary string decodes to a cursor or a typed error and never throws. | Plain | I6 |
| PBT-8 | The rate limiter never admits more than the limit in any window, for any arrival pattern | Plain | 4.9 |
| PBT-9 | A push payload is always valid JSON of at most 4,096 bytes, and truncation never splits a character | Plain | 4.8 |
| PBT-10 | Any mutated or re-signed identity assertion is rejected | Plain | I8 |
| PBT-11 | For any interleaving of answer, wait and timeout, the wait call's result satisfies I9 | Async | I9 |
| PBT-12 | For any pattern of network failures while answering from the app, at most one response is stored and the app ends showing the stored one | Stateful | I3, I7 |
| PBT-13 | A subscription ID is deterministic and unaffected by argument key order. Subscribe is an upsert. Unsubscribe is idempotent. | Stateful | I10 |
| PBT-14 | Sign then verify succeeds and agrees with the `standardwebhooks` library. Any change to ID, timestamp or body fails. | Differential | I10 |
| PBT-15 | For any failure pattern: attempts stay within the maximum, delays never shrink, the event ID is constant, and nothing is sent after a 410, a 413, an unsubscribe or expiry. | Stateful | I10 |
| PBT-16 | Release 2. The fixed prelude with the content policy is always a prefix of the wrapped document and agent bytes appear once, after it. Values are accepted exactly when they match the declared fields and size. | Plain | I11 |

### 5.8 Formal verification

Formal methods are used where a bug would break the core promise and where tests are weakest: concurrency, crashes and retries. Everything else is covered by tests.

**TLA+, checked with TLC in CI.** For behaviour over time with several actors and failures.

| ID | Model | Actors and failures modelled | Checked |
| --- | --- | --- | --- |
| TLA-1 | `AskLifecycle` | Two answer submissions (two devices, or a retry), an agent cancel, the expiry alarm, a crash between steps | Safety: I2, I3, I4, I7. Liveness: an answer sent while the ask is open is eventually stored or refused with the final state. |
| TLA-2 | `EventDelivery` | The event log, a subscriber on a stream or on poll that disconnects, crashes and resumes from its saved cursor, a caller of `wait_for_response`, a server restart | Safety: I5, I6, I9. Liveness: every event eventually reaches a subscriber that keeps reconnecting, and every wait call returns. |
| TLA-3 | `WebhookOutbox` | Outbox, retries with backoff, a failing receiver, refresh, expiry, unsubscribe, access revoked, a restart | Safety: I10, and no retry after 410 or 413. Liveness: every event is eventually acknowledged or abandoned, never stuck. |

Each model is written before the code it describes, states its checked size in its header, and names its invariants after the I-numbers. A model that cannot fail proves nothing, so each takes a constant `Bug`, and `<Model>.bugs.json` maps every seeded mistake to the one invariant it must break. `task models` requires the model to pass as configured, each mistake to break exactly its invariant, and every invariant to be broken by some mistake.

**Keeping proofs tied to the code.** A proof about a model says nothing about the TypeScript unless the two agree. The ask state machine is defined once, as a table in `packages/protocol/src/ask-machine.ts`. The transition function executes that table. `task generate` writes it out as `formal/tla/AskTable.tla`, which the `AskLifecycle` model extends, and `task generated` fails when that file is out of date. The TLA+ invariants and the hegel stateful tests assert the same numbered invariants, so a change to one forces a look at the other.

**Not formally verified:** the OAuth flows (delegated to Access), Apple's push service, the MCP SDK's internals, and the user interface.

### 5.9 Definition of done for a task

- The task's own verification passes, and its output is pasted or linked in the pull request.
- `task ci` exits 0 and the `ci` job is green.
- New behaviour has tests at the right level from 5.6. New stateful logic has a hegel property.
- No secret, token or personal data in the diff.
- Docs touched by the change are updated in the same pull request.
- One task, one pull request.

## 6. What is known and what is not

Phase P distinguishes client transport checks from signed-in harness runs. Only the latter count towards the product page's support claims.

| Fact | Basis |
| --- | --- |
| `agi.thehuman.sh` serves the proof Worker on a custom domain, with `workers.dev` and previews off | [P1: Cloudflare API and live HTTPS checks](proofs/P1.md) |
| Your Zero Trust organisation `nothumanlabs` exists and already holds path-scoped Access applications and an MCP portal | Checked through the Cloudflare API |
| Access managed OAuth challenges `/mcp` and `/api` without protecting the homepage and accepts the exact iPhone callback | [P2: live discovery and policy checks](proofs/P2.md), [P8: native registration and simulator renewal](proofs/P8.md). The live PIN, token exchange and renewal still need a signed-in run |
| MCP Events: official extension, specification final (SEP-3415), extension in beta, three delivery modes, needs protocol revision 2026-07-28 | Specification read in full |
| The MCP TypeScript SDK served `demo.tick` by poll and stream in workerd and resumed from a saved cursor after a client crash | [P3: signed local fixture and live Access challenge](proofs/P3.md). Signed-in deployment and webhook delivery not verified |
| Claude Code 2.1.353 reached Access from a cold start and returned `open` after 600 seconds with progress. A silent four-minute call hit the default 60-second first-response timeout. | [P4: real CLI, scripted local model](proofs/P4.md). Paid interactive event wakes still unverified |
| Pi 1.10.0 completed 600-second waits with progress. The events extension 0.2.1 woke locally but did not use the built-in OAuth login. | [P5: two clients and the wait fallback](proofs/P5.md). Live owner sign-in and event wakes still unverified |
| Codex cloud events require a plugin and signed webhook delivery. The local plugin installed, but the documented draft differs from the SDK in discovery, callback errors and delivery IDs. | [X1: CLI handoff and receiver rehearsal](proofs/X1.md). No cloud task subscribed. Codex stays in release 1 |
| hegel for TypeScript: Node 20.11 or later, stateful testing, in beta | hegel documentation |
| The iPhone build has a development push entitlement. The Worker signed sandbox requests for a test receiver. | [P7: native builds, live route and simulated Apple responses](proofs/P7.md). Direct delivery to Apple and lock-screen timing are unverified |
| Liquid Glass views need iOS 26 | Expo documentation |
| An ad hoc IPA installs only on devices registered before the build | Expo documentation |
| Ad hoc install and push need a paid Apple Developer membership | Owner confirmed membership. [P6](proofs/P6.md) tested development signing, not ad hoc distribution or push |

## 7. What I need from you

| # | Need | For | Status |
| --- | --- | --- | --- |
| 1 | A paid Apple Developer Program membership | P6, P7, the app | You have it |
| 2 | An Apple push key created under that membership | P7 | A sandbox-capable key for `sh.thehuman.agi` is still needed |
| 3 | Your iPhone Air on iOS 27.3 | P6 | Matched the organisation's registered device and the development profile. Installed and launched |
| 4 | An Expo account for cloud builds | P6, M9 | Transfer to `not-human-labs` verified. Included builds only |
| 5 | The owner's email address for sign-in | P2 | Given. Kept out of this repository. |
| 6 | Claude Code v2.1.345 or later on a paid plan, and Pi with `pi-mcp-events` | P4, P5, A2, A3 | Needed at P4 |
| 7 | About ten minutes at each task marked **Needs you** | P, S12, M, A | As they come up |
| 8 | A ChatGPT workspace with cloud tasks where you can add a plugin | X1, X4 | Needed at X1 |

## 8. Tasks

Each task is one pull request with one check that says whether it is done. **Verify** is a command that must exit 0, or something that can be observed and recorded. Scripts named in a Verify line are created by that task. "PBT-n passes" means `PBT_PROFILE=ci task prop -t PBT-n` exits 0 and `task mutants` shows a broken implementation that PBT-n catches.

```mermaid
flowchart LR
    F[F Foundations] --> P[P Proofs]
    F --> C[C Core logic]
    F --> W[W Product page]
    P --> S[S Service]
    C --> S
    P --> M[M iPhone app]
    S --> M
    P --> X[X Codex events]
    S --> X
    M --> X
    S --> A[A Acceptance]
    M --> A
    W --> A
    X --> A
    A --> H[H HTML forms]
```

P, C and W can run side by side once F is in. S and M wait for the proof review (P9). In phase X the proof (X1) runs with the other proofs, the rest follows webhook delivery (S17 to S20), and its acceptance (X4) comes before release 1 (A6). A task marked **Needs you** needs you at a keyboard or with the phone in your hand for a few minutes; everything else can be done and checked without you.

### Phase F: foundations

**F1. Workspace scaffold**
- Depends on: nothing
- Do: pnpm workspace with the layout in 5.1, inside a Nix flake that provides Node and pnpm and defines the tasks (5.2). A shared strict `tsconfig.base.json`.
- Verify: on a clean clone, `nix run .#check` exits 0 and `nix flake check` builds every task.

**F2. Lint and format**
- Depends on: F1
- Do: the rules in 5.3 that need no code to exist: `biome.json`, the ast-grep rules with a test each, the spec check. Tasks `format`, `lint`, `rules` and `check`.
- Verify: `task check` exits 0. `task selftest` breaks a copy of the repository once per gate (an unused import with wrong formatting, a clock read in a pure package, a version range, a spec task with no Verify line) and requires each gate to object.

**F3. Pre-commit hooks**
- Depends on: F2
- Do: the hooks in 5.4, defined in the flake and installed on entering `nix develop`. gitleaks in the commit hook.
- Verify: `task selftest` installs the hooks into a throwaway copy and shows a badly formatted commit rejected, a commit containing a fake private key rejected, and a clean commit accepted.

**F4. Test runner and hegel**
- Depends on: F1
- Do: vitest for `packages/*`. `@hegeldev/hegel` pinned. A shared setup that registers the `dev`, `ci` and `nightly` profiles. Tasks `prop` and `mutants`.
- Verify: `task prop` exits 0. `task mutants` shows each broken implementation caught by the property that names it, and fails for a property that no mutant catches.

**F5. Formal toolchain**
- Depends on: F1
- Do: the TLA+ tools from the flake, `formal/tla`, and the `models` task with the seeded-mistake rule in 5.8.
- Verify: `task models` exits 0. `task selftest` adds a wrong move to the code's ask table, regenerates, and requires TLC to reject the model.

**F6. CI**
- Depends on: F2, F3, F4, F5
- Do: the workflow in 5.5 on every pull request and on `main`, the `ci` job required on `main`, and the nightly property run.
- Verify: a clean pull request is green. A throwaway pull request with a failing property is red. `gh api repos/thehumanworks/agi.sh/branches/main/protection` lists `ci` as a required check.

**F7. Secrets handling**
- Depends on: F1
- Do: `docs/runbooks/secrets.md` naming every secret and environment. Values in Doppler, pushed to Worker secrets by `scripts/sync-secrets.sh`. `.dev.vars.example` with names only.
- Verify: `gitleaks detect` exits 0 on the full history. `scripts/sync-secrets.sh --dry-run` lists the names it would set and prints no values.

### Phase P: proofs before the build

Throwaway code in `proofs/`. Each task ends with a short write-up in `docs/proofs/` holding the evidence. A failed proof is a valid result: it is recorded and the fallback in section 2 is taken.

**Temporary verification change, 19 December 2026.** The owner has deferred hands-on testing. For now, a proof can unblock the next proof using the strongest automated checks available. Keep the original Verify lines below as the live checklist. In each write-up, distinguish what ran against the real service, what used a fixture or simulator and what still needs a person, signing credentials or a device. Deferred checks are not passes or evidence of client support. CI, owner approval of P9 and release acceptance still apply.

**P1. Hostname and a hello Worker**
- Depends on: F1
- Do: a Worker on the custom domain `agi.thehuman.sh`, `workers.dev` and preview URLs off, `/healthz` returning the commit.
- Verify: `curl -s https://agi.thehuman.sh/healthz` prints the commit. The Worker's `workers.dev` address does not answer with it.

**P2. Access sign-in on the protected paths** (Needs you)
- Depends on: P1
- Do: an Access application with managed OAuth covering `/mcp` and `/api/*`, a policy that allows only the owner's email address, through one-time PIN, `/` left public. The Worker returns the verified identity at `/api/whoami`.
- Verify: `curl -si https://agi.thehuman.sh/mcp` returns 401 with a `WWW-Authenticate` header. The metadata it points to lists authorisation, token and registration endpoints. `curl -sI https://agi.thehuman.sh/` returns 200. After a sign-in from MCP Inspector, `whoami` returns your email. An identity outside the policy is refused. If managed OAuth cannot be scoped to paths, record that and repeat on a sibling hostname under `thehuman.sh`.

**P3. Toy events server**
- Depends on: P2
- Do: an MCP server on the Worker using the SDK's events extension on protocol 2026-07-28, with one tool `ping` and one replayable event `demo.tick`, appended to Durable Object storage by `POST /api/demo/fire`.
- Verify: `pnpm -F proofs events:check`, a scripted SDK client signed in through Access, prints PASS for each of: the event type is listed; a poll returns a fired event; an open stream receives a fired event within 2 seconds (95th percentile of 20) and heartbeats while idle; after the client is killed and restarted with its saved cursor, events fired in between arrive once and in order. The write-up records CPU time and Durable Object duration for a stream left idle for an hour.

**P4. Claude Code wakes on an event** (Needs you)
- Depends on: P3
- Do: connect a real Claude Code session to the toy server over HTTP with `CLAUDE_CODE_EXPERIMENTAL_MCP_EVENTS=1`, sign in with `/mcp`, subscribe to `demo.tick`.
- Verify: with the session idle, firing the event starts a turn that calls `ping` within 10 seconds, 3 times out of 3, one of them after 15 idle minutes. No token was pasted. Transcript and server log are in `docs/proofs/P4.md`, which also records what Claude Code does with a tool call held open for 50 seconds and for 4 minutes, to set the wait call's upper bound.

**P5. Pi wakes on an event** (Needs you)
- Depends on: P3
- Do: the same with Pi and `pi-mcp-events`.
- Verify: the same criteria as P4. If Pi cannot sign in through OAuth or cannot subscribe, the write-up says so and shows `wait_for_response`-style long calls working from Pi instead.

**P6. Expo skeleton on the iPhone Air** (Needs you)
- Depends on: F1
- Do: an `apps/mobile` skeleton on Expo SDK 59 with bundle ID `sh.thehuman.agi`, native tabs and one Liquid Glass surface. The device registered. An internal-distribution build.
- Verify: the IPA installs and opens on the iPhone Air. A screenshot shows the glass tab bar. `eas build:list --platform ios --limit 1` shows a finished internal build.

**P7. Push from a deployed Worker** (Needs you)
- Depends on: P1, P6
- Do: the Apple push key as a Worker secret. The skeleton app asks for permission and reports its device token. A Worker endpoint sends an alert to that token.
- Verify: with the app closed, the notification reaches the lock screen within 5 seconds, 3 times out of 3. The Worker log shows status 200 from Apple. If this cannot be made to work, repeat through Expo's push service and record the choice.

**P8. App sign-in through Access** (Needs you)
- Depends on: P2, P6
- Do: in the skeleton, the authorisation code flow with PKCE against the Access endpoints, redirect `sh.thehuman.agi:/oauth/callback` added to the allowed redirect addresses, tokens in the Keychain, refresh.
- Verify: the app shows the email from `/api/whoami`. With the access-token lifetime at its minimum, a call made after expiry succeeds with no browser prompt. After sign-out the next call returns 401.

**P9. Proof review** (Needs you)
- Depends on: P2 to P8
- Do: `docs/proofs/README.md` with one row per proof: what was tried, the result, the evidence. Decision records for how events are served, how sign-in works, how push is sent, and the shape of the hostname.
- Verify: every row links to evidence, and you approve the pull request. Phases S and M do not start before this.

### Phase C: core logic

All of this is pure code in `packages/core` and `packages/protocol`, runnable under Node.

**C1. Shared schemas**
- Depends on: F4
- Do: schemas and types for channel, message, the three ready-made forms, response, the tools, the event and the error body.
- Verify: PBT-4 passes.

**C2. IDs and clock**
- Depends on: F4
- Do: prefixed, time-sortable IDs. Clock and randomness passed in, never read globally.
- Verify: PBT-1 passes.

**C3. Form and response validation**
- Depends on: C1
- Do: for the three ready-made forms, the `Form` schema decides whether a form is valid and `validateResponse` decides whether a response answers it.
- Verify: PBT-2 passes.

**C4. TLA+ model of the ask lifecycle**
- Depends on: F5
- Do: TLA-1 as described in 5.8.
- Verify: `task models AskLifecycle` reports no violation of I2, I3, I4, I7 or the liveness property, and shows each seeded mistake breaking its invariant.

**C5. Ask state machine**
- Depends on: C2, C3, C4
- Do: a pure `transition(state, operation)` returning the new state and its effects (store the response, append the event), with idempotency keys.
- Verify: PBT-3 passes. A unit table covers every pair of state and operation.

**C6. Storage**
- Depends on: C5
- Do: SQL schema version 1 and a `Store` written against a minimal synchronous SQL driver, with drivers for Durable Object SQLite and for SQLite under Node. Migrations.
- Verify: PBT-5 passes under Node. A migration test builds the schema from empty.

**C7. Event log and cursors**
- Depends on: C6
- Do: append in the same transaction as the transition, `readEvents(cursor, max, filter)`, an opaque cursor codec.
- Verify: PBT-6 and PBT-7 pass.

**C8. TLA+ model of delivery and waiting**
- Depends on: F5
- Do: TLA-2 as described in 5.8.
- Verify: `task models EventDelivery` reports no violation of I5, I6, I9 or the liveness properties, and shows each seeded mistake breaking its invariant, the lost wake-up among them.

**C9. Limits and rate limiter**
- Depends on: C1
- Do: the size limits in 4.9 and a per-owner rate limiter with an injected clock.
- Verify: PBT-8 passes. Unit tests cover each limit at, below and above its edge.

**C10. Push payload builder**
- Depends on: C1
- Do: a pure function from a message to the push payload and headers: collapse ID equal to the message ID, a category per form kind, safe truncation.
- Verify: PBT-9 passes.

**C11. TLA+ model of the webhook outbox**
- Depends on: F5
- Do: TLA-3 as described in 5.8.
- Verify: `task models WebhookOutbox` reports no violation, and shows each seeded mistake breaking its invariant.

### Phase S: service on Cloudflare

**S1. Worker skeleton**
- Depends on: P9
- Do: routes for `/`, `/healthz`, `/mcp` and `/api/v1/*`. Wrangler configuration with a pinned compatibility date, `enable_request_signal`, logs on, `workers.dev` off. Generated binding types.
- Verify: `pnpm -F worker test` exits 0 in the Workers runtime. `pnpm -F worker exec wrangler deploy --dry-run` exits 0.

**S2. Identity check**
- Depends on: S1
- Do: middleware that verifies the Access identity assertion (signature against the team keys, audience, issuer, expiry) and exposes the owner. Everything under `/mcp` and `/api` requires it.
- Verify: integration tests with locally generated keys: valid passes; missing, expired, wrong audience, wrong issuer and bad signature each get 401. PBT-10 passes.

**S3. Inbox Durable Object**
- Depends on: S2, C6, C7
- Do: one SQLite-backed object per owner wrapping the core store, with typed methods.
- Verify: integration tests: post, read, answer and read again survive a restart of the object, and two owners never see each other's data.

**S4. Tools for posting**
- Depends on: S3, C5, C9
- Do: `post_notice`, `post_ask`, `cancel_ask` on `/mcp`, with idempotency keys and channels created on first post.
- Verify: `task e2e-mcp post` against a local Worker: the tools are listed with their schemas, two posts with one key return one ID, a cancelled ask reports `cancelled`.

**S5. Tools for reading**
- Depends on: S4
- Do: `get_response`, `list_messages`, `list_channels`.
- Verify: `task e2e-mcp read`: an answered ask returns its stored value, and paging returns every message once.

**S6. Phone API: reads**
- Depends on: S3
- Do: `GET /api/v1/me`, `/messages`, `/messages/{id}`, `/channels`. One error format. An OpenAPI description generated from the schemas.
- Verify: an integration test per endpoint. `pnpm -F worker openapi --check` confirms the description is current.

**S7. Phone API: answer**
- Depends on: S6, C3
- Do: `POST /api/v1/messages/{id}/response` with `Idempotency-Key`.
- Verify: integration tests: 50 concurrent answers store exactly one and return 49 conflicts carrying the final state; a replay with the same key returns the original success.

**S8. Expiry**
- Depends on: S4
- Do: an alarm that resolves asks at their deadline.
- Verify: an integration test with controlled time: after the alarm the ask is `expired`, an answer gets a conflict, and exactly one event was appended.

**S9. Events**
- Depends on: S5, S7, S8, C8
- Do: `ask.resolved` served by poll and by stream from the event log, with the `channel` and `message_id` arguments, heartbeats and cursor resume.
- Verify: `task e2e-events --env staging`: the event reaches an open stream within 2 seconds of the answer (95th percentile of 20); a reconnect with an old cursor replays what was missed, once and in order; a subscription filtered to another channel receives nothing.

**S10. Wait fallback**
- Depends on: S5, S7, C8
- Do: `wait_for_response`, holding up to `timeout_s`, sending progress while it waits, returning `open` on timeout.
- Verify: PBT-11 passes. Integration tests: an answer during the wait is returned within 1 second; a timeout returns `open` and the next call returns the answer.

**S11. Device registration**
- Depends on: S6
- Do: `POST /api/v1/devices` and `DELETE /api/v1/devices/{id}`.
- Verify: integration tests: registering the same token twice leaves one device, and a deleted device is gone.

**S12. Push dispatch** (Needs you)
- Depends on: S11, S4, C10
- Do: on post, send to the owner's devices unless the channel is muted. Provider token cached and rotated. Retry on 429 and 5xx by alarm. Drop a device when Apple says it is unregistered.
- Verify: integration tests against a fake push endpoint assert headers, payload and retry behaviour. On staging, posting an ask puts a notification on the phone within 5 seconds, 3 times out of 3.

**S13. Channels**
- Depends on: S6
- Do: `PATCH /api/v1/channels/{slug}` for title, mute and archive.
- Verify: integration tests: a muted channel stores the message and sends no push; an archived channel refuses posts with a clear error.

**S14. Abuse limits and safe logs**
- Depends on: S4, C9
- Do: the rate limiter on posting. Structured logs with no message bodies, answers or tokens.
- Verify: integration tests: the 61st post in a minute gets 429 with `Retry-After`; a test captures the logs of a full loop and finds no body or answer text in them.

**S15. Retention and deletion**
- Depends on: S6
- Do: an alarm that removes messages after 30 days, and `DELETE /api/v1/messages/{id}`.
- Verify: an integration test with controlled time.

**S16. Environments and deploys**
- Depends on: S1, F6, F7
- Do: staging at `agi-staging.thehuman.sh` and production at `agi.thehuman.sh`. Staging deploys on merge to `main`, production on manual approval. A smoke test after each deploy. A rollback runbook.
- Verify: a workflow run is green, `/healthz` on each host reports the deployed commit, and a rollback has been rehearsed on staging and noted in the runbook.

**S17. Webhook subscriptions**
- Depends on: S9, C11
- Do: `events/subscribe` and `events/unsubscribe`, stored durably with owner, address, event name, canonical arguments, secret and expiry. A deterministic ID. Refresh and secret rotation.
- Verify: PBT-13 passes. An integration test shows subscriptions surviving a restart.

**S18. Callback verification and destination rules**
- Depends on: S17
- Do: HTTPS only, public addresses only, no redirects, a signed challenge before activation compared in constant time, the documented error on failure.
- Verify: integration tests against a fake receiver: a wrong echo, a timeout, a redirect, plain HTTP and a private address are each refused with the documented error.

**S19. Signed delivery**
- Depends on: S17
- Do: Standard Webhooks headers and signature, the subscription ID header, one event per request, bodies of at most 256 KiB.
- Verify: PBT-14 passes. A receiver using the reference library verifies a real delivery.

**S20. Outbox and retries**
- Depends on: S18, S19
- Do: a durable outbox driven by alarms. Five attempts with waits of 5 seconds, 30 seconds, 2 minutes and 5 minutes. The same event ID, a new timestamp and signature each time. Stop on 410 and 413, after expiry and after unsubscribe. Access re-checked at delivery.
- Verify: PBT-15 passes. Against a flaky receiver every event is acknowledged once, with at most five attempts and none after unsubscribe.

### Phase M: iPhone app

**M1. App shell** (Needs you)
- Depends on: P9
- Do: Expo SDK 59, native tabs for Inbox, Channels and Settings, Liquid Glass surfaces on iOS 26 with a plain fallback, light and dark, build profiles for development and preview.
- Verify: `pnpm -F mobile typecheck` and `npx expo-doctor` exit 0. The preview build installs. Screenshots of each tab in light and dark are in `docs/proofs/M1/`.

**M2. Sign-in** (Needs you)
- Depends on: M1, S2
- Do: the flow chosen in P9. One button, no sign-up. Tokens in the Keychain, silent refresh, sign-out.
- Verify: component tests for token storage and refresh. On the device: sign in, close and reopen and still be signed in, sign out and land on the sign-in screen.

**M3. API client and cache**
- Depends on: M2, S6, S7
- Do: a typed client from `packages/protocol`. A cached list for offline viewing. Answers sent with one idempotency key each and retried.
- Verify: tests against a mock server pass. PBT-12 passes.

**M4. Inbox and detail** (Needs you)
- Depends on: M3
- Do: open asks first, then recent notices. A detail view. Pull to refresh. Empty and error states.
- Verify: component tests pass, and device screenshots are recorded.

**M5. Ready-made forms** (Needs you)
- Depends on: M4
- Do: approve or deny with an optional note, pick one or several, short text. Answered and expired asks are read-only and show what was sent.
- Verify: component tests assert that each control produces a response accepted by `validateResponse`. On the device, answer one ask of each kind and confirm `get_response` returns the same values.

**M6. Push and deep links** (Needs you)
- Depends on: M4, S12
- Do: the permission prompt, device registration, a tap that opens the right ask, a badge equal to the number of open asks, a refresh when a push arrives while the app is open.
- Verify: a device checklist with the app closed, in the background and open: the push arrives and a tap lands on the ask in all three. A recording is saved.

**M7. Channels and settings** (Needs you)
- Depends on: M4, S13
- Do: list, mute and archive channels. Sign out. Version and environment.
- Verify: after muting a channel on the phone, a notice posted to it produces no push and still appears in the list.

**M8. Answer from the lock screen** (Needs you, not release-blocking)
- Depends on: M5, M6
- Do: Approve and Deny actions on the notification for approve asks.
- Verify: long-press, Approve, and `get_response` reports `approved` within 5 seconds with the app never opened.

**M9. Release build and install runbook** (Needs you)
- Depends on: M5, M6, M7
- Do: the preview build as an IPA, and `docs/runbooks/ios-install.md` covering device registration, install, and renewing the profile when it expires.
- Verify: a fresh install on the iPhone Air following only the runbook. Settings shows the version of the git tag.

### Phase W: product webpage

**W1. Content and support matrix**
- Depends on: F1
- Do: copy for the headline, how it works, what you see on the phone, how to connect each harness, security and privacy, and questions. A `support-matrix.json` marking each harness `proven`, `documented` or `not supported`, where `proven` must link to a proof file.
- Verify: `pnpm -F site check:claims` fails when the copy or the matrix says proven without an existing proof file. You approve the copy.

**W2. Build and serving**
- Depends on: W1
- Do: a static site in `apps/site`, served by the Worker at `/`.
- Verify: `pnpm -F site build` exits 0. In the Workers runtime `/` returns the page and `/mcp` still requires sign-in. A browser test with JavaScript off finds every section heading and the connect steps.

**W3. Design**
- Depends on: W2
- Do: a responsive layout in light and dark, a phone mock that plays the ask and answer loop and respects reduced motion, a social preview image, icons.
- Verify: browser screenshots at 390, 768 and 1440 pixels in light and dark are committed. A test asserts no sideways scroll at 390 pixels. The accessibility scan reports no serious or critical issue.

**W4. Quality gates**
- Depends on: W3, F6
- Do: a Lighthouse budget on mobile of at least 95 for performance, accessibility, best practices and search. A link checker. No third-party requests. At most 300 KB transferred.
- Verify: the `site` job is green, and is shown red once with a deliberately heavy image.

**W5. Publish**
- Depends on: W4, S16
- Do: live at `https://agi.thehuman.sh/`, public, with `robots.txt`, a sitemap and security headers.
- Verify: `curl -sI https://agi.thehuman.sh/` returns 200 with the headers. `curl -si https://agi.thehuman.sh/mcp` still returns 401. Lighthouse against production meets W4.

### Phase X: Codex events

**X1. Codex proof** (Needs you)
- Depends on: P3. Run it alongside the other proofs.
- Do: package the toy server as a plugin, have a cloud task subscribe, deliver a signed webhook by hand.
- Verify: the server log shows the subscribe, the callback verification and a delivery acknowledged with a 2xx. The task transcript shows it reacted, 3 times out of 3. Differences from the final events specification are written down. If it fails for reasons on OpenAI's side, the Codex layer leaves release 1, the rest of the release goes ahead without it, and that is recorded.

**X2. Codex dialect**
- Depends on: X1, S17
- Do: advertise events and accept requests in the shapes OpenAI documents, and send no gap or terminated messages to that client.
- Verify: `task e2e-codex-dialect` replays the request and response examples from OpenAI's documentation as fixtures and passes.

**X3. Plugin**
- Depends on: X2, S20
- Do: the plugin manifest and install steps in `plugins/codex`, with sign-in through Access.
- Verify: the plugin page lists the tools and `ask.resolved`. Screenshot in `docs/proofs/X3.md`.

**X4. Codex acceptance** (Needs you)
- Depends on: X3, M9
- Do: a cloud task subscribes, you answer on the phone, the task reacts and fetches by ID.
- Verify: 3 runs out of 3. Stopping monitoring stops delivery: the log shows the unsubscribe and no later attempt. Matrix and page updated.

### Phase A: acceptance and release 1

**A1. Scripted full loop**
- Depends on: S9, S10, S12, S20
- Do: `task e2e-loop`: a scripted MCP client posts an ask, a scripted phone answers through the API, the client receives `ask.resolved` on its stream, fetches by ID and compares. A second mode turns events off and uses the wait call. A third subscribes a scripted HTTPS receiver by webhook and verifies the signature with the reference library.
- Verify: `task e2e-loop --env staging` passes all three modes 20 times out of 20.

**A2. Claude Code acceptance** (Needs you)
- Depends on: A1, M9
- Do: a real session against staging posts an ask, you answer on the phone, the session wakes on the event and fetches the response by ID.
- Verify: 5 runs out of 5, plus one with events off using the wait call. No token pasted. Transcript and recording in `docs/proofs/A2.md`.

**A3. Pi acceptance** (Needs you)
- Depends on: A1, M9
- Do: the same with Pi, on the path P5 showed to work.
- Verify: 5 runs out of 5, evidence in `docs/proofs/A3.md`.

**A4. Instructions for agents**
- Depends on: A2
- Do: `docs/agents.md` and a short snippet for `CLAUDE.md` or `AGENTS.md`: when to send a notice or an ask, how to subscribe, how to fall back, never to put secrets in a message.
- Verify: a fresh Claude Code session given only the snippet and the server completes the loop unaided. Transcript kept.

**A5. Security checks**
- Depends on: A1
- Do: `docs/security.md` with a table of threats. `task e2e-security` covering: no access without sign-in, a second identity refused, no cross-owner read, oversize input refused, a repeated answer refused, `workers.dev` closed.
- Verify: `task e2e-security --env staging` exits 0, and every threat row links to its test.

**A6. Release 1**
- Depends on: A2 to A5, W5, X4
- Do: update the support matrix and the page from the proofs. Tag `v1.0.0`. Deploy to production.
- Verify: `task e2e-loop --env production` passes, the product page is live, and the rollback runbook has been rehearsed.

### Phase H: agent-written HTML forms (release 2)

**H1. Threat model and design note**
- Depends on: A6
- Do: a decision record covering the web view settings, the content policy, the bridge and the limits. Every threat gets a test ID.
- Verify: you approve it, and each test ID exists as a pending test.

**H2. Server support**
- Depends on: H1
- Do: `form.kind = "html"` with the HTML stored verbatim, a schema of expected values, and responses validated against it within the size limits.
- Verify: the values half of PBT-16 passes. Integration tests refuse oversize HTML and values that do not match.

**H3. Wrapper builder**
- Depends on: H1
- Do: a pure function that places agent HTML after a fixed prelude carrying the content policy and the bridge script.
- Verify: the prefix half of PBT-16 passes. A WebKit browser test loads ten hostile fixtures and records no network request and no navigation.

**H4. App renderer** (Needs you)
- Depends on: H3, M5
- Do: a web view with no shared cookies or storage and navigation blocked, whose only channel out is `submit(values)`. A banner saying the content was written by an agent.
- Verify: on the device, fixtures that try a fetch, an image beacon, a link tap, a redirect, a form post and a popup reach nothing, checked against the request log of a test host. A benign fixture submits and its response is stored.

**H5. Round trip** (Needs you)
- Depends on: H2, H4
- Do: values from the page become the stored response, and an answered ask shows a read-only summary.
- Verify: end to end: an agent posts the fixture form, the phone submits, and `get_response` returns the same values.

**H6. Templates and docs** (Needs you)
- Depends on: H5
- Do: three examples for agents: a multi-field form, a change approval with a diff, a table of options. `docs/agents.md` updated.
- Verify: each example passes the H3 fixture checks and renders on the device. Screenshots recorded.

## 9. Risks

| Risk | What we do about it |
| --- | --- |
| Three betas at once: MCP Events in Claude Code, Expo SDK 59, hegel | Exact pins, proofs before the build, upgrades as their own pull requests |
| An agent that has exited cannot be woken | The response stays stored and `get_response` or `list_messages` finds it later. The product page says so plainly. |
| The platform cuts long-lived streams | Subscribers resume from a cursor. That path is modelled (TLA-2) and tested (PBT-6, S9). |
| Access managed OAuth may not scope to paths, or a client may not complete it | P2 and P8 find out first. Fallbacks: a sibling hostname, or our own OAuth server backed by Access. |
| Codex depends on OpenAI's side, where custom plugin subscriptions have open bug reports | It sits behind its own proof (X1). If the proof fails on OpenAI's side, the Codex layer leaves release 1 and the rest ships without it. |
| Webhook delivery is written before a real Codex delivery has been seen | It follows the Standard Webhooks format, acceptance (A1) drives it with a scripted receiver that verifies with the reference library, and X1 runs early to compare against a real Codex delivery. |
| Push cannot be exercised in local development | A fake push endpoint in tests, and a real phone check on staging (S12) |
| The ad hoc profile expires and only registered devices can install | The install runbook (M9) covers renewal |
| A looping agent floods the phone | Rate limit, channel mute, collapse IDs |
| Text written by others steering an agent through an event | Event payloads carry identifiers only |
| Agent HTML on the phone | Its own release, threat model and hostile fixtures (phase H) |
| The formal models drift from the code | The ask table is defined once in the code and generated into the TLA+ model, and `task generated` fails on drift. Shared invariant numbers tie the other models to the stateful tests |

## 10. Open questions

None.

Answered on 18 December 2026:

- You have a paid Apple Developer membership.
- Expo's cloud build is fine for producing the IPA.
- The product is called agi.sh.
- Signed webhook delivery, its outbox and the Codex layer on top of it are part of release 1.
- Expo cloud builds can be started without asking. If the account's included builds run out, I ask and you pay.
- Lean is not used. TLC and the tests cover the ask table exhaustively, and a paging proof would be about a Lean model, not the SQL.
- The owner is the email address you use with Zero Trust, signing in with a one-time PIN.
- The repository is public on GitHub, so the product page can link to it and nothing private may be committed.

## Sources

- MCP Events overview: https://modelcontextprotocol.io/extensions/events/overview
- MCP Events specification: https://github.com/modelcontextprotocol/ext-events
- MCP TypeScript SDK, events: https://ts.sdk.modelcontextprotocol.io/v2/servers/events.html
- Claude Code, MCP events: https://code.claude.com/docs/en/mcp
- Pi, built-in MCP client: https://docs.pi.dev/latest/mcp
- Pi events extension: https://github.com/sanity-labs/pi-mcp-events
- OpenAI, MCP Events for plugins: https://developers.openai.com/plugins/build/mcp-events
- Cloudflare Access managed OAuth: https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/managed-oauth/
- hegel for TypeScript: https://hegel.dev/typescript
- Expo SDK 59 beta: https://expo.dev/changelog/sdk-59-beta
- Expo internal distribution: https://docs.expo.dev/build/internal-distribution/
