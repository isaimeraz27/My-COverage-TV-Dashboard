# Quopilot front office, Part 3: SMS drip board push

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

> **Part 3 of the Quopilot front office plan.** Master:
> [`~/Projects/Quopilot/docs/superpowers/plans/2026-10-08-front-office-00-master.md`](/Users/isaimeraz/Projects/Quopilot/docs/superpowers/plans/2026-10-08-front-office-00-master.md)
> ("How this plan is split", "Drip inbound contract", Part 6 in the Task
> index). This plan was written as Part 2 of the Coverage command center plan.
> On 2026-10-08 the command center moved into Quopilot, and this file was
> amended in place: the endpoint, the token source and the Part 6 gates changed.
> The body contract, the outbox, the retry schedule, the release-branch work and
> the thread header did not. Task labels "(master 2.1)" and "(master 2.2)" are
> the original command center master's task numbers.

**Goal:** When someone presses Forward on a reply in the SMS drip, the reply also
lands on the Pipeline of Coverage's front office in Quopilot as a card, through
`POST https://quopilot-api.fly.dev/front/inbound/drip`, with a retry outbox,
and the thread header says
"Forwarded Oct 8, 1:13 PM · on the board".

**Architecture:** A new outbox table (`board_pushes`, migration 018) and one
domain module (`src/domain/board-push.ts`) in `~/Projects/sms-drip`. The forward
route queues a row before it sends the email, tries the push once after the
email whatever the email returned, and the existing 30-second scheduler tick
retries due rows on the shared schedule. The push is off unless
`BOARD_INBOUND_URL` and `BOARD_INBOUND_TOKEN` are both set, so only
`lester-sms-drip` ever pushes. The work lands on `main` (branch `board-push`),
is cherry-picked onto `release/stats-fix-on-0921` (what Coverage's box runs) and
deploys from a worktree of that branch.

**Tech Stack:** Node 20 in production (Dockerfile `node:20-bookworm-slim`),
TypeScript 5 strict ESM, Fastify 4, Eta 3, htmx, `better-sqlite3` 11, vitest 1
(`pool: "forks"`), global `fetch` (no new dependency).

**Spec:** `~/Projects/Quopilot/docs/superpowers/specs/2026-10-08-front-office-design.md`,
section "SMS drip Forward", which keeps the original
`docs/superpowers/specs/2026-10-08-coverage-command-center-design.md` section
"SMS drip Forward" (this repo) with the new endpoint. **Master:**
`~/Projects/Quopilot/docs/superpowers/plans/2026-10-08-front-office-00-master.md`:
Global constraints (retry schedule), "Drip inbound contract", Task index Part 3
and Part 6. Read them, then `~/Projects/sms-drip/AGENTS.md`, then this plan.

**Repo for every code step:** `~/Projects/sms-drip`, not this repo. Tasks 1 to 6
run in the worktree `/Users/isaimeraz/Projects/sms-drip-worktrees/board-push`.
Tasks 7 to 9 run in `/Users/isaimeraz/Projects/sms-drip-worktrees/release-board-push`.

## Global Constraints

Copied from the masters and specs; the Quopilot master's retry schedule and
drip contract restate them. Every task includes them.

- Outbox and inbound retry schedule: 1, 5, 15 and 60 minutes, then hourly until
  24 hours after the first attempt, then give up and record the error.
- Copy rules for every UI string, text and email: no em or en dashes, sentence
  case, straight quotes, no exclamation marks in system copy.
- Store times in UTC and show them in `America/New_York`.
- `POST https://quopilot-api.fly.dev/front/inbound/drip`, header
  `Authorization: Bearer <drip token>` (the `fod_` token
  `pnpm front token create --agency <Coverage id> --source drip` prints once),
  body exactly as the Quopilot master's "Drip inbound contract" shows (`event`,
  `id`, `forwarded_at`, `contact`, `reply`, `campaign`, `facts`,
  `conversation_url`). It answers `202 {"ok":true}` once stored, including a
  duplicate `id`; `503 {"error":"Front office is not taking SMS drip leads right now."}`
  with nothing stored while front office or `source_drip` is off for Coverage,
  which the drip retries; `401` for an unknown or revoked token, which the drip
  gives up on at once; `400` for a body that fails validation.
- The idempotency id is exactly `drip-forward-<contactId>-<inboundMessageId>`.
- The push happens whether or not the email succeeded. The email stays exactly
  as it is today. The push never delays or fails the email path; the route
  tries it once inline with a 5-second timeout after the email attempt.
- New config `BOARD_INBOUND_URL` and `BOARD_INBOUND_TOKEN`. When they are unset
  the push is off, so the Perspicality and Superior boxes are unaffected.
- The thread header reads "Forwarded Oct 8, 1:13 PM · on the board". With the
  push off it reads "Forwarded Oct 8, 1:13 PM".
- Branches: `board-push` off `main`, then cherry-picked onto
  `release/stats-fix-on-0921`. Never deploy `main` to `lester-sms-drip`.
- Nothing merges to `main` or deploys without the Quopilot master's Part 6
  (launch).
- Commits: conventional style, ending with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- No Coverage client data in git. Snapshot copies of Coverage's database live
  only under the worktree's git-ignored and docker-ignored `data/` and are
  deleted after use.
- sms-drip rules from its `AGENTS.md`: a fresh worktree needs `mkdir data`
  before `npm test`; `fly deploy` ships the working tree, not the commit;
  `git push` before `fly deploy`; never `sftp put` the database.

## Review Focus

The inputs the spec implies that ordinary tests would miss, most likely first.
Each one has a test in the task that owns the code.

1. **Forward pressed twice at once** (a double click sends two POSTs before the
   first answers). One `board_pushes` row, one `id` on the wire, at most one
   card. Test: Task 5, "makes one row and posts one id when Forward is pressed
   twice at once".
2. **A new text arrives while the email is in flight.** The board gets the
   message the email carried, not the newer one. Test: Task 5, "pushes the
   message the email carried, not one that arrived meanwhile".
3. **Spanish and emoji in names and replies** ("José Núñez", "Sí, llámeme 📞").
   They reach the board byte for byte. Test: Task 3, "keeps accents and emoji
   intact through the stored payload".
4. **The box restarts in the middle of a try** (a deploy during a push). The row
   is neither lost nor stuck: it is due again when the 60-second claim lease
   runs out. Test: Task 4, "frees a row claimed by a try that never finished once
   the 60 s lease runs out".
5. **The email failed and the board gave up, then Forward is pressed again.**
   The press emails, re-arms the row with a fresh 24 hours and pushes at once.
   Test: Task 5, "emails and pushes again when Forward is pressed after the
   board gave up".

## Decisions this plan settles

The spec and master leave these open. Each is the choice the code below makes.

- **Queue before the email, try after it.** `forwardLatestInbound` and the queue
  both read "the contact's latest inbound message". Queuing synchronously before
  the email call pins the same message for both; trying after the email keeps
  the email first. A queue fault or a push fault is caught and logged, never
  thrown into the route.
