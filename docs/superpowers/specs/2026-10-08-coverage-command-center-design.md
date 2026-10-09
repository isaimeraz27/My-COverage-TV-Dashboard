> **Superseded 2026-10-08** by `~/Projects/Quopilot/docs/superpowers/specs/2026-10-08-front-office-design.md`. Isai decided to build this inside Quopilot. Kept for history.

# Coverage command center: design

Date: 2026-10-08. Status: draft for Isai's review. Client: Coverage Insurance
Agency (Lester Martinez, Miami Lakes). Built by Perspicality.

## What this is

One web app that runs Coverage's front office. It has three ways in:

- **The dashboard** on staff computers and phones: the lead pipeline, plus
  Lester's sorted inbox and deadlines, which only he can open.
- **The office TV**, which shows the pipeline in large type with no private
  detail.
- **Text messages.** Lester texts a number and the assistant answers: what needs
  him, send this draft, give that to Yoselin, move this lead.

Leads arrive on their own from four places: the SMS drip's Forward button,
Quopilot's website quote form, Quopilot intakes, and Agency Compass (a policy
going active). Staff add walk-ins, referrals and phone calls by hand.

Lester was weighing whether to hire an assistant. This covers the inbox and the
pipeline tracking an assistant would do, for well under $100 a month. It does not
answer the phone, greet walk-ins, work carrier portals, or type quotes into
Agency Compass. The spec says that plainly to Lester so he can decide what, if
anyone, he still needs.

## What exists today (measured 2026-10-08)

- **CIA Lead Board** (`cia-lead-board/`, Vercel + Upstash Redis, shared office
  password). All 12 cards were loaded in the same 3 seconds on 2026-09-10 and
  nothing has changed since. It served zero requests in the 24 hours before noon
  on Thursday 10-08, so it is not on the office TV.
- **SMS drip Forward** (`sms-drip`, `src/domain/forward.ts`). It emails one fixed
  address, Lester's mailbox (`FORWARD_EMAIL_TO`). It has been pressed 11 times
  since June, the last on 2026-08-10. In the same 30 days, 214 people replied to
  Coverage's texts. Perspicality's team presses Forward when a lead wants a call.
- **Quopilot.** It took 3 finished website quote requests and 4 abandoned ones
  between 2026-09-09 and 10-08. Its notify list holds only Isai's address, so the
  office never saw them. CSRs ran 32 intakes in September and October. It sent 6
  leads to Agency Compass, all in September.
- **Agency Compass API (ApiX).** It has 13 endpoints and none of them lists
  anything. There is no endpoint for quotes and no way to ask what is new. It can
  return a customer's active policies by customer reference ID, and Quopilot
  holds that ID for every lead it sends.
- **Lester's email.** It is Microsoft 365 bought through GoDaddy: sign-in goes
  through `sso.godaddy.com`, and a Proofpoint filter sits in front. The activity
  tracker on his PC logged Outlook 668 times in the July sample, against Excel's
  372.
- **Twilio.** The account all three SMS boxes share was suspended for billing on
  10-05 and again on 10-06. Its 10DLC campaign is registered for a business
  called "DetailGo" with a booking use case. An idle toll-free number,
  `+18333858272`, is rented with no verification submitted.

## Goals

1. Every lead Coverage works sits on one board with its source, owner, stage,
   history and next follow-up.
2. Nobody has to type a lead in when another system already knows it.
3. Lester sees only the email that needs him, with a summary, a draft where one
   helps, and one tap to hand it to staff.
4. Carrier deadlines (cancellation, non-renewal, underwriting, payment) never sit
   unread.
5. Lester can run all of this from his phone by text.
6. Staff need no training beyond a 10-minute walkthrough. Every action is a
   labelled button, and nothing depends on drag-and-drop.

## Non-goals

- The app never writes to Agency Compass. Compass has no delete, and Quopilot
  already writes there with duplicate checks.
- It reads no other mailbox at launch: not info@ and not the staff inboxes.
- It does not read attachment contents. It sees file names only.
- No email goes to a client unless a person approves it, by button or by
  replying YES.
