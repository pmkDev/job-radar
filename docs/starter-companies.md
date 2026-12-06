# Starter company list

`packages/sources/src/starter-companies.ts` lists the companies that `job-radar snapshot` fetches on a fresh clone. It is neutral on purpose: it is not derived from anyone's own search, and nobody's target companies belong in it. Personal companies go into the local company file (see the README).

## Rule for choosing entries

For every board system that has a plugin, the list holds two to three companies, chosen by this rule (one entry is allowed when the pool holds no further neutral board, see the end of the rule):

1. **The vendor's own board**, if the vendor runs one on its own system and it lists jobs on the endpoint the plugin uses. The size does not matter: a vendor board below 50 jobs is still in (Greenhouse, 18 jobs), a vendor board that lists no jobs on that endpoint is not (Lever, 0 jobs on the US host).
2. **The largest boards of a fixed candidate pool that answer live**, filled up to three. The pool is a set of widely known companies with a public board on that system, assembled by whoever adds the entries and recorded below together with every result, so that anyone can repeat the selection. Only boards with 50 to 200 listed jobs qualify, so that the first run stays small and no board with thousands of jobs dominates; among those, the largest come first. If no board of the pool is in that range, the largest live boards below the range are taken instead.
3. The answer is checked live (HTTP 200 and a job list) on the day the entry is added.

If the pool holds no second neutral board that answers live, the system has one entry, and the section of that system says why.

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
| `lever` | 0 (US), 6 (EU) | vendor's own board, but it lists no jobs on the US host, which the plugin asks first (rule 1 needs jobs on the plugin's endpoint); the EU host lists 6, not a board a user would start from: not used |
| `netflix`, `plaid`, `mistral`, `kraken`, `coinbase`, `attentive` | - | no board answered under that slug on either host |

Only two boards of the pool are in range, so Lever has two entries (the list allows two to three). Both entries answer on the US host. Among the pool, only the vendor's own slug `lever` answers on the EU host (6 listed jobs); no company board of the pool lives there, so the EU fallback is tested only against invented fixtures and a live check of that one slug.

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

## SmartRecruiters (checked on 2026-12-06)

Pool: SmartRecruiters (vendor), BoschGroup, Sixt, Continental, Ubisoft2, CERN, Equinox, Visa, Square, McDonalds, Skechers, LinkedIn, Ikea, Adidas, Siemens, Allianz, Deloitte, Bosch, H-M, Zalando, Delivery-Hero, Celonis, Personio. SmartRecruiters boards can hold thousands of jobs, so the plugin asks per country (`de`, `at`, `ch`, 100 per page), and the listed jobs below are what that request returns: the sum of `totalFound` over the three countries (`/v1/companies/<id>/postings?limit=1&country=<cc>`, HTTP 200).

| Id | Listed jobs (de + at + ch) | Result |
|---|---|---|
| `Continental` | 199 (127 + 71 + 1) | in range, largest: in |
| `CERN` | 64 (0 + 0 + 64) | in range, second largest: in |
| `Sixt` | 444 | above 200 |
| `BoschGroup` | 857 | above 200 |
| `Ubisoft2` | 2 | below 50 |
| `SmartRecruiters` | 0 (the vendor's own board lists 2 jobs, both in Poland) | vendor's own board, but it lists no jobs on the plugin's request (rule 1 needs jobs on the plugin's endpoint): not used |
| `Equinox` | 0 (783 worldwide) | no jobs in `de`, `at`, `ch` |
| `Visa`, `Square`, `McDonalds`, `Skechers`, `LinkedIn`, `Ikea`, `Adidas`, `Siemens`, `Allianz`, `Deloitte`, `Bosch`, `H-M`, `Zalando`, `Delivery-Hero`, `Celonis`, `Personio` | 0 | HTTP 200 with `totalFound: 0` (no board under that id) |

Only two boards of the pool are in range, so SmartRecruiters has two entries (the list allows two to three). `Continental` is close to the upper limit (199 at the time of the check). The API answered the same for `cern` and `CERN` and for `Continental` and `continental`; the entries use the spelling of the board's own `company.identifier`.

## Personio (checked on 2026-12-06)

Pool: Personio (vendor), Celonis, FlixBus, Sennder, N26, Mambu, Taxfix, SumUp, Raisin, Enpal, Forto, Wefox, Idealo, Heyjobs, Omio, Babbel, Cognigy, Staffbase, Contentful, Mytheresa, Tado, Clark, Billie, Pliant, Choco, Sonnen, 1komma5, Joblift, Auto1, Trivago, Sixt, Ecosia, Mymuesli, Check24, Freeletics, Jobrad, Knowunity, Adjust, Tourlane, Scout24, HelloFresh, Bitpanda, Swisscom, Kununu, Dynatrace, Refurbed, HomeToGo, Wunderflats, Lieferando, Mytaxi, Vivid, Moss, Mimi, Cargo, Ada, Xentral, Personio-Demo. Every slug was asked on the `.de` feed host (`<slug>.jobs.personio.de/xml`, HTTP 200 and a `<workzag-jobs>` document); the `.com` host was not checked for the pool. Listed jobs at the time of the check:

| Slug | Listed jobs | Result |
|---|---|---|
| `personio` | 13 | vendor's own board: in (rule 1 applies whatever its size) |
| `vivid` | 17 | no board of the pool is in range, so the fallback of rule 2 applies: the largest board below the range: in |
| `clark` | 4 | below the range, smaller than `vivid` |
| `ada` | 1 | below the range, smaller than `vivid` |
| `tado`, `freeletics` | 0 | feed answers, but lists no jobs |
| all other slugs of the pool | - | no board answered under that slug (404) |

No board of the pool lists 50 to 200 jobs, so Personio has two entries (the list allows two to three). The vendor's feed answers with CORS and an ETag (a conditional request returns 304).


## Recruitee (checked on 2026-12-06)

Pool: Recruitee (vendor), bunq, Mollie, Tier, Bolt, Miro, Wefox, Sennder, Trivago, Picnic, Coolblue, Framer, Catawiki, Bynder, Sendcloud, MessageBird, Backbase, Mendix, TomTom, Otrium. Every slug was asked on `<slug>.recruitee.com/api/offers/`. Listed jobs at the time of the check:

| Slug | Listed jobs | Result |
|---|---|---|
| `bunq` | 16 | no board of the pool is in range, so the fallback of rule 2 applies: the largest board below the range: in |
| `recruitee` | - | the vendor's own board does not exist on the endpoint (404): not used |
| all other slugs of the pool | - | no board answered under that slug (404) |

Recruitee has one entry: `bunq` is the only neutral board of the pool that answers, so the list holds one instead of two to three. The API mirrors the request's origin (CORS) and sends no cache validators.

## Workable

Workable: no entry. The plugin is unofficial and off by default, and the list serves the sources that run by default. Of about 90 well-known slugs checked, none gave a suitable neutral board.

Boards of other systems are added together with their plugin, applying the same rule. A test fails if a board system with an official plugin has fewer than two entries (Recruitee: fewer than one), or any system has more than three entries, and the schema test rejects unknown systems, invalid slugs, extra fields and duplicates.

## Terms

The entries are boards that their companies publish through Ashby's, Greenhouse's, Lever's, SmartRecruiters', Personio's or Recruitee's public job-board APIs. The list holds slugs only; no job data is stored in the repository.
