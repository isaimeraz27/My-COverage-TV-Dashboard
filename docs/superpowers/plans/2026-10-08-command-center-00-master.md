> **Superseded 2026-10-08** by `~/Projects/Quopilot/docs/superpowers/plans/2026-10-08-front-office-00-master.md` (built inside Quopilot). Kept for history. Part 2 (`-02-drip.md`) in this folder stays live and is amended for the new URL.

# Coverage command center: master implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build Coverage Insurance Agency's command center in one push. That
means a live lead pipeline with a TV view, leads that arrive by themselves from
the SMS drip, Quopilot and Agency Compass, an AI inbox assistant over Lester's
Outlook, and a text-message assistant Lester runs from his phone.

**Architecture:** A new Node/TypeScript server on Fly (`coverage-command-center`)
with Postgres on Neon. It renders pages with Fastify, Eta and htmx, pushes live
updates over server-sent events, and runs a background worker and scheduler in
the same process. The SMS drip and Quopilot each gain a small outbound webhook
with a retry outbox. Claude Haiku 5.5 sorts mail, writes drafts and runs the
text assistant. Microsoft Graph reaches Lester's mailbox with delegated
permissions, and Twilio carries his texts.

**Tech Stack:**
- Node 20 and TypeScript 5 (strict, ESM)
- Fastify 4.29, Eta 3, htmx 2.0.x and SortableJS 1.15.x from cdnjs, Tailwind 3
- `postgres` 3.4 (porsager), `@anthropic-ai/sdk` 0.132, `twilio` 6
- vitest 1, with `@electric-sql/pglite` 0.5 and `@electric-sql/pglite-socket`
  0.2 for tests
- Playwright for browser tests

**Spec:** `docs/superpowers/specs/2026-10-08-coverage-command-center-design.md`
(this repo). Every executor reads the spec and this master before their part.

## How this plan is split

The build touches three repositories, so it is one master and six part plans.
They run in one push, in the order below.

| Part | File | Repo | Depends on |
|---|---|---|---|
| 1 Core: app, database, sign-in, pipeline, TV, inbound API, import, deploy | `2026-10-08-command-center-01-core.md` | `~/Projects/My-COverage-TV-Dashboard` | nothing |
| 2 SMS drip board push | `2026-10-08-command-center-02-drip.md` | `~/Projects/sms-drip` | the inbound contract below |
| 3 Quopilot agency webhooks and the Compass policy check | `2026-10-08-command-center-03-quopilot.md` | `~/Projects/Quopilot` | the inbound contract below |
| 4 Inbox assistant | `2026-10-08-command-center-04-inbox.md` | command center | Part 1 |
| 5 Text assistant | `2026-10-08-command-center-05-texting.md` | command center | Parts 1 and 4 |
| 6 Launch: human setup wizard, cross-system smoke, vault write-back | `2026-10-08-command-center-06-launch.md` | all three plus Vault | Parts 1 to 5 |

Parts 2 and 3 only need the inbound contract in this master, so they can run
alongside Part 1.

**Branches:**
- Command center: `command-center`, off `main`.
- SMS drip: `board-push`, off `main`. Part 2 then cherry-picks it onto
  `release/stats-fix-on-0921`, which is the branch Coverage's box runs.
- Quopilot: `agency-webhooks`, off `main`.

Nothing merges to `main` or deploys without the Part 6 checklist.

**Commits:** Conventional style (`feat(board): ...`, `test(mail): ...`). End
every commit message with:

```
Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
```

## Global constraints

These come from the spec. Every task's requirements include this section.

- Model ID `claude-haiku-5-5` for the sort, draft and assistant routes.
- A refused sort retries once on `claude-opus-5-5` with
  `betas: ["server-side-fallback-2026-07-01"]` and `fallbacks: "default"`.
  Haiku 5.5 requests never send `fallbacks`.
- Haiku 5.5 requests rules:
  - no `temperature`, `top_p` or `top_k`
  - no assistant prefill
  - `thinking: {type: "adaptive"}`, with effort set in `output_config.effort`
  - read content blocks by `type`
  - conversations stay append-only
- Efforts: sort `low`, draft `medium`, assistant `medium`.
- Prices in `ai_usage`, in dollars per million tokens:

  | Model | Input | Output | Cache read | 5-minute cache write |
  |---|---|---|---|---|
  | Haiku 5.5 | 0.10 | 0.50 | 0.01 | 0.125 |
  | Opus 5.5 | 4 | 20 | 0.20 | 5 |

  These are for prompts under 100,000 tokens. Env vars `AI_RATE_*` can override
  them.
- Store times in UTC and show them in `America/New_York`. Office hours are Monday
  to Friday, 09:00 to 18:00 ET. Timer colors: amber at 60 office minutes, red at
  240.
- Stages are `new`, `contacted`, `quoting`, `bound`, `lost`, labelled New,
  Contacted, Quoting, Bound, Lost.
- Automatic moves (from the drip, Quopilot, Compass or email) only go forward in
  that order, and never out of `bound` or `lost`. A person can move a card
  anywhere.
- Roles are `owner`, `staff`, `admin` and `display`. Inbox, Deadlines, mail
  items, drafts, audit and chat are owner-only. Admins get them only when the
  setting `owner_inbox_access.admins` is `true`.
- Sign-in codes: 6 digits, valid 15 minutes, 5 attempts. A session lasts 90
  days. Text sign-in links last 15 minutes and work once.
- Undo windows:
  - Dashboard undo bar: 10 seconds.
  - Text UNDO: 10 minutes. It covers card moves, assigning, follow-ups, notes,
    Done and Snooze. It never covers hand-to.
- A text pending action (YES) expires after 10 minutes.
- Texts aim for 1 segment and never exceed 4. Count GSM-7 at 160 per single
  segment and 153 per segment when split. Count UCS-2 at 70 and 67.
- Alerts go out 07:00 to 21:00 ET, at most 6 a day. The brief goes out 08:30 ET
  on weekdays.
- Outbox and inbound retry schedule: 1, 5, 15 and 60 minutes, then hourly until
  24 hours after the first attempt, then give up and record the error.
- Thresholds:
  - Shadow sorting passes at 90% or more thumbs up over at least 100 rated
    items.
  - The draft eval passes when the judge rates at least 80% acceptable.
  - Haiku stays on drafts when it scores within 5 points of Opus.
- The Graph webhook answers within 3 seconds and never calls Claude inline.
- Email bodies are never stored. The only exception is `voice_examples` and
  `eval_pairs`: a redacted incoming excerpt of 1,500 characters at most, plus
  Lester's reply.
- The command center never writes to Agency Compass.
- No email reaches anyone outside Coverage unless a dashboard button press or a
  YES within 10 minutes approves it.
