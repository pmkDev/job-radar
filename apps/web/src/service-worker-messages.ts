/** The message that tells a waiting service worker to take over; the page sends it, the worker listens for it. */
export const SKIP_WAITING_MESSAGE = { type: "skip-waiting" } as const;

/** Whether data that arrived at the worker is the request to take over. */
export function isSkipWaiting(data: unknown): boolean {
  return typeof data === "object" && data !== null && (data as { type?: unknown }).type === SKIP_WAITING_MESSAGE.type;
}
