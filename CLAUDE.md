# job-radar: notes for coding agents

TypeScript (strict, ESM, Node >= 22) tool that fetches job postings from JavaScript-rendered job boards via plugins. Rules for code: `CODING_STANDARDS.md`.

## Commands

- `npm run typecheck`, `npm test`, `npm run build`. All three must pass before a PR.

## Issue tracker

- GitHub Issues in `pmkDev/job-radar`. Specs are issues; tickets are sub-issues of their spec and list their blockers under "Blocked by".
- Triage label: `ready-for-agent` (ready to implement), `ready-for-human` (needs a decision).
- PRs reference their ticket with `Closes #<n>`.
- A PR that finishes a spec or a user-visible feature updates `ROADMAP.md` ("Done", "In progress") and runs `npm run roadmap` for its generated part.

## Workflow

- Every change goes through a PR into `main`; required checks: `ci`, `gitleaks`, and `review` once it has passed on a real PR (see `REVIEW.md`). Squash merge only.
- Stacked PRs are allowed: put "Merge after #<n>" at the top of the body and rebase onto `main` after the base is merged.
- Enable auto-merge, except for PRs that touch `.github/workflows/`, `REVIEW.md`, `scripts/review/`, `CODING_STANDARDS.md`, `examples/n8n/`, or raise any privacy question (profiles, the starter company list, fixtures or examples with real content). Mark those "manual merge: <reason>".
- Invented test data is not a privacy question: fixtures and examples that are made up or derived from already merged invented fixtures (no real people, no real postings copied verbatim, placeholder IDs) go through auto-merge.

## Privacy (public repo)

Commit nothing personal: no names of real people, salary expectations, notes on specific applications, emails, tokens, API keys or credential references. Example profiles and workflows use invented placeholder values. `profile.local.json` stays untracked.
