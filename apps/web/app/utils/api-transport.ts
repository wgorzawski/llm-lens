// The one place that sends a request to the API. In the static demo build
// (NUXT_PUBLIC_STATIC_DEMO=true) the request is answered by the in-browser backend in
// app/static-api instead; that code is loaded with a dynamic import behind the build-time
// __STATIC_DEMO__ constant, so regular builds don't even contain it.

export type ApiRequestOptions = NonNullable<Parameters<typeof $fetch>[1]>;

export interface ApiTarget {
  /** Base URL of the API, e.g. http://localhost:3001/api */
  apiBase: string;
  staticDemo: boolean;
  /** The app's own base URL (app.baseURL), e.g. "/" or "/llm-lens/demo/" */
  appBase: string;
}

/** Created in setup code: useRuntimeConfig() isn't available after an await */
export function apiTargetFor(config: ReturnType<typeof useRuntimeConfig>, apiBase = config.public.apiBase): ApiTarget {
  return { apiBase, staticDemo: config.public.staticDemo === true, appBase: config.app.baseURL };
}

export function isStaticDemo(target: ApiTarget): boolean {
  return __STATIC_DEMO__ && target.staticDemo;
}

type StaticClient = typeof import("~/static-api/client");

/** The constant condition lets the bundler drop the import, and the chunk, from regular builds */
function loadStaticClient(): Promise<StaticClient> {
  return __STATIC_DEMO__ ? import("~/static-api/client") : Promise.reject(new Error("Not a static demo build"));
}

async function staticRequest<TResult>(target: ApiTarget, path: string, options: ApiRequestOptions): Promise<TResult> {
  const { staticFetch } = await loadStaticClient();
  const appUrl = `${window.location.origin}${target.appBase.slice(0, -1)}`;
  return staticFetch<TResult>(
    path,
    { method: options.method, body: options.body, headers: options.headers, query: options.query },
    { baseURL: target.appBase, appUrl },
  );
}

export function apiRequest<TResult>(target: ApiTarget, path: string, options: ApiRequestOptions = {}): Promise<TResult> {
  if (isStaticDemo(target)) return staticRequest<TResult>(target, path, options);
  return $fetch<TResult>(`${target.apiBase}${path}`, options);
}

/** Starts the static demo over from the build-time data (the "Reset" in its banner) */
export async function resetStaticDemoData(target: ApiTarget): Promise<void> {
  if (!isStaticDemo(target)) return;
  const { resetStaticDemo } = await loadStaticClient();
  resetStaticDemo();
}
