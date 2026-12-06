# Starter company list

`packages/sources/src/starter-companies.ts` lists the companies that `job-radar snapshot` fetches on a fresh clone. It is neutral on purpose: it is not derived from anyone's own search, and nobody's target companies belong in it. Personal companies go into the local company file (see the README).

## Rule for choosing entries

For every board system that has a plugin, the list holds two to three companies, chosen by this rule:

1. **The vendor's own board**, if the vendor runs one on its own system.
2. **The largest boards of a fixed candidate pool that answer live**, filled up to three. The pool is a set of widely known companies with a public board on that system, assembled by whoever adds the entries and recorded below together with every result, so that anyone can repeat the selection. Only boards with 50 to 200 listed jobs qualify, so that the first run stays small and no board with thousands of jobs dominates; among those, the largest come first.
3. The answer is checked live (HTTP 200 and a job list) on the day the entry is added.

The pool names the companies and the measurement; it never contains a company from a personal list. A contributor who adds a company states in the pull request which rule it follows.

## Ashby (checked on 2026-12-05)

Pool: Ashby (vendor), Notion, Ramp, Plaid, Supabase, Cohere, ElevenLabs, Vanta, Linear, Snowflake, OpenAI, Deel, Retool, Lilt, Perplexity, Anthropic, Mistral. Listed jobs at the time of the check:

| Slug | Listed jobs | Result |
|---|---|---|
| `Ashby` | 72 | vendor's own board: in |
| `ramp` | 185 | in range, largest: in |
| `notion` | 177 | in range, second largest: in |
| `plaid` | 140 | in range, not needed (list is full) |
| `cohere` | 113 | in range, not needed |
| `elevenlabs` | 95 | in range, not needed |
| `supabase` | 83 | in range, not needed |
| `vanta` | 56 | in range, not needed |
| `linear` | 30 | below 50 |
| `snowflake` | 398 | above 200 |
| `openai` | 884 | above 200 |
| `deel` | 0 | no listed jobs |
| `retool`, `lilt`, `perplexity-ai`, `anthropic`, `mistral` | - | no board answered under that slug |

## Lever (checked on 2026-12-06)

Pool: Lever (vendor), Spotify, Palantir, Veeva, Pigment, Netflix, Plaid, Mistral, Kraken, Coinbase, Attentive, WeRide, Neon, Outreach, Binance, Zoox. Every slug was asked on the US host (`api.lever.co`) and, for completeness, on the EU host (`api.eu.lever.co`). Listed jobs at the time of the check:

| Slug | Listed jobs | Result |
|---|---|---|
| `pigment` | 124 | in range, largest: in |
| `spotify` | 110 | in range, second largest: in |
| `zoox` | 247 | above 200 |
| `palantir` | 302 | above 200 |
| `veeva` | 884 | above 200 |
| `outreach` | 18 | below 50 |
| `neon` | 8 | below 50 |
| `weride`, `binance` | 4 | below 50 |
| `lever` | 0 (US), 6 (EU) | vendor's own board: the US host lists no jobs, the EU host lists 6 (below 50, not a board a user would start from): not used |
| `netflix`, `plaid`, `mistral`, `kraken`, `coinbase`, `attentive` | - | no board answered under that slug on either host |

Only two boards of the pool are in range, so Lever has two entries (the list allows two to three). Both entries answer on the US host. Among the pool, only the vendor's own slug `lever` answers on the EU host (6 listed jobs); no company board of the pool lives there, so the EU fallback is tested only against invented fixtures and a live check of that one slug.

Boards of other systems are added together with their plugin, applying the same rule. A test fails if a board system with a plugin has fewer than two or more than three entries, and the schema test rejects unknown systems, invalid slugs, extra fields and duplicates.

## Terms

The entries are boards that their companies publish through Ashby's public job-board API or Lever's public Postings API. The list holds slugs only; no job data is stored in the repository.
