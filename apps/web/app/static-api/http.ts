// Errors shaped like ofetch's FetchError, so callers (useApiFetch, getErrorMessage) can't
// tell a static-demo failure from a real API one: `status`/`statusCode` plus the API's
// `{ error }` body in `data`.

export interface ApiErrorBody {
  error: string;
}

export class StaticApiError extends Error {
  readonly status: number;
  readonly statusCode: number;
  readonly statusMessage: string;
  readonly data: ApiErrorBody;

  constructor(status: number, message: string, method = "GET", path = "") {
    super(`[${method}] "${path}": ${status} ${message}`);
    this.name = "FetchError";
    this.status = status;
    this.statusCode = status;
    this.statusMessage = message;
    this.data = { error: message };
  }
}

/** Thrown by handlers; the client turns it into a StaticApiError carrying the request */
export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "HttpError";
  }
}

export function fail(status: number, message: string): never {
  throw new HttpError(status, message);
}

export const STATUS = {
  created: 201,
  badRequest: 400,
  unauthorized: 401,
  forbidden: 403,
  notFound: 404,
  conflict: 409,
  payloadTooLarge: 413,
  unprocessable: 422,
  tooManyRequests: 429,
} as const;