- Redaction runs before every model call, before storing any summary, and on
  every outgoing text. It catches:
  - Social Security numbers
  - card numbers that pass a Luhn check
  - bank account and routing numbers near "account" or "routing"
  - dates near "DOB" or "date of birth"
  - license numbers near "DL" or "license"
- Copy rules for every UI string, text and email:
  - no em or en dashes
  - sentence case
  - straight quotes
  - no exclamation marks in system copy
- Brand tokens come from the legacy board:
  - colors: `#C99A12` gold, `#0B0B0C` ink, `#F7F5EF` page background
  - fonts: Cinzel for the "Coverage" mark only, Barlow Condensed for numbers and
    column heads, IBM Plex Sans for body text
- Feature switches, in the `settings.switches` key: `pipeline`, `source_drip`,
  `source_quopilot`, `outlook_audit`, `outlook_shadow`, `outlook_live`, `drafts`,
  `outlook_categories`, `sms_assistant`, `alerts`. All default to off except
  `pipeline`, `source_drip` and `source_quopilot`.
- Fly app `coverage-command-center`, region `iad`, one `shared-cpu-1x` machine
  with 512 MB. Domain `board.mycoverageins.com`.
- Fly secrets:
  - `DATABASE_URL`, `SESSION_SECRET`, `TOKEN_ENC_KEY` (base64 of 32 bytes)
  - `RESEND_API_KEY`, `RESEND_FROM`
  - `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`
  - `DRIP_INBOUND_TOKEN`, `QUOPILOT_INBOUND_TOKEN`
  - `ANTHROPIC_API_KEY`
  - `MS_CLIENT_ID`, `MS_CLIENT_SECRET`
  - `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM`
  - `OWNER_CELL`
- No Coverage client data or mail content in git. Seed files with real staff
  emails are git-ignored (`seed/*.local.json`).

## Review focus

These are the inputs the spec implies but no obvious test exercises. Each line
names the input and what a person would expect. The owning task carries a test
for it.

1. **Phone formats from different sources.** The same person arrives as
   `+1 (305) 555-0100`, `305.555.0100`, `3055550100`, and `305-555-0100 ext 2`.
   They get one card, not four. The test is in Task 1.6, `intakeLead` matching.
2. **Spanish and accented text.** Spanish email and texts with accented names
   ("José Núñez") must get the right language on drafts and the right segment
   count. One accented character turns a text into UCS-2 at 70 characters a
   segment, so a 120-character Spanish reply is 2 segments, not 1. The test is
   in Task 5.1, `segments.ts`.
3. **Duplicate mail deliveries.** One message arrives through a Graph
   notification, again in the 5-minute delta sweep, and again as a duplicate
   notification. It produces one `mail_items` row and one sort call. A
   `reauthorizationRequired` lifecycle event triggers a renewal, not an error.
   The test is in Task 4.3.
4. **A loose "yes".** Lester texts "yes" when nothing is pending, "yes" 11
   minutes after the question, "send it" with two drafts listed, or "the second
   one". None of these sends anything without a live pending action matching
   exactly one item. The assistant asks which one. The test is in Task 5.4.
5. **HTML-only mail and Spanish reply chains.** An email with only HTML,
   tracking pixels, and a quoted chain under "El jue, 8 oct 2026 a las 9:14,
   Maria escribió:" or "De: ... Enviado: ...". The cleaner strips the quoted
   chain and signature and keeps the new text. The test is in Task 4.4.

---

## Shared database (all migrations)

Postgres. Migrations are plain SQL files in `src/db/migrations/`. The runner
applies them in filename order and records each one in `schema_migrations`.
Part 1 creates `001_core.sql`, Part 4 creates `002_mail.sql`, and Part 5
creates `003_sms.sql`. Use the SQL below exactly. Later parts never edit an
earlier migration.

### 001_core.sql (Part 1)

```sql
create table people (
  id          bigserial primary key,
  name        text not null,
  email       text unique,
  cell_phone  text,
  role        text not null check (role in ('owner','staff','admin','display')),
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

create table sessions (
  id            bigserial primary key,
  person_id     bigint not null references people(id),
  token_hash    text not null unique,
  device_label  text not null default '',
  created_at    timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  expires_at    timestamptz not null
);

create table signin_codes (
  id          bigserial primary key,
  email       text not null,
  code_hash   text not null,
  attempts    int not null default 0,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  used_at     timestamptz
);
create index signin_codes_email on signin_codes (lower(email), created_at desc);

create table signin_links (
  id           bigserial primary key,
  person_id    bigint not null references people(id),
  token_hash   text not null unique,
  redirect_to  text not null default '/',
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null,
  used_at      timestamptz
);

create table tv_pairings (
  id                  bigserial primary key,
  code                text not null unique,
  waiting_token_hash  text not null unique,
  created_at          timestamptz not null default now(),
  expires_at          timestamptz not null,
  approved_by         bigint references people(id),
  approved_at         timestamptz,
  session_id          bigint references sessions(id)
);

create table settings (
  key         text primary key,
  value       jsonb not null,
  updated_at  timestamptz not null default now(),
  updated_by  bigint references people(id)
);

create table audit_log (
  id      bigserial primary key,
  at      timestamptz not null default now(),
  actor   text not null,
  action  text not null,
  target  text not null default '',
  detail  jsonb not null default '{}'
);
create index audit_log_at on audit_log (at desc);

create table leads (
  id                   bigserial primary key,
  name                 text not null,
  company              text not null default '',
  phone                text,
  phone_key            text,
  email                text,
  line                 text not null default 'unknown' check (line in ('personal','commercial','unknown')),
  product              text not null default '',
  source               text not null check (source in ('sms','website','intake','email','referral','walk_in','phone','existing_client','other')),
  source_detail        text not null default '',
  stage                text not null default 'new' check (stage in ('new','contacted','quoting','bound','lost')),
  assigned_to          bigint references people(id),
  premium_estimate     numeric(12,2),
  follow_up_on         date,
  no_answer_count      int not null default 0,
  lost_reason          text check (lost_reason in ('price','went_elsewhere','never_answered','not_a_fit','other')),
  notes                text not null default '',
  first_message        text not null default '',
  links                jsonb not null default '{}',
  stage_changed_at     timestamptz not null default now(),
  bound_at             timestamptz,
  bound_policy         jsonb,
  returning_of         bigint references leads(id),
  drip_contact_id      bigint,
  quopilot_lead_id     text,
  quopilot_intake_id   text,
  compass_customer_ref text,
  deleted_at           timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create index leads_phone_key   on leads (phone_key) where deleted_at is null;
create index leads_email       on leads (lower(email)) where deleted_at is null;
create index leads_stage       on leads (stage) where deleted_at is null;
create index leads_compass_ref on leads (compass_customer_ref) where compass_customer_ref is not null;

create table lead_events (
  id          bigserial primary key,
  lead_id     bigint not null references leads(id),
  at          timestamptz not null default now(),
  actor       text not null,
  kind        text not null check (kind in ('created','stage_changed','assigned','note','no_answer','follow_up_set','field_changed','merged','imported','source_update','undone')),
  data        jsonb not null default '{}',
  undone_at   timestamptz
);
create index lead_events_lead on lead_events (lead_id, at desc);

create table inbound_events (
  id               bigserial primary key,
  source           text not null check (source in ('drip','quopilot','graph','twilio')),
  idempotency_key  text not null,
  payload          jsonb not null,
  received_at      timestamptz not null default now(),
  attempts         int not null default 0,
  next_attempt_at  timestamptz not null default now(),
  processed_at     timestamptz,
  failed_at        timestamptz,
  error            text,
  unique (source, idempotency_key)
);
create index inbound_events_due on inbound_events (next_attempt_at) where processed_at is null and failed_at is null;

create table ai_usage (
  id                  bigserial primary key,
  at                  timestamptz not null default now(),
  route               text not null,
  model               text not null,
  input_tokens        int not null default 0,
  output_tokens       int not null default 0,
  cache_read_tokens   int not null default 0,
  cache_write_tokens  int not null default 0,
  cost_usd            numeric(10,6) not null default 0,
  stop_reason         text,
  ok                  boolean not null,
  error               text
);
create index ai_usage_at on ai_usage (at desc);

create table scheduler_runs (
  job      text not null,
  run_key  text not null,
  ran_at   timestamptz not null default now(),
  primary key (job, run_key)
);
```

