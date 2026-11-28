# job-radar

Job boards such as Ashby load a posting's text with JavaScript, so a plain request to the posting URL returns metadata but not the job description. job-radar takes a posting URL and returns the full posting in one normalized format by loading it from the platform's public API, without scraping or browser automation. Each platform is a small plugin, and today you use it from the command line or as a TypeScript library; an MCP server that workflow tools such as n8n can call is planned.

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

(The description is shortened here.) On failure the CLI prints one line such as `POSTING_NOT_FOUND: …` to stderr and exits with code 1; wrong usage exits with code 2. The same function is available as a library: `resolvePosting(url, { fetch, maxBytes, timeoutMs })` returns the posting or throws a `JobRadarError` with a `code`.

See the [roadmap](ROADMAP.md) for what works today and what comes next.

## More

- [`examples/n8n/`](examples/n8n/): an n8n workflow that rates an Ashby posting against a profile and emails the result, with the three nodes the Ashby plugin replaces.
- Development: `npm run typecheck`, `npm test`, `npm run build`. Rules for contributions are in [`CODING_STANDARDS.md`](CODING_STANDARDS.md).
- Every pull request is reviewed automatically on two axes (standards and spec) with the [`code-review` skill by Matt Pocock](https://github.com/mattpocock/skills) (MIT); the policy is in [`REVIEW.md`](REVIEW.md).

## License

[MIT](LICENSE)
