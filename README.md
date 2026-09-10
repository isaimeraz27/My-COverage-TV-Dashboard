# CIA Lead Board

Lead pipeline board for Coverage Insurance Agency. Everyone on staff signs in
with one shared office password and works the same live board; the office TV
shows it in large type.

## Deploying to Vercel

1. **Upload the project.** In Vercel, click Add New → Project. Either drag this
   folder in, or push it to GitHub first and import the repository.

2. **Add the lead database.** Open the project → Storage → Create Database →
   Upstash (Redis) → Create. Vercel wires the connection into the project for
   you. The free plan is far more than an agency this size needs.

3. **Set the office password.** Project → Settings → Environment Variables, then
   add these two, applied to all environments:

   | Name | Value |
   |---|---|
   | `BOARD_PASSWORD` | the password the office will type |
   | `AUTH_SECRET` | any long random string (keeps everyone signed in across updates) |

4. **Redeploy.** Deployments → the latest one → Redeploy. Environment variables
   only take effect on a fresh deploy.

The board is then live at the project's `.vercel.app` address.

## Day to day

- `+ New lead` records a lead. Drag a card between columns as it progresses.
- Click a card to edit it, set a follow-up date, or delete it.
- `Export` downloads every lead as a spreadsheet.
- `TV mode`, or adding `?tv=1` to the address, gives the large fullscreen view.
- Cards turn amber after 3 days in a stage and red after 7.

## Changing the password later

Update `BOARD_PASSWORD` in Vercel and redeploy. To sign everyone out at once —
after someone leaves, say — change `AUTH_SECRET` too.

## What's in here

    public/index.html   the whole board (no build step, no dependencies)
    api/login.js        checks the office password, issues a signed cookie
    api/leads.js        reads and writes leads; requires a signed-in cookie
    api/_auth.js        cookie signing and verification
    api/_store.js       Redis storage, one entry per lead
