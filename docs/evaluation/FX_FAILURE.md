# FX provider failure rehearsal

Use only the separate evaluation database. Retain the provider's actual rates and
rate date; never replace them with invented exchange rates.

The backend supports the server-only `FXRATES_API_URL` setting. Its normal value is
blank, which selects `https://api.fxratesapi.com/latest`. An unavailable local
endpoint, `http://127.0.0.1:9/latest`, produces a provider failure without sending
the API key to an outside service or showing it in a URL.

1. Open U1's mixed-currency itinerary I5 and confirm its total, provider rate date
   and the matching `exchangerates` document in the evaluation database.
2. Copy that document to a private local backup through the database viewer.
3. Stop only the evaluation backend. Set `FXRATES_API_URL` to the unavailable local
   endpoint in its private environment. Keep all Stripe and database values intact.
4. In the evaluation database viewer, change only this document's `fetchedAt` to
   yesterday. Keep `rates`, `baseCurrency` and `rateDate` unchanged. This ensures
   the service actually attempts a provider refresh instead of using today's
   already-fresh cache.
5. Restart the evaluation backend and reload I5. Conversion must retain the
   provider-backed cached rates and indicate that the cache is stale. Inspect
   the response through Swagger if the evaluator asks for backend evidence.
6. To demonstrate the unavailable-without-cache case, temporarily move the saved
   EGP cache document out of this disposable database, reload I5 and expect the
   readable unavailable state. Restore the exact saved document afterward.
7. Clear `FXRATES_API_URL`, restart the backend, reload I5 and verify a successful
   provider refresh and current `fetchedAt`. Keep the private backup until this
   succeeds. Do not run this procedure on `travel-booking-demo` or the team DB.

The configured-endpoint and credential-containment regression is in
`backend/test/fx-rates-client.test.ts`. The cache-fallback and no-cache behavior is
covered by the itinerary integration suite. The live rehearsal result must be
recorded separately; these instructions alone are not evidence that it ran.
