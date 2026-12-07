export function useAuth() {
  const token = useCookie<string | null>("auth_token", {
    default: () => null,
    maxAge: 60 * 60 * 24 * 30,
    sameSite: "lax",
    secure: useRequestURL().protocol === "https:",
  });
  const target = apiTargetFor(useRuntimeConfig());

  const isAuthenticated = computed(() => !!token.value);

  // Read from the JWT payload for display only - the API never trusts this value.
  const email = computed<string | null>(() => {
    const encoded = token.value?.split(".")[1];
    if (!encoded) return null;
    try {
      // JWT segments are base64url; atob wants plain base64 with padding (#102).
      const b64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
      const payload = JSON.parse(atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4)));
      return typeof payload.email === "string" ? payload.email : null;
    } catch { return null; }
  });

  async function login(email: string, password: string) {
    const data = await apiRequest<
      | { requiresTwoFactor: true; pendingToken: string }
      | { token: string; user: { id: string; email: string } }
    >(target, "/auth/login", { method: "POST", body: { email, password } });
    if ("requiresTwoFactor" in data) return data;
    token.value = data.token;
    return data.user;
  }

  async function loginTwoFactor(pendingToken: string, code: string) {
    const data = await apiRequest<{ token: string; user: { id: string; email: string } }>(
      target,
      "/auth/login/2fa",
      { method: "POST", body: { pendingToken, code } }
    );
    token.value = data.token;
    return data.user;
  }

  async function register(email: string, password: string) {
    const data = await apiRequest<{ token: string; user: { id: string; email: string } }>(
      target,
      "/auth/register",
      { method: "POST", body: { email, password } }
    );
    token.value = data.token;
    return data.user;
  }

  function logout() {
    // revoke the session on the server too, so the token stops working everywhere
    const current = token.value;
    if (current) {
      void apiRequest(target, "/sessions/current", {
        method: "DELETE",
        headers: { Authorization: `Bearer ${current}` },
      }).catch(() => { /* already signed out */ });
    }
    token.value = null;
    // Drop every in-memory useState (me, org, org members, dashboards, …) so
    // signing in as another user in the same tab cannot briefly show the
    // previous user's data (#102).
    clearNuxtState();
    useToast().success("Signed out");
    return navigateTo("/login");
  }

  return { token, email, isAuthenticated, login, loginTwoFactor, register, logout };
}
