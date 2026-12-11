import { FastifyReply } from "fastify";
import { Controller, GET } from "fastify-decorators";
import { openapiSpec } from "../services/openapi";

/**
 * The machine-readable API spec (#85). No auth - it describes the public
 * surface and leaks no data.
 */
@Controller("/openapi.json")
export class OpenApiController {
  @GET()
  async spec(_request: unknown, reply: FastifyReply) {
    reply.header("Content-Type", "application/json");
    return openapiSpec();
  }
}
