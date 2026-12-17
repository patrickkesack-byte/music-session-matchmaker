# Session Matchmaker

SESSIONS helps a publishing team find collaborators, build writing rooms, and review songwriter profiles.

## Pairing

Describe the people, sound, location and dates in one brief. The authenticated AI endpoint extracts up to six individual slots. Open **How the brief was read** to check the interpretation. Search again to correct it.

- “Non-dance vocalists in LA in January” ranks singers and topliners with other genre evidence higher. Dance experience is welcome. The reason lists the relevant genres and sources. Use “no dance credits” for the stricter dance profile filter. A bare month like “in January” uses a date range.
- “House or techno producer and a soulful topliner in LA, include one of our writers” returns independent role lists and rooms that meet the published minimum.
- “LA producer who worked with Kim Petras” looks for credit or collaborator evidence. Stylistic references influence ranking separately.
- A room uses distinct writers. Best fit favors creative matches and listed links, Wildcard emphasizes complementary strengths across rosters, and Discovery favors eligible people outside the other rooms. These are suggestions based on roster data. Actual chemistry and availability need confirmation.
- Swap an eligible writer, request another lineup, or save a room in this account’s current browser. Room reports reflect the current lineup. Checkboxes in the role lists build a separate shortlist report.
- Calendar checks are on demand for published writers with linked calendars. Unlinked calendars require direct confirmation. Individual dates do not guarantee a common time.

## Profile review

While a team member has the app open and signed in, the roster sync queues new or changed bios and labeled credit lists for OpenAI. The Songwriters tab shows progress and offers pause, resume and retry on this device. Closing the app interrupts work. The next signed-in session picks up from the shared results. Browser locks coordinate tabs on one device. Simultaneous devices can occasionally analyze the same writer, but only the first write for a given row version succeeds.

Each eligible profile uses one request, with limited retries. Contact and calendar fields are excluded. Keep private information out of bios and labeled credits. Suggestions require a quote from the input and live in a separate aiProfile object on the shared row. A versioned fingerprint invalidates results when the input changes. Empty results are remembered. Inferred musical tags help with search and soft preferences only. They cannot satisfy mandatory skills, roles or credit requirements.

Open **Credits & AI suggestions** to inspect quotes, remove suggestions or add selected ones to confirmed fields. Removal persists until the input changes. Manual previews remain available for pending profiles. Saving a review checks for concurrent changes.

## Running and testing

Use the Vercel project with the existing Supabase configuration and OpenAI settings below. The browser and server must use the same Supabase project. Set SUPABASE_URL and SUPABASE_ANON_KEY on the server if overriding the built-in project. Serve locally with `vercel dev` for API access. No schema migration is required. Run `node --test tests/*.test.js` for offline matching and endpoint tests.

## CSV import format

Use `songwriter_import_template.csv`.

Headers must be:

- `name`
- `location` (required)
- `personal_contact` (required)
- `manager_contact` (required)
- `preferred_contact` (optional, `email` default or `text`)
- `calendar_provider` (optional, `google` default or `icloud`)
- `published` (optional, accepts `true/false`, `yes/no`, `1/0`; defaults to `false`)
- `tags`
- `bio` (required)
- `notes`
- `calendar_id` (optional, Google Calendar ID or iCloud ICS URL)

Tag format:

- In CSV, tags are `|`-separated in the `tags` column
- Example: `topliner|dance pop|weeknights|major label pop`
- The app automatically appends `location` as a tag if it is not already present

## Google Calendar local setup

- Create a Google OAuth Web Client in Google Cloud
- Add `http://localhost:8000` (or your chosen localhost port) to Authorized JavaScript origins
- Use scopes:
  - `https://www.googleapis.com/auth/calendar.readonly`
  - `https://www.googleapis.com/auth/calendar.events`
- Run the app from localhost (for example: `python3 -m http.server 8000`), not `file://`
- If you previously connected with read-only scope, disconnect and reconnect so event creation permission is granted

## iCloud calendar support

- Use songwriter `calendar_provider = icloud` and set `calendar_id` to a shared ICS/webcal URL
- If direct browser fetch is blocked, set `iCloud ICS Proxy URL` in the app (local proxy recommended)

## OpenAI setup (prompt-first pairing)

- In Vercel Project Settings -> Environment Variables, add:
  - `OPENAI_API_KEY` (required)
  - `OPENAI_MODEL` (optional; default is `gpt-4o-mini`)
- Redeploy after setting env vars.
