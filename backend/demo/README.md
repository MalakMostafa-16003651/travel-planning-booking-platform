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
- it is the same host and database as `MONGODB_URI` in the root `.env`.

After connecting, it also checks that the open database really is the demo one. All records go through that private backend's public API, so they pass the normal validation, transactions and audit log. Payments, exchange rates and mail are switched off for it.

## Run it

From `backend/`, after `npm run build` (PowerShell):

```powershell
$env:DEMO_MONGODB_URI = 'mongodb+srv://<user>:<password>@<cluster>/travel-booking-demo?retryWrites=true&w=majority'
```
```powershell
npm.cmd run seed:demo
```

Use the same cluster and credentials as the team with a different database name, or any other MongoDB. On Windows networks that refuse SRV lookups, set the same `NODE_OPTIONS` DNS workaround you use for the backend first. To show the demo data in the app, start the backend with `MONGODB_URI` set to the demo database.

Running it again adds only what is missing.

## Demo accounts

The administrator, moderators and travelers get random passwords, saved to `demo/demo-accounts.local.json`. That file is git-ignored and never printed. Share it only over the team's private channel.

## Checked

Against a disposable in-memory database: the three refusals stop before any connection; a run created 4 airlines, 270 flights (540 cabins), 6 hotels with 18 rooms and 3 published stories in about 17 seconds; a second run added nothing.
