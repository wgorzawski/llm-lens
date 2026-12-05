export function useAuth() {
  const token = useCookie<string | null>("auth_token", {
    default: () => null,
    maxAge: 60 * 60 * 24 * 30,
    sameSite: "lax",
    secure: useRequestURL().protocol === "https:",
  });
  const config = useRuntimeConfig();
  const apiBase = config.public.apiBase;

  const isAuthenticated = computed(() => !!token.value);

  // Read from the JWT payload for display only - the API never trusts this value.
  const email = computed<string | null>(() => {
    const encoded = token.value?.split(".")[1];
    if (!encoded) return null;
    try {
      const payload = JSON.parse(atob(encoded));
      return typeof payload.email === "string" ? payload.email : null;
    } catch { return null; }
  });

  async function login(email: string, password: string) {
    const data = await $fetch<
      | { requiresTwoFactor: true; pendingToken: string }
      | { token: string; user: { id: string; email: string } }
    >(`${apiBase}/auth/login`, { method: "POST", body: { email, password } });
    if ("requiresTwoFactor" in data) return data;
    token.value = data.token;
    return data.user;
  }

  async function loginTwoFactor(pendingToken: string, code: string) {
    const data = await $fetch<{ token: string; user: { id: string; email: string } }>(
      `${apiBase}/auth/login/2fa`,
      { method: "POST", body: { pendingToken, code } }
    );
    token.value = data.token;
    return data.user;
  }

  async function register(email: string, password: string) {
    const data = await $fetch<{ token: string; user: { id: string; email: string } }>(
      `${apiBase}/auth/register`,
      { method: "POST", body: { email, password } }
    );
    token.value = data.token;
    return data.user;
  }

  function logout() {
    // revoke the session on the server too, so the token stops working everywhere
    const current = token.value;
    if (current) {
      void $fetch(`${apiBase}/sessions/current`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${current}` },
      }).catch(() => { /* already signed out */ });
    }
    token.value = null;
    useToast().success("Signed out");
    return navigateTo("/login");
  }

  return { token, email, isAuthenticated, login, loginTwoFactor, register, logout };
}
