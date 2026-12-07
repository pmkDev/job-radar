# @job-radar/mcp

A local MCP server that lets an assistant such as Claude Desktop load a posting from its URL. Step-by-step instructions are in the [Quick start of the main README](../../README.md#5-mcp-server-for-claude-desktop); this page is the reference.

The server runs locally and talks over stdio only; there is no HTTP mode yet. It has two tools:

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
