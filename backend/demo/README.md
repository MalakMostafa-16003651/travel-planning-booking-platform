# Demo data

`seed-demo.mjs` fills a **separate demo database** with realistic content for presentations, so pages are not empty in the evaluation:

- 4 airlines (Nile Air, Sahara Wings, Gulf Horizon, Atlas Atlantic) with cancellation tiers and one airline moderator each.
- 18 routes between the 8 seeded airports, every second day for the next 30 days: about 270 flights, each with Economy and Business cabins.
- 6 hotels (Cairo, Dubai, London, Paris, Tokyo) with policies, a hotel moderator each, and three room types open for the next 120 days.
- 3 travelers, each with a published travel story.
- The reference data (countries, cities, attractions, airports, currencies) and one demo administrator.

## How it stays away from the team database

The script never connects to a backend you started. It starts **its own private backend** (the compiled app, on a random local port), connected only to `DEMO_MONGODB_URI`, with every `.env` file ignored. Before anything starts, it refuses to run when:

- `DEMO_MONGODB_URI` is missing or has no database name;
- the database name does not contain `demo`;
- it is the same host and database as `MONGODB_URI` in the root `.env`. The root `.env` is read with `dotenv.parse`, the parser the app itself uses, so spaces around `=`, quotes or `export` cannot hide a match (`npm run test:demo` checks these cases).

Then, **before the app starts** (no models, indexes or background jobs yet), it opens a plain connection, confirms the server answers for exactly the demo database, and closes it. Only then does it boot the app. All records go through that private backend's public API, so they pass the normal validation, transactions and audit log. Payments, exchange rates and mail are switched off for it.

## A database user that can only touch the demo database

In Atlas, **Database Access → Add New Database User**, give it the built-in role **readWrite** on the database **`travel-booking-demo`** only (Specific Privileges), and use that user in `DEMO_MONGODB_URI`. Even a wrong connection string then cannot write to the team database, because this user has no rights there.

## Run it

From `backend/`, after `npm run build` (PowerShell):

```powershell
$env:DEMO_MONGODB_URI = 'mongodb+srv://<demo-user>:<password>@<cluster>/travel-booking-demo?retryWrites=true&w=majority'
```
```powershell
npm.cmd run seed:demo
```

Use the demo-only user above on the team cluster, or any other MongoDB. On Windows networks that refuse SRV lookups, set the same `NODE_OPTIONS` DNS workaround you use for the backend first. To show the demo data in the app, start the backend with `MONGODB_URI` set to the demo database.

Running it again adds only what is missing.

## Demo accounts

The administrator, moderators and travelers get random passwords, saved to `demo/demo-accounts.local.json`. That file is git-ignored and never printed. Share it only over the team's private channel.

## Checked

`npm run test:demo`: the guard refuses a missing URI, a name without "demo", and the team database in seven `.env` spellings (including `MONGODB_URI = …`), and allows a different database or cluster. Against a disposable in-memory database: an unreachable demo database stops in the pre-start check; a run created 4 airlines, 270 flights (540 cabins), 6 hotels with 18 rooms and 3 published stories in about 17 seconds; a second run added nothing.
