# job-radar

Job boards such as Ashby load a posting's text with JavaScript, so a plain request to the posting URL returns metadata but not the job description. job-radar takes a posting URL and returns the full posting in one normalized format by loading it from the platform's public API, without scraping or browser automation. Each platform is a small plugin, and you can use it from the command line, as a TypeScript library, or through a local MCP server for assistants such as Claude Desktop.

## Installation

Requires Node.js 22 or newer.

```bash
git clone https://github.com/pmkDev/job-radar.git
cd job-radar
npm install
```

## Example

```bash
npm run fetch -- https://jobs.ashbyhq.com/Ashby/d46e79d4-43fd-477f-aa06-25b604715223
```

```json
{
  "title": "Strategy & Operations, Customer Success",
  "company": "Ashby",
  "location": "Remote - US",
  "descriptionText": "ROLE OVERVIEW\n\nIn this Strategy and Operations, Customer Suc…",
  "compensation": {
    "summary": "$168,500 – $221,875 • Offers Equity • Multiple Ranges"
  },
  "postingUrl": "https://jobs.ashbyhq.com/Ashby/d46e79d4-43fd-477f-aa06-25b604715223",
  "applyUrl": "https://jobs.ashbyhq.com/Ashby/d46e79d4-43fd-477f-aa06-25b604715223/application",
  "source": "ashby"
}
```

(The description is shortened here.) On failure the CLI prints one line such as `POSTING_NOT_FOUND: …` to stderr and exits with code 1; wrong usage exits with code 2. The same function is available as a library from the `@job-radar/sources` workspace package: `resolvePosting(url, { fetch, maxBytes, timeoutMs })` returns the posting or throws a `JobRadarError` (exported by `@job-radar/core`) with a `code`.

See the [roadmap](ROADMAP.md) for what works today and what comes next.

## MCP server

The MCP server lets an assistant load a posting from its URL. It runs locally and talks over stdio only; there is no HTTP mode yet. It has two tools:

- `load_posting(url)`: the normalized posting, as in the example above.
- `split_posting(url)`: the posting without its description text, plus the description cut into sections by their headings. Each section has a `heading`, a `kind` hint (`must-have`, `nice-to-have`, `requirements`, `responsibilities`, `benefits`, `about-company` or `other`) guessed from the heading alone, and its `text`. The split uses fixed rules, no language model.

Both results carry a notice that the posting text is untrusted data written by a third party. Errors come back as an error result with the same one-line `CODE: message` format as the CLI.

Build the project, then add the server to the Claude Desktop configuration file (`claude_desktop_config.json`). The path below is an invented example; use the absolute path of your clone:

```json
{
  "mcpServers": {
    "job-radar": {
      "command": "node",
      "args": ["/home/alex/projects/job-radar/apps/mcp/dist/mcp.js"]
    }
  }
}
```

```bash
npm run build
```

If Claude Desktop runs on Windows and the clone is inside WSL, start the server through `wsl.exe` instead:

```json
{
  "mcpServers": {
    "job-radar": {
      "command": "wsl.exe",
      "args": ["node", "/home/alex/projects/job-radar/apps/mcp/dist/mcp.js"]
    }
  }
}
```

Restart Claude Desktop after changing the file. `npm run mcp` starts the server from source for development.

To check the server against the live API without Claude Desktop, run `npm run smoke:mcp -- <posting-url>`: it starts the server over stdio, calls both tools and prints a short summary (it needs network access and is not part of the tests). To see how the section split treats real posting texts, put them as `*.txt` files into `test/local/` (ignored by git, never committed) and run `npm run split:local`.

## More

- [`examples/n8n/`](examples/n8n/): an n8n workflow that rates an Ashby posting against a profile and emails the result, with the three nodes the Ashby plugin replaces.
- Layout: an npm workspace with the packages [`packages/core`](packages/core) (posting model, plugin interface, resolver, HTTP limits) and [`packages/sources`](packages/sources) (one plugin per job source), and the apps [`apps/cli`](apps/cli) and [`apps/mcp`](apps/mcp). Repository-wide tests (privacy guard, review gate) live in [`test/`](test).
- Development: `npm run typecheck`, `npm test`, `npm run build` at the root cover every workspace; each workspace has the same three scripts (for example `npm test -w @job-radar/core`). Rules for contributions are in [`CODING_STANDARDS.md`](CODING_STANDARDS.md).
- Every pull request is reviewed automatically on two axes (standards and spec) with the [`code-review` skill by Matt Pocock](https://github.com/mattpocock/skills) (MIT); the policy is in [`REVIEW.md`](REVIEW.md).

## License

[MIT](LICENSE)