- **Retry offsets count from the first try:** 1, 5, 15, 60, 120, 180, ...,
  1440 minutes, so 28 tries in all (the route's try plus 27). The Quopilot
  master's retry schedule says the same.
- **Header copy beyond the spec's one line:** pending reads
  "Forwarded Oct 8, 1:13 PM · sending to the board", given up reads
  "Forwarded Oct 8, 1:13 PM · not on the board", no row reads
  "Forwarded Oct 8, 1:13 PM". When the email failed but the board took it, the
  "Forward by email" button stays and "On the board" shows beside it.
- **Absent text is `""`, never `null`:** `contact.name` (no phone fallback),
  `contact.company`, `campaign`, `reply.text`. Only `facts` and its fields are
  `null`. See "Contract notes" at the end.
- **`BOARD_INBOUND_URL` is the full endpoint:**
  `https://quopilot-api.fly.dev/front/inbound/drip`.
- **Pressing Forward again** keeps the first payload, makes a waiting row due
  now, gives a row that gave up a fresh 24 hours, and leaves a sent row alone.
- **A claim with a 60-second lease** stops the route's try and a scheduler pass
  posting one row at the same moment. **At most 5 rows a tick**, so a dead board
  costs one tick 25 seconds at worst and never starves campaign sends.
- **The header time is built from `civilPartsInZone`**, not `Intl`'s own
  formatting, because current ICU puts U+202F before "PM".
- **No foreign keys on `board_pushes`**, so a later delete of a contact or an
  inbound row never fails over an outbox row.
- **The status verdict:** any 2xx marks the row sent; 401 gives up at once (the
  Quopilot master's rule: an unknown or revoked token never fixes itself
  mid-schedule); everything else retries on the schedule: 503 (front office or
  `source_drip` off, so the card lands on the first retry after it comes back
  on, within 24 hours), 400, other 5xx, a timeout or a network fault.

## File map

| File | Change | Responsibility |
|---|---|---|
| `src/db/migrations/018_board_pushes.sql` | create | The outbox table |
| `src/config.ts` | modify (2 hunks) | `Config.boardPush: { url, token }` |
| `.env.example` | modify (1 hunk) | Document the two variables |
| `src/lib/forward-label.ts` | create | "Oct 8, 1:13 PM" in Eastern time, and the header line |
| `src/domain/board-push.ts` | create | Event, queue, send, retry, state, route-safe wrappers |
| `src/routes/replies.ts` | modify (5 hunks) | Route queues and tries; thread data carries the label |
| `views/replies/thread.eta` | modify (1 hunk) | Header line and "On the board" |
| `src/scheduler/runner.ts` | modify (3 hunks) | Retry hook, last block of `runSchedulerTick` |
| `src/server.ts` | modify (3 hunks) | Build the push deps; pass to routes and scheduler |
| `AGENTS.md` | modify (1 hunk) | "Board push" rules section |
| `tests/db/migrate-018.test.ts` | create | Migration, including the release-branch case |
| `tests/config-board-push.test.ts` | create | Config field |
| `tests/lib/forward-label.test.ts` | create | Label and DST |
| `tests/domain/board-push.test.ts` | create | Event, queue, schedule |
| `tests/domain/board-push-send.test.ts` | create | Send, retry, give-up, state, wrappers |
| `tests/routes/replies-board-push.test.ts` | create | Route and header |
| `tests/scheduler/runner-board-push.test.ts` | create | Tick hook |

Tests go in new files on purpose: `tests/config.test.ts` and
`tests/routes/replies.test.ts` differ between `main` and the release branch, and
appending to them would conflict in the cherry-pick.

**Why the cherry-pick is clean.** `src/domain/forward.ts`, `src/db/migrate.ts`,
`src/scheduler/runner.ts`, `src/domain/contact-facts.ts` and
`tests/helpers/db.ts` are byte-identical on `main` and `e8e418f`. Every hunk in
the six modified files that do differ between the branches (`src/config.ts`,
`src/routes/replies.ts`, `views/replies/thread.eta`, `src/server.ts`,
`.env.example`, `AGENTS.md`) sits at least one unchanged line away from a line
that differs between them.
This was checked before writing the plan: a three-way `git merge-file` of each
modified file (base `main`, ours `e8e418f`, theirs `main` plus this change)
reported 0 conflicts in all seven, and the full suite passed on both results
(`main`: 120 files, 1,863 tests; release: 71 files, 764 tests).

**Branch facts as of 2026-10-08.** `origin/release/stats-fix-on-0921` is at
`e8e418f` (the commit `lester-sms-drip` runs, release v40 of 10-04). The local
`release/stats-fix-on-0921` branch in `~/Projects/sms-drip` is one commit behind,
at `70a188e`. Migrations on the release branch stop at 013; `main` ends at 017.
`src/db/migrate.ts` builds a `Set` of applied versions from `schema_migrations`
and skips each file whose version is in it, so 018 applies on the release branch
without 014 to 017, and when Coverage later moves to `main` the runner applies
014 to 017 and skips 018.

---

### Task 1: Worktree, migration 018 and config (master 2.1)

**Files:**
- Create: `src/db/migrations/018_board_pushes.sql`
- Modify: `src/config.ts:11` (interface) and `src/config.ts:181-183` (`loadConfig`)
- Modify: `.env.example:16-17`
- Test: `tests/db/migrate-018.test.ts`, `tests/config-board-push.test.ts`

**Interfaces:**
- Consumes: `runMigrations(db: Database.Database): void` from `src/db/migrate.ts`
  (unchanged).
- Produces:
  - Table `board_pushes(id, idempotency_id UNIQUE, contact_id, inbound_id,
    payload, attempts, first_attempt_at, next_attempt_at, sent_at, failed_at,
    last_error, created_at)`. Every time column holds a `toISOString()` value.
  - `Config.boardPush: { url: string; token: string }`, trimmed, `""` when
    unset.

- [ ] **Step 1: Create the worktree and check the baseline**

```bash
cd /Users/isaimeraz/Projects/sms-drip
git fetch -q origin
git rev-list --left-right --count origin/main...main   # "0	0" is expected; anything else: git pull --rebase --autostash on main first
git status --porcelain                                 # expected: empty
mkdir -p /Users/isaimeraz/Projects/sms-drip-worktrees
git worktree add -b board-push /Users/isaimeraz/Projects/sms-drip-worktrees/board-push origin/main
cd /Users/isaimeraz/Projects/sms-drip-worktrees/board-push
mkdir data && npm ci && npm test
```

Expected: every test file passes, 0 failed. `mkdir data` is required: a fresh
worktree has no `data/` and 20 tests fail without it.

- [ ] **Step 2: Write the failing tests**

Create `tests/db/migrate-018.test.ts`:

```ts
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { readFileSync, readdirSync, mkdtempSync, unlinkSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import Database from "better-sqlite3";
import { runMigrations } from "../../src/db/migrate.js";

const MIGRATIONS_DIR = join(
  dirname(fileURLToPath(import.meta.url)), "..", "..", "src", "db", "migrations",
);

function versionOf(file: string): number {
  return parseInt(file.split("_")[0], 10);
}

/** Applies the named migration files the way migrate.ts does, recording each version. */
function applyFiles(db: Database.Database, keep: (version: number) => boolean): void {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);
  for (const f of readdirSync(MIGRATIONS_DIR).filter((x) => x.endsWith(".sql")).sort()) {
    const v = versionOf(f);
    if (!keep(v)) continue;
    db.exec(readFileSync(join(MIGRATIONS_DIR, f), "utf8"));
    db.prepare("INSERT INTO schema_migrations (version) VALUES (?)").run(v);
  }
}

function versions(db: Database.Database): number[] {
  return (db.prepare("SELECT version FROM schema_migrations ORDER BY version").all() as Array<{ version: number }>)
    .map((r) => r.version);
}

let db: Database.Database;
let path: string;
beforeEach(() => {
  path = join(mkdtempSync(join(tmpdir(), "sms-drip-018-")), "t.db");
  db = new Database(path);
  db.pragma("foreign_keys = ON");
});
afterEach(() => { db.close(); if (existsSync(path)) unlinkSync(path); });

describe("migration 018: board_pushes", () => {
  it("creates the outbox with the columns board-push.ts writes", () => {
    runMigrations(db);
    const cols = (db.prepare("PRAGMA table_info(board_pushes)").all() as Array<{ name: string }>).map((c) => c.name);
    expect(cols).toEqual([
      "id", "idempotency_id", "contact_id", "inbound_id", "payload", "attempts",
      "first_attempt_at", "next_attempt_at", "sent_at", "failed_at", "last_error", "created_at",
    ]);
    expect(versions(db)).toContain(18);
  });

  // Coverage's box runs release/stats-fix-on-0921, whose migrations stop at 013.
  it("applies on a database that stops at 013, with no 014 to 017", () => {
    applyFiles(db, (v) => v <= 13 || v === 18);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'board_pushes'").get())
      .toEqual({ name: "board_pushes" });
  });

  // The day Coverage moves to main: 014 to 017 apply, 018 is skipped, nothing collides.
  it("lets the runner fill in every version it lacks afterwards, once", () => {
    applyFiles(db, (v) => v <= 13 || v === 18);
    expect(() => runMigrations(db)).not.toThrow();
    const all = readdirSync(MIGRATIONS_DIR).filter((x) => x.endsWith(".sql")).map(versionOf).sort((a, b) => a - b);
    expect(versions(db)).toEqual(all);
    expect(() => runMigrations(db)).not.toThrow();
  });

  it("holds one row per message id", () => {
    runMigrations(db);
    const insert = db.prepare(`
      INSERT INTO board_pushes (idempotency_id, contact_id, inbound_id, payload, next_attempt_at, created_at)
      VALUES ('drip-forward-1-2', 1, 2, '{}', '2026-10-08T17:13:13.102Z', '2026-10-08T17:13:13.102Z')
    `);
    insert.run();
    expect(() => insert.run()).toThrow(/UNIQUE/);
  });
});
```

Create `tests/config-board-push.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { loadConfig } from "../src/config.js";

const BASE_ENV = {
  PORT: "8080",
  APP_BASE_URL: "http://localhost:8080",
  SESSION_PASSWORD: "pw",
  SESSION_SECRET: "secret-secret-secret-secret-3232",
  TWILIO_ACCOUNT_SID: "ACxxx",
  TWILIO_AUTH_TOKEN: "token",
  TELEGRAM_BOT_TOKEN: "bot",
  TELEGRAM_CHAT_ID: "123",
  DB_PATH: "./data/test.db",
  RESEND_API_KEY: "re_test",
  EMAIL_FROM: "inbox@example.com",
  FORWARD_EMAIL_TO: "forward-to@example.com",
};

describe("loadConfig: board push", () => {
  it("is empty, which means off, when neither variable is set", () => {
    expect(loadConfig(BASE_ENV).boardPush).toEqual({ url: "", token: "" });
  });

  it("reads both variables, trimmed", () => {
    const cfg = loadConfig({
      ...BASE_ENV,
      BOARD_INBOUND_URL: " https://quopilot-api.fly.dev/front/inbound/drip ",
      BOARD_INBOUND_TOKEN: " tok-123\n",
    });
    expect(cfg.boardPush).toEqual({ url: "https://quopilot-api.fly.dev/front/inbound/drip", token: "tok-123" });
  });
});
```

- [ ] **Step 3: Run the tests to see them fail**

Run: `npx vitest run tests/db/migrate-018.test.ts tests/config-board-push.test.ts`

Expected: 5 failed, 1 passed.
- `expected undefined to deeply equal { url: '', token: '' }` and
  `expected undefined to deeply equal { …(2) }` (config)
- `expected [] to deeply equal [ 'id', 'idempotency_id', …(10) ]`
- `expected undefined to deeply equal { name: 'board_pushes' }`
- `SqliteError: no such table: board_pushes`
- "lets the runner fill in every version it lacks afterwards, once" passes
  already, because there is no 018 file yet. It guards the move to `main` later.

- [ ] **Step 4: Write the migration**

Create `src/db/migrations/018_board_pushes.sql`:

```sql
-- Board pushes: the outbox for Coverage's front office in Quopilot
-- (POST /front/inbound/drip on quopilot-api.fly.dev). One row per forwarded
-- inbound message. Nothing writes here unless BOARD_INBOUND_URL and
-- BOARD_INBOUND_TOKEN are both set, so on the Perspicality and Superior boxes
-- the table stays empty.
--
-- Depends on nothing after 013. Coverage's box runs release/stats-fix-on-0921,
-- whose migrations stop at 013, and migrate.ts skips by the set of applied
-- versions, not by the highest one. Never reference a 014 to 017 table here.
--
-- No REFERENCES clauses on purpose: foreign_keys is ON, and a constraint here
-- would make a later delete of a contact or a message fail over an outbox row.
--
-- Every time column is written by code with toISOString(), so the due check
-- compares strings safely. Never give one a datetime('now') default.
CREATE TABLE IF NOT EXISTS board_pushes (
  id               INTEGER PRIMARY KEY,
  idempotency_id   TEXT NOT NULL UNIQUE,   -- drip-forward-<contactId>-<inboundMessageId>, the body's "id"
  contact_id       INTEGER NOT NULL,
  inbound_id       INTEGER NOT NULL,
  payload          TEXT NOT NULL,          -- the JSON body, frozen when first queued
  attempts         INTEGER NOT NULL DEFAULT 0,
  first_attempt_at TEXT,                   -- the 24 h give-up clock starts here
  next_attempt_at  TEXT NOT NULL,
  sent_at          TEXT,
  failed_at        TEXT,                   -- set once the schedule gives up
  last_error       TEXT,
  created_at       TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_board_pushes_due
  ON board_pushes(next_attempt_at) WHERE sent_at IS NULL AND failed_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_board_pushes_inbound ON board_pushes(inbound_id);
```

- [ ] **Step 5: Add the config field**

In `src/config.ts`, find (line 11 on `main`, line 7 on the release branch):

```ts
  email: { resendApiKey: string; from: string; forwardTo: string; replyTo: string };
```

Replace with:

```ts
  email: { resendApiKey: string; from: string; forwardTo: string; replyTo: string };
  /** Coverage's front office in Quopilot (POST /front/inbound/drip). Empty strings mean off. */
  boardPush: { url: string; token: string };
```

In `loadConfig`, find:

```ts
      replyTo: env.EMAIL_REPLY_TO ?? "",
    },
    dbPath: required(env, "DB_PATH"),
```

Replace with:

```ts
      replyTo: env.EMAIL_REPLY_TO ?? "",
    },
    // Off unless both are set, so the Perspicality and Superior boxes never
    // push anywhere. createBoardPush (src/domain/board-push.ts) checks them.
    boardPush: {
      url: (env.BOARD_INBOUND_URL ?? "").trim(),
      token: (env.BOARD_INBOUND_TOKEN ?? "").trim(),
    },
    dbPath: required(env, "DB_PATH"),
```

Do not add an import to `src/config.ts` and do not add a helper function
between `floatOr` and `loadConfig`: both spots differ between the branches and
would conflict in Task 7.

In `.env.example`, find:

```
EMAIL_REPLY_TO=reply-to@example.com
DB_PATH=./data/dev.db
```

Replace with:

```
EMAIL_REPLY_TO=reply-to@example.com
# Coverage's front office in Quopilot. Off unless both are set; only
# lester-sms-drip sets them. The URL is the full endpoint
# (https://quopilot-api.fly.dev/front/inbound/drip) and the token is the fod_
# token `pnpm front token create --source drip` printed for Coverage.
BOARD_INBOUND_URL=
BOARD_INBOUND_TOKEN=
DB_PATH=./data/dev.db
```

- [ ] **Step 6: Run the tests to see them pass**

Run: `npx vitest run tests/db/ tests/config-board-push.test.ts tests/config.test.ts`

Expected: all pass, 0 failed (the existing migration tests included).

- [ ] **Step 7: Commit**

```bash
git add src/db/migrations/018_board_pushes.sql src/config.ts .env.example \
  tests/db/migrate-018.test.ts tests/config-board-push.test.ts
git commit -F - <<'EOF'
feat(board-push): migration 018 and BOARD_INBOUND_* config

board_pushes is the outbox for Coverage's front office in Quopilot. 018 depends on
nothing after 013, so it applies on release/stats-fix-on-0921, and the
runner's version set lets 014 to 017 apply later without a collision.
The push stays off unless BOARD_INBOUND_URL and BOARD_INBOUND_TOKEN are
both set.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 2: The forward label in Eastern time (master 2.1)

**Files:**
- Create: `src/lib/forward-label.ts`
- Test: `tests/lib/forward-label.test.ts`

**Interfaces:**
- Consumes: `civilPartsInZone(at: Date, tz: string): CivilParts` from
  `src/lib/time.ts` (present and identical on both branches).
- Produces:
  - `FORWARD_LABEL_TZ = "America/New_York"`
  - `formatEtShort(at: Date): string`, for example `"Oct 8, 1:13 PM"`
  - `type BoardState = "sent" | "pending" | "failed" | null`
  - `forwardHeaderLabel(forwardedAt: string | null, board: BoardState): string | null`

- [ ] **Step 1: Write the failing test**

Create `tests/lib/forward-label.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { formatEtShort, forwardHeaderLabel } from "../../src/lib/forward-label.js";

describe("formatEtShort", () => {
  it("prints Eastern daylight time", () => {
    expect(formatEtShort(new Date("2026-10-08T17:13:13.102Z"))).toBe("Oct 8, 1:13 PM");
  });

  it("prints Eastern standard time after the November change", () => {
    expect(formatEtShort(new Date("2026-11-02T17:13:00.000Z"))).toBe("Nov 2, 12:13 PM");
  });

  it("keeps the Eastern date around midnight", () => {
    expect(formatEtShort(new Date("2026-10-09T04:05:00.000Z"))).toBe("Oct 9, 12:05 AM");
    expect(formatEtShort(new Date("2026-10-09T03:59:00.000Z"))).toBe("Oct 8, 11:59 PM");
  });

  it("uses plain spaces only", () => {
    expect(formatEtShort(new Date("2026-10-08T17:13:00.000Z"))).not.toMatch(/[\u00a0\u202f]/);
  });
});

describe("forwardHeaderLabel", () => {
  const at = "2026-10-08T17:13:13.102Z";

  it("reads the spec's line once the board took the push", () => {
    expect(forwardHeaderLabel(at, "sent")).toBe("Forwarded Oct 8, 1:13 PM · on the board");
  });

  it("stops at the time when no push was queued, as on a box with the push off", () => {
    expect(forwardHeaderLabel(at, null)).toBe("Forwarded Oct 8, 1:13 PM");
  });

  it("says when the board has not taken it yet, or never will", () => {
    expect(forwardHeaderLabel(at, "pending")).toBe("Forwarded Oct 8, 1:13 PM · sending to the board");
    expect(forwardHeaderLabel(at, "failed")).toBe("Forwarded Oct 8, 1:13 PM · not on the board");
  });

  it("is null when the latest message was never emailed", () => {
    expect(forwardHeaderLabel(null, "sent")).toBeNull();
  });

  it("prints a stored time that does not parse as stored", () => {
    expect(forwardHeaderLabel("yesterday", null)).toBe("Forwarded yesterday");
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx vitest run tests/lib/forward-label.test.ts`

Expected: FAIL with `Error: Failed to load url ../../src/lib/forward-label.js ... Does the file exist?`

- [ ] **Step 3: Write the module**

Create `src/lib/forward-label.ts`:

```ts
import { civilPartsInZone } from "./time.js";

/** Coverage is in Miami Lakes, and its front office shows Eastern time. */
export const FORWARD_LABEL_TZ = "America/New_York";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * "Oct 8, 1:13 PM", in Eastern time. Built from civil parts, not from Intl's
 * own formatting: current ICU puts a narrow no-break space (U+202F) before
 * "PM", so the label would differ from one Node build to the next.
 */
export function formatEtShort(at: Date): string {
  const c = civilPartsInZone(at, FORWARD_LABEL_TZ);
  const hour12 = c.hour % 12 === 0 ? 12 : c.hour % 12;
  const ampm = c.hour < 12 ? "AM" : "PM";
  return `${MONTHS[c.month - 1]} ${c.day}, ${hour12}:${String(c.minute).padStart(2, "0")} ${ampm}`;
}

/** Where the push for the latest inbound message stands. Null: none was queued. */
export type BoardState = "sent" | "pending" | "failed" | null;

const BOARD_SUFFIX: Record<Exclude<BoardState, null>, string> = {
  sent: " · on the board",
  pending: " · sending to the board",
  failed: " · not on the board",
};

/**
 * The thread header's forward line, "Forwarded Oct 8, 1:13 PM · on the board".
 * Null when the latest message was never emailed. A box with the push off has
 * no rows, so its line stops at the time. A stored time that does not parse
 * prints as stored rather than as "Invalid Date".
 */
export function forwardHeaderLabel(forwardedAt: string | null, board: BoardState): string | null {
  if (!forwardedAt) return null;
  const at = new Date(forwardedAt);
  const when = Number.isNaN(at.getTime()) ? forwardedAt : formatEtShort(at);
  return `Forwarded ${when}${board ? BOARD_SUFFIX[board] : ""}`;
}
```

Do not append this to `src/lib/time.ts`: `main` adds three functions at the end
of that file that the release branch lacks, so an append there conflicts.

- [ ] **Step 4: Run it to see it pass**

Run: `npx vitest run tests/lib/forward-label.test.ts`

Expected: PASS, 9 tests.

- [ ] **Step 5: Commit**

```bash
git add src/lib/forward-label.ts tests/lib/forward-label.test.ts
git commit -F - <<'EOF'
feat(board-push): Eastern-time forward label for the thread header

"Forwarded Oct 8, 1:13 PM · on the board" replaces the raw ISO time. Built
from civilPartsInZone because ICU's own formatting puts U+202F before PM.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 3: Build and queue the forward event (master 2.1)

**Files:**
- Create: `src/domain/board-push.ts` (first half)
- Test: `tests/domain/board-push.test.ts`

**Interfaces:**
- Consumes:
  - Table `board_pushes` (Task 1).
  - `getContactFacts(db: Database.Database, phone: string): ContactFacts | null`
    from `src/domain/contact-facts.ts` (identical on both branches; null when no
    row or an empty `source`).
- Produces:
  - `interface DripForwardEvent` (the contract body; absent text is `""`).
  - `forwardEventId(contactId: number, inboundId: number): string`
  - `nextBoardAttemptAt(firstAt: Date, attempts: number): Date | null`
  - `buildForwardEvent(db: Database.Database, contactId: number, publicBaseUrl: string, now: Date): { inboundId: number; event: DripForwardEvent } | null`
  - `queueBoardPush(db: Database.Database, contactId: number, publicBaseUrl: string, now: Date): number | null`
    (the row id)

- [ ] **Step 1: Write the failing test**

Create `tests/domain/board-push.test.ts`:

```ts
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { freshTestDb } from "../helpers/db.js";
import { upsertContact } from "../../src/domain/contacts.js";
import { createCampaign, setCampaignSteps } from "../../src/domain/campaigns.js";
import { enrollContact } from "../../src/domain/enrollments.js";
import {
  buildForwardEvent, queueBoardPush, nextBoardAttemptAt, forwardEventId,
} from "../../src/domain/board-push.js";

let t: ReturnType<typeof freshTestDb>;
beforeEach(() => { t = freshTestDb(); });
afterEach(() => { t.cleanup(); });

const NOW = new Date("2026-10-08T17:13:13.102Z");
const BASE = "https://review.mycoverageins.com";

function contact(over: Partial<{ contactName: string; firstName: string; lastName: string; company: string }> = {}) {
  return upsertContact(t.db, {
    phone: "+13055550100", type: "", firstName: "", lastName: "",
    company: "Lopez Bakery LLC", contactName: "Maria Lopez", ...over,
  });
}
function inbound(contactId: number, body: string | null, at: string, sid: string): number {
  return Number(t.db.prepare(
    "INSERT INTO inbound_messages (contact_id, twilio_message_sid, body, received_at) VALUES (?, ?, ?, ?)",
  ).run(contactId, sid, body, at).lastInsertRowid);
}
function facts(phone: string) {
  t.db.prepare(`
    INSERT INTO contact_facts (phone, legal_name, dba, lane, trade, city, county, product,
      source, match_quality, fetched_at, synced_at)
    VALUES (?, 'LOPEZ BAKERY LLC', NULL, 'new_restaurant_license', 'bakery', 'Hialeah', 'Miami-Dade', 'GL',
      'dbpr', 'exact', '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z')
  `).run(phone);
}
function sentCampaign(contactId: number, name: string, sentAt: string) {
  const numberId = Number(t.db.prepare(
    "INSERT INTO twilio_numbers (phone_number, label, account_sid, auth_token) VALUES (?, ?, ?, ?)",
  ).run("+12127365000", "Primary", "ACa", "toka").lastInsertRowid);
  const camp = createCampaign(t.db, { name, reviewUrl: "https://r.example" });
  setCampaignSteps(t.db, camp.id, [{ delayDays: 0, messageTemplate: "Hi" }]);
  enrollContact(t.db, contactId, camp.id, new Date(sentAt), numberId);
  t.db.prepare("UPDATE scheduled_sends SET status = 'sent', sent_at = ?").run(sentAt);
}
function rows() {
  return t.db.prepare("SELECT * FROM board_pushes ORDER BY id").all() as Array<Record<string, any>>;
}

describe("nextBoardAttemptAt", () => {
  const first = new Date("2026-10-08T17:00:00.000Z");
  const minutesAfter = (n: number) => new Date(first.getTime() + n * 60_000);

  it("waits 1, 5, 15 and 60 minutes from the first try", () => {
    expect(nextBoardAttemptAt(first, 1)).toEqual(minutesAfter(1));
    expect(nextBoardAttemptAt(first, 2)).toEqual(minutesAfter(5));
    expect(nextBoardAttemptAt(first, 3)).toEqual(minutesAfter(15));
    expect(nextBoardAttemptAt(first, 4)).toEqual(minutesAfter(60));
  });

  it("then tries hourly up to 24 hours after the first try, and gives up after that", () => {
    expect(nextBoardAttemptAt(first, 5)).toEqual(minutesAfter(120));
    expect(nextBoardAttemptAt(first, 6)).toEqual(minutesAfter(180));
    expect(nextBoardAttemptAt(first, 27)).toEqual(minutesAfter(24 * 60));
    expect(nextBoardAttemptAt(first, 28)).toBeNull();
  });
});

describe("buildForwardEvent", () => {
  it("carries everything the contract names, facts and campaign included", () => {
    const c = contact();
    facts(c.phone);
    sentCampaign(c.id, "New restaurant licenses - Oct", "2026-10-07T14:00:00.000Z");
    const inId = inbound(c.id, "Yes please call me after 3", "2026-10-08T17:01:02.000Z", "IN1");

    const built = buildForwardEvent(t.db, c.id, BASE, NOW);
    expect(built).toEqual({
      inboundId: inId,
      event: {
        event: "forward",
        id: `drip-forward-${c.id}-${inId}`,
        forwarded_at: "2026-10-08T17:13:13.102Z",
        contact: { drip_contact_id: c.id, name: "Maria Lopez", company: "Lopez Bakery LLC", phone: "+13055550100" },
        reply: { text: "Yes please call me after 3", received_at: "2026-10-08T17:01:02.000Z" },
        campaign: "New restaurant licenses - Oct",
        facts: {
          legal_name: "LOPEZ BAKERY LLC", dba: null, lane: "new_restaurant_license", trade: "bakery",
          city: "Hialeah", county: "Miami-Dade", product: "GL",
        },
        conversation_url: `${BASE}/contacts/${c.id}`,
      },
    });
  });

  it("sends empty strings, not the phone, when the contact has no name, company or campaign", () => {
    const c = contact({ contactName: "", company: "" });
    inbound(c.id, null, "2026-10-08T17:01:02.000Z", "IN1");
    const e = buildForwardEvent(t.db, c.id, `${BASE}/`, NOW)!.event;
    expect(e.contact.name).toBe("");
    expect(e.contact.company).toBe("");
    expect(e.campaign).toBe("");
    expect(e.facts).toBeNull();
    expect(e.reply.text).toBe("");
    expect(e.conversation_url).toBe(`${BASE}/contacts/${c.id}`);
  });

  it("falls back to first and last name", () => {
    const c = contact({ contactName: "", firstName: "José", lastName: "Núñez" });
    inbound(c.id, "sí", "2026-10-08T17:01:02.000Z", "IN1");
    expect(buildForwardEvent(t.db, c.id, BASE, NOW)!.event.contact.name).toBe("José Núñez");
  });

  // Review focus 3: Spanish and emoji arrive byte for byte.
  it("keeps accents and emoji intact through the stored payload", () => {
    const c = contact({ contactName: "José Núñez", company: "Panadería La Ñ" });
    inbound(c.id, "Sí, llámeme después de las 3 📞", "2026-10-08T17:01:02.000Z", "IN1");
    queueBoardPush(t.db, c.id, BASE, NOW);
    const stored = JSON.parse(rows()[0].payload);
    expect(stored.contact.name).toBe("José Núñez");
    expect(stored.contact.company).toBe("Panadería La Ñ");
    expect(stored.reply.text).toBe("Sí, llámeme después de las 3 📞");
  });

  it("turns SQLite's zoneless UTC time into ISO", () => {
    const c = contact();
    inbound(c.id, "hi", "2026-10-08 17:01:02", "IN1");
    expect(buildForwardEvent(t.db, c.id, BASE, NOW)!.event.reply.received_at).toBe("2026-10-08T17:01:02.000Z");
  });

  it("picks the latest message, the one the email carries", () => {
    const c = contact();
    inbound(c.id, "first", "2026-10-08T16:00:00.000Z", "IN1");
    const latest = inbound(c.id, "second", "2026-10-08T17:00:00.000Z", "IN2");
    const built = buildForwardEvent(t.db, c.id, BASE, NOW)!;
    expect(built.inboundId).toBe(latest);
    expect(built.event.reply.text).toBe("second");
  });

  it("is null for an unknown contact or one with nothing inbound", () => {
    expect(buildForwardEvent(t.db, 999, BASE, NOW)).toBeNull();
    const c = contact();
    expect(buildForwardEvent(t.db, c.id, BASE, NOW)).toBeNull();
  });
});

describe("queueBoardPush", () => {
  it("writes one due row holding the frozen payload", () => {
    const c = contact();
    const inId = inbound(c.id, "call me", "2026-10-08T17:01:02.000Z", "IN1");
    const id = queueBoardPush(t.db, c.id, BASE, NOW);
    expect(id).not.toBeNull();
    const [r] = rows();
    expect(r).toMatchObject({
      id, idempotency_id: forwardEventId(c.id, inId), contact_id: c.id, inbound_id: inId,
      attempts: 0, first_attempt_at: null, next_attempt_at: NOW.toISOString(),
      sent_at: null, failed_at: null, last_error: null, created_at: NOW.toISOString(),
    });
    expect(JSON.parse(r.payload).reply.text).toBe("call me");
  });

  it("keeps one row and the first payload when Forward is pressed again", () => {
    const c = contact();
    inbound(c.id, "call me", "2026-10-08T17:01:02.000Z", "IN1");
    const first = queueBoardPush(t.db, c.id, BASE, NOW);
    t.db.prepare("UPDATE board_pushes SET attempts = 2, first_attempt_at = ?, next_attempt_at = ?")
      .run(NOW.toISOString(), "2026-10-08T17:18:13.102Z");
    const later = new Date("2026-10-08T17:15:00.000Z");
    expect(queueBoardPush(t.db, c.id, BASE, later)).toBe(first);
    const all = rows();
    expect(all).toHaveLength(1);
    expect(all[0].next_attempt_at).toBe(later.toISOString());   // due now
    expect(all[0].attempts).toBe(2);                            // the 24 h clock keeps running
    expect(JSON.parse(all[0].payload).forwarded_at).toBe(NOW.toISOString());
  });

  it("gives a row that gave up a fresh 24 hours", () => {
    const c = contact();
    inbound(c.id, "call me", "2026-10-08T17:01:02.000Z", "IN1");
    queueBoardPush(t.db, c.id, BASE, NOW);
    t.db.prepare("UPDATE board_pushes SET attempts = 28, first_attempt_at = ?, failed_at = ?, last_error = 'board answered 500'")
      .run(NOW.toISOString(), "2026-10-09T17:13:13.102Z");
    const later = new Date("2026-10-10T09:00:00.000Z");
    queueBoardPush(t.db, c.id, BASE, later);
    expect(rows()[0]).toMatchObject({
      attempts: 0, first_attempt_at: null, failed_at: null, next_attempt_at: later.toISOString(),
    });
  });

  it("leaves a sent row alone", () => {
    const c = contact();
    inbound(c.id, "call me", "2026-10-08T17:01:02.000Z", "IN1");
    queueBoardPush(t.db, c.id, BASE, NOW);
    t.db.prepare("UPDATE board_pushes SET attempts = 1, sent_at = ?, next_attempt_at = ?")
      .run(NOW.toISOString(), NOW.toISOString());
    queueBoardPush(t.db, c.id, BASE, new Date("2026-10-08T18:00:00.000Z"));
    expect(rows()[0]).toMatchObject({ attempts: 1, sent_at: NOW.toISOString(), next_attempt_at: NOW.toISOString() });
  });

  it("queues a second row for a newer message", () => {
    const c = contact();
    inbound(c.id, "first", "2026-10-08T16:00:00.000Z", "IN1");
    queueBoardPush(t.db, c.id, BASE, NOW);
    inbound(c.id, "second", "2026-10-08T17:30:00.000Z", "IN2");
    queueBoardPush(t.db, c.id, BASE, new Date("2026-10-08T17:31:00.000Z"));
    expect(rows().map((r) => JSON.parse(r.payload).reply.text)).toEqual(["first", "second"]);
  });

  it("writes nothing when there is nothing to push", () => {
    expect(queueBoardPush(t.db, 999, BASE, NOW)).toBeNull();
    expect(rows()).toHaveLength(0);
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx vitest run tests/domain/board-push.test.ts`

Expected: FAIL with `Error: Failed to load url ../../src/domain/board-push.js ... Does the file exist?`

- [ ] **Step 3: Write the first half of the module**

Create `src/domain/board-push.ts`:

```ts
import type Database from "better-sqlite3";
import { getContactFacts } from "./contact-facts.js";

/**
 * The body of POST /front/inbound/drip, the Quopilot front office's drip
 * contract (Quopilot plan 2026-10-08-front-office-00-master, "Drip inbound contract").
 * Absent text is "", never null; only `facts` and its fields may be null.
 */
export interface DripForwardEvent {
  event: "forward";
  id: string;
  forwarded_at: string;
  contact: { drip_contact_id: number; name: string; company: string; phone: string };
  reply: { text: string; received_at: string };
  campaign: string;
  facts: {
    legal_name: string | null;
    dba: string | null;
    lane: string | null;
    trade: string | null;
    city: string | null;
    county: string | null;
    product: string | null;
  } | null;
  conversation_url: string;
}

const RETRY_STEPS_MIN = [1, 5, 15, 60];
const GIVE_UP_AFTER_MIN = 24 * 60;

/** The front office's idempotency key. Changing it turns every retry into a new card. */
export function forwardEventId(contactId: number, inboundId: number): string {
  return `drip-forward-${contactId}-${inboundId}`;
}

/**
 * When to try again after `attempts` failed tries, counted from the first
 * try: 1, 5, 15 and 60 minutes, then every hour until 24 hours. Null means
 * give up. Quopilot's front_inbound worker runs the same schedule.
 */
export function nextBoardAttemptAt(firstAt: Date, attempts: number): Date | null {
  if (attempts < 1) return firstAt;
  const offsetMin = attempts <= RETRY_STEPS_MIN.length
    ? RETRY_STEPS_MIN[attempts - 1]
    : 60 * (attempts - RETRY_STEPS_MIN.length + 1);
  if (offsetMin > GIVE_UP_AFTER_MIN) return null;
  return new Date(firstAt.getTime() + offsetMin * 60_000);
}

/** A stored time as ISO UTC. SQLite's datetime('now') shape carries no zone and is UTC. */
function isoFromStored(s: string): string {
  const v = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(s) ? `${s.replace(" ", "T")}Z` : s;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? s : d.toISOString();
}

interface ContactRow {
  id: number; phone: string; contact_name: string | null;
  first_name: string | null; last_name: string | null; company: string | null;
}

/**
 * The event for the contact's latest inbound message, the one Forward emails,
 * or null when there is no such contact or nothing has come in.
 */
export function buildForwardEvent(
  db: Database.Database, contactId: number, publicBaseUrl: string, now: Date,
): { inboundId: number; event: DripForwardEvent } | null {
  const contact = db.prepare(
    "SELECT id, phone, contact_name, first_name, last_name, company FROM contacts WHERE id = ?",
  ).get(contactId) as ContactRow | undefined;
  if (!contact) return null;

  // The same pick as forwardLatestInbound, so the board and the email agree.
  const latest = db.prepare(`
    SELECT id, body, received_at FROM inbound_messages WHERE contact_id = ?
    ORDER BY received_at DESC, id DESC LIMIT 1
  `).get(contactId) as { id: number; body: string | null; received_at: string } | undefined;
  if (!latest) return null;

  // The same query forwardLatestInbound uses, so the board names the campaign the email does.
  const campaign = db.prepare(`
    SELECT cmp.name AS name
    FROM scheduled_sends s
    JOIN enrollments e ON e.id = s.enrollment_id
    JOIN campaigns cmp ON cmp.id = e.campaign_id
    WHERE e.contact_id = ? AND s.status = 'sent' AND s.sent_at <= ?
    ORDER BY s.sent_at DESC LIMIT 1
  `).get(contactId, latest.received_at) as { name: string } | undefined;

  const f = getContactFacts(db, contact.phone);
  const t = (v: string | null | undefined): string => (v ?? "").trim();
  return {
    inboundId: latest.id,
    event: {
      event: "forward",
      id: forwardEventId(contact.id, latest.id),
      forwarded_at: now.toISOString(),
      contact: {
        drip_contact_id: contact.id,
        // No phone fallback here: the board falls back to facts.legal_name, then the phone.
        name: t(contact.contact_name) || `${t(contact.first_name)} ${t(contact.last_name)}`.trim(),
        company: t(contact.company),
        phone: contact.phone,
      },
      reply: { text: latest.body ?? "", received_at: isoFromStored(latest.received_at) },
      campaign: campaign?.name ?? "",
      facts: f
        ? {
            legal_name: f.legal_name, dba: f.dba, lane: f.lane, trade: f.trade,
            city: f.city, county: f.county, product: f.product,
          }
        : null,
      conversation_url: `${publicBaseUrl.replace(/\/+$/, "")}/contacts/${contact.id}`,
    },
  };
}

/**
 * Queues the push for the contact's latest inbound message and returns the
 * row id, or null when there is nothing to push. One row per message. Pressing
 * Forward again keeps the first payload, makes a waiting row due now, and
 * gives a row that gave up a fresh 24 hours. A sent row is left alone.
 */
export function queueBoardPush(
  db: Database.Database, contactId: number, publicBaseUrl: string, now: Date,
): number | null {
  const built = buildForwardEvent(db, contactId, publicBaseUrl, now);
  if (!built) return null;
  const nowIso = now.toISOString();
  db.prepare(`
    INSERT INTO board_pushes (idempotency_id, contact_id, inbound_id, payload, next_attempt_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(idempotency_id) DO UPDATE SET
      next_attempt_at  = excluded.next_attempt_at,
      attempts         = CASE WHEN board_pushes.failed_at IS NULL THEN board_pushes.attempts ELSE 0 END,
      first_attempt_at = CASE WHEN board_pushes.failed_at IS NULL THEN board_pushes.first_attempt_at ELSE NULL END,
      failed_at        = NULL
    WHERE board_pushes.sent_at IS NULL
  `).run(built.event.id, contactId, built.inboundId, JSON.stringify(built.event), nowIso, nowIso);
  const row = db.prepare("SELECT id FROM board_pushes WHERE idempotency_id = ?")
    .get(built.event.id) as { id: number };
  return row.id;
}
```

- [ ] **Step 4: Run it to see it pass**

Run: `npx vitest run tests/domain/board-push.test.ts && npx tsc -p tsconfig.json --noEmit`

Expected: PASS, 15 tests; `tsc` prints nothing.

- [ ] **Step 5: Commit**

```bash
git add src/domain/board-push.ts tests/domain/board-push.test.ts
git commit -F - <<'EOF'
feat(board-push): build and queue the forward event

The event follows the front office's drip inbound contract. It picks the same
latest message and the same campaign forwardLatestInbound emails. One row
per message: a second Forward keeps the first payload, makes a waiting row
due now, and gives a row that gave up a fresh 24 hours.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 4: Send, retry and give up (master 2.1)

**Files:**
- Modify: `src/domain/board-push.ts` (add one import, append the second half)
- Test: `tests/domain/board-push-send.test.ts`

**Interfaces:**
- Consumes: everything Task 3 produced; `type BoardState` from
  `src/lib/forward-label.ts` (Task 2).
- Produces:
  - `interface BoardFetchInit { method: "POST"; headers: Record<string, string>; body: string; signal: AbortSignal }`
  - `interface BoardFetchResponse { status: number; text(): Promise<string> }`
  - `type BoardFetch = (url: string, init: BoardFetchInit) => Promise<BoardFetchResponse>`
  - `interface BoardPushDeps { db; url: string; token: string; publicBaseUrl: string; fetch: BoardFetch; now: () => Date; timeoutMs: number }`
  - `BOARD_PUSH_TIMEOUT_MS = 5_000`, `CLAIM_LEASE_MS = 60_000`, `RETRY_BATCH = 5`
  - `createBoardPush(cfg: { url: string; token: string }, opts: BoardPushOptions): BoardPushDeps | null`
    where `BoardPushOptions = { db; publicBaseUrl: string; fetch?; now?; timeoutMs?; log?: (m: string) => void }`
  - `type AttemptOutcome = "sent" | "retry" | "gave_up" | "skipped"`
  - `attemptBoardPush(deps: BoardPushDeps, pushId: number, now: Date): Promise<AttemptOutcome>`
  - `interface RetryPassResult { sent: number; retry: number; gaveUp: number }`
  - `retryDueBoardPushes(deps: BoardPushDeps, now: Date): Promise<RetryPassResult>`
  - `latestInboundBoardState(db: Database.Database, contactId: number): BoardState`
  - `interface PushLog { error(obj: object, msg: string): void }` (Fastify's `req.log` fits)
  - `queueForwardPush(push: BoardPushDeps | null | undefined, contactId: number, log: PushLog): number | null`
  - `tryForwardPushNow(push: BoardPushDeps | null | undefined, pushId: number | null, log: PushLog): Promise<void>`

- [ ] **Step 1: Write the failing test**

Create `tests/domain/board-push-send.test.ts`:

```ts
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { freshTestDb } from "../helpers/db.js";
import { upsertContact } from "../../src/domain/contacts.js";
import {
  queueBoardPush, attemptBoardPush, retryDueBoardPushes, createBoardPush, latestInboundBoardState,
  queueForwardPush, tryForwardPushNow, RETRY_BATCH,
  type BoardFetch, type BoardFetchInit, type BoardPushDeps,
} from "../../src/domain/board-push.js";

let t: ReturnType<typeof freshTestDb>;
beforeEach(() => { t = freshTestDb(); });
afterEach(() => { t.cleanup(); vi.restoreAllMocks(); });

const T0 = new Date("2026-10-08T17:13:13.102Z");
const URL_ = "https://board.test/api/inbound/drip";
const TOKEN = "tok-secret-123";

type Answer = number | Error | "hang";
/** A fake fetch that answers from a script; the last answer repeats. */
function fakeFetch(...answers: Answer[]) {
  const calls: Array<{ url: string; init: BoardFetchInit }> = [];
  const fetch: BoardFetch = async (url, init) => {
    calls.push({ url, init });
    const a = answers.length > 1 ? answers.shift()! : answers[0];
    if (a === "hang") {
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => reject(new Error("The operation was aborted")));
      });
    }
    if (a instanceof Error) throw a;
    return { status: a, text: async () => (a >= 400 ? `{"error":"status ${a}"}` : `{"ok":true}`) };
  };
  return { fetch, calls };
}
function deps(fetch: BoardFetch, clock: { now: Date } = { now: T0 }, timeoutMs = 5_000): BoardPushDeps {
  return { db: t.db, url: URL_, token: TOKEN, publicBaseUrl: "https://review.example", fetch, now: () => clock.now, timeoutMs };
}
let contactSeq = 0;
function queued(at = T0): number {
  contactSeq++;
  const c = upsertContact(t.db, {
    phone: `+1305555${String(contactSeq).padStart(4, "0")}`, type: "", firstName: "", lastName: "",
    company: "", contactName: `Lead ${contactSeq}`,
  });
  t.db.prepare("INSERT INTO inbound_messages (contact_id, twilio_message_sid, body, received_at) VALUES (?, ?, 'call me', ?)")
    .run(c.id, `IN${contactSeq}`, "2026-10-08T17:01:02.000Z");
  return queueBoardPush(t.db, c.id, "https://review.example", at)!;
}
function row(id: number) {
  return t.db.prepare("SELECT * FROM board_pushes WHERE id = ?").get(id) as Record<string, any>;
}
const log = () => ({ lines: [] as Array<{ obj: object; msg: string }>, error(obj: object, msg: string) { this.lines.push({ obj, msg }); } });

describe("attemptBoardPush", () => {
  it("posts the frozen payload with the bearer token and marks the row sent", async () => {
    const id = queued();
    const f = fakeFetch(202);
    expect(await attemptBoardPush(deps(f.fetch), id, T0)).toBe("sent");
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0].url).toBe(URL_);
    expect(f.calls[0].init.method).toBe("POST");
    expect(f.calls[0].init.headers).toEqual({ "content-type": "application/json", authorization: `Bearer ${TOKEN}` });
    expect(f.calls[0].init.body).toBe(row(id).payload);
    expect(row(id)).toMatchObject({ attempts: 1, first_attempt_at: T0.toISOString(), sent_at: T0.toISOString(), last_error: null });
  });

  it("schedules the next try 1 minute after the first and records the board's answer", async () => {
    const id = queued();
    expect(await attemptBoardPush(deps(fakeFetch(500).fetch), id, T0)).toBe("retry");
    expect(row(id)).toMatchObject({
      attempts: 1, first_attempt_at: T0.toISOString(), sent_at: null, failed_at: null,
      next_attempt_at: new Date(T0.getTime() + 60_000).toISOString(),
      last_error: 'board answered 500: {"error":"status 500"}',
    });
  });

  it("gives up at once on 401, since an unknown or revoked token never fixes itself mid-schedule", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const id = queued();
    expect(await attemptBoardPush(deps(fakeFetch(401).fetch), id, T0)).toBe("gave_up");
    expect(row(id)).toMatchObject({
      attempts: 1, sent_at: null, failed_at: T0.toISOString(),
      last_error: 'board answered 401: {"error":"status 401"}',
    });
    expect(err).toHaveBeenCalledWith(expect.stringContaining("never retried"));
  });

  it("retries a 503, which means front office or source_drip is off for now", async () => {
    const id = queued();
    expect(await attemptBoardPush(deps(fakeFetch(503).fetch), id, T0)).toBe("retry");
    expect(row(id)).toMatchObject({
      attempts: 1, sent_at: null, failed_at: null,
      next_attempt_at: new Date(T0.getTime() + 60_000).toISOString(),
      last_error: 'board answered 503: {"error":"status 503"}',
    });
  });

  it("gives up waiting after the timeout", async () => {
    const id = queued();
    expect(await attemptBoardPush(deps(fakeFetch("hang").fetch, { now: T0 }, 20), id, T0)).toBe("retry");
    expect(row(id).last_error).toBe("no answer within 20 ms");
  });

  it("records a network failure", async () => {
    const id = queued();
    expect(await attemptBoardPush(deps(fakeFetch(new Error("connect ECONNREFUSED")).fetch), id, T0)).toBe("retry");
    expect(row(id).last_error).toBe("request failed: connect ECONNREFUSED");
  });

  it("never writes the token or the URL into last_error", async () => {
    const id = queued();
    await attemptBoardPush(deps(fakeFetch(403).fetch), id, T0);
    expect(row(id).last_error).toBe('board answered 403: {"error":"status 403"}');
  });

  it("skips a row that is not due, so the route and a pass never post it twice", async () => {
    const id = queued();
    const f = fakeFetch("hang");
    const slow = attemptBoardPush(deps(f.fetch, { now: T0 }, 50), id, T0);
    expect(await attemptBoardPush(deps(fakeFetch(202).fetch), id, T0)).toBe("skipped");
    await slow;
    expect(f.calls).toHaveLength(1);
  });

  // Review focus 4: a deploy restarts the box in the middle of a try.
  it("frees a row claimed by a try that never finished once the 60 s lease runs out", async () => {
    const id = queued();
    // The claim a crashed process left behind: due again at T0 + 60 s, attempts unchanged.
    t.db.prepare("UPDATE board_pushes SET next_attempt_at = ? WHERE id = ?")
      .run(new Date(T0.getTime() + 60_000).toISOString(), id);
    const f = fakeFetch(202);
    expect(await retryDueBoardPushes(deps(f.fetch), new Date(T0.getTime() + 59_000))).toEqual({ sent: 0, retry: 0, gaveUp: 0 });
    expect(await retryDueBoardPushes(deps(f.fetch), new Date(T0.getTime() + 60_000))).toEqual({ sent: 1, retry: 0, gaveUp: 0 });
    expect(f.calls).toHaveLength(1);
  });

  it("skips a sent row", async () => {
    const id = queued();
    await attemptBoardPush(deps(fakeFetch(202).fetch), id, T0);
    const f = fakeFetch(202);
    expect(await attemptBoardPush(deps(f.fetch), id, T0)).toBe("skipped");
    expect(f.calls).toHaveLength(0);
  });
});

