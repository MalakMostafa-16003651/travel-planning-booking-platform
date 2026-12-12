# Blog and community frontend (Hicham, Person 8)

Requirements: BLG-01 to BLG-10, BLG-12 and bonus BLG-13, plus the home story previews.
Feature folder: `frontend/src/features/blog`. Backend contract: `backend/src/blog` (controllers, DTOs, services).

## Routes and rendering

| Route | Purpose | Rendering and why |
| --- | --- | --- |
| `/blog?q=&tag=&page=` | Published posts, keyword search (BLG-09), tag filter (BLG-02, BLG-08), pages of ten | Dynamic SSR (the URL decides the content). The API read is public, cookie-free and never cached (`no-store`), see below |
| `/blog/[id]` | Published post: title, author, date, tags, images, story, attached itinerary, likes, comments | ISR (`revalidate = 300`, on-demand revalidation), anonymous read; likes and comment actions are Client Components (see below) |
| `/blog/[id]/preview` | The author's own view of a draft or hidden post (admins: hidden posts) | Dynamic SSR with the viewer's cookies, `no-store`, `noindex` |
| `/blog/new` | Write a post, save as draft or publish | Dynamic, private, `noindex`. Server session check: guests go to sign in and come back (ACC-10) |
| `/blog/[id]/edit` | Edit title, story, tags, status, images, itinerary; delete | Dynamic, private, `noindex`, fresh with the author's cookies |
| `/blog/mine?page=` | My posts with drafts: title, status, date, likes, comments | Dynamic, private, `noindex`, `no-store` |
| `/authors/[id]`, `/authors/[id]/posts/2/itineraries/3` | Name, join date, published posts, public itineraries (BLG-12) | ISR (`revalidate = 300`, on-demand revalidation) from a public, cookie-free read; pages are path segments, not query strings, so the route stays static |

**Why the public lists are not cached (GEN-10, ACC-12).** The list, tag pages, searches and the home story
previews read `GET /api/posts` without cookies, so a response could never hold a draft or a personal like.
Caching it would still be unsafe: a post leaves the public list when a moderator hides it (GEN-10) or when
its author deactivates (ACC-12), and neither change passes through the blog frontend. An invalidation call
cannot cover deactivation reliably either: called before the request it can refill the cache while the post
is still public, and after the request the author's session is already gone. So every public list read is
`cache: 'no-store'`, and the next request after hiding or deactivation no longer shows the post.

**Why the post page and the author page are ISR (December 2026).** A published post and an author page are the
same for every reader and are read far more often than they change, so they are rendered once and served from
the cache (fast, crawlable, with Open Graph metadata). Only anonymous data is cached: the page reads
`GET /api/posts/:id` without cookies, so a draft, a hidden post or a personal like can never enter the cache.
The viewer-specific parts are Client Components that read the session in the browser: the like button reads the
viewer's own like after loading, and Edit/Delete/Report and comment actions check the session. Drafts and hidden
posts live at `/blog/[id]/preview` (dynamic). Freshness for GEN-10 and ACC-12: every cached public read carries the
`public-content` tag, and it is expired *after* a successful write (so no session is needed and the cache cannot be
refilled with the old state): by the Next `/api` proxy for every write made in the app (publish, edit, like, comment,
moderator hide, delete, deactivation, suspension), and by the backend (`FRONTEND_REVALIDATE_URL`) for writes made
outside the app (Swagger, scripts). `revalidate = 300` bounds anything else. See `docs/m2/RENDERING.md`.

## Endpoints used

