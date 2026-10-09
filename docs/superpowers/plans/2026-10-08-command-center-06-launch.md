> **Superseded 2026-10-08** by the Quopilot front office plans in `~/Projects/Quopilot/docs/superpowers/plans/2026-10-08-front-office-*.md`. Kept for history.

# Coverage command center, Part 6: launch

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Get every piece from Parts 1 to 5 live, in rollout order. Wizards hand
the steps that need a human to Isai, and the agent runs the rest: deploys,
smoke tests, switch-on, reviews and the vault write-back.

**Architecture:** There are two wizard scripts. Wizard A collects every account
and secret before the first deploy. Wizard B handles DNS, people and the
external connections once the app is up. Between and after the wizards, the
agent deploys the command center, the SMS drip and Quopilot in that order. It
smoke-tests each one and turns the feature switches on as their gates pass.

**Tech Stack:**
- bash wizards from `~/.claude/skills/wizard/template.sh`
- `fly`, `vercel`, `pnpm`, `npx`
- Playwright for the smoke suite

**Spec:** `docs/superpowers/specs/2026-10-08-coverage-command-center-design.md`.
Master: `docs/superpowers/plans/2026-10-08-command-center-00-master.md`.

## Global constraints

Everything in the master's Global constraints applies. Part 6 adds these:

- Neither wizard is run by the agent. The agent authors each one, checks it with
  `bash -n`, and hands it to Isai with the run command.
- Wizard output goes only to `.env.production.local`, which is git-ignored, and
  to `fly secrets`. No secret is printed to the terminal after entry, written to
  the vault, or committed.
- Nothing deploys to `lester-sms-drip` or `quopilot-api` until the command
  center is live at `https://board.mycoverageins.com` and `/health` answers 200.
- Switches turn on one at a time, in the spec's rollout order. Each one gets its
  check before the next.

---

### Task 6.1: Wizard A, accounts and secrets before the first deploy

**Files:**
- Create: `scripts/setup-wizard-a.sh` (from `~/.claude/skills/wizard/template.sh`)
- Modify: `.gitignore` (confirm `.env.production.local` is listed)

**Interfaces:**
- Consumes: the secret names in the master's Global constraints.
- Produces: `.env.production.local` holding every value below. Each value is
  also set on the Fly app `coverage-command-center` with `fly secrets set` in
  the final stage.

- [ ] **Step 1: Load the wizard skill.** Invoke the `wizard` skill. Read
  `~/.claude/skills/wizard/template.sh` in full. Copy it to
  `scripts/setup-wizard-a.sh`. Edit only below the `STAGES` marker.

- [ ] **Step 2: Check the four dashboard paths that change most often.** Fetch
  each one with WebFetch and adjust the stage text to the current UI:
  - Twilio toll-free verification:
    `https://www.twilio.com/docs/messaging/compliance/toll-free/console-onboarding`
  - Microsoft Entra app registration:
    `https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app`
  - Neon connection strings:
    `https://neon.com/docs/connect/connect-from-any-app`
  - Fly certificates: `https://fly.io/docs/networking/custom-domain/`

  Record any path that differs from the stage text below, then use the current
  one.

