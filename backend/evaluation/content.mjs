/** Evaluation-only fixtures. The runner must guard a dedicated synthetic evaluation database. */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

// A complete 48x32 JPEG generated for this fixture pack, not just a file signature.
const JPEG = '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAgADADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDw+iiiv1g/IgooooAKKKKACiiigAooooAKKKKAP//Z';

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const name = Buffer.from(type);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([size, name, data, checksum]);
}

/** Small fully decodable RGB PNGs with differing colours for image-count and upload checks. */
function png(red, green, blue) {
  const width = 96, height = 64;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4);
  header[8] = 8; header[9] = 2;
  const pixels = Buffer.alloc(height * (1 + 3 * width));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * (1 + 3 * width) + 1 + 3 * x;
      pixels[i] = Math.min(255, red + Math.floor(x / 8));
      pixels[i + 1] = Math.min(255, green + Math.floor(y / 8));
      pixels[i + 2] = blue;
    }
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header), pngChunk('IDAT', deflateSync(pixels)), pngChunk('IEND', Buffer.alloc(0))]);
}

function pdf() {
  const stream = 'BT /F1 12 Tf 24 72 Td (Evaluation document: not an image.) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 320 120] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
  ];
  let text = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(text));
    text += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(text);
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) text += `${String(offset).padStart(10, '0')} 00000 n \n`;
  text += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(text);
}

/** No file or database writes: available before provider/hotel creation. */
export function evaluationAssets() {
  const validJpg = Buffer.from(JPEG, 'base64');
  const validPng = png(24, 92, 132);
  const images = Array.from({ length: 6 }, (_, i) => png(25 + i * 30, 90 + i * 12, 150 - i * 16));
  const logo = png(11, 31, 58);
  // Trailing bytes after JPEG EOI preserve a decodable image while exceeding the upload limit.
  const bigJpg = Buffer.concat([validJpg, Buffer.alloc(5 * 1024 * 1024 + 1 - validJpg.length)]);
  // A non-image file for rejection; never uploaded as valid content.
  const invalidPdf = pdf();
  const files = { 'valid.jpg': validJpg, 'valid.png': validPng, 'doc.pdf': invalidPdf,
    'big.jpg': bigJpg, 'airline-logo.png': logo };
  images.forEach((bytes, index) => { files[`image-${index + 1}.png`] = bytes; });
  return { validJpg, validPng, invalidPdf, bigJpg, images, logo, files };
}