| Method and path | Used by | Notes |
| --- | --- | --- |
| `GET /api/posts?q=&tag=&page=` | `/blog`, story previews | Guests allowed. Envelope `{ items, page, pageSize: 10, total, totalPages }`. With `q` the backend orders by likes + comments, newest first on ties; the page is never re-sorted here. `q` 1-100, `tag` 1-30 characters |
| `GET /api/posts/:id` | `/blog/[id]`, `/blog/[id]/edit` | Optional auth. Adds `likedByMe` and `comments` (first page). Drafts only for the author, hidden posts for the author and admins; everyone else 404 |
| `GET /api/posts/mine?page=` | `/blog/mine` | Role USER. Drafts included |
| `POST /api/posts` | editor | Role USER. `{ title 3-150, content 1-20000, tags? (≤5, each 1-30, lowercased), status DRAFT\|PUBLISHED, itineraryId? }` |
| `PATCH /api/posts/:id` | editor | Author only (403 for others). Same fields, all optional; `itineraryId: null` detaches. Sent only when the itinerary changed |
| `DELETE /api/posts/:id` | `/blog/mine`, edit page, post page | Author only. Also deletes comments, likes and images |
| `POST /api/posts/:id/images` | editor (Lama's `MediaUploader`) | Multipart field **`image`**. JPG/PNG by content, ≤5 MB, ≤5 per post. Returns the post |
| `DELETE /api/posts/:id/images/:imageId` | editor | Returns the post |
| `GET /api/posts/:id/images/:imageId` | `<img src>` | The post's `images[].url` is already same-origin `/api/...`, so the browser loads it through the Next proxy with the viewer's cookies (a draft's images only show to its author) |
| `POST` / `DELETE /api/posts/:id/like` | `LikeButton` | Role USER, public posts only. `{ liked, likesCount }`; 409 already liked, 404 not liked |
| `GET` / `POST /api/posts/:id/comments` | `Comments` | Oldest first, pages of ten. Content 1-500 after trimming |
| `PATCH` / `DELETE /api/comments/:id` | `Comments` | Own comments only |
| `GET /api/authors/:id?page=&itinerariesPage=` | `/authors/[id]` | `{ userId, name, joinedAt, posts, itineraries }`; 404 for a deactivated author |
| `GET /api/itineraries?page=` | editor, through Kiki's `ItineraryPicker` | The author's own itineraries; only PUBLIC and not hidden can be chosen |
| `POST /api/reports` | post and comments, through Arwa's `ReportAction` | `{ targetType: POST\|COMMENT, targetId, reason 5-500 }`; 409 when already reported |

Not used: `GET /api/tags/:tag/posts` returns the same posts as `GET /api/posts?tag=`; the list uses one
endpoint so a tag and a keyword can be combined. `PATCH /api/posts/:id/itinerary` does the same as
`itineraryId` on the main `PATCH`; the editor saves everything in one request.

Ids are endpoint-specific: `postId`, `commentId`, `imageId`, `itineraryId`, `userId`. A deactivated or
missing author or commenter comes back as `{ userId: null, name: 'Deleted user' }` and is shown without a link.
Comments have no separate author id; "my comment" means `comment.author.userId === session.userId`.
Writing, liking and commenting are role **USER** only; other roles see a short explanation instead of a button.

## Contracts

| With | Contract | State |
| --- | --- | --- |
| Malak, home | `BlogStoryPreviews` from `@/features/blog` (file `features/blog/story-previews.tsx`). Async Server Component, props `{ limit?: number }` (default 3, at most 10): the newest published posts as cards with a "Read all stories" link and friendly empty/error states. Mount as `<HomeContent stories={<BlogStoryPreviews />} />` | Ready; not mounted (the home page is Malak's) |
| Arwa, reporting (#153) | `ReportAction` from `@/features/reports`: `targetType="POST"` beside the like button on a public post (`ReportPost` in `owner-actions.tsx` hides it from the author), and `targetType="COMMENT"` on other people's comments in `comments.tsx`. Guests go to sign in and come back | Integrated (tested) |
| Arwa, pagination (#152) | `Pagination` from `@/components/data-table` on `/blog`, `/blog/mine`, both lists of `/authors/[id]` (links, page in the URL) and the comments (button mode, `onPageChange`). The local pager was removed | Integrated (tested) |
| Kiki, itinerary picker (#148) | `ItineraryPicker` from `@/features/itineraries/itinerary-picker` in the editor with `value`, `selected={post.itinerary}` (keeps the saved choice visible on another page), `error` (the backend's 400 for `itineraryId`) and `disabled`. The blog shares her `ItinerarySummary` type, since the backend sends the same DTO. `itineraryId` is still sent only when it changed; `null` detaches | Integrated (tested) |
| Kiki, itinerary preview and page | `ItineraryPreview` from `@/features/itineraries/itinerary-preview` on the post page, rendered only when `post.itinerary` is set (the API sends `null` when there is none or it is no longer public). It links to her `/explore/itineraries/{itineraryId}` | Integrated (tested, including the preview disappearing after the trip turns private) |
| Arwa (GEN-10) and Malak (ACC-12), hiding and deactivation | Nothing to call. Public lists, the home previews and author pages are read fresh on every request, so a hidden post or a deactivated author's posts leave them on the next request | Done (tested) |
| Lama, media | `MediaUploader` with `onUpload` posting field `image` to the post's endpoint and `onRemove` deleting by `imageId` | Integrated |

## Rules worth knowing

- **Drafts and hidden posts** are only rendered from what the backend returns: the author sees a "Draft" or
  "Hidden by a moderator" badge on their own post; guests get Not found. Likes and comments open only on a
  published, visible post (the backend refuses them otherwise).
- **Limits** are shown before the server refuses: title 3-150 with a counter, story up to 20,000, tags 5 x 30
  (lowercased like the backend; a pasted "nile, luxor" becomes two tags), comment 500 with a live counter.
  Server field errors (`ApiError.fields`) appear under their field. The browser suite exercises this only for
  images (the server's "Image must be a JPG or PNG file"); for the other fields the form checks the same
  limits before sending, so the server path is wired but not reached by a test.
- **Stale actions** recover: editing or deleting a comment that another tab deleted closes the editor or
  dialog, says so and reloads the comments; a Like that hits "already liked" re-reads the real count;
  deleting the only post on a later page of My posts goes back one page. One-time messages (`?saved=`,
  `?deleted=`) are removed from the URL after showing, so a reload does not repeat them.
- **Images** are added after the first save, on the edit page, because the image endpoints need the post id.
  A new post goes straight to its edit page with a "You can now add images" note.
- **Ordering** comes from the backend only. Keyword search: likes + comments, newest first on ties. Browsing:
  newest first.
- **Dates** are formatted in UTC so the server and the browser print the same day.
- **Reading measure**: the story text is limited to about 65 characters per line; images are cropped 4:3.
  List responses carry no images, so list cards are text only.

## Running the checks

From `frontend/`:

```bash
npm --prefix ../backend run build
npm run typecheck
npm run build
npx playwright test -c playwright.blog.config.ts
```

The suite starts the real Nest app on a throwaway MongoDB replica set (`scripts/blog-backend.cjs`, port 3130)
and the production Next build on 3131 (move them with `BLOG_E2E_BACKEND_PORT` and `BLOG_E2E_FRONTEND_PORT`). It never reads `.env` and never touches Atlas, mail, Stripe or FX.
Fixture controls only seed users, posts and itineraries and simulate moderation hiding and deactivation;
every journey runs through the browser, the Next proxy and the real API. If mongodb-memory-server cannot
download MongoDB, set `MONGOMS_SYSTEM_BINARY` to a local `mongod`. If Playwright's browser download is
unavailable, set `PLAYWRIGHT_CHROMIUM_PATH` to an installed Chromium (or `PLAYWRIGHT_CHANNEL=chrome`).

Covered (22 tests): guest browsing with tag filter and pages of ten, clickable tags; keyword search by title,
tag and author name with interaction ordering and "No results"; guest like/comment/write sent to sign in and
returned; draft only in My posts and not in search or its tag page, publish puts it in both;
pasted tag list split; `?saved=` removed after showing; field errors; 6th tag and 31-character tag refused,
tags edited; another user cannot edit (clear page, API 403) and an admin cannot
write; delete with confirmation and cancel; deleting the only post on page 2 returns to page 1, and
`?deleted=` is removed after showing; like once (409 on a second like, and a like from another tab re-reads
the count) and unlike; comments in order, 501 characters refused, edit and delete own, and edit/delete of a
comment deleted in another tab; comment pages of ten; PNG upload, display and removal; a GIF refused by the
uploader in the browser and a fake PNG refused by the server with its own message; attach a public itinerary with the shared picker (private ones disabled, saved choice still checked after a reload, an unsaved pick on another page keeps its name); detaching; a trip turned private before saving refused with the backend's message on the picker; reporting a post and a comment (author sees no report button on their own post, guest sent to sign in and back); author page with posts and public itineraries
only; hidden post only for its author, "Deleted user" comments, deactivated author's page and post gone; `/blog` and a tag page drop a post on the next request after hiding and after deactivating;
no sideways scroll at 360, 768, 1024 and 1440 px on the list, post, author page and My posts, with a
90-character unbroken title, a 300-character unbroken word in the body, a 400-character unbroken comment and
a long itinerary title.

## Known limits

- `BlogStoryPreviews` is not mounted anywhere yet, so it has no browser test of its own; it reuses the
  tested list read and card parts.