- No phone system integration. RingCentral stays as it is.
- It is built for Coverage only. Nothing here is multi-tenant, though it should
  generalize later without a rewrite.

## People and access

| Person | Role in the app | Sees |
|---|---|---|
| Lester Martinez | owner | everything, including Inbox, Deadlines, Settings |
| Chantal Fuentes, Lausbel Romero, Yoselin Marinez, Yolanda Santiesteban | staff | pipeline, their follow-ups, items Lester hands them |
| Isai, Efrain | admin (Perspicality) | pipeline, settings, system health. Not Inbox or Deadlines unless Lester turns that on |
| Office TV | display | the TV view only |

**Sign-in.** People sign in with their email address. The app emails a 6-digit
code, valid for 15 minutes, and the session lasts 90 days on that device. There
are no passwords to forget. Lester can also text "link" to the assistant and get
a sign-in link on his phone. The TV pairs once: it shows a code on screen, and an
admin types that code into Settings.

Sign-in emails come from a perspicality.com sender, which Resend already
verifies. Proofpoint may hold a new sender, so the first send to each person gets
checked, and Lester's admin allowlists the sender if needed.

## Architecture

```
 SMS drip (Fly, lester-sms-drip) ──Forward──┐
 Quopilot API (Fly) ──web lead, intake,     │
     Compass send, policy active────────────┤  signed webhooks
 Microsoft Graph ──new mail notifications───┤
 Twilio ──Lester's texts────────────────────┤
                                            ▼
                         Command center (Fly, Node + TypeScript)
                         Fastify, Eta templates, htmx, Tailwind
                         live updates over server-sent events
                         background worker in the same process
                                            │
                                     Postgres (Neon)
                                            │
          Claude Haiku 5.5 (sorting, drafts, text assistant)
          Microsoft Graph (read, categorize, draft, send as Lester)
          Twilio (texts to Lester)   Resend (sign-in codes)
```

**Why Fly and not the current Vercel app.** The assistant needs webhooks that
answer within seconds, jobs every minute (the inbound queue, follow-up
reminders), daily jobs (the 8:30 brief, Graph subscription renewal, the policy
check) and a live connection to the TV. A long-running server on Fly handles all
of that in one process. The SMS drip and Quopilot's API already run on Fly, so
deploys, secrets and logs work the way the team knows. App name
`coverage-command-center`, region `iad`, one shared-cpu machine with 512 MB.

**Why Fastify, Eta and htmx.** They are the SMS drip's stack, which Isai and
Efrain both maintain. Pages render on the server and htmx swaps the parts that
change. The board uses SortableJS from cdnjs for desktop dragging, and every drag
has a button that does the same thing.

**Why Postgres on Neon.** Email summaries, drafts, per-person access and a full
action history outgrow a Redis hash. Neon gives managed backups with
point-in-time restore. Choose a paid plan whose restore window is at least 7
days. The app connects with the `postgres` driver and plain SQL migrations,
numbered and run on boot, the same pattern as the SMS drip.

**Domain.** `board.mycoverageins.com`, a CNAME to the Fly app, set wherever the
`review.mycoverageins.com` record lives. The old `cia-lead-board` Vercel address
becomes a redirect.

**Repo.** `github.com/isaimeraz27/My-COverage-TV-Dashboard`. The new app lives at
the repo root. The old board moves to `legacy/cia-lead-board/` and gets deleted
after the import is verified.

## Data model

Every table has `id` and `created_at`. Times are stored in UTC and shown in
America/New_York.

- `people`: name, email, cell phone, role (`owner`, `staff`, `admin`,
  `display`), active.
- `sessions`: person, token hash, device label, last seen, expires.
- `signin_codes`: email, code hash, expires, attempts (5 allowed).
- `leads`: name, company, phone (E.164), `phone_key` (last 10 digits), email,
  line (`personal`, `commercial`, `unknown`), product, source (`sms`, `website`,
  `intake`, `email`, `referral`, `walk_in`, `phone`, `other`), source detail
  (lane or campaign in plain words), stage, assigned person, estimated premium,
  follow-up date, no-answer count, lost reason, notes, first message,
  `stage_changed_at`, `bound_at`, bound policy (JSON), `returning_of` (an earlier
  closed lead for the same phone), and external refs: `drip_contact_id`,
  `quopilot_lead_id`, `quopilot_intake_id`, `compass_customer_ref`.
