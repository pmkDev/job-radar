# Coding standards

These rules are checked in review. Tooling-enforced rules (`tsc` strict mode) are not repeated here.

1. **No `any`.** Parse external data from `unknown` and narrow it; untrusted JSON never flows into the domain types unchecked.
2. **One error type.** Failures surface as `JobRadarError` with a `code`. Do not throw plain `Error` or strings across module boundaries.
3. **Plugins are independent.** A plugin imports from the core, never from another plugin. The core knows plugins only through the plugin interface.
4. **Plugins own their data access.** Each plugin decides how it gets data, but it receives `fetch` and limits from the caller instead of reaching for globals, so tests can inject them.
5. **No live network in tests.** Tests run against recorded fixtures. Fixtures are trimmed to what the test needs.
6. **Test behaviour, not implementation.** Test through the public interface (resolve a URL, get a posting or an error). No assertions on private helpers or call counts of internals.
7. **No scraping or browser automation.** Use public APIs only.
8. **No personal data.** No real people, contact details, application notes, tokens or credential references in code, fixtures, examples or docs. Example values are invented.
9. **Honest docs.** README and ROADMAP list only what is implemented and tested.
10. **Small, named modules.** Names say what a thing does or holds; no `utils`/`helpers` grab-bags. Export only what callers need.
11. **English** for code, comments, docs, commits and issues.
