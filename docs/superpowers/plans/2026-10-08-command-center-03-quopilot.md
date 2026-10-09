> **Superseded 2026-10-08** by the Quopilot front office plans in `~/Projects/Quopilot/docs/superpowers/plans/2026-10-08-front-office-*.md`. Kept for history.

# Coverage command center, Part 3: Quopilot agency webhooks and the Compass policy check

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Quopilot tells Coverage's command center, through a per-agency
outbound webhook, when a website quote finishes, an intake gets a phone or
email, a quote reaches Agency Compass, and a Compass customer's policy goes
active, while every other Quopilot agency sees no change.

**Architecture:** Four event builders queue rows in a new
`webhook_deliveries` outbox, keyed by a dedupe key so each event is queued
once. Only an agency whose `agencies.webhook_url` is set queues anything. A
delivery worker on the API role (`quopilot-api`) posts due rows every minute
with a sealed bearer secret and retries on the shared schedule. A nightly job
on the API role (02:00 to 06:00 Eastern, once per Eastern date across
machines) asks Compass `GET /customers/{ref}/active-policies` for customers
Quopilot sent and queues `policy.active`. A CLI sets the URL and prints the
secret once.

Hook points, decided:

| Event | Fires from | Rule |
|---|---|---|
| `lead.completed` | `server/src/public/routes.ts`, `POST /sessions/:id/submit`, right after the notifier block (web role, `quopilot-web`) | `emitLeadCompleted(submitted)`: status `new`, `duplicateOf` null, not past the site key's ceiling (`KEY_CAP_REASON`); that is the leads the agency email covers, minus same-day repeats, which the board already holds as the first lead's card |
| `intake.started` | `server/src/routes/intakes.ts` `PATCH /intakes/:id` after the update, and `server/src/routes/chat.ts` `persistTurn` after `updateIntakeForm` (API role) | `emitIntakeStarted(saved)`: the form carries a usable phone (US, to E.164) or email; dedupe key `intake.started:<id>` makes it once per intake |
| `compass.sent` | `server/src/compass/send.ts`, inside `finish` (the only `sent`/`partial` return path), through a new optional `SendDeps.announce` that `server/src/routes/compass.ts` wires | the send has a `customer_api_id`; dedupe key `compass.sent:<intake>:<ref>` |
| `policy.active` | `server/src/webhooks/policy.ts`, nightly (API role) | first active policy for a customer whose send is `sent`/`partial`, in the last 365 days, `policy_reported_at` null |

Scheduling follows the repo's existing pattern (`startReminders`,
`startProblemsSweep`, `startUploadPurge` in `server/src/index.ts`): an
unreferenced `setInterval` per job, gated on `cfg.role`, with a `running` flag
so a slow pass is never joined by a second one. Cross-machine exclusivity
follows `problem_digests`: an insert into a claim table (`job_runs`) whose
unique key decides which machine runs the night. Delivery rows are claimed one
at a time by a conditional update of `locked_until`.

**Tech Stack:**
- Node 22, TypeScript 5 (strict, ESM), Hono, `@supabase/supabase-js` 2 (service role)
- vitest 2, with the repo's chained Supabase fakes (`setDb`) and module mocks (`vi.mock`)
- AES-256-GCM through `server/src/compass/secrets.ts` under `COMPASS_ENC_KEY`
- Fly apps `quopilot-api` and `quopilot-web`, Supabase migrations through `server/scripts/migrate.ts`

**Spec:** `docs/superpowers/specs/2026-10-08-coverage-command-center-design.md`
(section "Quopilot"), and the master plan
`docs/superpowers/plans/2026-10-08-command-center-00-master.md` (Global
constraints, "Inbound webhook contract", Task index 3.1 to 3.5), both in
`~/Projects/My-COverage-TV-Dashboard`. In the Quopilot repo, read
`docs/runbook.md` sections "Send to Agency Compass", "Migrations", "API deploy
(Fly.io)" and "Web app deploy (Fly.io)" before Task 3.5, and the vault note
`~/Projects/Vault/Perspicality/Quopilot Deploys.md`.

## Global constraints

From the master, verbatim where it binds this part:

- Outbox and inbound retry schedule: 1, 5, 15 and 60 minutes, then hourly until 24 hours after the first attempt, then give up and record the error.
- `POST /api/inbound/quopilot`. Header `Authorization: Bearer <QUOPILOT_INBOUND_TOKEN>`. Body `{ "id": "<delivery uuid>", "event": "lead.completed", "occurred_at": "2026-10-08T17:00:00Z", "agency_id": "<uuid>", "data": { } }`.
- `data` by event:
  - `lead.completed`: `{ lead_id, name, phone, email, line, product, summary }`
  - `intake.started`: `{ intake_id, client_name, phone, email, line, csr_name }`
  - `compass.sent`: `{ intake_id, lead_id, phone, email, name, compass_customer_ref, compass_customer_uuid }`
  - `policy.active`: `{ compass_customer_ref, policy_number, line_business_id, effective_date, expiration_date, phone, email, name }`
- `line` values everywhere are `"personal"`, `"commercial"` or `"unknown"`. Phones are E.164 or `null`.
- Store times in UTC and show them in `America/New_York`.
- Copy rules for every UI string, text and email: no em or en dashes, sentence case, straight quotes, no exclamation marks in system copy. This part applies them to CLI output and log lines too.
- Quopilot: `agency-webhooks`, off `main`. Nothing merges to `main` or deploys without the Part 6 checklist.
- Commits: Conventional style. End every commit message with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

Part 3's own:

- Everything is off for an agency with no `webhook_url`: nothing is queued, nothing is posted, and Compass is never asked about its customers.
- The envelope `id` is the `webhook_deliveries` row id, so a redelivery reuses it.
- Each attempt has a 10 second timeout. 2xx is delivered. 408, 429, 5xx, a timeout or no connection retries. Any other status, a redirect included, gives up at once and records `HTTP <status>: <first 300 chars of body>`.
- No log line carries a payload, a phone, an email, a name, the URL's secret or the token. A log line may carry an id, an event name and a status, as the Compass client's `compass <METHOD> <path> <status>` lines do.
- Quopilot repo rules (vault "Quopilot Deploys", runbook "Migrations"): migrations only through `scripts/migrate.ts`, dry run first, never the SQL editor; no subagent runs the migration or a deploy; run tests and the type check through the local binaries (`./node_modules/.bin/vitest`, `../node_modules/.bin/tsc`), because a bare `pnpm` can re-run the workspace install and its app postinstall breaks Electron.app on this Mac.

## Review focus

The inputs the spec implies that are most likely to bite. Each has its test in
the owning task.

1. **Phone formats a CSR types into an intake.** `+1 (305) 555-0100`,
   `305.555.0100`, `3055550100` and `305-555-0100 ext 2` all go out as
   `+13055550100`; a partial or foreign number goes out as `null`, never as a
   wrong US number. Test: Task 3.3, `toE164` cases in `events.test.ts`.
2. **An intake saved dozens of times while a CSR types.** No event and no
   database read before the form holds a usable phone or email, exactly one
   event after, and no further reads on later saves. Test: Task 3.3, "reads
   nothing on the saves after the first" in `events.test.ts`.
3. **The command center down for a day, or rejecting the token during a
   rotation.** 5xx and timeouts retry on the schedule and give up 24 hours
   after the first attempt; a 401 gives up at once with the status recorded,
   and `pnpm agency webhook retry` queues those again. Tests: Task 3.2
   `deliver.test.ts`, Task 3.5 `agency-cli.test.ts` "queues again".
4. **Compass answering in the shape of its own example, or refusing one
   customer.** The active-policies example is camelCase while the schema is
   snake_case; both read the same. A 404 for one customer is logged and the
   next customer is still asked. Tests: Task 3.4 `client.test.ts` "reads the
   camelCase shape", `policy.test.ts` "logs and skips".
5. **Two `quopilot-api` machines.** Both run the minute worker and the
   nightly tick. One row is posted by one machine, and one night is run by one
   machine. Tests: Task 3.2 "leaves a row another machine claimed", Task 3.4
   "runs nothing when another machine claimed the night".

## File structure

All paths are in `~/Projects/Quopilot`.

| File | Responsibility | Task |
|---|---|---|
| `supabase/migrations/0018_agency_webhooks.sql` | the two agency columns, the outbox, `compass_sends.policy_reported_at`, `job_runs` | 3.1 |
| `server/src/compass/secrets.ts` (modify) | `sealText` / `openText`, the same v1 format for one string | 3.1 |
| `server/src/webhooks/db.ts` | every query the feature makes | 3.1 |
| `server/src/webhooks/schedule.ts` | the retry schedule and the status verdict, pure | 3.2 |
| `server/src/webhooks/deliver.ts` | the minute worker, the envelope, the purge | 3.2 |
| `server/src/webhooks/events.ts` | the four event builders and the per-agency off switch | 3.3, 3.4 |
| `server/src/webhooks/policy.ts` | the Eastern clock, the nightly check, its tick | 3.4 |
| `server/src/compass/client.ts` (modify) | `activePolicies`, `CompassPolicy`, `readPolicy` | 3.4 |
| `server/src/compass/send.ts` (modify) | `SendDeps.announce`, called from `finish` | 3.3 |
| `server/src/compass/directory.ts` (modify) | export `EXTENSION` | 3.3 |
| `server/src/public/notify.ts` (modify) | `summaryLines` / `leadSummary`, shared by the email and the event | 3.3 |
| `server/src/public/routes.ts`, `server/src/routes/intakes.ts`, `server/src/routes/chat.ts`, `server/src/routes/compass.ts` (modify) | the four hook calls, and `export` on `compassFor` | 3.3, 3.4 |
| `server/src/index.ts` (modify) | start the two timers | 3.2, 3.4 |
| `server/scripts/agency-cli.ts` | `pnpm agency list` and `pnpm agency webhook set/show/clear/retry` | 3.5 |
| `server/package.json` (modify) | the `agency` script | 3.5 |
| `docs/runbook.md` (modify) | the "Agency webhooks" section | 3.5 |

`server/scripts/agency.ts` already exists and is the shared agency resolver
that `pnpm compass` and `pnpm consent` use. The new CLI imports it and lives
beside it as `agency-cli.ts`.

---

### Task 3.1: Migration and storage

**Files:**
- Create: `supabase/migrations/0018_agency_webhooks.sql`
- Modify: `server/src/compass/secrets.ts` (append after `open`)
- Test: `server/src/compass/secrets.test.ts` (append)
- Create: `server/src/webhooks/db.ts`
- Test: `server/src/webhooks/db.test.ts`

**Interfaces:**
- Consumes: `getDb`, `setDb`, `isMissingColumn` from `server/src/db.ts`; the private `VERSION`, `IV_BYTES`, `TAG_BYTES`, `b64`, `unb64` inside `secrets.ts`.
- Produces:
  - `sealText(plain: string, key: Buffer): string` and `openText(sealed: string, key: Buffer): string` in `server/src/compass/secrets.ts`.
  - In `server/src/webhooks/db.ts`:
    ```ts
    export type AgencyEvent = 'lead.completed' | 'intake.started' | 'compass.sent' | 'policy.active';
    export interface AgencyWebhook { url: string | null; secretEnc: string | null }
    export interface AgencyHookRow { id: string; name: string; url: string | null }
    export interface DeliveryRow { id: string; agency_id: string; event: AgencyEvent; payload: Record<string, unknown>; occurred_at: string; attempts: number; first_attempt_at: string | null; next_attempt_at: string; locked_until: string | null; delivered_at: string | null; failed_at: string | null; last_status: number | null; last_error: string | null; created_at: string }
    export interface NewDelivery { agencyId: string; event: AgencyEvent; dedupeKey: string; payload: Record<string, unknown>; occurredAt: string }
    export interface DeliveryPatch { attempts: number; first_attempt_at: string; last_status: number | null; last_error: string | null; locked_until: null; next_attempt_at?: string; delivered_at?: string; failed_at?: string }
    export interface PolicyCandidate { intakeId: string; customerApiId: string; customerId: string | null; createdAt: string }
    export function resetWebhookColumnWarning(): void;
    export async function readAgencyWebhook(agencyId: string): Promise<AgencyWebhook>;
    export async function writeAgencyWebhook(agencyId: string, value: { url: string; secretEnc: string } | null): Promise<void>;
    export async function listAgencyWebhooks(): Promise<AgencyHookRow[]>;
    export async function insertDelivery(row: NewDelivery): Promise<'inserted' | 'duplicate'>;
    export async function listDueDeliveries(nowIso: string, limit: number): Promise<DeliveryRow[]>;
    export async function claimDelivery(id: string, nowIso: string, untilIso: string): Promise<DeliveryRow | null>;
    export async function finishDelivery(id: string, patch: DeliveryPatch): Promise<void>;
    export async function purgeDeliveries(beforeIso: string): Promise<number>;
    export async function requeueFailedDeliveries(agencyId: string, sinceIso: string, nowIso: string): Promise<number>;
    export async function listPolicyCandidates(agencyId: string, sinceIso: string, limit: number): Promise<PolicyCandidate[]>;
    export async function markPolicyReported(agencyId: string, customerRef: string, atIso: string): Promise<number>;
    export async function claimJobRun(job: string, runKey: string): Promise<boolean>;
    ```

- [ ] **Step 1: Create the branch**

```bash
cd ~/Projects/Quopilot
git status --short
git checkout main && git pull --ff-only origin main
git checkout -b agency-webhooks
```

Expected: `git status --short` lists only the two untracked files that are
not yours (`docs/bugs-2026-09-09.md`, `scripts/setup-telegram.sh`). Leave
them untracked. Never `git add -A` in this repo.

- [ ] **Step 2: Write the migration**

Create `supabase/migrations/0018_agency_webhooks.sql`:

```sql
-- 0018: an agency's own webhook, its outbox, and the nightly policy check.
--
-- An agency can name one HTTPS endpoint that hears four things about its
-- clients: a website quote finished (lead.completed), an intake has a phone
-- or an email on it (intake.started), a quote reached Agency Compass
-- (compass.sent), and a customer Quopilot sent has an active policy there
-- (policy.active). Coverage's command center is the first endpoint. An
-- agency whose webhook_url is null hears nothing and nothing is queued for
-- it, which is every agency until `pnpm agency webhook set` names one.
--
-- The secret is sealed under COMPASS_ENC_KEY in the same v1 format as
-- agencies.compass, so a dump of this table yields no bearer token. The two
-- columns are set together and cleared together.
--
-- webhook_deliveries is the outbox. One row per event, keyed by dedupe_key
-- so a second save of the same intake or a retried submit cannot queue a
-- second event. The row's id is the envelope id the endpoint dedupes on, so
-- a redelivery after a timeout is the same event and not a new one. The
-- payload holds a client's name, phone and email, so rows past thirty days
-- are purged by the delivery worker.
--
-- compass_sends.policy_reported_at is the nightly check's memory: a customer
-- whose policy has been reported is not asked about again.
--
-- job_runs is a claim, like problem_digests: two API machines run the same
-- nightly tick, and the one whose insert of the night lands is the one that
-- calls Compass.
--
-- Safe to run twice. Applied by `pnpm migrate`, --dry-run first.

alter table agencies add column if not exists webhook_url text;
alter table agencies add column if not exists webhook_secret_enc text;

alter table agencies drop constraint if exists agencies_webhook_https;
alter table agencies
  add constraint agencies_webhook_https
  check (webhook_url is null or webhook_url like 'https://%');

alter table agencies drop constraint if exists agencies_webhook_pair;
alter table agencies
  add constraint agencies_webhook_pair
  check ((webhook_url is null) = (webhook_secret_enc is null));

create table if not exists webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references agencies(id) on delete cascade,
  event text not null
    check (event in ('lead.completed', 'intake.started', 'compass.sent', 'policy.active')),
  dedupe_key text not null unique,
  payload jsonb not null,
  occurred_at timestamptz not null,
  attempts int not null default 0,
  first_attempt_at timestamptz,
  next_attempt_at timestamptz not null default now(),
  locked_until timestamptz,
  delivered_at timestamptz,
  failed_at timestamptz,
  last_status int,
  last_error text,
  created_at timestamptz not null default now()
);

create index if not exists webhook_deliveries_due
  on webhook_deliveries (next_attempt_at)
  where delivered_at is null and failed_at is null;
create index if not exists webhook_deliveries_agency
  on webhook_deliveries (agency_id, created_at desc);

alter table compass_sends add column if not exists policy_reported_at timestamptz;

create index if not exists compass_sends_policy_unreported
  on compass_sends (agency_id, created_at desc)
  where policy_reported_at is null
    and customer_api_id is not null
    and status in ('sent', 'partial');

create table if not exists job_runs (
  job text not null,
  run_key text not null,
  ran_at timestamptz not null default now(),
  primary key (job, run_key)
);

-- RLS on with no policy, as compass_sends and problems have it: only the
-- service role reads or writes these, and the server scopes every query.
alter table webhook_deliveries enable row level security;
alter table job_runs enable row level security;
```

Do not run it. Task 3.5 applies it, gated.

- [ ] **Step 3: Write the failing test for `sealText` and `openText`**

In `server/src/compass/secrets.test.ts`, change the import line to:

```ts
import { open, openText, parseEncKey, seal, sealText, type CompassSecret } from './secrets.js';
```

Append at the end of the file:

```ts
describe('sealText and openText', () => {
  it('round trips a secret string', () => {
    expect(openText(sealText('whsec-under-test', key), key)).toBe('whsec-under-test');
  });

  it('writes a different ciphertext every time', () => {
    expect(sealText('whsec-under-test', key)).not.toBe(sealText('whsec-under-test', key));
  });

  it('carries no plaintext, in the string or in its decoded parts', () => {
    const plain = 'whsec-8e30b9d5-live-value';
    const sealed = sealText(plain, key);
    expect(sealed).toMatch(/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    const decoded = sealed
      .split('.')
      .slice(1)
      .map((part) => Buffer.from(part, 'base64url').toString('latin1'))
      .join('');
    expect(sealed).not.toContain(plain);
    expect(decoded).not.toContain(plain);
  });

  it('refuses to open under another key', () => {
    expect(() => openText(sealText('whsec-under-test', key), randomBytes(32))).toThrow();
  });

  it('refuses a tag cut short', () => {
    const [version, iv, tag, body] = sealText('whsec-under-test', key).split('.') as [
      string,
      string,
      string,
      string,
    ];
    const short = Buffer.from(tag, 'base64url').subarray(0, 4).toString('base64url');
    expect(() => openText([version, iv, short, body].join('.'), key)).toThrow(
      'the sealed value is malformed',
    );
  });

  it('refuses to seal nothing', () => {
    expect(() => sealText('', key)).toThrow('there is nothing to seal');
  });
});
```

- [ ] **Step 4: Run it to see it fail**

Run: `cd ~/Projects/Quopilot/server && ./node_modules/.bin/vitest run src/compass/secrets.test.ts`
Expected: FAIL, `sealText is not a function` (the import resolves to undefined).

- [ ] **Step 5: Implement `sealText` and `openText`**

Append to `server/src/compass/secrets.ts`, after `open`:

```ts
/**
 * One secret string, sealed in the same v1 format under the same key.
 *
 * The agency webhook's bearer secret is the caller. It is a value a database
 * dump must not yield, like the Compass credentials beside it on the agency
 * row, and a second key would be a second Fly secret to lose. So it shares
 * COMPASS_ENC_KEY and the format, and only the payload differs: a string
 * rather than a JSON object of three fields.
 */
export function sealText(plain: string, key: Buffer): string {
  if (plain === '') throw new Error('there is nothing to seal');
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [VERSION, b64(iv), b64(cipher.getAuthTag()), b64(body)].join('.');
}

/** What `sealText` wrote, or a throw. The same length checks `open` makes, for the same reason. */
export function openText(sealed: string, key: Buffer): string {
  const parts = sealed.split('.');
  if (parts.length !== 4) throw new Error('the sealed value is malformed');
  const [version, iv, tag, body] = parts as [string, string, string, string];
  if (version !== VERSION) {
    throw new Error('the sealed value carries a version this server cannot open');
  }
  const ivBytes = unb64(iv);
  const tagBytes = unb64(tag);
  if (ivBytes.length !== IV_BYTES || tagBytes.length !== TAG_BYTES) {
    throw new Error('the sealed value is malformed');
  }
  const decipher = createDecipheriv('aes-256-gcm', key, ivBytes);
  decipher.setAuthTag(tagBytes);
  const plain = Buffer.concat([decipher.update(unb64(body)), decipher.final()]).toString('utf8');
  if (plain === '') throw new Error('the sealed value is empty');
  return plain;
}
```

- [ ] **Step 6: Run it to see it pass**

Run: `cd ~/Projects/Quopilot/server && ./node_modules/.bin/vitest run src/compass/secrets.test.ts`
Expected: PASS, every test in the file, old and new.

- [ ] **Step 7: Write the failing tests for the storage helpers**

Create `server/src/webhooks/db.test.ts`:

```ts
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { setDb } from '../db.js';
import {
  claimDelivery,
  claimJobRun,
  finishDelivery,
  insertDelivery,
  listAgencyWebhooks,
  listDueDeliveries,
  listPolicyCandidates,
  markPolicyReported,
  purgeDeliveries,
  readAgencyWebhook,
  requeueFailedDeliveries,
  resetWebhookColumnWarning,
  writeAgencyWebhook,
} from './db.js';

/**
 * The agency webhook's queries, against the chained Supabase stand-in the
 * other db tests use. What matters is the scope (the service role bypasses
 * RLS, so a query that forgets agency_id reads another agency's rows) and the
 * filters that decide which rows a worker may touch.
 */

interface QueryLog {
  table: string;
  ops: [string, unknown[]][];
}
interface Answer {
  data: unknown;
  error: { message: string; code?: string } | null;
}

let queries: QueryLog[] = [];
let answers: Answer[] = [];

const CHAINED = [
  'select', 'insert', 'update', 'delete', 'eq', 'neq', 'is', 'not', 'in',
  'lt', 'lte', 'gte', 'or', 'order', 'limit', 'single', 'maybeSingle',
];

const fakeDb = {
  from(table: string) {
    const log: QueryLog = { table, ops: [] };
    queries.push(log);
    const query: Record<string, unknown> = {};
    for (const method of CHAINED) {
      query[method] = (...args: unknown[]) => {
        log.ops.push([method, args]);
        return query;
      };
    }
    query.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve(answers.shift() ?? { data: null, error: null }).then(resolve, reject);
    return query;
  },
};

const AGENCY = '22222222-2222-4222-8222-222222222222';
const NOW = '2026-10-08T17:00:00.000Z';
const SINCE = '2025-10-08T17:00:00.000Z';

const answer = (...more: Answer[]): void => {
  answers.push(...more);
};
const ops = (table: string): [string, unknown[]][] =>
  queries.filter((q) => q.table === table).flatMap((q) => q.ops);

beforeEach(() => {
  queries = [];
  answers = [];
  resetWebhookColumnWarning();
  setDb(fakeDb as unknown as SupabaseClient);
});
afterAll(() => setDb(null));

describe('the agency webhook columns', () => {
  it('reads the url and the sealed secret of one agency', async () => {
    answer({ data: { webhook_url: 'https://board.example.com/hook', webhook_secret_enc: 'v1.a.b.c' }, error: null });
    expect(await readAgencyWebhook(AGENCY)).toEqual({
      url: 'https://board.example.com/hook',
      secretEnc: 'v1.a.b.c',
    });
    expect(ops('agencies')).toEqual([
      ['select', ['webhook_url, webhook_secret_enc']],
      ['eq', ['id', AGENCY]],
      ['maybeSingle', []],
    ]);
  });

  it('reads an agency with nothing set, or no row, as off', async () => {
    answer({ data: { webhook_url: null, webhook_secret_enc: null }, error: null }, { data: null, error: null });
    expect(await readAgencyWebhook(AGENCY)).toEqual({ url: null, secretEnc: null });
    expect(await readAgencyWebhook(AGENCY)).toEqual({ url: null, secretEnc: null });
  });

  it('reads a database without 0018 as off, and says so once', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const missing = { data: null, error: { message: 'column agencies.webhook_url does not exist', code: '42703' } };
    answer(missing, missing);
    expect(await readAgencyWebhook(AGENCY)).toEqual({ url: null, secretEnc: null });
    expect(await readAgencyWebhook(AGENCY)).toEqual({ url: null, secretEnc: null });
    expect(errors).toHaveBeenCalledTimes(1);
    expect(String(errors.mock.calls[0]![0])).toContain('0018_agency_webhooks.sql');
    errors.mockRestore();
  });

  it('throws any other read failure', async () => {
    answer({ data: null, error: { message: 'connection reset', code: '08006' } });
    await expect(readAgencyWebhook(AGENCY)).rejects.toThrow('readAgencyWebhook failed: connection reset');
  });

  it('writes the url and the secret together, and clears them together', async () => {
    answer({ data: [{ id: AGENCY }], error: null }, { data: [{ id: AGENCY }], error: null });
    await writeAgencyWebhook(AGENCY, { url: 'https://board.example.com/hook', secretEnc: 'v1.a.b.c' });
    await writeAgencyWebhook(AGENCY, null);
    const updates = ops('agencies').filter(([m]) => m === 'update').map(([, a]) => a[0]);
    expect(updates).toEqual([
      { webhook_url: 'https://board.example.com/hook', webhook_secret_enc: 'v1.a.b.c' },
      { webhook_url: null, webhook_secret_enc: null },
    ]);
    expect(ops('agencies')).toContainEqual(['eq', ['id', AGENCY]]);
  });

  it('refuses a write that matched no agency', async () => {
    answer({ data: [], error: null });
    await expect(writeAgencyWebhook(AGENCY, null)).rejects.toThrow(`no agency has the id ${AGENCY}`);
  });

  it('lists every agency with its url, by name', async () => {
    answer({
      data: [
        { id: 'a1', name: 'Beacon Risk', webhook_url: null },
        { id: 'a2', name: 'Coverage Insurance Agency', webhook_url: 'https://board.example.com/hook' },
      ],
      error: null,
    });
    expect(await listAgencyWebhooks()).toEqual([
      { id: 'a1', name: 'Beacon Risk', url: null },
      { id: 'a2', name: 'Coverage Insurance Agency', url: 'https://board.example.com/hook' },
    ]);
    expect(ops('agencies')).toContainEqual(['order', ['name', { ascending: true }]]);
  });
});

describe('the outbox', () => {
  const NEW = {
    agencyId: AGENCY,
    event: 'lead.completed' as const,
    dedupeKey: 'lead.completed:L1',
    payload: { lead_id: 'L1' },
    occurredAt: NOW,
  };

  it('queues a row due at once', async () => {
    answer({ data: null, error: null });
    expect(await insertDelivery(NEW)).toBe('inserted');
    expect(ops('webhook_deliveries')).toEqual([
      [
        'insert',
        [
          {
            agency_id: AGENCY,
            event: 'lead.completed',
            dedupe_key: 'lead.completed:L1',
            payload: { lead_id: 'L1' },
            occurred_at: NOW,
            next_attempt_at: NOW,
          },
        ],
      ],
    ]);
  });

  it('answers duplicate for a key the outbox already holds', async () => {
    answer({ data: null, error: { message: 'duplicate key value', code: '23505' } });
    expect(await insertDelivery(NEW)).toBe('duplicate');
  });

  it('throws any other insert failure with its code', async () => {
    answer({ data: null, error: { message: 'relation "webhook_deliveries" does not exist', code: '42P01' } });
    await expect(insertDelivery(NEW)).rejects.toMatchObject({ code: '42P01' });
  });

  it('lists the rows that are due, unfinished and unclaimed, oldest first', async () => {
    answer({ data: [], error: null });
    await listDueDeliveries(NOW, 25);
    const o = ops('webhook_deliveries');
    expect(o).toContainEqual(['is', ['delivered_at', null]]);
    expect(o).toContainEqual(['is', ['failed_at', null]]);
    expect(o).toContainEqual(['lte', ['next_attempt_at', NOW]]);
    expect(o).toContainEqual(['or', [`locked_until.is.null,locked_until.lt.${NOW}`]]);
    expect(o).toContainEqual(['order', ['next_attempt_at', { ascending: true }]]);
    expect(o).toContainEqual(['limit', [25]]);
  });

  it('claims a row only while it is unfinished and unclaimed', async () => {
    answer({ data: null, error: null });
    expect(await claimDelivery('d1', NOW, '2026-10-08T17:01:00.000Z')).toBeNull();
    const o = ops('webhook_deliveries');
    expect(o).toContainEqual(['update', [{ locked_until: '2026-10-08T17:01:00.000Z' }]]);
    expect(o).toContainEqual(['eq', ['id', 'd1']]);
    expect(o).toContainEqual(['is', ['delivered_at', null]]);
    expect(o).toContainEqual(['is', ['failed_at', null]]);
    expect(o).toContainEqual(['or', [`locked_until.is.null,locked_until.lt.${NOW}`]]);
  });

  it('records an attempt on its row', async () => {
    answer({ data: null, error: null });
    const patch = {
      attempts: 1,
      first_attempt_at: NOW,
      last_status: 202,
      last_error: null,
      locked_until: null,
      delivered_at: NOW,
    };
    await finishDelivery('d1', patch);
    expect(ops('webhook_deliveries')).toEqual([
      ['update', [patch]],
      ['eq', ['id', 'd1']],
    ]);
  });

  it('purges finished rows past the cutoff and counts them', async () => {
    answer({ data: [{ id: 'd1' }, { id: 'd2' }], error: null });
    expect(await purgeDeliveries(NOW)).toBe(2);
    const o = ops('webhook_deliveries');
    expect(o).toContainEqual(['delete', []]);
    expect(o).toContainEqual(['or', [`delivered_at.lt.${NOW},failed_at.lt.${NOW}`]]);
  });

  it('queues again the rows one agency gave up on since a moment', async () => {
    answer({ data: [{ id: 'd1' }], error: null });
    expect(await requeueFailedDeliveries(AGENCY, SINCE, NOW)).toBe(1);
    const o = ops('webhook_deliveries');
    expect(o).toContainEqual([
      'update',
      [
        {
          failed_at: null,
          attempts: 0,
          first_attempt_at: null,
          next_attempt_at: NOW,
          last_status: null,
          last_error: null,
          locked_until: null,
        },
      ],
    ]);
    expect(o).toContainEqual(['eq', ['agency_id', AGENCY]]);
    expect(o).toContainEqual(['not', ['failed_at', 'is', null]]);
    expect(o).toContainEqual(['gte', ['created_at', SINCE]]);
  });
});

describe('the policy check', () => {
  it('lists the unreported sends of one agency with a reference id, newest first', async () => {
    answer({
      data: [
        { intake_id: 'i1', customer_api_id: 'REF-1', customer_id: null, created_at: '2026-09-10T15:00:00+00:00' },
      ],
      error: null,
    });
    expect(await listPolicyCandidates(AGENCY, SINCE, 2000)).toEqual([
      { intakeId: 'i1', customerApiId: 'REF-1', customerId: null, createdAt: '2026-09-10T15:00:00+00:00' },
    ]);
    const o = ops('compass_sends');
    expect(o).toContainEqual(['select', ['intake_id, customer_api_id, customer_id, created_at']]);
    expect(o).toContainEqual(['eq', ['agency_id', AGENCY]]);
    expect(o).toContainEqual(['in', ['status', ['sent', 'partial']]]);
    expect(o).toContainEqual(['not', ['customer_api_id', 'is', null]]);
    expect(o).toContainEqual(['neq', ['customer_api_id', '']]);
    expect(o).toContainEqual(['is', ['policy_reported_at', null]]);
    expect(o).toContainEqual(['gte', ['created_at', SINCE]]);
    expect(o).toContainEqual(['order', ['created_at', { ascending: false }]]);
    expect(o).toContainEqual(['limit', [2000]]);
  });

  it('stamps every unreported send of one customer in one agency', async () => {
    answer({ data: [{ id: 's1' }, { id: 's2' }], error: null });
    expect(await markPolicyReported(AGENCY, 'REF-1', NOW)).toBe(2);
    const o = ops('compass_sends');
    expect(o).toContainEqual(['update', [{ policy_reported_at: NOW }]]);
    expect(o).toContainEqual(['eq', ['agency_id', AGENCY]]);
    expect(o).toContainEqual(['eq', ['customer_api_id', 'REF-1']]);
    expect(o).toContainEqual(['is', ['policy_reported_at', null]]);
  });

  it('claims a night for the one machine whose insert lands', async () => {
    answer(
      { data: null, error: null },
      { data: null, error: { message: 'duplicate key value', code: '23505' } },
      { data: null, error: { message: 'connection reset', code: '08006' } },
    );
    expect(await claimJobRun('policy_check', '2026-10-08')).toBe(true);
    expect(await claimJobRun('policy_check', '2026-10-08')).toBe(false);
    await expect(claimJobRun('policy_check', '2026-10-08')).rejects.toThrow('claimJobRun failed');
    expect(ops('job_runs')[0]).toEqual(['insert', [{ job: 'policy_check', run_key: '2026-10-08' }]]);
  });
});
```

- [ ] **Step 8: Run it to see it fail**

Run: `cd ~/Projects/Quopilot/server && ./node_modules/.bin/vitest run src/webhooks/db.test.ts`
Expected: FAIL, `Failed to resolve import "./db.js"` (the module does not exist yet).

- [ ] **Step 9: Implement the storage helpers**

Create `server/src/webhooks/db.ts`:

```ts
/**
 * The agency webhook's storage: the two columns on `agencies`, the
 * `webhook_deliveries` outbox, the policy check's stamp on `compass_sends`,
 * and the `job_runs` claim. Migration `0018_agency_webhooks.sql`.
 *
 * Same posture as `../db.ts`: the service role, every query scoped by agency
 * or by a row id the caller already holds, RLS on with no policy as depth.
 * Nothing here logs a payload, because it carries a client's name, phone and
 * email.
 */

import { getDb, isMissingColumn } from '../db.js';

export type AgencyEvent = 'lead.completed' | 'intake.started' | 'compass.sent' | 'policy.active';

function fail(what: string, message: string, code?: string): never {
  const e = new Error(`${what} failed: ${message}`);
  // The code rides on the error so a caller two layers up can tell a missing
  // table from a lost connection without matching on prose.
  if (code !== undefined) (e as Error & { code?: string }).code = code;
  throw e;
}

/** A non-empty string, or null. */
const text = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' ? value : null;

/* ---------- the agency's webhook ---------- */

export interface AgencyWebhook {
  url: string | null;
  secretEnc: string | null;
}

/** Said once per process. A missing column is one fact, not one per save. */
let saidColumnsAreMissing = false;
function sayColumnsAreMissing(): void {
  if (saidColumnsAreMissing) return;
  saidColumnsAreMissing = true;
  console.error(
    'agencies.webhook_url is not in this database, so no agency sends webhooks. Apply supabase/migrations/0018_agency_webhooks.sql.',
  );
}

/** Test seam: forget that the line was said. */
export function resetWebhookColumnWarning(): void {
  saidColumnsAreMissing = false;
}

/**
 * This agency's URL and sealed secret, or nulls.
 *
 * Read on every event an agency could hear, so a database without 0018 reads
 * as every agency off rather than as a failure: a server deployed ahead of
 * its migration must queue nothing and break nothing.
 */
export async function readAgencyWebhook(agencyId: string): Promise<AgencyWebhook> {
  const { data, error } = await getDb()
    .from('agencies')
    .select('webhook_url, webhook_secret_enc')
    .eq('id', agencyId)
    .maybeSingle();
  if (error) {
    if (isMissingColumn(error)) {
      sayColumnsAreMissing();
      return { url: null, secretEnc: null };
    }
    fail('readAgencyWebhook', error.message, error.code);
  }
  const row = data as { webhook_url?: unknown; webhook_secret_enc?: unknown } | null;
  if (row === null) return { url: null, secretEnc: null };
  return { url: text(row.webhook_url), secretEnc: text(row.webhook_secret_enc) };
}

/**
 * Set both columns, or clear both. `pnpm agency webhook` is the only caller.
 *
 * Every failure throws, the missing column included: a write that tolerated
 * it would tell the operator the webhook is set when there is no column to
 * hold it.
 */
export async function writeAgencyWebhook(
  agencyId: string,
  value: { url: string; secretEnc: string } | null,
): Promise<void> {
  const { data, error } = await getDb()
    .from('agencies')
    .update({ webhook_url: value?.url ?? null, webhook_secret_enc: value?.secretEnc ?? null })
    .eq('id', agencyId)
    .select('id');
  if (error) fail('writeAgencyWebhook', error.message, error.code);
  if (((data ?? []) as unknown[]).length === 0) {
    fail('writeAgencyWebhook', `no agency has the id ${agencyId}`);
  }
}

export interface AgencyHookRow {
  id: string;
  name: string;
  url: string | null;
}

/** Every agency and its URL, by name. The CLI lists them; the policy check keeps those with a URL. */
export async function listAgencyWebhooks(): Promise<AgencyHookRow[]> {
  const { data, error } = await getDb()
    .from('agencies')
    .select('id, name, webhook_url')
    .order('name', { ascending: true });
  if (error) fail('listAgencyWebhooks', error.message, error.code);
  return ((data ?? []) as { id: string; name: string; webhook_url: unknown }[]).map((row) => ({
    id: row.id,
    name: row.name,
    url: text(row.webhook_url),
  }));
}

/* ---------- the outbox ---------- */

export interface DeliveryRow {
  id: string;
  agency_id: string;
  event: AgencyEvent;
  payload: Record<string, unknown>;
  occurred_at: string;
  attempts: number;
  first_attempt_at: string | null;
  next_attempt_at: string;
  locked_until: string | null;
  delivered_at: string | null;
  failed_at: string | null;
  last_status: number | null;
  last_error: string | null;
  created_at: string;
}

const DELIVERY_COLUMNS =
  'id, agency_id, event, payload, occurred_at, attempts, first_attempt_at, next_attempt_at, locked_until, delivered_at, failed_at, last_status, last_error, created_at';

export interface NewDelivery {
  agencyId: string;
  event: AgencyEvent;
  dedupeKey: string;
  payload: Record<string, unknown>;
  occurredAt: string;
}

/**
 * Queue one event, due at once. `duplicate` is the unique dedupe key saying
 * this event is already queued (a second save, a retried submit), which is
 * the answer and not a failure.
 */
export async function insertDelivery(row: NewDelivery): Promise<'inserted' | 'duplicate'> {
  const { error } = await getDb().from('webhook_deliveries').insert({
    agency_id: row.agencyId,
    event: row.event,
    dedupe_key: row.dedupeKey,
    payload: row.payload,
    occurred_at: row.occurredAt,
    next_attempt_at: row.occurredAt,
  });
  if (!error) return 'inserted';
  if (error.code === '23505') return 'duplicate';
  fail('insertDelivery', error.message, error.code);
}

/** The rows due now that nobody holds, oldest first. */
export async function listDueDeliveries(nowIso: string, limit: number): Promise<DeliveryRow[]> {
  const { data, error } = await getDb()
    .from('webhook_deliveries')
    .select(DELIVERY_COLUMNS)
    .is('delivered_at', null)
    .is('failed_at', null)
    .lte('next_attempt_at', nowIso)
    .or(`locked_until.is.null,locked_until.lt.${nowIso}`)
    .order('next_attempt_at', { ascending: true })
    .limit(limit);
  if (error) fail('listDueDeliveries', error.message, error.code);
  return (data ?? []) as DeliveryRow[];
}

/**
 * Take one row for one attempt, or null when another machine has it or it
 * finished since the list. The conditions are in the update itself, so
 * Postgres decides between two machines and not the order they asked in.
 */
export async function claimDelivery(
  id: string,
  nowIso: string,
  untilIso: string,
): Promise<DeliveryRow | null> {
  const { data, error } = await getDb()
    .from('webhook_deliveries')
    .update({ locked_until: untilIso })
    .eq('id', id)
    .is('delivered_at', null)
    .is('failed_at', null)
    .or(`locked_until.is.null,locked_until.lt.${nowIso}`)
    .select(DELIVERY_COLUMNS)
    .maybeSingle();
  if (error) fail('claimDelivery', error.message, error.code);
  return (data as DeliveryRow | null) ?? null;
}

export interface DeliveryPatch {
  attempts: number;
  first_attempt_at: string;
  last_status: number | null;
  last_error: string | null;
  locked_until: null;
  next_attempt_at?: string;
  delivered_at?: string;
  failed_at?: string;
}

/** What one attempt came to, and the lock given back. */
export async function finishDelivery(id: string, patch: DeliveryPatch): Promise<void> {
  const { error } = await getDb().from('webhook_deliveries').update(patch).eq('id', id);
  if (error) fail('finishDelivery', error.message, error.code);
}

/** Delivered or given-up rows past the cutoff, deleted. The payload is a client's contact. */
export async function purgeDeliveries(beforeIso: string): Promise<number> {
  const { data, error } = await getDb()
    .from('webhook_deliveries')
    .delete()
    .or(`delivered_at.lt.${beforeIso},failed_at.lt.${beforeIso}`)
    .select('id');
  if (error) fail('purgeDeliveries', error.message, error.code);
  return ((data ?? []) as unknown[]).length;
}

/**
 * Every row one agency gave up on since a moment, due again now with a fresh
 * schedule. The repair after an endpoint that was down for more than a day,
 * or that refused a token mid-rotation. Delivered rows are never touched.
 */
export async function requeueFailedDeliveries(
  agencyId: string,
  sinceIso: string,
  nowIso: string,
): Promise<number> {
  const { data, error } = await getDb()
    .from('webhook_deliveries')
    .update({
      failed_at: null,
      attempts: 0,
      first_attempt_at: null,
      next_attempt_at: nowIso,
      last_status: null,
      last_error: null,
      locked_until: null,
    })
    .eq('agency_id', agencyId)
    .not('failed_at', 'is', null)
    .gte('created_at', sinceIso)
    .select('id');
  if (error) fail('requeueFailedDeliveries', error.message, error.code);
  return ((data ?? []) as unknown[]).length;
}

/* ---------- the policy check ---------- */

export interface PolicyCandidate {
  intakeId: string;
  customerApiId: string;
  customerId: string | null;
  createdAt: string;
}

/**
 * One agency's sends the nightly check may ask about: sent or partial, with
 * a reference id, not yet reported, since a moment. Newest first, so the
 * first row per customer is the send whose intake carries the freshest
 * contact. A claim row has no reference id and never matches.
 */
export async function listPolicyCandidates(
  agencyId: string,
  sinceIso: string,
  limit: number,
): Promise<PolicyCandidate[]> {
  const { data, error } = await getDb()
    .from('compass_sends')
    .select('intake_id, customer_api_id, customer_id, created_at')
    .eq('agency_id', agencyId)
    .in('status', ['sent', 'partial'])
    .not('customer_api_id', 'is', null)
    .neq('customer_api_id', '')
    .is('policy_reported_at', null)
    .gte('created_at', sinceIso)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) fail('listPolicyCandidates', error.message, error.code);
  return (
    (data ?? []) as {
      intake_id: string;
      customer_api_id: string;
      customer_id: string | null;
      created_at: string;
    }[]
  ).map((row) => ({
    intakeId: row.intake_id,
    customerApiId: row.customer_api_id,
    customerId: row.customer_id ?? null,
    createdAt: row.created_at,
  }));
}

/** Every unreported send of one customer, stamped, so the check asks about it no more. */
export async function markPolicyReported(
  agencyId: string,
  customerRef: string,
  atIso: string,
): Promise<number> {
  const { data, error } = await getDb()
    .from('compass_sends')
    .update({ policy_reported_at: atIso })
    .eq('agency_id', agencyId)
    .eq('customer_api_id', customerRef)
    .is('policy_reported_at', null)
    .select('id');
  if (error) fail('markPolicyReported', error.message, error.code);
  return ((data ?? []) as unknown[]).length;
}

/** True for the one process whose insert of this run landed. A duplicate key is another machine's win. */
export async function claimJobRun(job: string, runKey: string): Promise<boolean> {
  const { error } = await getDb().from('job_runs').insert({ job, run_key: runKey });
  if (!error) return true;
  if (error.code === '23505') return false;
  fail('claimJobRun', error.message, error.code);
}
```

- [ ] **Step 10: Run it to see it pass**

Run: `cd ~/Projects/Quopilot/server && ./node_modules/.bin/vitest run src/webhooks/db.test.ts src/compass/secrets.test.ts`
Expected: PASS.

- [ ] **Step 11: Type-check**

Run: `cd ~/Projects/Quopilot/server && ../node_modules/.bin/tsc --noEmit -p tsconfig.json`
Expected: no output, exit 0.

- [ ] **Step 12: Commit**

```bash
cd ~/Projects/Quopilot
git add supabase/migrations/0018_agency_webhooks.sql server/src/compass/secrets.ts server/src/compass/secrets.test.ts server/src/webhooks/db.ts server/src/webhooks/db.test.ts
git commit -m "feat(webhooks): add 0018, sealed text secrets and the outbox storage

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3.2: Delivery worker

**Files:**
- Create: `server/src/webhooks/schedule.ts`
- Test: `server/src/webhooks/schedule.test.ts`
- Create: `server/src/webhooks/deliver.ts`
- Test: `server/src/webhooks/deliver.test.ts`
- Modify: `server/src/index.ts` (import, and one call in the `isEntrypoint()` block)

**Interfaces:**
- Consumes: from Task 3.1, `DeliveryRow`, `DeliveryPatch`, `AgencyWebhook`, `listDueDeliveries`, `claimDelivery`, `finishDelivery`, `purgeDeliveries`, `readAgencyWebhook`, `openText`; `cfg.role` and `cfg.compassEncKey` from `server/src/config.ts`.
- Produces:
  ```ts
  // server/src/webhooks/schedule.ts
  export const RETRY_DELAYS_MIN: readonly number[];   // [1, 5, 15, 60]
  export const GIVE_UP_AFTER_MS: number;              // 24 h
  export type Verdict = 'delivered' | 'retry' | 'give_up';
  export function nextAttemptAt(firstAttemptAt: Date, attempts: number): Date | null;
  export function classify(status: number): Verdict;

  // server/src/webhooks/deliver.ts
  export const DELIVERY_INTERVAL_MS: number;  // 60_000
  export const ATTEMPT_TIMEOUT_MS: number;    // 10_000
  export const LOCK_MS: number;               // 60_000
  export const BATCH: number;                 // 25
  export const PURGE_EVERY_MS: number;        // 1 h
  export const KEEP_MS: number;               // 30 days
  export const NO_URL: string;
  export type Target = { kind: 'ready'; url: string; secret: string } | { kind: 'off'; reason: string } | { kind: 'broken'; reason: string };
  export interface Envelope { id: string; event: string; occurred_at: string; agency_id: string; data: Record<string, unknown> }
  export interface DeliveryDeps { now: () => Date; listDue: (nowIso: string, limit: number) => Promise<DeliveryRow[]>; claim: (id: string, nowIso: string, untilIso: string) => Promise<DeliveryRow | null>; finish: (id: string, patch: DeliveryPatch) => Promise<void>; target: (agencyId: string) => Promise<Target>; fetch: typeof fetch; purge: (beforeIso: string) => Promise<number> }
  export interface TickState { lastPurgeAt: number }
  export interface DeliveryCounts { delivered: number; retried: number; failed: number }
  export function envelope(row: DeliveryRow): Envelope;
  export async function openTarget(agencyId: string, key?: Buffer | null, read?: (agencyId: string) => Promise<AgencyWebhook>): Promise<Target>;
  export async function deliverDue(deps: DeliveryDeps): Promise<DeliveryCounts>;
  export async function deliveryTick(deps: DeliveryDeps, state: TickState): Promise<void>;
  export function liveDeliveryDeps(): DeliveryDeps;
  export function startWebhookDelivery(role?: 'csr' | 'web', intervalMs?: number, tick?: (deps: DeliveryDeps, state: TickState) => Promise<void>, makeDeps?: () => DeliveryDeps): NodeJS.Timeout | null;
  ```

- [ ] **Step 1: Write the failing schedule test**

Create `server/src/webhooks/schedule.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { classify, nextAttemptAt } from './schedule.js';

