import fs from 'node:fs';
import { AsyncResource } from 'node:async_hooks';
import { resolveLayout, withTaskLayout } from './layout.mjs';
import { listTasks, loadState, safePath } from './core/definitions.mjs';
import { tickTask, collectTask } from './core/runtime.mjs';
import { readTaskFacts, syncProjectFacts } from './context.mjs';
import { reconcileInterval, isFatalObservationError } from './watch-policy.mjs';

/** Routes are trusted host code; task definitions cannot load routes or grant permissions. */
const defaultRoutes = {
  list: listTasks,
  registryDirectories: root => [resolveLayout(root).tasksDir],
  instanceDirectory: (root, row) => `${resolveLayout(root).tasksDir}/${row.id}`,
  load: (root, row) => loadState(root, row.id),
  tick: ({ root, row, ...options }) => tickTask({ root, id: row.id, ...options }),
  collect: ({ root, row, ...options }) => collectTask({ root, id: row.id, ...options }),
  canOpen: ({ state }) => state.control === 'enabled',
  preserveInitial: () => false,
  onStart: async () => {},
  afterCollect: async () => {},
  facts: ({ root, row }) => readTaskFacts({ root, id: row.id }),
};
const message = error => String(error?.message ?? error);
const selected = (rows, ids) => ids ? rows.filter(row => ids.includes(row.id)) : rows;
function ordering(a, b) {
  return Number(!!b.state?.running) - Number(!!a.state?.running)
    || String(a.state?.nextDueAt ?? '').localeCompare(String(b.state?.nextDueAt ?? '')) || a.row.id.localeCompare(b.row.id);
}

/** Reconcile active runs first. One invalid definition cannot stop other instances. */
export function tickProject(options) { return withTaskLayout(options.root, () => tickProjectInLayout(options)); }
async function tickProjectInLayout({ root, client, now = new Date(), open = false, ids, routes = {} }) {
  const api = { ...defaultRoutes, ...routes };
  let listed;
  try { listed = api.list(root); }
  catch (error) { error.contextSync = await syncProjectFacts({ root, client, routes: api, ids }); throw error; }
  const entries = selected(listed, ids).map(row => {
    try { return { row, state: api.load(root, row) }; }
    catch (error) { return { row, error }; }
  }).sort(ordering);
  const results = [];
  for (const { row, state, error } of entries) {
    try {
      if (error) throw error;
      // An already bound run owns frozen inputs even if today's definition is invalid.
      if (row.error && !state.running) throw new Error(row.error);
      const mayOpen = open && !row.error && api.canOpen({ root, row, state });
      const result = await api.tick({ root, row, client, now, open: mayOpen });
      results.push({ ...result, taskId: row.id, ...(row.error ? { definitionError: row.error } : {}) });
    } catch (error) { results.push({ taskId: row.id, action: 'error', error: message(error) }); }
  }
  const contextSync = await syncProjectFacts({ root, client, routes: api, ids });
  for (const result of results) result.contextSync = contextSync.tasks?.find(row => row.taskId === result.taskId) ?? contextSync;
  return results;
}

function watchDirectory(directory, listener, onError) {
  const watcher = fs.watch(directory, (_event, filename) => listener(filename == null ? null : String(filename)));
  watcher.on('error', cause => onError(Object.assign(new Error(`Task directory watcher failed: ${directory}`, { cause }), { code: 'WATCH_FAILED' })));
  return () => watcher.close();
}

/** Public feature negotiation; hosts never infer support from a package version. */
export function projectWatcherCapabilities() {
  return { version: 1, reconciliationVersion: 1, partialResultsVersion: 1 };
}

