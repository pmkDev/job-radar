# Coding standards

These rules are checked in review. Tooling-enforced rules (`tsc` strict mode) are not repeated here.

1. **No `any`.** Parse external data from `unknown` and narrow it; untrusted JSON never flows into the domain types unchecked.
2. **One error type.** Failures surface as `JobRadarError` with a `code`. Do not throw plain `Error` or strings across module boundaries.
3. **Plugins are independent.** A plugin imports from the core, never from another plugin. The core knows plugins only through the plugin interface.
4. **Plugins describe their data access; the runner performs it.** A plugin declares the requests it needs and parses the responses (rule 12). The runner sends them through an injected transport with its limits, so tests need no network and no globals.
5. **No live network in tests.** Tests run against recorded fixtures. Fixtures are trimmed to what the test needs.
6. **Test behaviour, not implementation.** Test through the public interface (resolve a URL, get a posting or an error). No assertions on private helpers or call counts of internals.
7. **No scraping or browser automation.** Use public APIs only.
8. **No personal data.** No real people, contact details, application notes, tokens or credential references in code, fixtures, examples or docs. Example values are invented.
9. **Honest docs.** README and ROADMAP list only what is implemented and tested.
10. **Small, named modules.** Names say what a thing does or holds; no `utils`/`helpers` grab-bags. Export only what callers need.
11. **English** for code, comments, docs, commits and issues.
12. **Plugins are pure and do no I/O.** A plugin turns data into postings and performs no requests or file access of its own. Every request goes through the runner.
13. **The core stays free of Node-only imports.** Outside its Node entry point, the core imports no Node-only modules (`node:*`), so it runs in the browser unchanged.
14. **Apps use public exports only.** An app imports a package only through its public exports, never through deep or relative paths into the package.
