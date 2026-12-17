# Session Matchmaker

SESSIONS helps a publishing team find collaborators, build writing rooms, and review songwriter profiles.

## Pairing

Describe the people, sound, location and dates in one brief. The authenticated AI endpoint extracts up to six individual slots. Open **How the brief was read** to check the interpretation. Use **Edit filters** to change role criteria, dates or location locally. **Refine** sends just the follow-up and role names to the existing authenticated AI endpoint.

Pairing reads the roster bio locally. **Artist DNA → From the bio** groups work, genres and skills. **Evidence from the bio** shows the sentences behind each recommendation. The matcher looks for self-descriptions, actual work, repeated mentions and phrases such as “specializes in” or “occasionally.” Several roles and genres can be primary. A writer who produces house and also sings on country records ranks more strongly for those combinations. A separate mention of each skill carries less weight.

These are estimates based on language in the bio. Sparse bios can still match on roster fields. The app leaves shared fields unchanged and uses existing AI suggestions and reviewed research for preferences. This analysis adds no API call. Check the supporting sentence when the bio describes several people or projects.

- “Hotlap wants to work with a rapper in LA” looks for rap performers and writers with both hip-hop experience and vocal or topline evidence. A listed collaborator from a limited set of hip-hop artists can suggest a connection. Check the credit and confirm delivery. **Edit filters → Require rap performance** limits results to direct performance evidence in roles, tags or bios. The filter runs locally. Genre vocalist searches also consider explicit vocal skills in songwriter profiles.
- “Non-dance vocalists in LA in January” ranks singers and topliners with other genre evidence higher. Dance experience is welcome. The reason lists the relevant genres and sources. Use “no dance credits” for the stricter dance profile filter. A bare month like “in January” uses a date range.
- “House or techno producer and a soulful topliner in LA, include one of our writers” returns independent role lists and rooms that meet the published minimum.
- “LA producer who worked with Kim Petras” looks for credit or collaborator evidence. Stylistic references influence ranking separately.
- A room uses distinct writers. Best fit favors creative matches and listed links, Wildcard emphasizes complementary strengths across rosters, and Discovery favors eligible people outside the other rooms. These are suggestions based on roster data. Actual chemistry and availability need confirmation.
- Swap an eligible writer, request another lineup, or save a room in this account’s current browser. Room reports reflect the current lineup. Checkboxes in the role lists build a separate shortlist report.
- Calendar checks are on demand for published writers with linked calendars. Unlinked calendars require direct confirmation. Individual dates do not guarantee a common time.

## Checking pairing quality

Use **Songwriters → Pairing audit → Run audit** after sync. The audit runs nine fixed briefs locally. Expand a brief to see the top five names and their evidence. Counts distinguish eligible candidates from people with evidence for a preference. Ties can fall back to alphabetical order.

The comparison turns saved research off and on for the same roster. It checks for eligibility changes and validates the proposed room against its publishing and membership rules. Reviewed research can reinforce an eligible skill or suggest a stylistic connection. Required skills still need roster support. These checks measure evidence coverage and rule consistency. They do not measure real session outcomes, availability or how well AI interpreted a new brief.

**Show missing bios** includes placeholder text such as TBD. Use **Review profile gaps** to check possible conflicts between a writer’s bio and listed city. An explicit location takes precedence over old city tags. Separate remote tags still work.

For sourced updates, **Songwriters → Fill missing bios** previews up to 100 lines in the format `Name | Bio | HTTPS source`. Every name must match one roster entry, and only placeholders are eligible. The app checks row versions on save, links the source to that specific bio and uses the normal AI enrichment settings after sync.

**Pairing → Saved rooms & outcomes → Log a past session** records a completed session even if it was booked outside the app. Enter two to six roster participants, a date and the latest milestone. Save privately first. The team sees a log only when you choose to share it. Update the existing entry as the song progresses. The same lineup and date count once.

## Live artist research

**Songwriters → Research missing profiles** runs a one-time pass from a signed-in tab. Each versioned claim allows one billable web search for a public music name and standard roles. Only those fields are sent for research. The browser compares the findings with the existing bio locally. Closing the tab stops new work. In-flight profiles left interrupted after two minutes require an explicit retry. Completed records are shared through Supabase. There is no recurring bill by default.

