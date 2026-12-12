/**
 * Final evaluation Seed List, blog rows (Person 8, Hicham): P1-P15, C1 and L1.
 *
 * A building block for the team's combined evaluation seed, in the same style as Arwa's
 * seed-admin-rows.mjs. Everything goes through the public API (the Session helper of
 * seed-demo.mjs), so posts, images, comments and likes pass the normal validation and counters.
 * Run it after the accounts exist and BEFORE seed-admin-rows.mjs, which needs P2, P3, P5 and P6.
 *
 *   P1        U1 draft, tags egypt + luxor, 1 image
 *   P2        U1 published, tags egypt + nile, 2 PNG images; comment C1 and like L1 by U2
 *   P3        U2 published
 *   P4-P14    11 published posts by 11 different travelers, "Luxor" in the title and tag luxor.
 *             Search score (likes + comments) is 12, 11, ..., 4 for P4-P12 and 3 for both P13 and
 *             P14; P13 is published before P14, so the tie is broken by date.
 *   P15       U5 published (U5 is the disposable traveler of ACC-S07)
 *   P6        is also MOD1's post: no report is ever made on it here.
 *   P5        is written by a Luxor author, never by U1, because U1 reports it (REP1).
 *
 * Not made here: C2 and C3 (seed-admin-rows.mjs writes them), and U5's comment on P2 (that is C2).
 *
 * Inputs the combined seed passes in:
 *   api          the backend's base URL ending in /api (for the multipart image upload)
 *   sessionFor   (key) => Session for 'U1', 'U2' or 'U5'
 *   traveler     async ({ name, email }) => Session, registers the traveler if needed and signs in
 *                (seed-demo.mjs's traveler() helper). Used for the 11 Luxor authors.
 *   connection   optional MongoDB connection. When given, P13 and P14 get publish dates on two
 *                different days (D-3 and D-2) instead of a few seconds apart.
 *   evaluationDate optional 'YYYY-MM-DD' (D), only used with connection.
 *
 * Running it again changes nothing that already exists: posts are found by title in the author's
 * "My posts", a repeated like answers 409 and is skipped, comments are found by their text.
 */
import { deflateSync } from 'node:zlib';

export const LUXOR_AUTHOR_EMAIL = (n) => `eval.luxor.author${n}@example.com`;

const TEXT = {
  P1: { title: 'Evaluation P1: draft about Luxor temples', content: 'A draft I am still writing about Karnak and Luxor Temple.', tags: ['egypt', 'luxor'] },
  P2: { title: 'Evaluation P2: five days on the Nile', content: 'From Cairo to Luxor and Aswan by train and felucca, with tips on tickets and timing.', tags: ['egypt', 'nile'] },
  P3: { title: 'Evaluation P3: a weekend in Alexandria', content: 'The corniche, the library and the best seafood near the harbour.', tags: ['egypt', 'alexandria'] },
  P15: { title: 'Evaluation P15: Dahab on a budget', content: 'Diving, hostels and the cheapest way to reach Dahab from Cairo.', tags: ['egypt', 'sinai'] },
};
export const C1_TEXT = 'Evaluation C1: great tips, thanks for sharing!';
const SCORE_COMMENT = (n) => `Evaluation score comment ${n}: very useful.`;

/** Search scores for P4-P14 (likes + comments). P13 and P14 tie on purpose. */
const LUXOR_SCORES = [12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 3];

/** A small solid-colour PNG, so the upload passes the JPG/PNG content check and shows in the browser. */
export function pngImage(red, green, blue, size = 64) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buffer) => {
    let c = 0xffffffff;
    for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
    const check = Buffer.alloc(4); check.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, check]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4);
  header[8] = 8; header[9] = 2; // 8-bit RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: size }, () => [red, green, blue]).flat())]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: size }, () => row)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** POST /posts/:id/images as multipart, with the session's cookies. */
async function uploadImage(api, session, postId, buffer, filename) {
  const form = new FormData();
  form.append('image', new Blob([buffer], { type: 'image/png' }), filename);
  const response = await fetch(`${api}/posts/${postId}/images`, {
    method: 'POST',
    headers: { cookie: [...session.cookies].map(([k, v]) => `${k}=${v}`).join('; ') },
    body: form,
  });
  if (!response.ok) throw new Error(`POST /posts/${postId}/images → ${response.status}: ${await response.text()}`);
  return response.json();
}

async function allPages(session, path) {
  const first = await session.get(path);
  const items = [...(first.items ?? [])];
  for (let page = 2; page <= (first.totalPages ?? 1); page += 1) {
    items.push(...((await session.get(`${path}${path.includes('?') ? '&' : '?'}page=${page}`)).items ?? []));
  }
  return items;
}

