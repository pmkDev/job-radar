# Review policy

Every pull request gets the `review` check. It runs Claude Code with the
[`code-review` skill by Matt Pocock](https://github.com/mattpocock/skills/tree/bbadaa631c37af594e5a05c9cefacd9956136b18/skills/engineering/code-review)
(MIT license, Copyright (c) Matt Pocock), downloaded at run time pinned to commit
`bbadaa631c37af594e5a05c9cefacd9956136b18` and not copied into this repository.

The skill reviews the diff against the base branch on two separate axes:

- **Standards**: does the code follow `CODING_STANDARDS.md` and `CLAUDE.md`, plus the skill's code-smell baseline?
- **Spec**: does the code do what the originating spec asks? The spec is the ticket referenced with `Closes #<n>` and its parent spec issue.

This policy adds what the skill leaves open: a verdict the check can act on.

## Severity

- **hard**: a violation of a documented rule in `CODING_STANDARDS.md` or `CLAUDE.md`; a spec requirement that is missing, partial, or implemented wrongly; a security or privacy problem (anything personal or secret in the diff); a documentation claim that the code does not back (see below).
- **judgement**: everything else, including every code smell from the baseline and scope creep that does no harm. Judgement findings never block on their own.

## Documentation claims

When the diff touches `README.md`, `ROADMAP.md`, a package README (`packages/*/README.md`), an app README (`apps/*/README.md`) or any other Markdown file under `examples/` or `docs/`, check every claim in the changed lines about what the project does, supports or integrates with. A claim counts as backed only if code at HEAD implements it and a test or a documented manual check covers it. Treat as a hard finding:

- a capability, integration or option described as available now ("today", "supports", "works with", a function signature, a CLI flag) that the code does not implement;
- a ROADMAP "Done" entry without implementing code and tests;
- an example call or output that does not match the code.

Planned work is fine when it is clearly worded as planned ("planned", "next", "later"). Report each unbacked claim with the sentence quoted and what is missing in the code.

## Verdict

- **REWORK** if there is at least one hard finding.
- **APPROVE** otherwise.

The gate fails the check on REWORK, on an APPROVE that still lists a hard finding, and when the verdict is missing or unreadable (fail closed).

The gate script and this policy are taken from `main`, not from the pull request, so a pull request cannot loosen its own gate. One exception: the Claude GitHub App only runs the review workflow as it is on `main`, so a pull request that changes the review setup (the workflow, this policy or the gate script) may get no verdict. If, and only if, such a pull request has no verdict, the gate passes it with a warning annotation, and the owner reviews and merges it by hand. If it does get a verdict, the verdict is judged as usual.

## Reuse after a base merge

A push that leaves the pull request's own change as it was, typically a merge of the base branch into the PR branch, reuses the verdict of the previous head instead of running a new review. `scripts/review/reuse.ts` (taken from the base branch like the gate) decides, and every doubt means a new review:

- Only `synchronize` can reuse; `opened`, `reopened` and `ready_for_review` always review, and so does a manual re-run of the check (the way to get a fresh review after a REWORK that only the base branch could fix, or after the spec was edited).
- The PR's own change (`git diff --binary` from the merge base to the head, without blob ids and hunk line numbers) must be identical at the new and at the previous head. Every added, removed and context line counts, binary content included.
- The PR touches nothing under `.github/` or `scripts/review/`, nor `REVIEW.md` or any `CODING_STANDARDS.md`, `CLAUDE.md` or `AGENTS.md`. The base branch changed none of these review inputs (the review workflow included) since the earlier review.
- The latest review run of the previous head, for this pull request, finished and recorded a clean APPROVE or REWORK (a step named `Reusable verdict: <verdict>` that matches the job result). A missing, unreadable or inconsistent verdict is never reused.

A reused APPROVE passes and a reused REWORK fails, with a note on the check; the comment of the earlier review stays.

## Output

The reviewer returns the verdict as structured output (`verdict`, `scope`, `specSource`, `standards`, `spec`; each finding has `severity`, `title`, `location`, `detail`). The workflow renders the pull-request comment from that output, so the comment and the check can never disagree.
