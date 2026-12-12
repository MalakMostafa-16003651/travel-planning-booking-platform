import { randomBytes } from 'node:crypto';
import { assertOwnedDatabase } from './target.mjs';

const MARKER = '_evaluation_setup';
const MARKER_ID = 'sp1-final-evaluation';
const PHASES = ['prepared', 'payments-closed', 'cleared', 'marker-rotated', 'state-rotated', 'complete'];
const token = value => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value);
const transition = journal => ({ id: journal.transitionId, fromRunId: journal.fromRunId, toRunId: journal.toRunId });
const sameTransition = (value, journal) => value?.id === journal.transitionId && value?.fromRunId === journal.fromRunId && value?.toRunId === journal.toRunId;

/** All checks precede writes, including on a retry after a process crash. */
export function assertResetBinding({ database, date, host, state, marker, journal }) {
  assertOwnedDatabase(database, marker, date);
  if (state.database !== database || state.evaluationDate !== date || state.targetHost !== host || !token(state.runId) || !token(marker.runId)) {
    throw new Error('The reset target, marker and private state do not have the same evaluation identity.');
  }
  if (!journal) {
    if (marker.runId !== state.runId || marker.resetTransition) throw new Error('An unfinished or different reset requires its matching private journal.');
    return;
  }
  if (journal.version !== 1 || journal.database !== database || journal.evaluationDate !== date || journal.targetHost !== host
    || !PHASES.includes(journal.phase) || !token(journal.transitionId) || !token(journal.fromRunId) || !token(journal.toRunId)
    || journal.fromRunId === journal.toRunId || ![journal.fromRunId, journal.toRunId].includes(state.runId)) {
    throw new Error('The private reset journal belongs to a different target or transition.');
  }
  if (marker.runId === journal.fromRunId) {
    const unboundPreparation = journal.phase === 'prepared' && !marker.resetTransition;
    if (state.runId !== journal.fromRunId || PHASES.indexOf(journal.phase) > PHASES.indexOf('cleared')
      || (!unboundPreparation && !sameTransition(marker.resetTransition, journal))) {
      throw new Error('The old evaluation marker does not match this reset transition.');
    }
    return;
  }
  if (marker.runId !== journal.toRunId) throw new Error('The database belongs to another evaluation run.');
  if (marker.resetTransition) {
    if (!sameTransition(marker.resetTransition, journal) || !['cleared', 'marker-rotated', 'state-rotated'].includes(journal.phase)) {
      throw new Error('The rotated evaluation marker does not match this reset journal.');
    }
    return;
  }
  if (state.runId !== journal.toRunId || !['state-rotated', 'complete'].includes(journal.phase) || !sameTransition(marker.lastResetTransition, journal)) {
    throw new Error('The completed database transition is not confirmed by private state and journal.');
  }
}

export function assertStableEvaluationState({ database, date, host, state, marker, journal }) {
  if (journal && journal.phase !== 'complete') throw new Error('An evaluation reset is unfinished. Resume reset with its existing private journal first.');
  assertResetBinding({ database, date, host, state, marker });
}

async function markerOf(database) { return database.collection(MARKER).findOne({ _id: MARKER_ID }); }
function transitionFilter(journal) {
  return { 'resetTransition.id': journal.transitionId, 'resetTransition.fromRunId': journal.fromRunId, 'resetTransition.toRunId': journal.toRunId };
}
function confirmed(result) {
  if (result.acknowledged === false || result.matchedCount !== 1) throw new Error('The evaluation reset marker changed; retry only with the matching private journal.');
}