/**
 * The shared schedule: 1, 5, 15 and 60 minutes, then hourly until 24 hours
 * after the first attempt, then give up. Counted from the first attempt, so a
 * worker that runs a little late does not push every later attempt later.
 */

const T0 = new Date('2026-10-08T17:00:00.000Z');
const minutesAfter = (d: Date | null): number | null =>
  d === null ? null : (d.getTime() - T0.getTime()) / 60_000;

describe('nextAttemptAt', () => {
  it('waits 1, 5, 15 and 60 minutes after the first four attempts', () => {
    expect([1, 2, 3, 4].map((n) => minutesAfter(nextAttemptAt(T0, n)))).toEqual([1, 6, 21, 81]);
  });

  it('then waits an hour between attempts', () => {
    expect([5, 6, 10].map((n) => minutesAfter(nextAttemptAt(T0, n)))).toEqual([141, 201, 441]);
  });

  it('makes its last attempt inside 24 hours of the first, then gives up', () => {
    expect(minutesAfter(nextAttemptAt(T0, 26))).toBe(1401);
    expect(nextAttemptAt(T0, 27)).toBeNull();
  });

  it('refuses an attempt count below one', () => {
    expect(() => nextAttemptAt(T0, 0)).toThrow('attempts must be a whole number from 1');
  });
});