/** Events accelerate observation; a bounded safety check never opens rounds. */
export function startProjectWatcher(options) { return withTaskLayout(options.root, () => startWatcherInLayout(options)); }
function startWatcherInLayout({ root, client, onResult = () => {}, onError = () => {}, onReady = () => {}, onActivity = () => {},
  retryMs = 5000, debounceMs = 50, reconcileIntervalMs, now = () => new Date(), ids, routes = {}, watchDirectory: watch = watchDirectory,
}) {
  reconcileIntervalMs = reconcileInterval(reconcileIntervalMs);
  const api = { ...defaultRoutes, ...routes }, signatures = new Map(), directoryWatches = new Map(), pendingFollowups = new Map();
  if (api.reconcile !== undefined && typeof api.reconcile !== 'function') throw new Error('routes.reconcile must be a function');
  const registryDirectories = api.registryDirectories(root).map(relative => safePath(root, relative));
  if (!registryDirectories.length) throw new Error('Watcher requires at least one registry directory');
  for (const directory of registryDirectories) fs.mkdirSync(directory, { recursive: true });
  let closed = false, halted = false, timer, retryTimer, registrationTimer, safetyTimer, draining, startupPending = true, readyAnnounced = false;
  let errors = 0, observationErrors = 0, projectionErrors = 0, collectionSequence = 0;
  const reasons = new Set(['startup']);
  function activity(kind, detail = {}) { try { onActivity({ kind, at: now().toISOString(), ...detail }); } catch { /* diagnostics never change settlement */ } }
  function error(cause, taskId, { scope = 'reconcile', retryable = true } = {}) {
    errors++;
    if (isFatalObservationError(cause)) halted = true;
    if (scope === 'projection') projectionErrors++; else observationErrors++;
    activity('error', { taskId, scope, code: cause?.code, error: message(cause) });
    try { onError(cause, taskId); } catch { /* one diagnostic cannot stop unrelated tasks */ }
    if (retryable && !closed && !halted && !retryTimer) retryTimer = setTimeout(() => { retryTimer = null; wake('retry'); }, retryMs);
  }
  function armSafety() {
    clearTimeout(safetyTimer);
    if (closed || halted) return;
    safetyTimer = setTimeout(() => { armSafety(); wake('periodic'); }, reconcileIntervalMs);
    safetyTimer.unref?.();
  }
  function updateDirectoryWatches(rows) {
    const wanted = new Set(registryDirectories);
    for (const row of rows) {
      try {
        const directory = safePath(root, api.instanceDirectory(root, row));
        if (fs.existsSync(directory)) wanted.add(directory);
      } catch (cause) { error(cause, row.id); }
    }
    for (const [directory, stop] of directoryWatches) if (!wanted.has(directory)) { stop(); directoryWatches.delete(directory); }
    for (const directory of wanted) if (!directoryWatches.has(directory)) {
      directoryWatches.set(directory, watch(directory, () => wake('directory'), cause => error(cause, undefined, { scope: 'source' })));
      if (!registrationTimer) registrationTimer = setTimeout(() => {
        registrationTimer = null; wake('registration');
      }, 100);
    }
  }
  async function reconcile(triggerReasons) {
    const errorsBefore = errors, observedBefore = observationErrors, projectedBefore = projectionErrors;
    let complete = true;
    await client.assertCurrent?.();
    if (startupPending) {
      try { await api.onStart({ root }); startupPending = false; }
      catch (cause) { error(cause, undefined, { scope: 'startup' }); }
    }
    let rows;
    try { rows = selected(api.list(root), ids); }
    catch (cause) {
      activity('context-sync', { contextSync: await syncProjectFacts({ root, client, routes: api, ids }) });
      throw cause;
    }
    updateDirectoryWatches(rows);
    const present = new Set(rows.map(row => row.id));
    for (const id of signatures.keys()) if (!present.has(id)) signatures.delete(id);
    for (const row of rows) {
      if (closed || halted) { complete = false; break; }
      try {
        const state = api.load(root, row);
        let result, next;
        if (api.reconcile) {
          // The trusted owner knows its complete target set and terminal semantics.
          // Never gate this branch on the generic single-running-ticket signature.
          result = await api.reconcile({ root, row, state, client, now: now(), reasons: [...triggerReasons] });
        } else {
          const active = state.running;
          if (!active) { signatures.delete(row.id); if (row.error) throw new Error(row.error); continue; }
          const view = active.ticketId ? await client.observe(active.ticketId) : { status: 'unbound' };
          next = JSON.stringify([active.ticketId, active.runId, view.domainId ?? null, view.assignmentId ?? null, view.status, view.attentionId ?? null]);
          if (['failed', 'interrupted'].includes(view.status)) { signatures.set(row.id, next); continue; }
          if (signatures.get(row.id) === next) continue;
          if (!signatures.has(row.id) && api.preserveInitial({ root, row, state, view })) {
            signatures.set(row.id, next); continue;
          }
          result = await api.collect({ root, row, client, now: now() });
        }
        if (!result || typeof result.action !== 'string') throw new Error('Reconciliation must return an action');
        // A partial result can include committed progress. Preserve it BEFORE
        // reporting failures, and retry derived views independently of collection.
        if (result.action === 'collected') {
          pendingFollowups.set(`${row.id}:${++collectionSequence}`, { root, row, result });
          activity('collected', { taskId: row.id, runId: result.record?.runId, status: result.record?.status });
        }
        try { onResult({ ...result, taskId: row.id }); } catch (cause) { error(cause, row.id, { scope: 'projection' }); }
        const diagnostics = result.diagnostics ?? [];
        if (!Array.isArray(diagnostics)) throw new Error('Reconciliation diagnostics must be an array');
        if (result.error || diagnostics.length) {
          complete = false;
          const failures = diagnostics.length ? diagnostics : [{ code: 'RECONCILE_FAILED' }];
          for (const detail of failures) error(Object.assign(new Error(result.error ? String(result.error) : 'Reconciliation target observation failed'), {
            code: typeof detail?.code === 'string' ? detail.code : 'RECONCILE_INCOMPLETE',
          }), row.id, { retryable: detail?.retryable !== false });
        } else if (result.complete === false) {
          complete = false;
          // A bounded owner may need more pages. Yield fairly without treating
          // continuation as an error or waiting for the error backoff.
          wake('continuation');
        } else if (next !== undefined) signatures.set(row.id, next);
      } catch (cause) { complete = false; error(cause, row.id); }
    }
    complete = complete && observationErrors === observedBefore && !closed && !halted;
    activity('observation', { complete, reasons: triggerReasons, taskCount: rows.length });
    if (complete) armSafety(); // only a finished authoritative pass satisfies the deadline
    for (const [key, context] of pendingFollowups) {
      if (closed || halted) break;
      try { await api.afterCollect(context); pendingFollowups.delete(key); }
      catch (cause) { error(cause, context.row.id, { scope: 'projection' }); }
    }
    const contextSync = closed || halted ? { status: 'pending', reason: 'observer-stopped' } : await syncProjectFacts({ root, client, routes: api, ids });
    activity('context-sync', { contextSync });
    if (!closed && !halted && ['pending', 'partial'].includes(contextSync.status)) error(Object.assign(new Error('Host context synchronization incomplete'), {
      code: contextSync.status === 'pending' ? 'HOST_CONTEXT_SYNC_PENDING' : 'HOST_CONTEXT_SYNC_PARTIAL',
    }), undefined, { scope: 'projection', retryable: contextSync.status === 'pending' });
    const projectionComplete = !closed && !halted && projectionErrors === projectedBefore && pendingFollowups.size === 0;
    activity('projection', { complete: projectionComplete, pendingFollowups: pendingFollowups.size });
    const ok = complete && projectionComplete && errors === errorsBefore;
    activity('reconcile', { ok, complete, errors: errors - errorsBefore, taskCount: rows.length, reasons: triggerReasons, pendingFollowups: pendingFollowups.size });
    if (!readyAnnounced && !startupPending && ok) {
      readyAnnounced = true;
      try { onReady({ at: now().toISOString(), taskCount: rows.length }); } catch (cause) { error(cause); }
    }
  }
  function schedule() {
    if (!closed && !halted && !draining && !timer && reasons.size) timer = setTimeout(() => { timer = null; void drain(); }, debounceMs);
  }
  function drain() {
    if (closed || halted) return Promise.resolve();
    if (draining) return draining;
    const triggerReasons = [...reasons]; reasons.clear();
    activity('checking', { reasons: triggerReasons });
    draining = Promise.resolve().then(() => reconcile(triggerReasons)).catch(cause => {
      error(cause);
      activity('observation', { complete: false, reasons: triggerReasons });
      activity('reconcile', { ok: false, complete: false, reasons: triggerReasons });
    }).finally(() => {
      draining = null;
      // One pass per macrotask, including trailing events and page continuation.
      // This also closes the wake/finally race without an unbounded microtask loop.
      schedule();
    });
    return draining;
  }
  const allowedReasons = new Set(['startup', 'sdk', 'directory', 'periodic', 'retry', 'registration', 'continuation', 'manual']);
  const wake = AsyncResource.bind(function wake(reason = 'manual') {
    if (closed || halted) return;
    const source = allowedReasons.has(reason) ? reason : 'manual';
    const newSource = !reasons.has(source);
    reasons.add(source);
    if (newSource) activity('wake', { source });
    schedule();
  });
  const stopSDK = client.watchChanges(() => wake('sdk'), { onError: cause => error(cause, undefined, { scope: 'source' }) });
  activity('watch-policy', { reconciliationVersion: 1, reconcileIntervalMs });
  armSafety();
  const ready = drain();
  return {
    ready, wake,
    async close() {
      if (closed) { await draining; return; }
      closed = true;
      clearTimeout(timer); clearTimeout(retryTimer); clearTimeout(registrationTimer); clearTimeout(safetyTimer);
      reasons.clear(); stopSDK();
      for (const stop of directoryWatches.values()) stop();
      directoryWatches.clear(); await draining;
    },
  };
}
