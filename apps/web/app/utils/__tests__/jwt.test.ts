import { describe, expect, it } from "vitest";
import { decodeJwtPayload } from "../jwt";

/** Build a JWT-ish token whose payload segment is UTF-8 base64url (as the API signs it) */
function tokenFor(payload: string): string {
  const bytes = new TextEncoder().encode(payload);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const b64 = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `header.${b64}.signature`;
}

describe("decodeJwtPayload", () => {
  it("decodes a base64url payload that carries - and _ instead of + and /", () => {
    const json = '{"email":"ryuto@example.com","note":"~~~"}';
    // "~" encodes to "+" in plain base64, so this segment really is base64url.
    expect(btoa(json)).toContain("+");
    expect(decodeJwtPayload(tokenFor(json))).toEqual({ email: "ryuto@example.com", note: "~~~" });
  });

  it("restores the padding atob needs for every payload length", () => {
    for (const json of ['{"a":1}', '{"a":12}', '{"a":123}', '{"a":1234}']) {
      expect(decodeJwtPayload(tokenFor(json))).toEqual(JSON.parse(json));
    }
  });

  it("returns null for missing or malformed tokens", () => {
    expect(decodeJwtPayload(null)).toBeNull();
    expect(decodeJwtPayload(undefined)).toBeNull();
    expect(decodeJwtPayload("")).toBeNull();
    expect(decodeJwtPayload("no-dots")).toBeNull();
    expect(decodeJwtPayload("header..signature")).toBeNull();
    expect(decodeJwtPayload("header.not-base64!.signature")).toBeNull();
  });

  it("decodes non-ASCII UTF-8 claims without Latin-1 mangling", () => {
    const json = '{"email":"josé@example.com","name":"山田"}';
    expect(decodeJwtPayload(tokenFor(json))).toEqual({ email: "josé@example.com", name: "山田" });
  });

  it("returns null when the payload is valid base64 but not a JSON object", () => {
    expect(decodeJwtPayload(tokenFor("42"))).toBeNull();
    expect(decodeJwtPayload(tokenFor('"just a string"'))).toBeNull();
    expect(decodeJwtPayload(tokenFor("[1,2,3]"))).toBeNull();
    expect(decodeJwtPayload(tokenFor("not json"))).toBeNull();
  });
});