### 002_mail.sql (Part 4)

```sql
create table oauth_states (
  state          text primary key,
  code_verifier  text not null,
  person_id      bigint not null references people(id),
  created_at     timestamptz not null default now()
);

create table graph_connection (
  id                       int primary key default 1 check (id = 1),
  account                  text not null,
  refresh_token_enc        text not null,
  access_token_enc         text,
  access_expires_at        timestamptz,
  client_state_enc         text not null,
  subscription_id          text,
  subscription_expires_at  timestamptz,
  delta_link               text,
  status                   text not null default 'connected' check (status in ('connected','needs_reconnect','disconnected')),
  last_error               text,
  reconnect_texted_at      timestamptz,
  connected_at             timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);

create table mail_items (
  id                       bigserial primary key,
  graph_message_id         text not null unique,
  internet_message_id      text,
  conversation_id          text,
  received_at              timestamptz not null,
  sender_name              text not null default '',
  sender_address           text not null default '',
  subject                  text not null default '',
  phase                    text not null check (phase in ('audit','shadow','live')),
  category                 text check (category in ('needs_you','team','carrier_deadline','quote_request','claim','fyi','noise','unsorted')),
  urgency                  text check (urgency in ('high','normal','low')),
  summary                  text not null default '',
  language                 text not null default 'en',
  suggested_owner          bigint references people(id),
  action_items             jsonb not null default '[]',
  lead_id                  bigint references leads(id),
  status                   text not null default 'open' check (status in ('open','done','handed','snoozed')),
  handled_by               text,
  handed_to                bigint references people(id),
  handled_at               timestamptz,
  snooze_until             timestamptz,
  model                    text,
  ai_error                 text,
  outlook_category_applied boolean not null default false,
  rating                   smallint check (rating in (-1, 1)),
  rated_at                 timestamptz,
  replied_at               timestamptz,
  created_at               timestamptz not null default now()
);
create index mail_items_list     on mail_items (phase, category, status, received_at desc);
create index mail_items_received on mail_items (received_at desc);
create index mail_items_conv     on mail_items (conversation_id);

create table mail_drafts (
  id             bigserial primary key,
  mail_item_id   bigint not null references mail_items(id),
  graph_draft_id text,
  body_text      text not null,
  language       text not null default 'en',
  model          text not null,
  lint_blocked   boolean not null default false,
  lint_reasons   jsonb not null default '[]',
  status         text not null default 'ready' check (status in ('ready','sent','edited_sent','skipped','blocked','failed')),
  sent_text      text,
  edit_ratio     real,
  decided_at     timestamptz,
  decided_via    text check (decided_via in ('dashboard','sms')),
  error          text,
  created_at     timestamptz not null default now()
);
create index mail_drafts_item on mail_drafts (mail_item_id);

create table deadlines (
  id              bigserial primary key,
  mail_item_id    bigint not null references mail_items(id),
  kind            text not null check (kind in ('cancellation','nonrenewal','underwriting','payment','other')),
  carrier         text not null default '',
  insured         text not null default '',
  policy_number   text not null default '',
  due_on          date,
  confidence      text not null check (confidence in ('high','low')),
  status          text not null default 'open' check (status in ('open','done')),
  done_by         text,
  done_at         timestamptz,
  alerted_at      timestamptz,
  created_at      timestamptz not null default now()
);
create index deadlines_open on deadlines (due_on) where status = 'open';

create table voice_examples (
  id                bigserial primary key,
  incoming_excerpt  text not null,
  reply_text        text not null,
  language          text not null default 'en',
  source            text not null check (source in ('audit','edit')),
  created_at        timestamptz not null default now()
);

create table eval_runs (
  id            bigserial primary key,
  started_at    timestamptz not null default now(),
  finished_at   timestamptz,
  model_a       text not null,
  model_b       text not null,
  n             int not null default 0,
  score_a       real,
  score_b       real,
  chosen_model  text,
  passed        boolean
);

create table eval_pairs (
  id                bigserial primary key,
  run_id            bigint not null references eval_runs(id),
  mail_item_id      bigint references mail_items(id),
  incoming_excerpt  text not null,
  lester_reply      text not null,
  draft_a           text,
  draft_b           text,
  verdict_a         text check (verdict_a in ('acceptable','unacceptable')),
  verdict_b         text check (verdict_b in ('acceptable','unacceptable')),
  judge_notes       text
);
```

### 003_sms.sql (Part 5)

```sql
create table sms_messages (
  id          bigserial primary key,
  direction   text not null check (direction in ('in','out')),
  phone       text not null,
  body        text not null,
  kind        text not null default 'reply' check (kind in ('reply','brief','alert','link','system','command')),
  segments    int not null default 1,
  twilio_sid  text unique,
  status      text not null default 'received',
  error       text,
  created_at  timestamptz not null default now()
);
create index sms_messages_created on sms_messages (created_at desc);

create table assistant_turns (
  id          bigserial primary key,
  channel     text not null check (channel in ('sms','dashboard')),
  conv_date   date not null,
  seq         int not null,
  role        text not null check (role in ('user','assistant')),
  content     jsonb not null,
  created_at  timestamptz not null default now(),
  unique (channel, conv_date, seq)
);

create table assistant_refs (
  channel    text not null,
  conv_date  date not null,
  n          int not null,
  kind       text not null check (kind in ('mail','draft','deadline','lead')),
  target_id  bigint not null,
  primary key (channel, conv_date, n)
);

create table pending_actions (
  id            bigserial primary key,
  channel       text not null check (channel in ('sms','dashboard')),
  action        jsonb not null,
  summary       text not null,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null,
  confirmed_at  timestamptz,
  cancelled_at  timestamptz
);

create table undo_tokens (
  id          bigserial primary key,
  channel     text not null,
  kind        text not null check (kind in ('lead_event','mail_status')),
  target_id   bigint not null,
  before      jsonb not null default '{}',
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  used_at     timestamptz
);
```

