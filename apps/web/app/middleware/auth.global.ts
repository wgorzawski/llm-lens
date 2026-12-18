/** Routes a signed-out user must be able to open: auth pages, the OAuth
 * callback (the session cookie does not exist yet at that point) and the
 * invite page, which has its own sign-in branch. */
const PUBLIC_ROUTES = ["/login", "/register", "/auth/callback"];

export default defineNuxtRouteMiddleware((to) => {
  if (PUBLIC_ROUTES.includes(to.path) || to.path.startsWith("/invite/")) return;
  const token = useCookie<string | null>("auth_token");
  if (!token.value) {
    // Remember where the user was headed so login/register can send them
    // back; only same-site paths are honoured (a single leading slash, not //).
    return navigateTo({ path: "/login", query: { redirect: to.fullPath } });
  }
});