describe("retryDueBoardPushes", () => {
  it("follows 1, 5, 15, 60 minutes then hourly, and gives up after 24 hours with the error kept", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const id = queued();
    const f = fakeFetch(503);
    const clock = { now: T0 };
    const d = deps(f.fetch, clock);
    expect(await attemptBoardPush(d, id, T0)).toBe("retry");     // the route's try

    const tries: number[] = [];
    for (let minute = 1; minute <= 24 * 60 + 5; minute++) {
      clock.now = new Date(T0.getTime() + minute * 60_000);
      const before = f.calls.length;
      await retryDueBoardPushes(d, clock.now);
      if (f.calls.length > before) tries.push(minute);
    }
    expect(tries.slice(0, 6)).toEqual([1, 5, 15, 60, 120, 180]);
    expect(tries[tries.length - 1]).toBe(24 * 60);
    expect(f.calls).toHaveLength(28);
    expect(row(id)).toMatchObject({
      attempts: 28, sent_at: null, failed_at: new Date(T0.getTime() + 24 * 60 * 60_000).toISOString(),
      last_error: 'board answered 503: {"error":"status 503"}',
    });
    expect(err).toHaveBeenCalledWith(expect.stringContaining(`gave up on push ${id} after 28 tries`));
  });

  it("delivers on a later try", async () => {
    const id = queued();
    const f = fakeFetch(500, 202);
    const d = deps(f.fetch);
    await attemptBoardPush(d, id, T0);
    const at = new Date(T0.getTime() + 60_000);
    expect(await retryDueBoardPushes(d, at)).toEqual({ sent: 1, retry: 0, gaveUp: 0 });
    expect(row(id)).toMatchObject({ attempts: 2, sent_at: at.toISOString(), last_error: null });
  });

  it("lands a row that met 503s once front office takes drip leads again", async () => {
    const id = queued();
    const f = fakeFetch(503, 503, 202);
    const d = deps(f.fetch);
    await attemptBoardPush(d, id, T0);
    await retryDueBoardPushes(d, new Date(T0.getTime() + 60_000));
    const at = new Date(T0.getTime() + 5 * 60_000);
    expect(await retryDueBoardPushes(d, at)).toEqual({ sent: 1, retry: 0, gaveUp: 0 });
    expect(row(id)).toMatchObject({ attempts: 3, sent_at: at.toISOString(), failed_at: null, last_error: null });
  });

  it("tries at most RETRY_BATCH rows a pass, oldest first", async () => {
    const ids = Array.from({ length: RETRY_BATCH + 2 }, (_, i) => queued(new Date(T0.getTime() + i * 1000)));
    const f = fakeFetch(202);
    const r = await retryDueBoardPushes(deps(f.fetch), new Date(T0.getTime() + 60_000));
    expect(r.sent).toBe(RETRY_BATCH);
    expect(ids.map((id) => row(id).sent_at !== null)).toEqual([true, true, true, true, true, false, false]);
  });
});

