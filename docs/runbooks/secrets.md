# Secrets

Doppler project `agi-sh` is the source for Worker secrets. Each config is separate.

| Environment | Config | Destination |
| --- | --- | --- |
| Local | `dev` | Ignored `.dev.vars` next to the local Worker config. Use test values, not live keys. |
| Staging | `stg` | Worker `agi-sh-staging` at `agi-staging.thehuman.sh` |
| Production, including the hostname proofs | `prd` | Worker `agi-sh` at `agi.thehuman.sh` |

## What goes where

| Name | Purpose |
| --- | --- |
| `OWNER_EMAIL` | The one address permitted by the Access policy. Keep the policy and the secret in sync. |
| `APNS_KEY_ID` | ID of the Apple push key. |
| `APNS_TEAM_ID` | Apple Developer team that issued the key. |
| `APNS_PRIVATE_KEY` | Complete `.p8` signing key, including line breaks. Needed from P7. |

Only these four names go to the Worker. The [local template](../../.dev.vars.example) has empty values. The Access issuer and application audience are configuration, not credentials. Neither the app nor the agents have a shared client secret.

For `stg` and `prd`, also set `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` in the matching Doppler config. Scope the token to editing that Worker. These are for deployment, never Worker bindings. Supply a read-only `DOPPLER_TOKEN` scoped to that config through the operator's secret manager or a protected deployment environment. Pull requests and local checks need none of these.

Keep Apple distribution credentials and provisioning profiles in EAS. Use the signed-in Expo account or an `EXPO_TOKEN` from Doppler for builds only. OAuth tokens belong in the client credential store (Keychain on iOS). Device tokens and per-subscription webhook signing secrets are private runtime data in the owner's Inbox, not deployment settings.

## Sync or rotate

1. Update the selected config in Doppler. Do not put values in command arguments or logs.
2. From the repo root, run `nix run .#sync-secrets -- --dry-run`. This prints the names only, without contacting either provider.
3. With the Worker already deployed, run `nix run .#sync-secrets -- staging` or, with production approval, `nix run .#sync-secrets -- production`. To set just the identity before push exists, append `OWNER_EMAIL`. Omitted bindings are untouched. A missing or blank requested value stops the whole update.
4. Treat the [bulk update](https://developers.cloudflare.com/changelog/post/2026-06-03-bulk-secrets-api/) as a deployment. Verify sign-in or a test push on that host before revoking the previous key. If a key leaked, revoke it immediately, then replace it and sync again.
