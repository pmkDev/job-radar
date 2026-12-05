# Agent skills

Editable copies of skills by Matt Pocock from [mattpocock/skills](https://github.com/mattpocock/skills) (MIT license, Copyright (c) 2026 Matt Pocock, see [`LICENSE`](LICENSE)), installed with `npx skills@latest add mattpocock/skills --skill=<name>`. The source commit of each skill is pinned in `skills-lock.json` at the repository root. `.claude/skills/` links to these folders so that Claude Code finds them.

| Skill | Used for |
|---|---|
| `to-spec` | Turn a design conversation into a spec (stored under `docs/spec/` plus a spec issue). |
| `to-tickets` | Break a spec into tracer-bullet tickets with blocking edges, published as GitHub issues. |
| `implement` | Implement a ticket: TDD at agreed seams, then `code-review`. |
| `tdd` | The red-green loop and what makes a good test. |

`code-review` is not copied here: the review workflow downloads it at run time, pinned to a commit (see `REVIEW.md`).
