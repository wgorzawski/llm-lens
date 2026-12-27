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
    const binary = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
    // Decode as UTF-8 so non-ASCII claims (e.g. internationalized emails) are not mangled as Latin-1.
    const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
    const json = new TextDecoder().decode(bytes);
    const payload: unknown = JSON.parse(json);
    if (payload === null || typeof payload !== "object" || Array.isArray(payload)) return null;
    // Narrowed to a non-null, non-array JSON object; callers still validate individual claim types.
    return payload as Record<string, unknown>;
  } catch {
    return null;
  }
}
