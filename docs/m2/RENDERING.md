# Rendering strategies (Next.js App Router)

Different pages have different needs, so the app does not use one strategy everywhere. The rule we follow:
**content that is the same for every visitor and changes rarely is static or ISR; anything that depends on who
is signed in, or on a search the visitor typed, is rendered per request (dynamic SSR); browser interactivity is a
Client Component.** `next build` prints the result: `○` static, `●` SSG/ISR (uses `generateStaticParams`),
`ƒ` dynamic. Save that output for the evaluation (seed list row BUILD); the current one is in
[next-build-output.txt](next-build-output.txt).

| Page / feature | Route | Strategy | Why |
| --- | --- | --- | --- |
| Published blog post | `/blog/[id]` | ISR, `revalidate = 300` + on-demand | Same for every reader, read far more than written, should be indexed. Anonymous data only; newest posts prerendered at build |
| Blog listing / search | `/blog?q=&tag=&page=` | Dynamic SSR | The URL (keyword, tag, page) decides the content; results must reflect likes/comments and moderation at once |
| Public author page | `/authors/[id]` (`/posts/N/itineraries/M` for later pages) | ISR + on-demand | Public, same for everyone; pagination is in the path so the route stays static |
| Blog editor / drafts | `/blog/new`, `/blog/[id]/edit`, `/blog/[id]/preview`, `/blog/mine` | Dynamic SSR + Client Components | Private to the author, read with their cookies; the editor form is a Client Component |
| Likes and comments | `LikeButton`, `Comments` | Client Components | Browser interactivity; the like button reads the viewer's own like after the ISR page loads |
| Public itinerary detail | `/explore/itineraries/[id]` (`/days/N`) | ISR + on-demand | Anonymous public endpoint only (never owner data); Clone/Favorite/Report/Edit chosen in a Client Component |
| Public itinerary search | `/explore/itineraries?…` | Dynamic SSR | Filters in the URL decide the content |
| Private itinerary detail | `/itineraries/[id]` | Dynamic SSR | Same URL serves different viewers (owner, admin preview); read with cookies, `no-store` |
| Itinerary editor | `/itineraries/new`, `/itineraries/[id]/edit` | Dynamic SSR + Client Components | Owner-only data, interactive editor |
| User booking pages | `/bookings/**`, `/checkout/**` | Dynamic SSR | Personal, payment state changes by webhook |
| Flight / hotel search | `/flights`, `/hotels`, `/hotels/[id]` | Dynamic SSR | Criteria in the URL; seats, prices and availability change constantly |
| Admin / moderator dashboards | `/admin/**`, `/moderator/**` | Dynamic SSR | Role-protected, always current |
| Auth forms | `/login`, `/register`, … | Static + Client Components | No data; the form is interactive |
| SEO | `robots.txt` (static), `sitemap.xml` (ISR, hourly) | | Public pages are listed and crawlable; private areas are disallowed |

## How ISR pages stay correct

- **Only anonymous data is cached.** ISR pages fetch the public API without cookies, tagged `public-content`.
  Drafts, hidden content and personal fields can never enter the cache.
- **On-demand revalidation after every content write.** The Next `/api` proxy calls
  `revalidateTag('public-content', { expire: 0 })` after any successful write to posts, comments, itineraries,
  admin, reports or users. Writes that skip the proxy (Swagger, Postman, scripts) are covered by the backend:
  a global interceptor calls `POST /api/revalidate` on the frontend with a shared secret
  (`FRONTEND_REVALIDATE_URL`, `REVALIDATE_SECRET`; `scripts/start-render.mjs` sets both in the deployment).
- **Time-based fallback.** `revalidate = 300`: at most five minutes stale for anything else.

So when a moderator hides a post (GEN-10) or an author deactivates (ACC-12), the next request renders the page
again and answers 404.

## SEO metadata

Public pages use `generateMetadata`: title, description, canonical URL and Open Graph data (article for posts and
itineraries, profile for authors). Later pages of a list and every private page are `noindex`.
