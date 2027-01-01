# 💰 Financial Tracker

A self-hosted, **mobile-first** tool to **track every shoot** and **every expense**, with a
**filterable income, expense and net-cashflow dashboard** and a **calendar linked to each shoot** —
all backed by **PostgreSQL** (your Aiven `defaultdb`).

> The repository, package and database keep their original `ShootingTracker` names; the app itself is
> branded **Financial Tracker** in the UI, PDF footers and calendar feeds.

Built with a small **Node.js + Express + `pg`** API and a dependency-free frontend (ES modules, no build
step), so it runs anywhere Node runs. A **violet material theme** in **light and dark** (one tap in the
top-right corner, remembered per browser): solid surfaces, soft elevation, fully rounded controls, and a
floating **navigation pill** — the current view rides a lifted disc — next to a circular **action button**
that adds a shoot from anywhere.

---

## Features

- **Per-user data** — every shoot (and with it its payments and media) belongs to the account that created
  it. A signed-in account sees **only its own data**; another account's records are invisible to it, and the
  server enforces this on every read and write — a record that isn't yours is simply *not found*.
- **Owner view mode** — an **owner** can look at any other account's data from the **Profile** tab: pick a
  name in *Viewing* and the dashboard, calendar, shoots, drawer and insights all switch to that person's
  records (a banner says whose data is on screen and one tap goes back). While viewing, the owner can
  **add to and edit that account's data** — new shoots, edits, deletions, payments, media and imports are
  all filed under the account being viewed, so the owner can manage a member's book directly. Members
  never see the switch, and their writes always stay on their own data.
- **Google sign-in for anyone** — any Google account may sign in. If the account isn't in `app_users` yet,
  it is not refused: after verifying the token the app asks for a one-time **consent** (three short terms),
  and confirming it creates the account as a **member** and starts the session. Deactivated accounts are
  still refused and cannot re-activate themselves.
- **Paste a message** — the **+** popup opens with two paste boxes above the Income / Expense choices,
  one for a **shooting entry** and one for an **expense** (each with example text that steps aside on
  tap). The boxes are read separately: the shooting box only ever produces entries, the expense box
  only expenses. Instead of typing you can **speak**: the mic beside each **Read** button dictates
  into that box (using the browser's own speech recognition, so no key and nothing to pay for) and
  appends to whatever is already typed, and the **Speak in / English · বাংলা** switch above the boxes
  picks the language — English and Bengali are both understood, and the choice is remembered. The mic
  stays live until it is tapped again: when the browser ends a session by itself (a pause, the tab
  going away, Safari finishing a phrase) a new one starts and keeps what was already heard, and a
  **Listening…** note sits above the boxes so the state is never a guess. A microphone that keeps
  coming back empty is left alone instead of being hammered (three silent sessions and it asks for a
  tap), a restart the browser refuses is a quiet one-line hint rather than an error, and a genuine
  refusal is judged properly: the app asks for the microphone the ordinary way once, then says either
  **“allow it in the browser settings”** (really blocked), **“tap the mic to start again”** (permitted,
  but the browser wanted a fresh gesture) or **“this browser has no speech service”**. Inside another
  app's built-in browser (WhatsApp, Instagram, Facebook) the microphone is off for the whole panel, so
  it says to open the page in Chrome or Safari instead of hunting through settings. On a phone with
  no Bengali engine the switch falls back to English and says so, and whenever the browser cannot
  dictate at all the note points at the keyboard's own mic key, which works in the same box. The
  controls only appear where the browser offers speech (Chrome, Edge, Safari); where it does not they
  are left out rather than shown as a button that does nothing. A dated line with a price carries both, e.g. `31/12/27 xyz 1000` → **31 Dec 2027**,
  title **xyz**, payment **₹1,000**. It understands a forwarded WhatsApp text in
  English or Bengali and sorts it into **entries** (shows, rehearsals, venues, times) and **expenses**
  (date, details, amount). Everything lands in a preview first: each expense row has an editable
  description, date and amount behind an **Edit** button (the row itself reads like an entry row: tick,
  name, the amount as a red pill and one muted line with the date), each entry's **Edit** panel carries
  the same fields as the New Entry
  form (Title, Date, Expected Income, Coordinator from the account's own list, Status, and the rest
  under **More Details**), and nothing is saved until you confirm: a veil with a spinner covers the whole popup while the server writes (the rows keep their
  ticks), then a green tick, and the sheet leaves — for Home when everything went in, or straight back
  to the **+** popup holding only the lines that could not be read when some of the message was left
  behind (no animation and no waiting on the refresh, so the popup is there at once). A message that
  went in completely empties its box, so the next **+** tap starts fresh, and shutting the **+** popup
  itself (✕ or a tap outside) throws the draft away — only closing the *preview* over it keeps the text
  for another try. The shooting box is tinted green and the expense box a
  soft red, so the box being typed into is obvious before the label is read. Lines it cannot place are
  listed with the reason instead of being guessed at. The vocabulary
  lives in one object — `MESSAGE_RULES` in `server/domain/message-parser.js` — so a new word someone types
  is a one-line change plus a test case. A bare **name and price** counts too: `Bubu 30`, `Kfc - 154`,
  `Cha badam 20` are all expenses without needing a keyword.
- **First-login tour** — a newly created account gets a short, skippable **spotlight tour** of the app
  (dashboard → filters → calendar → shoots → new shoot) on its first login; it is recorded in
  `app_users.tour_completed` and never shown again. It is mobile-first: the spotlight and the card are
  laid out against the browser's *visual* viewport (so the phone's sliding URL bar never hides them),
  and on narrow screens the card becomes a full-width sheet with thumb-sized buttons.
