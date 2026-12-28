import { isSkipWaiting } from "./service-worker-messages.js";
import { isOutdatedShellCache, routeOf } from "./service-worker-routing.js";

/**
 * The service worker of the installed web app. The build prepends `PRECACHE` (the app shell: `index.html` and the files
 * the page loads at start, relative to this file) and `CACHE` (a name that changes with the build) and emits the result
 * at the root of the output, since a worker's scope is its own folder and GitHub Pages cannot widen it. The shell is
 * served cache-first; every other request is left to the browser untouched. The types are the few that are used, as the
 * app's TypeScript setting has the page's globals, not a worker's.
 */
declare const PRECACHE: readonly string[];
declare const CACHE: string;

interface WorkerEvent extends Event {
  waitUntil(work: Promise<unknown>): void;
}
interface FetchEvent extends WorkerEvent {
  request: Request;
  respondWith(response: Promise<Response>): void;
}
interface WorkerScope {
  registration: { scope: string };
  caches: CacheStorage;
  skipWaiting(): Promise<void>;
  addEventListener(type: "message", listener: (event: Event & { data: unknown }) => void): void;
  addEventListener(type: "install" | "activate", listener: (event: WorkerEvent) => void): void;
  addEventListener(type: "fetch", listener: (event: FetchEvent) => void): void;
}
const worker = self as unknown as WorkerScope;

worker.addEventListener("install", (event) => {
  // `reload` so that a stale copy in the browser's own HTTP cache never ends up in the shell.
  event.waitUntil(worker.caches.open(CACHE).then((cache) => cache.addAll(PRECACHE.map((file) => new Request(new URL(file, worker.registration.scope), { cache: "reload" })))));
});

// A new version waits until the user asks for it (see `service-worker-update.ts`); it never takes over on its own.
worker.addEventListener("message", (event) => {
  if (isSkipWaiting(event.data)) void worker.skipWaiting();
});

worker.addEventListener("activate", (event) => {
  event.waitUntil(worker.caches.keys().then((names) => Promise.all(names.filter((name) => isOutdatedShellCache(name, CACHE)).map((name) => worker.caches.delete(name)))));
});

worker.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const route = routeOf(event.request.url, worker.registration.scope, PRECACHE);
  if (route.kind === "network") return;
  const file = new URL(route.file, worker.registration.scope).href;
  event.respondWith(worker.caches.open(CACHE).then((cache) => cache.match(file)).then((cached) => cached ?? fetch(event.request)));
});