---

## Cross-part contracts

These are the names and types later parts consume. A part that produces one of
these must export exactly this signature. A part may add internal helpers
freely.

### Part 1 exports

```ts
// src/config.ts
export interface Config {
  env: "development" | "test" | "production";
  port: number;
  baseUrl: string;               // "https://board.mycoverageins.com"
  databaseUrl: string;
  sessionSecret: string;
  tokenEncKey: Buffer;           // 32 bytes
  version: string;               // FLY_IMAGE_REF, else GIT_SHA, else "dev"
  resend: { apiKey: string; from: string } | null;
  telegram: { botToken: string; chatId: string } | null;
  dripInboundToken: string;
  quopilotInboundToken: string;
  anthropic: { apiKey: string; sortModel: string; draftModel: string; assistantModel: string; fallbackModel: string } | null;
  microsoft: { clientId: string; clientSecret: string; redirectUri: string; notificationUrl: string; lifecycleUrl: string } | null;
  twilio: { accountSid: string; authToken: string; from: string; smsWebhookUrl: string } | null;
  ownerCell: string | null;     // E.164
}
export function loadConfig(env?: NodeJS.ProcessEnv): Config;

// src/db/sql.ts
import type postgres from "postgres";
export type Sql = postgres.Sql<Record<string, never>>;
export function createSql(url: string, opts?: { max?: number }): Sql;

// src/db/migrate.ts
export async function runMigrations(sql: Sql): Promise<string[]>;

// tests/helpers/db.ts  (PGlite + pglite-socket, max: 1 connection, migrations applied)
export async function freshTestDb(): Promise<{ sql: Sql; cleanup: () => Promise<void> }>;

// src/lib/time.ts
export const TZ = "America/New_York";
export function etDate(d: Date): string;                       // "2026-10-08"
export function etLabel(d: Date): string;                      // "Oct 8, 1:13 PM"
export function etWallToUtc(ymd: string, hhmm: string): Date;   // DST-correct
export function officeMinutesBetween(from: Date, to: Date): number;
export function nextBusinessDay(d: Date): string;               // "YYYY-MM-DD", ET
export function businessDaysBetween(from: Date, to: Date): number;
export function isWithinEtHours(d: Date, start: string, end: string): boolean; // "07:00","21:00"
export function isEtWeekday(d: Date): boolean;

// src/lib/phone.ts
export function toE164(raw: string | null | undefined): string | null;   // US numbers, strips extensions
export function phoneKey(raw: string | null | undefined): string | null; // last 10 digits of toE164, else null

// src/lib/crypto.ts
export function encrypt(plain: string, key: Buffer): string;   // "v1:<iv>:<tag>:<ciphertext>" base64url parts, AES-256-GCM
export function decrypt(blob: string, key: Buffer): string;
export function randomToken(bytes?: number): string;          // base64url, default 32 bytes
export function sha256(s: string): string;                     // hex
export function randomDigits(n: number): string;
export function safeEqual(a: string, b: string): boolean;

// src/lib/redact.ts
export type RedactKind = "ssn" | "card" | "bank" | "dob" | "license";
export function redact(text: string): { text: string; hits: RedactKind[] };  // replaces with "[SSN removed]" etc.

// src/lib/lanes.ts
export function laneLabel(lane: string | null | undefined, campaignName?: string | null): string;

// src/lib/sse.ts
export type BoardEvent =
  | { type: "lead.changed"; leadId: number; stage: Stage; boundName?: string }
  | { type: "inbox.changed" }
  | { type: "version"; version: string };
export function publish(e: BoardEvent): void;

// src/domain/settings.ts
export type FeatureSwitch = "pipeline" | "source_drip" | "source_quopilot" | "outlook_audit" | "outlook_shadow"
  | "outlook_live" | "drafts" | "outlook_categories" | "sms_assistant" | "alerts";
export const DEFAULT_SWITCHES: Record<FeatureSwitch, boolean>;
export interface RoutingRules { personal: number | null; commercial: number | null; service: number | null; billing: number | null }
export interface AlertSettings { types: Array<"deadline_7d" | "claim">; start: string; end: string; maxPerDay: number }
export interface BriefSettings { time: string; weekdaysOnly: boolean }
export type SettingKey = "switches" | "routing" | "alerts" | "brief" | "owner_inbox_access" | "sms_allowlist" | "chosen_draft_model";
export async function getSetting<T>(sql: Sql, key: SettingKey, fallback: T): Promise<T>;
export async function setSetting(sql: Sql, key: SettingKey, value: unknown, by: number | null): Promise<void>;
export async function isOn(sql: Sql, s: FeatureSwitch): Promise<boolean>;
export async function setSwitch(sql: Sql, s: FeatureSwitch, on: boolean, by: number | null): Promise<void>;

// src/domain/audit.ts
export type Actor = `person:${number}` | "assistant" | "system" | "drip" | "quopilot" | "compass" | "email" | "import";
export async function audit(sql: Sql, e: { actor: Actor; action: string; target?: string; detail?: Record<string, unknown> }): Promise<void>;

// src/domain/people.ts
export type Role = "owner" | "staff" | "admin" | "display";
export interface Person { id: number; name: string; email: string | null; cellPhone: string | null; role: Role; active: boolean }
export async function getPerson(sql: Sql, id: number): Promise<Person | null>;
export async function findPersonByEmail(sql: Sql, email: string): Promise<Person | null>;
export async function findPersonByName(sql: Sql, name: string): Promise<Person | null>; // case-insensitive, first name or full name
export async function listTeam(sql: Sql): Promise<Person[]>;    // active owner + staff, by name
export async function getOwner(sql: Sql): Promise<Person | null>;

// src/auth/guard.ts
declare module "fastify" { interface FastifyRequest { person: Person | null; sessionId: number | null } }
export function requireRole(...roles: Role[]): import("fastify").preHandlerHookHandler;
export async function canSeeOwnerData(sql: Sql, p: Person | null): Promise<boolean>;

// src/auth/links.ts
export async function createSigninLink(sql: Sql, personId: number, redirectTo: string): Promise<string>; // absolute URL

// src/domain/leads.ts
export type Stage = "new" | "contacted" | "quoting" | "bound" | "lost";
export const STAGES: Stage[];
export type LeadSource = "sms" | "website" | "intake" | "email" | "referral" | "walk_in" | "phone" | "existing_client" | "other";
export type Line = "personal" | "commercial" | "unknown";
export type LostReason = "price" | "went_elsewhere" | "never_answered" | "not_a_fit" | "other";
export interface BoundPolicy { policyNumber?: string; lineOfBusiness?: string; effectiveDate?: string; expirationDate?: string; source: "compass" | "manual" }
export interface Lead {
  id: number; name: string; company: string; phone: string | null; phoneKey: string | null; email: string | null;
  line: Line; product: string; source: LeadSource; sourceDetail: string; stage: Stage; assignedTo: number | null;
  premiumEstimate: number | null; followUpOn: string | null; noAnswerCount: number; lostReason: LostReason | null;
  notes: string; firstMessage: string; links: { conversationUrl?: string; mailItemId?: number };
  stageChangedAt: Date; boundAt: Date | null; boundPolicy: BoundPolicy | null; returningOf: number | null;
  dripContactId: number | null; quopilotLeadId: string | null; quopilotIntakeId: string | null;
  compassCustomerRef: string | null; createdAt: Date; updatedAt: Date;
}
export async function getLead(sql: Sql, id: number): Promise<Lead | null>;
export async function listBoardLeads(sql: Sql, now: Date): Promise<Lead[]>; // open, plus bound/lost changed in the last 30 days
export async function findLeadsByText(sql: Sql, q: string, limit?: number): Promise<Lead[]>; // name/company ilike, for the assistant

// src/domain/lead-intake.ts
export interface LeadIntake {
  source: LeadSource; actor: Actor; sourceDetail?: string;
  name: string; company?: string; phone?: string | null; email?: string | null; line?: Line; product?: string;
  firstMessage?: string; links?: Lead["links"];
  refs?: { dripContactId?: number; quopilotLeadId?: string; quopilotIntakeId?: string; compassCustomerRef?: string };
  stageAtLeast?: Stage;
  boundPolicy?: BoundPolicy;
}
export interface IntakeResult { lead: Lead; created: boolean; returning: boolean; moved: boolean }
export async function intakeLead(sql: Sql, input: LeadIntake): Promise<IntakeResult>;

// src/domain/lead-actions.ts
export type LeadAction =
  | { kind: "move"; stage: Stage }
  | { kind: "called" }
  | { kind: "no_answer" }
  | { kind: "bound"; line?: Line; premium?: number | null }
  | { kind: "lost"; reason: LostReason }
  | { kind: "take" }
  | { kind: "assign"; personId: number | null }
  | { kind: "note"; text: string }
  | { kind: "follow_up"; date: string | null }
  | { kind: "edit"; fields: Partial<Pick<Lead, "name" | "company" | "phone" | "email" | "line" | "product" | "premiumEstimate">> };
export async function applyLeadAction(sql: Sql, leadId: number, action: LeadAction, actor: Actor, now?: Date): Promise<{ lead: Lead; eventId: number }>;
export async function undoLeadEvent(sql: Sql, eventId: number, actor: Actor, windowMs: number, now?: Date): Promise<Lead>;
export async function createManualLead(sql: Sql, input: { name: string; phone?: string; company?: string; source?: LeadSource; line?: Line; product?: string; notes?: string; assignedTo?: number | null }, actor: Actor): Promise<Lead>;

// src/domain/today.ts
export interface TodayStrip { waiting: number; followUpsToday: number; quoting: number; boundThisMonth: { count: number; premium: number }; lostThisMonth: { count: number; topReason: LostReason | null } }
export async function todayStrip(sql: Sql, now: Date): Promise<TodayStrip>;
export async function myFollowUps(sql: Sql, personId: number, now: Date): Promise<Lead[]>;
export async function waitingForCall(sql: Sql, now: Date): Promise<Array<{ lead: Lead; waitMinutes: number }>>;

// src/domain/inbound.ts
export type InboundSource = "drip" | "quopilot" | "graph" | "twilio";
export async function recordInbound(sql: Sql, source: InboundSource, key: string, payload: unknown): Promise<{ inserted: boolean }>;
export type InboundHandler = (sql: Sql, payload: any, ctx: { now: Date }) => Promise<void>;
export function registerInboundHandler(source: InboundSource, h: InboundHandler): void;
export async function processDueInbound(sql: Sql, now: Date, limit?: number): Promise<number>;
export function nextAttemptAt(firstAt: Date, attempts: number): Date | null;  // the shared retry schedule; null = give up

// src/worker/scheduler.ts
export interface Job {
  name: string;
  everyMinutes?: number;
  dailyAt?: { hhmm: string; weekdaysOnly?: boolean };   // ET wall clock, DST-safe, once per ET date via scheduler_runs
  run(now: Date): Promise<void>;
}
export function startScheduler(sql: Sql, jobs: Job[], opts?: { clock?: () => Date; tickMs?: number }): { stop: () => void; tick: () => Promise<void> };

// src/services/telegram.ts
export interface OpsAlert { send(text: string): Promise<void> }   // never throws
export function createOpsAlert(cfg: Config): OpsAlert;            // no-op when cfg.telegram is null

// src/services/resend.ts
export interface Mailer { send(m: { to: string; subject: string; html: string; text: string }): Promise<{ ok: boolean; error?: string }> }
export function createMailer(cfg: Config): Mailer;

// src/app.ts
export interface AppDeps { cfg: Config; sql: Sql; mailer: Mailer; ops: OpsAlert; clock: () => Date }
export async function buildApp(deps: AppDeps): Promise<import("fastify").FastifyInstance>;
// Parts 4 and 5 register their routes and jobs through these two hooks, so
// they never edit Part 1's route list:
export type RouteModule = (app: import("fastify").FastifyInstance, deps: AppDeps & Record<string, unknown>) => Promise<void> | void;
export function addRouteModule(m: RouteModule): void;
export function addJobs(make: (deps: AppDeps & Record<string, unknown>) => Job[]): void;
```