- **Shoot tracking (CRUD)** — a minimal form (title, date, client, coordinator, fee, status) with the rest
  (type, end date/times, venue, location, contacts, notes) tucked under “More details”. Anything that
  doesn't fit a column is preserved in a JSON `extra` field, so you never lose data from a sheet.
- **Your own reference data** — the coordinator dropdown offers the coordinators *this account* has used
  in its own past shoots (not everyone's); an account with **no** past coordinators gets a plain text box
  instead, so a first shoot can name its coordinator without a dropdown in the way. Typing a shoot title
  suggests that account's past titles as you type — titles starting with the text first, then the rest,
  ranked by most recently used. When an owner views a member's data, both follow the account on screen.
- **Two statuses, everywhere** — a shoot is either **Planned** (still to come) or **Completed** (closed
  out). Filters, pills, calendar chips, the legend and the donut all speak those two words, and an import
  that says “booked”, “confirmed”, “postponed” or “cancelled” is folded into the right one.
- **Earnings** — a per-shoot **payments ledger**. Collected amount, balance and a derived
  `paid / partial / unpaid` status are computed from the ledger, not hand-typed. In the shoot
  drawer, **Mark Complete** and **Mark Paid** sit side by side under the ledger as a matching pair: one
  closes the shoot, the other books whatever is still due on the fee in a single tap. Both turn solid violet once
  done and both can be tapped again to undo — no dialog, the toggle answers the tap immediately.
- **Dashboard** — six KPI cards in count/amount pairs (total shoots, total fee · completed, total received · planned, outstanding) plus:
  - monthly earnings bar chart (per-day when a month filter is on),
  - status donut,
  - **Upcoming Shoots** — the next 7 days, plus everything booked for today whatever state it is in. Once
    it is past **7 pm IST on that shoot's own date**, the row carries two icon toggles: a checkbox for
    *completed* and a banknote for *paid*. They stay put once ticked — empty outline while the job is
    open, filled green when it is done — and tapping a filled one undoes it, so a mis-tap costs nothing,
  - **Needs Attention** — the same list for work that has slipped (either card hides itself when it has
    nothing to show): past shoots nobody marked complete, and
    finished shoots whose fee is still outstanding (with what is left to collect spelled out),
  - per-**coordinator** and per-**type** breakdowns.
  Every widget respects the shared filter bar: **month, coordinator, client, status, type, fee range,
  text search, payment status**.
- **Calendar** — Google-style month grid: cells share their edges (no gaps), today is highlighted, days from
  the neighbouring months are dimmed, and every shoot is shown on its date (multi-day shoots span their
  range) as a status-coloured chip. The legend mirrors those chips and counts the statuses in the month on
  screen. Tap a shoot → detail drawer; tap a day → add a shoot on that date. A list view is one tap away.
- **Mobile-first UI** — responsive layout, bottom-sheet forms/drawers, safe-area insets, and a floating
  navigation pill (Dashboard / Calendar / Shoots / Profile) with a violet **floating action button** beside
  it for “new shoot”. The **All shoots** table goes edge-to-edge on phones and drops its
  **Status** and **Payment** columns; the fee itself turns into a **green bubble when paid** and a **red
  bubble when a balance is due**. A **Show All** button appears whenever a filter is applied, and **Export
  (CSV)** (a full, lossless database-migration export including owner, coordinator, ledger payments, media
  and metadata) and **ICS** (a `.ics` calendar file for Google Calendar) live next to the filter icon in the
  same header.
- **Fresh every time** — a tab always opens in its default state, scrolled back to the top: no leftover
  filters, no expanded month groups, and the calendar back on the current month. Dialogs do the same — the shoot form reopens empty
  with “More Details” folded away and scrolled to the top. The one deliberate exception is a dashboard
  tile, which carries its filter into the Shoots tab on purpose.
- **Boot splash** — a wordless brand mark is painted straight from the HTML (before any script runs) and
  leaves as soon as the first view has its data — and in any case within 1.5 s, however slow the network.
- **Motion** — views cross-fade, month groups expand and collapse to their real height, the filter bar
  slides open, and every sheet, dialog and drawer animates both in *and* out (the "+" button raises the
  shoot form, closing it lets the sheet fall away). Anyone whose OS asks for reduced motion gets the same
  interactions instantly, with no animation at all.
- **Wording** — everything the UI labels (tabs, headings, table columns, form fields, buttons, status
  chips) is **Title Case**; anything that reads as a sentence (empty states, hints, toasts, tooltips) stays
  sentence case.
- **Light / dark theme** — the toggle sits in the **top-right corner** (moon ⇄ sun). The choice is stored in
  the browser, follows the operating system until you pick a side, and is applied before the first paint, so
  there is no white flash on load. Dark mode is a **true-black canvas** with near-black cards separated by
  hairlines (shadows are invisible on black), white copy, cool-grey secondary text and mint/amber/red for
  money states. Every surface — cards, tables, calendar, drawer, pills, the navigation
  pill and the action button — is themed from one set of CSS custom properties in `public/css/app.css`
  (palette, radii, elevation and the navigation metrics), so a re-skin is a token edit, not a hunt.
- **Profile view** — the fourth destination in the bottom bar, opening as a full view like the others
  (no popup): the signed-in account with its avatar, email and role, plus **Sign Out** and, for owners,
  **People with Access**.
- **Import (server-side)** — an **HTML spreadsheet export / CSV / JSON** sheet can be loaded via the REST
  API (`POST /api/import`) or the CLI (`npm run import`). Columns like `date`, `client`, `coordinator`,
  `fee`, `venue`, `status`, `payment` are auto-mapped (many date formats, `Paid`/`50%`/amounts for
  payments). Unmapped columns are stored in `extra`. **Re-imports are idempotent** (dedupe hash).
- **DB status pill** — shows connectivity; a banner explains what to do if the DB is unreachable.

---

## 1 · Database setup (Aiven)

The schema is idempotent — paste it into the Aiven web console once (or run `npm run migrate`).

```bash
# apply the base schema to the configured DATABASE_URL
npm run migrate
```

Tables created:

| Table          | Purpose                                                        |
| -------------- | -------------------------------------------------------------- |
| `coordinators` | People who handle shoots (unique by name, case-insensitive).   |
| `shoots`       | One row per shoot + `extra` JSONB + `dedupe_hash` for imports. |
| `payments`     | Earnings ledger (amount, date, method) per shoot.              |
| `media`        | Photo / album / drive links per shoot.                         |
| `app_users`    | Who may sign in (email, role `owner`/`member`, active flag) + `tour_completed` for the first-login tour. |

`shoots.owner_id` links each shoot to the account that owns it (its payments and media ride along through
`shoot_id`). Key indexes: shoot date, **owner**, coordinator, client, status, type, and a GIN index on
`extra`.

> **Upgrading from an older schema:** `npm run migrate` (or re-pasting `server/schema.sql`) converges an
> existing database — it adds the missing columns and links without touching data. To give one account the
> shoots that were imported before ownership existed (e.g. the original `sushmitaghosh0099@gmail.com`), run:
>
> ```bash
> npm run assign:existing                 # → sushmitaghosh0099@gmail.com
> npm run assign:existing -- other@x.com  # any other account
> npm run assign:existing -- --all        # re-home every row, not just unowned ones
> ```
>
> It is idempotent — running it twice is a no-op.
>
> **No Node on the server?** [`scripts/assign-existing-data-to-sushmita.sql`](scripts/assign-existing-data-to-sushmita.sql)
> is the exact same migration as one paste-able SQL file — the complete idempotent schema (which also
> converges the older database) followed by the reassignment and a check query. Paste it into the Aiven
> web console and run it; the result set at the end shows the totals.

> **Aiven note:** Aiven blocks connections from cloud/datacenter IP ranges by default. If you see
> “DB unreachable”, add your egress IP (or `0.0.0.0/0` for a quick test) to the service **IP allowlist** in
> the Aiven console. The connection string in `.env` already sets `sslmode=require`.

### Troubleshooting connection errors

| Error in the UI pill/banner | Cause | Fix |
| --- | --- | --- |
| `self-signed certificate in certificate chain` | A corporate TLS-inspection proxy (Citrix, Zscaler, Netskope, …) re-signs traffic with a CA that Node doesn't trust. The browser works because the CA is in the OS store. | Already handled: the app connects with certificate verification off for remote hosts (see `server/persistence/pool-config.js`). Pull the latest code and restart. To keep verification, set `NODE_EXTRA_CA_CERTS=/path/to/corporate-ca.crt` in your environment. |
| `connection terminated unexpectedly` (fast, ~100 ms) | Your machine's IP is not on the Aiven allowlist. | Add your egress IP to the service **IP allowlist** in the Aiven console. |
| `database "…" does not exist` | The `DATABASE_URL` points at a database that hasn't been created. | Use an existing database (e.g. `defaultdb`) or create one in the Aiven console, then apply `server/schema.sql` (+ your import SQL) to **that** database. |

> **Why verification is off for remote hosts:** since pg 8.16 (`pg-connection-string`), a URL with
> `?sslmode=require` is parsed into `ssl: {}`, which *overrides* an explicit `ssl` option in the Pool
> config — so Node silently re-enables certificate validation. `server/persistence/pool-config.js` parses the URL itself and
> passes `ssl: { rejectUnauthorized: false }` for remote hosts, which is predictable and safe enough for a
> dev tool. Data and password still travel over TLS either way.

---

## 2 · Configure & run

```bash
cp .env.example .env      # then edit DATABASE_URL + PORT
npm install
npm start                 # → http://localhost:3000
```

`.env`:

```ini
DATABASE_URL=postgres://USER:PASSWORD@HOST:PORT/DATABASE?sslmode=require
PORT=3000
GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
SESSION_SECRET=use-a-long-random-secret
```

Everything the server reads from the environment is declared and validated in
`server/config/index.js`; a bad value fails at startup with a clear message
instead of at the first request. Optional settings:

| Variable | Default | Purpose |
| --- | --- | --- |
| `LOG_LEVEL` | `debug` (`info` in production) | `silent` · `error` · `warn` · `info` · `debug` |
| `SESSION_TTL_SECONDS` | `604800` (7 days) | Session lifetime |
| `ALLOWLIST_CACHE_MS` | `20000` | How long an allow-list lookup is cached |
| `DB_POOL_MAX`, `DB_CONNECTION_TIMEOUT_MS`, `DB_IDLE_TIMEOUT_MS` | `10`, `10000`, `30000` | Pool tuning |
| `SHOOT_LIST_MAX_ROWS` | `2000` | Safety limit on `GET /api/shoots` |
| `FRAME_OPTIONS` | `SAMEORIGIN` | `none` to allow embedding the app in an iframe |
| `DEV_SIGN_IN_EMAIL` | — | **Development only.** Treat every request as this account so the app can be opened without Google credentials. The account must still be active in `app_users`, and the server refuses to start with it set when `NODE_ENV=production`. |

### Google or password sign-in

The app and every `/api` endpoint require a sign-in. There are two ways in, and both end at the same
allow-list check against the **`app_users`** table — enforced on the server, not just by the sign-in screen:

- **Google** — the server verifies Google's signed ID token.
- **Email + password** — the account sets a password from **Profile → Password Sign-In**; the server stores it
  as a salted scrypt hash (`server/domain/password-hash.js`) and never keeps the plain text. Sign in at
  `POST /api/auth/password`; set or change a password at `PUT /api/auth/password` (requires a session, and
  asks for the current password once one exists). Repeated failures are throttled per client and account.

Signed-in sessions use an HTTP-only, same-site cookie and expire after seven days.

**Any** Google account may sign in. If the account is already in `app_users` (and active) it gets a session
immediately. If it is not, the server answers with `needsConsent: true` and **no session**; the sign-in page
then shows a short consent form, and confirming it creates the account as a **member**
(`POST /api/auth/consent`) and issues the session. If it *is* in `app_users` but deactivated, sign-in and
consent are both refused with a clear message — a deactivated account can only be re-activated by an owner.

Managing who can sign in — **no code changes and no restart needed**:

- From the app: an owner opens the **Profile** tab → *People with Access* (add as
  member, activate/deactivate, remove, and **switch another account's role**
  between member and owner). Two rules still stand: the signed-in owner's own
  role has no control (the API refuses a self role patch with
  `403 … your own role`), and the last active owner cannot be demoted
  (`409 At least one active owner is required`). New people always join as
  members; an owner promotes them from the list.
- From the database: `INSERT INTO app_users (email, name, role) VALUES ('new@example.com', 'New', 'member');`,
  `UPDATE app_users SET is_active = false WHERE lower(email) = '…';`, or
  `UPDATE app_users SET role = 'owner' WHERE lower(email) = '…';` — the only
  way to change *your own* role.

The two original logins are seeded by the first `npm run migrate` (existing databases pick them up on the next
migration run). Owners can never deactivate or remove the last active owner, and nobody can remove their own
access. The allow-list is cached for 20 s, so a change takes effect within half a minute.

1. In Google Cloud Console, configure the Google Identity Services OAuth consent screen and create an **OAuth client ID** of type **Web application**.
2. Add each hostname where this app runs to **Authorized JavaScript origins** (for local development, `http://localhost:3000`; add your production HTTPS origin too). No redirect URI is needed.
3. Set `GOOGLE_CLIENT_ID` to that web client ID and `SESSION_SECRET` to a long random value (`openssl rand -hex 32` is a good way to generate one). Keep both values in the server environment; the client ID is public by design, but the session secret is not.
4. Restart the app. Without a Google client ID the Google button is hidden, and members can still sign in
   with a password once they have set one (a Google sign-in is needed the first time). In production, serve
   over HTTPS so the session cookie is Secure.

> The checked-in `.env` already points at your Aiven `defaultdb` for convenience. It is **git-ignored**;
> treat it like a secret.

### Local dev database (no Aiven needed)

```bash
npm run dev:pg            # throwaway Postgres on 127.0.0.1:5433 (db=dev, user=dev, pass=dev)
# in another shell:
DATABASE_URL=postgres://dev:dev@127.0.0.1:5433/dev npm start
npm run seed:demo         # optional: ~60 clearly-labelled demo shoots
```

---

## 3 · Import your data

Three equivalent ways. All are idempotent — safe to run repeatedly.

**a) CLI → database**

