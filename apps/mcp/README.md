# @job-radar/mcp

A local MCP server that lets an assistant such as Claude Desktop load a posting from its URL. Step-by-step instructions are in the [Quick start of the main README](../../README.md#5-mcp-server-for-claude-desktop); this page is the reference.

The server talks over stdio (started by the client, [way 5](../../README.md#5-mcp-server-for-claude-desktop)) or over HTTP for a client that is not on the same machine, such as n8n ([below](#over-http)). It has two tools:

- `load_posting(url)`: the full posting in the format of the [example in the main README](../../README.md#fetch-one-posting).
- `split_posting(url)`: the posting without its description text, plus the description cut into sections by their headings. Each section has a `heading`, a `kind` hint (`must-have`, `nice-to-have`, `requirements`, `responsibilities`, `benefits`, `about-company` or `other`) guessed from the heading alone, and its `text`. The split uses fixed rules, no language model.

Both results carry a notice that the posting text is untrusted data written by a third party. Errors come back as an error result with the same one-line `CODE: message` format as the CLI.

## Start it

- `npm run build` writes the server to `apps/mcp/dist/mcp.js`; clients start it with `node` and the absolute path of that file.
- `npm run mcp` starts the server from source for development.
- The server reads keys from `.job-radar/.env` in its working directory (written by `npm run setup`); set `JOB_RADAR_ENV_FILE` to an absolute path when your client starts it elsewhere. It has no tool that runs sources yet.

## Check it

- `npm run smoke:mcp -- <posting-url>` starts the server over stdio, calls both tools and prints a short summary against the live API. It needs network access and is not part of the tests.
- To see how the section split treats real posting texts, put them as `*.txt` files into `test/local/` (ignored by git, never committed) and run `npm run split:local`.

## Over HTTP

`dist/mcp-http.js` serves the same two tools over the MCP Streamable HTTP transport, at `POST /mcp`. It is meant for a container behind a reverse proxy that ends TLS (see [way 8 of the main README](../../README.md#8-self-hosted-with-docker) and `docker/mcp.Dockerfile`).

- **Token**: `JOB_RADAR_MCP_TOKEN` (at least 32 characters, for example `openssl rand -hex 32`) is required; the server refuses to start without it, with a short one or with white space in it, and exits with 2. Every request to `/mcp` needs `Authorization: Bearer <token>`; anything else gets 401 and fetches nothing. The token is compared in constant time and appears in no answer and no log. It is a header, so use https in front of it.
- **No session**: each request gets its own MCP server, so nothing is shared between callers. `GET` and `DELETE` on `/mcp` answer 405, a body above 64 KiB 413, a body that is not JSON 400, any other path 404. Responses are plain JSON (no event stream).
- **`GET /healthz`** answers 200 `ok` without a token and touches nothing.
- **Settings**: `PORT` (default 8788), `HOST` (default `127.0.0.1`; the image sets `0.0.0.0`). Keys of sources are read from `.job-radar/.env` like the stdio server does.
- **No request log.** A failure of the server itself prints its error name and code.
- `npm run build` writes `apps/mcp/dist/mcp-http.js`; `JOB_RADAR_MCP_TOKEN=<token> npm run mcp:http --workspace @job-radar/mcp` starts it from source.

The tools fetch public job postings by URL for whoever holds the token, with the same limits as the stdio server: only the URLs of the supported boards, and the posting text comes back marked as untrusted data. A client that is not yours (a shared n8n) can therefore make this server send requests to those boards, nothing else.
