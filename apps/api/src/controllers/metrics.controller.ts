import { FastifyReply, FastifyRequest } from "fastify";
import { Controller, GET } from "fastify-decorators";
import { renderMetrics } from "../services/metrics";

const METRICS_ENABLED = process.env["METRICS_ENABLED"] === "true";
// Optional shared secret: send it as `Authorization: Bearer <token>` or `?token=`.
const METRICS_TOKEN = process.env["METRICS_TOKEN"] ?? "";

function tokenMatches(request: FastifyRequest): boolean {
  if (!METRICS_TOKEN) return true;
  const header = request.headers.authorization ?? "";
  if (header === `Bearer ${METRICS_TOKEN}`) return true;
  const queryToken = (request.query as { token?: string } | undefined)?.token;
  return queryToken === METRICS_TOKEN;
}

/**
 * Prometheus scrape endpoint (#86). Disabled by default - the route answers
 * 404 unless METRICS_ENABLED=true - and the preHandler auth hook skips it,
 * so a scraper does not need a JWT; METRICS_TOKEN guards it instead.
 */
@Controller("/metrics")
export class MetricsController {
  @GET()
  async metrics(request: FastifyRequest, reply: FastifyReply) {
    if (!METRICS_ENABLED) {
      return reply.status(404).send({ error: "Not Found" });
    }
    if (!tokenMatches(request)) {
      return reply.status(401).send({ error: "Invalid metrics token" });
    }
    reply.header("Content-Type", "text/plain; version=0.0.4; charset=utf-8");
    return renderMetrics();
  }
}