/** Uses ordinary delete permission, preserves collections/indexes, and never clears the ownership marker. */
export async function clearEvaluationDocuments({ database, date, host, state, journal }) {
  let marker = await markerOf(database);
  assertResetBinding({ database: database.databaseName, date, host, state, marker, journal });
  if (journal.phase !== 'payments-closed' || marker.runId !== journal.fromRunId || !sameTransition(marker.resetTransition, journal)) {
    throw new Error('Close this transition\'s test payments before clearing evaluation documents.');
  }
  const entries = await database.listCollections({}, { nameOnly: true }).toArray();
  for (const { name, type } of entries) {
    if (name === MARKER || name.startsWith('system.') || type === 'view') continue;
    marker = await markerOf(database);
    assertResetBinding({ database: database.databaseName, date, host, state, marker, journal });
    if (marker.runId !== journal.fromRunId || !sameTransition(marker.resetTransition, journal)) throw new Error('The evaluation reset ownership changed during clearing.');
    const result = await database.collection(name).deleteMany({});
    if (result.acknowledged === false) throw new Error('Evaluation document clearing was not acknowledged.');
  }
}

function freshState(state, journal) {
  return {
    evaluationDate: journal.evaluationDate, database: journal.database, targetHost: journal.targetHost,
    runId: journal.toRunId, password: state.password, jwtSecret: state.jwtSecret,
    lastResetTransitionId: journal.transitionId,
    accounts: {}, airlines: {}, flights: {}, hotels: {}, rooms: {}, bookings: {}, itineraries: {}, posts: {},
  };
}

/**
 * The durable journal is saved before its Mongo marker is bound. A crash can leave either old or
 * new run IDs, but only this exact target/transition may finish it. Payment closure precedes any
 * clearing. The marker survives every phase, so missing/foreign private state never adopts a DB.
 */
export async function resetEvaluationDatabase({ database, date, host, state, journal, saveJournal, saveState, closePayments, newId = () => randomBytes(12).toString('hex') }) {
  let marker = await markerOf(database);
  assertResetBinding({ database: database.databaseName, date, host, state, marker, journal });
  if (!journal || journal.phase === 'complete') {
    journal = { version: 1, database: database.databaseName, evaluationDate: date, targetHost: host,
      transitionId: newId(), fromRunId: state.runId, toRunId: newId(), phase: 'prepared', startedAt: new Date().toISOString() };
    assertResetBinding({ database: database.databaseName, date, host, state, marker, journal });
    await saveJournal(journal);
  }
  const phase = async value => { journal = { ...journal, phase: value }; await saveJournal(journal); };
  if (journal.phase === 'prepared') {
    marker = await markerOf(database);
    assertResetBinding({ database: database.databaseName, date, host, state, marker, journal });
    if (!marker.resetTransition) {
      confirmed(await database.collection(MARKER).updateOne(
        { _id: MARKER_ID, runId: journal.fromRunId, resetTransition: { $exists: false } },
        { $set: { resetTransition: transition(journal) } },
      ));
    }
    await closePayments(journal);
    await phase('payments-closed');
  }
  if (journal.phase === 'payments-closed') {
    await clearEvaluationDocuments({ database, date, host, state, journal });
    await phase('cleared');
  }
  if (journal.phase === 'cleared') {
    marker = await markerOf(database);
    assertResetBinding({ database: database.databaseName, date, host, state, marker, journal });
    if (marker.runId === journal.fromRunId) {
      confirmed(await database.collection(MARKER).updateOne(
        { _id: MARKER_ID, runId: journal.fromRunId, ...transitionFilter(journal) },
        { $set: { runId: journal.toRunId, resetAt: new Date() } },
      ));
    }
    await phase('marker-rotated');
  }
  if (journal.phase === 'marker-rotated') {
    marker = await markerOf(database);
    assertResetBinding({ database: database.databaseName, date, host, state, marker, journal });
    const next = freshState(state, journal);
    await saveState(next);
    state = next;
    await phase('state-rotated');
  }
  if (journal.phase === 'state-rotated') {
    marker = await markerOf(database);
    assertResetBinding({ database: database.databaseName, date, host, state, marker, journal });
    if (marker.resetTransition) {
      confirmed(await database.collection(MARKER).updateOne(
        { _id: MARKER_ID, runId: journal.toRunId, ...transitionFilter(journal) },
        { $unset: { resetTransition: '' }, $set: { lastResetTransition: transition(journal) } },
      ));
    }
    await phase('complete');
  }
  return state;
}
