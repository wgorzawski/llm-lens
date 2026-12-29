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
    const payload = decodeJwtPayload(token.value);
    return typeof payload?.email === "string" ? payload.email : null;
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
    // Clear user-scoped state (me, org, org members, sidebar trace count, and any
    // pending 2FA challenge) so signing in as another user in the same tab cannot
    // briefly show the previous user's data (#102). UI state such as theme, toasts
    // and sidebar-collapsed stay intact - a blanket clearNuxtState() would reset them.
    clearNuxtState(["me", "org", "org-members", "trace-count", "pending2fa"]);
    useToast().success("Signed out");
    return navigateTo("/login");
  }

  return { token, email, isAuthenticated, login, loginTwoFactor, register, logout };
}