- [ ] **Step 3: Write the stages.** Write these stages in this order, using the
  library helpers. Set `TOTAL_STAGES=10`.

  1. **Twilio billing.**
     - `open_url https://console.twilio.com/us1/billing/manage-billing/billing-overview`
     - `say`: "Set auto-recharge to the card ending 4356. The card ending 5610 is
       cancelled, and both suspensions on 10-05 and 10-06 followed failed
       recharges on it. Raise the recharge amount to at least $100 and the
       trigger to $20."
     - `confirm` "Auto-recharge now uses the live card?"
     - Captures nothing.
  2. **Toll-free verification for `+18333858272`.**
     - `open_url https://console.twilio.com/us1/develop/phone-numbers/manage/incoming`
     - `say` the journey: open the number, then Regulatory Information, then
       Toll-free verification, then Create.
     - Business: Coverage Insurance Agency, Miami Lakes FL, website
       `https://www.mycoverageins.com`.
     - Use case category: Account notifications.
     - Description: "Texts between the agency's internal assistant and the
       agency owner only. One recipient, the owner, who opted in in writing."
     - Sample message: "3 need you: a carrier cancellation due 10/15, a GL quote
       request, a COI request. Reply 1, 2 or 3 to read one."
     - Opt-in type: Verbal or written. Volume: under 1,000 a month.
     - `ask` `TWILIO_TF_VERIFICATION_SID` (public), then
       `write_env TWILIO_TF_VERIFICATION_SID`.
     - `write_env TWILIO_FROM "+18333858272"`.
  3. **Twilio credentials.**
     - `open_url https://console.twilio.com/us1/account/keys-credentials/api-keys`
     - `say` that the account SID and auth token are those of the account the
       SMS boxes already use, the SID ending `c9b4`.
     - `ask` `TWILIO_ACCOUNT_SID` and `ask_secret` `TWILIO_AUTH_TOKEN`, then
       `write_env` both.
  4. **Neon.**
     - `open_url https://console.neon.tech/app/projects`
     - `say`: "New project. Name coverage-command-center. Postgres 16. Region AWS
       US East (N. Virginia), which is closest to Fly iad. Choose a paid plan
       with at least a 7-day restore window."
     - Then: "Dashboard, then Connect. Pick the pooled connection string, with
       sslmode=require, and copy it."
     - `ask_secret DATABASE_URL`, then `write_env DATABASE_URL`.
  5. **Generated secrets.** No URL.
     - Generate with `openssl rand -base64 48` for `SESSION_SECRET`.
     - Generate `TOKEN_ENC_KEY` with `openssl rand -base64 32`.
     - Generate `DRIP_INBOUND_TOKEN` with `openssl rand -hex 32`.
     - `write_env` each one. `say` that the wizard does not print them.
  6. **Resend.**
     - `open_url https://resend.com/api-keys`
     - `say`: "Create API key. Name coverage-command-center, permission Sending
       access, domain perspicality.com."
     - `ask_secret RESEND_API_KEY`, then `write_env RESEND_API_KEY`.
     - `write_env RESEND_FROM "Coverage board <board@perspicality.com>"`.
  7. **Anthropic.**
     - `open_url https://platform.claude.com/settings/workspaces`
     - `say`: "Create workspace coverage-command-center, then API keys, then
       Create key in that workspace. One workspace per client keeps the bill
       readable."
     - `ask_secret ANTHROPIC_API_KEY`, then `write_env ANTHROPIC_API_KEY`.
     - `say`: "Optional. Ask Anthropic support for zero data retention on this
       workspace, citing insurance client email."
  8. **Telegram.**
     - `say`: "Use Perspicality's existing ops bot and chat, the same ones the
       SMS boxes alert to. Paste them from your password manager."
     - `ask_secret TELEGRAM_BOT_TOKEN` and `ask TELEGRAM_CHAT_ID`, then
       `write_env` both.
  9. **Microsoft Entra app.**
     - `open_url https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade`
     - The journey, said in full:
       - Sign in to Perspicality's tenant.
       - New registration. Name Coverage Command Center. Supported account
         types: Accounts in any organizational directory (multitenant).
       - Redirect URI: platform Web,
         `https://board.mycoverageins.com/outlook/callback`. Register.
       - Overview: copy the Application (client) ID.
       - Certificates and secrets: New client secret, description
         `coverage-command-center`, expires in 24 months. Copy the Value, not
         the Secret ID.
       - API permissions: Add a permission, Microsoft Graph, Delegated:
         `offline_access`, `Mail.ReadWrite`, `Mail.Send`, `User.Read`. Do not
         grant admin consent here. Consent happens in Coverage's tenant.
     - `ask MS_CLIENT_ID` and `ask_secret MS_CLIENT_SECRET`, then `write_env`
       both.
     - `say`: "The secret expires in 24 months. Put a calendar reminder 23
       months out."
  10. **Fly app and secrets.**
      - `confirm` "Create Fly app coverage-command-center and set every secret
        from .env.production.local?"
      - Run `fly apps create coverage-command-center`. It may already exist;
        tolerate "already exists".
      - Write `OWNER_CELL`: `ask` Lester's cell in E.164, then
        `write_env OWNER_CELL`.
      - Set `QUOPILOT_INBOUND_TOKEN` to a placeholder value of `pending`. Wizard
        B replaces it, and the inbound route rejects every request while it
        reads `pending`.
      - Then run:

        ```bash
        grep -v '^#' .env.production.local | grep -E '^(DATABASE_URL|SESSION_SECRET|TOKEN_ENC_KEY|RESEND_API_KEY|RESEND_FROM|TELEGRAM_BOT_TOKEN|TELEGRAM_CHAT_ID|DRIP_INBOUND_TOKEN|QUOPILOT_INBOUND_TOKEN|ANTHROPIC_API_KEY|MS_CLIENT_ID|MS_CLIENT_SECRET|TWILIO_ACCOUNT_SID|TWILIO_AUTH_TOKEN|TWILIO_FROM|OWNER_CELL)=' | fly secrets import -a coverage-command-center --stage
        ```

      - `say`: "Secrets are staged. The first deploy picks them up."