- `lead_events`: lead, time, actor (a person, or one of `drip`, `quopilot`,
  `compass`, `assistant`, `import`), kind (`created`, `stage_changed`,
  `assigned`, `note`, `no_answer`, `follow_up_set`, `field_changed`, `merged`),
  data (JSON). This table is both the card history and the source for undo.
- `inbound_events`: source, idempotency key (unique), payload, received,
  processed, error. Every webhook lands here first.
- `mail_items`: Graph message ID (unique), conversation ID, received, sender
  name and address, subject, category, urgency, summary, language, suggested
  owner, action items, lead, status (`open`, `done`, `handed`, `snoozed`),
  handled by, handled at, snooze until, model, AI error, Outlook category
  applied, Lester's thumbs up or down on the sorting.
- `mail_drafts`: mail item, Graph draft ID, body text, model, status (`ready`,
  `sent`, `edited_sent`, `skipped`), decided at, decided via (`dashboard`,
  `sms`), and how much Lester changed before sending.
- `deadlines`: mail item, kind (`cancellation`, `nonrenewal`, `underwriting`,
  `payment`, `other`), carrier, insured, policy number, due date, status, done
  by, done at.
- `graph_connection`: one row. Account, encrypted refresh token, subscription
  ID and expiry, delta link, status, last error.
- `assistant_turns`: the stored Claude messages for each day's text
  conversation. Append-only.
- `sms_messages`: direction, body, Twilio SID, status, time.
- `pending_actions`: a proposed outward action waiting for YES. Expires after
  10 minutes.
- `settings`: key and JSON value. Holds routing rules, brief time, alert types,
  quiet hours and the feature switches.
- `audit_log`: every action that leaves the app (email sent, email forwarded,
  text sent, Outlook category set), with actor and target.
- `ai_usage`: route, model, input and output tokens, cost, stop reason.

**Email bodies are never stored, with one exception.** The app keeps the summary
and metadata and fetches the body from Graph each time Lester opens an item. The
exception is drafting examples and eval pairs (`voice_examples`,
`eval_pairs`). These hold a redacted excerpt of the incoming email, capped at
1,500 characters, next to Lester's own reply. They are owner-only and kept 12
months.

## The pipeline

**Stages.** New, Contacted, Quoting, Bound, Lost. That is five columns in plain
words, and three of them can fill in by themselves.

**A card shows:**
- name and company, a PL or CL tag, and the product
- where the lead came from, in plain words: "Texted back: new restaurant
  license", "Website quote: homeowners", "Intake by Yoselin"
- the first message or request, two lines
- the owner, or a **Take it** button when nobody has it
- the follow-up date, and the no-answer count when above zero
- on New cards, a wait timer in office hours (Monday to Friday, 9 to 6 Eastern):
  amber at 1 hour, red at 4
- quick links: **Call** (a `tel:` link), **See texts** (the drip conversation),
  **Open email** (Lester only)

**Buttons on every card:**
- Called, which moves New to Contacted
- No answer, which adds one to the count and sets a follow-up for the next
  business day
- Quoting
- Bound, which asks for the line and an optional estimated premium
- Lost, which asks one tap for why: price, went elsewhere, never answered, not a
  fit, other
- Take it, Note, Follow-up date, Edit

Every change shows an **Undo** bar for 10 seconds instead of an "are you sure?"
popup. Delete is admin-only and soft.

**Matching.** Any source that brings a phone number checks `phone_key` first.
- An open lead with that phone gets updated and gains an event. No duplicate
  card appears.
- If the only match is closed (Bound or Lost), the app creates a new card marked
  "Returning" and links the old one.
- When the phone is missing, it matches on email address. When both are
  missing, it creates a new card.

**Automatic moves only go forward.** An intake moves New or Contacted to
Quoting, and never pulls a Bound card back. A policy going active moves any open
card to Bound. A person can move a card anywhere.

