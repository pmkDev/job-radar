# n8n example: rate an Ashby posting against a profile

`job-radar-workflow.json` is an n8n workflow that loads one Ashby posting on a schedule, has an AI agent rate it against a candidate profile, and emails the result. It is the manual version of what job-radar automates: the first three steps below are what the Ashby plugin does in one call.

## Flow

1. **Schedule Trigger** starts the run.
2. **HTTP Request** loads the company's whole board from Ashby's public job-board API (`/posting-api/job-board/<company>?includeCompensation=true`).
3. **Split Out** turns the board's `jobs` list into one item per posting.
4. **Filter** keeps the posting whose `id` matches the posting ID from the URL.
5. **AI Agent** (with an Anthropic chat model) rates the posting's plain-text description against the profile in its system message. A **Structured Output Parser** forces this shape:

   | Field | Type |
   |---|---|
   | `rating` | number, 1–10 |
   | `must_have_matches`, `must_have_gaps` | list of strings |
   | `nice_to_have_matches`, `nice_to_have_gaps` | list of strings |
   | `ownership_assessment` | string |
   | `recommendation` | string |

6. **Send Evaluation By Email** (Gmail) sends an HTML summary with company, links to the posting and the application form, rating, matches and gaps, ownership assessment and recommendation.

**HTTP Request, Split Out and Filter** are the steps the Ashby plugin replaces: `npm run fetch -- <posting-url>` returns the same posting, already selected and normalized. n8n cannot call job-radar directly yet; until then, the workflow keeps these three steps.

## Use it

1. Import `job-radar-workflow.json` into n8n.
2. In **HTTP Request** and **Filter**, put the company slug and posting ID of the posting you want to watch. The example uses a public posting on Ashby's own board.
3. Attach your own credentials to **Anthropic Chat Model** and **Send Evaluation By Email**; the export contains none.
4. Replace `you@example.com` with your address and the invented profile in the agent's system message with your own.

All personal values in this export are placeholders or invented.

Note: the email template inserts the agent's output into HTML without escaping. Posting text can influence that output, so treat the email as untrusted content or add escaping before using the workflow beyond personal use.
