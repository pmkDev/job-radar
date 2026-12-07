import { handleProxyRequest, type ProxyEnv } from "./proxy.js";

/** The Cloudflare Worker entry (`main` in `wrangler.toml`). */
export default {
  fetch(request: Request, env: ProxyEnv): Promise<Response> {
    return handleProxyRequest(request, env);
  },
};