**The Today strip** at the top shows: waiting for a call, follow-ups due today,
in Quoting, bound this month (count and estimated premium), and lost this month
with the top reason.

**Desk view.** The board, the Today strip, and "My follow-ups today" for the
signed-in person. Staff see every card, because the office works leads
together.

**TV view** (`/tv`, display session):
- The Today strip in large type.
- The New column with first name, company and the wait timer.
- The other columns as counts with the three most recent cards.
- No phone numbers, no message text, no Inbox, no Deadlines. Walk-in clients can
  see the screen.
- A full-screen banner for 8 seconds when a card moves to Bound.
- Live updates over server-sent events. The page reloads itself when the server
  version changes, and shows a "reconnecting" ribbon when the connection drops
  for more than 30 seconds.

**Import.** The 12 cards in Redis come over with their stage, owner, notes and
original dates, using the read-only Redis token. Each gets an `imported` event.
The old stage `quoted` maps to Quoting.

## Lead sources

### SMS drip Forward

Coverage's box runs `release/stats-fix-on-0921`, not `main`. The change goes on
`main` and is cherry-picked onto the release branch, then deployed to
`lester-sms-drip` from a clean worktree.

- After `forwardLatestInbound` runs, the route also queues a board push. The
  push happens whether or not the email succeeded. The email stays exactly as it
  is today.
- New migration `018_board_pushes.sql`: contact ID, payload, attempts, next
  attempt, sent at, last error. The migration runner records applied versions as
  a set, so 018 applies on the release branch without 014 to 017, and causes no
  conflict when Coverage later moves to `main`.
- The route tries the push once right away. The existing tick retries with
  backoff (1, 5, 15, 60 minutes, then hourly for 24 hours) and logs a failure
  after that.
- The payload carries the contact name, company, phone, reply text, received
  time, campaign name, the business facts the drip holds for that phone
  (`legal_name`, `dba`, `lane`, `trade`, `city`, `county`, `product`), and the
  conversation link.
- New config `BOARD_INBOUND_URL` and `BOARD_INBOUND_TOKEN`. When they are unset
  the push is off, so the Perspicality and Superior boxes are unaffected.
- The thread header stops printing the raw ISO time. It reads "Forwarded Oct 8,
  1:13 PM · on the board".
- Lane names become plain words through one lookup table in the command center,
  for example `new_restaurant_license` becomes "New restaurant license".

### Quopilot

A per-agency outbound webhook, off unless the agency has one set, so other
Quopilot agencies are unaffected.

- New migration `0018_agency_webhooks`: `agencies.webhook_url`, an encrypted
  `webhook_secret`, and a `webhook_deliveries` outbox (event, payload, attempts,
  next attempt, delivered at, last error) with the same retry schedule as the
  drip.
- Events:
  - `lead.completed`: a website quote request reaches status `new`. It hooks
    into the notifier in `server/src/public/notify.ts` next to the email and
    Telegram channels. Payload: name, phone, email, line, product, the plain
    summary the agency email already carries, and the Quopilot lead ID.
  - `intake.started`: fires once per intake, on the first save that carries a
    client phone or email (`server/src/routes/intakes.ts`). Payload: client
    name, phone, email, line, the CSR's name, and the intake ID.
  - `compass.sent`: `sendToCompass` succeeds or partly succeeds
    (`server/src/compass/send.ts`). Payload: the intake or lead ID, the Compass
    customer reference ID and, when known, the internal ID.
  - `policy.active`: a nightly job at 02:00 Eastern. For each Compass customer
    Quopilot sent in the last 365 days and has not yet reported, it calls
    `GET /customers/{ref}/active-policies`. When a policy appears, the payload
    carries line of business, policy number, effective and expiration dates,
    and the customer reference.
- The board handles them like this:
  - `lead.completed` creates or updates a card in New with source Website.
  - `intake.started` updates the matching card and moves it to Quoting, or
    creates a Quoting card with source Intake.
  - `compass.sent` stores the Compass reference on the card.
  - `policy.active` moves the card to Bound and fills in the policy.

