// Sign-in tokens of the static demo. They keep the JWT layout (header.payload.signature)
// because the web app reads the e-mail from the payload (useAuth), but are not signed:
// the "server" lives in the same browser, and a token is only accepted while the session
// it names exists in the local store.

export interface TokenPayload {
  userId: string;
  email: string;
  sid?: string;
  pending2fa?: boolean;
  /** Expiry, in ms since the epoch */
  exp: number;
}

const HEADER = { alg: "none", typ: "JWT" } as const;
const SIGNATURE = "static-demo";
const TOKEN_PARTS = 3;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// Plain base64 (not base64url): useAuth decodes the payload with atob()
function encodeJson(value: object): string {
  return btoa(Array.from(encoder.encode(JSON.stringify(value)), (b) => String.fromCharCode(b)).join(""));
}

function decodeJson(text: string): unknown {
  return JSON.parse(decoder.decode(Uint8Array.from(atob(text), (c) => c.charCodeAt(0))));
}

export function signToken(payload: TokenPayload): string {
  return [encodeJson(HEADER), encodeJson(payload), SIGNATURE].join(".");
}

function isTokenPayload(value: unknown): value is TokenPayload {
  const v = value as Partial<TokenPayload> | null;
  return !!v && typeof v.userId === "string" && typeof v.email === "string" && typeof v.exp === "number";
}

/** The payload of a well-formed, unexpired token; null otherwise */
export function verifyToken(token: string, nowMs: number): TokenPayload | null {
  const parts = token.split(".");
  if (parts.length !== TOKEN_PARTS || parts[2] !== SIGNATURE) return null;
  try {
    const payload = decodeJson(parts[1] ?? "");
    return isTokenPayload(payload) && payload.exp > nowMs ? payload : null;
  } catch {
    return null;
  }
}