### Part 4 exports (consumed by Part 5)

```ts
// src/ai/claude.ts
export type Effort = "low" | "medium" | "high";
export type AiRoute = "sort" | "sort_fallback" | "draft" | "assistant" | "eval_draft" | "eval_judge";
export interface StructuredRequest { route: AiRoute; system: string; user: string; schema: Record<string, unknown>; effort: Effort; maxTokens?: number }
export type StructuredResult =
  | { ok: true; json: unknown; model: string }
  | { ok: false; error: string; refusal: boolean; retryable: boolean };
export interface ToolTurnRequest {
  route: "assistant"; system: string; messages: import("@anthropic-ai/sdk").MessageParam[];
  tools: import("@anthropic-ai/sdk").Tool[]; effort: Effort; maxTokens?: number;
}
export type ToolTurnResult =
  | { ok: true; content: import("@anthropic-ai/sdk").ContentBlock[]; stopReason: string; model: string }
  | { ok: false; error: string; refusal: boolean };
export interface AiClient {
  structured(model: string, req: StructuredRequest): Promise<StructuredResult>;
  toolTurn(model: string, req: ToolTurnRequest): Promise<ToolTurnResult>;
}
export function createAiClient(deps: { sql: Sql; apiKey: string; messages?: unknown /* fake for tests */ }): AiClient; // logs every call to ai_usage

// src/mail/graph-client.ts
export interface GraphClient { /* defined in Part 4; Part 5 only calls the mail/* functions below */ }

// src/mail/inbox.ts
export interface MailSummary { id: number; receivedAt: Date; senderName: string; subject: string; summary: string; category: string; urgency: string | null; draftId: number | null; draftBlocked: boolean; language: string }
export async function listNeedsMe(sql: Sql, limit: number): Promise<MailSummary[]>;     // live phase, needs_you + carrier_deadline + claim, open, not snoozed
export async function listReadyDrafts(sql: Sql, limit: number): Promise<MailSummary[]>;
export async function getMailSummary(sql: Sql, id: number): Promise<MailSummary | null>;
export async function setMailStatus(sql: Sql, id: number, status: "open" | "done" | "snoozed", actor: Actor, snoozeUntil?: Date): Promise<{ before: { status: string; snoozeUntil: Date | null } }>;
export async function handTo(deps: { sql: Sql; graph: GraphClient }, id: number, personId: number, actor: Actor): Promise<{ ok: boolean; error?: string; personName: string }>;

// src/mail/drafts.ts
export async function sendDraft(deps: { sql: Sql; graph: GraphClient }, draftId: number, opts: { editedText?: string; via: "dashboard" | "sms"; actor: Actor }): Promise<{ ok: boolean; error?: string; to: string }>;
export async function skipDraft(sql: Sql, draftId: number, actor: Actor): Promise<void>;
export async function getDraft(sql: Sql, draftId: number): Promise<{ id: number; mailItemId: number; bodyText: string; lintBlocked: boolean; lintReasons: string[]; status: string; toName: string; toAddress: string } | null>;

// src/mail/deadlines.ts
export interface Deadline { id: number; mailItemId: number; kind: string; carrier: string; insured: string; policyNumber: string; dueOn: string | null; confidence: "high" | "low"; status: "open" | "done" }
export async function listOpenDeadlines(sql: Sql): Promise<Deadline[]>;
export async function markDeadlineDone(sql: Sql, id: number, actor: Actor): Promise<void>;

// src/mail/brief.ts
export async function composeBrief(sql: Sql, now: Date): Promise<{ sms: string; html: string }>;

// src/mail/alerts.ts
export interface AlertCandidate { kind: "deadline_7d" | "claim"; targetId: number; text: string }
export async function pendingAlerts(sql: Sql, now: Date): Promise<AlertCandidate[]>;
export async function markAlerted(sql: Sql, c: AlertCandidate, now: Date): Promise<void>;

// src/sms/sender.ts  (interface lives in Part 4 so mail code can call it; Part 5 implements it)
export type SmsKind = "reply" | "brief" | "alert" | "link" | "system";
export interface SmsSender { sendToOwner(body: string, kind: SmsKind): Promise<{ ok: boolean; error?: string }> }
export const nullSmsSender: SmsSender;   // returns { ok: false, error: "texting is not set up" }
```

