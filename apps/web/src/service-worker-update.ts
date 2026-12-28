import { SKIP_WAITING_MESSAGE } from "./service-worker-messages.js";

/** The part of a service worker that the update flow uses. */
export interface WorkerLike {
  state: string;
  postMessage(message: unknown): void;
  addEventListener(type: "statechange", listener: () => void): void;
}

/** The part of a `ServiceWorkerRegistration` that the update flow uses. */
export interface UpdateRegistration {
  waiting: WorkerLike | null;
  installing: WorkerLike | null;
  addEventListener(type: "updatefound", listener: () => void): void;
}

/** The part of `navigator.serviceWorker` that the update flow uses. */
export interface UpdateContainer {
  /** The worker that controls the page; null on the first visit, when there is no older version to replace. */
  controller: unknown;
  addEventListener(type: "controllerchange", listener: () => void): void;
}

/** What the app shows and does about a new version of itself. */
export interface AppUpdate {
  /** Whether a new version has been installed and waits for the user to switch to it. */
  ready(): boolean;
  /** Calls `listener` whenever `ready()` changes; returns a function that stops it. */
  subscribe(listener: () => void): () => void;
  /** Starts watching a registration (called once the worker is registered). */
  watch(registration: UpdateRegistration, container: UpdateContainer): void;
  /** Tells the waiting worker to take over; the page reloads once it has. Never reloads without this call. */
  apply(): void;
}

/** Keeps track of a waiting service worker. The page reloads only after `apply()`, and then once. */
export function createAppUpdate(reloadPage: () => void): AppUpdate {
  const listeners = new Set<() => void>();
  let waiting: WorkerLike | undefined;
  let applied = false;
  let reloaded = false;
  const setWaiting = (worker: WorkerLike | undefined) => {
    waiting = worker;
    for (const listener of [...listeners]) listener();
  };
  return {
    ready: () => waiting !== undefined,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    watch(registration, container) {
      // Without a controller this is the first visit: the worker that installs is the first one, not an update.
      const consider = (worker: WorkerLike | null) => {
        if (worker && container.controller) setWaiting(worker);
      };
      consider(registration.waiting);
      registration.addEventListener("updatefound", () => {
        const installing = registration.installing;
        installing?.addEventListener("statechange", () => {
          if (installing.state === "installed") consider(installing);
        });
      });
      container.addEventListener("controllerchange", () => {
        if (!applied || reloaded) return;
        reloaded = true;
        reloadPage();
      });
    },
    apply() {
      if (!waiting) return;
      applied = true;
      waiting.postMessage(SKIP_WAITING_MESSAGE);
    },
  };
}