describe("latestInboundBoardState", () => {
  it("follows the latest message's row: none, pending, sent, failed", async () => {
    const c = upsertContact(t.db, { phone: "+13055550100", type: "", firstName: "", lastName: "", company: "", contactName: "M" });
    expect(latestInboundBoardState(t.db, c.id)).toBeNull();
    t.db.prepare("INSERT INTO inbound_messages (contact_id, twilio_message_sid, body, received_at) VALUES (?, 'IN1', 'hi', ?)")
      .run(c.id, "2026-10-08T17:00:00.000Z");
    expect(latestInboundBoardState(t.db, c.id)).toBeNull();
    const id = queueBoardPush(t.db, c.id, "https://r", T0)!;
    expect(latestInboundBoardState(t.db, c.id)).toBe("pending");
    t.db.prepare("UPDATE board_pushes SET failed_at = ? WHERE id = ?").run(T0.toISOString(), id);
    expect(latestInboundBoardState(t.db, c.id)).toBe("failed");
    t.db.prepare("UPDATE board_pushes SET failed_at = NULL, sent_at = ? WHERE id = ?").run(T0.toISOString(), id);
    expect(latestInboundBoardState(t.db, c.id)).toBe("sent");
    t.db.prepare("INSERT INTO inbound_messages (contact_id, twilio_message_sid, body, received_at) VALUES (?, 'IN2', 'again', ?)")
      .run(c.id, "2026-10-08T18:00:00.000Z");
    expect(latestInboundBoardState(t.db, c.id)).toBeNull();
  });
});