### Inbound webhook contract (Parts 2 and 3 produce, Part 1 consumes)

Both endpoints:
- Answer `202 {"ok":true}` once the event is stored, including a duplicate
  `id`.
- Answer `401` for a wrong token and `400` for a body that fails validation.
- Record the event in `inbound_events` with `idempotency_key` = the body's `id`.

**`POST /api/inbound/drip`.** Header `Authorization: Bearer <DRIP_INBOUND_TOKEN>`.

```json
{
  "event": "forward",
  "id": "drip-forward-<contactId>-<inboundMessageId>",
  "forwarded_at": "2026-10-08T17:13:13.102Z",
  "contact": { "drip_contact_id": 123, "name": "Maria Lopez", "company": "Lopez Bakery LLC", "phone": "+13055550100" },
  "reply": { "text": "Yes please call me after 3", "received_at": "2026-10-08T17:01:02Z" },
  "campaign": "New restaurant licenses - Oct",
  "facts": { "legal_name": "LOPEZ BAKERY LLC", "dba": null, "lane": "new_restaurant_license", "trade": "bakery", "city": "Hialeah", "county": "Miami-Dade", "product": "GL" },
  "conversation_url": "https://review.mycoverageins.com/contacts/123"
}
```

`facts` may be `null`. Part 1 maps the event to
`intakeLead({ source: "sms", actor: "drip", ... })` like this:

| Field | Value |
|---|---|
| `name` | `contact.name`, else `facts.legal_name`, else the phone |
| `company` | `contact.company`, else `facts.dba`, else `facts.legal_name`, else `""` |
| `sourceDetail` | `laneLabel(facts.lane, campaign)` |
| `firstMessage` | `reply.text` |
| `line` | `"commercial"` when `facts` is present, else `"unknown"` |
| `product` | `facts.product`, else `""` |
| `links` | `{ conversationUrl }` |
| `refs` | `{ dripContactId }` |

**`POST /api/inbound/quopilot`.** Header
`Authorization: Bearer <QUOPILOT_INBOUND_TOKEN>`.

```json
{ "id": "<delivery uuid>", "event": "lead.completed", "occurred_at": "2026-10-08T17:00:00Z", "agency_id": "<uuid>", "data": { } }
```

`data` by event:

| Event | `data` | Part 1 maps to |
|---|---|---|
| `lead.completed` | `{ lead_id, name, phone, email, line, product, summary }` | `intakeLead({ source: "website", actor: "quopilot", sourceDetail: "Website quote: " + product, firstMessage: summary, refs: { quopilotLeadId: lead_id } })` |
| `intake.started` | `{ intake_id, client_name, phone, email, line, csr_name }` | `intakeLead({ source: "intake", actor: "quopilot", sourceDetail: "Intake by " + csr_name, stageAtLeast: "quoting", refs: { quopilotIntakeId: intake_id } })` |
| `compass.sent` | `{ intake_id, lead_id, phone, email, name, compass_customer_ref, compass_customer_uuid }` | finds the card by intake or lead ref, then phone or email, and sets `compass_customer_ref`. Creates nothing when no card matches. |
| `policy.active` | `{ compass_customer_ref, policy_number, line_business_id, effective_date, expiration_date, phone, email, name }` | `intakeLead({ source: "intake", actor: "compass", stageAtLeast: "bound", boundPolicy: { ..., source: "compass" }, refs: { compassCustomerRef } })`. Matches by `compass_customer_ref` first. |

`line` values everywhere are `"personal"`, `"commercial"` or `"unknown"`.
Phones are E.164 or `null`.

**Empty values and time formats.**
- Senders use `""` for an empty string field, such as `contact.name`,
  `contact.company` or `campaign`, and `null` for an absent object or optional
  field, such as `facts` or `facts.dba`.