The policy check covers only customers that went through Quopilot's "Send to
Agency Compass". Customers typed straight into Compass stay invisible until
Compass offers a list or event API. That request goes to Manuel with the open
ACORD ask (vault `Perspicality/ACORD and Agency Compass.md`).

### Email

The inbox assistant creates a card, source Email, when it sorts a message as a
quote request. See below.

### By hand

The **+ New lead** button needs only name and phone. Source defaults to Walk-in,
and Referral, Phone call, Existing client and Other are one tap away.

## The inbox assistant

### Connecting Outlook

- The app uses Microsoft Graph with delegated permissions: `Mail.ReadWrite`,
  `Mail.Send`, `offline_access`, `User.Read`. A delegated app acts as Lester, so
  it can only reach his mailbox and needs no mailbox-scoping policy.
- Lester presses **Connect Outlook** in Settings and approves the Microsoft
  consent screen. The app encrypts the refresh token at rest with AES-256-GCM.
- The app registration lives in Perspicality's Microsoft Entra tenant as a
  multi-tenant app.
- **GoDaddy risk.** If Coverage's tenant blocks user consent, the screen asks for
  an admin.
  - Path 1: GoDaddy's Microsoft 365 admin page grants admin consent.
  - Path 2: Coverage moves the subscription from GoDaddy to Microsoft directly.
    That touches live email and gets its own runbook. It is out of scope here.
  - The first step is a 5-minute check with Lester in his GoDaddy account.
- **Receiving mail.**
  - A Graph change notification subscription on the inbox reports new mail. The
    webhook validates `clientState`, writes an inbound event and answers within
    3 seconds.
  - A delta sweep every 5 minutes catches anything a notification missed.
  - A daily job renews the subscription well before it expires.
- **When the connection breaks** (a refresh failure or a revoked consent), the
  app shows a "Reconnect Outlook" banner to Lester, texts him once, and alerts
  Perspicality on Telegram.

### Stage 1: the audit (read-only)

On first connection the app sorts the last 30 days of inbox mail and changes
nothing in Outlook. Lester gets a one-page report on the dashboard:
- total volume and volume per day
- the share in each category
- how many needed him
- carrier deadlines found, and any already past due
- emails that sat unanswered for 2 or more business days (no reply in his Sent
  items)
- the senders that make up most of the noise

The audit also builds the draft eval (see AI below).

### Stage 2: shadow sorting

New mail gets sorted live on the dashboard only. Each item has a thumbs up and a
thumbs down for Lester. Nothing touches Outlook and no alerts go out. The bar to
move on is at least 90% thumbs up on category over at least 100 rated items.

### Stage 3: live

**Categories:**
- Needs you
- Team can handle
- Carrier deadline
- Quote request
- Claim
- FYI
- Noise: newsletters, carrier marketing, and notifications that need nothing

**The app mirrors the category into Outlook** as a color category (`CC: Needs
you` and so on), so Outlook on his phone matches the dashboard. Moving noise out
of the inbox is a separate setting, off by default.

**The Inbox tab** (Lester only) has three lists: Needs you, Ready to send, and
Handed off / FYI. Each item shows the sender, subject, a two-line summary, and
buttons:
- **Open**, which fetches the body live from Graph
- **Send draft**
- **Edit**
- **Hand to**, which picks a staff member
- **Done**
- **Snooze**, which offers tomorrow, next week, or a date

**Hand to** forwards the email from Lester's mailbox to that person with a
three-line summary on top, marks the item handed, and logs it. The default
routing comes from the roles on Coverage's website, and Lester edits it in
Settings:
- personal lines go to Chantal
- commercial goes to Lausbel
- policy changes, renewals, ID cards and certificates go to Yoselin
- billing questions go to Yolanda

The app suggests an owner and Lester confirms with one tap. Nothing goes to staff
automatically until Lester turns on auto-handing for that category.

**Deadlines tab** (Lester only):
- Each carrier deadline shows carrier, insured, policy, kind and due date, with
  Done and Hand to.
- The sorting step fills these from the email. When it cannot find a due date
  with confidence, it says so, and the item stays in Needs you as well.

