/** The ?redirect= target login and register honour after sign-in. Only a
 * same-site path counts: it must start with a single "/", so "//evil.test",
 * "/\\evil.test", or a scheme cannot turn the redirect into leaving the app. */
export function safeRedirectPath(value: unknown, fallback = "/"): string {
  if (typeof value !== "string") return fallback;
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return fallback;
  return value;
}