- **Active** includes manually sourced profiles, team approvals and automatic matches. For an automatic match the research model must identify a clear result, and a title or collaborator must also occur in the bio, or a multiword name must have multiple source hosts and a matching musical trait. These are heuristics. Source URLs are checked against search metadata, which does not verify every claim.
- **Compare saved sources** runs in the current browser using already saved findings. No AI or web search calls are made for this comparison. It preselects matching titles and collaborators with multiple signals, holds possible duplicates or conflicts, and lets you inspect findings and uncheck individual sources. Check the evidence, then activate selected profiles. Only selected sources affect musical preferences. The profile shows how it was matched. Reopen the comparison for **Undo saved comparisons** or use **Return to review** on a specific writer. Writes are version checked and exclude manual imports and pending refresh proposals.
- **Check identities** shows pending results. Open **Artist DNA · Review** to see the roster entry and source links together. Approve, dismiss or skip to move through the list. Pending findings do not affect ranking. Unresolved profiles keep their existing bios and eligibility.
- **Refresh due** becomes available after 90 days. Optional automatic refresh only runs while the account is signed in with the app open on that device. Each refresh and retry incurs a new charge. A previously approved profile stays in place while replacement findings wait for review.
- In Pairing, the optional visitor lookup recognizes named session artists outside the roster. A successful lookup uses a temporary artist profile with linked sources and soft ranking signals. It creates no songwriter record. Search results are cached per browser account for up to 30 days, with up to 40 entries. A saved session keeps its original artist snapshot. Use the manual visiting artist lookup to check an artist the parser missed. Confirm the identity before relying on recommendations.
- The authenticated endpoint uses the OpenAI Responses API with the web search tool and a one-call limit. The research model defaults to gpt-4.1-mini and can be configured with RESEARCH_MODEL. Web findings remain separate from the bio enrichment queue.

## Artist DNA and session context

- **Songwriters → Show researched writers** filters to profiles with public evidence. **Artist DNA** shows profile tags, AI suggestions, project-specific findings, clickable sources and roster connections. A shared release, a shared name and a held session carry different meanings. Group projects have separate context from a member's solo history.
- Start from **Pair with** or write “Artist is in LA looking for a vocalist”. The browser recognizes unambiguous subject names and researched project aliases. Check the selected artist above the results. Add or remove the artist manually if needed. The session artist is excluded from candidates. Publishing requirements still apply to the requested slots.
- **Brief** follows your request. **Crossover**, **Left field** and **Club** add soft musical preferences. **Fresh pairing** deprioritizes documented past links to the session artist. Absence of a link leaves prior work unknown. **Use public research** switches sourced evidence on and off for the same brief. Required roles, credits, locations and hard filters still use the original roster. Project identification remains in place during comparison.
- **My feedback** changes candidate order for the same artist, direction, role and musical constraints on the current browser under this account. One selection per writer and context adds or subtracts at most eight points. Use **My A&R feedback** to remove a choice. Current room members stay in place until you request a different lineup. Feedback text stays out of shared rooms and reports.
- Import manually reviewed public findings under **Songwriters → Import artist research**. Start a plain text file with a review date (YYYY-MM-DD). Each subsequent line contains writer name | project name | comma-separated traits | comma-separated connections | short finding | HTTPS source URL. Use one line per source. List only substantiated musical connections. No contact details. Preview names and replacements before saving. Each exact unique match updates its own artistResearch field using a version check. Include all retained sources when updating a writer. A partial save can be retried after sync. Existing bios, notes, calendars and AI profiles are preserved. Only opt-in refresh can start web research on sign-in. The app does not listen to recordings.

## V3 workflow

- Try “more alt-R&B, less pop, keep Benni”. A follow-up adjusts the active role. Pin by name only when the match is unambiguous. A pin cannot override eligibility or room constraints. Use **Undo change** to step back. Open **Edit filters** for exact credits, soft preferences, hard exclusions, date windows or location. Candidate counts preview each role independently.
- Artist and track references use text descriptors suggested by the model, related musical terms, profile text and reviewed or inferred tags. The app does not analyze audio. Explicit credit searches only use recorded evidence. A request for someone new to an artist reduces the priority of documented prior collaborators. Unlisted work remains unknown.
- In Songwriters, use **Review profile gaps** to find missing roles, locations, rosters, bios or conflicting base cities. Under **Credits & AI suggestions**, open **Review credits** to confirm, dismiss or reset an artist relationship. Detection is rule-based and fallible. An artist-level review takes precedence over automatic extraction until reset. It does not edit the bio or trigger enrichment.
- **Save room** captures the actual lineup. Under **Saved rooms & outcomes**, choose the latest milestone and whether to pair again. Held sessions, demos, holds, cuts and releases give eligible past pairings a capped bonus for Best fit in future searches. Selecting No suppresses the bonus. Scheduling cancellations do not count against creative fit. Discovery favors new combinations. This uses an explicit scoring rule, with no model training.
- Saves stay on this browser under the signed-in account until **Share with team**. Shared data includes lineup, filters, location, dates and outcomes. The original free-text brief, contact fields and calendar URLs are excluded. Team rooms live in the first writer's teamRooms array in Supabase, with version checks. Deleting that profile removes the associated team history. Use **Move to private** to keep a device copy before deleting. Changes to the shared lineup metadata require current roster sync.
- Open **Find shared availability** for a room. Choose time zone, duration and any one linked studio, a specific studio, or writers only. Up to three nonoverlapping suggestions are shown for the first 31 calendar days starting at the first eligible date. The default search window is 11 am to 11 pm in the chosen zone. Every participant needs a readable linked published calendar. Unconfirmed availability is labeled. The app never books or messages people from these controls.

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
