# Roadmap

Only what is implemented and covered by tests is listed under Done.

## Done

- Repository with CI (typecheck, tests, build), secret scanning and an automated two-axis review gate for pull requests.
- Ashby plugin: loads a posting by its URL from Ashby's public job-board API, including the salary band when published.
- Normalized posting format and plugin interface (first version), resolver and library entry point.
- CLI that prints the posting as JSON, with clear error codes for unsupported URLs, unknown companies, closed postings, network failures and timeouts, oversized and unexpected responses.
- Privacy guard: tests fail if examples or fixtures contain email addresses, n8n credentials or account identifiers.
- Sanitized example n8n workflow that rates a posting against a profile.

## In progress

- Nothing at the moment.

## Next

- Settle the posting format and the plugin interface (structured salary fields, multiple locations).
- Company research from public sources with citations (funding, team size, culture).
- Cheat sheet generated from the posting, the research and a local profile.
- MCP server with tools such as "load posting" and "research company".
- Radar in n8n: several sources, de-duplication, a sheet as application tracker, error handling and notifications.

## Later

- Plugins for Greenhouse and Lever (both have public APIs).
- Fallback plugin for pasted posting text or forwarded emails.
- Matching a CV against a posting's requirements with named gaps.

## Open questions

- LinkedIn without scraping: its terms forbid automated fetching. Options are text the user pastes in or email alerts.
- Company career pages without a public API.