- [ ] **Step 4: Check the script.**
  - Run `bash -n scripts/setup-wizard-a.sh`. Expected: no output, exit 0.
  - Run `shellcheck scripts/setup-wizard-a.sh` if `shellcheck` is installed.
    Expected: no errors. Fix any warning that touches quoting of captured
    values.
  - Run `chmod +x scripts/setup-wizard-a.sh`.

- [ ] **Step 5: Trace the script statically.**
  - Every name in the master's Fly secrets list is captured by some stage, or
    set as `pending` (`QUOPILOT_INBOUND_TOKEN`).
  - Every `ask_secret` value goes through `write_env` and nowhere else.
  - `fly secrets import` reads `.env.production.local` and never echoes it.

- [ ] **Step 6: Commit.**

```bash
git add scripts/setup-wizard-a.sh .gitignore
git commit -m "chore(launch): add setup wizard A for accounts and secrets

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 7: Hand off.** Tell Isai to run `./scripts/setup-wizard-a.sh` from
  the repo root. It takes about 30 minutes, and the toll-free review runs for
  days after it. Wait for him to say it finished before starting Task 6.2.

---

### Task 6.2: First deploy of the command center

**Files:**
- Modify: none (uses Part 1.13's `scripts/deploy.sh`)

**Interfaces:**
- Consumes: the Fly secrets staged by Task 6.1, plus Part 1.13's `Dockerfile`,
  `fly.toml` and `scripts/deploy.sh`.
- Produces: a running app at `https://coverage-command-center.fly.dev` with
  migrations 001 to 003 applied.

- [ ] **Step 1: Run the full suite on the branch.**
  - Run: `npm test && npx playwright test`
  - Expected: all pass. Stop and fix if anything fails.
- [ ] **Step 2: Deploy.**
  - Run: `./scripts/deploy.sh`
  - Expected: the Fly release succeeds, the machine passes its `/health/live`
    check, and the log shows
    `applied migrations: 001_core.sql, 002_mail.sql, 003_sms.sql`.
- [ ] **Step 3: Check health.**
  - Run: `curl -s https://coverage-command-center.fly.dev/health | jq .`
  - Expected: `database: "ok"`, `worker_lag_seconds` under 10, and `graph:
    "not_connected"`, `sms: "not_configured"` or `"configured"`.
- [ ] **Step 4: Add the certificate.**
  - Run: `fly certs add board.mycoverageins.com -a coverage-command-center`
  - Expected: Fly prints the DNS records to create. Copy them into the handoff
    for Task 6.3.

---

### Task 6.3: Wizard B, DNS, people and connections

**Files:**
- Create: `scripts/setup-wizard-b.sh` (from `~/.claude/skills/wizard/template.sh`)
- Create: `seed/people.local.json` (git-ignored, written by the wizard)

**Interfaces:**
- Consumes:
  - the records printed in Task 6.2 Step 4
  - Part 1.4's `scripts/seed-people.ts` and `seed/people.example.json`
  - Part 3.5's `pnpm agency webhook set` CLI
  - Part 2.1's config names `BOARD_INBOUND_URL` and `BOARD_INBOUND_TOKEN`
- Produces:
  - live DNS and certificate
  - seeded people
  - the real `QUOPILOT_INBOUND_TOKEN`
  - the Twilio webhook URL set
  - Lester's written OK filed

- [ ] **Step 1: Load the wizard skill.** Copy `template.sh` to
  `scripts/setup-wizard-b.sh` and set `TOTAL_STAGES=8`.

