// GitHub Pages answers a deep link into the static demo (e.g. /llm-lens/demo/traces/abc)
// with the site's 404.html, which stores the path and opens the demo's start page; this
// picks the stored path up and shows the page that was asked for.
export const STATIC_DEMO_PATH_KEY = "llmlens-demo-path";

export default defineNuxtPlugin((nuxtApp) => {
  if (useRuntimeConfig().public.staticDemo !== true) return;
  const pending = sessionStorage.getItem(STATIC_DEMO_PATH_KEY);
  if (!pending) return;
  sessionStorage.removeItem(STATIC_DEMO_PATH_KEY);
  const router = useRouter();
  // not before the first page is shown: Nuxt's own initial navigation would replace this one
  nuxtApp.hooks.hookOnce("app:suspense:resolve", () => {
    void router.replace(pending);
  });
});