```bash
npm run import -- April.html                          # insert into DATABASE_URL
npm run import -- April.html --dry-run                # parse + summary only
npm run import -- April.html --owner someone@x.com    # assign the imported rows to an account
```

> Imported rows belong to the importing account: via the API that is the signed-in owner; via the CLI it
> must exist in `app_users` (`--owner`, or it is left unowned with a warning). Unowned rows are invisible
> in the app — use `npm run assign:existing` to re-home them.

**b) CLI → SQL file for the Aiven console** (when you'd rather paste SQL)

```bash
npm run import -- April.html --emit-sql data/import.sql
# open data/import.sql, paste into the Aiven console, run
```

A ready-made example sheet lives at [`data/sample-sheet.html`](data/sample-sheet.html).

### Auto-mapping

| Target column   | Recognised headers (examples)                                          |
| --------------- | ---------------------------------------------------------------------- |
| `shoot_date`    | date, shoot date, scheduled date, booking date                         |
| `client_name`   | client, client name, customer, brand, couple                           |
| `shoot_type`    | type, category, occasion, shoot type                                   |
| `coordinator`   | coordinator, staff, photographer, assigned to, person in charge        |
| `fee`           | fee, amount, price, earnings, rate, charge, total                      |
| `paid` (→ledger)| paid, payment, advance, payment status (`Paid`, `7500`, `50%`, `No`)   |
| `venue`/`location`, `status`, `notes`, phone, times | venue, hall, city, location, status, remarks, notes |

Anything else is captured in `extra` and shown under “Extra fields” in the shoot drawer.

---

## 4 · API (all JSON)

Base: `http://localhost:3000`

Every `/api` route except `/api/auth/config`, `/api/auth/google` and
`/api/auth/logout` requires a signed-in session; without one they answer
`401 {"error":"Sign-in required"}`.

| Method & path                              | Description                                        |
| ------------------------------------------ | -------------------------------------------------- |
| `GET /api/auth/config`                     | Public Google client ID for the sign-in page       |
| `GET /api/auth/me`                         | The signed-in account (id, email, name, role, `tour_completed`) |
| `POST /api/auth/google`                    | Exchange a Google credential for a session cookie. **New** accounts return `{ user, needsConsent: true }` with no cookie instead. |
| `POST /api/auth/consent`                   | Create the profile for a new account and issue its session cookie (public). Body `{ credential, name? }`. |
| `POST /api/auth/me/tour-completed`         | Record that the signed-in user has finished the first-login tour. |
| `POST /api/auth/logout`                    | Clear the session cookie                           |
| `GET /api/health`                          | DB connectivity + latency                          |
| `GET /api/meta`                            | Coordinator/client/type/month lists + past shoot **titles**, all scoped to the account being viewed (drives the filters, the coordinator dropdown, and the title auto-suggest) |
| `GET /api/dashboard`                       | KPIs + aggregates (honours all filters)            |
| `GET /api/shoots`                          | List, filtered (see below) — **of the signed-in account** |
| `GET /api/shoots/:id`                      | Detail + payments + media (must be owned by the viewer) |
| `POST /api/shoots`                         | Create **as the signed-in account** (auto-upserts coordinator by name) |
| `PUT /api/shoots/:id`                      | Update (own record only)                           |
| `DELETE /api/shoots/:id`                   | Delete (own record only; cascades payments/media)  |
| `POST /api/shoots/:id/payments`            | Record a payment (own shoot only)                  |
| `DELETE /api/payments/:id`                 | Remove a payment (own payment only)                |
| `POST /api/shoots/:id/media`               | Add a media link (own shoot only)                  |
| `DELETE /api/media/:id`                    | Remove a media link (own link only)                |
| `POST /api/import`                         | `{ content, format?, dryRun }` → parse/import **as the signed-in account** |
| `POST /api/coordinators`                   | Upsert a coordinator                               |
| `DELETE /api/coordinators/:id`             | Delete one (409 while shoots still reference it)   |
| `GET/POST /api/users`, `PATCH/DELETE /api/users/:id` | Manage the allow-list (owners only)      |

**Owner view mode.** Every endpoint above accepts `?viewingAs=account@x.com`. When an **owner** passes it,
that account's records are used instead of their own (deactivated accounts included — the owner may look
at anyone's data), and **writes follow the choice**: creates, imports, `PUT`s, `DELETE`s, payments and
media all land on the account being viewed. For **members** the parameter is ignored — they always read
and write their own data. Either way, a record outside the resolved scope is a `404`.

**Error shape.** Every failure is `{ "error": "…" }` with a meaningful status:
`400` validation, `401` no session, `403` not an owner, `404` unknown id, `409`
a rule would be broken (last owner, coordinator in use), `503` the database is
unreachable. Unexpected failures are logged server-side and answered with a
generic `500` — internal details are never returned.

**Filter query params** (any combination): `month=YYYY-MM`, `year`, `from`, `to`, `coordinator` (name or id),
`client`, `status` (csv), `type`, `minFee`, `maxFee`, `paymentStatus=paid|partial|unpaid`, `q=…`.

---

## 5 · Tests

```bash
npm test             # 153 unit + integration tests — no database, no network
```

`npm test` uses the built-in Node test runner (no dependencies) and covers the
domain rules, the import pipeline, sessions and Google token verification, the
services (against in-memory repositories), the whole Express stack over HTTP,
and the browser modules.

End-to-end, against a running server and a real database:

```bash
npm run dev:pg                                    # throwaway Postgres (another shell)
DATABASE_URL=… npm run migrate && npm run seed:demo
DATABASE_URL=… npm start &
ST_COOKIE=$(npm run --silent dev:session) npm run api-test    # 47 checks
```

`npm run dev:session` mints a signed session cookie from your `SESSION_SECRET`
so scripts can call the API without going through Google. The account still has
to be active in `app_users`.

---

## Project layout

The code is layered — routes → services → repositories → database — with
dependencies injected from a single composition root. See
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the rules and for a worked
example of adding a feature.

```
server/
  index.js          # process entry point: listen + graceful shutdown
  app.js            # Express composition (middleware, routers, error handler)
  bootstrap.js      # .env → config → logger → container
  container.js      # composition root: builds and wires everything
  config/           # the only reader of process.env; validated + frozen
  core/             # error hierarchy, logger, TTL cache, async handler
  domain/           # pure rules: filters, shoot input, access policy, statuses
  repositories/     # one SQL module per table/aggregate
  persistence/      # pg pool, type parsers, schema bootstrap, error translation
  services/         # use cases: shoots, payments, media, access, auth, import
  import/           # format detection, HTML/CSV/JSON readers, header + value mapping
  http/             # middleware (auth, errors, security headers) + one router per resource
  schema.sql        # idempotent DDL (paste into Aiven)
  migrate.js · import.js · seed-demo.js   # CLIs, all built on the same container
public/
  index.html        # SPA shell
  css/app.css       # light + dark theme
  js/app/           # ES modules, no build step:
    main.js         #   composition root, routing, action mediator
    core/           #   dom, formatting, store, event bus, theme
    data/           #   ApiClient (transport) + ShootingTrackerApi (use cases)
    domain/         #   filter criteria, status vocabulary, CSV export
    ui/             #   one class per screen: dashboard, calendar, shoots, drawer, …
test/
  unit/             # domain, services, import, auth, frontend modules
  integration/      # the Express app over HTTP with stub services
  helpers/          # fakes and a test-app factory
scripts/
  dev-postgres.js   # embedded local Postgres for dev
  dev-session.js    # mint a session cookie for local API testing
  api-test.py       # e2e API test suite
  assign-existing-data-to-sushmita.js  # one-time: re-home pre-existing shoots to an account
docs/
  ARCHITECTURE.md   # layers, SOLID rationale, how to add a feature
data/
  sample-sheet.html
```