- [ ] **Step 2: Write the stages.**

  1. **DNS.**
     - `say` the exact records from Task 6.2 Step 4.
     - `say`: "Add them where review.mycoverageins.com is defined. Check with
       `dig +short CNAME review.mycoverageins.com` and the domain's
       registrar."
     - `pause`. Then loop `fly certs check board.mycoverageins.com -a
       coverage-command-center` every 30 seconds until it reports Ready, or
       until the human presses q.
  2. **People.**
     - `ask` each person's work email: Lester (owner), Chantal Fuentes, Lausbel
       Romero, Yoselin Marinez, Yolanda Santiesteban (staff), Isai and Efrain
       (admin).
     - Write `seed/people.local.json` in the shape of
       `seed/people.example.json`. Lester's cell is `OWNER_CELL` from
       `.env.production.local`.
     - Run:

       ```bash
       DATABASE_URL="$(grep ^DATABASE_URL= .env.production.local | cut -d= -f2-)" npx tsx scripts/seed-people.ts seed/people.local.json
       ```

     - Expected: `seeded 7 people`.
  3. **Sign-in and Proofpoint.**
     - `open_url https://board.mycoverageins.com/signin`
     - `say`: "Request a code for Lester's address, with Lester at his inbox.
       The code should arrive within 2 minutes. If it does not, Lester's admin
       adds board@perspicality.com to Safe Senders in Proofpoint Essentials
       (Security Settings, then Sender Lists), and you try again."
     - `confirm` "Lester received the code and signed in?"
  4. **TV pairing.**
     - `say`: "On the office TV's browser, open https://board.mycoverageins.com/tv.
       Note the 6-character code. On your own session, open Settings, then TV,
       and enter it."
     - `confirm` "The TV shows the board?"
  5. **Quopilot webhook.** Run only after Part 3.5 is deployed.
     - `confirm` "Quopilot agency-webhooks is deployed to quopilot-api?"
     - Run in `~/Projects/Quopilot`:

       ```bash
       pnpm agency webhook set --agency "<Coverage agency id>" --url https://board.mycoverageins.com/api/inbound/quopilot
       ```

       Look up the agency ID first with the CLI's `pnpm agency list`.
     - `ask_secret QUOPILOT_INBOUND_TOKEN` with the printed secret.
     - `write_env QUOPILOT_INBOUND_TOKEN`.
     - Run `fly secrets set QUOPILOT_INBOUND_TOKEN="$QUOPILOT_INBOUND_TOKEN" -a
       coverage-command-center`. That restarts the app.
  6. **SMS drip secrets.** Run only after Part 2.2's release-branch build is
     ready to deploy.
     - `confirm` "Set the board push secrets on lester-sms-drip? This restarts
       Coverage's SMS box."
     - Run:

       ```bash
       fly secrets set BOARD_INBOUND_URL=https://board.mycoverageins.com/api/inbound/drip BOARD_INBOUND_TOKEN="$DRIP_INBOUND_TOKEN" -a lester-sms-drip --stage
       ```

     - `--stage` makes the next deploy pick them up, so the box restarts once.
  7. **Twilio webhook.**
     - `open_url https://console.twilio.com/us1/develop/phone-numbers/manage/incoming`
     - `say`: "Open +18333858272. Under Messaging, write down the current 'A
       message comes in' URL first. Then set it to
       https://board.mycoverageins.com/webhook/twilio/sms, method HTTP POST, and
       save."
     - `ask PREVIOUS_TF_SMS_URL` (public), then `write_env
       PREVIOUS_TF_SMS_URL`, so it can be restored.
     - `confirm` "Toll-free verification shows Approved?" If not: "Leave
       sms_assistant off. Re-run this stage when Twilio approves."
  8. **Lester's OK and Outlook.**
     - `say` the approval email for Isai to send Lester from his own mailbox:

       > Subject: OK to connect your Outlook to the assistant
       >
       > Lester, before the assistant reads your inbox I need your OK in
       > writing. It reads only your mailbox, keeps a short summary of each
       > email, never stores the full emails, and never sends anything to a
       > client unless you press Send or reply YES. You can disconnect it any
       > time from Settings. Reply "OK" and I'll set it up with you.

     - `confirm` "Lester replied OK?"
     - `say`: "Save his reply as PDF to Vault/Clients/Coverage/approvals/2026-10-outlook-ok.pdf."
     - `say`: "With Lester signed in, open Settings, then Outlook, then Connect
       Outlook. He approves the Microsoft screen. If it says an administrator
       must approve: stop. Record the exact message. That is the GoDaddy case,
       and it needs its own runbook."
     - `confirm` "Outlook shows Connected?"