**Quote requests** become pipeline cards with source Email, linked to the mail
item.

**Drafts.** The app writes a draft for an item in Needs you or Team can handle
when a short written reply would close it.
- It saves the draft into Outlook as a reply draft, so it also sits in his
  Drafts folder.
- Each draft is written in the language of the email.
- Send uses the existing Graph draft, so the reply goes from his address, stays
  in the thread, and lands in Sent.
- Edit opens the draft text on the dashboard.
- Skip discards it.
- A lint blocks any draft that promises coverage, quotes a price or premium the
  thread does not contain, or uses binding language ("you're covered", "bound",
  "effective immediately"). It reuses the phrase list from the reply agent's
  Coverage voice pack. A blocked draft is shown with the reason. Lester can edit
  it on the dashboard and send it himself, but it can never be sent by text.

**The morning brief.**
- It goes out at 8:30 Eastern on weekdays, by text and at the top of the Inbox
  tab.
- It holds counts per category, the top three items that need him, deadlines
  due this week, leads waiting more than one business day, and drafts ready.
- The app builds it from a template. No AI writes it.

**Urgent alerts by text.**
- They go out right away between 7:00 and 21:00 Eastern.
- They cover a carrier deadline due within 7 days and anything sorted as a
  claim.
- They are capped at 6 a day. Anything beyond the cap rolls into the next brief.
- Lester changes the alert types in Settings.

## The text assistant

**Number.** `+18333858272`, the idle toll-free number, after toll-free
verification. That is a carrier review, done in Twilio, which takes days to a
few weeks, so it gets submitted on day one. It is not on the drip's "DetailGo"
10DLC campaign.

Before Lester depends on it, the Twilio billing that suspended the account on
10-05 and 10-06 gets fixed with auto-recharge and a low-balance alert.

**Who it answers.** Only Lester's cell, plus a test allowlist for Isai and Efrain
during build. It ignores and logs messages from any other number. Twilio
signature validation runs on every inbound request.

**What it can do.** These tools are the same actions the dashboard buttons call:
- `whats_new`
- `list_needs_me`
- `read_item(n)`
- `send_draft(n)`
- `edit_and_send(n, text)`
- `skip_draft(n)`
- `hand_to(n, person)`
- `mark_done(n)`
- `snooze(n, when)`
- `list_deadlines`
- `deadline_done(n)`
- `list_leads(stage)`
- `waiting_for_call`
- `move_lead(lead, stage)`
- `assign_lead(lead, person)`
- `set_follow_up(lead, date)`
- `add_note(lead, text)`
- `sign_in_link`

Numbers like "reply 2" refer to the most recent list the assistant sent that
day.

**Confirmation.**
- Anything that sends to someone outside Coverage (`send_draft`,
  `edit_and_send`) creates a pending action and asks: "Send this to Ana
  Rodriguez? Reply YES." It runs only on a YES within 10 minutes.
- Handing to staff runs straight away. Staff are inside Coverage, and a
  forwarded email cannot be recalled, so the reply says who got it and offers no
  UNDO.
- Moving cards, assigning, follow-ups, notes, Done and Snooze run straight away.
  The reply says what happened plus "reply UNDO", which works for 10 minutes.

**What never goes over text:** Social Security numbers, dates of birth, bank or
card numbers, driver's license numbers, or attachment contents. The assistant
sends a sign-in link to the item instead. Redaction runs on every outgoing text,
as well as on everything sent to the model.

**Language.** It answers in the language Lester writes in.

**Conversation.** One conversation per calendar day. Earlier turns are never
edited. Haiku 5.5's thinking blocks stop being valid if earlier turns change.

**Length.** Replies aim for one text (160 characters) and never exceed four.
Longer content becomes a link.

**Dashboard chat.** The same assistant runs as a chat box in the dashboard for
Lester.

**STOP.** If Lester texts STOP, the carrier unsubscribes him. The Settings page
explains that START turns texts back on.

## AI

**Model.** `claude-haiku-5-5` for every route. It costs $0.10 per million input
tokens and $0.50 per million output tokens for prompts under 100,000 tokens, with
cache reads at $0.01. Thinking is adaptive, controlled with `output_config.effort`.

