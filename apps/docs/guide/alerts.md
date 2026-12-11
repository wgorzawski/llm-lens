# Alerts and integrations

LLM Lens checks your production traffic for problems and tells you through the channels you connect. There is no separate cron job or worker. The API process runs the checks itself.

## Requirements

- **SMTP** for e-mail. Set `SMTP_HOST` (plus `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`). Without `SMTP_HOST`, e-mail is off and the settings page hides it. See [Configuration](/self-hosting/configuration#e-mail).
- **`FRONTEND_URL`** if you want alerts to link back to the dashboard.
- Slack, PagerDuty and the webhook need no server configuration, only the URL or key in your notification settings.

## Alerts

Alerts are configured per user under **Settings -> Notifications**. The API checks every user every 5 minutes. Only production traffic counts: traces whose environment is `production` or not set. Traffic from the organization the user belongs to is included.

| Alert | Fires when | Default threshold |
|---|---|---|
| Error rate | at least that percentage of calls failed in the last 10 minutes, with at least 10 calls | `5` % |
| p95 latency | the p95 duration over the last 15 minutes is at or above the threshold, with at least 10 timed calls | `5000` ms |
| Daily cost | today's spend (UTC day) reached the ceiling | `50` USD |

All three are on by default. Thresholds are stored in the `alertThresholds` preference (`errorRatePct`, `latencyP95Ms`, `dailyCostUsd`). A daily cost threshold of `0` disables that alert.

### Cooldowns

- Error rate and latency alerts fire at most once per hour each.
- The daily cost alert fires once per UTC day.

## Digests

Digests are plain-text e-mails, sent to the user's e-mail address only (not to Slack or the others):

- **Daily summary:** once a day, from 08:00 in the user's timezone. Covers the last 24 hours. On by default.
- **Weekly recap:** Fridays from 17:00 in the user's timezone. Covers the last 7 days. Off by default.

Each digest shows calls, failures, cost (with the change against the previous period), p50 and p95 latency, and the five busiest trace names.

## Channels

Alerts go to every channel you have connected. Each channel is delivered independently, with a 5-second timeout, and a failing channel does not block the others.

| Channel | Setup | Notes |
|---|---|---|
| E-mail | SMTP on the server | Subject is `[LLM Lens] <title>`; plain text body |
| Slack | an incoming webhook URL | Posts `{ "text": ... }` with a severity icon, the title in bold, the message and a link |
| PagerDuty | an Events API v2 routing key | Triggers an event with `dedup_key` `llm-lens:<userId>:<kind>`, source `llm-lens` and the alert's severity. Alerts only, not digests |
| Webhook | an http(s) URL without credentials | JSON `POST`, no redirects followed, see below |

Use the test button in the settings (`POST /api/users/me/notifications/test` with a `channel` of `email`, `slack`, `pagerduty` or `webhook`) to check a channel. The test is sent from the server, because Slack and others refuse browser requests.

### Webhook payload

Alerts are posted as JSON:

```json
{
  "event": "alert",
  "alert": {
    "kind": "error_rate",
    "title": "Error rate 12% in the last 10 minutes",
    "text": "6 of 50 production LLM calls failed (threshold 5%).",
    "severity": "critical",
    "url": "https://llmlens.example.com/?status=err",
    "data": { "calls": 50, "errors": 6, "errorRatePct": 12 }
  }
}
```

- `kind` is `error_rate`, `latency_p95` or `daily_cost`. A test message has `"event": "notification.test"` and `kind: "test"`.
- `severity` is `critical` for error rate and `warning` for latency and cost.
- `url` is only present when `FRONTEND_URL` is set.
- `data` is `{ calls, errors, errorRatePct }` for error rate, `{ calls, p95Ms }` for latency and `{ day, costUsd, calls }` for daily cost.

The same webhook URL also receives a `trace.created` event for every ingested trace:

```json
{ "event": "trace.created", "trace": { "id": "...", "messages": [], "usage": {}, "metadata": {} } }
```

Delivery is best effort. A failing endpoint does not fail the ingest.

### Verifying the signature

Every outbound webhook carries an `X-LLM-Lens-Signature` header signed with the organization's webhook secret (Settings → Members, admin only):

```
X-LLM-Lens-Signature: t=1765280000,v1=5f8a…
```

`v1` is the HMAC-SHA256, hex-encoded, of `<t>.<raw body>` where `t` is the unix timestamp in seconds. The timestamp is part of the signed payload, so a captured header cannot be replayed for another time; reject signatures older than a few minutes.

To verify in Node (raw body as a string):

```js
import { createHmac, timingSafeEqual } from "node:crypto";

function verify(header, rawBody, secret, toleranceSeconds = 300) {
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=")));
  const t = Number(parts.t);
  // parts.v1 is missing on a malformed header, and Buffer.from("abc", "hex") is empty:
  // both have to come back as false instead of throwing
  if (!Number.isFinite(t) || !parts.v1) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - t) > toleranceSeconds) return false;
  const expected = createHmac("sha256", secret).update(`${t}.${rawBody}`).digest();
  const got = Buffer.from(parts.v1, "hex");
  // timingSafeEqual throws a RangeError when the two buffers differ in length
  return got.length === expected.length && timingSafeEqual(got, expected);
}
```

In Python:

```python
import hashlib, hmac, time

def verify(header: str, raw_body: bytes, secret: str, tolerance_seconds: int = 300) -> bool:
    parts = dict(p.split("=", 1) for p in header.split(","))
    t, v1 = parts.get("t"), parts.get("v1")
    if not t or not v1:
        return False
    try:
        if abs(time.time() - int(t)) > tolerance_seconds:
            return False
        expected = hmac.new(secret.encode(), f"{t}.".encode() + raw_body, hashlib.sha256).digest()
        return hmac.compare_digest(expected, bytes.fromhex(v1))
    except ValueError:  # t is not a number, or v1 is not hex
        return False
```

The secret is revealed and rotated in Settings → Members (`POST /api/keys/webhook-secret/reveal` and `/rotate`). After a rotation, keep accepting the previous secret for a few minutes if your receiver stores only one at a time.

### Private addresses

Slack and webhook URLs are resolved before every request, and private, loopback and link-local addresses are refused (SSRF protection). If your webhook must reach an internal service on a trusted instance, set `ALLOW_PRIVATE_WEBHOOKS=true`.

## Sign-in alerts

Separate from threshold alerts: when SMTP is configured, each sign-in sends an e-mail with the IP address and device. Turn it off with the `signinAlerts` preference.
