/** The web app on GitHub Pages. */
export const PAGES_ORIGIN = "https://pmkdev.github.io";

/** A local development server (`npm run dev`, `vite preview`) on any port. */
const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;

/** Whether a browser page of this origin may use the proxy: the Pages app and local development only. */
export function isAllowedOrigin(origin: string | null): origin is string {
  return origin !== null && (origin === PAGES_ORIGIN || LOCAL_ORIGIN.test(origin));
}
