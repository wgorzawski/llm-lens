import { createHmac, timingSafeEqual } from "node:crypto";
import { sendEmail } from "./email";
import { safeFetch } from "./safe-fetch";

// Delivery of alerts and digests to the channels a user connected in Settings ->
// Notifications: e-mail (when SMTP is configured), Slack incoming webhook, PagerDuty
// (Events API v2 routing key) and the generic outbound webhook.

const DELIVERY_TIMEOUT_MS = 5000;

export interface NotificationPrefs {
  slackWebhookUrl?: string;
  pagerdutyKey?: string;
  outboundWebhookUrl?: string;
}

export interface Notification {
  /** Stable id of the condition, e.g. "error_rate" - used for PagerDuty de-duplication */
  kind: string;
  title: string;
  /** Plain-text body */
  text: string;
  severity: "info" | "warning" | "critical";
  /** Link to the dashboard, if FRONTEND_URL is set */
  url?: string;
  data?: Record<string, unknown>;
}

const SLACK_ICONS = {
  critical: ":rotating_light:",
  warning: ":warning:",
  info: ":information_source:",
} as const satisfies Record<Notification["severity"], string>;

async function post(url: string, body: string, headers: Record<string, string> = {}): Promise<void> {
  const res = await safeFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body,
  }, DELIVERY_TIMEOUT_MS);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

/**
 * Signs a webhook body with the org's webhook secret, as
 * `X-LLM-Lens-Signature: t=<unix seconds>,v1=<hex>` where `v1` is the
 * HMAC-SHA256 of `<t>.<body>`. The timestamp is inside the signed payload so
 * a captured header cannot be replayed for another time.
 */
export function signWebhook(body: string, secret: string, unixSeconds = Math.floor(Date.now() / 1000)): string {
  const mac = createHmac("sha256", secret).update(`${unixSeconds}.${body}`).digest("hex");
  return `t=${unixSeconds},v1=${mac}`;
}

/**
 * Receiver side of {@link signWebhook}: constant-time check with a 5-minute replay window.
 * This is a reference implementation for receivers, kept beside the signer so the format and
 * the snippets in guide/alerts.md cannot drift; the API itself only calls signWebhook.
 */
export function verifyWebhookSignature(
  header: string,
  body: string,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
  toleranceSeconds = 300,
): boolean {
  const parts = new Map(header.split(",").map((p) => [p.slice(0, p.indexOf("=")), p.slice(p.indexOf("=") + 1)]));
  const t = Number(parts.get("t"));
  const v1 = parts.get("v1");
  if (!Number.isFinite(t) || !v1) return false;
  if (Math.abs(nowSeconds - t) > toleranceSeconds) return false;
  const expected = createHmac("sha256", secret).update(`${t}.${body}`).digest();
  const got = Buffer.from(v1, "hex");
  return got.length === expected.length && timingSafeEqual(got, expected);
}

export async function sendSlack(url: string, n: Notification): Promise<void> {
  const icon = SLACK_ICONS[n.severity];
  await post(url, JSON.stringify({ text: `${icon} *${n.title}*\n${n.text}${n.url ? `\n<${n.url}|Open LLM Lens>` : ""}` }));
}

export async function sendPagerDuty(routingKey: string, n: Notification, userId: string): Promise<void> {
  await post("https://events.pagerduty.com/v2/enqueue", JSON.stringify({
    routing_key: routingKey,
    event_action: "trigger",
    dedup_key: `llm-lens:${userId}:${n.kind}`,
    payload: {
      summary: `${n.title} - ${n.text.split("\n")[0]}`.slice(0, 1024),
      source: "llm-lens",
      severity: n.severity,
      custom_details: n.data ?? {},
    },
    ...(n.url ? { links: [{ href: n.url, text: "LLM Lens" }] } : {}),
  }));
}

export async function sendWebhook(url: string, n: Notification, webhookSecret?: string): Promise<void> {
  const body = JSON.stringify({ event: n.kind === "test" ? "notification.test" : "alert", alert: n });
  const headers: Record<string, string> = webhookSecret ? { "X-LLM-Lens-Signature": signWebhook(body, webhookSecret) } : {};
  await post(url, body, headers);
}

/**
 * Sends a notification to every connected channel. Returns the channels that got it and
 * the ones that failed; never throws.
 */
export async function notify(
  user: { id: string; email: string },
  prefs: NotificationPrefs,
  n: Notification,
  opts: { email?: boolean; pagerduty?: boolean; webhookSecret?: string } = { email: true, pagerduty: true }
): Promise<{ sent: string[]; failed: Array<{ channel: string; error: string }> }> {
  const jobs: Array<[string, Promise<unknown>]> = [];
  if (opts.email !== false) {
    jobs.push(["email", sendEmail(user.email, `[LLM Lens] ${n.title}`, `${n.text}${n.url ? `\n\n${n.url}` : ""}`).then((ok) => {
      if (!ok) throw new Error("SMTP is not configured");
    })]);
  }
  if (prefs.slackWebhookUrl) jobs.push(["slack", sendSlack(prefs.slackWebhookUrl, n)]);
  if (prefs.pagerdutyKey && opts.pagerduty !== false) jobs.push(["pagerduty", sendPagerDuty(prefs.pagerdutyKey, n, user.id)]);
  if (prefs.outboundWebhookUrl) jobs.push(["webhook", sendWebhook(prefs.outboundWebhookUrl, n, opts.webhookSecret)]);

  const results = await Promise.allSettled(jobs.map(([, job]) => job));
  const sent: string[] = [];
  const failed: Array<{ channel: string; error: string }> = [];
  results.forEach((r, i) => {
    const channel = jobs[i][0];
    if (r.status === "fulfilled") sent.push(channel);
    else failed.push({ channel, error: (r.reason as Error)?.message ?? String(r.reason) });
  });
  return { sent, failed };
}
