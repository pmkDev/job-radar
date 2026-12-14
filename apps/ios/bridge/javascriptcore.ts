/**
 * The entry point of the bundle for JavaScriptCore. JavaScriptCore has the language built-ins but no web APIs; the
 * core and the sources need only `URL` and `URLSearchParams` of them, which core-js adds where they are missing. The
 * native side passes in the HTTP call (see `NativeFetch`), so no other web API is needed.
 */
import "core-js/actual/url";
import "core-js/actual/url-search-params";

export { loadDescription, loadJobs } from "./bridge.js";