describe("createBoardPush", () => {
  const opts = (lines: string[]) => ({ db: t.db, publicBaseUrl: "https://r", log: (m: string) => { lines.push(m); } });

  it("is off and silent with neither variable set", () => {
    const lines: string[] = [];
    expect(createBoardPush({ url: "", token: "" }, opts(lines))).toBeNull();
    expect(lines).toEqual([]);
  });

  it("is off with one line when only one is set, and never echoes the token", () => {
    const lines: string[] = [];
    expect(createBoardPush({ url: "", token: TOKEN }, opts(lines))).toBeNull();
    expect(createBoardPush({ url: URL_, token: "" }, opts(lines))).toBeNull();
    expect(lines).toEqual([
      "[board-push] off: BOARD_INBOUND_URL is not set",
      "[board-push] off: BOARD_INBOUND_TOKEN is not set",
    ]);
  });

  it("is off for a value that is not a web URL", () => {
    const lines: string[] = [];
    expect(createBoardPush({ url: "quopilot-api.fly.dev/front/inbound/drip", token: TOKEN }, opts(lines))).toBeNull();
    expect(createBoardPush({ url: "ftp://board.test/x", token: TOKEN }, opts(lines))).toBeNull();
    expect(lines).toHaveLength(2);
    expect(lines.join("\n")).not.toContain(TOKEN);
  });

  it("is on with both, logs the host only, and defaults to a 5 s deadline", () => {
    const lines: string[] = [];
    const d = createBoardPush({ url: URL_, token: TOKEN }, opts(lines))!;
    expect(d.url).toBe(URL_);
    expect(d.token).toBe(TOKEN);
    expect(d.timeoutMs).toBe(5_000);
    expect(lines).toEqual(["[board-push] on: board.test"]);
  });
});