/** The author's post with this title, created (with `images` PNGs) when it is not there yet. */
async function ensurePost(api, author, { title, content, tags }, status, images = []) {
  const mine = await allPages(author, '/posts/mine');
  const found = mine.find(post => post.title === title);
  if (found) return found.postId;
  const created = await author.post('/posts', { title, content, tags, status });
  const postId = created.postId ?? created._id ?? created.id;
  for (const [index, image] of images.entries()) await uploadImage(api, author, postId, image, `evaluation-${index + 1}.png`);
  return postId;
}

async function like(session, postId) {
  try {
    await session.post(`/posts/${postId}/like`);
  } catch (error) {
    if (error.status !== 409) throw error; // already liked
  }
}

async function ensureComment(session, postId, text) {
  const comments = await allPages(session, `/posts/${postId}/comments`);
  const found = comments.find(comment => comment.content === text);
  if (found) return found.commentId;
  return (await session.post(`/posts/${postId}/comments`, { content: text })).commentId;
}

export async function seedBlogRows({ api, sessionFor, traveler, connection, evaluationDate, log = console.log }) {
  const [u1, u2, u5] = await Promise.all(['U1', 'U2', 'U5'].map(sessionFor));
  const ids = {};

  ids.P1 = await ensurePost(api, u1, TEXT.P1, 'DRAFT', [pngImage(200, 120, 40)]);
  ids.P2 = await ensurePost(api, u1, TEXT.P2, 'PUBLISHED', [pngImage(30, 110, 180), pngImage(230, 190, 90)]);
  ids.P3 = await ensurePost(api, u2, TEXT.P3, 'PUBLISHED');
  ids.P15 = await ensurePost(api, u5, TEXT.P15, 'PUBLISHED');
  ids.C1 = await ensureComment(u2, ids.P2, C1_TEXT);
  await like(u2, ids.P2); // L1
  log(`  P1 draft, P2 (C1 + L1 by U2), P3, P15: ready`);

  // P4-P14: 11 different authors. Likes come from the other Luxor authors (at most 10), the rest
  // of each score from comments by U2, so the scores are exact.
  const authors = [];
  for (let n = 1; n <= LUXOR_SCORES.length; n += 1) {
    authors.push(await traveler({ name: `Luxor Writer ${n}`, email: LUXOR_AUTHOR_EMAIL(n) }));
  }
  for (const [index, score] of LUXOR_SCORES.entries()) {
    const key = `P${index + 4}`;
    const post = {
      title: `Evaluation ${key}: Luxor story ${index + 1}`,
      content: `My days in Luxor: temples, the West Bank and a hot-air balloon at sunrise (story ${index + 1}).`,
      tags: ['luxor', 'egypt'],
    };
    ids[key] = await ensurePost(api, authors[index], post, 'PUBLISHED');
    const likers = authors.filter((_, other) => other !== index).slice(0, score);
    for (const liker of likers) await like(liker, ids[key]);
    for (let n = 1; n <= score - likers.length; n += 1) await ensureComment(u2, ids[key], SCORE_COMMENT(n));
  }
  log(`  P4-P14 Luxor search set: scores ${LUXOR_SCORES.join(', ')}`);

  if (connection && evaluationDate) {
    const { Types } = (await import('mongoose')).default;
    const day = (offset) => new Date(Date.parse(`${evaluationDate}T09:00:00Z`) + offset * 86_400_000);
    await connection.collection('blogposts').updateOne({ _id: new Types.ObjectId(ids.P13) }, { $set: { publishedAt: day(-3) } });
    await connection.collection('blogposts').updateOne({ _id: new Types.ObjectId(ids.P14) }, { $set: { publishedAt: day(-2) } });
    log('  P13 / P14 publish dates set to D-3 / D-2');
  }

  return ids;
}

/**
 * Reset after the evaluation. P1, P2 and C1/L1 are "Yes - restore" rows: the evaluator may edit,
 * publish or delete P1, edit P2, or remove C1 and L1. This puts U1's two posts back by deleting
 * them (and their comments, likes and images through the API) so seedBlogRows creates them fresh,
 * then runs seedBlogRows again. Posts the evaluator renamed are found by id.
 */
export async function resetBlogRows({ sessionFor, ids = {}, ...seedInput }) {
  const u1 = await sessionFor('U1');
  for (const postId of [ids.P1, ids.P2].filter(Boolean)) {
    try { await u1.request('DELETE', `/posts/${postId}`); } catch (error) {
      if (error.status !== 404) throw error; // already deleted during the evaluation
    }
  }
  for (const title of [TEXT.P1.title, TEXT.P2.title]) {
    const left = (await allPages(u1, '/posts/mine')).find(post => post.title === title);
    if (left) await u1.request('DELETE', `/posts/${left.postId}`);
  }
  return seedBlogRows({ sessionFor, ...seedInput });
}
