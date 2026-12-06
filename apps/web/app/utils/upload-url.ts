/** Where an uploaded avatar or logo is shown from: the API's /uploads, or an inline data: URL (static demo) */
export function uploadUrl(apiBase: string, path: string): string {
  return path.startsWith("data:") ? path : `${apiBase.replace("/api", "")}${path}`;
}
