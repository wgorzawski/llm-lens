/**
 * Decode a JWT's payload segment for display only - the API never trusts it.
 *
 * JWT segments are base64url: `-` and `_` instead of `+` and `/`, and no `=`
 * padding, which plain `atob` rejects, so `#102` saw the signed-in e-mail go
 * blank for tokens whose payload length was not a multiple of four.
 * Returns null for anything that is not a decodable JSON object.
 */
export function decodeJwtPayload(token: string | null | undefined): Record<string, unknown> | null {
  const encoded = token?.split(".")[1];
  if (!encoded) return null;
  try {
    const b64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
    const json = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
    const payload: unknown = JSON.parse(json);
    return payload !== null && typeof payload === "object" ? (payload as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
