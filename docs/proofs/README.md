# P9. Proof review

19 December 2026. **Recommendation: start the service and iPhone app after owner approval.** The private inbox opens on the Air. We have not observed an agent and phone sign in as the same owner, exchange an answer and wake a real session. Nor have we seen an Apple alert. Approval selects the design, not a supported client or a release.

## Evidence

Each link opens the test record and its remaining checks. A local result is not a result against the deployed service.

| Trial | Live service or device | Local test or simulator | Still to verify |
| --- | --- | --- | --- |
| [P1. Hostname](P1.md) | HTTPS served the expected commit. `workers.dev` and previews were off. | Not needed. | None for this proof. |
| [P2. Access](P2.md) | Public `/` returned 200. Protected paths challenged with 401. The policy tester allowed only the owner. | Inspector read the identity with a signed test assertion. Six negative cases returned 401. | Complete the PIN in Inspector and check `whoami`. |
| [P3. Poll and stream](P3.md) | The Worker deployed and the client registered with Access. | Poll, heartbeat and ordered replay after a crash passed. Stream p95 was 502.5 ms over 20 ticks. | Repeat signed in on Cloudflare and measure an idle hour there. The 3.54 s CPU figure is local; 450 GB-s is an estimate. |
| [P4. Claude Code](P4.md) | Cold login reached Access after the metadata fix. | The real CLI returned `pong` to a scripted model. A silent four-minute wait timed out at a minute; ten minutes with progress worked. | Three unprompted, signed-in `ping` calls within ten seconds each, one after 15 idle minutes. |
| [P5. Pi](P5.md) | The built-in client reached Access. The events extension could not authenticate. | The extension did not reuse a successful fixture login. With a test identity it woke three times, including after 15 minutes. Built-in waits worked with progress. | Sign in and answer a real wait. Require the P4 wake test before claiming event support. |
| [P6. Native shell](P6.md) | The development IPA opened on the Air and showed native tabs. | The Expo organisation's internal build was for a simulator. Local light, dark and large-text renders passed. | Switch tabs and check Reduce Transparency on the phone. EAS device distribution remains untested. |
| [P7. Push](P7.md) | The protected endpoint deployed. Build 3 is signed for the Air with sandbox push, not installed. | iOS showed the permission sheet. A test receiver verified three signed requests, not Apple delivery. | Configure the provider key. Match three Apple 200s to three closed-app lock-screen alerts, each within five seconds of sending. |
| [P8. Phone sign-in](P8.md) | Access accepted the exact callback. The installed build 2 showed the signed-out inbox. | The simulator exercised PKCE and Keychain storage with a simulated code exchange and renewal. | Check the owner's identity, silent refresh past the shortest permitted lifetime and 401 after sign-out. |
| [X1. Codex](X1.md) | The CLI installed the private plugin and reached Access. No cloud task subscribed. | A local receiver verified the challenge and three signed deliveries, then stopped on unsubscribe. | Connect a cloud task and match three acknowledgements to three real task reactions. |

## Decisions

### Events

Use the MCP SDK on `2026-07-28` for poll and stream. Commit each `ask.resolved` with the final state in the owner's SQLite log. Resume **after** the saved cursor, not from an in-memory connection. Send only the message ID, channel and outcome. Fetch the answer with `get_response`.

Keep `wait_for_response` at 50 seconds by default, 600 maximum. When requested, send progress immediately and every 25 seconds. Headers alone did not keep Pi waiting. Use Pi's built-in OAuth client and waits, not a pasted token for the extension.

Keep signed webhooks, the durable outbox and Codex in release 1. Isolate the [Codex dialect differences](X1.md#differences-to-carry-into-x2) from standard receivers. A missing cloud session is not an OpenAI failure.

### Sign-in

Use Access managed OAuth, dynamic client registration and authorisation code with S256 PKCE. Allow one owner by PIN, no sign-up or shared agent credential. Verify the Access assertion in the Worker and scope storage to its subject. Keep phone grants in the Keychain. Check that independently signed-in phone and agent clients reach the same inbox. If managed OAuth cannot complete the flow, use a Worker OAuth provider backed by Access.

### Push

Try the Worker directly against APNs first. This is provisional: development signing does not supply a provider key, and a queued request is not a delivery. Time from the actual send, excluding the proof's 12-second preparation delay. Repeat through Expo only if the deployed direct path fails with valid credentials.

### Hostname

Keep `agi.thehuman.sh`. Serve `/` and discovery publicly; protect `/mcp`, `/api` and their descendants. Keep `workers.dev` and preview URLs off. Path scoping worked, so a second production hostname is unnecessary.

The [original verification steps and release checks](../spec.md#8-tasks) still apply. Owner approval of this review is required before phases S and M start.
