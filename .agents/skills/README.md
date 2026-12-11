# Agent skills

Editable copies of skills by Matt Pocock from [mattpocock/skills](https://github.com/mattpocock/skills) (MIT license, Copyright (c) 2026 Matt Pocock, see [`LICENSE`](LICENSE)), installed with `npx skills@latest add mattpocock/skills --skill=<name>`. The source commit of each skill is pinned in `skills-lock.json` at the repository root. `.claude/skills/` links to these folders so that Claude Code finds them.

| Skill | Used for |
|---|---|
| `to-spec` | Turn a design conversation into a spec (stored under `docs/spec/` plus a spec issue). |
| `to-tickets` | Break a spec into tracer-bullet tickets with blocking edges, published as GitHub issues. |
| `codebase-design` | Shared vocabulary for deep modules, seams and deepening opportunities; used when designing or improving interfaces. |
| `implement` | Implement a ticket: TDD at agreed seams, then `code-review`. |
| `tdd` | The red-green loop and what makes a good test. |
| `grill-me` | Entry point (`/grill-me`) for a design interview; it only calls `grilling`. |
| `grilling` | Interview the user in rounds over a design tree, each question with a recommended answer, until nothing is left assumed; runs before `to-spec`. |

`code-review` is not copied here: the review workflow downloads it at run time, pinned to a commit (see `REVIEW.md`).

## Local edits

The copies are expected to diverge from upstream, so the `computedHash` values in `skills-lock.json` describe the upstream files and no longer match edited copies. Edited copies:

- `implement`: agents may invoke it (#68).
- `to-spec`, `to-tickets`: the pointer to `/setup-matt-pocock-skills` (not installed here) is replaced by the conventions in `CLAUDE.md`.
- `codebase-design`: `DESIGN-IT-TWICE.md` no longer refers to `GLOSSARY.md`, which does not exist (it is missing upstream, too).

The `LICENSE` keeps the upstream copyright line; it is Matt Pocock's own.
