/** The part of `navigator.serviceWorker` that registration needs. */
export interface ServiceWorkerContainerLike {
  register(script: string): Promise<unknown>;
}

export interface RegistrationEnvironment {
  /** True in the production build only; the development server serves no worker. */
  production: boolean;
  /** `window.claude`: defined inside a claude.ai artifact, where no worker is registered. */
  claude: unknown;
  /** `navigator.serviceWorker`; undefined where the browser has none (or the page is not a secure context). */
  serviceWorker: ServiceWorkerContainerLike | undefined;
}

/**
 * Registers the service worker that sits next to the page (`service-worker.js`, relative, so it works under a
 * subpath such as GitHub Pages). Only the production build outside a claude.ai artifact registers it. Never throws: the
 * app works without the worker.
 */
export async function registerServiceWorker({ production, claude, serviceWorker }: RegistrationEnvironment): Promise<boolean> {
  if (!production || claude !== undefined || !serviceWorker) return false;
  try {
    await serviceWorker.register("./service-worker.js");
    return true;
  } catch {
    return false;
  }
}