describe("route helpers never throw", () => {
  it("queueForwardPush does nothing with the push off", () => {
    expect(queueForwardPush(null, 1, log())).toBeNull();
  });

  it("queueForwardPush logs and returns null when the queue write fails", () => {
    const l = log();
    const c = upsertContact(t.db, { phone: "+13055550100", type: "", firstName: "", lastName: "", company: "", contactName: "M" });
    t.db.prepare("INSERT INTO inbound_messages (contact_id, twilio_message_sid, body, received_at) VALUES (?, 'IN1', 'hi', ?)")
      .run(c.id, "2026-10-08T17:00:00.000Z");
    t.db.exec("DROP TABLE board_pushes");
    expect(queueForwardPush(deps(fakeFetch(202).fetch), c.id, l)).toBeNull();
    expect(l.lines[0].msg).toBe("board push could not be queued");
  });

  it("tryForwardPushNow logs a failed try and leaves the row for the scheduler", async () => {
    const l = log();
    const id = queued();
    await tryForwardPushNow(deps(fakeFetch(500).fetch), id, l);
    expect(l.lines).toHaveLength(1);
    expect(l.lines[0].msg).toBe("board push failed; the scheduler retries it");
    expect(row(id).attempts).toBe(1);
  });

  it("tryForwardPushNow swallows a database fault", async () => {
    const l = log();
    const id = queued();
    t.db.exec("DROP TABLE board_pushes");
    await expect(tryForwardPushNow(deps(fakeFetch(202).fetch), id, l)).resolves.toBeUndefined();
    expect(l.lines[0].msg).toBe("board push attempt threw");
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx vitest run tests/domain/board-push-send.test.ts`

Expected: 23 failed, with `TypeError: attemptBoardPush is not a function` (and
the same for `retryDueBoardPushes`, `latestInboundBoardState`,
`createBoardPush`, `queueForwardPush`, `tryForwardPushNow`).

- [ ] **Step 3: Add the import**

In `src/domain/board-push.ts`, find:

```ts
import { getContactFacts } from "./contact-facts.js";
```

Replace with:

```ts
import { getContactFacts } from "./contact-facts.js";
import type { BoardState } from "../lib/forward-label.js";
```

- [ ] **Step 4: Append the second half**

Append to the end of `src/domain/board-push.ts`:

```ts

export interface BoardFetchInit {
  method: "POST";
  headers: Record<string, string>;
  body: string;
  signal: AbortSignal;
}
export interface BoardFetchResponse {
  status: number;
  text(): Promise<string>;
}
/** The slice of fetch the push uses, so tests hand in a fake. */
export type BoardFetch = (url: string, init: BoardFetchInit) => Promise<BoardFetchResponse>;

export interface BoardPushDeps {
  db: Database.Database;
  /** BOARD_INBOUND_URL, the full endpoint: https://quopilot-api.fly.dev/front/inbound/drip */
  url: string;
  /** BOARD_INBOUND_TOKEN, Coverage's fod_ drip token from `pnpm front token create`. Never logged. */
  token: string;
  /** APP_BASE_URL, for conversation_url. */
  publicBaseUrl: string;
  fetch: BoardFetch;
  now: () => Date;
  /** One try's deadline. BOARD_PUSH_TIMEOUT_MS in production. */
  timeoutMs: number;
}

export const BOARD_PUSH_TIMEOUT_MS = 5_000;
/** A claimed row stays out of other passes this long. A crash mid-try frees it after. */
export const CLAIM_LEASE_MS = 60_000;
/** Rows one scheduler tick tries at most, so a dead board costs a tick 25 s at worst. */
export const RETRY_BATCH = 5;

export interface BoardPushOptions {
  db: Database.Database;
  publicBaseUrl: string;
  fetch?: BoardFetch;
  now?: () => Date;
  timeoutMs?: number;
  log?: (message: string) => void;
}

/**
 * The push's dependencies, or null when it is off. Off unless
 * BOARD_INBOUND_URL and BOARD_INBOUND_TOKEN are both set. A half-set or
 * malformed value logs one line and stays off; it never stops the box, and no
 * line echoes the token.
 */
export function createBoardPush(
  cfg: { url: string; token: string }, opts: BoardPushOptions,
): BoardPushDeps | null {
  const log = opts.log ?? ((m: string) => console.log(m));
  const url = cfg.url.trim();
  const token = cfg.token.trim();
  if (!url && !token) return null;
  if (!url || !token) {
    log(`[board-push] off: ${url ? "BOARD_INBOUND_TOKEN" : "BOARD_INBOUND_URL"} is not set`);
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    log("[board-push] off: BOARD_INBOUND_URL is not a URL");
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    log("[board-push] off: BOARD_INBOUND_URL must start with https:// or http://");
    return null;
  }
  log(`[board-push] on: ${parsed.host}`);
  return {
    db: opts.db,
    url,
    token,
    publicBaseUrl: opts.publicBaseUrl,
    fetch: opts.fetch ?? ((u, init) => fetch(u, init)),
    now: opts.now ?? (() => new Date()),
    timeoutMs: opts.timeoutMs ?? BOARD_PUSH_TIMEOUT_MS,
  };
}

async function postEvent(
  deps: BoardPushDeps, payload: string,
): Promise<{ ok: true } | { ok: false; error: string; giveUp: boolean }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), deps.timeoutMs);
  try {
    const res = await deps.fetch(deps.url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${deps.token}` },
      body: payload,
      signal: ctrl.signal,
    });
    if (res.status >= 200 && res.status < 300) return { ok: true };
    let detail = "";
    try {
      detail = (await res.text()).slice(0, 200);
    } catch {
      // The status says enough.
    }
    // 401: an unknown or revoked token, which no retry fixes. 503 (front office
    // or source_drip off), 400 and every other status retry on the schedule.
    return {
      ok: false,
      error: `board answered ${res.status}${detail ? `: ${detail}` : ""}`,
      giveUp: res.status === 401,
    };
  } catch (e) {
    if (ctrl.signal.aborted) return { ok: false, error: `no answer within ${deps.timeoutMs} ms`, giveUp: false };
    return { ok: false, error: `request failed: ${e instanceof Error ? e.message : String(e)}`, giveUp: false };
  } finally {
    clearTimeout(timer);
  }
}

export type AttemptOutcome = "sent" | "retry" | "gave_up" | "skipped";

/**
 * One try for one row. It claims the row first, so the route's try and a
 * scheduler pass never post the same row at once ("skipped" means someone
 * else holds it, it is not due, or it is settled). A 401 gives up at once;
 * any other failure retries on the schedule. A network fault never throws:
 * the outcome and last_error say what happened.
 */
export async function attemptBoardPush(deps: BoardPushDeps, pushId: number, now: Date): Promise<AttemptOutcome> {
  const nowIso = now.toISOString();
  const claimed = deps.db.prepare(`
    UPDATE board_pushes SET next_attempt_at = ?
    WHERE id = ? AND sent_at IS NULL AND failed_at IS NULL AND next_attempt_at <= ?
  `).run(new Date(now.getTime() + CLAIM_LEASE_MS).toISOString(), pushId, nowIso).changes === 1;
  if (!claimed) return "skipped";

  const row = deps.db.prepare("SELECT payload, attempts, first_attempt_at FROM board_pushes WHERE id = ?")
    .get(pushId) as { payload: string; attempts: number; first_attempt_at: string | null };
  const firstAt = row.first_attempt_at ?? nowIso;
  const attempts = row.attempts + 1;
  const result = await postEvent(deps, row.payload);

  if (result.ok) {
    deps.db.prepare(`
      UPDATE board_pushes SET sent_at = ?, attempts = ?, first_attempt_at = ?, last_error = NULL WHERE id = ?
    `).run(nowIso, attempts, firstAt, pushId);
    return "sent";
  }
  const next = result.giveUp ? null : nextBoardAttemptAt(new Date(firstAt), attempts);
  if (next) {
    deps.db.prepare(`
      UPDATE board_pushes SET attempts = ?, first_attempt_at = ?, next_attempt_at = ?, last_error = ?
      WHERE id = ? AND sent_at IS NULL
    `).run(attempts, firstAt, next.toISOString(), result.error, pushId);
    return "retry";
  }
  deps.db.prepare(`
    UPDATE board_pushes SET attempts = ?, first_attempt_at = ?, failed_at = ?, last_error = ?
    WHERE id = ? AND sent_at IS NULL
  `).run(attempts, firstAt, nowIso, result.error, pushId);
  console.error(result.giveUp
    ? `[board-push] gave up on push ${pushId}: ${result.error} (an unknown or revoked token is never retried)`
    : `[board-push] gave up on push ${pushId} after ${attempts} tries over 24 h: ${result.error}`);
  return "gave_up";
}

export interface RetryPassResult { sent: number; retry: number; gaveUp: number }

/** The scheduler's pass: due rows, oldest first, RETRY_BATCH at most. */
export async function retryDueBoardPushes(deps: BoardPushDeps, now: Date): Promise<RetryPassResult> {
  const due = deps.db.prepare(`
    SELECT id FROM board_pushes
    WHERE sent_at IS NULL AND failed_at IS NULL AND next_attempt_at <= ?
    ORDER BY next_attempt_at, id LIMIT ?
  `).all(now.toISOString(), RETRY_BATCH) as Array<{ id: number }>;
  const out: RetryPassResult = { sent: 0, retry: 0, gaveUp: 0 };
  for (const { id } of due) {
    const outcome = await attemptBoardPush(deps, id, now);
    if (outcome === "sent") out.sent++;
    else if (outcome === "retry") out.retry++;
    else if (outcome === "gave_up") out.gaveUp++;
  }
  return out;
}

/** Where the push for the contact's latest inbound message stands, for the thread header. */
export function latestInboundBoardState(db: Database.Database, contactId: number): BoardState {
  const row = db.prepare(`
    SELECT bp.sent_at, bp.failed_at FROM board_pushes bp
    WHERE bp.contact_id = ? AND bp.inbound_id = (
      SELECT id FROM inbound_messages WHERE contact_id = ?
      ORDER BY received_at DESC, id DESC LIMIT 1
    )
  `).get(contactId, contactId) as { sent_at: string | null; failed_at: string | null } | undefined;
  if (!row) return null;
  if (row.sent_at) return "sent";
  if (row.failed_at) return "failed";
  return "pending";
}

/** What the route logs through: Fastify's req.log fits it. */
export interface PushLog {
  error(obj: object, msg: string): void;
}

/** The route's queue step. Never throws: a fault here must not stop the email. */
export function queueForwardPush(
  push: BoardPushDeps | null | undefined, contactId: number, log: PushLog,
): number | null {
  if (!push) return null;
  try {
    return queueBoardPush(push.db, contactId, push.publicBaseUrl, push.now());
  } catch (e) {
    log.error({ contactId, detail: e instanceof Error ? e.message : String(e) }, "board push could not be queued");
    return null;
  }
}

/** The route's one try, after the email. Never throws; the scheduler retries what this misses. */
export async function tryForwardPushNow(
  push: BoardPushDeps | null | undefined, pushId: number | null, log: PushLog,
): Promise<void> {
  if (!push || pushId === null) return;
  try {
    const outcome = await attemptBoardPush(push, pushId, push.now());
    if (outcome === "retry" || outcome === "gave_up") {
      const row = push.db.prepare("SELECT last_error FROM board_pushes WHERE id = ?")
        .get(pushId) as { last_error: string | null } | undefined;
      log.error(
        { pushId, detail: row?.last_error ?? "" },
        outcome === "retry" ? "board push failed; the scheduler retries it" : "board push gave up",
      );
    }
  } catch (e) {
    log.error({ pushId, detail: e instanceof Error ? e.message : String(e) }, "board push attempt threw");
  }
}
```

- [ ] **Step 5: Run the tests to see them pass**

Run: `npx vitest run tests/domain/board-push-send.test.ts tests/domain/board-push.test.ts && npx tsc -p tsconfig.json --noEmit`

Expected: PASS, 23 and 15 tests; `tsc` prints nothing.

- [ ] **Step 6: Commit**

```bash
git add src/domain/board-push.ts tests/domain/board-push-send.test.ts
git commit -F - <<'EOF'
feat(board-push): send, retry on the shared schedule, and give up after 24 h

Each try claims its row with a 60 s lease so the route and a scheduler pass
never post one row at once, and a crash mid-try frees the row when the lease
runs out. Tries wait 5 s at most. A 401 gives up at once; anything else,
503 included, retries, and after 24 hours the row keeps its last error and
the header says it is not on the board. The route-facing wrappers catch
every fault, so Forward never fails over the board.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 5: Forward queues and tries the push; the header line (master 2.1)

**Files:**
- Modify: `src/routes/replies.ts:16` (imports), `:51` (deps interface), `:106`
  and `:122` (`buildThreadData`), `:421-425` (forward route). Line numbers are
  `main`'s.
- Modify: `views/replies/thread.eta:25-27`
- Modify: `src/server.ts:60` (import) and `:197-198` (route registration)
- Test: `tests/routes/replies-board-push.test.ts`

**Interfaces:**
- Consumes: `queueForwardPush`, `tryForwardPushNow`, `latestInboundBoardState`,
  `createBoardPush`, `type BoardPushDeps` (Task 4); `forwardHeaderLabel` (Task 2);
  `Config.boardPush` (Task 1).
- Produces:
  - `ReplyRoutesDeps.boardPush?: BoardPushDeps | null`
  - `buildThreadData(...)` also returns `forwardLabel: string | null` and
    `boardState: BoardState`.
  - In `src/server.ts`, a `const boardPush` that Task 6 passes to the scheduler.

- [ ] **Step 1: Write the failing test**

Create `tests/routes/replies-board-push.test.ts`:

```ts
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import formbody from "@fastify/formbody";
import Database from "better-sqlite3";
import { freshTestDb } from "../helpers/db.js";
import { upsertContact } from "../../src/domain/contacts.js";
import { registerReplyRoutes } from "../../src/routes/replies.js";
import type { BoardFetch, BoardFetchInit, BoardPushDeps } from "../../src/domain/board-push.js";
import type { NumberRegistry } from "../../src/services/number-registry.js";
import type { EmailSender } from "../../src/services/email.js";

let t: ReturnType<typeof freshTestDb>;
beforeEach(() => { t = freshTestDb(); });
afterEach(() => { t.cleanup(); });

const NOW = new Date("2026-10-08T17:13:13.102Z");
const okEmail: EmailSender = { sendEmail: async () => ({ ok: true }) };
const failingEmail: EmailSender = { sendEmail: async () => ({ ok: false, error: "Resend returned 403: nope" }) };
const noRegistry = { get: () => null, getByPhone: () => null, all: () => [], active: () => [], reload: () => {} } as unknown as NumberRegistry;

function fakeFetch(status: number | Error) {
  const calls: BoardFetchInit[] = [];
  const fetch: BoardFetch = async (_url, init) => {
    calls.push(init);
    if (status instanceof Error) throw status;
    return { status, text: async () => "" };
  };
  return { fetch, calls };
}
function boardPush(fetch: BoardFetch): BoardPushDeps {
  return {
    db: t.db, url: "https://board.test/api/inbound/drip", token: "tok", publicBaseUrl: "https://review.example",
    fetch, now: () => NOW, timeoutMs: 5_000,
  };
}
async function app(opts: { email?: EmailSender; push?: BoardPushDeps | null } = {}) {
  const a = Fastify();
  await a.register(formbody);
  registerReplyRoutes(a, {
    db: t.db, registry: noRegistry, publicBaseUrl: "https://review.example",
    emailSender: opts.email ?? okEmail, forwardEmailTo: "lester@example.com", boardPush: opts.push ?? null,
  });
  await a.ready();
  return a;
}
function seed(): number {
  const c = upsertContact(t.db, {
    phone: "+13055550100", type: "", firstName: "", lastName: "", company: "Lopez Bakery LLC", contactName: "Maria Lopez",
  });
  t.db.prepare("INSERT INTO inbound_messages (contact_id, twilio_message_sid, body, received_at) VALUES (?, 'IN1', 'call me after 3', ?)")
    .run(c.id, "2026-10-08T17:01:02.000Z");
  return c.id;
}
const forward = (a: Awaited<ReturnType<typeof app>>, id: number) => a.inject({
  method: "POST", url: `/replies/${id}/forward`, payload: "",
  headers: { "content-type": "application/x-www-form-urlencoded" },
});
function pushes() {
  return t.db.prepare("SELECT * FROM board_pushes").all() as Array<Record<string, any>>;
}
function stampForwardedAt(id: number) {
  // forwardLatestInbound stamps the real clock; pin it so the label is checkable.
  t.db.prepare("UPDATE inbound_messages SET forwarded_at = ? WHERE contact_id = ?").run(NOW.toISOString(), id);
}

describe("POST /replies/:id/forward with the board push on", () => {
  it("emails, pushes once with the contract body, and the header reads '· on the board'", async () => {
    const id = seed();
    const f = fakeFetch(202);
    const a = await app({ push: boardPush(f.fetch) });
    const res = await forward(a, id);
    expect(res.statusCode).toBe(200);
    expect(f.calls).toHaveLength(1);
    const body = JSON.parse(f.calls[0].body);
    expect(body.event).toBe("forward");
    expect(body.id).toMatch(new RegExp(`^drip-forward-${id}-\\d+$`));
    expect(body.reply.text).toBe("call me after 3");
    expect(pushes()[0].sent_at).toBe(NOW.toISOString());
    expect(res.body).toContain("· on the board");

    stampForwardedAt(id);
    const thread = await a.inject({ method: "GET", url: `/replies/thread/${id}` });
    expect(thread.body).toContain("Forwarded Oct 8, 1:13 PM · on the board");
    expect(thread.body).not.toContain("2026-10-08T17:13:13.102Z");
    await a.close();
  });

  it("still pushes when the email fails, and still answers 502", async () => {
    const id = seed();
    const f = fakeFetch(202);
    const a = await app({ email: failingEmail, push: boardPush(f.fetch) });
    const res = await forward(a, id);
    expect(res.statusCode).toBe(502);
    expect(f.calls).toHaveLength(1);
    expect(pushes()[0].sent_at).not.toBeNull();
    // Not emailed, so the button stays, with the board's state beside it.
    const thread = await a.inject({ method: "GET", url: `/replies/thread/${id}` });
    expect(thread.body).toContain("Forward by email");
    expect(thread.body).toContain("On the board");
    await a.close();
  });

  it("answers 200 when the board is down, leaves the row for the scheduler, and says so", async () => {
    const id = seed();
    const a = await app({ push: boardPush(fakeFetch(new Error("connect ECONNREFUSED")).fetch) });
    const res = await forward(a, id);
    expect(res.statusCode).toBe(200);
    expect(pushes()[0]).toMatchObject({ attempts: 1, sent_at: null, last_error: "request failed: connect ECONNREFUSED" });
    stampForwardedAt(id);
    const thread = await a.inject({ method: "GET", url: `/replies/thread/${id}` });
    expect(thread.body).toContain("Forwarded Oct 8, 1:13 PM · sending to the board");
    await a.close();
  });

  it("still emails and answers 200 when queueing the push throws", async () => {
    const id = seed();
    const closed = new Database(":memory:");
    closed.close();
    const f = fakeFetch(202);
    const sent: string[] = [];
    const a = await app({
      email: { sendEmail: async (m) => { sent.push(m.to); return { ok: true }; } },
      push: { ...boardPush(f.fetch), db: closed },
    });
    expect((await forward(a, id)).statusCode).toBe(200);
    expect(sent).toEqual(["lester@example.com"]);
    expect(f.calls).toHaveLength(0);
    await a.close();
  });

  it("queues nothing for an unknown contact or one with nothing inbound", async () => {
    const f = fakeFetch(202);
    const a = await app({ push: boardPush(f.fetch) });
    expect((await forward(a, 999)).statusCode).toBe(404);
    const c = upsertContact(t.db, { phone: "+13055550199", type: "", firstName: "", lastName: "", company: "", contactName: "X" });
    expect((await forward(a, c.id)).statusCode).toBe(409);
    expect(pushes()).toHaveLength(0);
    expect(f.calls).toHaveLength(0);
    await a.close();
  });
});

describe("POST /replies/:id/forward: what people actually do", () => {
  // Review focus 1: a double click sends two POSTs before the first answers.
  it("makes one row and posts one id when Forward is pressed twice at once", async () => {
    const id = seed();
    const f = fakeFetch(202);
    const a = await app({ push: boardPush(f.fetch) });
    const [r1, r2] = await Promise.all([forward(a, id), forward(a, id)]);
    expect([r1.statusCode, r2.statusCode]).toEqual([200, 200]);
    expect(pushes()).toHaveLength(1);
    expect(new Set(f.calls.map((c) => JSON.parse(c.body).id)).size).toBe(1);
    await a.close();
  });

  // Review focus 2: a new text lands while the email is still being sent.
  it("pushes the message the email carried, not one that arrived meanwhile", async () => {
    const id = seed();
    const f = fakeFetch(202);
    const emailed: string[] = [];
    const slowEmail: EmailSender = {
      sendEmail: async (m) => {
        emailed.push(m.html);
        t.db.prepare("INSERT INTO inbound_messages (contact_id, twilio_message_sid, body, received_at) VALUES (?, 'IN2', 'also, my cousin needs a quote', ?)")
          .run(id, "2026-10-08T17:13:14.000Z");
        return { ok: true };
      },
    };
    const a = await app({ email: slowEmail, push: boardPush(f.fetch) });
    await forward(a, id);
    expect(emailed[0]).toContain("call me after 3");
    expect(JSON.parse(f.calls[0].body).reply.text).toBe("call me after 3");
    await a.close();
  });

  // Review focus 5: the email failed and the board gave up; later Forward works.
  it("emails and pushes again when Forward is pressed after the board gave up", async () => {
    const id = seed();
    const down = await app({ email: failingEmail, push: boardPush(fakeFetch(503).fetch) });
    expect((await forward(down, id)).statusCode).toBe(502);
    await down.close();
    t.db.prepare("UPDATE board_pushes SET attempts = 28, failed_at = ?").run(NOW.toISOString());

    const f = fakeFetch(202);
    const up = await app({ push: boardPush(f.fetch) });
    const res = await forward(up, id);
    expect(res.statusCode).toBe(200);
    expect(f.calls).toHaveLength(1);
    expect(pushes()[0]).toMatchObject({ attempts: 1, failed_at: null, sent_at: NOW.toISOString() });
    expect(res.body).toContain("· on the board");
    await up.close();
  });
});

describe("POST /replies/:id/forward with the board push off", () => {
  it("emails only, and the header has no board words", async () => {
    const id = seed();
    const a = await app({ push: null });
    expect((await forward(a, id)).statusCode).toBe(200);
    expect(pushes()).toHaveLength(0);
    stampForwardedAt(id);
    const thread = await a.inject({ method: "GET", url: `/replies/thread/${id}` });
    expect(thread.body).toContain("Forwarded Oct 8, 1:13 PM</span>");
    expect(thread.body).not.toMatch(/the board/i);
    await a.close();
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx vitest run tests/routes/replies-board-push.test.ts`

Expected: 7 failed, 2 passed. Failures include
`expected [] to have a length of 1 but got +0`,
`TypeError: Cannot read properties of undefined (reading 'body')` and
`expected '<div class="flex flex-col h-full">\n …' to contain 'Forwarded Oct 8, 1:13 PM</span>'`.

- [ ] **Step 3: Wire the route**

In `src/routes/replies.ts`, find:

```ts
import type { ForwardFailure } from "../domain/forward.js";
```

Replace with:

```ts
import type { ForwardFailure } from "../domain/forward.js";
import {
  queueForwardPush, tryForwardPushNow, latestInboundBoardState, type BoardPushDeps,
} from "../domain/board-push.js";
import { forwardHeaderLabel } from "../lib/forward-label.js";
```

Find (inside `export interface ReplyRoutesDeps`):

```ts
  emailSender: EmailSender;
  forwardEmailTo: string;
```

Replace with:

```ts
  emailSender: EmailSender;
  /** Coverage's front office in Quopilot. Null or absent when BOARD_INBOUND_URL is unset: Forward only emails. */
  boardPush?: BoardPushDeps | null;
  forwardEmailTo: string;
```

The new line goes before `forwardEmailTo`, not after it: on `main` the line
after `forwardEmailTo` is the reply agent's `agent?` field, which the release
branch lacks, and an insertion next to it conflicts.

Find (in `buildThreadData`):

```ts
  const fwd = latestInboundForwardState(db, contactId);
```

Replace with:

```ts
  const fwd = latestInboundForwardState(db, contactId);
  const board = latestInboundBoardState(db, contactId);
```

Find (in the object `buildThreadData` returns):

```ts
    latestInboundForwardedAt: fwd.forwardedAt, hasInbound: fwd.hasInbound,
```

Replace with:

```ts
    latestInboundForwardedAt: fwd.forwardedAt, hasInbound: fwd.hasInbound,
    forwardLabel: forwardHeaderLabel(fwd.forwardedAt, board), boardState: board,
```

Find (the start of the forward route):

```ts
  app.post("/replies/:id/forward", async (req, reply) => {
    const id = parseInt((req.params as { id: string }).id, 10);
    const result = await forwardLatestInbound(deps.db, deps.emailSender, {
      contactId: id, appBaseUrl: deps.publicBaseUrl, forwardTo: deps.forwardEmailTo,
    });
```

Replace with:

```ts
  app.post("/replies/:id/forward", async (req, reply) => {
    const id = parseInt((req.params as { id: string }).id, 10);
    // The board push is queued before the email, which reads the same latest
    // message, so the board and the inbox always carry the same reply. It is
    // tried once after the email, whatever the email returned, and the
    // scheduler retries the rest. Neither call can throw into this route.
    const boardPushId = queueForwardPush(deps.boardPush, id, req.log);
    const result = await forwardLatestInbound(deps.db, deps.emailSender, {
      contactId: id, appBaseUrl: deps.publicBaseUrl, forwardTo: deps.forwardEmailTo,
    });
    await tryForwardPushNow(deps.boardPush, boardPushId, req.log);
```

Leave the rest of the route as it is (on `main` it ends with `threadData(id)`,
on the release branch with `buildThreadData(deps.db, id, deps.publicBaseUrl)`).

- [ ] **Step 4: Change the header**

In `views/replies/thread.eta`, find:

```eta
          <% if (it.latestInboundForwardedAt) { %>
            <span class="text-xs text-ink-soft">✓ Forwarded <%= it.latestInboundForwardedAt %></span>
          <% } else { %>
```

Replace with:

```eta
          <% if (it.latestInboundForwardedAt) { %>
            <span class="text-xs text-ink-soft"><%= it.forwardLabel %></span>
          <% } else { %><% if (it.boardState === "sent") { %><span class="text-xs text-ink-soft">On the board</span><% } %>
```

Keep the new conditional on the `} else {` line with nothing between the two
tags. Eta trims the newline after a tag but keeps the spaces before it, so a
conditional on its own indented line would add 12 spaces before the "Forward by
email" form even when it renders nothing. `tests/routes/replies-agent.test.ts`
on `main` compares that output byte for byte against
`tests/routes/__snapshots__/replies-agent-off.*.html` and would fail. Never run
vitest with `-u` to make it pass.

- [ ] **Step 5: Build the push in the server and hand it to the routes**

In `src/server.ts`, find:

```ts
import { startCallDigest } from "./scheduler/call-digest.js";
```

Replace with:

```ts
import { startCallDigest } from "./scheduler/call-digest.js";
import { createBoardPush } from "./domain/board-push.js";
```

Find:

```ts
  registerCampaignRoutes(app, { db });
  registerReplyRoutes(app, {
```

Replace with:

```ts
  registerCampaignRoutes(app, { db });
  // Coverage's front office in Quopilot (POST /front/inbound/drip). Null unless
  // BOARD_INBOUND_URL and BOARD_INBOUND_TOKEN are both set.
  const boardPush = createBoardPush(cfg.boardPush, { db, publicBaseUrl: cfg.appBaseUrl });
  registerReplyRoutes(app, {
    boardPush,
```

`boardPush,` goes first in the object on purpose: the last line of that object
differs between the branches (`main` adds `agent`).

- [ ] **Step 6: Run the tests to see them pass**

Run: `npx vitest run tests/routes/ tests/lib/views.test.ts && npx tsc -p tsconfig.json --noEmit`

Expected: all pass, 0 failed. This includes `replies-board-push.test.ts` (9),
the existing `replies.test.ts` (its "Forwarded state after" test still finds
"Forwarded") and `replies-agent.test.ts` with its three byte-for-byte snapshots
unchanged. `tsc` prints nothing.

- [ ] **Step 7: Commit**

```bash
git add src/routes/replies.ts views/replies/thread.eta src/server.ts tests/routes/replies-board-push.test.ts
git commit -F - <<'EOF'
feat(board-push): Forward queues and tries the push; header reads "on the board"

The route queues the push before the email so both carry the same message,
then tries it once after the email whatever the email returned. The thread
header reads "Forwarded Oct 8, 1:13 PM · on the board" in Eastern time, and
"On the board" shows beside the button when only the email failed.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 6: The scheduler tick retries; AGENTS.md rules (master 2.1)

**Files:**
- Modify: `src/scheduler/runner.ts:3` (import), `:13` (deps), `:83-86` (end of
  `runSchedulerTick`). This file is byte-identical on `main` and `e8e418f`.
- Modify: `src/server.ts:224-225` (`startScheduler` call)
- Modify: `AGENTS.md:275` (new section before "## Conventions")
- Test: `tests/scheduler/runner-board-push.test.ts`

**Interfaces:**
- Consumes: `retryDueBoardPushes`, `queueBoardPush`, `type BoardPushDeps`
  (Tasks 3 and 4); `const boardPush` in `src/server.ts` (Task 5).
- Produces: `SchedulerDeps.boardPush?: BoardPushDeps | null`. The hook point is
  the last block of `runSchedulerTick` in `src/scheduler/runner.ts`, after the
  reply-notification sweep. `startScheduler` calls it every 30 seconds, and its
  in-flight guard skips a tick while the last one runs.

- [ ] **Step 1: Write the failing test**

Create `tests/scheduler/runner-board-push.test.ts`:

```ts
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { freshTestDb } from "../helpers/db.js";
import { runSchedulerTick } from "../../src/scheduler/runner.js";
import { upsertContact } from "../../src/domain/contacts.js";
import { queueBoardPush, type BoardFetch, type BoardPushDeps } from "../../src/domain/board-push.js";
import type { NumberRegistry } from "../../src/services/number-registry.js";

let t: ReturnType<typeof freshTestDb>;
beforeEach(() => { t = freshTestDb(); });
afterEach(() => { t.cleanup(); vi.restoreAllMocks(); });

const T0 = new Date("2026-10-08T17:13:13.102Z");
const noRegistry = { get: () => null, getByPhone: () => null, all: () => [], active: () => [], reload: () => {} } as unknown as NumberRegistry;

function tickDeps(boardPush: BoardPushDeps | null) {
  return {
    db: t.db, registry: noRegistry, appBaseUrl: "https://app.example",
    statusCallbackUrl: "https://app.example/webhook/twilio/status", globalTelegramChatId: "g",
    telegram: { notify: async () => ({ ok: true as const }) },
    boardPush,
  };
}
function queuedRow(): number {
  const c = upsertContact(t.db, { phone: "+13055550100", type: "", firstName: "", lastName: "", company: "", contactName: "M" });
  t.db.prepare("INSERT INTO inbound_messages (contact_id, twilio_message_sid, body, received_at) VALUES (?, 'IN1', 'hi', ?)")
    .run(c.id, "2026-10-08T17:01:02.000Z");
  return queueBoardPush(t.db, c.id, "https://app.example", T0)!;
}

describe("runSchedulerTick: board pushes", () => {
  it("sends a due push", async () => {
    const id = queuedRow();
    const calls: string[] = [];
    const fetch: BoardFetch = async (_u, init) => { calls.push(init.body); return { status: 202, text: async () => "" }; };
    vi.spyOn(console, "log").mockImplementation(() => {});
    await runSchedulerTick(tickDeps({
      db: t.db, url: "https://board.test/api/inbound/drip", token: "tok", publicBaseUrl: "https://app.example",
      fetch, now: () => T0, timeoutMs: 5_000,
    }), new Date(T0.getTime() + 60_000));
    expect(calls).toHaveLength(1);
    expect((t.db.prepare("SELECT sent_at FROM board_pushes WHERE id = ?").get(id) as { sent_at: string | null }).sent_at)
      .not.toBeNull();
  });

  it("does nothing with the push off, even with rows waiting", async () => {
    const id = queuedRow();
    await runSchedulerTick(tickDeps(null), new Date(T0.getTime() + 60_000));
    expect(t.db.prepare("SELECT attempts, sent_at FROM board_pushes WHERE id = ?").get(id))
      .toEqual({ attempts: 0, sent_at: null });
  });

  it("keeps a board fault inside its own block", async () => {
    queuedRow();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const closed = { prepare: () => { throw new Error("database is locked"); } } as unknown as BoardPushDeps["db"];
    await expect(runSchedulerTick(tickDeps({
      db: closed, url: "https://board.test/api/inbound/drip", token: "tok", publicBaseUrl: "https://app.example",
      fetch: async () => ({ status: 202, text: async () => "" }), now: () => T0, timeoutMs: 5_000,
    }), T0)).resolves.toBeUndefined();
    expect(err).toHaveBeenCalledWith("[scheduler] board push retry error:", expect.any(Error));
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx vitest run tests/scheduler/runner-board-push.test.ts`

Expected: 2 failed, 1 passed: "sends a due push" with
`expected [] to have a length of 1 but got +0`, and "keeps a board fault inside
its own block" because `console.error` was never called. "does nothing with the
push off" passes already.

- [ ] **Step 3: Add the hook**

In `src/scheduler/runner.ts`, find:

```ts
import { reconcileUnknownSends } from "./reconcile.js";
```

Replace with:

```ts
import { reconcileUnknownSends } from "./reconcile.js";
import { retryDueBoardPushes, type BoardPushDeps } from "../domain/board-push.js";
```

Find (inside `export interface SchedulerDeps extends TickDeps`):

```ts
  globalTelegramChatId: string;
}
```

Replace with:

```ts
  globalTelegramChatId: string;
  /** Coverage's front office in Quopilot. Null or absent when the push is off. */
  boardPush?: BoardPushDeps | null;
}
```

Find (the end of `runSchedulerTick`):

```ts
  } catch (e) {
    console.error("[scheduler] reply notification sweep error:", e);
  }
}
```

Replace with:

```ts
  } catch (e) {
    console.error("[scheduler] reply notification sweep error:", e);
  }

  // Last, and only with the push on. The board holds a second copy of a
  // forward that was already emailed, so it never goes before a campaign
  // send. RETRY_BATCH caps a pass at 5 rows of 5 s each.
  if (deps.boardPush) {
    try {
      const r = await retryDueBoardPushes(deps.boardPush, now);
      if (r.sent + r.retry + r.gaveUp > 0) {
        console.log(`[scheduler] board pushes: ${r.sent} sent, ${r.retry} to retry, ${r.gaveUp} gave up`);
      }
    } catch (e) {
      console.error("[scheduler] board push retry error:", e);
    }
  }
}
```

- [ ] **Step 4: Hand the push to the scheduler**

In `src/server.ts`, find:

```ts
  startScheduler({
    db, registry, telegram,
```

Replace with:

```ts
  startScheduler({
    db, registry, telegram,
    boardPush,
```

- [ ] **Step 5: Add the AGENTS.md section**

In `AGENTS.md`, find:

```markdown
## Conventions (inherits the workspace rules)
```

Replace with:

```markdown
## Board push (Coverage's front office in Quopilot)

Forward also sends the reply to Coverage's front office in Quopilot
(`POST /front/inbound/drip` on `quopilot-api.fly.dev`), where it becomes a
card on the Pipeline. Off unless `BOARD_INBOUND_URL` and `BOARD_INBOUND_TOKEN` are both set;
only `lester-sms-drip` sets them. Code: `src/domain/board-push.ts`, migration
018, the forward route in `src/routes/replies.ts`, the last block of
`runSchedulerTick`. Rules that are easy to break:

- **The push never touches the email path.** The route queues the row before
  the email (both then read the same latest message), tries it once after the
  email whatever the email returned, and both calls catch their own faults.
  Let either throw and Forward fails over the board.
- **The `id` is the contract.** `drip-forward-<contactId>-<inboundMessageId>`
  is the front office's idempotency key: a repeat gets 202 and no second
  card. Change the format and every retry becomes a new card.
- **One row per message, payload frozen when first queued.** Forward pressed
  again makes a waiting row due now and gives a row that gave up a fresh 24
  hours. It never rewrites the payload or touches a sent row.
- **Retries ride the scheduler tick:** 1, 5, 15 and 60 minutes from the first
  try, then hourly until 24 hours, at most 5 rows a tick, each claimed first so
  the route's try and a tick never post the same row at once. It is the same
  schedule as Quopilot's own `front_inbound` worker. A 401 (unknown or revoked
  token) gives up at once; a 503 (front office or `source_drip` off) retries,
  so the card lands once the switch is back on within 24 hours.
- **Migration 018 depends on nothing after 013.** Coverage runs
  `release/stats-fix-on-0921`, which stops at 013, and `migrate.ts` skips by
  the set of applied versions. Keep 018 free of 014 to 017.
- **The header line has no Intl formatting.** `src/lib/forward-label.ts` builds
  "Oct 8, 1:13 PM" from civil parts, because ICU puts U+202F before "PM".

## Conventions (inherits the workspace rules)
```

- [ ] **Step 6: Run everything**

```bash
npx vitest run tests/scheduler/runner-board-push.test.ts
npx tsc -p tsconfig.json --noEmit
npm test
npm run build
```

Expected: the new test file passes (3); `tsc` prints nothing; `npm test` ends
with 0 failed (on 2026-10-08's `main` that was 120 files and 1,863 tests);
`npm run build` exits 0 and `ls dist/db/migrations/018_board_pushes.sql` finds
the file.

- [ ] **Step 7: Commit**

```bash
git add src/scheduler/runner.ts src/server.ts AGENTS.md tests/scheduler/runner-board-push.test.ts
git commit -F - <<'EOF'
feat(board-push): scheduler tick retries due pushes; AGENTS.md rules

The last block of runSchedulerTick retries due rows, 5 at most, after every
campaign send and the reply-notification sweep, inside its own try. Off
when the push is off. AGENTS.md records the rules that are easy to break.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git log --oneline origin/main..board-push   # expected: exactly the six board-push commits
```

Do not push `board-push` or merge it here. The Quopilot master's Part 6.6
reviews and merges it.

---

### Task 7: Cherry-pick onto the release branch (master 2.2)

**Files:** none new. Six commits land on `release/stats-fix-on-0921`.

**Interfaces:**
- Consumes: the six commits `git log origin/main..board-push` lists (Tasks 1 to 6).
- Produces: `release/stats-fix-on-0921` at `e8e418f` plus six cherry-picked
  commits, checked out in
  `/Users/isaimeraz/Projects/sms-drip-worktrees/release-board-push`, with a
  green suite and a fresh `dist/`.

- [ ] **Step 1: Check what Coverage's box runs**

```bash
cd /Users/isaimeraz/Projects/sms-drip
git fetch -q origin
git rev-parse origin/release/stats-fix-on-0921
fly releases -a lester-sms-drip | head -4
```

Expected: `e8e418f11eb9f23c9073c53a8a294ec9be3f8718`, and the newest release is
v40 of 2026-10-04 (the vault note `Resources/Repo sync (where the work lives).md`,
table "What each sms-drip box runs"). If either differs, stop: someone shipped
to Coverage since this plan was written. Ask Isai which commit the box runs and
base the worktree on that instead.

- [ ] **Step 2: Fast-forward the local release branch and make the worktree**

```bash
git fetch origin release/stats-fix-on-0921:release/stats-fix-on-0921
git worktree add /Users/isaimeraz/Projects/sms-drip-worktrees/release-board-push release/stats-fix-on-0921
cd /Users/isaimeraz/Projects/sms-drip-worktrees/release-board-push
git log --oneline -1                       # expected: e8e418f fix(tick): a number at its cap no longer stalls the campaign
mkdir data && npm ci && npm test
```

The local branch sits one commit behind origin (`70a188e`); the `fetch` with a
refspec fast-forwards it and refuses anything that is not a fast-forward.
Expected test result on the bare release branch: 0 failed.

- [ ] **Step 3: Cherry-pick the six commits**

```bash
git cherry-pick -x $(git merge-base origin/main board-push)..board-push
git log --oneline -7
```

Expected: no conflicts, and the log shows six `feat(board-push): ...` commits
on top of `e8e418f`, each ending "(cherry picked from commit ...)", the
convention the branch already uses (see `70a188e`).

No conflict is expected. If one appears anyway (for example because the
release branch moved), resolve it by keeping the release branch's lines and
adding only this plan's lines:

- `src/routes/replies.ts`: keep the release `ReplyRoutesDeps` (no `agent?`)
  plus the `boardPush?` line; keep the release route's
  `buildThreadData(deps.db, id, deps.publicBaseUrl)`, never `threadData(id)`.
- `src/server.ts`: keep the release `registerReplyRoutes` call (no `agent`)
  plus `boardPush,`.
- `views/replies/thread.eta`: keep the release lines (no `crmLead` chip, no
  `inbound_id` hidden input) plus the changed header line.
- `src/config.ts`, `.env.example`, `AGENTS.md`: keep the release content plus
  this plan's added block.

Then `git add <file> && git cherry-pick --continue`. Never carry a line that
mentions the reply agent, CRM, cal.com or speed to lead onto this branch.

- [ ] **Step 4: Prove nothing from main came along**

```bash
git diff --stat e8e418f HEAD
git diff e8e418f HEAD -- src views | grep -nE "reply-agent|crm|calcom|speed" ; echo "grep exit $?"
```

Expected: the stat lists only the 17 files in this plan's file map, and the
grep prints nothing and `grep exit 1`.

- [ ] **Step 5: Run the suite and build there**

```bash
npx tsc -p tsconfig.json --noEmit
npm test
npm run build
```

Expected: `tsc` prints nothing; 0 failed (when this plan was checked: 71 files,
764 tests); the build exits 0 and `dist/db/migrations/` ends with
`013_contact_facts.sql` and `018_board_pushes.sql`.

Do not push yet. Task 9 pushes right before it deploys.

---

### Task 8: Check migration 018 on a read-only copy of Coverage's database (master 2.2)

**Files:** scripts under the worktree's `data/ops/` only (git-ignored and
docker-ignored). Nothing is committed.

**Interfaces:**
- Consumes: the Task 7 worktree and its `dist/`.
- Produces: evidence that 018 applies on Coverage's real data: versions before
  and after, `integrity_check`, and the event shape built from a real contact.

The live database is WAL-mode, so a plain `sftp get` of `/data/sms.db` can miss
what sits in `/data/sms.db-wal`, and copying the main file and the WAL one after
the other can tear. `PRAGMA wal_checkpoint` is a write. The method here writes
nothing under `/data`: a read-only `better-sqlite3` connection on the machine
runs SQLite's online backup into `/tmp` on the machine (a consistent snapshot
that includes the WAL), then `sftp get` copies that file down. Never
`sftp put` anything.

- [ ] **Step 1: Write the snapshot script**

```bash
cd /Users/isaimeraz/Projects/sms-drip-worktrees/release-board-push
mkdir -p data/ops
cat > data/ops/snapshot.cjs <<'EOF'
// Read-only: a consistent copy of the live database, WAL included, into /tmp.
var D = require(process.argv[3] || "/app/node_modules/better-sqlite3");
var src = new D(process.argv[2] || "/data/sms.db", { readonly: true, fileMustExist: true });
src.backup(process.argv[4] || "/tmp/sms-snapshot.db").then(function (r) {
  console.log(JSON.stringify({ ok: true, pages: r.totalPages }));
  src.close();
}).catch(function (e) {
  console.error("backup failed: " + e.message);
  src.close();
  process.exit(1);
});
EOF
```

- [ ] **Step 2: Take the snapshot on the box and copy it down**

```bash
fly ssh console -a lester-sms-drip -C "node -e eval(atob(process.argv[1])) $(base64 < data/ops/snapshot.cjs | tr -d '\n')"
fly ssh sftp get /tmp/sms-snapshot.db data/coverage-snapshot.db -a lester-sms-drip
fly ssh console -a lester-sms-drip -C "rm -f /tmp/sms-snapshot.db"
```

Expected: `{"ok":true,"pages":<n>}`, then a local `data/coverage-snapshot.db`.
The `eval(atob(...))` form is the vault's recipe: `fly ssh console -C` strips
quotes, and base64 survives that.

- [ ] **Step 3: Run the migration on a second copy and build an event from real data**

```bash
cp data/coverage-snapshot.db data/coverage-migrate-check.db
cat > data/ops/check-018.mjs <<'EOF'
import Database from "better-sqlite3";
import { runMigrations } from "../../dist/db/migrate.js";
import { buildForwardEvent } from "../../dist/domain/board-push.js";

const db = new Database("data/coverage-migrate-check.db");
const versions = () => db.prepare("SELECT version FROM schema_migrations ORDER BY version").pluck().all();
const before = versions();
runMigrations(db);
const after = versions();
runMigrations(db);
const again = versions();
const last = db.prepare(
  "SELECT contact_id FROM inbound_messages WHERE forwarded_at IS NOT NULL AND contact_id IS NOT NULL ORDER BY forwarded_at DESC LIMIT 1",
).get();
const e = last ? buildForwardEvent(db, last.contact_id, "https://review.mycoverageins.com", new Date()).event : null;
console.log(JSON.stringify({
  before, after, again,
  integrity: db.prepare("PRAGMA integrity_check").pluck().get(),
  boardPushes: db.prepare("SELECT count(*) FROM board_pushes").pluck().get(),
  sample: e && {
    id: e.id, keys: Object.keys(e), contactKeys: Object.keys(e.contact),
    named: e.contact.name !== "", company: e.contact.company !== "", campaign: e.campaign,
    factKeys: e.facts && Object.keys(e.facts), lane: e.facts && e.facts.lane, receivedAt: e.reply.received_at,
  },
}, null, 2));
db.close();
EOF
node data/ops/check-018.mjs
```

Expected:
- `before` is `[1, 2, ..., 13]`, `after` and `again` are `[1, ..., 13, 18]`.
- `integrity` is `"ok"` and `boardPushes` is `0`.
- `sample.keys` is `["event","id","forwarded_at","contact","reply","campaign","facts","conversation_url"]`,
  `sample.id` matches `drip-forward-<n>-<n>`, and `receivedAt` is an ISO time
  ending in `Z`. `factKeys` lists the seven fact fields when that contact has
  facts, else `null`.

If `before` holds anything other than 1 to 13, or the migration throws, stop
and report it; do not deploy. The sample prints no phone and no message text.

- [ ] **Step 4: Delete the copies**

```bash
rm -f data/coverage-snapshot.db data/coverage-migrate-check.db
ls data/
```

Expected: only `ops/` (and anything the test run left) remains. The copies hold
real contact data; they never leave `data/` and never stay.

---

### Task 9: Deploy `lester-sms-drip` and smoke-test it (master 2.2)

> **Gate: run after the Quopilot master's Part 6.2 is done:** migrations 0018 to
> 0020 applied through `migrate.ts`, `quopilot-api` then `quopilot-web`
> deployed, `pnpm front enable --agency <Coverage id>` run, and the drip token
> created. **Part 6.4 runs this task** (the drip deploy and the cross-source
> smoke). Every step that pushes, deploys or writes to the live database needs
> Isai's yes in chat at the time, even inside Part 6.4.

**Files:** none committed. Scripts under `data/ops/`.

**Interfaces:**
- Consumes:
  - the Task 7 worktree (clean, built);
  - `quopilot-api` answering `POST https://quopilot-api.fly.dev/front/inbound/drip`,
    with front office enabled for Coverage and `source_drip` on (it defaults on);
  - Coverage's drip token. Part 6.2 creates it in `~/Projects/Quopilot/server`
    with `pnpm front token create --agency <Coverage id> --source drip`. It is
    printed once and starts with `fod_`. Coverage's agency id is
    `55cc4ee0-c65c-4984-91b2-8c3633904e20` per the vault note
    `Perspicality/Quopilot.md`; check it against `pnpm front token list` output
    before use. If the token was lost, create a new one and revoke the old one
    with `pnpm front token list --agency <id>` and `pnpm front token revoke --id <n>`.
- Produces: `lester-sms-drip` on the release branch plus the six commits, with
  the push on; one smoke card on Coverage's Pipeline.

- [ ] **Step 1: Check the Quopilot end of the contract without making a card**

```bash
curl -sS -o /dev/null -w '%{http_code}\n' -X POST https://quopilot-api.fly.dev/front/inbound/drip \
  -H 'content-type: application/json' -d '{}'
read -rs BOARD_TOKEN    # paste Coverage's fod_ drip token, then Enter
curl -sS -o /dev/null -w '%{http_code}\n' -X POST https://quopilot-api.fly.dev/front/inbound/drip \
  -H 'content-type: application/json' -H "Authorization: Bearer $BOARD_TOKEN" -d '{}'
```

Expected: `401`, then `400` (a known token, front office taking drip leads, and
a body that fails validation, so nothing is stored). On the second call:
- `401` means the token is wrong or revoked. A live push would give up at once.
- `503` means front office or `source_drip` is off for Coverage. Fix it before
  deploying (`pnpm front enable --agency <id>`, or turn `source_drip` on in the
  desktop Front office settings) and run the check again.
- Anything else: stop and fix `quopilot-api` first.

- [ ] **Step 2: Set the two secrets, staged**

```bash
fly secrets list -a lester-sms-drip | grep -E "BOARD_INBOUND_(URL|TOKEN)"
```

If both names are listed, Part 6 already staged them (it runs
`fly secrets set BOARD_INBOUND_URL=https://quopilot-api.fly.dev/front/inbound/drip BOARD_INBOUND_TOKEN=fod_... -a lester-sms-drip --stage`
before this task): skip to Step 3. Otherwise:

```bash
fly secrets import --stage -a lester-sms-drip
```

and type these two lines, then Ctrl-D:

```
BOARD_INBOUND_URL=https://quopilot-api.fly.dev/front/inbound/drip
BOARD_INBOUND_TOKEN=<paste Coverage's fod_ drip token>
```

This is the same as
`fly secrets set BOARD_INBOUND_URL=... BOARD_INBOUND_TOKEN=... -a lester-sms-drip --stage`,
but keeps the token out of the command line and shell history, as the vault's
Twilio token procedure does. `--stage` means nothing restarts until the deploy.

- [ ] **Step 3: Record the rollback image and push the branches**

```bash
fly releases -a lester-sms-drip --image | head -3      # note the image of the current release
cd /Users/isaimeraz/Projects/sms-drip-worktrees/release-board-push
git status --porcelain                                  # expected: empty (data/ is ignored)
git push origin release/stats-fix-on-0921
cd /Users/isaimeraz/Projects/sms-drip && git push -u origin board-push
```

`fly deploy` ships the working tree and pushes nothing, so the push comes first
(sms-drip `AGENTS.md`).

- [ ] **Step 4: Deploy from the release worktree**

```bash
cd /Users/isaimeraz/Projects/sms-drip-worktrees/release-board-push
fly deploy -c fly.toml -a lester-sms-drip
fly status -a lester-sms-drip
fly logs -a lester-sms-drip --no-tail | grep -E "board-push|listening" | tail -3
```

Expected: the deploy finishes with the machine started and healthy, and the
logs show `[board-push] on: quopilot-api.fly.dev` and
`sms-drip listening on 8080`. If the log says `[board-push] off: ...`, fix the
secret it names and run `fly secrets deploy -a lester-sms-drip`.

- [ ] **Step 5: Check the migration on the live box, read-only**

```bash
cat > data/ops/status.cjs <<'EOF'
// Read-only: migration state and the newest board pushes.
var D = require("/app/node_modules/better-sqlite3");
var db = new D("/data/sms.db", { readonly: true, fileMustExist: true });
console.log(JSON.stringify({
  versions: db.prepare("SELECT version FROM schema_migrations ORDER BY version").pluck().all(),
  pushes: db.prepare("SELECT id, idempotency_id, attempts, first_attempt_at, sent_at, failed_at, last_error FROM board_pushes ORDER BY id DESC LIMIT 5").all(),
}, null, 2));
db.close();
EOF
fly ssh console -a lester-sms-drip -C "node -e eval(atob(process.argv[1])) $(base64 < data/ops/status.cjs | tr -d '\n')"
```

Expected: `versions` ends `..., 13, 18`, and `pushes` is `[]`.

- [ ] **Step 6: Find Isai's test contact, read-only**

Preconditions: Twilio billing works (day-one item 1 in the spec's rollout), and
Lester knows one test forward is coming, since Forward emails Coverage's
`FORWARD_EMAIL_TO`.

```bash
read -r TEST_PHONE     # Isai's cell in E.164, for example +1305...; never written into a file
cat > data/ops/find-test-contact.cjs <<'EOF'
// Read-only: the test contact, its latest inbound, and the active numbers.
var D = require("/app/node_modules/better-sqlite3");
var db = new D("/data/sms.db", { readonly: true, fileMustExist: true });
var c = db.prepare("SELECT id, contact_name, company, opted_out FROM contacts WHERE phone = ?").get(process.argv[2]);
var latest = c ? db.prepare("SELECT id, received_at, forwarded_at FROM inbound_messages WHERE contact_id = ? ORDER BY received_at DESC, id DESC LIMIT 1").get(c.id) : null;
console.log(JSON.stringify({
  contact: c || null,
  latest: latest || null,
  numbers: db.prepare("SELECT label, phone_number FROM twilio_numbers WHERE status = 'active'").all(),
}, null, 2));
db.close();
EOF
fly ssh console -a lester-sms-drip -C "node -e eval(atob(process.argv[1])) $(base64 < data/ops/find-test-contact.cjs | tr -d '\n') $TEST_PHONE"
```

- If `contact` is not null and `opted_out` is 0: go to Step 7.
- If `contact` is null: the inbound webhook only links a text to an existing
  contact, so one must exist first. **Ask Isai before this write; it adds one
  row to Coverage's live database** (a contact with no enrollment, so the drip
  never texts it):

```bash
cat > data/ops/add-test-contact.cjs <<'EOF'
// Writes one contacts row for the smoke test. No enrollment, so nothing is ever sent to it.
var D = require("/app/node_modules/better-sqlite3");
var db = new D("/data/sms.db", { fileMustExist: true });
var p = process.argv[2];
var r = db.prepare("INSERT INTO contacts (phone, contact_name, company, type) VALUES (?, 'Isai test', 'Perspicality test', 'test') ON CONFLICT(phone) DO NOTHING").run(p);
console.log(JSON.stringify({ inserted: r.changes, id: db.prepare("SELECT id FROM contacts WHERE phone = ?").get(p).id }));
db.close();
EOF
fly ssh console -a lester-sms-drip -C "node -e eval(atob(process.argv[1])) $(base64 < data/ops/add-test-contact.cjs | tr -d '\n') $TEST_PHONE"
```

- If `opted_out` is 1: stop and ask Isai; do not re-enable a contact by hand.

- [ ] **Step 7: Text in, press Forward, check the row and the board**

1. From Isai's cell, text one of the active numbers from Step 6:
   "Test from Perspicality, please ignore".
2. Open `https://review.mycoverageins.com/replies/<contact id>`, signed in.
   The thread shows the text and a "Forward by email" button.
3. Press **Forward by email** and note the time.
4. Expected right away: the header reads
   "Forwarded <Mon D, h:mm AM/PM> · on the board" in Eastern time, with no ISO
   time anywhere.
5. Run the Step 5 status script again. Expected: one row whose
   `idempotency_id` is `drip-forward-<contact id>-<inbound id>`, `attempts` 1,
   `sent_at` set and `last_error` null. (Part 6.4's smoke reads the same
   column: `SELECT sent_at FROM board_pushes ORDER BY id DESC LIMIT 1` over a
   read-only `better-sqlite3` from `/app/node_modules`.)
6. In the Quopilot desktop app, signed in to Coverage as an owner or CSR, open
   Front office (sidebar foot), Pipeline tab. Expected: a card named
   "Isai test" (company "Perspicality test") in New, within about 15 seconds of
   the press (the inbound worker drains every 5 seconds and the Pipeline polls
   every 10 seconds while visible). Its "See texts" opens
   `https://review.mycoverageins.com/contacts/<contact id>` in a Quopilot
   browser tab. Instead of the desktop, the paired TV page
   (`https://board.mycoverageins.com/tv`, served by `quopilot-web`) shows the
   same card within the same time, with no phone number or message text.

If the row shows `sent_at` null, read its `last_error`:
- `board answered 503`: front office or `source_drip` is off for Coverage. The
  row keeps retrying; turn it back on within 24 hours of the first try and the
  card arrives on the next retry.
- `board answered 401`: the secret is not a live drip token for Coverage (check
  `pnpm front token list --agency <id>`). The row gave up at once (`failed_at`
  set) and is not retried; fix the secret before the next forward.
- `board answered 400`: a contract mismatch to take to the Quopilot plan's
  Part 1. It retries on the schedule.
- `no answer within 5000 ms` or `request failed`: `quopilot-api` is
  unreachable. It retries on the schedule.

Leave the smoke card for Part 6.4's cleanup and note the contact id and lead id
in the run log.

- [ ] **Step 8: Record what the box runs, and clean up**

```bash
rm -rf /Users/isaimeraz/Projects/sms-drip-worktrees/release-board-push/data/ops
cd /Users/isaimeraz/Projects/Vault && scripts/vault-sync pull
```

In `Resources/Repo sync (where the work lives).md`, table "What each sms-drip
box runs", update the `lester-sms-drip` row to the new release number and
date and "`release/stats-fix-on-0921` at `<new head sha>`: `e8e418f` plus the
board push". Then run `scripts/vault-sync check` and commit the vault. Part 6.7
writes the rest of the write-back.

Keep both worktrees until Part 6.6's review is merged, since a fix there
redeploys from the release worktree. Then:
`git worktree remove /Users/isaimeraz/Projects/sms-drip-worktrees/release-board-push`
and the same for `board-push`.

**Rollback.** To switch the push off without a deploy:
`fly secrets unset BOARD_INBOUND_URL BOARD_INBOUND_TOKEN -a lester-sms-drip`
(the app restarts with the push off; Forward only emails). To roll the code
back: `fly deploy -a lester-sms-drip --image <the image recorded in Step 3>`.
Migration 018 only added a table, so the old code runs with it in place.

---

## Contract notes

The Quopilot master's "Drip inbound contract" adopted the choices this plan
made when it was Part 2 of the command center plan: `""` for an empty string
field with `||` in every fallback, `toISOString()` times, retry offsets counted
from the first attempt (+1, +5, +15, +60, then hourly to +1,440, 28 attempts),
and `BOARD_INBOUND_URL` as the full endpoint. Two points for a reviewer:

1. **No phone in `contact.name`.** The drip leaves it `""`; Quopilot's
   fallback chain (`contact.name`, else `facts.legal_name`, else the phone)
   supplies it.
2. **Off answers 503, not 202.** With front office or `source_drip` off for
   Coverage, the endpoint answers 503 and stores nothing. The drip retries a
   503, so `sent_at` stays empty, the header never says "on the board" for a
   card that does not exist, and the card lands on the first retry after the
   switch comes back on, within 24 hours. A 401 gives up at once.
