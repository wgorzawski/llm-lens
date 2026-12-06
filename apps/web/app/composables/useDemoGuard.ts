// Mirrors apps/api/src/services/demo-guard.ts: on the public demo the shared demo
// account can't run destructive actions. The buttons stay visible (they show what
// the app can do) - clicking one shows a snackbar instead of calling the API.
// The static demo has no guard: every visitor works on their own copy of the data.
export const DEMO_EMAIL = "demo@llmlens.dev";

export function useDemoGuard() {
  const config = useRuntimeConfig().public;
  const demoMode = config.demoMode && config.staticDemo !== true;
  const { me } = useMe();
  const toast = useToast();

  const isDemoAccount = computed(() => demoMode && me.value?.email.toLowerCase() === DEMO_EMAIL);

  // Returns true (and shows the snackbar) when the action must not run.
  function blockedInDemo(): boolean {
    if (!isDemoAccount.value) return false;
    toast.info("This feature is disabled in the demo, so the data stays intact for everyone. Create your own account to try it.", { tag: "Demo" });
    return true;
  }

  return { isDemoAccount, blockedInDemo };
}