Constraints the code must respect:
- no `temperature`, `top_p` or `top_k`
- no assistant prefill
- select content blocks by `type`
- conversations stay append-only

| Route | Input | Output | Effort |
|---|---|---|---|
| Sort | headers, cleaned body (quoted history and signatures stripped, capped at 6,000 tokens), attachment names | structured output: category, urgency, summary, language, action items, deadline (kind, carrier, insured, policy, due date, confidence), suggested owner, needs draft, is quote request, lead fields | `low` |
| Draft | the cleaned thread, Coverage voice rules, up to 20 of Lester's own replies picked from the audit month, the lint rules | structured output: draft body, language, confidence, reasons it might be wrong | `medium` |
| Text assistant | the day's conversation, the tool list, the current lists | tool calls and a short reply | `medium` |

The system prompts carry Coverage's context:
- staff and their roles
- lines of business
- carriers seen in the audit month
- the category definitions with examples

They stay byte-stable so prompt caching works.

**Redaction.** The app redacts before any model call and before storing any
summary:
- Social Security numbers
- card numbers that pass a Luhn check
- bank account and routing numbers near words like "account" or "routing"
- dates next to "DOB" or "date of birth"
- license numbers next to "DL" or "license"

A fixture test pins every pattern. Phone numbers stay, because matching needs
them.

**Refusals.** Haiku 5.5 runs safety classifiers and has no server-side fallback.
- A refused sort retries once on `claude-opus-5-5` with `fallbacks: "default"`.
  If that also refuses, the item goes to Needs you as "Not sorted, open it
  yourself".
- A refused draft means no draft.
- A refused text gets the reply "I can't do that one by text, it's on the
  dashboard."
- `ai_usage` records every refusal.

**Draft eval.**
- The audit month gives pairs of an email and the reply Lester actually sent.
- The app drafts each one with Haiku 5.5 and with Opus 5.5.
- An Opus 5.5 judge grades whether each draft says what his reply said and
  breaks no lint rule.
- If Haiku scores within 5 points of Opus, every route stays on Haiku.
  Otherwise drafts move to Opus 5.5, which costs about $0.04 a draft.
- Drafts go live only when the judge rates at least 80% of the chosen model's
  drafts acceptable.
- Lester's edits keep feeding the example set, the same loop the reply agent
  uses.

**Cost.**
- Sorting is about $0.001 per email and a draft is about the same. At 200 emails
  a day with a third drafted, that is under $10 a month.
- The text assistant adds about $2.
- The 30-day audit costs under $10.

## Security and privacy

- The Inbox, Deadlines, mail items and drafts are owner-only. A route test checks
  every route against every role.
- Webhook authentication is per source:
  - Graph: `clientState` and the validation handshake.
  - Twilio: the request signature.
  - Drip and Quopilot: separate bearer tokens, compared in constant time.
- Retention:
  - Email bodies are never stored.
  - Summaries, `mail_items` and `audit_log` are kept 12 months.
  - Texts are kept 90 days.
  - Sign-in codes are deleted when used or expired.
- Secrets live as Fly secrets:
  - `DATABASE_URL`, `SESSION_SECRET`, `TOKEN_ENC_KEY`
  - `MS_CLIENT_ID`, `MS_CLIENT_SECRET`
  - `ANTHROPIC_API_KEY`: its own key in its own workspace, for cost tracking
  - `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`
  - `RESEND_API_KEY`
  - `DRIP_INBOUND_TOKEN`, `QUOPILOT_INBOUND_TOKEN`
  - `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`
- Lester approves mailbox access in writing (an email is enough) before Connect
  Outlook. The approval is filed in the vault.
- Anthropic's API does not train on this data. Ask Anthropic for zero data
  retention on this key. If they don't grant it, standard retention applies and
  the spec records that.
- Nothing from Coverage's mail goes into git. Eval sets live in the database,
  not the repo.

## Reliability

- **Webhooks.** Every one writes `inbound_events` first and answers right away.
  A worker loop processes the queue every 5 seconds. The idempotency key stops a
  retried webhook from making a second card or a second sort.