- Part 1 treats `""` and `null` the same. Every fallback in the mapping tables
  uses `||`, not `??`, so an empty `contact.name` falls through to
  `facts.legal_name`.
- Times are `Date.prototype.toISOString()` strings, with milliseconds. Part 1
  parses them with `new Date(...)` and never matches the example's shape.

**Retry schedule arithmetic.** Count every delay from the first attempt, not
from the previous one. Attempts fall at +1, +5, +15 and +60 minutes, then every
60 minutes up to +1,440 minutes, which makes 28 attempts. After that,
`nextAttemptAt` returns `null`. The SMS drip, Quopilot and Part 1's inbound
worker all use this arithmetic.

### Matching rules (Part 1 implements in `intakeLead`)

1. Look for a lead by `compass_customer_ref` (when given), then by `phone_key`,
   then by lower-cased email. Deleted leads are ignored.
2. When an open lead (any stage except `bound` or `lost`) matches, update it:
   - Fill empty fields only.
   - Merge `links` and `refs`.
   - Apply `stageAtLeast` forward-only.
   - Append a `source_update` event.
   - Return `created: false`.
3. When only closed leads match:
   - With `stageAtLeast` = `bound` and a matching `compass_customer_ref`, update
     that closed lead's `bound_policy`. Do not create a card.
   - Otherwise create a new lead with `returning_of` = the most recent closed
     match, and return `returning: true`.
4. When nothing matches, create a lead in `new`, or in `stageAtLeast` when that
   is given, and append a `created` event.
5. Every create or update calls `publish({ type: "lead.changed", ... })`.

---

## Task index

The part plans hold the steps. Each task here names its deliverable, so a
reviewer can check that the part plan covers it.

### Part 1: core (`-01-core.md`)

- **1.1 Scaffold.**
  - Move `cia-lead-board/` to `legacy/cia-lead-board/`, and git-ignore its
    `.env.local` and `.vercel`.
  - Add `package.json`, `tsconfig.json`, `vitest.config.ts`,
    `tailwind.config.js`, `.env.example`, and repo `AGENTS.md` and `CLAUDE.md`.
  - Add `src/config.ts` with tests.
  - `src/server.ts` boots and `GET /health/live` answers 200.
- **1.2 Database.**
  - `src/db/sql.ts`, `src/db/migrate.ts`, and `001_core.sql`, exactly as above.
  - `tests/helpers/db.ts` on PGlite with a socket server.
  - The migration test applies twice with no error.
- **1.3 Shared libraries.** `time.ts` (DST tests on 2026-11-01 and 2027-03-14),
  `phone.ts` (Review focus 1 formats), `crypto.ts`, `redact.ts` (fixtures for
  every pattern, Spanish words included), and `lanes.ts`.
- **1.4 Settings, audit and people.**
  - `settings.ts`, `audit.ts` and `people.ts`.
  - `scripts/seed-people.ts` reads `seed/people.local.json` (git-ignored), with
    `seed/people.example.json` committed using fake people.
- **1.5 Sign-in.**
  - Email codes through Resend.
  - Sessions with a signed `cc_session` cookie (httpOnly, Secure in
    production, SameSite Lax, 90 days).
  - `requireRole`, sign-out, `createSigninLink`, `GET /l/:token`.
  - TV pairing: `/tv` shows a code, an admin approves it in Settings, and the TV
    gets a display session.
  - A route-role matrix test that later parts extend.
- **1.6 Leads.**
  - `leads.ts`, `lead-intake.ts` (matching rules above, Review focus 1 test),
    `lead-actions.ts` (every action, forward-only for systems, undo inside the
    window) and `today.ts`.
- **1.7 Live updates.** `sse.ts`, the bus and `GET /events`. Display sessions
  get no phone numbers or message text in any payload.
- **1.8 Desk board.**
  - The layout, the Today strip, five columns and cards.
  - Every card button over htmx, the modals (New lead, Bound, Lost, Note,
    Follow-up, Edit) and the 10-second undo bar.
  - SortableJS drag calls the same move endpoint.
  - "My follow-ups today".
  - Works at 375 px wide.
- **1.9 TV view.**
  - `/tv` is display-only and sanitized.
  - A bound banner for 8 seconds.
  - The page reloads itself when the version changes, and shows a reconnect
    ribbon after 30 seconds without a connection.
- **1.10 Inbound API and worker.**
  - Both endpoints and their token checks.
  - `inbound.ts` with the retry schedule.
  - Drip and Quopilot handlers built from the contract above.
  - `compass.sent` matching.
  - The worker loop runs every 5 seconds through the scheduler.
- **1.11 Settings and health.**
  - The settings page: people (owner and admin), switches, routing defaults,
    TV approval, and the SMS allowlist field.
  - `GET /health`: database, worker lag, last inbound, AI and Graph and SMS
    status placeholders that Parts 4 and 5 fill in.
  - A daily 09:00 ET heartbeat to Telegram.
- **1.12 Redis import.**
  - `scripts/import-redis.ts` uses `KV_REST_API_URL` and
    `KV_REST_API_READ_ONLY_TOKEN`.
  - It maps the old stages (`quoted` becomes `quoting`), keeps the original
    dates, writes `imported` events, and running it twice is safe.
- **1.13 Deploy files and the first deploy.**
  - `Dockerfile`, `fly.toml` and `scripts/deploy.sh`.
  - The legacy Vercel page becomes a redirect page.
  - A Playwright smoke suite: sign in, add a lead, move it, undo, and the TV
    shows no phone number.
  - Deploy steps run only after the Part 6 wizard has created Neon and the
    secrets. Until then the task stops at a green local build.

### Part 2: SMS drip (`-02-drip.md`)

- **2.1 Board push on `main`.**
  - `src/db/migrations/018_board_pushes.sql`, `src/domain/board-push.ts`, and
    config `BOARD_INBOUND_URL` and `BOARD_INBOUND_TOKEN` (off when unset).
  - The forward route queues a push and tries it once, whatever the email
    result was. The tick retries on the shared schedule.
  - The thread header reads "Forwarded Oct 8, 1:13 PM · on the board".
  - Tests.
- **2.2 Release branch.**
  - Cherry-pick onto `release/stats-fix-on-0921` in a worktree, and run the
    tests there.
  - Check migration 018 against a snapshot copy of Coverage's database, read
    only.
  - Deploy `lester-sms-drip` from the worktree with the two secrets set, and run
    a smoke test with Isai's test contact.
  - The deploy step waits for Part 6 to supply the token and URL.

### Part 3: Quopilot (`-03-quopilot.md`)

- **3.1 Migration and storage.** `supabase/migrations/0018_agency_webhooks.sql`
  (`agencies.webhook_url`, `agencies.webhook_secret_enc`, the
  `webhook_deliveries` outbox, and `compass_sends.policy_reported_at`), plus the
  data-access helpers.
