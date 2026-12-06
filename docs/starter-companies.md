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

## Greenhouse (checked on 2026-12-06)

Pool: Greenhouse (vendor), Airbnb, Stripe, Figma, Discord, Cloudflare, Datadog, GitLab, Elastic, Coinbase, Robinhood, Reddit, Pinterest, Lyft, Instacart, Dropbox, Twilio, Okta, MongoDB, Databricks, Anthropic, Brex, Asana, HubSpot, Squarespace, Grammarly, Duolingo. Listed jobs at the time of the check (`/v1/boards/<slug>/jobs?pay_transparency=true`, HTTP 200):

| Slug | Listed jobs | Result |
|---|---|---|
| `greenhouse` | 18 | vendor's own board: in (rule 1 applies whatever its size) |
| `airbnb` | 191 | in range, largest: in |
| `robinhood` | 179 | in range, second largest: in |
| `figma` | 132 | in range, not needed (list is full) |
| `lyft` | 147 | in range, not needed |
| `pinterest` | 145 | in range, not needed |
| `reddit` | 171 | in range, not needed |
| `instacart` | 104 | in range, not needed |
| `asana` | 111 | in range, not needed |
| `twilio` | 103 | in range, not needed |
| `dropbox` | 78 | in range, not needed |
| `duolingo` | 58 | in range, not needed |
| `discord` | 32 | below 50 |
| `squarespace` | 21 | below 50 |
| `coinbase` | 259 | above 200 |
| `brex` | 260 | above 200 |
| `gitlab` | 231 | above 200 |
| `datadog` | 392 | above 200 |
| `elastic` | 366 | above 200 |
| `okta` | 358 | above 200 |
| `mongodb` | 432 | above 200 |
| `cloudflare` | 539 | above 200 |
| `anthropic` | 667 | above 200 |
| `stripe` | 750 | above 200 |
| `databricks` | 846 | above 200 |
| `hubspot`, `grammarly` | - | no board answered under that slug (404) |

Boards of other systems are added together with their plugin, applying the same rule. A test fails if a board system with a plugin has fewer than two or more than three entries, and the schema test rejects unknown systems, invalid slugs, extra fields and duplicates.

## Terms

The entries are boards that their companies publish through Ashby's or Greenhouse's public job-board API. The list holds slugs only; no job data is stored in the repository.
