/** Strict date/target checks shared by seed, refresh, verify and reset. No I/O. */
export function evaluationDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? '')) throw new Error('Use --date YYYY-MM-DD for the evaluation date D.');
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new Error('The evaluation date must be a real calendar date.');
  return value;
}

export function dateOffset(date, offset) {
  evaluationDate(date);
  if (!Number.isInteger(offset)) throw new Error('Date offsets must be whole days.');
  const result = new Date(`${date}T00:00:00.000Z`);
  result.setUTCDate(result.getUTCDate() + offset);
  return result.toISOString().slice(0, 10);
}

export function mongoTarget(uri) {
  const match = /^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?([^/?]+)\/([^/?]+)(?:\?.*)?$/.exec(uri?.trim() ?? '');
  if (!match) throw new Error('Set EVAL_MONGODB_URI to an explicit separate evaluation database.');
  let database;
  try { database = decodeURIComponent(match[2]); } catch { throw new Error('Invalid evaluation database name.'); }
  if (!/^travel-booking-eval-\d{4}-\d{2}-\d{2}$/.test(database)) {
    throw new Error('The target must be named travel-booking-eval-YYYY-MM-DD. The demo and team databases are never seed/reset targets.');
  }
  return { host: match[1].toLowerCase(), database };
}

export function validateTarget(uri, date, protectedUri) {
  evaluationDate(date);
  const target = mongoTarget(uri);
  if (target.database !== `travel-booking-eval-${date}`) throw new Error('The evaluation database name must match --date.');
  if (protectedUri) {
    // A protected URI may name any ordinary database, unlike the strict target.
    const match = /^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?([^/?]+)\/([^?]*)/.exec(protectedUri.trim());
    if (match && match[1].toLowerCase() === target.host && decodeURIComponent(match[2]) === target.database) {
      throw new Error('The evaluation target is the protected source database.');
    }
  }
  return target;
}

export function assertOwnedDatabase(database, marker, date) {
  if (database !== `travel-booking-eval-${evaluationDate(date)}` || marker?._id !== 'sp1-final-evaluation' || marker?.evaluationDate !== date || marker?.database !== database) {
    throw new Error('Refusing reset: this database does not have the matching evaluation ownership marker.');
  }
}
