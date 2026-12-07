# Organizations, roles and API keys

## Organizations

Every account belongs to one organization. A new account starts in its own private organization and is the owner of it. Everyone in the same organization sees the same traces, dashboards and alerts data, and the organization has its own settings: name, slug, default environment, logo and [retention](/self-hosting/deployment#retention).

Admins and owners edit these under **Settings** (`PATCH /api/orgs/me`):

- **Slug:** 3 to 40 characters, lowercase letters, digits and dashes. It must be unique on the instance.
- **Retention:** whole days, `0` keeps traces forever, up to `3650`.
- **Logo:** an image upload.

## Roles

There are four roles, in increasing order: `viewer`, `member`, `admin`, `owner`. Role checks run on the API, so they apply to the web app and to scripts alike.

| Role | Can do |
|---|---|
| `viewer` | Read traces, dashboards and notes. Read-only otherwise. |
| `member` | Everything a viewer can, plus: star traces, add notes, replay a trace, send traces (ingest), and create, edit, rotate and revoke their own API keys. |
| `admin` | Everything a member can, plus: delete traces, edit organization settings and logo, invite members, change member roles, remove members, and rotate or reveal the organization's webhook secret. |
| `owner` | Everything an admin can, plus: transfer ownership, delete all traces of the organization, and delete the organization. |

Routes that are not restricted above (reading data, your own account settings, sessions, 2FA) are open to every role.

Roles are enforced for signed-in users. API keys are limited separately, by scope (see below).

### Invites

Admins and owners invite people from **Settings -> Members**, with an e-mail address and a role of `admin`, `member` or `viewer`. You cannot invite someone as owner.

- LLM Lens does not send the invitation e-mail itself. The API returns an invite link (`<FRONTEND_URL>/invite/<token>`) that you pass on yourself, so set `FRONTEND_URL` correctly.
- An invite expires after 7 days. Inviting the same address again after it expired replaces the old invite.
- The invited person signs in (or signs up) with the **same e-mail address** and accepts the invite. It is rejected if the address differs.
- With `REGISTRATION_ENABLED=false`, someone with a pending invite can still create an account. Everyone else cannot.
- Someone who is the only owner of an organization that still has other members cannot accept an invite to another organization until they transfer ownership or delete their own.

You can change a member's role (except your own and the owner's) or remove them. A removed member is moved to a new private organization of their own.

### Transfer ownership

The owner can hand over the organization to another **active** member by e-mail (`PATCH /api/orgs/me/owner`). The new person becomes the owner and the previous owner becomes an `admin`. You cannot transfer to yourself, and changing someone's role to `owner` through the normal role change is refused.

## API keys

API keys are for apps and CI that send traces to LLM Lens. They belong to the user who created them (members and above can create them) and look like `llmlens_sk_<env>_...`. The full key is shown once, when it is created or rotated. Only a hash is stored afterwards.

Create them under **Settings -> API keys**, or with `POST /api/keys`:

| Field | Values | Default |
|---|---|---|
| `name` | any non-empty string | required |
| `env` | `production`, `staging`, `ci`, `dev` | `production` |
| `scopes` | any of `read`, `write`, `replay`, `export`, `delete` | `["read", "write"]` |

Traces ingested with a key get the key's `env` unless the log carries its own `metadata.env`.

### Scopes

API-key requests may only call the trace endpoints below. Every other route (account, organization, keys) answers `403` with "API keys can only send and read traces - sign in to use this endpoint".

| Scope | Allows |
|---|---|
| `write` | `POST /api/traces/<provider>` (all ingest endpoints) |
| `read` | `GET /api/traces`, `GET /api/traces/:id`, `GET /api/traces/:id/notes`, `GET /api/orgs/me/stats` |
| `export` | `GET /api/export/traces`, `GET /api/export/usage` (the `read` scope works too) |
| `replay` | `POST /api/traces/:id/replay` |
| `delete` | `DELETE /api/traces/:id`, `DELETE /api/traces` |

The key's owner still passes the role checks that guard these routes for signed-in users: `replay` needs the owner to be `member` or higher, and `delete` needs `admin` or higher.

::: tip
Use one key per app and environment, with the `write` scope only. A leaked key can then only add traces.
:::

### Status, rotate and revoke

- **Disable / enable:** `PATCH /api/keys/:id` with `{ "status": "disabled" }` or `"active"`. A disabled key is rejected with `401 Invalid API key`. You can also change `name` and `scopes` this way.
- **Rotate:** `POST /api/keys/:id/rotate` issues a new secret for the same key. Update your app with it.
- **Revoke:** `DELETE /api/keys/:id` removes the key for good.
- The key list shows the prefix, the last four characters and when it was last used.

## Two-factor authentication

Any user can turn on TOTP two-factor authentication in the web app's settings:

1. Start setup. The API returns a secret, an `otpauth://` URI and a QR code for an authenticator app.
2. Confirm with a 6-digit code. LLM Lens then returns recovery codes (10 by default, in the form `xxxxx-xxxxx`). They are shown once, store them somewhere safe.
3. From then on, signing in with a password asks for a code as a second step. A recovery code works in place of an authenticator code.

You can disable 2FA with a valid code or recovery code, and regenerate recovery codes with a fresh authenticator code. Failed code attempts are rate limited and lock out after repeated failures.

## Sessions

Signing in creates a session tied to the sign-in token. The token expires after `JWT_TTL` (default `30d`) and stops working as soon as its session is revoked.

- The session list shows each device, IP address and last activity, and marks the current one.
- You can revoke any single session, or sign out the current one.
- Changing your password signs out every other device.
- When SMTP is configured, a new sign-in sends an alert e-mail. Each user can turn this off with the `signinAlerts` preference.

Sign-in and registration are rate limited per client (`AUTH_RATE_LIMIT_MAX`, default 10 per minute). Behind a proxy, set [`TRUST_PROXY`](/self-hosting/deployment#reverse-proxy) so the limit and the session IPs use the real client address.