- [ ] **Step 3: Check, trace and commit.**
  - Run `bash -n scripts/setup-wizard-b.sh` and expect exit 0.
  - Run `shellcheck` if present, then `chmod +x`.
  - Trace it statically: `seed/people.local.json` is git-ignored, each secret
    goes only to `.env.production.local` and Fly, and every stage that touches
    another system has a `confirm` in front of it.

```bash
git add scripts/setup-wizard-b.sh
git commit -m "chore(launch): add setup wizard B for DNS, people and connections

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 4: Hand off.** Isai runs `./scripts/setup-wizard-b.sh`. Stages 5 and
  6 can be re-run alone later if Part 2 or Part 3 is not deployed yet. The
  library's stage skip prompt handles that.

---

### Task 6.4: Deploy the SMS drip and Quopilot, then smoke-test all sources

**Files:**
- Modify: none (runs Part 2.2 and Part 3.5 deploy steps)

**Interfaces:**
- Consumes: Part 2.2's worktree build, Part 3.5's deploy steps, and the secrets
  from Task 6.3.
- Produces: all three lead sources flowing into the live board.

- [ ] **Step 1: Deploy Quopilot.** Follow Part 3.5's deploy steps exactly:
  migration first, then `quopilot-api`. Expected: the runbook's post-deploy
  checks pass.
- [ ] **Step 2: Deploy the SMS drip.** Follow Part 2.2's deploy steps from the
  release-branch worktree. Expected: Fly release ok, and the log shows
  `migrations applied: 18`.
- [ ] **Step 3: Smoke-test the drip source.**
  - On `https://review.mycoverageins.com`, open Isai's test contact and press
    "Forward by email".
  - Within 10 seconds the board shows a New card with source "Texted back".
  - The thread header reads "Forwarded <date>, <time> · on the board".
  - Run, expecting `ok`:

    ```bash
    fly ssh console -a lester-sms-drip -C "node -e \"const D=require('/app/node_modules/better-sqlite3');const d=new D('/data/sms.db',{readonly:true});const r=d.prepare('select sent_at from board_pushes order by id desc limit 1').get();console.log(r&&r.sent_at?'ok':'missing')\""
    ```

- [ ] **Step 4: Smoke-test the Quopilot website source.**
  - Submit a test request on `https://www.mycoverageins.com/quote` with Isai's
    test phone. Expected: a New card with source "Website quote" within 2
    minutes.
  - Afterwards, mark the Quopilot lead as spam with the CLI's existing command,
    so it stays out of Coverage's numbers.
- [ ] **Step 5: Smoke-test the Quopilot intake source.**
  - Start an intake in the Quopilot desktop app as Isai, with the same test
    phone.
  - Expected: the same card moves to Quoting, showing "Intake by Isai", and no
    second card appears.
- [ ] **Step 6: Clean up the test card.** Delete it as admin. It is a soft
  delete. Confirm it no longer shows on the board or the TV.

---

### Task 6.5: Switch-on in rollout order

**Files:**
- Modify: none (settings changes in the live app)

**Interfaces:**
- Consumes: the switches and gates from Parts 4 and 5.
- Produces: each switch on, with its gate evidence recorded in the vault note
  (Task 6.7).

- [ ] **Step 1: Pipeline and sources.** These are on by default. Confirm in
  Settings that `pipeline`, `source_drip` and `source_quopilot` are on.
- [ ] **Step 2: Import.**
  - Run Part 1.12's import against production:

    ```bash
    DATABASE_URL=... KV_REST_API_URL=... KV_REST_API_READ_ONLY_TOKEN=... npx tsx scripts/import-redis.ts
    ```

    Take the KV values from `legacy/cia-lead-board/.env.local`.
  - Expected: `imported 12, skipped 0`. Run it again and expect
    `imported 0, skipped 12`.
- [ ] **Step 3: The office walkthrough.** Isai or Efrain runs it, about 10
  minutes, on the office TV and one desk. Cover four things:
  - Take it, Called and No answer.
  - Bound and Lost.
  - Undo.
  - Where Forwarded cards come from.
- [ ] **Step 4: Outlook audit.**
  - Turn on `outlook_audit`. Expected: the 30-day backfill finishes, and
    `/audit` shows the report.
  - Read it with Lester. Note the volume and the unanswered count for the vault.
