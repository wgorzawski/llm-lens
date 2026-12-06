import { describe, expect, it } from "vitest";
import { DEMO_EMAIL, DEMO_PASSWORD } from "../constants";
import { base32Decode, base32Encode, currentStep, hotp } from "../lib/totp";
import { TestBackend } from "./harness";

const STEP_MS = 30_000;

async function codeAt(secret: string, nowMs: number): Promise<string> {
  return hotp(secret, currentStep(nowMs));
}

describe("TOTP", () => {
  it("matches the RFC 6238 SHA-1 test vector", async () => {
    // RFC 6238 appendix B: secret "12345678901234567890", T = 59s -> 94287082 (8 digits)
    const secret = base32Encode(new TextEncoder().encode("12345678901234567890"));
    expect(await hotp(secret, 1)).toBe("287082");
  });

  it("round-trips base32", () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 255, 7, 9, 128, 64, 33]);
    expect([...base32Decode(base32Encode(bytes))]).toEqual([...bytes]);
  });
});

describe("auth", () => {
  it("rejects a wrong password and accepts the demo account", async () => {
    const backend = await TestBackend.create();
    const wrong = await backend.call("POST", "/auth/login", { body: { email: DEMO_EMAIL, password: "nope-nope" } });
    expect(wrong.status).toBe(401);
    expect(await backend.login()).toContain(".");
  });

  it("registers a new account in its own organization", async () => {
    const backend = await TestBackend.create();
    const res = await backend.call<{ token: string }>("POST", "/auth/register", { body: { email: "New@Example.com", password: "longenough" } });
    expect(res.status).toBe(200);
    const me = await backend.call<{ email: string; org: string }>("GET", "/users/me", { token: res.body.token });
    expect(me.body.email).toBe("new@example.com");
    expect(me.body.org).not.toBe("llm-lens-demo");

    expect((await backend.call("POST", "/auth/register", { body: { email: "new@example.com", password: "longenough" } })).status).toBe(409);
    expect((await backend.call("POST", "/auth/register", { body: { email: "x@example.com", password: "short" } })).status).toBe(400);
  });

  it("ends a session on logout", async () => {
    const backend = await TestBackend.create();
    const token = await backend.login();
    await backend.call("DELETE", "/sessions/current", { token });
    expect((await backend.call("GET", "/users/me", { token })).status).toBe(401);
  });

  it("enables 2FA and then requires a fresh code to sign in", async () => {
    const backend = await TestBackend.create();
    const token = await backend.login();
    const setup = await backend.call<{ secret: string; qrCode: string }>("POST", "/users/me/2fa/setup", { token });
    expect(setup.body.qrCode).toMatch(/^data:image\/png;base64,/);
    const { secret } = setup.body;

    expect((await backend.call("POST", "/users/me/2fa/verify", { token, body: { code: "000000" } })).status).toBe(400);
    const verified = await backend.call<{ recoveryCodes: string[] }>("POST", "/users/me/2fa/verify", {
      token,
      body: { code: await codeAt(secret, backend.now()) },
    });
    expect(verified.body.recoveryCodes.length).toBeGreaterThan(0);

    const first = await backend.call<{ requiresTwoFactor: boolean; pendingToken: string }>("POST", "/auth/login", {
      body: { email: DEMO_EMAIL, password: DEMO_PASSWORD },
    });
    expect(first.body.requiresTwoFactor).toBe(true);

    // the code used to enable 2FA can't be replayed
    const reused = await backend.call("POST", "/auth/login/2fa", {
      body: { pendingToken: first.body.pendingToken, code: await codeAt(secret, backend.now()) },
    });
    expect(reused.status).toBe(401);

    backend.advance(STEP_MS);
    const again = await backend.call<{ pendingToken: string }>("POST", "/auth/login", { body: { email: DEMO_EMAIL, password: DEMO_PASSWORD } });
    const signedIn = await backend.call<{ token: string }>("POST", "/auth/login/2fa", {
      body: { pendingToken: again.body.pendingToken, code: await codeAt(secret, backend.now()) },
    });
    expect(signedIn.status).toBe(200);

    // a pending token is single-use; one issued in the same second would be the same token
    backend.advance(STEP_MS);
    const third = await backend.call<{ pendingToken: string }>("POST", "/auth/login", { body: { email: DEMO_EMAIL, password: DEMO_PASSWORD } });
    const recovery = await backend.call("POST", "/auth/login/2fa", {
      body: { pendingToken: third.body.pendingToken, code: verified.body.recoveryCodes[0] },
    });
    expect(recovery.status).toBe(200);
  });
});