/** Materialize IMG test files in the runner's private output folder, outside tracked sources. */
export async function createMediaFixtures(directory) {
  await mkdir(directory, { recursive: true });
  const assets = evaluationAssets();
  const manifest = [];
  for (const [filename, bytes] of Object.entries(assets.files)) {
    const path = join(directory, filename);
    await writeFile(path, bytes);
    manifest.push({ filename, path, bytes: bytes.length, expected: filename === 'doc.pdf' ? 'reject: not JPG/PNG'
      : filename === 'big.jpg' ? 'reject: exceeds 5 MiB' : 'accept: valid image' });
  }
  await writeFile(join(directory, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return { ...assets, manifest };
}

function invariant(condition, message) { if (!condition) throw new Error(`Evaluation content: ${message}`); }
const id = value => String(value?.reviewId ?? value?.reportId ?? value?.commentId ?? value?.postId ?? value?.itineraryId ?? value?.id ?? value?._id ?? value?.userId ?? value);
function account(ctx, key) {
  const found = ctx.state.accounts[key];
  invariant(found?.token && (found.userId || found.id), `missing account ${key} and its session`);
  return found;
}
function model(ctx, name) {
  const found = ctx.connection.models[name];
  invariant(found, `Mongoose model ${name} is unavailable`);
  return found;
}
const oid = (ctx, value) => new ctx.connection.base.Types.ObjectId(id(value));
const call = (ctx, method, path, body, owner) => ctx.api(method, path, body, account(ctx, owner).token);
async function checkpoint(ctx) { await ctx.save(); }

async function refreshOwners(ctx, keys) {
  invariant(typeof ctx.login === 'function', 'runner must provide login for resumable sessions');
  for (const key of [...new Set(keys)]) {
    const entry = ctx.state.accounts[key];
    invariant(entry && (entry.id || entry.userId), `missing account ${key}`);
    await ctx.login(entry);
  }
  await checkpoint(ctx);
}

async function once(ctx, key, action) {
  ctx.state.contentProgress ??= {};
  if (ctx.state.contentProgress[key]) return;
  await action();
  ctx.state.contentProgress[key] = true;
  await checkpoint(ctx);
}

function officialCity(ctx, name) {
  const found = ctx.refs?.cities?.find(row => row.name?.toLowerCase() === name.toLowerCase() && row.countryCode === 'EG');
  invariant(found?.cityId, `official ${name} city ID is absent; import the provided dataset before seeding`);
  return found;
}

async function itinerary(ctx, key, owner, title, cityNames, visibility = 'PRIVATE') {
  let current = ctx.state.itineraries[key];
  if (!current) {
    current = await call(ctx, 'POST', '/itineraries', { title, description: `Synthetic evaluation fixture ${key}.`,
      countries: ['EG'], startDate: ctx.date(5), currency: 'EGP', visibility }, owner);
    ctx.state.itineraries[key] = current;
    await checkpoint(ctx);
  } else current = await call(ctx, 'GET', `/itineraries/${id(current)}`, undefined, owner);
  invariant(current.days.length <= cityNames.length, `${key} has more days than specified; reset before preparing`);
  while (current.days.length < cityNames.length) {
    const number = current.days.length + 1;
    const city = officialCity(ctx, cityNames[number - 1]);
    current = await call(ctx, 'POST', `/itineraries/${id(current)}/days`, {
      city: city.cityId, countryCode: city.countryCode,
      notes: `Evaluation ${key}, day ${number}: explore ${city.name} and keep the daily plan together.`,
    }, owner);
    ctx.state.itineraries[key] = current;
    await checkpoint(ctx);
  }
  ctx.state.itineraries[key] = current;
  return current;
}

async function activity(ctx, key, owner, dayIndex, cost, currency = 'EGP') {
  let current = ctx.state.itineraries[key];
  const day = current.days[dayIndex];
  if (day.activities.length) return day.activities[0];
  const city = officialCity(ctx, day.city);
  const attraction = ctx.refs.attractions?.find(row => row.cityId === city.cityId);
  current = await call(ctx, 'POST', `/itineraries/${id(current)}/days/${day.dayId}/activities`, {
    title: attraction?.name ?? `${city.name} cultural walk`,
    description: `Synthetic evaluation activity in ${city.name}.`, location: city.name,
    ...(attraction ? { attractionId: attraction.attractionId } : {}),
    startTime: '10:00', endTime: '12:00', ...(cost === undefined ? {} : { cost, currency }),
  }, owner);
  ctx.state.itineraries[key] = current;
  await checkpoint(ctx);
  return current.days[dayIndex].activities[0];
}

async function budget(ctx, key, owner, dayIndex, category, amount, currency = 'EGP') {
  const current = ctx.state.itineraries[key], day = current.days[dayIndex];
  if (day.budgets.some(row => row.category === category && row.amount === amount && row.currency === currency)) return;
  ctx.state.itineraries[key] = await call(ctx, 'POST', `/itineraries/${id(current)}/days/${day.dayId}/budgets`,
    { category, amount, currency, description: `Evaluation ${key}: ${category.toLowerCase()}.` }, owner);
  await checkpoint(ctx);
}

async function transport(ctx, key, owner, dayIndex, amount) {
  const current = ctx.state.itineraries[key];
  if (current.transportCosts.length) return;
  ctx.state.itineraries[key] = await call(ctx, 'POST', `/itineraries/${id(current)}/transport-costs`, {
    fromCity: officialCity(ctx, 'Cairo').cityId, toCity: officialCity(ctx, 'Luxor').cityId,
    mode: 'TRAIN', amount, currency: 'EGP', dayId: current.days[dayIndex].dayId, notes: `Evaluation ${key}: Cairo to Luxor.`,
  }, owner);
  await checkpoint(ctx);
}

async function post(ctx, key, owner, title, status = 'PUBLISHED', tags = ['egypt']) {
  if (!ctx.state.posts[key]) {
    ctx.state.posts[key] = await call(ctx, 'POST', '/posts', { title,
      content: `${title}. This synthetic travel story is prepared for the evaluation. It describes planning, local visits and practical observations without using personal data.`,
      tags, status }, owner);
    await checkpoint(ctx);
  }
  return ctx.state.posts[key];
}

async function postImage(ctx, key, owner, bytes, filename, index) {
  const current = await call(ctx, 'GET', `/posts/${id(ctx.state.posts[key])}`, undefined, owner);
  ctx.state.posts[key] = current.images.length > index ? current
    : await ctx.upload(`/posts/${id(current)}/images`, 'image', bytes, filename, account(ctx, owner).token);
  await checkpoint(ctx);
}

async function comment(ctx, key, postKey, owner, content) {
  ctx.state.comments ??= {};
  if (ctx.state.comments[key]) return ctx.state.comments[key];
  const existing = await model(ctx, 'Comment').findOne({ postId: oid(ctx, ctx.state.posts[postKey]),
    userId: oid(ctx, account(ctx, owner)), content }).lean().exec();
  const result = existing ? { commentId: existing._id.toString(), postId: id(ctx.state.posts[postKey]), content }
    : await call(ctx, 'POST', `/posts/${id(ctx.state.posts[postKey])}/comments`, { content }, owner);
  ctx.state.comments[key] = result;
  await checkpoint(ctx);
  return result;
}

async function like(ctx, key, postKey, owner) {
  ctx.state.likes ??= {};
  if (ctx.state.likes[key]) return;
  const existing = await model(ctx, 'Like').exists({ postId: oid(ctx, ctx.state.posts[postKey]), userId: oid(ctx, account(ctx, owner)) });
  if (!existing) await call(ctx, 'POST', `/posts/${id(ctx.state.posts[postKey])}/like`, {}, owner);
  ctx.state.likes[key] = { postId: id(ctx.state.posts[postKey]), userId: id(account(ctx, owner)) };
  await checkpoint(ctx);
}

async function backdatePost(ctx, key, offset) {
  const timestamp = new Date(`${ctx.date(offset)}T09:00:00+02:00`);
  await model(ctx, 'BlogPost').collection.updateOne({ _id: oid(ctx, ctx.state.posts[key]) },
    { $set: { createdAt: timestamp, updatedAt: timestamp, publishedAt: timestamp } });
}

/** Run after accounts and reference import; review accounts RV01..RV10 must exist. */
export async function seedContent(ctx) {
  ctx.state.itineraries ??= {}; ctx.state.posts ??= {};
  invariant(typeof ctx.upload === 'function', 'runner must provide authenticated multipart upload');
  officialCity(ctx, 'Cairo'); officialCity(ctx, 'Luxor');
  await refreshOwners(ctx, ['U1', 'U2', 'U5', 'U6', ...Array.from({ length: 10 }, (_, index) => `RV${String(index + 1).padStart(2, '0')}`)]);
  const assets = ctx.assets ?? evaluationAssets();
  ctx.state.contentReferenceIds = { country: 'EG', cities: ['Cairo', 'Luxor'].map(name => officialCity(ctx, name)),
    attractions: ctx.refs.attractions.filter(row => ['Cairo', 'Luxor'].some(name => officialCity(ctx, name).cityId === row.cityId)) };

  await itinerary(ctx, 'I1', 'U1', 'Egypt four-day private plan', ['Cairo', 'Cairo', 'Luxor', 'Luxor']);
  for (let day = 0; day < 4; day++) await activity(ctx, 'I1', 'U1', day);
  await itinerary(ctx, 'I2', 'U1', 'Nile journey: Cairo and Luxor', ['Cairo', 'Cairo', 'Luxor', 'Luxor', 'Luxor'], 'PUBLIC');
  for (let day = 0; day < 5; day++) await activity(ctx, 'I2', 'U1', day, 100 + day * 25);
  for (let day = 0; day < 2; day++) await once(ctx, `I2-image-${day}`, async () => {
    ctx.state.itineraries.I2 = await call(ctx, 'GET', `/itineraries/${id(ctx.state.itineraries.I2)}`, undefined, 'U1');
    const current = ctx.state.itineraries.I2.days[day].activities[0];
    if (!current.images.length) ctx.state.itineraries.I2 = await ctx.upload(`/activities/${current.activityId}/images`, 'image',
      day === 0 ? assets.validJpg : assets.validPng, day === 0 ? 'valid.jpg' : 'valid.png', account(ctx, 'U1').token);
  });
  await budget(ctx, 'I2', 'U1', 0, 'FOOD', 250);
  await budget(ctx, 'I2', 'U1', 1, 'ACCOMMODATION', 1600);
  await transport(ctx, 'I2', 'U1', 2, 700);

  await itinerary(ctx, 'I3', 'U1', 'Nile sixty-day disposable itinerary',
    Array.from({ length: 60 }, (_, index) => index < 30 ? 'Cairo' : 'Luxor'), 'PUBLIC');
  if (!ctx.state.itineraries.I3c) {
    ctx.state.itineraries.I3c = await call(ctx, 'POST', `/itineraries/${id(ctx.state.itineraries.I3)}/clone`, {}, 'U2');
    await checkpoint(ctx);
  }
  invariant(ctx.state.itineraries.I3c.days.length === 60, 'I3c must contain exactly sixty independently cloned days');

  await itinerary(ctx, 'I4', 'U1', 'Exact EGP budget: 4500', ['Cairo', 'Luxor']);
  await activity(ctx, 'I4', 'U1', 0, 700);
  await budget(ctx, 'I4', 'U1', 0, 'FOOD', 500);
  await budget(ctx, 'I4', 'U1', 0, 'ACCOMMODATION', 2000);
  await budget(ctx, 'I4', 'U1', 0, 'LOCAL_TRANSPORT', 300);
  await transport(ctx, 'I4', 'U1', 1, 1000);
  const exact = await call(ctx, 'GET', `/itineraries/${id(ctx.state.itineraries.I4)}/budget-summary?currency=EGP`, undefined, 'U1');
  invariant(exact.currency === 'EGP' && exact.totals.grandTotal === 4500, 'I4 must total exactly 4500 EGP with no other costs');
  ctx.state.itineraryBudgets ??= {};
  ctx.state.itineraryBudgets.I4 = exact;

  await itinerary(ctx, 'I5', 'U1', 'Mixed currency: EGP food and USD activity', ['Cairo']);
  await budget(ctx, 'I5', 'U1', 0, 'FOOD', 1000);
  await activity(ctx, 'I5', 'U1', 0, 50, 'USD');
  await itinerary(ctx, 'I6', 'U5', 'Disposable public Cairo plan', ['Cairo'], 'PUBLIC');
  await activity(ctx, 'I6', 'U5', 0);
  await itinerary(ctx, 'I7', 'U2', 'Public Luxor itinerary for moderation', ['Luxor'], 'PUBLIC');
  await activity(ctx, 'I7', 'U2', 0);

  await post(ctx, 'P1', 'U1', 'Draft Nile planning notes', 'DRAFT', ['egypt', 'nile']);
  await post(ctx, 'P2', 'U1', 'Nile discoveries in Egypt', 'PUBLISHED', ['egypt', 'nile']);
  await post(ctx, 'P3', 'U2', 'A second traveler explores Egypt');
  await post(ctx, 'P15', 'U5', 'A disposable traveler shares a Cairo day');
  await post(ctx, 'P-U6', 'U6', 'An active traveler shares an Egyptian journey');
  await postImage(ctx, 'P1', 'U1', assets.validPng, 'valid.png', 0);
  await postImage(ctx, 'P2', 'U1', assets.validJpg, 'valid.jpg', 0);
  await postImage(ctx, 'P2', 'U1', assets.validPng, 'valid.png', 1);
  await once(ctx, 'P2-itinerary', () => call(ctx, 'PATCH', `/posts/${id(ctx.state.posts.P2)}/itinerary`, { itineraryId: id(ctx.state.itineraries.I2) }, 'U1'));
  await comment(ctx, 'C1', 'P2', 'U2', 'The Nile details are useful. Thank you for sharing this route.');
  await like(ctx, 'L1', 'P2', 'U2');
  await comment(ctx, 'C2', 'P2', 'RV01', 'Synthetic comment prepared for the report moderation scenario.');
  await comment(ctx, 'C3', 'P2', 'U6', 'Synthetic comment prepared for direct moderation without a report.');
  await comment(ctx, 'C-U5', 'P2', 'U5', 'A disposable traveler comment to check anonymous content after deactivation.');

  const authors = ['U5', ...Array.from({ length: 10 }, (_, index) => `RV${String(index + 1).padStart(2, '0')}`)];
  for (let index = 0; index < 11; index++) {
    const key = `P${index + 4}`, score = index >= 9 ? 1 : 10 - index;
    await post(ctx, key, authors[index], `Luxor travel story ${String(index + 1).padStart(2, '0')}`, 'PUBLISHED', ['egypt', 'luxor']);
    await like(ctx, `${key}-like`, key, 'U1');
    for (let number = 1; number < score; number++) await comment(ctx, `${key}-score-${number}`, key, 'U2',
      `Evaluation ${key} interaction ${String(number).padStart(2, '0')}: useful Luxor planning detail.`);
    // P14 is newer than P13 at their tied score of one.
    await backdatePost(ctx, key, index - 12);
    const actual = await call(ctx, 'GET', `/posts/${id(ctx.state.posts[key])}`, undefined, 'U1');
    invariant(actual.likesCount + actual.commentsCount === score, `${key} interaction score must equal ${score}`);
    ctx.state.posts[key] = actual;
    await checkpoint(ctx);
  }
  const first = await call(ctx, 'GET', '/posts?q=Luxor&tag=luxor&page=1', undefined, 'U1');
  const second = await call(ctx, 'GET', '/posts?q=Luxor&tag=luxor&page=2', undefined, 'U1');
  invariant(first.total === 11 && first.items.length === 10 && second.items.length === 1, 'Luxor search must paginate eleven posts');
  invariant(id(first.items[9]) === id(ctx.state.posts.P14) && id(second.items[0]) === id(ctx.state.posts.P13), 'tied scores must put newer P14 before P13');
  ctx.state.contentEvidence = { exactBudget: 4500, currency: 'EGP', searchTotal: first.total,
    luxorRanking: [...first.items, ...second.items].map(row => ({ postId: id(row), score: row.likesCount + row.commentsCount, publishedAt: row.publishedAt })),
    cloneDayCount: ctx.state.itineraries.I3c.days.length };
  for (const key of ['P1', 'P2']) ctx.state.posts[key] = await call(ctx, 'GET', `/posts/${id(ctx.state.posts[key])}`, undefined, 'U1');
  await checkpoint(ctx);
}

/** Run after seedBookings and seedContent: REP3 needs a real completed-stay review in RV1. */
export async function seedAdminEvidence(ctx) {
  ctx.state.reports ??= {};
  await refreshOwners(ctx, ['A1', 'U1', 'U2', 'U7', 'RV02']);
  const review = ctx.state.reviews?.RV1?.find(row => row.accountKey === 'U5') ?? ctx.state.reviews?.RV1?.[0];
  invariant(review, 'REP3 requires an RV1 review from a completed stay');
  const targets = [
    ['REP1', 'POST', ctx.state.posts.P5, 'U1'],
    ['REP2', 'COMMENT', ctx.state.comments.C2, 'U2'],
    ['REP3', 'REVIEW', review, 'U7'],
    ['REP4', 'ITINERARY', ctx.state.itineraries.I7, 'RV02'],
  ];
  for (const [key, targetType, target, reporter] of targets) {
    if (!ctx.state.reports[key]) {
      ctx.state.reports[key] = await call(ctx, 'POST', '/reports', { targetType, targetId: id(target),
        reason: `Synthetic evaluation ${key}: review this ${targetType.toLowerCase()} under the platform content rules.` }, reporter);
      await checkpoint(ctx);
    }
  }
  ctx.state.moderation = { MOD1: { postId: id(ctx.state.posts.P6), commentId: id(ctx.state.comments.C3), reported: false } };
  // Provider/moderator setup went through the application and created genuine audit records.
  const audits = await model(ctx, 'AuditLog').find({ adminId: oid(ctx, account(ctx, 'A1')) }).sort({ createdAt: 1 }).limit(3).lean().exec();
  invariant(audits.length >= 3, 'LOG1 requires three real admin setup actions before content evidence');
  for (let index = 0; index < audits.length; index++) await model(ctx, 'AuditLog').collection.updateOne({ _id: audits[index]._id },
    { $set: { createdAt: new Date(`${ctx.date(index - 3)}T08:00:00+02:00`) } });
  ctx.state.auditEvidence = { LOG1: audits.map(row => ({ id: row._id.toString(), action: row.action, targetType: row.targetType, targetId: row.targetId.toString() })) };

  // Historical synthetic inbox fixtures, deliberately without outbound email delivery.
  const notifications = model(ctx, 'Notification'), owner = oid(ctx, account(ctx, 'U1'));
  const messages = [
    ['BOOKING_CONFIRMED', 'Evaluation history: your booking was confirmed. Keep protected FB1 and HB2 for the session.'],
    ['BOOKING_CANCELLED', 'Evaluation history: an earlier booking was cancelled; view its refund status in your bookings.'],
    ['REFUND_ISSUED', 'Evaluation history: a refund for an earlier cancellation was issued.'],
    ['FLIGHT_SCHEDULE_CHANGED', 'Evaluation history: the departure time of an earlier flight changed. Check the updated schedule.'],
  ];
  const inbox = [];
  for (const [type, message] of messages) {
    let found = await notifications.findOne({ userId: owner, type, message }).exec();
    if (!found) found = await notifications.create({ userId: owner, type, message, isRead: false, readAt: null });
    else { found.isRead = false; found.readAt = null; await found.save(); }
    inbox.push({ id: found._id.toString(), type });
  }
  ctx.state.notificationEvidence = { NOT1: inbox, origin: 'explicit synthetic historical fixture; no email sent' };
  await checkpoint(ctx);
}

/** Read-only fixture assertions against the actual stored documents and public API ranking. */
export async function verifyContent(ctx) {
  const checks = [];
  const Itinerary = model(ctx, 'Itinerary'), BlogPost = model(ctx, 'BlogPost');
  const readItinerary = key => Itinerary.findById(id(ctx.state.itineraries[key])).lean().exec();
  const i1 = await readItinerary('I1');
  invariant(i1?.userId.toString() === id(account(ctx, 'U1')) && i1.visibility === 'PRIVATE', 'I1 owner/private status');
  invariant(i1.days.map(day => day.city).join(',') === 'Cairo,Cairo,Luxor,Luxor'
    && i1.days.every(day => day.notes && day.activities.length >= 1), 'I1 four cities, notes and activities');
  const i2 = await readItinerary('I2');
  invariant(i2.visibility === 'PUBLIC' && /Nile/.test(i2.title) && i2.days.length === 5
    && i2.days.some(day => day.activities.some(item => item.images.length > 0))
    && i2.days.some(day => day.budgets.length > 0) && i2.transportCosts.length > 0, 'I2 public Nile plan with five days, images, budget and transport');
  const i3 = await readItinerary('I3'), clone = await readItinerary('I3c');
  invariant(i3.visibility === 'PUBLIC' && i3.days.length === 60 && clone.days.length === 60
    && clone.userId.toString() === id(account(ctx, 'U2')) && clone.visibility === 'PRIVATE'
    && clone.clonedFrom.itineraryId.toString() === i3._id.toString()
    && clone.days.every(day => !i3.days.some(original => original._id.toString() === day._id.toString())), 'I3/I3c independent sixty-day clone');
  checks.push('I1 four-day private plan; I2 five-day public Nile plan with media and costs; I3 and U2 clone have sixty independent days');
  await refreshOwners(ctx, ['U1']);
  const i4 = await readItinerary('I4');
  const i4Budgets = i4.days.flatMap(day => day.budgets), i4Activities = i4.days.flatMap(day => day.activities);
  const expected = { FOOD: 500, ACCOMMODATION: 2000, LOCAL_TRANSPORT: 300 };
  invariant(i4.visibility === 'PRIVATE' && i4Budgets.length === 3 && Object.entries(expected).every(([category, amount]) =>
    i4Budgets.some(item => item.category === category && item.amount === amount && item.currency === 'EGP'))
    && i4Activities.length === 1 && i4Activities[0].cost === 700 && i4Activities[0].currency === 'EGP'
    && i4.transportCosts.length === 1 && i4.transportCosts[0].amount === 1000 && i4.transportCosts[0].currency === 'EGP'
    && i4.linkedBookings.length === 0, 'I4 must contain exactly the five specified costs and no linked booking');
  const exact = await call(ctx, 'GET', `/itineraries/${i4._id}/budget-summary?currency=EGP`, undefined, 'U1');
  invariant(exact.totals.grandTotal === 4500, 'I4 API must total 4500 EGP');
  const i5 = await readItinerary('I5'), i5Budgets = i5.days.flatMap(day => day.budgets), i5Activities = i5.days.flatMap(day => day.activities);
  invariant(i5.visibility === 'PRIVATE' && i5Budgets.length === 1 && i5Budgets[0].category === 'FOOD'
    && i5Budgets[0].amount === 1000 && i5Budgets[0].currency === 'EGP'
    && i5Activities.length === 1 && i5Activities[0].cost === 50 && i5Activities[0].currency === 'USD'
    && i5.transportCosts.length === 0 && i5.linkedBookings.length === 0, 'I5 exact EGP/USD entries');
  const i6 = await readItinerary('I6'), i7 = await readItinerary('I7');
  invariant(i6.visibility === 'PUBLIC' && i6.userId.toString() === id(account(ctx, 'U5'))
    && i7.visibility === 'PUBLIC' && i7.userId.toString() === id(account(ctx, 'U2')), 'I6/I7 public ownership');
  checks.push('I4 contains only 500+2000+300+700+1000 EGP and totals 4500 through the API; I5 contains only 1000 EGP food and 50 USD activity');

  const p1 = await BlogPost.findById(id(ctx.state.posts.P1)).lean().exec(), p2 = await BlogPost.findById(id(ctx.state.posts.P2)).lean().exec();
  invariant(p1.status === 'DRAFT' && p1.images.length === 1 && p1.tags.length === 2, 'P1 draft, two tags and one image');
  invariant(p2.status === 'PUBLISHED' && p2.tags.includes('egypt') && p2.tags.includes('nile')
    && p2.images.length === 2 && p2.images.some(image => image.contentType === 'image/jpeg')
    && p2.images.some(image => image.contentType === 'image/png'), 'P2 published egypt/nile with JPG and PNG');
  const searchPosts = await BlogPost.find({ _id: { $in: Array.from({ length: 11 }, (_, index) => oid(ctx, ctx.state.posts[`P${index + 4}`])) } }).lean().exec();
  invariant(searchPosts.length === 11 && new Set(searchPosts.map(row => row.userId.toString())).size === 11
    && searchPosts.every(row => row.status === 'PUBLISHED' && /Luxor/.test(row.title) && row.tags.includes('luxor')), 'P4-P14 eleven distinct published authors');
  const first = await call(ctx, 'GET', '/posts?q=Luxor&tag=luxor&page=1', undefined, 'U1');
  const second = await call(ctx, 'GET', '/posts?q=Luxor&tag=luxor&page=2', undefined, 'U1');
  invariant(first.total === 11 && first.items.length === 10 && second.items.length === 1
    && id(first.items[9]) === id(ctx.state.posts.P14) && id(second.items[0]) === id(ctx.state.posts.P13), 'Public search ranking and date tie-break');
  checks.push('P1/P2 image and tag counts match; eleven Luxor authors paginate and rank, with newer P14 ahead of tied P13');

  const reports = await model(ctx, 'Report').find({ _id: { $in: ['REP1', 'REP2', 'REP3', 'REP4'].map(key => oid(ctx, ctx.state.reports[key])) } }).lean().exec();
  invariant(reports.length === 4 && reports.every(row => row.status === 'OPEN')
    && new Set(reports.map(row => row.userId.toString())).size === 4, 'REP1-REP4 open reports by different users');
  invariant(!await model(ctx, 'Report').exists({ targetId: { $in: [oid(ctx, ctx.state.posts.P6), oid(ctx, ctx.state.comments.C3)] } }), 'MOD1 post/comment must not be reported');
  invariant(await model(ctx, 'AuditLog').countDocuments({ adminId: oid(ctx, account(ctx, 'A1')) }) >= 3, 'LOG1 three actual admin actions');
  const unread = await model(ctx, 'Notification').find({ userId: oid(ctx, account(ctx, 'U1')), isRead: false }).lean().exec();
  invariant(['BOOKING_CONFIRMED', 'BOOKING_CANCELLED', 'REFUND_ISSUED', 'FLIGHT_SCHEDULE_CHANGED'].every(type => unread.some(row => row.type === type)), 'NOT1 unread required event types');
  checks.push('Four open reports use different reporters; direct moderation targets remain unreported; admin audit and unread event types are present');
  return checks;
}

/** Source audit only. BUILD must be supplied by the runner from the actual evaluated build. */
export const renderingReadiness = {
  REN1: { status: 'implemented', required: 'Published post, author and public itinerary use static/ISR rendering',
    current: ['frontend/src/app/blog/[id]/page.tsx force-static/revalidate=300', 'frontend/src/app/authors/[id]/page.tsx force-static/revalidate=300',
      'frontend/src/app/explore/itineraries/[id]/page.tsx force-static/revalidate=300'],
    visibility: 'Every canonical and internal cached URL passes an uncached anonymous proxy gate; the entire public payload determines the cached revision, including author lists and attached itinerary visibility.',
    personalization: 'Cookie-bearing requests and later query pages use separate no-store dynamic views; no cookies or Authorization enter the public cache.',
    verification: 'Production default build and 27/27 blog/rendering browser checks passed on 2026-12-12; .local/evidence contains the complete logs, source fingerprints, build ID and cache headers. Match that evidence to the evaluated source before claiming ready.' },
  REN2: { status: 'implemented', required: 'Search, private itineraries, bookings and dashboards stay dynamic' },
  REN3: { status: 'implemented', required: 'Blog and itinerary editors are client components',
    files: ['frontend/src/features/blog/post-editor.tsx', 'frontend/src/features/itineraries/itinerary-editor.tsx'] },
  BUILD: { status: 'runner-evidence-required', required: 'Save next build output from the evaluated commit; do not relabel dynamic routes as ISR' },
};