describe('classify', () => {
  it.each([200, 201, 202, 204])('reads %i as delivered', (status) => {
    expect(classify(status)).toBe('delivered');
  });

  it.each([408, 429, 500, 502, 503, 504])('reads %i as worth another try', (status) => {
    expect(classify(status)).toBe('retry');
  });

  it.each([301, 302, 400, 401, 403, 404, 409, 410, 422])('reads %i as final', (status) => {
    expect(classify(status)).toBe('give_up');
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd ~/Projects/Quopilot/server && ./node_modules/.bin/vitest run src/webhooks/schedule.test.ts`
Expected: FAIL, `Failed to resolve import "./schedule.js"`.

- [ ] **Step 3: Implement the schedule**

Create `server/src/webhooks/schedule.ts`:

```ts
/**
 * When a delivery that did not land is tried again, and which answers are
 * worth trying again at all.
 *
 * The schedule is the command center's: 1, 5, 15 and 60 minutes, then hourly
 * until 24 hours after the first attempt, then give up and record the error.
 * Each wait follows the attempt before it, and every attempt time is counted
 * from the first, so a worker that ran a minute late does not drag the rest
 * of the schedule with it.
 */

export const RETRY_DELAYS_MIN: readonly number[] = Object.freeze([1, 5, 15, 60]);
export const GIVE_UP_AFTER_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60_000;

export type Verdict = 'delivered' | 'retry' | 'give_up';

/**
 * When attempt `attempts + 1` is due, given `attempts` already made, or null
 * when it would land more than 24 hours after the first.
 */
export function nextAttemptAt(firstAttemptAt: Date, attempts: number): Date | null {
  if (!Number.isInteger(attempts) || attempts < 1) {
    throw new Error(`attempts must be a whole number from 1, got ${attempts}`);
  }
  let offsetMin = 0;
  for (let i = 0; i < attempts; i += 1) {
    offsetMin += RETRY_DELAYS_MIN[Math.min(i, RETRY_DELAYS_MIN.length - 1)]!;
  }
  const offsetMs = offsetMin * MINUTE_MS;
  if (offsetMs > GIVE_UP_AFTER_MS) return null;
  return new Date(firstAttemptAt.getTime() + offsetMs);
}

/**
 * What one HTTP status means for the row.
 *
 * 408 and 429 are the two 4xx answers that say "later", and 5xx is the
 * endpoint's own trouble. Every other answer is final, a redirect included:
 * the worker does not follow one, because following it would hand the
 * bearer secret to wherever it pointed.
 */
export function classify(status: number): Verdict {
  if (status >= 200 && status < 300) return 'delivered';
  if (status === 408 || status === 429 || status >= 500) return 'retry';
  return 'give_up';
}
```

- [ ] **Step 4: Run it to see it pass**

Run: `cd ~/Projects/Quopilot/server && ./node_modules/.bin/vitest run src/webhooks/schedule.test.ts`
Expected: PASS.

- [ ] **Step 5: Write the failing worker test**

Create `server/src/webhooks/deliver.test.ts`:

```ts
import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sealText } from '../compass/secrets.js';
import type { DeliveryPatch, DeliveryRow } from './db.js';
import {
  KEEP_MS,
  LOCK_MS,
  NO_URL,
  deliverDue,
  deliveryTick,
  envelope,
  openTarget,
  startWebhookDelivery,
  type DeliveryDeps,
  type Target,
} from './deliver.js';

/**
 * The minute worker, over a fetch that never leaves the process.
 *
 * Three things matter: the wire (the envelope, the bearer, no redirect, a
 * deadline), the verdict each answer gets on the shared schedule, and the
 * claim, because two API machines run this at once and a row must be posted
 * by one of them.
 */

const AGENCY = '22222222-2222-4222-8222-222222222222';
const HOOK = 'https://board.mycoverageins.com/api/inbound/quopilot';
const SECRET = 'secret-under-test';
const T0 = new Date('2026-10-08T17:00:00.000Z');
const ISO = T0.toISOString();
const ONE_MINUTE_LATER = '2026-10-08T17:01:00.000Z';

const row = (over: Partial<DeliveryRow> = {}): DeliveryRow => ({
  id: 'd0000000-0000-4000-8000-000000000001',
  agency_id: AGENCY,
  event: 'lead.completed',
  payload: {
    lead_id: 'L1',
    name: 'Ana Perez',
    phone: '+13055551234',
    email: null,
    line: 'commercial',
    product: 'Commercial auto',
    summary: 'They said: tow truck co',
  },
  occurred_at: '2026-10-08T16:59:30+00:00',
  attempts: 0,
  first_attempt_at: null,
  next_attempt_at: '2026-10-08T16:59:30+00:00',
  locked_until: null,
  delivered_at: null,
  failed_at: null,
  last_status: null,
  last_error: null,
  created_at: '2026-10-08T16:59:30+00:00',
  ...over,
});

let now: Date;
let due: DeliveryRow[];
let target: Target;
let answer: () => Promise<Response>;
let sent: { url: string; init: RequestInit }[];
const claim = vi.fn<(id: string, nowIso: string, untilIso: string) => Promise<DeliveryRow | null>>();
const finish = vi.fn<(id: string, patch: DeliveryPatch) => Promise<void>>();
const targetFor = vi.fn<(agencyId: string) => Promise<Target>>();
const purge = vi.fn<(beforeIso: string) => Promise<number>>();
const listDue = vi.fn<(nowIso: string, limit: number) => Promise<DeliveryRow[]>>();

const fakeFetch = (async (url: unknown, init?: RequestInit) => {
  sent.push({ url: String(url), init: init ?? {} });
  return answer();
}) as unknown as typeof fetch;

const deps = (): DeliveryDeps => ({
  now: () => now,
  listDue: (nowIso, limit) => listDue(nowIso, limit),
  claim: (id, nowIso, untilIso) => claim(id, nowIso, untilIso),
  finish: (id, patch) => finish(id, patch),
  target: (agencyId) => targetFor(agencyId),
  fetch: fakeFetch,
  purge: (beforeIso) => purge(beforeIso),
});

/** The body of the nth post, parsed. */
const posted = (n = 0): unknown => JSON.parse(String(sent[n]!.init.body));

beforeEach(() => {
  now = T0;
  due = [row()];
  target = { kind: 'ready', url: HOOK, secret: SECRET };
  answer = async () => new Response('{"ok":true}', { status: 202 });
  sent = [];
  listDue.mockReset();
  listDue.mockImplementation(async () => due);
  claim.mockReset();
  claim.mockImplementation(async (id) => due.find((r) => r.id === id) ?? null);
  finish.mockReset();
  finish.mockResolvedValue(undefined);
  targetFor.mockReset();
  targetFor.mockImplementation(async () => target);
  purge.mockReset();
  purge.mockResolvedValue(0);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('the envelope', () => {
  it('is the row id, the event, the time in UTC, the agency and the data', () => {
    expect(envelope(row())).toEqual({
      id: row().id,
      event: 'lead.completed',
      occurred_at: '2026-10-08T16:59:30.000Z',
      agency_id: AGENCY,
      data: row().payload,
    });
  });
});

describe('deliverDue', () => {
  it('posts the envelope with the bearer secret and records it delivered', async () => {
    expect(await deliverDue(deps())).toEqual({ delivered: 1, retried: 0, failed: 0 });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe(HOOK);
    expect(sent[0]!.init.method).toBe('POST');
    expect(sent[0]!.init.headers).toEqual({
      Authorization: `Bearer ${SECRET}`,
      'Content-Type': 'application/json',
    });
    expect(sent[0]!.init.redirect).toBe('manual');
    expect(sent[0]!.init.signal).toBeInstanceOf(AbortSignal);
    expect(posted()).toEqual(envelope(row()));
    expect(claim).toHaveBeenCalledWith(row().id, ISO, new Date(T0.getTime() + LOCK_MS).toISOString());
    expect(finish).toHaveBeenCalledWith(row().id, {
      attempts: 1,
      first_attempt_at: ISO,
      last_status: 202,
      last_error: null,
      locked_until: null,
      delivered_at: ISO,
    });
  });

  it.each([400, 401, 403, 404, 410, 422, 302])('gives up at once on %i and records why', async (status) => {
    answer = async () => new Response('{"error":"no"}', { status });
    expect(await deliverDue(deps())).toEqual({ delivered: 0, retried: 0, failed: 1 });
    expect(finish).toHaveBeenCalledWith(row().id, {
      attempts: 1,
      first_attempt_at: ISO,
      last_status: status,
      last_error: `HTTP ${status}: {"error":"no"}`,
      locked_until: null,
      failed_at: ISO,
    });
  });

  it.each([408, 429, 500, 502, 503, 504])('tries %i again a minute later', async (status) => {
    answer = async () => new Response('down', { status });
    expect(await deliverDue(deps())).toEqual({ delivered: 0, retried: 1, failed: 0 });
    expect(finish).toHaveBeenCalledWith(row().id, {
      attempts: 1,
      first_attempt_at: ISO,
      last_status: status,
      last_error: `HTTP ${status}: down`,
      locked_until: null,
      next_attempt_at: ONE_MINUTE_LATER,
    });
  });

  it('tries again after a timeout, and says so', async () => {
    answer = async () => {
      throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
    };
    await deliverDue(deps());
    expect(finish).toHaveBeenCalledWith(row().id, {
      attempts: 1,
      first_attempt_at: ISO,
      last_status: null,
      last_error: 'timed out after 10 seconds',
      locked_until: null,
      next_attempt_at: ONE_MINUTE_LATER,
    });
  });

  it('tries again when nothing answered', async () => {
    answer = async () => {
      throw new TypeError('fetch failed');
    };
    await deliverDue(deps());
    expect(finish.mock.calls[0]![1]).toMatchObject({
      last_error: 'could not connect: fetch failed',
      next_attempt_at: ONE_MINUTE_LATER,
    });
  });

  it('counts the next wait from the first attempt', async () => {
    due = [row({ attempts: 4, first_attempt_at: '2026-10-08T15:00:00.000Z' })];
    answer = async () => new Response('down', { status: 503 });
    await deliverDue(deps());
    expect(finish.mock.calls[0]![1]).toMatchObject({
      attempts: 5,
      first_attempt_at: '2026-10-08T15:00:00.000Z',
      next_attempt_at: '2026-10-08T17:21:00.000Z',
    });
  });

  it('gives up when the next attempt would land past 24 hours after the first', async () => {
    due = [row({ attempts: 26, first_attempt_at: '2026-10-07T17:39:00.000Z' })];
    answer = async () => new Response('down', { status: 503 });
    expect(await deliverDue(deps())).toEqual({ delivered: 0, retried: 0, failed: 1 });
    expect(finish.mock.calls[0]![1]).toEqual({
      attempts: 27,
      first_attempt_at: '2026-10-07T17:39:00.000Z',
      last_status: 503,
      last_error: 'HTTP 503: down',
      locked_until: null,
      failed_at: ISO,
    });
  });

  it('sends a redelivery under the same id', async () => {
    answer = async () => new Response('down', { status: 503 });
    await deliverDue(deps());
    due = [row({ attempts: 1, first_attempt_at: ISO })];
    now = new Date(ONE_MINUTE_LATER);
    answer = async () => new Response('{"ok":true}', { status: 202 });
    await deliverDue(deps());
    expect((posted(0) as { id: string }).id).toBe(row().id);
    expect((posted(1) as { id: string }).id).toBe(row().id);
  });

  it('gives up a row for an agency with no webhook url, without posting it', async () => {
    target = { kind: 'off', reason: NO_URL };
    expect(await deliverDue(deps())).toEqual({ delivered: 0, retried: 0, failed: 1 });
    expect(sent).toHaveLength(0);
    expect(finish).toHaveBeenCalledWith(row().id, {
      attempts: 1,
      first_attempt_at: ISO,
      last_status: null,
      last_error: NO_URL,
      locked_until: null,
      failed_at: ISO,
    });
  });

  it('tries again later when the secret cannot be opened, without posting', async () => {
    target = { kind: 'broken', reason: 'COMPASS_ENC_KEY is not set on this deploy' };
    expect(await deliverDue(deps())).toEqual({ delivered: 0, retried: 1, failed: 0 });
    expect(sent).toHaveLength(0);
    expect(finish.mock.calls[0]![1]).toMatchObject({
      last_error: 'COMPASS_ENC_KEY is not set on this deploy',
      next_attempt_at: ONE_MINUTE_LATER,
    });
  });

  it('leaves a row another machine claimed', async () => {
    claim.mockResolvedValue(null);
    expect(await deliverDue(deps())).toEqual({ delivered: 0, retried: 0, failed: 0 });
    expect(sent).toHaveLength(0);
    expect(finish).not.toHaveBeenCalled();
  });

  it('opens each agency once a pass', async () => {
    due = [row(), row({ id: 'd0000000-0000-4000-8000-000000000002' })];
    expect(await deliverDue(deps())).toEqual({ delivered: 2, retried: 0, failed: 0 });
    expect(targetFor).toHaveBeenCalledTimes(1);
  });

  it('carries on to the next row when one cannot be recorded', async () => {
    due = [row(), row({ id: 'd0000000-0000-4000-8000-000000000002' })];
    finish.mockRejectedValueOnce(new Error('finishDelivery failed: connection reset'));
    expect(await deliverDue(deps())).toEqual({ delivered: 1, retried: 0, failed: 0 });
    expect(finish).toHaveBeenCalledTimes(2);
    expect(console.error).toHaveBeenCalledWith(
      `webhook delivery ${row().id} was not recorded: finishDelivery failed: connection reset`,
    );
  });

  it('does nothing and logs when the due rows cannot be read', async () => {
    listDue.mockRejectedValue(new Error('listDueDeliveries failed: connection reset'));
    expect(await deliverDue(deps())).toEqual({ delivered: 0, retried: 0, failed: 0 });
    expect(claim).not.toHaveBeenCalled();
  });
});

describe('deliveryTick', () => {
  it('purges finished rows past thirty days, once an hour', async () => {
    due = [];
    const state = { lastPurgeAt: 0 };
    await deliveryTick(deps(), state);
    expect(purge).toHaveBeenCalledWith(new Date(T0.getTime() - KEEP_MS).toISOString());
    now = new Date(T0.getTime() + 30 * 60_000);
    await deliveryTick(deps(), state);
    expect(purge).toHaveBeenCalledTimes(1);
    now = new Date(T0.getTime() + 60 * 60_000);
    await deliveryTick(deps(), state);
    expect(purge).toHaveBeenCalledTimes(2);
  });
});

describe('openTarget', () => {
  const key = randomBytes(32);

  it('is off for an agency with no url', async () => {
    expect(await openTarget(AGENCY, key, async () => ({ url: null, secretEnc: null }))).toEqual({
      kind: 'off',
      reason: NO_URL,
    });
  });

  it('is broken on a deploy with no key', async () => {
    const read = async () => ({ url: HOOK, secretEnc: sealText(SECRET, key) });
    expect((await openTarget(AGENCY, null, read)).kind).toBe('broken');
  });

  it('is broken when the secret was sealed under another key', async () => {
    const read = async () => ({ url: HOOK, secretEnc: sealText(SECRET, randomBytes(32)) });
    expect((await openTarget(AGENCY, key, read)).kind).toBe('broken');
  });

  it('opens the secret for an agency that has one', async () => {
    const read = async () => ({ url: HOOK, secretEnc: sealText(SECRET, key) });
    expect(await openTarget(AGENCY, key, read)).toEqual({ kind: 'ready', url: HOOK, secret: SECRET });
  });
});

describe('startWebhookDelivery', () => {
  it('runs nothing under the web role', () => {
    vi.useFakeTimers();
    const tick = vi.fn(async () => undefined);
    expect(startWebhookDelivery('web', 10, tick, deps)).toBeNull();
    vi.advanceTimersByTime(100);
    expect(tick).not.toHaveBeenCalled();
  });

  it('ticks under the csr role, one pass at a time', async () => {
    vi.useFakeTimers();
    let release: () => void = () => undefined;
    const tick = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const timer = startWebhookDelivery('csr', 10, tick, deps);
    await vi.advanceTimersByTimeAsync(35);
    expect(tick).toHaveBeenCalledTimes(1);
    release();
    await vi.advanceTimersByTimeAsync(10);
    expect(tick).toHaveBeenCalledTimes(2);
    clearInterval(timer!);
  });
});
```

- [ ] **Step 6: Run it to see it fail**

Run: `cd ~/Projects/Quopilot/server && ./node_modules/.bin/vitest run src/webhooks/deliver.test.ts`
Expected: FAIL, `Failed to resolve import "./deliver.js"`.

- [ ] **Step 7: Implement the worker**

Create `server/src/webhooks/deliver.ts`:

```ts
/**
 * The agency webhook's delivery worker: every minute on the API role, post
 * each due row of `webhook_deliveries` to its agency's URL and record what
 * came back.
 *
 * The envelope is `{ id, event, occurred_at, agency_id, data }` and its id is
 * the row's, so a redelivery after a timeout is the same event to the
 * receiver, which dedupes on it. The bearer secret is opened from the agency
 * row once a pass, held in memory for that pass only, and never logged.
 *
 * 2xx is delivered. 408, 429, 5xx, a timeout or no connection is tried again
 * on the schedule in `schedule.ts`; any other answer gives up at once, a
 * redirect included. A row whose agency's URL was cleared after it was queued
 * is given up without being posted.
 *
 * Two machines can run this at once. A row is claimed by a conditional update
 * of `locked_until` before it is posted, so one of them posts it and the
 * other moves on; a claim whose process died expires after a minute.
 *
 * The web role never runs this. It queues `lead.completed` and needs no
 * COMPASS_ENC_KEY to do so.
 */

import { openText } from '../compass/secrets.js';
import { cfg } from '../config.js';
import {
  claimDelivery,
  finishDelivery,
  listDueDeliveries,
  purgeDeliveries,
  readAgencyWebhook,
  type AgencyWebhook,
  type DeliveryPatch,
  type DeliveryRow,
} from './db.js';
import { classify, nextAttemptAt, type Verdict } from './schedule.js';

export const DELIVERY_INTERVAL_MS = 60_000;
export const ATTEMPT_TIMEOUT_MS = 10_000;
/** Longer than one attempt can take, so a live claim never expires under the attempt holding it. */
export const LOCK_MS = 60_000;
export const BATCH = 25;
export const PURGE_EVERY_MS = 60 * 60_000;
export const KEEP_MS = 30 * 24 * 60 * 60_000;

export const NO_URL = 'the agency has no webhook url';
const NO_SECRET = 'the agency has no webhook secret';
const NO_KEY = 'COMPASS_ENC_KEY is not set on this deploy';
const BAD_SECRET = 'the webhook secret would not open under COMPASS_ENC_KEY';
const BODY_CHARS = 300;

/** Where a row goes, or why it cannot go now (`broken`) or ever (`off`). */
export type Target =
  | { kind: 'ready'; url: string; secret: string }
  | { kind: 'off'; reason: string }
  | { kind: 'broken'; reason: string };

export interface Envelope {
  id: string;
  event: string;
  occurred_at: string;
  agency_id: string;
  data: Record<string, unknown>;
}

export interface DeliveryDeps {
  now: () => Date;
  listDue: (nowIso: string, limit: number) => Promise<DeliveryRow[]>;
  claim: (id: string, nowIso: string, untilIso: string) => Promise<DeliveryRow | null>;
  finish: (id: string, patch: DeliveryPatch) => Promise<void>;
  target: (agencyId: string) => Promise<Target>;
  fetch: typeof fetch;
  purge: (beforeIso: string) => Promise<number>;
}

export interface TickState {
  lastPurgeAt: number;
}

export interface DeliveryCounts {
  delivered: number;
  retried: number;
  failed: number;
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();

/** The body the receiver reads. `occurred_at` normalized to `...Z`, whatever Postgres printed. */
export function envelope(row: DeliveryRow): Envelope {
  return {
    id: row.id,
    event: row.event,
    occurred_at: new Date(row.occurred_at).toISOString(),
    agency_id: row.agency_id,
    data: row.payload,
  };
}

/**
 * This agency's URL and opened secret.
 *
 * `off` is final: an agency that cleared its URL wants nothing sent. `broken`
 * is a deploy problem (no key, or a secret sealed under another key) that a
 * fix inside 24 hours recovers, so the row waits on the schedule instead of
 * being given up.
 */
export async function openTarget(
  agencyId: string,
  key: Buffer | null = cfg.compassEncKey,
  read: (agencyId: string) => Promise<AgencyWebhook> = readAgencyWebhook,
): Promise<Target> {
  const hook = await read(agencyId);
  if (hook.url === null) return { kind: 'off', reason: NO_URL };
  if (hook.secretEnc === null) return { kind: 'off', reason: NO_SECRET };
  if (key === null) return { kind: 'broken', reason: NO_KEY };
  try {
    return { kind: 'ready', url: hook.url, secret: openText(hook.secretEnc, key) };
  } catch {
    return { kind: 'broken', reason: BAD_SECRET };
  }
}

interface Attempt {
  verdict: Verdict;
  status: number | null;
  error: string | null;
}

/** One POST, and what it came to. Never throws. */
async function post(
  f: typeof fetch,
  target: { url: string; secret: string },
  row: DeliveryRow,
): Promise<Attempt> {
  let res: Response;
  try {
    res = await f(target.url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${target.secret}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(envelope(row)),
      redirect: 'manual',
      signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS),
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    if (name === 'TimeoutError' || name === 'AbortError') {
      return { verdict: 'retry', status: null, error: `timed out after ${ATTEMPT_TIMEOUT_MS / 1000} seconds` };
    }
    return { verdict: 'retry', status: null, error: `could not connect: ${message(error)}` };
  }
  // Read either way, so the socket is released. Only a refusal keeps any of it.
  const body = await res.text().catch(() => '');
  const verdict = classify(res.status);
  if (verdict === 'delivered') return { verdict, status: res.status, error: null };
  const said = oneLine(body).slice(0, BODY_CHARS);
  return { verdict, status: res.status, error: `HTTP ${res.status}${said === '' ? '' : `: ${said}`}` };
}

/**
 * One pass over the due rows. Each row is claimed, posted once and recorded,
 * and a row that cannot be recorded is a log line: its claim expires and the
 * next pass posts it again, which the receiver dedupes by id.
 */
export async function deliverDue(deps: DeliveryDeps): Promise<DeliveryCounts> {
  const counts: DeliveryCounts = { delivered: 0, retried: 0, failed: 0 };
  let due: DeliveryRow[];
  try {
    due = await deps.listDue(deps.now().toISOString(), BATCH);
  } catch (error) {
    console.error(`webhook deliveries could not be read: ${message(error)}`);
    return counts;
  }

  const targets = new Map<string, Target>();
  for (const listed of due) {
    try {
      const at = deps.now();
      const row = await deps.claim(
        listed.id,
        at.toISOString(),
        new Date(at.getTime() + LOCK_MS).toISOString(),
      );
      if (row === null) continue;

      let target = targets.get(row.agency_id);
      if (target === undefined) {
        target = await deps.target(row.agency_id);
        targets.set(row.agency_id, target);
      }

      const firstAt = row.first_attempt_at ?? at.toISOString();
      const attempts = row.attempts + 1;
      const tried: Attempt =
        target.kind === 'ready'
          ? await post(deps.fetch, target, row)
          : { verdict: target.kind === 'off' ? 'give_up' : 'retry', status: null, error: target.reason };

      const ended = deps.now().toISOString();
      const base = {
        attempts,
        first_attempt_at: firstAt,
        last_status: tried.status,
        last_error: tried.error,
        locked_until: null,
      } as const;

      if (tried.verdict === 'delivered') {
        await deps.finish(row.id, { ...base, delivered_at: ended });
        counts.delivered += 1;
      } else {
        const next = tried.verdict === 'retry' ? nextAttemptAt(new Date(firstAt), attempts) : null;
        if (next === null) {
          await deps.finish(row.id, { ...base, failed_at: ended });
          counts.failed += 1;
        } else {
          await deps.finish(row.id, { ...base, next_attempt_at: next.toISOString() });
          counts.retried += 1;
        }
      }
      console.log(`webhook ${row.event} ${row.id} ${tried.status ?? tried.verdict}`);
    } catch (error) {
      console.error(`webhook delivery ${listed.id} was not recorded: ${message(error)}`);
    }
  }
  return counts;
}

/** One minute's work: the due rows, and once an hour the purge. Never throws. */
export async function deliveryTick(deps: DeliveryDeps, state: TickState): Promise<void> {
  await deliverDue(deps);
  const now = deps.now().getTime();
  if (now - state.lastPurgeAt < PURGE_EVERY_MS) return;
  state.lastPurgeAt = now;
  try {
    const gone = await deps.purge(new Date(now - KEEP_MS).toISOString());
    if (gone > 0) console.log(`purged ${gone} webhook deliveries past thirty days`);
  } catch (error) {
    console.error(`webhook purge failed: ${message(error)}`);
  }
}

export function liveDeliveryDeps(): DeliveryDeps {
  return {
    now: () => new Date(),
    listDue: listDueDeliveries,
    claim: claimDelivery,
    finish: finishDelivery,
    target: (agencyId) => openTarget(agencyId),
    fetch: globalThis.fetch,
    purge: purgeDeliveries,
  };
}

/**
 * The minute tick. API role only, unreferenced so it never holds the process
 * open, and one pass at a time: a pass that outruns the minute (25 rows at 10
 * seconds each can) is not joined by a second pass reading the same rows.
 */
export function startWebhookDelivery(
  role: 'csr' | 'web' = cfg.role,
  intervalMs: number = DELIVERY_INTERVAL_MS,
  tick: (deps: DeliveryDeps, state: TickState) => Promise<void> = deliveryTick,
  makeDeps: () => DeliveryDeps = liveDeliveryDeps,
): NodeJS.Timeout | null {
  if (role !== 'csr') return null;
  const state: TickState = { lastPurgeAt: 0 };
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void tick(makeDeps(), state)
      .catch((error: unknown) => {
        console.error(`webhook tick failed: ${message(error)}`);
      })
      .finally(() => {
        running = false;
      });
  }, intervalMs);
  timer.unref();
  return timer;
}
```

- [ ] **Step 8: Run it to see it pass**

Run: `cd ~/Projects/Quopilot/server && ./node_modules/.bin/vitest run src/webhooks/deliver.test.ts src/webhooks/schedule.test.ts`
Expected: PASS.

- [ ] **Step 9: Start the worker with the server**

In `server/src/index.ts`, add after `import { startReminders } from './public/reminders.js';`:

```ts
import { startWebhookDelivery } from './webhooks/deliver.js';
```

In the `if (isEntrypoint()) {` block, after `startUploadPurge();`, add:

```ts
  // The API role posts every agency's queued webhook events once a minute.
  // The web role queues `lead.completed` and posts nothing, so it needs no
  // COMPASS_ENC_KEY. An agency with no webhook URL has nothing queued.
  startWebhookDelivery();
```

- [ ] **Step 10: Type-check and run the whole server suite**

Run: `cd ~/Projects/Quopilot/server && ../node_modules/.bin/tsc --noEmit -p tsconfig.json && ./node_modules/.bin/vitest run`
Expected: tsc silent; vitest all green, including `src/index.test.ts` (it imports `index.ts` without running the entrypoint block).

- [ ] **Step 11: Commit**

```bash
cd ~/Projects/Quopilot
git add server/src/webhooks/schedule.ts server/src/webhooks/schedule.test.ts server/src/webhooks/deliver.ts server/src/webhooks/deliver.test.ts server/src/index.ts
git commit -m "feat(webhooks): deliver queued agency events on the shared retry schedule

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3.3: Events

**Files:**
- Modify: `server/src/compass/directory.ts` (`const EXTENSION` becomes `export const EXTENSION`)
- Modify: `server/src/public/notify.ts` (`summaryLines`, `leadSummary`, used by `headLines`)
- Test: `server/src/public/notify.test.ts` (append)
- Create: `server/src/webhooks/events.ts`
- Test: `server/src/webhooks/events.test.ts`
- Modify: `server/src/public/routes.ts` (submit route)
- Test: `server/src/public/routes.test.ts` (mock and two tests)
- Modify: `server/src/routes/intakes.ts` (PATCH), `server/src/routes/chat.ts` (`persistTurn`)
- Test: `server/src/routes/routes.test.ts` (mock and three tests)
- Modify: `server/src/compass/send.ts` (`SentCustomer`, `SendDeps.announce`, the call in `finish`)
- Test: `server/src/compass/send.test.ts` (append)
- Modify: `server/src/routes/compass.ts` (wire `announce`)
- Test: `server/src/routes/compass.test.ts` (mock and one test)

**Interfaces:**
- Consumes: Task 3.1's `insertDelivery`, `readAgencyWebhook`, `AgencyEvent`, `NewDelivery`; `getProfileDisplayName` (`server/src/db.ts`), `intakeContact` (`server/src/compass/mapping.ts`), `coreKindFor` (`server/src/form/core.ts`), `isEmail` and `normalizeUsPhone` (`server/src/public/contact.ts`), `KEY_CAP_REASON` (`server/src/public/limits.ts`), `lineLabel` (`@quopilot/shared`).
- Produces:
  ```ts
  // server/src/public/notify.ts
  export function summaryLines(lead: Lead): string[];
  export function leadSummary(lead: Lead): string;

  // server/src/webhooks/events.ts
  export type { AgencyEvent };
  export type Line = 'personal' | 'commercial' | 'unknown';
  export interface LeadCompletedData { lead_id: string; name: string; phone: string | null; email: string | null; line: Line; product: string; summary: string }
  export interface IntakeStartedData { intake_id: string; client_name: string; phone: string | null; email: string | null; line: Line; csr_name: string }
  export interface CompassSentData { intake_id: string; lead_id: string | null; phone: string | null; email: string | null; name: string; compass_customer_ref: string; compass_customer_uuid: string | null }
  export interface PolicyActiveData { compass_customer_ref: string; policy_number: string; line_business_id: string; effective_date: string | null; expiration_date: string | null; phone: string | null; email: string | null; name: string }
  export interface EventData { 'lead.completed': LeadCompletedData; 'intake.started': IntakeStartedData; 'compass.sent': CompassSentData; 'policy.active': PolicyActiveData }
  export type EnqueueResult = 'queued' | 'duplicate' | 'off' | 'skipped' | 'failed';
  export interface EventDeps { webhookUrl: (agencyId: string) => Promise<string | null>; insert: (row: NewDelivery) => Promise<'inserted' | 'duplicate'>; displayName: (profileId: string) => Promise<string | null>; now: () => Date }
  export interface CompassSentInput { intake: Intake; customerApiId: string; customerId: string | null }
  export const URL_CACHE_MS: number;   // 60_000
  export const SUMMARY_CAP: number;    // 2_000
  export function setEventDeps(stub: EventDeps | null): void;
  export function resetWebhookCaches(): void;
  export function toE164(raw: string | null | undefined): string | null;
  export function emailOf(raw: string | null | undefined): string | null;
  export function lineOf(lines: string[]): Line;
  export async function enqueueAgencyEvent<E extends AgencyEvent>(agencyId: string, event: E, dedupeKey: string, data: EventData[E]): Promise<EnqueueResult>;
  export async function emitLeadCompleted(lead: Lead): Promise<EnqueueResult>;
  export async function emitIntakeStarted(intake: Intake): Promise<EnqueueResult>;
  export async function emitCompassSent(input: CompassSentInput): Promise<EnqueueResult>;

  // server/src/compass/send.ts
  export interface SentCustomer { intake: Intake; customerApiId: string; customerId: string | null; status: 'sent' | 'partial' }
  // SendDeps gains: announce?: (sent: SentCustomer) => Promise<void>;
  ```

- [ ] **Step 1: Write the failing test for the shared summary**

In `server/src/public/notify.test.ts`, add `leadSummary` and `summaryLines` to the import from `./notify.js`, then append:

```ts
describe('leadSummary', () => {
  it('is the email\'s own "They said" and "They added" lines, in order', () => {
    expect(summaryLines(lead)).toEqual(['They said: tow <b>truck</b> co', 'They added: we run nights']);
    expect(leadSummary(lead)).toBe('They said: tow <b>truck</b> co\nThey added: we run nights');
    expect(renderLead(lead, 'Coverage Insurance Agency').text).toContain(leadSummary(lead));
  });

  it('is empty for a visitor who typed nothing', () => {
    expect(leadSummary({ ...lead, description: '', freeText: [] })).toBe('');
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd ~/Projects/Quopilot/server && ./node_modules/.bin/vitest run src/public/notify.test.ts`
Expected: FAIL, `summaryLines is not a function`.

- [ ] **Step 3: Extract the summary from `headLines`**

In `server/src/public/notify.ts`, add above `function headLines(lead: Lead): string[] {`:

```ts
/**
 * What the visitor said in their own words, as the email prints it: the
 * description, then each free-text turn. The agency webhook's `summary` is
 * these same lines, so the email and the board card cannot say two different
 * things about one lead.
 */
export function summaryLines(lead: Lead): string[] {
  return [
    lead.description ? clip(`They said: ${lead.description}`) : '',
    ...lead.freeText.map((t) => clip(`They added: ${t}`)),
  ].filter((l) => l !== '');
}

/** `summaryLines` as one block of text. */
export function leadSummary(lead: Lead): string {
  return summaryLines(lead).join('\n');
}
```

In `headLines`, replace these three lines (the `Lines:` line is there only to
make the match unique, because `summaryLines` above now holds the other two):

```ts
    `Lines: ${lead.lines.join(', ')}`,
    lead.description ? clip(`They said: ${lead.description}`) : '',
    ...lead.freeText.map((t) => clip(`They added: ${t}`)),
```

with:

```ts
    `Lines: ${lead.lines.join(', ')}`,
    ...summaryLines(lead),
```

- [ ] **Step 4: Run it to see it pass**

Run: `cd ~/Projects/Quopilot/server && ./node_modules/.bin/vitest run src/public/notify.test.ts`
Expected: PASS, every test in the file (the rendered emails are unchanged).

- [ ] **Step 5: Export the extension pattern**

In `server/src/compass/directory.ts`, change:

```ts
const EXTENSION = /\s*(?:x|ext\.?|extension|#)\s*\d+\s*$/i;
```

to:

```ts
export const EXTENSION = /\s*(?:x|ext\.?|extension|#)\s*\d+\s*$/i;
```

- [ ] **Step 6: Write the failing event tests**

Create `server/src/webhooks/events.test.ts`:

```ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Intake } from '@quopilot/shared';
import type { Lead } from '../public/db.js';
import { KEY_CAP_REASON } from '../public/limits.js';
import type { NewDelivery } from './db.js';
import {
  SUMMARY_CAP,
  URL_CACHE_MS,
  emitCompassSent,
  emitIntakeStarted,
  emitLeadCompleted,
  enqueueAgencyEvent,
  lineOf,
  setEventDeps,
  toE164,
  type CompassSentData,
} from './events.js';

/**
 * The four events, built from what Quopilot holds and queued for the agency
 * that set a webhook. Nothing here reaches a database: the URL lookup, the
 * insert and the profile read are stubs, so what is tested is which saves
 * queue an event, what the event says, and that an agency with no webhook
 * gets nothing at all.
 */

const AGENCY = '22222222-2222-4222-8222-222222222222';
const OTHER_AGENCY = '33333333-3333-4333-8333-333333333333';
const CSR = '11111111-1111-4111-8111-111111111111';
const HOOK = 'https://board.mycoverageins.com/api/inbound/quopilot';
const NOW = new Date('2026-10-08T17:00:00.000Z');

let urls: Map<string, string | null>;
let clock: number;
const webhookUrl = vi.fn<(agencyId: string) => Promise<string | null>>();
const insert = vi.fn<(row: NewDelivery) => Promise<'inserted' | 'duplicate'>>();
const displayName = vi.fn<(profileId: string) => Promise<string | null>>();

beforeEach(() => {
  urls = new Map<string, string | null>([
    [AGENCY, HOOK],
    [OTHER_AGENCY, null],
  ]);
  clock = NOW.getTime();
  webhookUrl.mockReset();
  webhookUrl.mockImplementation(async (id) => urls.get(id) ?? null);
  insert.mockReset();
  insert.mockResolvedValue('inserted');
  displayName.mockReset();
  displayName.mockResolvedValue('Isai Meraz');
  setEventDeps({
    webhookUrl: (id) => webhookUrl(id),
    insert: (row) => insert(row),
    displayName: (id) => displayName(id),
    now: () => new Date(clock),
  });
});
afterEach(() => {
  setEventDeps(null);
  vi.restoreAllMocks();
});

const lead = (over: Partial<Lead> = {}): Lead => ({
  id: 'L1',
  agencyId: AGENCY,
  sessionId: 's1',
  contact: {
    firstName: 'Ana',
    lastName: 'Perez',
    businessName: 'Vega Towing LLC',
    phone: '+13055551234',
    email: 'ana@example.com',
    preferred: 'text',
  },
  consent: {
    smsConsent: true,
    marketingConsent: false,
    consentTextVersion: 'v1',
    consentAt: '2026-10-08T16:50:00Z',
    ip: '',
    userAgent: '',
    pageUrl: '',
    lang: 'en',
  },
  form: null,
  lang: 'en',
  lines: ['commercial_auto'],
  description: 'tow truck co',
  freeText: ['we run nights'],
  spamScore: 0,
  spamReasons: [],
  status: 'new',
  duplicateOf: null,
  submittedAt: '2026-10-08T17:00:00Z',
  remindedAt: null,
  createdAt: '2026-10-08T16:50:00Z',
  ...over,
});

/** An intake whose one fields block holds exactly these answers. */
const intake = (values: Record<string, string | null>, over: Partial<Intake> = {}): Intake => ({
  id: 'intake-1',
  agencyId: AGENCY,
  createdBy: CSR,
  clientName: 'Acme Drywall',
  businessType: 'drywall contractor',
  lines: ['gl'],
  status: 'active',
  form: {
    businessType: 'drywall contractor',
    lines: over.lines ?? ['gl'],
    sections: [
      {
        key: 'business_info',
        title: 'Business information',
        blocks: [
          {
            kind: 'fields',
            fields: Object.entries(values).map(([key, value]) => ({
              key,
              label: key,
              type: 'text' as const,
              required: false,
              value,
              status: value === null ? ('empty' as const) : ('filled' as const),
              evidence: null,
            })),
          },
        ],
      },
    ],
  },
  transcript: [],
  ...over,
});

describe('toE164', () => {
  it.each([
    ['+1 (305) 555-0100', '+13055550100'],
    ['305.555.0100', '+13055550100'],
    ['3055550100', '+13055550100'],
    ['305-555-0100 ext 2', '+13055550100'],
    ['(305) 555-0100 x12', '+13055550100'],
    ['1-305-555-0100', '+13055550100'],
  ])('reads %s as %s', (raw, e164) => {
    expect(toE164(raw)).toBe(e164);
  });

  it.each([[''], ['   '], ['555-0100'], ['+44 20 7946 0958'], ['call after 3']])(
    'reads %j as no phone rather than a wrong one',
    (raw) => {
      expect(toE164(raw)).toBeNull();
    },
  );

  it('reads null and undefined as no phone', () => {
    expect(toE164(null)).toBeNull();
    expect(toE164(undefined)).toBeNull();
  });
});

describe('lineOf', () => {
  it('says unknown with no lines, personal only when every line is personal', () => {
    expect(lineOf([])).toBe('unknown');
    expect(lineOf(['ho3', 'personal_auto'])).toBe('personal');
    expect(lineOf(['gl'])).toBe('commercial');
    expect(lineOf(['ho3', 'gl'])).toBe('commercial');
  });
});

describe('enqueueAgencyEvent', () => {
  const DATA: CompassSentData = {
    intake_id: 'intake-1',
    lead_id: null,
    phone: '+13055550100',
    email: null,
    name: 'Acme Drywall LLC',
    compass_customer_ref: 'REF-1',
    compass_customer_uuid: null,
  };

  it('queues nothing for an agency with no webhook url, which is every other agency', async () => {
    expect(await enqueueAgencyEvent(OTHER_AGENCY, 'compass.sent', 'k1', DATA)).toBe('off');
    expect(insert).not.toHaveBeenCalled();
  });

  it('queues one row with the key, the event, the data and the time', async () => {
    expect(await enqueueAgencyEvent(AGENCY, 'compass.sent', 'k1', DATA)).toBe('queued');
    expect(insert).toHaveBeenCalledWith({
      agencyId: AGENCY,
      event: 'compass.sent',
      dedupeKey: 'k1',
      payload: DATA,
      occurredAt: NOW.toISOString(),
    });
  });

  it('answers duplicate for a key it already queued, without a second insert', async () => {
    await enqueueAgencyEvent(AGENCY, 'compass.sent', 'k1', DATA);
    expect(await enqueueAgencyEvent(AGENCY, 'compass.sent', 'k1', DATA)).toBe('duplicate');
    expect(insert).toHaveBeenCalledTimes(1);
  });

  it('answers duplicate when the outbox already held the key', async () => {
    insert.mockResolvedValue('duplicate');
    expect(await enqueueAgencyEvent(AGENCY, 'compass.sent', 'k1', DATA)).toBe('duplicate');
  });

  it('reads an agency url once a minute, not once an event', async () => {
    await enqueueAgencyEvent(AGENCY, 'compass.sent', 'k1', DATA);
    await enqueueAgencyEvent(AGENCY, 'compass.sent', 'k2', DATA);
    expect(webhookUrl).toHaveBeenCalledTimes(1);
    clock += URL_CACHE_MS + 1;
    await enqueueAgencyEvent(AGENCY, 'compass.sent', 'k3', DATA);
    expect(webhookUrl).toHaveBeenCalledTimes(2);
  });

  it('answers failed and logs when the insert throws, and tries again next time', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    insert.mockRejectedValueOnce(new Error('insertDelivery failed: connection reset'));
    expect(await enqueueAgencyEvent(AGENCY, 'compass.sent', 'k1', DATA)).toBe('failed');
    expect(errors).toHaveBeenCalledWith(
      `webhook compass.sent for agency ${AGENCY} was not queued: insertDelivery failed: connection reset`,
    );
    expect(await enqueueAgencyEvent(AGENCY, 'compass.sent', 'k1', DATA)).toBe('queued');
  });
});

describe('emitLeadCompleted', () => {
  it('queues the finished lead in the receiving shape', async () => {
    expect(await emitLeadCompleted(lead())).toBe('queued');
    expect(insert).toHaveBeenCalledWith({
      agencyId: AGENCY,
      event: 'lead.completed',
      dedupeKey: 'lead.completed:L1',
      occurredAt: NOW.toISOString(),
      payload: {
        lead_id: 'L1',
        name: 'Ana Perez',
        phone: '+13055551234',
        email: 'ana@example.com',
        line: 'commercial',
        product: 'Commercial auto',
        summary: 'They said: tow truck co\nThey added: we run nights',
      },
    });
  });

  it('sends null for the contact method the visitor left out', async () => {
    await emitLeadCompleted(lead({ contact: { ...lead().contact, phone: '', email: 'ana@example.com' } }));
    expect(insert.mock.calls[0]![0].payload).toMatchObject({ phone: null, email: 'ana@example.com' });
  });

  it.each([
    ['a lead that only reached the contact card', { status: 'started' as const }],
    ['a spam lead', { status: 'spam' as const }],
    ['a repeat of a lead from the same day', { duplicateOf: 'L0' }],
    ['a lead past the site key ceiling', { spamReasons: [KEY_CAP_REASON] }],
  ])('skips %s', async (_label, over) => {
    expect(await emitLeadCompleted(lead(over))).toBe('skipped');
    expect(insert).not.toHaveBeenCalled();
  });

  it('caps the summary', async () => {
    await emitLeadCompleted(lead({ freeText: Array.from({ length: 10 }, () => 'y'.repeat(600)) }));
    expect((insert.mock.calls[0]![0].payload as { summary: string }).summary).toHaveLength(SUMMARY_CAP);
  });
});

describe('emitIntakeStarted', () => {
  it('queues nothing and reads nothing before the quote has a phone or an email', async () => {
    expect(await emitIntakeStarted(intake({ legal_name: 'Acme Drywall LLC', phone: null, email: null }))).toBe(
      'skipped',
    );
    expect(webhookUrl).not.toHaveBeenCalled();
    expect(displayName).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
  });

  it('queues the first save that carries a phone, with the CSR who ran the intake', async () => {
    const result = await emitIntakeStarted(
      intake({ legal_name: 'Acme Drywall LLC', phone: '(305) 555-0100', email: null }),
    );
    expect(result).toBe('queued');
    expect(displayName).toHaveBeenCalledWith(CSR);
    expect(insert).toHaveBeenCalledWith({
      agencyId: AGENCY,
      event: 'intake.started',
      dedupeKey: 'intake.started:intake-1',
      occurredAt: NOW.toISOString(),
      payload: {
        intake_id: 'intake-1',
        client_name: 'Acme Drywall LLC',
        phone: '+13055550100',
        email: null,
        line: 'commercial',
        csr_name: 'Isai Meraz',
      },
    });
  });

  it('reads nothing on the saves after the first', async () => {
    const saved = intake({ legal_name: 'Acme Drywall LLC', phone: '305-555-0100', email: null });
    expect(await emitIntakeStarted(saved)).toBe('queued');
    webhookUrl.mockClear();
    displayName.mockClear();
    expect(await emitIntakeStarted(saved)).toBe('duplicate');
    expect(await emitIntakeStarted(saved)).toBe('duplicate');
    expect(webhookUrl).not.toHaveBeenCalled();
    expect(displayName).not.toHaveBeenCalled();
    expect(insert).toHaveBeenCalledTimes(1);
  });

  it('counts a whole email as reach, and half of one as nothing', async () => {
    expect(await emitIntakeStarted(intake({ email: 'ana@' }))).toBe('skipped');
    await emitIntakeStarted(intake({ email: ' Ana@Example.com ' }));
    expect(insert.mock.calls[0]![0].payload).toMatchObject({ email: 'ana@example.com', phone: null });
  });

  it('reads the applicant on a personal quote', async () => {
    await emitIntakeStarted(intake({ full_legal_name: 'Maria Lopez', phone: '3055550100' }, { lines: ['ho3'] }));
    expect(insert.mock.calls[0]![0].payload).toMatchObject({ client_name: 'Maria Lopez', line: 'personal' });
  });

  it('falls back to the quote title when the form has no name yet', async () => {
    await emitIntakeStarted(intake({ phone: '3055550100' }));
    expect(insert.mock.calls[0]![0].payload).toMatchObject({ client_name: 'Acme Drywall' });
  });

  it('sends an empty csr name when the profile has none', async () => {
    displayName.mockResolvedValue(null);
    await emitIntakeStarted(intake({ phone: '3055550100' }));
    expect(insert.mock.calls[0]![0].payload).toMatchObject({ csr_name: '' });
  });

  it('reads no profile for an agency with no webhook url', async () => {
    expect(await emitIntakeStarted(intake({ phone: '3055550100' }, { agencyId: OTHER_AGENCY }))).toBe('off');
    expect(displayName).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
  });
});

describe('emitCompassSent', () => {
  it('queues the Compass customer the quote became, with the client contact', async () => {
    const result = await emitCompassSent({
      intake: intake({ legal_name: 'Acme Drywall LLC', phone: '305.555.0100', email: 'Owner@Acme.com' }),
      customerApiId: 'REF-2026-001234',
      customerId: 'customer-uuid',
    });
    expect(result).toBe('queued');
    expect(insert).toHaveBeenCalledWith({
      agencyId: AGENCY,
      event: 'compass.sent',
      dedupeKey: 'compass.sent:intake-1:REF-2026-001234',
      occurredAt: NOW.toISOString(),
      payload: {
        intake_id: 'intake-1',
        lead_id: null,
        phone: '+13055550100',
        email: 'owner@acme.com',
        name: 'Acme Drywall LLC',
        compass_customer_ref: 'REF-2026-001234',
        compass_customer_uuid: 'customer-uuid',
      },
    });
  });

  it('carries a null uuid for a customer only the export named', async () => {
    await emitCompassSent({ intake: intake({ phone: '3055550100' }), customerApiId: 'REF-9', customerId: null });
    expect(insert.mock.calls[0]![0].payload).toMatchObject({ compass_customer_uuid: null });
  });
});
```

- [ ] **Step 7: Run it to see it fail**

Run: `cd ~/Projects/Quopilot/server && ./node_modules/.bin/vitest run src/webhooks/events.test.ts`
Expected: FAIL, `Failed to resolve import "./events.js"`.

- [ ] **Step 8: Implement the events**

Create `server/src/webhooks/events.ts`:

```ts
/**
 * The things an agency's webhook hears, built from what Quopilot already
 * holds and queued in `webhook_deliveries`.
 *
 * Nothing here sends. A row is queued and the delivery worker (`deliver.ts`,
 * API role) posts it within a minute, so the route that produced the event
 * answers as fast as it did before and a slow or absent endpoint costs that
 * route one insert.
 *
 * An agency with no `webhook_url` queues nothing, which is every agency until
 * `pnpm agency webhook set` names one. The URL is read through a one minute
 * cache, because `intake.started` is asked on every intake save, and a key
 * this process already queued is remembered so the saves after the first
 * read nothing at all.
 *
 * Every function here answers what happened and never throws. Each runs after
 * a write its caller has already made (a lead, an intake, a Compass send),
 * and a throw would turn a stored row into a 500.
 *
 * Phones go out as E.164 or null, emails lowercased or null, and `line` as
 * personal, commercial or unknown, which is the receiving contract.
 */

import { lineLabel, type Intake } from '@quopilot/shared';
import { EXTENSION } from '../compass/directory.js';
import { intakeContact } from '../compass/mapping.js';
import { getProfileDisplayName } from '../db.js';
import { coreKindFor } from '../form/core.js';
import { isEmail, normalizeUsPhone } from '../public/contact.js';
import type { Lead } from '../public/db.js';
import { KEY_CAP_REASON } from '../public/limits.js';
import { leadSummary } from '../public/notify.js';
import { insertDelivery, readAgencyWebhook, type AgencyEvent, type NewDelivery } from './db.js';

export type { AgencyEvent };

export type Line = 'personal' | 'commercial' | 'unknown';

export interface LeadCompletedData {
  lead_id: string;
  name: string;
  phone: string | null;
  email: string | null;
  line: Line;
  product: string;
  summary: string;
}

export interface IntakeStartedData {
  intake_id: string;
  client_name: string;
  phone: string | null;
  email: string | null;
  line: Line;
  csr_name: string;
}

export interface CompassSentData {
  intake_id: string;
  /** Always null today: a Compass send starts from an intake, and no intake row names a web lead. */
  lead_id: string | null;
  phone: string | null;
  email: string | null;
  name: string;
  compass_customer_ref: string;
  compass_customer_uuid: string | null;
}

export interface PolicyActiveData {
  compass_customer_ref: string;
  policy_number: string;
  line_business_id: string;
  effective_date: string | null;
  expiration_date: string | null;
  phone: string | null;
  email: string | null;
  name: string;
}

export interface EventData {
  'lead.completed': LeadCompletedData;
  'intake.started': IntakeStartedData;
  'compass.sent': CompassSentData;
  'policy.active': PolicyActiveData;
}

/** `skipped` is an event that does not apply (a spam lead, a quote with no phone or email yet). */
export type EnqueueResult = 'queued' | 'duplicate' | 'off' | 'skipped' | 'failed';

export const URL_CACHE_MS = 60_000;
export const SUMMARY_CAP = 2_000;
const SEEN_CAP = 10_000;

export interface EventDeps {
  webhookUrl: (agencyId: string) => Promise<string | null>;
  insert: (row: NewDelivery) => Promise<'inserted' | 'duplicate'>;
  displayName: (profileId: string) => Promise<string | null>;
  now: () => Date;
}

export interface CompassSentInput {
  intake: Intake;
  customerApiId: string;
  customerId: string | null;
}

let deps: EventDeps | null = null;
const urls = new Map<string, { url: string | null; until: number }>();
const seen = new Set<string>();

/** Forget the URL cache and the keys this process queued. */
export function resetWebhookCaches(): void {
  urls.clear();
  seen.clear();
}

/** Test seam. Null falls back to the database. Both caches are emptied either way. */
export function setEventDeps(stub: EventDeps | null): void {
  deps = stub;
  resetWebhookCaches();
}

function live(): EventDeps {
  deps ??= {
    webhookUrl: async (agencyId) => (await readAgencyWebhook(agencyId)).url,
    insert: insertDelivery,
    displayName: getProfileDisplayName,
    now: () => new Date(),
  };
  return deps;
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** A US number as E.164, or null. An extension is dropped first; anything else that is not ten US digits is null. */
export function toE164(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const bare = raw.replace(EXTENSION, '').trim();
  if (bare === '') return null;
  return normalizeUsPhone(bare);
}

/** An address, lowercased, or null when what was typed is not one yet. */
export function emailOf(raw: string | null | undefined): string | null {
  const email = (raw ?? '').trim().toLowerCase();
  return email !== '' && isEmail(email) ? email : null;
}

/** Personal only when every line is personal, the rule the form's core already follows. */
export function lineOf(lines: string[]): Line {
  return lines.length === 0 ? 'unknown' : coreKindFor(lines);
}

function remember(key: string): void {
  if (seen.size >= SEEN_CAP) seen.clear();
  seen.add(key);
}

async function webhookOn(d: EventDeps, agencyId: string): Promise<boolean> {
  const now = d.now().getTime();
  const held = urls.get(agencyId);
  if (held !== undefined && held.until > now) return held.url !== null;
  const url = await d.webhookUrl(agencyId);
  urls.set(agencyId, { url, until: now + URL_CACHE_MS });
  return url !== null;
}

/**
 * One event for one agency, queued once per dedupe key, or nothing for an
 * agency with no webhook. Never throws.
 */
export async function enqueueAgencyEvent<E extends AgencyEvent>(
  agencyId: string,
  event: E,
  dedupeKey: string,
  data: EventData[E],
): Promise<EnqueueResult> {
  const d = live();
  try {
    if (seen.has(dedupeKey)) return 'duplicate';
    if (!(await webhookOn(d, agencyId))) return 'off';
    const result = await d.insert({
      agencyId,
      event,
      dedupeKey,
      payload: data as unknown as Record<string, unknown>,
      occurredAt: d.now().toISOString(),
    });
    remember(dedupeKey);
    return result === 'inserted' ? 'queued' : 'duplicate';
  } catch (error) {
    console.error(`webhook ${event} for agency ${agencyId} was not queued: ${message(error)}`);
    return 'failed';
  }
}

/**
 * A website quote that reached `new`, which is what the agency email covers,
 * minus same-day repeats. Not a started lead, not spam, not a repeat (the
 * board already has the first one's card), and not a lead past the site
 * key's daily ceiling, which the email skips too.
 */
export async function emitLeadCompleted(lead: Lead): Promise<EnqueueResult> {
  try {
    if (lead.status !== 'new') return 'skipped';
    if (lead.duplicateOf !== null) return 'skipped';
    if (lead.spamReasons.includes(KEY_CAP_REASON)) return 'skipped';
    const c = lead.contact;
    const person = `${c.firstName} ${c.lastName}`.trim();
    return await enqueueAgencyEvent(lead.agencyId, 'lead.completed', `lead.completed:${lead.id}`, {
      lead_id: lead.id,
      name: person || c.businessName || c.phone || c.email,
      phone: toE164(c.phone),
      email: emailOf(c.email),
      line: lineOf(lead.lines),
      product: lead.lines.map(lineLabel).join(', '),
      summary: leadSummary(lead).slice(0, SUMMARY_CAP),
    });
  } catch (error) {
    console.error(`webhook lead.completed for lead ${lead.id} was not queued: ${message(error)}`);
    return 'failed';
  }
}

/**
 * An intake the first time a save of it carries a usable phone or email.
 * Called after every save; the checks run cheapest first, so a save with no
 * contact and a save after the first both read nothing.
 */
export async function emitIntakeStarted(intake: Intake): Promise<EnqueueResult> {
  const key = `intake.started:${intake.id}`;
  try {
    const contact = intakeContact(intake);
    const phone = toE164(contact.phone);
    const email = emailOf(contact.email);
    if (phone === null && email === null) return 'skipped';
    if (seen.has(key)) return 'duplicate';
    const d = live();
    if (!(await webhookOn(d, intake.agencyId))) return 'off';
    const csr = ((await d.displayName(intake.createdBy).catch(() => null)) ?? '').trim();
    return await enqueueAgencyEvent(intake.agencyId, 'intake.started', key, {
      intake_id: intake.id,
      client_name: contact.name || intake.clientName || intake.businessType,
      phone,
      email,
      line: lineOf(intake.lines),
      csr_name: csr,
    });
  } catch (error) {
    console.error(`webhook intake.started for intake ${intake.id} was not queued: ${message(error)}`);
    return 'failed';
  }
}

/** A Send to Agency Compass that ended sent or partial, with the customer it reached. */
export async function emitCompassSent(input: CompassSentInput): Promise<EnqueueResult> {
  const { intake } = input;
  try {
    const contact = intakeContact(intake);
    return await enqueueAgencyEvent(
      intake.agencyId,
      'compass.sent',
      `compass.sent:${intake.id}:${input.customerApiId}`,
      {
        intake_id: intake.id,
        lead_id: null,
        phone: toE164(contact.phone),
        email: emailOf(contact.email),
        name: contact.name || intake.clientName || intake.businessType,
        compass_customer_ref: input.customerApiId,
        compass_customer_uuid: input.customerId,
      },
    );
  } catch (error) {
    console.error(`webhook compass.sent for intake ${intake.id} was not queued: ${message(error)}`);
    return 'failed';
  }
}
```

- [ ] **Step 9: Run it to see it pass**

Run: `cd ~/Projects/Quopilot/server && ./node_modules/.bin/vitest run src/webhooks/events.test.ts`
Expected: PASS.

- [ ] **Step 10: Commit the event builders**

```bash
cd ~/Projects/Quopilot
git add server/src/compass/directory.ts server/src/public/notify.ts server/src/public/notify.test.ts server/src/webhooks/events.ts server/src/webhooks/events.test.ts
git commit -m "feat(webhooks): build and queue agency events, off for agencies with no url

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 11: Write the failing submit-route tests (`lead.completed`)**

In `server/src/public/routes.test.ts`, after the line `vi.mock('./notify.js', () => ({ createNotifier: () => ({ notifyLead, notifyDuplicate, notifyCap }) }));`, add:

```ts
const emitLeadCompleted = vi.fn(async (_lead: Lead) => 'queued');
vi.mock('../webhooks/events.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../webhooks/events.js')>()),
  emitLeadCompleted: (lead: Lead) => emitLeadCompleted(lead),
}));
```

Inside `describe('the session routes', () => {`, directly after the test named `'submits: marks the lead new, copies the answers, notifies once, and is idempotent'`, add:

```ts
  it('offers the finished lead to the agency webhook once, beside the email', async () => {
    sessions.get(id)!.createdAt = new Date(Date.now() - 60_000).toISOString();
    await post(`/sessions/${id}/lead`, { token, ...contactBody() });
    expect(emitLeadCompleted).not.toHaveBeenCalled();
    expect((await post(`/sessions/${id}/submit`, { token, website: '' })).status).toBe(200);
    expect(emitLeadCompleted).toHaveBeenCalledTimes(1);
    expect(emitLeadCompleted.mock.calls[0]![0]).toMatchObject({
      id: leads[0]!.id,
      status: 'new',
      duplicateOf: null,
    });
    expect((await post(`/sessions/${id}/submit`, { token, website: '' })).status).toBe(200);
    expect(emitLeadCompleted).toHaveBeenCalledTimes(1);
  });

  it('answers ok and keeps the lead when the webhook call rejects', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    sessions.get(id)!.createdAt = new Date(Date.now() - 60_000).toISOString();
    await post(`/sessions/${id}/lead`, { token, ...contactBody() });
    emitLeadCompleted.mockRejectedValueOnce(new Error('the database is gone'));
    expect((await post(`/sessions/${id}/submit`, { token, website: '' })).status).toBe(200);
    expect(leads[0]!.status).toBe('new');
    expect(notifyLead).toHaveBeenCalledTimes(1);
    expect(errors).toHaveBeenCalledWith(
      `lead ${leads[0]!.id} stored but its webhook was not queued: the database is gone`,
    );
    errors.mockRestore();
  });
```

- [ ] **Step 12: Run them to see them fail**

Run: `cd ~/Projects/Quopilot/server && ./node_modules/.bin/vitest run src/public/routes.test.ts`
Expected: FAIL on the two new tests (`expected "spy" to be called 1 times, but got 0 times`, and the missing log line); every other test passes.

- [ ] **Step 13: Hook `lead.completed` into the submit route**

In `server/src/public/routes.ts`, add to the imports:

```ts
import { emitLeadCompleted } from '../webhooks/events.js';
```

In `publicRoutes.post('/sessions/:id/submit', ...)`, after the `try { ... } catch (e) { console.error(\`lead ${lead.id} stored but nobody was told: ...\`); }` block and before the final `return c.json({ ok: true });`, add:

```ts
  // The agency's own webhook, beside the email and the Telegram line. Which
  // leads it hears is `emitLeadCompleted`'s rule (reached `new`, not spam, not
  // a same-day repeat, not past the site key's ceiling), and the row it queues
  // is posted by the API role within a minute. It never throws; the catch is
  // the rule above, that nothing after the lead's own write becomes a 500.
  await emitLeadCompleted(submitted).catch((e: unknown) => {
    console.error(
      `lead ${lead.id} stored but its webhook was not queued: ${e instanceof Error ? e.message : String(e)}`,
    );
  });
```

- [ ] **Step 14: Run them to see them pass**

Run: `cd ~/Projects/Quopilot/server && ./node_modules/.bin/vitest run src/public/routes.test.ts`
Expected: PASS, the whole file.

- [ ] **Step 15: Commit `lead.completed`**

```bash
cd ~/Projects/Quopilot
git add server/src/public/routes.ts server/src/public/routes.test.ts
git commit -m "feat(webhooks): queue lead.completed when a website quote reaches new

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 16: Write the failing intake tests (`intake.started`)**

In `server/src/routes/routes.test.ts`, after the `vi.mock('../billing/entitlement.js', ...)` block, add:

```ts
const emitIntakeStarted = vi.fn<(intake: Intake) => Promise<string>>();
vi.mock('../webhooks/events.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../webhooks/events.js')>()),
  emitIntakeStarted: (intake: Intake) => emitIntakeStarted(intake),
}));
```

In the top-level `beforeEach` inside `describe('routes', () => {`, add `emitIntakeStarted,` to the array of mocks that are `mockReset()`, and after `assertSpendAllowed.mockResolvedValue({ ok: true });` add:

```ts
    emitIntakeStarted.mockResolvedValue('skipped');
```

Inside `describe('POST /chat', () => {`, after its last `it(...)`, add:

```ts
    it('offers the quote the turn saved to the agency webhook', async () => {
      getIntake.mockResolvedValue(intakeFixture());
      const saved = intakeFixture({ clientName: 'Saved by the turn' });
      updateIntakeForm.mockResolvedValue(saved);

      const res = await post(
        '/chat',
        { intakeId: 'intake-1', mode: 'quote', message: 'owner cell is 305 555 0100' },
        await authHeader(),
      );
      await res.text();

      expect(updateIntakeForm).toHaveBeenCalledTimes(1);
      expect(emitIntakeStarted).toHaveBeenCalledTimes(1);
      expect(emitIntakeStarted).toHaveBeenCalledWith(saved);
    });
```

Inside `describe('PATCH /intakes/:id', () => {`, after its last `it(...)`, add:

```ts
    it('offers the saved quote to the agency webhook after the write', async () => {
      getIntake.mockResolvedValue(intakeFixture());
      dbResult = { data: intakeRow({ client_name: 'Acme LLC' }), error: null };

      const res = await patch({ clientName: 'Acme LLC' });
      expect(res.status).toBe(200);

      expect(emitIntakeStarted).toHaveBeenCalledTimes(1);
      expect(emitIntakeStarted.mock.calls[0]![0]).toMatchObject({
        id: 'intake-1',
        agencyId: AGENCY_ID,
        createdBy: USER_ID,
        clientName: 'Acme LLC',
      });
    });

    it('offers nothing when the patch changed nothing', async () => {
      getIntake.mockResolvedValue(intakeFixture());
      const res = await patch({});
      expect(res.status).toBe(200);
      expect(emitIntakeStarted).not.toHaveBeenCalled();
    });
```

- [ ] **Step 17: Run them to see them fail**

Run: `cd ~/Projects/Quopilot/server && ./node_modules/.bin/vitest run src/routes/routes.test.ts`
Expected: FAIL on `'offers the quote the turn saved to the agency webhook'` and `'offers the saved quote to the agency webhook after the write'` (spy called 0 times); `'offers nothing when the patch changed nothing'` passes already.

- [ ] **Step 18: Hook `intake.started` into the PATCH route and the chat save**

In `server/src/routes/intakes.ts`, add to the imports:

```ts
import { emitIntakeStarted } from '../webhooks/events.js';
```

In `intakeRoutes.patch('/:id', ...)`, replace:

```ts
  if (error) throw new Error(`patchIntake failed: ${error.message}`);
  return c.json(rowToIntake(data as unknown as IntakeRow));
```

with:

```ts
  if (error) throw new Error(`patchIntake failed: ${error.message}`);
  const saved = rowToIntake(data as unknown as IntakeRow);
  // The agency's webhook hears a quote the first time a save of it carries a
  // phone or an email. `emitIntakeStarted` decides that and never throws; the
  // catch is here because the row is already written, and a 500 would make
  // the app retry an edit that landed.
  await emitIntakeStarted(saved).catch((e: unknown) => {
    console.error(
      `intake ${id} saved but its webhook was not queued: ${e instanceof Error ? e.message : String(e)}`,
    );
  });
  return c.json(saved);
```

In `server/src/routes/chat.ts`, add to the imports:

```ts
import { emitIntakeStarted } from '../webhooks/events.js';
```

In `persistTurn`, replace:

```ts
  if (latest.form) {
    await updateIntakeForm(agencyId, intakeId, latest.form, {
      businessType: latest.businessType,
      lines: latest.lines,
    });
  }
```

with:

```ts
  if (latest.form) {
    const saved = await updateIntakeForm(agencyId, intakeId, latest.form, {
      businessType: latest.businessType,
      lines: latest.lines,
    });
    // A turn that placed the client's phone or email is the same first save
    // the PATCH route reports. Queued, never sent from here, and never a
    // reason this turn fails: the turn is already on disk.
    await emitIntakeStarted(saved).catch((e: unknown) => {
      console.error(
        `intake ${intakeId} saved but its webhook was not queued: ${e instanceof Error ? e.message : String(e)}`,
      );
    });
  }
```

- [ ] **Step 19: Run them to see them pass**

Run: `cd ~/Projects/Quopilot/server && ./node_modules/.bin/vitest run src/routes/routes.test.ts src/routes/chat.attachments.test.ts`
Expected: PASS. `chat.attachments.test.ts` runs the real `emitIntakeStarted`; its form has no phone or email, so it answers `skipped` before any query and the file's query assertions are unchanged.

- [ ] **Step 20: Commit `intake.started`**

```bash
cd ~/Projects/Quopilot
git add server/src/routes/intakes.ts server/src/routes/chat.ts server/src/routes/routes.test.ts
git commit -m "feat(webhooks): queue intake.started on the first save with a phone or email

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 21: Write the failing send tests (`compass.sent`)**

In `server/src/compass/send.test.ts`, add `type SentCustomer` to the import from `./send.js`, then append at the end of the file:

```ts
describe('the agency webhook hears where the quote went', () => {
  const announce = vi.fn<(sent: SentCustomer) => Promise<void>>();

  beforeEach(() => {
    announce.mockReset();
    announce.mockImplementation(async () => {
      calls.push('announce');
    });
  });

  const sendHeard = () =>
    sendToCompass(
      { intake: INTAKE, pdf: PDF, senderEmail: 'dana@example.com', senderName: 'Dana Reyes', sentBy: USER_ID },
      { ...deps(), announce: (sent) => announce(sent) },
    );

  it('hears a first send that ended sent, once, after its row', async () => {
    const result = await sendHeard();
    expect(result.status).toBe('sent');
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith({
      intake: INTAKE,
      customerApiId: CUSTOMER_REF,
      customerId: CUSTOMER,
      status: 'sent',
    });
    expect(calls.slice(-2)).toEqual(['row', 'announce']);
  });

  it('hears a partial send, whose lead is in Compass', async () => {
    refuse.requestUpload = new CompassError(500, 'Internal Server Error');
    const result = await sendHeard();
    expect(result.status).toBe('partial');
    expect(announce).toHaveBeenCalledWith({
      intake: INTAKE,
      customerApiId: CUSTOMER_REF,
      customerId: CUSTOMER,
      status: 'partial',
    });
  });

  it('hears nothing from a send Compass refused', async () => {
    refuse.createLead = new CompassError(400, 'Campaign ID not found for this company');
    await expect(sendHeard()).rejects.toBeInstanceOf(CompassError);
    expect(announce).not.toHaveBeenCalled();
  });

  it('hears nothing when the lead answered with no reference id', async () => {
    const spy = vi.spyOn(client, 'createLead').mockResolvedValueOnce({ customerId: CUSTOMER, customerApiId: '' });
    const result = await sendHeard();
    expect(result.status).toBe('partial');
    expect(announce).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('answers the CSR the same when the webhook throws', async () => {
    announce.mockRejectedValueOnce(new Error('insertDelivery failed: connection reset'));
    const result = await sendHeard();
    expect(result.status).toBe('sent');
    expect(logged).toContain('compass webhook was not queued: insertDelivery failed: connection reset');
  });
});
```

In `server/src/routes/compass.test.ts`, after the `vi.mock('../compass/directory-db.js', ...)` block and before `const { createApp } = await import('../index.js');`, add:

```ts
const emitCompassSent = vi.fn<(input: CompassSentInput) => Promise<string>>();
vi.mock('../webhooks/events.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../webhooks/events.js')>()),
  emitCompassSent: (input: CompassSentInput) => emitCompassSent(input),
}));
```

and add to the type imports at the top of the file:

```ts
import type { CompassSentInput } from '../webhooks/events.js';
```

Inside `describe('POST /intakes/:id/compass', () => {`, at the end of its `beforeEach`, add:

```ts
    emitCompassSent.mockReset();
    emitCompassSent.mockResolvedValue('queued');
```

and after the test `'404s a quote another agency owns, and never asks Compass about it'`, add:

```ts
  it('tells the agency webhook which Compass customer the quote became', async () => {
    const res = await post(body(pdfPart()));
    expect(res.status).toBe(200);
    expect(emitCompassSent).toHaveBeenCalledTimes(1);
    expect(emitCompassSent.mock.calls[0]![0]).toEqual({
      intake: INTAKE,
      customerApiId: CUSTOMER_REF,
      customerId: CUSTOMER,
    });
  });
```

- [ ] **Step 22: Run them to see them fail**

Run: `cd ~/Projects/Quopilot/server && ./node_modules/.bin/vitest run src/compass/send.test.ts src/routes/compass.test.ts`
Expected: FAIL. In `send.test.ts`, `'hears a first send that ended sent...'`, `'hears a partial send...'` and `'answers the CSR the same...'` fail because `announce` is never called (the two "hears nothing" tests pass already). In `compass.test.ts` the new test fails with the spy called 0 times.

- [ ] **Step 23: Add `announce` to the send and wire it**

In `server/src/compass/send.ts`, add after the `AttachTarget` interface:

```ts
/** The customer a send reached, for the agency webhook's `compass.sent`. */
export interface SentCustomer {
  intake: Intake;
  customerApiId: string;
  customerId: string | null;
  status: 'sent' | 'partial';
}
```

In `export interface SendDeps {`, after `noteLostRow?: (detail: string) => void;`, add:

```ts
  /**
   * Told once a send ends sent or partial with a customer reference id, which
   * is the agency webhook's `compass.sent`. It runs after the row is written
   * and it is awaited, and a throw from it is a log line: the lead is in
   * Compass either way, and what the CSR reads must not change because a
   * webhook could not be queued.
   */
  announce?: (sent: SentCustomer) => Promise<void>;
```

In `finish`, after the line `if (!recorded) deps.noteLostRow?.(lostRow);`, add:

```ts
    // The agency webhook hears the customer once there is a reference id to
    // name. A send whose lead answered with none reaches nobody the board
    // could find again, so it says nothing.
    if (deps.announce !== undefined && customerApiId !== '') {
      try {
        await deps.announce({ intake, customerApiId, customerId: rowId(), status });
      } catch (error) {
        console.error(`compass webhook was not queued: ${reason(error)}`);
      }
    }
```

In `server/src/routes/compass.ts`, add to the imports:

```ts
import { emitCompassSent } from '../webhooks/events.js';
```

In the `sendToCompass(...)` call's deps object, after the `noteLostRow: ...` property, add:

```ts
          // The agency webhook's `compass.sent`. Off for an agency with no
          // webhook URL, which is every agency but the ones set by hand.
          announce: async (sent) => {
            await emitCompassSent({
              intake: sent.intake,
              customerApiId: sent.customerApiId,
              customerId: sent.customerId,
            });
          },
```

- [ ] **Step 24: Run them to see them pass**

Run: `cd ~/Projects/Quopilot/server && ./node_modules/.bin/vitest run src/compass/send.test.ts src/routes/compass.test.ts`
Expected: PASS, both whole files.

- [ ] **Step 25: Type-check and run the whole server suite**

Run: `cd ~/Projects/Quopilot/server && ../node_modules/.bin/tsc --noEmit -p tsconfig.json && ./node_modules/.bin/vitest run`
Expected: tsc silent; vitest all green.

- [ ] **Step 26: Commit `compass.sent`**

```bash
cd ~/Projects/Quopilot
git add server/src/compass/send.ts server/src/compass/send.test.ts server/src/routes/compass.ts server/src/routes/compass.test.ts
git commit -m "feat(webhooks): queue compass.sent when a send ends sent or partial

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3.4: Policy check

**Files:**
- Modify: `server/src/compass/client.ts` (constant, type, reader, interface method, implementation)
- Test: `server/src/compass/client.test.ts` (append), `server/src/compass/send.test.ts` (the fake client gains one method)
- Modify: `server/src/webhooks/events.ts` (`PolicyActiveInput`, `emitPolicyActive`)
- Test: `server/src/webhooks/events.test.ts` (append)
- Modify: `server/src/routes/compass.ts` (`async function compassFor` becomes `export async function compassFor`)
- Create: `server/src/webhooks/policy.ts`
- Test: `server/src/webhooks/policy.test.ts`
- Modify: `server/src/index.ts` (import, and one call)

**Interfaces:**
- Consumes: Task 3.1's `listAgencyWebhooks`, `listPolicyCandidates`, `markPolicyReported`, `claimJobRun`, `PolicyCandidate`; Task 3.3's `enqueueAgencyEvent`, `toE164`, `emailOf`, `EnqueueResult`, `PolicyActiveData`; `getIntake` (`server/src/db.ts`); `compassClient`, `CompassClient`, `CompassError` (`server/src/compass/client.ts`); `CompassConfig` (`server/src/config.ts`).
- Produces:
  ```ts
  // server/src/compass/client.ts
  export const ACTIVE_POLICIES_PAGE_MAX = 50;
  export interface CompassPolicy { policyId: string; policyNumber: string; status: string; lineOfBusiness: string; effectiveDate: string | null; expirationDate: string | null }
  export function readPolicy(row: Record<string, unknown>): CompassPolicy;
  // CompassClient gains: activePolicies(customerRef: string, page?: number, limit?: number): Promise<CompassPolicy[]>;

  // server/src/webhooks/events.ts
  export interface PolicyActiveInput { agencyId: string; customerRef: string; policy: CompassPolicy; intake: Intake | null }
  export async function emitPolicyActive(input: PolicyActiveInput): Promise<EnqueueResult>;

  // server/src/routes/compass.ts
  export async function compassFor(agencyId: string): Promise<CompassConfig | null>;

  // server/src/webhooks/policy.ts
  export const POLICY_JOB = 'policy_check';
  export const POLICY_TICK_MS: number;       // 5 min
  export const WINDOW_START_HOUR = 2;
  export const WINDOW_END_HOUR = 6;
  export const LOOKBACK_MS: number;          // 365 days
  export const MAX_CUSTOMERS = 300;
  export const SPACING_MS = 1000;
  export const CANDIDATE_ROWS = 2000;
  export function etWallClock(d: Date): { date: string; hour: number; minute: number };
  export function policyCheckDue(now: Date): string | null;
  export function newestPerCustomer(rows: PolicyCandidate[]): PolicyCandidate[];
  export interface PolicyDeps { now: () => Date; agencies: () => Promise<string[]>; compassFor: (agencyId: string) => Promise<CompassConfig | null>; client: (config: CompassConfig) => Pick<CompassClient, 'activePolicies'>; candidates: (agencyId: string, sinceIso: string, limit: number) => Promise<PolicyCandidate[]>; intake: (agencyId: string, intakeId: string) => Promise<Intake | null>; emit: (input: PolicyActiveInput) => Promise<EnqueueResult>; markReported: (agencyId: string, customerRef: string, atIso: string) => Promise<number>; sleep: (ms: number) => Promise<void> }
  export interface PolicyRun { checked: number; reported: number; errors: number }
  export interface PolicyTickState { lastKey: string | null; running: boolean }
  export interface PolicyTickDeps { now: () => Date; claim: (job: string, runKey: string) => Promise<boolean>; run: () => Promise<PolicyRun> }
  export type PolicyTickOutcome = 'outside' | 'done' | 'busy' | 'lost' | 'ran' | 'failed';
  export async function runPolicyCheck(deps: PolicyDeps): Promise<PolicyRun>;
  export async function policyTick(state: PolicyTickState, deps: PolicyTickDeps): Promise<PolicyTickOutcome>;
  export function livePolicyDeps(): PolicyDeps;
  export function startPolicyCheck(role?: 'csr' | 'web', intervalMs?: number, makeDeps?: () => PolicyTickDeps): NodeJS.Timeout | null;
  ```

- [ ] **Step 1: Write the failing client tests**

In `server/src/compass/client.test.ts`, add `ACTIVE_POLICIES_PAGE_MAX,` to the import from `./client.js`, and append after `describe('getCustomer', ...)`:

```ts
describe('activePolicies', () => {
  /** The shape their schema documents for a Policy. */
  const DOCUMENTED = {
    office_id: OFFICE,
    customer_id: 'customer-uuid',
    policy_id: 'pol-1',
    policy_number: 'GL-2026-77',
    status_id: 'active',
    agent_id: AGENT,
    assigned_to: AGENT,
    line_business_id: 'commercial',
    effective_date: '2026-10-01T00:00:00Z',
    expiration_date: '2027-10-01T00:00:00Z',
  };
  const READ = {
    policyId: 'pol-1',
    policyNumber: 'GL-2026-77',
    status: 'active',
    lineOfBusiness: 'commercial',
    effectiveDate: '2026-10-01T00:00:00Z',
    expirationDate: '2027-10-01T00:00:00Z',
  };

  it('reads page one of a customer by reference id, at their page maximum', async () => {
    reply(loginOk(), { status: 200, json: { page: 1, limit: 50, data: [DOCUMENTED] } });

    const policies = await client().activePolicies('REF-1');

    expect(calls[1]!.url).toBe(
      `${COMPASS_BASE_URL}/customers/REF-1/active-policies?page=1&limit=${ACTIVE_POLICIES_PAGE_MAX}`,
    );
    expect(calls[1]!.method).toBe('GET');
    expect(calls[1]!.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(policies).toEqual([READ]);
  });

  it('reads the camelCase shape their own example answers with', async () => {
    reply(loginOk(), {
      status: 200,
      json: {
        page: 1,
        limit: 50,
        data: [
          {
            id: 'pol-1',
            policyNumber: 'GL-2026-77',
            lob: 'commercial',
            carrier: null,
            effectiveDate: '2026-10-01T00:00:00Z',
            expirationDate: '2027-10-01T00:00:00Z',
            status: 'active',
          },
        ],
      },
    });
    expect(await client().activePolicies('REF-1')).toEqual([READ]);
  });

  it('holds the page to one or more and the size to their maximum', async () => {
    reply(loginOk(), { status: 200, json: { page: 1, limit: 50, data: [] } });
    await client().activePolicies('REF-1', 0, 500);
    expect(calls[1]!.url).toBe(`${COMPASS_BASE_URL}/customers/REF-1/active-policies?page=1&limit=50`);
  });

  it('puts the reference id into the path encoded', async () => {
    reply(loginOk(), { status: 200, json: { page: 1, limit: 50, data: [] } });
    await client().activePolicies('REF/1 x');
    expect(calls[1]!.url).toBe(`${COMPASS_BASE_URL}/customers/REF%2F1%20x/active-policies?page=1&limit=50`);
  });

  it('answers an empty list for a customer with none, and for a body with no data', async () => {
    reply(loginOk(), { status: 200, json: { page: 1, limit: 50, data: [] } }, { status: 200, json: {} });
    const c = client();
    expect(await c.activePolicies('REF-1')).toEqual([]);
    expect(await c.activePolicies('REF-2')).toEqual([]);
  });

  it('throws their refusal for a customer they do not hold', async () => {
    reply(loginOk(), { status: 404, json: { message: 'Customer not found' } });
    const failure = await client()
      .activePolicies('REF-9')
      .catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(CompassError);
    expect((failure as CompassError).status).toBe(404);
    expect((failure as CompassError).message).toBe('Customer not found');
  });

  it('logs the method, the path and the status, and no token', async () => {
    reply(loginOk(), { status: 200, json: { page: 1, limit: 50, data: [] } });
    await client().activePolicies('REF-1');
    expect(logText()).toContain('compass GET /customers/REF-1/active-policies?page=1&limit=50 200');
    expect(logText()).not.toContain(TOKEN);
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd ~/Projects/Quopilot/server && ./node_modules/.bin/vitest run src/compass/client.test.ts`
Expected: FAIL, `client(...).activePolicies is not a function` on the seven new tests.

- [ ] **Step 3: Implement `activePolicies`**

In `server/src/compass/client.ts`, add after `export const UNREADABLE_TOKEN = ...;`:

```ts
/** Their cap on one page of `GET /customers/{id}/active-policies`. */
export const ACTIVE_POLICIES_PAGE_MAX = 50;
```

Add after `export interface UploadTarget { ... }`:

```ts
/**
 * One active policy, in our names.
 *
 * Their schema documents snake_case (`policy_id`, `status_id`,
 * `line_business_id`) and their own example for this endpoint answers
 * camelCase (`id`, `status`, `lob`). Nothing live has answered yet, so
 * `readPolicy` reads the documented name first and the example's second.
 */
export interface CompassPolicy {
  policyId: string;
  policyNumber: string;
  /** The endpoint lists active policies only, so this is a check rather than a filter. */
  status: string;
  /** Their word for the line, such as `auto` or `commercial`. */
  lineOfBusiness: string;
  effectiveDate: string | null;
  expirationDate: string | null;
}
```

In `export interface CompassClient {`, after `getCustomer(id: string): Promise<unknown>;`, add:

```ts
  /**
   * One page of a customer's active policies, newest first, by the short
   * reference id (`customer_api_id`), which is what every
   * `/customers/{id}/...` path takes. The nightly policy check is the one
   * caller and reads page one at their maximum page size.
   */
  activePolicies(customerRef: string, page?: number, limit?: number): Promise<CompassPolicy[]>;
```

Add after `function readString(...) { ... }`:

```ts
/** The documented field, else the one their own example spells differently. */
function either(row: Record<string, unknown>, documented: string, example: string): string {
  const value = readString(row, documented);
  return value !== '' ? value : readString(row, example);
}

export function readPolicy(row: Record<string, unknown>): CompassPolicy {
  const effective = either(row, 'effective_date', 'effectiveDate');
  const expiration = either(row, 'expiration_date', 'expirationDate');
  return {
    policyId: either(row, 'policy_id', 'id'),
    policyNumber: either(row, 'policy_number', 'policyNumber'),
    status: either(row, 'status_id', 'status'),
    lineOfBusiness: either(row, 'line_business_id', 'lob'),
    effectiveDate: effective === '' ? null : effective,
    expirationDate: expiration === '' ? null : expiration,
  };
}
```

In the object `createCompassClient` returns, after the `getCustomer` method, add:

```ts
    async activePolicies(
      customerRef: string,
      page = 1,
      limit = ACTIVE_POLICIES_PAGE_MAX,
    ): Promise<CompassPolicy[]> {
      const at = Math.max(1, Math.trunc(page));
      const size = Math.min(ACTIVE_POLICIES_PAGE_MAX, Math.max(1, Math.trunc(limit)));
      const answer = await authed(
        'GET',
        `/customers/${encodeURIComponent(customerRef)}/active-policies?page=${at}&limit=${size}`,
      );
      const rows = answer.body?.data;
      return (Array.isArray(rows) ? rows : []).filter(isRecord).map(readPolicy);
    },
```

In `server/src/compass/send.test.ts`, add `type CompassPolicy,` to the type import from `./client.js`, and in `const client: CompassClient = {`, after `getCustomer: () => step('getCustomer', {}),`, add:

```ts
  activePolicies: () => step('activePolicies', [] as CompassPolicy[]),
```

- [ ] **Step 4: Run them to see them pass**

Run: `cd ~/Projects/Quopilot/server && ./node_modules/.bin/vitest run src/compass/client.test.ts src/compass/send.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit the client**

```bash
cd ~/Projects/Quopilot
git add server/src/compass/client.ts server/src/compass/client.test.ts server/src/compass/send.test.ts
git commit -m "feat(compass): read a customer's active policies by reference id

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 6: Write the failing `policy.active` event test**

In `server/src/webhooks/events.test.ts`, add `emitPolicyActive,` to the import from `./events.js`, add `import type { CompassPolicy } from '../compass/client.js';` to the imports, and append:

```ts
describe('emitPolicyActive', () => {
  const POLICY: CompassPolicy = {
    policyId: 'pol-1',
    policyNumber: 'GL-2026-77',
    status: 'active',
    lineOfBusiness: 'commercial',
    effectiveDate: '2026-10-01T00:00:00Z',
    expirationDate: '2027-10-01T00:00:00Z',
  };

  it('queues the policy with the client contact from the intake that was sent', async () => {
    const result = await emitPolicyActive({
      agencyId: AGENCY,
      customerRef: 'REF-2026-001234',
      policy: POLICY,
      intake: intake({ legal_name: 'Acme Drywall LLC', phone: '305-555-0100', email: 'owner@acme.com' }),
    });
    expect(result).toBe('queued');
    expect(insert).toHaveBeenCalledWith({
      agencyId: AGENCY,
      event: 'policy.active',
      dedupeKey: `policy.active:${AGENCY}:REF-2026-001234:pol-1`,
      occurredAt: NOW.toISOString(),
      payload: {
        compass_customer_ref: 'REF-2026-001234',
        policy_number: 'GL-2026-77',
        line_business_id: 'commercial',
        effective_date: '2026-10-01T00:00:00Z',
        expiration_date: '2027-10-01T00:00:00Z',
        phone: '+13055550100',
        email: 'owner@acme.com',
        name: 'Acme Drywall LLC',
      },
    });
  });

  it('sends empty contact when the intake is gone', async () => {
    await emitPolicyActive({ agencyId: AGENCY, customerRef: 'REF-1', policy: POLICY, intake: null });
    expect(insert.mock.calls[0]![0].payload).toMatchObject({ phone: null, email: null, name: '' });
  });

  it('keys a policy with no id by its number', async () => {
    await emitPolicyActive({
      agencyId: AGENCY,
      customerRef: 'REF-1',
      policy: { ...POLICY, policyId: '' },
      intake: null,
    });
    expect(insert.mock.calls[0]![0].dedupeKey).toBe(`policy.active:${AGENCY}:REF-1:GL-2026-77`);
  });

  it('queues nothing for an agency with no webhook url', async () => {
    expect(
      await emitPolicyActive({ agencyId: OTHER_AGENCY, customerRef: 'REF-1', policy: POLICY, intake: null }),
    ).toBe('off');
    expect(insert).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 7: Run it to see it fail**

Run: `cd ~/Projects/Quopilot/server && ./node_modules/.bin/vitest run src/webhooks/events.test.ts`
Expected: FAIL, `emitPolicyActive is not a function`.

- [ ] **Step 8: Implement `emitPolicyActive`**

In `server/src/webhooks/events.ts`, add to the imports:

```ts
import type { CompassPolicy } from '../compass/client.js';
```

Append at the end of the file:

```ts
export interface PolicyActiveInput {
  agencyId: string;
  customerRef: string;
  policy: CompassPolicy;
  /** The intake of the customer's newest send, for the contact; null when it was deleted. */
  intake: Intake | null;
}

/** An active policy on a customer Quopilot sent. Keyed per policy, so a second policy on one customer is its own event. */
export async function emitPolicyActive(input: PolicyActiveInput): Promise<EnqueueResult> {
  try {
    const contact = input.intake === null ? null : intakeContact(input.intake);
    const policyKey = input.policy.policyId || input.policy.policyNumber || 'active';
    return await enqueueAgencyEvent(
      input.agencyId,
      'policy.active',
      `policy.active:${input.agencyId}:${input.customerRef}:${policyKey}`,
      {
        compass_customer_ref: input.customerRef,
        policy_number: input.policy.policyNumber,
        line_business_id: input.policy.lineOfBusiness,
        effective_date: input.policy.effectiveDate,
        expiration_date: input.policy.expirationDate,
        phone: toE164(contact?.phone),
        email: emailOf(contact?.email),
        name: contact?.name || input.intake?.clientName || '',
      },
    );
  } catch (error) {
    console.error(`webhook policy.active for ${input.customerRef} was not queued: ${message(error)}`);
    return 'failed';
  }
}
```

- [ ] **Step 9: Run it to see it pass**

Run: `cd ~/Projects/Quopilot/server && ./node_modules/.bin/vitest run src/webhooks/events.test.ts`
Expected: PASS.

- [ ] **Step 10: Write the failing nightly-check tests**

Create `server/src/webhooks/policy.test.ts`:

```ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Intake } from '@quopilot/shared';
import { CompassError, type CompassPolicy } from '../compass/client.js';
import type { CompassConfig } from '../config.js';
import type { PolicyCandidate } from './db.js';
import type { EnqueueResult, PolicyActiveInput } from './events.js';
import {
  CANDIDATE_ROWS,
  LOOKBACK_MS,
  MAX_CUSTOMERS,
  POLICY_JOB,
  SPACING_MS,
  etWallClock,
  policyCheckDue,
  policyTick,
  runPolicyCheck,
  startPolicyCheck,
  type PolicyDeps,
  type PolicyRun,
  type PolicyTickState,
} from './policy.js';

/**
 * The nightly check: when it runs (the Eastern wall clock, both DST nights
 * included), who runs it (one machine a night), and what it asks Compass
 * (each customer once, one a second, 300 at most, and nothing for an agency
 * with no webhook).
 */

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('the Eastern clock', () => {
  it('reads an October night in daylight time', () => {
    expect(etWallClock(new Date('2026-10-08T06:00:00Z'))).toEqual({ date: '2026-10-08', hour: 2, minute: 0 });
    expect(policyCheckDue(new Date('2026-10-08T05:59:00Z'))).toBeNull();
    expect(policyCheckDue(new Date('2026-10-08T06:00:00Z'))).toBe('2026-10-08');
    expect(policyCheckDue(new Date('2026-10-08T09:59:00Z'))).toBe('2026-10-08');
    expect(policyCheckDue(new Date('2026-10-08T10:00:00Z'))).toBeNull();
  });

  it('reads a December night in standard time', () => {
    expect(policyCheckDue(new Date('2026-12-01T06:59:00Z'))).toBeNull();
    expect(policyCheckDue(new Date('2026-12-01T07:00:00Z'))).toBe('2026-12-01');
  });

  it('keeps the Eastern date when UTC has already turned over', () => {
    expect(etWallClock(new Date('2026-10-09T03:30:00Z'))).toEqual({ date: '2026-10-08', hour: 23, minute: 30 });
    expect(policyCheckDue(new Date('2026-10-09T03:30:00Z'))).toBeNull();
  });

  it('waits through the repeated 01:00 hour on 2026-11-01 and runs at 02:00 standard time', () => {
    expect(policyCheckDue(new Date('2026-11-01T05:30:00Z'))).toBeNull();
    expect(policyCheckDue(new Date('2026-11-01T06:30:00Z'))).toBeNull();
    expect(etWallClock(new Date('2026-11-01T07:00:00Z'))).toEqual({ date: '2026-11-01', hour: 2, minute: 0 });
    expect(policyCheckDue(new Date('2026-11-01T07:00:00Z'))).toBe('2026-11-01');
  });

  it('runs at 03:00 on 2027-03-14, the night 02:00 does not exist', () => {
    expect(policyCheckDue(new Date('2027-03-14T06:59:00Z'))).toBeNull();
    expect(etWallClock(new Date('2027-03-14T07:00:00Z'))).toEqual({ date: '2027-03-14', hour: 3, minute: 0 });
    expect(policyCheckDue(new Date('2027-03-14T07:00:00Z'))).toBe('2027-03-14');
  });
});

const AGENCY = '22222222-2222-4222-8222-222222222222';
const CONFIG: CompassConfig = { companyId: 'company', apiKey: 'key', campaignId: 'campaign', agencyId: AGENCY };
const NOW = new Date('2026-10-08T06:05:00.000Z');
const ACTIVE: CompassPolicy = {
  policyId: 'pol-1',
  policyNumber: 'GL-2026-77',
  status: 'active',
  lineOfBusiness: 'commercial',
  effectiveDate: '2026-10-01T00:00:00Z',
  expirationDate: '2027-10-01T00:00:00Z',
};

const candidate = (ref: string, intakeId = `intake-${ref}`): PolicyCandidate => ({
  intakeId,
  customerApiId: ref,
  customerId: null,
  createdAt: '2026-09-10T15:00:00+00:00',
});

const intakeFor = (id: string): Intake => ({
  id,
  agencyId: AGENCY,
  createdBy: 'csr',
  clientName: `Client of ${id}`,
  businessType: '',
  lines: ['gl'],
  status: 'completed',
  form: null,
  transcript: [],
});

let agencies: string[];
let rows: PolicyCandidate[];
let answers: Record<string, CompassPolicy[] | Error>;
const activePolicies = vi.fn<(customerRef: string, page?: number, limit?: number) => Promise<CompassPolicy[]>>();
const candidates = vi.fn<(agencyId: string, sinceIso: string, limit: number) => Promise<PolicyCandidate[]>>();
const intake = vi.fn<(agencyId: string, intakeId: string) => Promise<Intake | null>>();
const emit = vi.fn<(input: PolicyActiveInput) => Promise<EnqueueResult>>();
const markReported = vi.fn<(agencyId: string, customerRef: string, atIso: string) => Promise<number>>();
const sleep = vi.fn<(ms: number) => Promise<void>>();
const compassFor = vi.fn<(agencyId: string) => Promise<CompassConfig | null>>();

const deps = (): PolicyDeps => ({
  now: () => NOW,
  agencies: async () => agencies,
  compassFor: (id) => compassFor(id),
  client: () => ({ activePolicies: (ref, page, limit) => activePolicies(ref, page, limit) }),
  candidates: (a, s, l) => candidates(a, s, l),
  intake: (a, i) => intake(a, i),
  emit: (input) => emit(input),
  markReported: (a, r, at) => markReported(a, r, at),
  sleep: (ms) => sleep(ms),
});

describe('runPolicyCheck', () => {
  beforeEach(() => {
    agencies = [AGENCY];
    rows = [candidate('REF-1')];
    answers = { 'REF-1': [ACTIVE] };
    activePolicies.mockReset();
    activePolicies.mockImplementation(async (ref) => {
      const answer = answers[ref] ?? [];
      if (answer instanceof Error) throw answer;
      return answer;
    });
    candidates.mockReset();
    candidates.mockImplementation(async () => rows);
    intake.mockReset();
    intake.mockImplementation(async (_agency, id) => intakeFor(id));
    emit.mockReset();
    emit.mockResolvedValue('queued');
    markReported.mockReset();
    markReported.mockResolvedValue(1);
    sleep.mockReset();
    sleep.mockResolvedValue(undefined);
    compassFor.mockReset();
    compassFor.mockResolvedValue(CONFIG);
  });

  it('asks once per customer, from its newest send, and reports the first active policy', async () => {
    rows = [candidate('REF-1', 'intake-new'), candidate('REF-1', 'intake-old'), candidate('REF-2')];
    answers = { 'REF-1': [ACTIVE], 'REF-2': [] };
    const run = await runPolicyCheck(deps());
    expect(activePolicies.mock.calls.map(([ref]) => ref)).toEqual(['REF-1', 'REF-2']);
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith({
      agencyId: AGENCY,
      customerRef: 'REF-1',
      policy: ACTIVE,
      intake: intakeFor('intake-new'),
    });
    expect(markReported).toHaveBeenCalledWith(AGENCY, 'REF-1', NOW.toISOString());
    expect(run).toEqual({ checked: 2, reported: 1, errors: 0 });
  });

  it('asks for the sends of the last 365 days', async () => {
    await runPolicyCheck(deps());
    expect(candidates).toHaveBeenCalledWith(
      AGENCY,
      new Date(NOW.getTime() - LOOKBACK_MS).toISOString(),
      CANDIDATE_ROWS,
    );
  });

  it('reports nothing for a policy that is not active', async () => {
    answers = { 'REF-1': [{ ...ACTIVE, status: 'cancelled' }] };
    await runPolicyCheck(deps());
    expect(emit).not.toHaveBeenCalled();
    expect(markReported).not.toHaveBeenCalled();
  });

  it('takes a policy with no status as active, since the endpoint lists only active ones', async () => {
    answers = { 'REF-1': [{ ...ACTIVE, status: '' }] };
    await runPolicyCheck(deps());
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it('logs and skips a customer Compass refuses, and asks the next', async () => {
    rows = [candidate('REF-1'), candidate('REF-2')];
    answers = { 'REF-1': new CompassError(404, 'Customer not found'), 'REF-2': [ACTIVE] };
    const run = await runPolicyCheck(deps());
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit.mock.calls[0]![0].customerRef).toBe('REF-2');
    expect(run).toEqual({ checked: 2, reported: 1, errors: 1 });
    expect(console.error).toHaveBeenCalledWith('policy check skipped REF-1: Compass answered 404');
  });

  it('waits a second between customers', async () => {
    rows = [candidate('REF-1'), candidate('REF-2'), candidate('REF-3')];
    await runPolicyCheck(deps());
    expect(sleep.mock.calls).toEqual([[SPACING_MS], [SPACING_MS]]);
  });

  it('stops after 300 customers a night', async () => {
    rows = Array.from({ length: MAX_CUSTOMERS + 5 }, (_, i) => candidate(`REF-${i}`));
    answers = {};
    const run = await runPolicyCheck(deps());
    expect(activePolicies).toHaveBeenCalledTimes(MAX_CUSTOMERS);
    expect(run.checked).toBe(MAX_CUSTOMERS);
  });

  it.each(['failed', 'off'] as const)('leaves the customer unreported when the event was %s', async (result) => {
    emit.mockResolvedValue(result);
    const run = await runPolicyCheck(deps());
    expect(markReported).not.toHaveBeenCalled();
    expect(run.reported).toBe(0);
  });

  it('stamps a customer whose event was already queued, without counting it again', async () => {
    emit.mockResolvedValue('duplicate');
    const run = await runPolicyCheck(deps());
    expect(markReported).toHaveBeenCalledTimes(1);
    expect(run.reported).toBe(0);
  });

  it('asks Compass nothing when no agency has a webhook url', async () => {
    agencies = [];
    const run = await runPolicyCheck(deps());
    expect(compassFor).not.toHaveBeenCalled();
    expect(activePolicies).not.toHaveBeenCalled();
    expect(run).toEqual({ checked: 0, reported: 0, errors: 0 });
  });

  it('skips an agency that is not connected to Agency Compass', async () => {
    compassFor.mockResolvedValue(null);
    await runPolicyCheck(deps());
    expect(candidates).not.toHaveBeenCalled();
    expect(activePolicies).not.toHaveBeenCalled();
  });
});

describe('policyTick', () => {
  const RAN: PolicyRun = { checked: 1, reported: 1, errors: 0 };
  const claim = vi.fn<(job: string, runKey: string) => Promise<boolean>>();
  const run = vi.fn<() => Promise<PolicyRun>>();
  const state = (): PolicyTickState => ({ lastKey: null, running: false });
  const at = (iso: string) => ({
    now: () => new Date(iso),
    claim: (job: string, key: string) => claim(job, key),
    run: () => run(),
  });

  beforeEach(() => {
    claim.mockReset();
    claim.mockResolvedValue(true);
    run.mockReset();
    run.mockResolvedValue(RAN);
  });

  it('does nothing outside 02:00 to 06:00 Eastern', async () => {
    expect(await policyTick(state(), at('2026-10-08T15:00:00Z'))).toBe('outside');
    expect(claim).not.toHaveBeenCalled();
  });

  it('claims the night by its Eastern date, runs once, and stays quiet for the rest of it', async () => {
    const s = state();
    expect(await policyTick(s, at('2026-10-08T06:05:00Z'))).toBe('ran');
    expect(claim).toHaveBeenCalledWith(POLICY_JOB, '2026-10-08');
    expect(await policyTick(s, at('2026-10-08T06:10:00Z'))).toBe('done');
    expect(claim).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('runs nothing when another machine claimed the night', async () => {
    claim.mockResolvedValue(false);
    const s = state();
    expect(await policyTick(s, at('2026-10-08T06:05:00Z'))).toBe('lost');
    expect(run).not.toHaveBeenCalled();
    expect(await policyTick(s, at('2026-10-08T06:10:00Z'))).toBe('done');
  });

  it('tries the claim again on the next tick when it could not be made', async () => {
    claim.mockRejectedValueOnce(new Error('claimJobRun failed: connection reset'));
    const s = state();
    expect(await policyTick(s, at('2026-10-08T06:05:00Z'))).toBe('failed');
    expect(await policyTick(s, at('2026-10-08T06:10:00Z'))).toBe('ran');
    expect(claim).toHaveBeenCalledTimes(2);
  });

  it('claims the next night again', async () => {
    const s = state();
    await policyTick(s, at('2026-10-08T06:05:00Z'));
    expect(await policyTick(s, at('2026-10-09T06:05:00Z'))).toBe('ran');
    expect(claim).toHaveBeenLastCalledWith(POLICY_JOB, '2026-10-09');
  });
});

describe('startPolicyCheck', () => {
  it('runs nothing under the web role', () => {
    expect(startPolicyCheck('web', 10)).toBeNull();
  });
});
```

- [ ] **Step 11: Run it to see it fail**

Run: `cd ~/Projects/Quopilot/server && ./node_modules/.bin/vitest run src/webhooks/policy.test.ts`
Expected: FAIL, `Failed to resolve import "./policy.js"`.

- [ ] **Step 12: Export `compassFor`**

In `server/src/routes/compass.ts`, change:

```ts
async function compassFor(agencyId: string): Promise<CompassConfig | null> {
```

to:

```ts
export async function compassFor(agencyId: string): Promise<CompassConfig | null> {
```

- [ ] **Step 13: Implement the nightly check**

Create `server/src/webhooks/policy.ts`:

```ts
/**
 * The nightly Agency Compass policy check, and the clock that runs it.
 *
 * Compass has no event for a quote becoming a policy and no list to read one
 * from. What it does answer is a customer's active policies by reference id,
 * and Quopilot holds that id for every customer it sent. So once a night,
 * between 02:00 and 06:00 Eastern, the API role asks about each customer that
 * an agency with a webhook sent in the last 365 days and has not reported,
 * and the first active policy it sees is that agency's `policy.active`.
 *
 * Bounded on purpose: one request a second, 300 customers a night at most,
 * and one machine a night, decided by an insert into `job_runs` the way
 * `problem_digests` decides who mails the digest. A refusal from Compass for
 * one customer is that customer's log line, and the next one is asked.
 *
 * The window is read off the Eastern wall clock, so the spring night whose
 * 02:00 does not exist runs at 03:00, and the autumn night whose 01:00
 * happens twice still runs once: the run key is the Eastern date.
 */

import type { Intake } from '@quopilot/shared';
import { CompassError, compassClient, type CompassClient, type CompassPolicy } from '../compass/client.js';
import { cfg, type CompassConfig } from '../config.js';
import { getIntake } from '../db.js';
import { compassFor } from '../routes/compass.js';
import {
  claimJobRun,
  listAgencyWebhooks,
  listPolicyCandidates,
  markPolicyReported,
  type PolicyCandidate,
} from './db.js';
import { emitPolicyActive, type EnqueueResult, type PolicyActiveInput } from './events.js';

export const POLICY_JOB = 'policy_check';
export const POLICY_TICK_MS = 5 * 60_000;
export const WINDOW_START_HOUR = 2;
export const WINDOW_END_HOUR = 6;
export const LOOKBACK_MS = 365 * 24 * 60 * 60_000;
export const MAX_CUSTOMERS = 300;
export const SPACING_MS = 1000;
/** Rows read per agency; several rows per customer is normal (a checkpoint, a final row, resends). */
export const CANDIDATE_ROWS = 2000;

const ET = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** The Eastern date and wall-clock time of an instant. */
export function etWallClock(d: Date): { date: string; hour: number; minute: number } {
  const parts: Record<string, string> = {};
  for (const part of ET.formatToParts(d)) parts[part.type] = part.value;
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    hour: Number(parts.hour),
    minute: Number(parts.minute),
  };
}

/** The Eastern date to run for, when `now` is inside the window, else null. */
export function policyCheckDue(now: Date): string | null {
  const et = etWallClock(now);
  return et.hour >= WINDOW_START_HOUR && et.hour < WINDOW_END_HOUR ? et.date : null;
}

/** The first row per customer, which is its newest send because the rows come newest first. */
export function newestPerCustomer(rows: PolicyCandidate[]): PolicyCandidate[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    if (seen.has(row.customerApiId)) return false;
    seen.add(row.customerApiId);
    return true;
  });
}

export interface PolicyDeps {
  now: () => Date;
  /** Agencies with a webhook URL. An agency without one is never asked about. */
  agencies: () => Promise<string[]>;
  compassFor: (agencyId: string) => Promise<CompassConfig | null>;
  client: (config: CompassConfig) => Pick<CompassClient, 'activePolicies'>;
  candidates: (agencyId: string, sinceIso: string, limit: number) => Promise<PolicyCandidate[]>;
  intake: (agencyId: string, intakeId: string) => Promise<Intake | null>;
  emit: (input: PolicyActiveInput) => Promise<EnqueueResult>;
  markReported: (agencyId: string, customerRef: string, atIso: string) => Promise<number>;
  sleep: (ms: number) => Promise<void>;
}

export interface PolicyRun {
  checked: number;
  reported: number;
  errors: number;
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The endpoint lists active policies only; a missing status is taken at its word. */
const isActive = (policy: CompassPolicy): boolean =>
  policy.status === '' || policy.status.toLowerCase() === 'active';

/** One agency's client and customers, or null when it is not connected to Compass. */
async function agencyWork(
  deps: PolicyDeps,
  agencyId: string,
  sinceIso: string,
): Promise<{ client: Pick<CompassClient, 'activePolicies'>; customers: PolicyCandidate[] } | null> {
  const config = await deps.compassFor(agencyId);
  if (config === null) {
    console.log(`policy check: agency ${agencyId} is not connected to Agency Compass`);
    return null;
  }
  const rows = await deps.candidates(agencyId, sinceIso, CANDIDATE_ROWS);
  return { client: deps.client(config), customers: newestPerCustomer(rows) };
}

/**
 * One night's pass. A customer is stamped once its event is queued (or was
 * already), so a night that queues nothing for it asks again tomorrow.
 */
export async function runPolicyCheck(deps: PolicyDeps): Promise<PolicyRun> {
  const run: PolicyRun = { checked: 0, reported: 0, errors: 0 };
  const since = new Date(deps.now().getTime() - LOOKBACK_MS).toISOString();
  for (const agencyId of await deps.agencies()) {
    if (run.checked >= MAX_CUSTOMERS) break;
    const work = await agencyWork(deps, agencyId, since).catch((error: unknown) => {
      run.errors += 1;
      console.error(`policy check could not read agency ${agencyId}: ${message(error)}`);
      return null;
    });
    if (work === null) continue;
    for (const customer of work.customers) {
      if (run.checked >= MAX_CUSTOMERS) break;
      if (run.checked > 0) await deps.sleep(SPACING_MS);
      run.checked += 1;
      try {
        const policies = await work.client.activePolicies(customer.customerApiId);
        const policy = policies.find(isActive);
        if (policy === undefined) continue;
        const intake = await deps.intake(agencyId, customer.intakeId);
        const queued = await deps.emit({ agencyId, customerRef: customer.customerApiId, policy, intake });
        if (queued !== 'queued' && queued !== 'duplicate') continue;
        await deps.markReported(agencyId, customer.customerApiId, deps.now().toISOString());
        if (queued === 'queued') run.reported += 1;
      } catch (error) {
        run.errors += 1;
        const why = error instanceof CompassError ? `Compass answered ${error.status}` : message(error);
        console.error(`policy check skipped ${customer.customerApiId}: ${why}`);
      }
    }
  }
  return run;
}

export interface PolicyTickState {
  lastKey: string | null;
  running: boolean;
}

export interface PolicyTickDeps {
  now: () => Date;
  claim: (job: string, runKey: string) => Promise<boolean>;
  run: () => Promise<PolicyRun>;
}

export type PolicyTickOutcome = 'outside' | 'done' | 'busy' | 'lost' | 'ran' | 'failed';

/**
 * One tick. Inside the window, the first tick of an Eastern date claims it;
 * the machine whose claim lands runs, and every later tick that night on
 * either machine does nothing. A claim that could not be made at all is
 * tried again next tick; a run that failed after its claim is not.
 */
export async function policyTick(state: PolicyTickState, deps: PolicyTickDeps): Promise<PolicyTickOutcome> {
  const key = policyCheckDue(deps.now());
  if (key === null) return 'outside';
  if (key === state.lastKey) return 'done';
  if (state.running) return 'busy';
  state.running = true;
  try {
    const won = await deps.claim(POLICY_JOB, key);
    state.lastKey = key;
    if (!won) return 'lost';
    const result = await deps.run();
    console.log(
      `policy check ${key}: ${result.checked} checked, ${result.reported} reported, ${result.errors} skipped`,
    );
    return 'ran';
  } catch (error) {
    console.error(`policy check ${key} failed: ${message(error)}`);
    return 'failed';
  } finally {
    state.running = false;
  }
}

export function livePolicyDeps(): PolicyDeps {
  return {
    now: () => new Date(),
    agencies: async () =>
      (await listAgencyWebhooks()).filter((agency) => agency.url !== null).map((agency) => agency.id),
    compassFor,
    client: (config) => compassClient(config),
    candidates: listPolicyCandidates,
    intake: getIntake,
    emit: emitPolicyActive,
    markReported: markPolicyReported,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
}

/** API role only; every five minutes, which inside a four hour window starts a night within five. */
export function startPolicyCheck(
  role: 'csr' | 'web' = cfg.role,
  intervalMs: number = POLICY_TICK_MS,
  makeDeps: () => PolicyTickDeps = () => ({
    now: () => new Date(),
    claim: claimJobRun,
    run: () => runPolicyCheck(livePolicyDeps()),
  }),
): NodeJS.Timeout | null {
  if (role !== 'csr') return null;
  const state: PolicyTickState = { lastKey: null, running: false };
  const timer = setInterval(() => {
    void policyTick(state, makeDeps());
  }, intervalMs);
  timer.unref();
  return timer;
}
```

- [ ] **Step 14: Run it to see it pass**

Run: `cd ~/Projects/Quopilot/server && ./node_modules/.bin/vitest run src/webhooks/policy.test.ts`
Expected: PASS.

- [ ] **Step 15: Start the check with the server**

In `server/src/index.ts`, add after `import { startWebhookDelivery } from './webhooks/deliver.js';`:

```ts
import { startPolicyCheck } from './webhooks/policy.js';
```

After the `startWebhookDelivery();` line, add:

```ts
  // And the nightly Agency Compass policy check, 02:00 to 06:00 Eastern, one
  // machine a night. It asks only about agencies with a webhook URL.
  startPolicyCheck();
```

- [ ] **Step 16: Type-check and run the whole server suite**

Run: `cd ~/Projects/Quopilot/server && ../node_modules/.bin/tsc --noEmit -p tsconfig.json && ./node_modules/.bin/vitest run`
Expected: tsc silent; vitest all green.

- [ ] **Step 17: Commit the check**

```bash
cd ~/Projects/Quopilot
git add server/src/webhooks/events.ts server/src/webhooks/events.test.ts server/src/webhooks/policy.ts server/src/webhooks/policy.test.ts server/src/routes/compass.ts server/src/index.ts
git commit -m "feat(webhooks): nightly policy.active check at 02:00 Eastern

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3.5: Setup and deploy

**Files:**
- Create: `server/scripts/agency-cli.ts`
- Test: `server/scripts/agency-cli.test.ts`
- Modify: `server/package.json` (one script)
- Modify: `docs/runbook.md` (new section above `## What the window opens`)

**Interfaces:**
- Consumes: Task 3.1's `readAgencyWebhook`, `writeAgencyWebhook`, `listAgencyWebhooks`, `requeueFailedDeliveries`, `sealText`; `Refusal`, `resolveAgency`, `Agency` from `server/scripts/agency.ts`; `cfg.compassEncKey`, `cfg.nodeEnv`.
- Produces:
  - `pnpm agency list`, `pnpm agency webhook set --agency <name or id> --url <https url> [--replace]`, `pnpm agency webhook show|clear|retry --agency <name or id>`. Part 6.3 (Wizard B, stage 5) runs `list` and `set`.
  - In `server/scripts/agency-cli.ts`:
    ```ts
    export const RETRY_WINDOW_MS: number;   // 7 days
    export interface Outside { encKey: () => Buffer | null; secret: () => string; now: () => Date }
    export function takeFlags(argv: string[]): { words: string[]; flags: Map<string, string | true> };
    export function checkUrl(raw: string): string;
    export async function list(): Promise<void>;
    export async function show(agency: Agency): Promise<void>;
    export async function set(agency: Agency, flags: Map<string, string | true>, outside?: Outside): Promise<string>;
    export async function clear(agency: Agency): Promise<void>;
    export async function retry(agency: Agency, outside?: Outside): Promise<number>;
    ```
  - The deploy, run as Part 6.4 Step 1.

- [ ] **Step 1: Write the failing CLI tests**

Create `server/scripts/agency-cli.test.ts`:

```ts
/**
 * `pnpm agency`: what `set` stores and prints, what it refuses, and the other
 * three commands' one write each. The storage helpers are stubs, so nothing
 * here touches a database, and the key and the secret are injected.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openText } from '../src/compass/secrets.js';
import type { AgencyHookRow, AgencyWebhook } from '../src/webhooks/db.js';
import { Refusal, type Agency } from './agency.js';

const readAgencyWebhook = vi.fn<(agencyId: string) => Promise<AgencyWebhook>>();
const writeAgencyWebhook =
  vi.fn<(agencyId: string, value: { url: string; secretEnc: string } | null) => Promise<void>>();
const listAgencyWebhooks = vi.fn<() => Promise<AgencyHookRow[]>>();
const requeueFailedDeliveries = vi.fn<(agencyId: string, sinceIso: string, nowIso: string) => Promise<number>>();
vi.mock('../src/webhooks/db.js', () => ({
  readAgencyWebhook: (id: string) => readAgencyWebhook(id),
  writeAgencyWebhook: (id: string, value: { url: string; secretEnc: string } | null) =>
    writeAgencyWebhook(id, value),
  listAgencyWebhooks: () => listAgencyWebhooks(),
  requeueFailedDeliveries: (a: string, s: string, n: string) => requeueFailedDeliveries(a, s, n),
}));

const { RETRY_WINDOW_MS, checkUrl, clear, list, retry, set, show, takeFlags } = await import('./agency-cli.js');

const COVERAGE: Agency = { id: '7f2b9c14-3a55-4d2e-9b41-6c8e0d5a1f37', name: 'Coverage Insurance Agency', branding: null };
const HOOK = 'https://board.mycoverageins.com/api/inbound/quopilot';
const KEY = Buffer.alloc(32, 7);
const SECRET = 'secret-under-test-0123456789abcdefghijklmn';
const NOW = new Date('2026-10-08T17:00:00.000Z');
const outside = (key: Buffer | null = KEY) => ({ encKey: () => key, secret: () => SECRET, now: () => NOW });
const flags = (entries: Record<string, string | true>): Map<string, string | true> =>
  new Map(Object.entries(entries));

let out: string[] = [];

beforeEach(() => {
  for (const stub of [readAgencyWebhook, writeAgencyWebhook, listAgencyWebhooks, requeueFailedDeliveries]) {
    stub.mockReset();
  }
  readAgencyWebhook.mockResolvedValue({ url: null, secretEnc: null });
  writeAgencyWebhook.mockResolvedValue(undefined);
  out = [];
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    out.push(args.map((a) => String(a)).join(' '));
  });
});

describe('takeFlags', () => {
  it('reads the command words and the flags', () => {
    const { words, flags: taken } = takeFlags(['webhook', 'set', '--agency', 'Coverage', '--url', HOOK, '--replace']);
    expect(words).toEqual(['webhook', 'set']);
    expect(taken).toEqual(new Map<string, string | true>([['--agency', 'Coverage'], ['--url', HOOK], ['--replace', true]]));
  });

  it('refuses a flag it does not know', () => {
    expect(() => takeFlags(['webhook', 'set', '--force'])).toThrow(Refusal);
  });

  it('refuses a value flag with nothing after it', () => {
    expect(() => takeFlags(['webhook', 'set', '--url'])).toThrow('--url needs a value.');
  });
});

describe('checkUrl', () => {
  it('takes an https URL', () => {
    expect(checkUrl(` ${HOOK} `)).toBe(HOOK);
  });

  it.each([
    ['http://board.mycoverageins.com/api/inbound/quopilot', 'must start with https://'],
    ['https://user:pass@board.mycoverageins.com/hook', 'must not carry a user name or password'],
    ['https://board.mycoverageins.com/hook#x', 'must not carry a #fragment'],
    ['board.mycoverageins.com/hook', 'is not a URL'],
  ])('refuses %s', (raw, why) => {
    expect(() => checkUrl(raw)).toThrow(why);
  });
});

describe('set', () => {
  it('stores the URL and a sealed secret, and prints the secret once', async () => {
    const secret = await set(COVERAGE, flags({ '--url': HOOK }), outside());
    expect(secret).toBe(SECRET);
    expect(writeAgencyWebhook).toHaveBeenCalledTimes(1);
    const [id, value] = writeAgencyWebhook.mock.calls[0]!;
    expect(id).toBe(COVERAGE.id);
    expect(value!.url).toBe(HOOK);
    expect(value!.secretEnc).not.toContain(SECRET);
    expect(openText(value!.secretEnc, KEY)).toBe(SECRET);
    const printed = out.join('\n');
    expect(printed.split(SECRET)).toHaveLength(2);
    expect(printed).toContain(HOOK);
  });

  it('refuses without COMPASS_ENC_KEY, and stores nothing', async () => {
    await expect(set(COVERAGE, flags({ '--url': HOOK }), outside(null))).rejects.toThrow('COMPASS_ENC_KEY');
    expect(writeAgencyWebhook).not.toHaveBeenCalled();
  });

  it('refuses without --url, and stores nothing', async () => {
    await expect(set(COVERAGE, flags({}), outside())).rejects.toThrow('--url is required');
    expect(writeAgencyWebhook).not.toHaveBeenCalled();
  });

  it('refuses to replace a URL without --replace, and stores nothing', async () => {
    readAgencyWebhook.mockResolvedValue({ url: 'https://old.example.com/hook', secretEnc: 'v1.a.b.c' });
    await expect(set(COVERAGE, flags({ '--url': HOOK }), outside())).rejects.toThrow('--replace');
    expect(writeAgencyWebhook).not.toHaveBeenCalled();
  });

  it('replaces the URL and the secret with --replace', async () => {
    readAgencyWebhook.mockResolvedValue({ url: 'https://old.example.com/hook', secretEnc: 'v1.a.b.c' });
    await set(COVERAGE, flags({ '--url': HOOK, '--replace': true }), outside());
    expect(writeAgencyWebhook.mock.calls[0]![1]!.url).toBe(HOOK);
  });
});

describe('show, clear, retry and list', () => {
  it('shows where an agency sends, or that it sends nothing', async () => {
    readAgencyWebhook.mockResolvedValueOnce({ url: HOOK, secretEnc: 'v1.a.b.c' });
    await show(COVERAGE);
    readAgencyWebhook.mockResolvedValueOnce({ url: null, secretEnc: null });
    await show(COVERAGE);
    expect(out).toEqual([
      `Coverage Insurance Agency sends its events to ${HOOK}, with a secret stored.`,
      'Coverage Insurance Agency sends no webhooks.',
    ]);
  });

  it('clears both columns', async () => {
    await clear(COVERAGE);
    expect(writeAgencyWebhook).toHaveBeenCalledWith(COVERAGE.id, null);
  });

  it('queues again what gave up in the last seven days, for that agency only', async () => {
    requeueFailedDeliveries.mockResolvedValue(3);
    expect(await retry(COVERAGE, outside())).toBe(3);
    expect(requeueFailedDeliveries).toHaveBeenCalledWith(
      COVERAGE.id,
      new Date(NOW.getTime() - RETRY_WINDOW_MS).toISOString(),
      NOW.toISOString(),
    );
    expect(out.join('\n')).toContain('Queued 3 deliveries');
  });

  it('lists every agency with its webhook or off', async () => {
    listAgencyWebhooks.mockResolvedValue([
      { id: 'a1', name: 'Beacon Risk', url: null },
      { id: COVERAGE.id, name: COVERAGE.name, url: HOOK },
    ]);
    await list();
    expect(out).toEqual([
      'Beacon Risk  (a1)  webhook: off',
      `Coverage Insurance Agency  (${COVERAGE.id})  webhook: ${HOOK}`,
    ]);
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd ~/Projects/Quopilot/server && ./node_modules/.bin/vitest run scripts/agency-cli.test.ts`
Expected: FAIL, `Failed to resolve import "./agency-cli.js"`.

- [ ] **Step 3: Implement the CLI**

Create `server/scripts/agency-cli.ts`:

```ts
/**
 * An agency's outbound webhook, set by hand, and the agency list to pick one
 * from.
 *
 *   pnpm agency list
 *   pnpm agency webhook show  --agency "<name or id>"
 *   pnpm agency webhook set   --agency "<name or id>" --url https://board.example.com/api/inbound/quopilot [--replace]
 *   pnpm agency webhook clear --agency "<name or id>"
 *   pnpm agency webhook retry --agency "<name or id>"
 *
 * `set` makes a new secret, stores it sealed under COMPASS_ENC_KEY beside the
 * URL, and prints it once: the only copy anyone can read is the one that goes
 * onto the receiving end. `--replace` is required to point an agency that
 * already has a URL somewhere else, because it issues a new secret and the
 * old one stops working at once. `clear` is the off switch, with no deploy.
 * `retry` queues again what gave up in the last seven days.
 *
 * `scripts/agency.ts` is the agency resolver `pnpm compass` and `pnpm consent`
 * share; this file is the `pnpm agency` command and uses it.
 */

import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { sealText } from '../src/compass/secrets.js';
import { cfg } from '../src/config.js';
import {
  listAgencyWebhooks,
  readAgencyWebhook,
  requeueFailedDeliveries,
  writeAgencyWebhook,
} from '../src/webhooks/db.js';
import { Refusal, resolveAgency, type Agency } from './agency.js';

const USAGE = [
  'usage:',
  '  pnpm agency list',
  '  pnpm agency webhook show  --agency "<name or id>"',
  '  pnpm agency webhook set   --agency "<name or id>" --url <https url> [--replace]',
  '  pnpm agency webhook clear --agency "<name or id>"',
  '  pnpm agency webhook retry --agency "<name or id>"',
].join('\n');

const CALLER = {
  noAgencies: 'No agencies in the database, so there is nothing to point a webhook at.',
  example: (name: string): string => `pnpm agency webhook show --agency "${name}"`,
};

const VALUE_FLAGS = new Set(['--agency', '--url']);
const BARE_FLAGS = new Set(['--replace']);
const COMMANDS = ['list', 'webhook show', 'webhook set', 'webhook clear', 'webhook retry'];

export const RETRY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** What `set` and `retry` reach outside the process. Injected so the test holds the key and the secret. */
export interface Outside {
  encKey: () => Buffer | null;
  secret: () => string;
  now: () => Date;
}

const LIVE: Outside = {
  encKey: () => cfg.compassEncKey,
  secret: () => randomBytes(32).toString('base64url'),
  now: () => new Date(),
};

export function takeFlags(argv: string[]): { words: string[]; flags: Map<string, string | true> } {
  const flags = new Map<string, string | true>();
  const words: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]!;
    if (token === '--help' || token === '-h') return { words: ['--help'], flags };
    if (BARE_FLAGS.has(token)) {
      flags.set(token, true);
      continue;
    }
    if (VALUE_FLAGS.has(token)) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) throw new Refusal(`${token} needs a value.\n${USAGE}`);
      flags.set(token, value);
      i += 1;
      continue;
    }
    if (token.startsWith('-')) throw new Refusal(`Unknown flag ${token}.\n${USAGE}`);
    words.push(token);
  }
  return { words, flags };
}

function need(flags: Map<string, string | true>, name: string): string {
  const value = flags.get(name);
  if (typeof value !== 'string') throw new Refusal(`${name} is required. Nothing was changed.\n${USAGE}`);
  return value;
}

/**
 * The URL as it will be stored, or a refusal. HTTPS only, because the secret
 * rides in its Authorization header, and the database refuses anything else
 * anyway (`agencies_webhook_https`).
 */
export function checkUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Refusal(`--url is not a URL: ${raw}. Nothing was changed.`);
  }
  if (url.protocol !== 'https:') {
    throw new Refusal('--url must start with https://, because the secret rides in its Authorization header. Nothing was changed.');
  }
  if (url.username !== '' || url.password !== '') {
    throw new Refusal('--url must not carry a user name or password. Nothing was changed.');
  }
  if (url.hash !== '') throw new Refusal('--url must not carry a #fragment. Nothing was changed.');
  return url.toString();
}

export async function list(): Promise<void> {
  const rows = await listAgencyWebhooks();
  if (rows.length === 0) {
    console.log('No agencies in the database.');
    return;
  }
  for (const row of rows) console.log(`${row.name}  (${row.id})  webhook: ${row.url ?? 'off'}`);
}

export async function show(agency: Agency): Promise<void> {
  const hook = await readAgencyWebhook(agency.id);
  if (hook.url === null) {
    console.log(`${agency.name} sends no webhooks.`);
    return;
  }
  const secret = hook.secretEnc === null ? 'with no secret stored' : 'with a secret stored';
  console.log(`${agency.name} sends its events to ${hook.url}, ${secret}.`);
}

/** Stores the URL and a new sealed secret, prints the secret once, and answers it. */
export async function set(
  agency: Agency,
  flags: Map<string, string | true>,
  outside: Outside = LIVE,
): Promise<string> {
  const url = checkUrl(need(flags, '--url'));
  const key = outside.encKey();
  if (key === null) {
    throw new Refusal('COMPASS_ENC_KEY is not set in server/.env, so the secret cannot be sealed. Nothing was changed.');
  }
  const existing = await readAgencyWebhook(agency.id);
  if (existing.url !== null && flags.get('--replace') !== true) {
    throw new Refusal(
      `${agency.name} already sends to ${existing.url}. Pass --replace to point it elsewhere with a new secret; ` +
        'the old secret stops working at once. Nothing was changed.',
    );
  }
  const secret = outside.secret();
  await writeAgencyWebhook(agency.id, { url, secretEnc: sealText(secret, key) });
  console.log(
    `Stored. ${agency.name} sends lead.completed, intake.started, compass.sent and policy.active to ${url}.\n` +
      'The secret is below, shown this once. Put it on the receiving end now (for the command center, ' +
      'QUOPILOT_INBOUND_TOKEN); until then that end answers 401 and those events give up.',
  );
  console.log(secret);
  return secret;
}

export async function clear(agency: Agency): Promise<void> {
  await writeAgencyWebhook(agency.id, null);
  console.log(
    `Cleared. ${agency.name} sends no webhooks. Deliveries still queued for it give up on their next attempt.`,
  );
}

export async function retry(agency: Agency, outside: Outside = LIVE): Promise<number> {
  const now = outside.now();
  const count = await requeueFailedDeliveries(
    agency.id,
    new Date(now.getTime() - RETRY_WINDOW_MS).toISOString(),
    now.toISOString(),
  );
  console.log(
    count === 0
      ? `${agency.name} has no deliveries that gave up in the last seven days.`
      : `Queued ${count} deliveries for ${agency.name} again. The API sends them within a minute.`,
  );
  return count;
}

const TEST_ENV =
  'NODE_ENV is test, so the server config is a placeholder Supabase on localhost with fake keys ' +
  "rather than this machine's. Run this with NODE_ENV unset. Nothing was changed.";

async function main(): Promise<void> {
  try {
    const { words, flags } = takeFlags(process.argv.slice(2));
    const command = words.join(' ');
    if (!COMMANDS.includes(command)) {
      console.log(USAGE);
      process.exit(command === '' || command === '--help' ? 0 : 2);
    }
    if (cfg.nodeEnv === 'test') throw new Refusal(TEST_ENV);
    if (command === 'list') {
      await list();
      return;
    }
    const wanted = flags.get('--agency');
    const agency = await resolveAgency(typeof wanted === 'string' ? wanted : undefined, CALLER);
    if (command === 'webhook show') await show(agency);
    else if (command === 'webhook set') await set(agency, flags);
    else if (command === 'webhook clear') await clear(agency);
    else await retry(agency);
  } catch (e) {
    if (e instanceof Refusal) {
      console.error(e.message);
      process.exit(e.code);
    }
    console.error(`${e instanceof Error ? e.message : String(e)}\nNothing was changed.`);
    process.exit(1);
  }
}

// The entrypoint guard `billing.ts` and `compass.ts` use, so importing this
// module under vitest runs nothing.
const entry = process.argv[1];
if (entry !== undefined && pathToFileURL(entry).href === import.meta.url) await main();
```

- [ ] **Step 4: Run them to see them pass**

Run: `cd ~/Projects/Quopilot/server && ./node_modules/.bin/vitest run scripts/agency-cli.test.ts`
Expected: PASS.

- [ ] **Step 5: Add the `pnpm agency` script**

In `server/package.json`, in `"scripts"`, after `"billing": "tsx --env-file=.env scripts/billing.ts",` add:

```json
    "agency": "tsx --env-file=.env scripts/agency-cli.ts",
```

Editing a manifest can make the next `pnpm` command re-run the workspace
install, whose app postinstall breaks Electron.app on this Mac (vault "Quopilot
Deploys", "After the bump, no pnpm anywhere"). So check once, now:

```bash
cd ~/Projects/Quopilot
codesign --verify --deep --strict app/node_modules/electron/dist/Electron.app && echo electron-ok
```

Expected: `electron-ok`. If a later `pnpm` command re-ran the install and this
check then fails, run the vault's repair:

```bash
cd ~/Projects/Quopilot/app/node_modules/electron && mv dist dist.broken && node install.js
cd ../../.. && node scripts/resign-electron.mjs
codesign --verify --deep --strict app/node_modules/electron/dist/Electron.app && rm -rf app/node_modules/electron/dist.broken
```

- [ ] **Step 6: Write the runbook section**

In `docs/runbook.md`, insert immediately above the line `## What the window opens`:

````markdown
## Agency webhooks

An agency can name one HTTPS endpoint that hears four events about its own
clients. Coverage's command center (`board.mycoverageins.com`) is the first.
An agency with no URL queues nothing and sends nothing, and Compass is never
asked about its customers, which is every agency until somebody runs the
command below for it.

| Event | When | Queued by |
| --- | --- | --- |
| `lead.completed` | a website quote reaches `new` (not started, spam, a same-day repeat, or past the site key's ceiling) | web role, the submit route |
| `intake.started` | the first save of an intake that carries a usable phone or email | API role, `PATCH /intakes/:id` and a chat turn's save |
| `compass.sent` | a Send to Agency Compass ends sent or partial with a reference id | API role, `sendToCompass` |
| `policy.active` | the nightly check finds an active policy on a customer Quopilot sent in the last 365 days | API role, 02:00 to 06:00 Eastern |

Each event is one row in `webhook_deliveries`, keyed so it is queued once. The
API role posts due rows every minute as `{ id, event, occurred_at, agency_id,
data }` with `Authorization: Bearer <secret>`, and the envelope id is the
row's, so a redelivery is the same event to the receiver. 2xx is delivered.
408, 429, 5xx, a 10 second timeout or no connection tries again 1, 5, 15 and
60 minutes after the attempts before it, then hourly, and gives up 24 hours
after the first attempt. Any other answer, a redirect included, gives up at
once with the status and the first 300 characters of the body in
`last_error`. Rows past 30 days are purged by the same worker, because the
payload carries a client's name, phone and email. Each attempt logs one line,
`webhook <event> <row id> <status>`, and nothing else.

The nightly check asks `GET /customers/{ref}/active-policies` once per
customer whose sends have no `policy_reported_at`, one request a second and
300 customers a night at most, and stamps every send of that customer once its
event is queued. A refusal from Compass is one line, `policy check skipped
<ref>: Compass answered <status>`, and the next customer is asked. `job_runs`
keeps two API machines to one run a night. The first night after an agency's
webhook is set reports every customer sent in the last year that already has
an active policy.

### Setting an agency's webhook

From `server/`, on a machine whose `server/.env` holds `COMPASS_ENC_KEY` (the
secret is sealed under it, like an agency's Compass credentials):

```bash
pnpm agency list
pnpm agency webhook set   --agency "<name or id>" --url https://board.mycoverageins.com/api/inbound/quopilot
pnpm agency webhook show  --agency "<name or id>"
pnpm agency webhook clear --agency "<name or id>"
pnpm agency webhook retry --agency "<name or id>"
```

`set` prints the secret once and keeps only the sealed copy. Put it on the
receiving end straight away (for the command center, `QUOPILOT_INBOUND_TOKEN`
on `coverage-command-center`); until then that end answers 401 and those events
give up at once. `set` on an agency that already has a URL refuses without
`--replace`, which issues a new secret and stops the old one at once. `clear`
is the off switch, with no deploy. `retry` queues again every delivery for
that agency that gave up in the last seven days: the repair after the
endpoint was down for more than a day, or refused a token during a rotation.

To read what was sent:

```sql
select event, attempts, delivered_at, failed_at, last_status, last_error, created_at
from webhook_deliveries where agency_id = '<agency id>' order by created_at desc limit 20;
```

### Rolling out agency webhooks

1. From `server/`: `SUPABASE_PROJECT_REF=pyzxfsnktiuzebqmznvo
   ./node_modules/.bin/tsx --env-file=.env scripts/migrate.ts --dry-run`,
   read the list, which names `0018_agency_webhooks.sql` and nothing else,
   then the same line without `--dry-run`.
2. `fly deploy --remote-only --build-arg APP_VERSION=$(git rev-parse --short HEAD)`
   for the API, then the web role the way "Web app deploy" builds it, with the
   same build arg. Both roles: `lead.completed` is queued by the web role.
3. `pnpm agency webhook set` for the agency, and the printed secret onto the
   receiving end.
````

- [ ] **Step 7: Run every gate**

```bash
cd ~/Projects/Quopilot/shared && ./node_modules/.bin/vitest run
cd ~/Projects/Quopilot/server && ../node_modules/.bin/tsc --noEmit -p tsconfig.json && ./node_modules/.bin/vitest run
```

Expected: shared green (unchanged); server tsc silent and every server test
green, the new files included. `shared/dist` needs no rebuild: nothing in
`shared/src` changed.

- [ ] **Step 8: Commit**

```bash
cd ~/Projects/Quopilot
git add server/scripts/agency-cli.ts server/scripts/agency-cli.test.ts server/package.json docs/runbook.md
git commit -m "feat(scripts): pnpm agency webhook set, show, clear and retry, and the runbook

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
git push -u origin agency-webhooks
```

Expected: the branch is on GitHub for Part 6.6's review. Nothing is merged and
nothing is deployed by this step.

- [ ] **Step 9: Gate. Stop here until Part 6.4 Step 1 says go.**

The deploy below runs as Part 6.4 Step 1, not now. Every condition must hold
first:
- Part 6.1 (Wizard A) and Part 6.2 (the command center's first deploy) are done.
- `curl -fsS https://board.mycoverageins.com/health` answers 200 (Part 6's rule:
  nothing deploys to `quopilot-api` before the command center is live).
- Isai has said go in chat. The migration and the deploys run in the main
  session, never in a subagent: one database, and it is production.

The deploy is safe ahead of Part 6.3 stage 5: with no agency's URL set, the new
code queues nothing, posts nothing and asks Compass nothing.

- [ ] **Step 10: Apply 0018 (gated by Step 9)**

```bash
cd ~/Projects/Quopilot && git checkout agency-webhooks && git status --short
cd server
SUPABASE_PROJECT_REF=pyzxfsnktiuzebqmznvo ./node_modules/.bin/tsx --env-file=.env scripts/migrate.ts --dry-run
```

Expected, exactly:

```
would run 0018_agency_webhooks.sql
0 file(s) applied on pyzxfsnktiuzebqmznvo; 17 already there
```

Any other file in the list: stop and ask. Otherwise:

```bash
SUPABASE_PROJECT_REF=pyzxfsnktiuzebqmznvo ./node_modules/.bin/tsx --env-file=.env scripts/migrate.ts
./node_modules/.bin/tsx --env-file=.env scripts/agency-cli.ts list
```

Expected: `applied 0018_agency_webhooks.sql`, then
`1 file(s) applied on pyzxfsnktiuzebqmznvo; 17 already there`. The `list`
prints every agency with `webhook: off`, which proves `agencies.webhook_url`
exists (the query throws on a database without it).

- [ ] **Step 11: Deploy both Fly roles (gated by Step 9)**

From the repo root, on `agency-webhooks`:

```bash
cd ~/Projects/Quopilot
fly deploy --remote-only --build-arg APP_VERSION=$(git rev-parse --short HEAD)
curl -fsS https://quopilot-api.fly.dev/health
pnpm --filter @quopilot/web build
fly deploy -c fly.web.toml --remote-only --build-arg APP_VERSION=$(git rev-parse --short HEAD)
curl -fsS https://quopilot-web.fly.dev/health
```

Expected: `{"ok":true,"role":"csr"}` then `{"ok":true,"role":"web"}`. Then:

```bash
fly logs -a quopilot-api --no-tail | grep -E 'webhook|policy check' | tail -n 20
```

Expected: no `webhook` lines (nothing is queued for any agency yet), and no
`agencies.webhook_url is not in this database` line. Run Step 5's `codesign`
check after `pnpm --filter @quopilot/web build`, and its repair if it fails.

- [ ] **Step 12: Hand off to Part 6.3 stage 5**

Part 6.3 Wizard B stage 5 runs `pnpm agency list` and `pnpm agency webhook set
--agency "<Coverage agency id>" --url
https://board.mycoverageins.com/api/inbound/quopilot`, and sets the printed
secret as `QUOPILOT_INBOUND_TOKEN` on `coverage-command-center`. After Part
6.4's website smoke test, check the row:

```sql
select event, attempts, delivered_at, failed_at, last_status, last_error
from webhook_deliveries order by created_at desc limit 5;
```

Expected: a `lead.completed` row with `delivered_at` set and `last_status`
202. A row with `last_status` 401 means the token went on after the event;
run `pnpm agency webhook retry --agency "<Coverage agency id>"`. Rollback with
no deploy: `pnpm agency webhook clear --agency "<Coverage agency id>"`.