- [ ] **Step 5: Shadow sorting.**
  - Turn on `outlook_shadow`. Lester rates items for about a week.
  - The switch for `outlook_live` stays refused until the shadow score shows at
    least 90% over at least 100 rated.
- [ ] **Step 6: Live sorting.** Turn on `outlook_live` and then
  `outlook_categories`. Expected: new mail in Lester's Outlook gets `CC:`
  categories within a minute.
- [ ] **Step 7: Drafts.**
  - Run the draft eval from the Settings page, after the shown cost estimate.
  - Turn on `drafts` only when the run passed.
  - Record `chosen_draft_model` and both scores.
- [ ] **Step 8: Texting.**
  - When toll-free verification shows Approved, turn on `sms_assistant`.
  - Lester texts "what's new". Expected: an answer within 20 seconds.
  - Then turn on `alerts`.

---

### Task 6.6: Whole-branch reviews

**Files:**
- Modify: whatever the reviews require, as separate fix commits.

- [ ] **Step 1: Review the command center.** Dispatch one fresh reviewer on the
  most capable model over `command-center` against `main`. The reviewer is
  given the spec, the master, and the Review focus list. It reports findings
  ranked by severity.
- [ ] **Step 2: Review the SMS drip.** Same, over `board-push` and over the
  cherry-picked commits on `release/stats-fix-on-0921`.
- [ ] **Step 3: Review Quopilot.** Same, over `agency-webhooks` against `main`.
- [ ] **Step 4: Fix and redeploy.**
  - Fix every confirmed finding as its own commit. Re-run that repo's tests.
  - Redeploy only what changed, in the order of Task 6.4.
- [ ] **Step 5: Merge.**
  - Merge each branch to `main` once its review is clean.
  - For the drip, `main` gets `board-push`, and `release/stats-fix-on-0921`
    keeps its cherry-picks.

---

### Task 6.7: Vault write-back

**Files:**
- Create: `~/Projects/Vault/Clients/Coverage/Command Center.md`
- Modify:
  - `~/Projects/Vault/Clients/Coverage/Coverage.md`
  - `~/Projects/Vault/Clients/Coverage/SMS Drip.md`
  - `~/Projects/Vault/Perspicality/Quopilot.md`
  - `~/Projects/Vault/Perspicality/Finances.md`

- [ ] **Step 1: Pull.**
  - Run: `~/Projects/Vault/scripts/vault-sync pull`
  - Expected: up to date, or a fast-forward.
- [ ] **Step 2: Write `Command Center.md`.** Use the `obsidian-markdown`
  conventions, with frontmatter `date`, `updated`, `tags: [coverage, board,
  inbox, sms, agent]` and `status: active`. Sections:
  - What it is and its URL.
  - Where the code lives (repo, branch, Fly app, Neon project name).
  - What was measured on 2026-10-08:
    - The old board had no use since 09-10.
    - Forward had 11 presses ever, the last on 08-10.
    - Quopilot web leads were emailed only to Isai.
    - Lester's email is Microsoft 365 through GoDaddy, behind Proofpoint.
  - The pricing agreed: $1,500 setup, $450 a month for the assistant, and the
    pipeline included in the $1,300.
  - Rollout state per switch, with the gate evidence (audit numbers, shadow
    score, eval scores and chosen model).
  - Every Fly secret name, without values.
  - How to deploy.
  - Open items: Compass list or event API from Manuel, and the GoDaddy consent
    outcome.
- [ ] **Step 3: Link it from the other notes.**
  - `Coverage.md`: a line under the hub's active work linking `[[Command
    Center]]`.
  - `SMS Drip.md`: board push, migration 018, the release-branch cherry-pick
    and the deploy version.
  - `Quopilot.md`: agency webhooks, migration 0018 and the policy check.
  - `Finances.md`: the new $450 a month line once Lester signs. Add it only when
    it is signed.
- [ ] **Step 4: Check and commit.**
  - Run: `~/Projects/Vault/scripts/vault-sync check`
  - Expected: no errors.

```bash
cd ~/Projects/Vault && git add "Clients/Coverage/Command Center.md" Clients/Coverage/Coverage.md "Clients/Coverage/SMS Drip.md" Perspicality/Quopilot.md Perspicality/Finances.md && git commit -m "coverage: command center live, sources, rollout state

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```
