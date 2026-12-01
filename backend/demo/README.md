# Demo data

`seed-demo.mjs` fills a **separate demo database** with realistic content for presentations, so pages are not empty in the evaluation:

- 4 airlines (Nile Air, Sahara Wings, Gulf Horizon, Atlas Atlantic) with cancellation tiers and one airline moderator each.
- 18 routes between the 8 seeded airports, every second day for the next 30 days: about 270 flights, each with Economy and Business cabins.
- 6 hotels (Cairo, Dubai, London, Paris, Tokyo) with policies, a hotel moderator each, and three room types open for the next 120 days.
- 3 travelers, each with a published travel story.

It uses the public API of a running backend, so every record goes through the normal validation, transactions and audit log. It never connects to MongoDB itself.

## Run it

1. Point the backend at a **new, empty demo database**. Never use the shared team database. In your private root `.env`, change only the database name in `MONGODB_URI` (for example `/travel-booking-demo`), or keep a second `.env` for demos.
2. From `backend/`, seed the reference data and create an administrator in that database:
   ```bash
   npm run seed:references && npm run seed:airports && npm run seed:currencies && npm run seed:admin
   ```
3. Start the backend (`npm run start:dev`).
4. In a second terminal, from `backend/` (PowerShell):
   ```powershell
   $env:DEMO_ADMIN_EMAIL='<the admin email from step 2>'; $env:DEMO_ADMIN_PASSWORD='<its password>'; npm.cmd run seed:demo -- --demo-database
   ```
   `DEMO_API_URL` defaults to `http://localhost:3000/api`.

The script refuses to run without `--demo-database`. Running it again adds only what is missing.

## Demo accounts

The moderators and travelers get random passwords, saved to `demo/demo-accounts.local.json`. That file is git-ignored and never printed. Share it only over the team's private channel.

## Checked

Against a disposable in-memory database (no `.env`): 270 flights, 6 hotels with 18 rooms and 3 published stories in about 20 seconds; a second run added nothing.