- **3.2 Delivery worker.** It sends with the bearer secret, retries on the shared
  schedule, and is off when the agency has no URL.
- **3.3 Events.** `lead.completed` from the notifier, `intake.started` on the
  first save with a phone or email, and `compass.sent` from `sendToCompass` on a
  full or partial success.
- **3.4 Policy check.** The Compass client gains
  `activePolicies(customerRef)`. A nightly job at 02:00 ET emits
  `policy.active` once per customer.
- **3.5 Setup and deploy.**
  - A CLI to set Coverage's webhook URL and secret.
  - The `quopilot-api` deploy follows the repo runbook.
  - The deploy waits for Part 6.

### Part 4: inbox assistant (`-04-inbox.md`)

- **4.1 AI client.**
  - `002_mail.sql`.
  - `src/ai/claude.ts`, ported from `sms-drip/src/services/claude.ts` and adapted
    to the contract above, with `ai_usage` logging and a fake.
  - A refusal on the sort route retries once on the fallback model.
- **4.2 Graph sign-in.**
  - Multi-tenant Entra app (the client ID comes from the Part 6 wizard).
  - `/outlook/connect` uses PKCE with the `organizations` authority and scopes
    `offline_access Mail.ReadWrite Mail.Send User.Read`.
  - `/outlook/callback`, token encryption, refresh, the `GraphClient` interface,
    a fetch implementation and a fake.
  - Failure moves the status to `needs_reconnect`, shows the banner, sends a
    Telegram alert and texts once.
- **4.3 Receiving mail.**
  - Create and renew the subscription.
  - The webhook does the validation handshake, checks `clientState`, handles
    lifecycle events and answers within 3 seconds.
  - A delta sweep every 5 minutes.
  - Everything feeds `recordInbound("graph", messageId, ...)` (Review focus 3).
- **4.4 Cleaning.** `src/mail/clean.ts`: HTML to text, and stripping quoted
  chains (English and Spanish markers), signatures and tracking pixels. The
  6,000-token cap is estimated at 4 characters per token, and redaction runs
  after cleaning (Review focus 5).
- **4.5 Sorting.**
  - The prompt, the schema and `sortMessage`.
  - It writes `mail_items`, `deadlines`, and a lead intake (`source: "email"`)
    for quote requests.
  - On a refusal after the retry, the category becomes `unsorted` and the item
    goes to Needs you.
- **4.6 Audit.**
  - A 30-day backfill paged through Graph.
  - It finds replies in Sent items to work out `replied_at`.
  - The report page shows volume, categories, needs-you, deadlines,
    unanswered for 2 or more business days, and top noise senders.
  - It collects `voice_examples` and eval pairs.
  - Gated by `outlook_audit`.
- **4.7 Inbox page and shadow mode.**
  - The three lists.
  - Opening an item fetches the body live from Graph.
  - Thumbs up and down, and the shadow score with its pass bar.
  - Owner-only routes are added to the role matrix.
- **4.8 Live actions.**
  - Outlook master categories (`CC: Needs you` and the rest).
  - Done, snooze and hand-to (a forward with the summary on top).
  - The Deadlines page.
  - Routing suggestions.
  - Gated by `outlook_live` and `outlook_categories`.
- **4.9 Drafts.**
  - The prompt, the lint (phrases ported from the sms-drip reply agent's Coverage
    voice pack), and the Graph reply draft.
  - Send, edit-and-send and skip.
  - Voice examples, plus edits fed back.
  - Gated by `drafts`.
- **4.10 Draft eval.** Haiku 5.5 against Opus 5.5 on the audit pairs, with an
  Opus judge. It records the run, sets `chosen_draft_model`, and enforces the
  pass bar before `drafts` can turn on.
- **4.11 Brief and alerts, composed.** `composeBrief` and `pendingAlerts`, plus
  `markAlerted`. These are pure and tested, with no sending. The
  `src/sms/sender.ts` interface and `nullSmsSender` also live here.

### Part 5: text assistant (`-05-texting.md`)

- **5.1 Sending texts.** `003_sms.sql`, the Twilio service, `segments.ts`
  (Review focus 2), the real `SmsSender`, and `sms_messages` logging.
- **5.2 Receiving texts.**
  - `POST /webhook/twilio/sms` with signature validation.
  - It accepts only the owner's cell and the allowlist, and handles STOP and
    START.
  - It stores the text, queues it through `recordInbound("twilio", MessageSid)`,
    and answers with empty TwiML.
- **5.3 Assistant tools.** Every tool in the spec, over the domain functions,
  with per-day numbering in `assistant_refs` and compact text results.
- **5.4 Assistant engine.**
  - A manual tool loop on Haiku 5.5 with `tool_choice` auto, and append-only
    `assistant_turns`.
  - Pending actions and YES (Review focus 4).
  - UNDO through `undo_tokens`.
  - Replies in the language Lester wrote in.
  - The refusal reply, and the 4-segment cap with a link fallback.
- **5.5 Proactive texts.**
  - Scheduler jobs for the 08:30 brief and for alerts, honoring quiet hours and
    the cap.
  - The "link" command.
  - The Graph reconnect text.
  - Gated by `sms_assistant` and `alerts`.
- **5.6 Dashboard chat.** An owner-only chat panel on the same engine, on
  channel `dashboard`.

### Part 6: launch (`-06-launch.md`)

- **6.1 Wizard A.** `scripts/setup-wizard-a.sh`, built with the `wizard` skill.
  It runs before the first deploy and covers:
  - Twilio auto-recharge on a live card
  - submitting toll-free verification
  - Twilio credentials
  - Neon and `DATABASE_URL`
  - the generated secrets
  - Resend, Anthropic and Telegram
  - the Entra multi-tenant app
  - the Fly app and staged secrets
- **6.2 First deploy** of the command center, a health check and
  `fly certs add`.
- **6.3 Wizard B.** `scripts/setup-wizard-b.sh` covers:
  - DNS and the certificate
  - seeding people
  - the sign-in and Proofpoint test
  - TV pairing
  - the Quopilot webhook secret
  - the drip board-push secrets
  - the Twilio webhook URL
  - Lester's written OK and the Outlook connection (the GoDaddy check)
- **6.4 Deploy and smoke.** Deploy Quopilot, then the drip. Smoke-test the drip
  Forward, a Quopilot website quote and a Quopilot intake end to end.
- **6.5 Switch-on in rollout order.** The import, the office walkthrough, the
  audit, shadow, live, the draft eval and drafts, then texting and alerts.
- **6.6 Whole-branch reviews.** One fresh reviewer per repo on the most capable
  model. Fix, redeploy and merge.
- **6.7 Vault write-back.** Write `Command Center.md` and update `Coverage.md`,
  `SMS Drip.md`, `Quopilot.md` and `Finances.md`.