- **Outbound calls.** Graph, Twilio and Resend calls retry 3 times with backoff.
  After that the dashboard shows a banner and Perspicality gets a Telegram
  alert.
- **Health page** at `/health`: database, worker lag, Graph connection and
  subscription expiry, last text sent, and today's AI refusals and errors. A
  daily 9:00 heartbeat posts to Perspicality's Telegram.
- **Feature switches** in Settings. Turning one off stops that source without a
  deploy:
  - `pipeline`
  - `source_drip`
  - `source_quopilot`
  - `outlook_audit`
  - `outlook_shadow`
  - `outlook_live`
  - `drafts`
  - `outlook_categories`
  - `sms_assistant`
  - `alerts`

## Testing

- **Unit:**
  - phone matching and the Returning rule
  - forward-only automatic moves
  - the office-hours timer, including weekends and the 6 PM edge
  - redaction fixtures
  - lane labels
  - the draft lint, reusing the reply agent's fixture cases where they apply
  - the YES and UNDO flows and their expiry
  - text length and splitting
  - role checks on every route
- **Integration:** recorded payloads for Graph notifications and delta
  responses, Twilio inbound with real signatures, the drip push and each
  Quopilot event. The Anthropic, Graph and Twilio clients each have a fake. No
  test calls a live service.
- **Both outboxes** (drip and Quopilot): tests cover retry, backoff and give-up.
- **Browser** (Playwright): sign-in with a code, every card button, undo, the TV
  view hiding phone numbers and message text, and a staff session getting 403 on
  `/inbox`.
- **Live smoke after each deploy:**
  - On Coverage's box, Forward a test contact (Isai's number) and see the card
    within 10 seconds.
  - Submit a test website quote and see its card.
  - Text the assistant from the test allowlist.
- **AI evals:** the shadow-week thumbs score for sorting, and the judge eval for
  drafts, as above.

## Rollout

One build delivers every part. Parts that wait on someone outside the team ship
switched off and turn on when their access arrives.

| Step | Turns on | Waits on |
|---|---|---|
| 1 | Pipeline, TV, sign-in, import | Fly app, Neon, DNS for `board.mycoverageins.com` |
| 2 | SMS drip Forward source | drip deploy to `lester-sms-drip` (release branch) |
| 3 | Quopilot sources and the policy check | `quopilot-api` deploy; set Coverage's webhook URL |
| 4 | Outlook audit, then shadow, then live | Lester's written OK and consent (GoDaddy check) |
| 5 | Drafts | the draft eval passing |
| 6 | Text assistant and alerts | toll-free verification; Twilio billing fixed |

**Things to start on day one, because someone else has to act:**
1. Isai fixes Twilio billing (auto-recharge, low-balance alert).
2. Isai submits toll-free verification for `+18333858272` under Coverage's
   business details.
3. Isai or Efrain does the 5-minute GoDaddy check with Lester and gets his
   written OK for mailbox access.
4. Lester confirms staff emails, his cell, and the routing defaults.
5. Whoever holds `mycoverageins.com` DNS adds the `board` record.
6. Lester's admin allowlists the sign-in sender in Proofpoint, if the first code
   gets held.
7. The office gets the 10-minute walkthrough the day the pipeline goes live.

## Monthly running cost

- **Fly:** about $5.
- **Neon:** a paid plan for the restore window.
- **Anthropic:** under $15 on Haiku 5.5. About $80 more if drafts have to move
  to Opus 5.5.
- **Twilio:** a few dollars for the toll-free number and texts.
- **Resend:** inside the current plan.

## Decisions Lester can change later (defaults in place)

- **Routing:** personal to Chantal, commercial to Lausbel, changes and renewals
  to Yoselin, billing to Yolanda.
- **Alerts:** deadlines within 7 days and claims, 7:00 to 21:00, at most 6 a day.
- **Brief:** 8:30 Eastern, weekdays.
- **Deadlines:** visible to Lester only.
- **Intakes:** an intake with no matching card creates one in Quoting.
- **Noise:** stays in the inbox with a category. Moving it out is off.
