import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createLongrunServiceManager } from '../src/service.mjs';
import { resolveRuntimeLayout, runManagedWatcher, recordManagedTick, readRuntimeJSON, writeRuntimeJSON } from '../src/service-runtime.mjs';
import { withLongrunLockSync } from '../src/lock.mjs';

function fixture(t) {
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'longrun-service-')));
  const projectRoot = path.join(scratch, 'project'), runtimeHome = path.join(scratch, 'machine');
  fs.mkdirSync(projectRoot); fs.writeFileSync(path.join(projectRoot, 'entry.mjs'), '// trusted host wrapper\n');
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  return { scratch, projectRoot, runtimeHome, launchAgentsDir: path.join(scratch, 'LaunchAgents'), entrypoint: path.join(projectRoot, 'entry.mjs'), entryArgs: [], timeoutMs: 500 };
}
function files(root) { return fs.readdirSync(root, { recursive: true }).sort(); }
function harness(options) {
  const jobs = new Map(), alive = new Map(), calls = [], signals = [];
  let time = Date.now(), nextPid = 41000, onSleep = () => {}, onLaunch = () => {};
  const scope = { machineId: `sha256:${'1'.repeat(64)}`, bootSessionId: '11111111-1111-4111-8111-111111111111', pidNamespace: 'host', boot: 'Fri Nov 27 12:00:00 2026', host: 'test-host' };
  const identity = pid => ({ identityVersion: 2, ...scope, pid, birth: `birth-${pid}`, uid: 501 });
  const processIdentity = Object.assign(pid => alive.get(pid) ?? null, { scope: () => ({ ...scope }) });
  const dependencies = {
    platform: 'darwin', uid: 501, now: () => time, processIdentity,
    superagent: { createServiceManager: () => ({ health: () => ({ state: 'healthy', healthy: true }) }) },
    runLaunchctl(args) {
      calls.push(args); onLaunch(args);
      const action = args[0], label = args[1]?.split('/').at(-1);
      if (action === 'print') {
        const job = jobs.get(label);
        return job ? { status: 0, stdout: job.pid ? `pid = ${job.pid}\n` : 'state = waiting\n' } : { status: 113, stderr: 'Could not find service' };
      }
      if (action === 'bootstrap') {
        const text = fs.readFileSync(args[2], 'utf8'), installedLabel = /<key>Label<\/key><string>([^<]+)/.exec(text)[1];
        if (installedLabel.endsWith('.watch')) {
          const pid = nextPid++; jobs.set(installedLabel, { pid }); alive.set(pid, identity(pid));
        } else jobs.set(installedLabel, { pid: null });
      }
      if (action === 'bootout') jobs.delete(label);
      if (action === 'kickstart') {
        const pid = nextPid++; jobs.set(label, { pid }); alive.set(pid, identity(pid));
      }
      return { status: 0, stdout: '' };
    },
    signal(pid, kind) { signals.push({ pid, kind }); },
    async sleep(ms) { time += ms; await onSleep(); },
  };
  const manager = createLongrunServiceManager(options, dependencies);
  function receipt(kind, { phase = kind === 'watch' ? 'ready' : 'running', pid } = {}) {
    const label = manager.status().labels[kind];
    pid ??= jobs.get(label)?.pid ?? nextPid++;
    const current = alive.get(pid) ?? identity(pid);
    alive.set(pid, current);
    const owner = { schemaVersion: 1, ...current, projectRoot: manager.layout.projectRoot, runtimeDir: manager.layout.runtimeDir,
      kind, runId: `run-${pid}`, at: new Date(time).toISOString() };
    writeRuntimeJSON(kind === 'watch' ? manager.layout.ownerPath : manager.layout.tickOwnerPath, owner);
    writeRuntimeJSON(kind === 'watch' ? manager.layout.watchPath : manager.layout.tickPath, { ...owner, phase, heartbeatAt: new Date(time).toISOString(), sequence: 1, startedAt: new Date(time).toISOString(), lastCheckAt: new Date(time).toISOString(), reconciliationVersion: 1, reconcileIntervalMs: (options.reconcileIntervalSeconds ?? 30) * 1000,
      lastSuccessfulReconcileAt: new Date(time).toISOString(), reconcileStatus: 'complete', projectionStatus: 'complete' });
    return owner;
  }
  return { manager, jobs, alive, calls, signals, receipt, dependencies, scope, setOnLaunch(fn) { onLaunch = fn; }, setOnSleep(fn) { onSleep = fn; }, advance(ms) { time += ms; } };
}

test('status, health and logs on an uninstalled project create no runtime or SDK state', async t => {
  const options = fixture(t), h = harness(options), before = files(options.scratch);
  assert.equal(h.manager.status().installed, false);
  assert.equal((await h.manager.health()).state, 'not-installed');
  assert.equal(h.manager.logs().available, false);
  assert.deepEqual(files(options.scratch), before);
  assert.ok(h.calls.every(([command]) => command === 'print'));
});

test('install is stopped, escapes a host entry, preserves tick gates and refuses secrets', async t => {
  const options = fixture(t), h = harness({ ...options, openRounds: true, intervalSeconds: 17 });
  await h.manager.install();
  const status = h.manager.status(), manifest = readRuntimeJSON(h.manager.layout.manifestPath);
  assert.equal(status.intent, 'stopped'); assert.equal(status.watch.loaded, false);
  assert.equal(manifest.intervalSeconds, 17); assert.deepEqual(manifest.entryArgs, []);
  const tick = fs.readFileSync(status.plistPaths.tick, 'utf8');
  assert.match(tick, /<integer>17<\/integer>/); assert.match(tick, /<key>LONGRUN_OPEN_ROUNDS<\/key><string>1/);
  assert.match(tick, /<key>JS_LONGRUN_HOME/); assert.doesNotMatch(tick, /<string>--project<\/string>/);
  assert.ok(!h.calls.some(([command]) => command === 'bootstrap'));
  const blocked = createLongrunServiceManager({ ...options, environment: { API_TOKEN: 'private' } }, h.dependencies);
  await assert.rejects(blocked.install(), /non-secret/);
  assert.equal(readRuntimeJSON(h.manager.layout.manifestPath).installId, manifest.installId);
});

test('start waits through launch PID / receipt race and successful catchup; stop waits through removed receipt / exit race', async t => {
  const h = harness(fixture(t)); await h.manager.install();
  let rounds = 0, owner;
  h.setOnSleep(() => {
    rounds++;
    if (rounds === 1) owner = h.receipt('watch', { phase: 'starting' });
    if (rounds === 2) { const record = readRuntimeJSON(h.manager.layout.watchPath); writeRuntimeJSON(h.manager.layout.watchPath, { ...record, phase: 'ready' }); }
  });
  assert.equal((await h.manager.start()).watch.observation.phase, 'ready'); assert.equal(rounds, 2);
  h.setOnSleep(() => {
    if (fs.existsSync(h.manager.layout.ownerPath)) fs.unlinkSync(h.manager.layout.ownerPath);
    else h.alive.delete(owner.pid);
  });
  const stopped = await h.manager.stop();
  assert.equal(stopped.intent, 'stopped'); assert.equal(stopped.watch.loaded, false); assert.equal(stopped.tick.loaded, false);
  assert.deepEqual(h.signals, [{ pid: owner.pid, kind: 'SIGTERM' }]);
});

test('PID without owner is never signalled or reported ready', async t => {
  const h = harness(fixture(t)); await h.manager.install();
  await assert.rejects(h.manager.start(), { code: 'LONGRUN_UNKNOWN_OWNER' });
  assert.equal((await h.manager.health()).healthy, false);
  await assert.rejects(h.manager.stop(), { code: 'LONGRUN_UNKNOWN_OWNER' });
  assert.equal(h.manager.status().intent, 'running'); assert.deepEqual(h.signals, []);
});

for (const legacy of [false, true]) test(`${legacy ? 'legacy' : 'v2'} watcher stays healthy and stoppable after hostname changes`, async t => {
  const h = harness(fixture(t)); await h.manager.install(); h.setOnSleep(() => h.receipt('watch'));
  const running = await h.manager.start();
  const owner = readRuntimeJSON(h.manager.layout.ownerPath);
  if (legacy) {
    for (const key of ['identityVersion', 'machineId', 'bootSessionId', 'pidNamespace']) delete owner[key];
    writeRuntimeJSON(h.manager.layout.ownerPath, owner);
  }
  h.scope.host = 'renamed-host';
  h.alive.set(owner.pid, { ...h.alive.get(owner.pid), host: h.scope.host });
  const manifest = readRuntimeJSON(h.manager.layout.manifestPath), calls = h.calls.length;
  assert.equal((await h.manager.health()).healthy, true);
  assert.equal((await h.manager.start()).watch.pid, running.watch.pid);
  assert.deepEqual(readRuntimeJSON(h.manager.layout.manifestPath), manifest);
  assert.ok(h.calls.slice(calls).every(([command]) => command === 'print'));
  h.setOnSleep(() => { h.alive.delete(owner.pid); fs.unlinkSync(h.manager.layout.ownerPath); });
  assert.equal((await h.manager.stop()).intent, 'stopped');
  assert.deepEqual(h.signals, [{ pid: owner.pid, kind: 'SIGTERM' }]);
});

for (const kind of ['watch', 'tick']) for (const operation of ['stop', 'restart']) {
  test(`${operation} rejects unknown ${kind} ownership before changing intent or launch jobs`, async t => {
    const h = harness(fixture(t)); await h.manager.install(); h.setOnSleep(() => h.receipt('watch'));
    await h.manager.start();
    const owner = kind === 'watch' ? readRuntimeJSON(h.manager.layout.ownerPath) : h.receipt('tick');
    const file = kind === 'watch' ? h.manager.layout.ownerPath : h.manager.layout.tickOwnerPath;
    writeRuntimeJSON(file, { ...owner, machineId: `sha256:${'2'.repeat(64)}` });
    const manifest = fs.readFileSync(h.manager.layout.manifestPath), calls = h.calls.length;
    await assert.rejects(h.manager[operation](), { code: 'LONGRUN_UNKNOWN_OWNER' });
    assert.deepEqual(fs.readFileSync(h.manager.layout.manifestPath), manifest);
    assert.ok(h.calls.slice(calls).every(([command]) => command === 'print'));
    assert.deepEqual(h.signals, []);
  });
}

test('foreign owner remains unknown even when its launch PID is absent locally', async t => {
  const h = harness(fixture(t)); await h.manager.install(); h.setOnSleep(() => h.receipt('watch'));
  await h.manager.start();
  const owner = readRuntimeJSON(h.manager.layout.ownerPath);
  writeRuntimeJSON(h.manager.layout.ownerPath, { ...owner, machineId: `sha256:${'2'.repeat(64)}` });
  h.alive.delete(owner.pid);
  assert.equal(h.manager.status().watch.process, 'unknown');
  await assert.rejects(h.manager.stop(), { code: 'LONGRUN_UNKNOWN_OWNER' });
  assert.deepEqual(h.signals, []);
});

for (const changed of ['process', 'generation']) test(`stop rechecks ${changed} after launchctl before signalling`, async t => {
  const h = harness(fixture(t)); await h.manager.install(); h.setOnSleep(() => h.receipt('watch'));
  await h.manager.start(); const owner = readRuntimeJSON(h.manager.layout.ownerPath);
  h.setOnLaunch(([command]) => {
    if (command !== 'disable') return;
    if (changed === 'process') h.alive.set(owner.pid, { ...h.alive.get(owner.pid), birth: 'new-process-birth' });
    else writeRuntimeJSON(h.manager.layout.ownerPath, { ...owner, runId: 'replacement-generation' });
  });
  await assert.rejects(h.manager.stop(), { code: 'LONGRUN_UNKNOWN_OWNER' });
  assert.deepEqual(h.signals, []);
  assert.equal(h.manager.status().intent, 'stopped');
});

test('same-machine reboot permits a new watcher without signalling a stale v2 receipt', async t => {
  const h = harness(fixture(t)); await h.manager.install(); h.setOnSleep(() => h.receipt('watch'));
  const previous = await h.manager.start();
  h.scope.bootSessionId = '22222222-2222-4222-8222-222222222222';
  h.scope.boot = 'Sat Nov 28 12:00:00 2026'; h.scope.host = 'renamed-after-reboot';
  h.alive.clear(); h.jobs.set(previous.labels.watch, { pid: null });
  const ready = await h.manager.start();
  assert.notEqual(ready.watch.pid, previous.watch.pid);
  assert.equal(ready.watch.process, 'alive'); assert.equal((await h.manager.health()).healthy, true);
  assert.deepEqual(h.signals, []);
});

test('start waits for an already-owned starting watcher without replacing the process or resetting running intent', async t => {
  const h = harness(fixture(t)); await h.manager.install();
  h.setOnSleep(() => h.receipt('watch'));
  const running = await h.manager.start(), original = readRuntimeJSON(h.manager.layout.manifestPath);
  const snapshot = readRuntimeJSON(h.manager.layout.watchPath);
  writeRuntimeJSON(h.manager.layout.watchPath, { ...snapshot, phase: 'starting' });
  let waits = 0;
  h.setOnSleep(() => { waits++; if (waits === 2) writeRuntimeJSON(h.manager.layout.watchPath, { ...snapshot, phase: 'ready' }); });
  const ready = await h.manager.start();
  assert.equal(waits, 2); assert.equal(ready.watch.pid, running.watch.pid); assert.equal(ready.watch.observation.phase, 'ready');
  assert.deepEqual(readRuntimeJSON(h.manager.layout.manifestPath), original);
  assert.equal(h.calls.filter(([command]) => command === 'kickstart').length, 0);
  writeRuntimeJSON(h.manager.layout.watchPath, { ...snapshot, phase: 'starting' }); h.setOnSleep(() => {});
  await assert.rejects(h.manager.start(), { code: 'LONGRUN_START_PENDING' });
  assert.deepEqual(readRuntimeJSON(h.manager.layout.manifestPath), original);
});

test('start explicitly starts an owned loaded idle watcher after clean exit without force-killing or resetting intent', async t => {
  const h = harness(fixture(t)); await h.manager.install(); h.setOnSleep(() => h.receipt('watch'));
  const originalState = await h.manager.start(), originalManifest = readRuntimeJSON(h.manager.layout.manifestPath);
  h.alive.delete(originalState.watch.pid); h.jobs.set(originalState.labels.watch, { pid: null });
  fs.unlinkSync(h.manager.layout.ownerPath);
  const restarted = await h.manager.start();
  assert.notEqual(restarted.watch.pid, originalState.watch.pid); assert.equal(restarted.watch.observation.phase, 'ready');
  assert.deepEqual(h.calls.filter(([command]) => command === 'kickstart'), [['kickstart', `gui/501/${originalState.labels.watch}`]]);
  assert.deepEqual(h.signals, []); assert.deepEqual(readRuntimeJSON(h.manager.layout.manifestPath), originalManifest);
});

test('stop lets in-flight tick drain and keeps stopped intent on timeout', async t => {
  const h = harness(fixture(t)); await h.manager.install();
  const tick = h.receipt('tick');
  await assert.rejects(h.manager.stop(), { code: 'LONGRUN_STOP_PENDING' });
  assert.equal(h.manager.status().intent, 'stopped'); assert.deepEqual(h.signals, []);
  h.alive.delete(tick.pid); fs.unlinkSync(h.manager.layout.tickOwnerPath);
  assert.equal((await h.manager.stop()).intent, 'stopped');
});

test('health separates heartbeat, timer and dependency observations; stale heartbeat cannot be healthy', async t => {
  const h = harness(fixture(t)); await h.manager.install(); h.setOnSleep(() => h.receipt('watch'));
  await h.manager.start(); assert.equal((await h.manager.health()).healthy, true);
  h.advance(31000); const stale = await h.manager.health();
  assert.equal(stale.localState, 'degraded'); assert.ok(stale.reasons.includes('watch-heartbeat-stale-or-unobserved'));
  assert.equal(stale.dependency.healthy, true);
  const older = createLongrunServiceManager({ projectRoot: h.manager.layout.projectRoot }, { ...h.dependencies, superagent: {} });
  // Explicit alternate plist directory is required when inspecting an alternate test deployment.
  assert.throws(() => older.status(), { code: 'LONGRUN_SERVICE_CONFLICT' });
});

test('old SDK without a standalone public health API stays unavailable without initialization', async t => {
  const options = fixture(t), h = harness(options), before = files(options.scratch);
  const manager = createLongrunServiceManager(options, { ...h.dependencies, superagent: { createProjectAgent() { assert.fail('must not initialize SDK'); } } });
  const report = await manager.health(); assert.equal(report.dependency.state, 'unavailable');
  assert.deepEqual(files(options.scratch), before);
});

test('a live heartbeat cannot hide a hung reconciliation and stopped service controls serialize', async t => {
  const options = fixture(t), h = harness(options); await h.manager.install(); h.setOnSleep(() => h.receipt('watch'));
  await h.manager.start();
  const record = readRuntimeJSON(h.manager.layout.watchPath);
  h.advance(301000);
  writeRuntimeJSON(h.manager.layout.watchPath, { ...record, checkStartedAt: record.startedAt, heartbeatAt: h.manager.status().observedAt });
  assert.ok((await h.manager.health()).reasons.includes('watch-check-overdue'));
  let unblock;
  h.dependencies.sleep = () => new Promise(resolve => { unblock = resolve; });
  // The manager captures the sleep function at creation.
  const manager = createLongrunServiceManager(options, h.dependencies);
  const stopping = manager.stop();
  await Promise.resolve();
  await assert.rejects(manager.start(), { code: 'LONGRUN_SERVICE_BUSY' });
  h.alive.clear(); unblock(); await stopping;
  assert.equal(manager.status().intent, 'stopped');
});

test('closing during startup rejects readiness and releases ownership', async t => {
  const options = fixture(t);
  const watcher = await runManagedWatcher({ ...options, start: () => ({ ready: Promise.resolve(), close: async () => {} }) });
  await watcher.close(); await assert.rejects(watcher.ready, { code: 'LONGRUN_WATCH_CLOSED' });
  assert.equal(readRuntimeJSON(watcher.layout.ownerPath), null);
});

test('foreground watcher owns singleton before opening client, pins runtime home, and only explicit successful callback makes it ready', async t => {
  const options = fixture(t); let callbacks, starts = 0;
  const watcher = await runManagedWatcher({ ...options, start: input => { callbacks = input; starts++; return { ready: Promise.resolve(), close: async () => {} }; } });
  let becameReady = false; watcher.ready.then(() => { becameReady = true; }); await Promise.resolve();
  assert.equal(becameReady, false);
  assert.equal(readRuntimeJSON(watcher.layout.watchPath).phase, 'starting');
  await assert.rejects(runManagedWatcher({ ...options, start: () => { starts++; } }), { code: 'LONGRUN_SERVICE_BUSY' });
  assert.equal(starts, 1);
  await assert.rejects(runManagedWatcher({ ...options, runtimeHome: path.join(options.scratch, 'elsewhere'), start: () => {} }), { code: 'LONGRUN_RUNTIME_CONFLICT' });
  callbacks.onActivity({ kind: 'error', code: 'OBSERVE_FAILED' }); callbacks.onActivity({ kind: 'reconcile', ok: false });
  assert.equal(readRuntimeJSON(watcher.layout.watchPath).lastError.code, 'OBSERVE_FAILED');
  callbacks.onActivity({ kind: 'reconcile', ok: true }); callbacks.onReady();
  await watcher.ready; assert.equal(becameReady, true);
  assert.equal(readRuntimeJSON(watcher.layout.watchPath).phase, 'ready');
  await watcher.close(); assert.equal(readRuntimeJSON(watcher.layout.watchPath).phase, 'stopped');
  const restarted = await runManagedWatcher({ ...options, start: ({ onReady }) => { onReady(); return { ready: Promise.resolve(), close: async () => {} }; } });
  await restarted.close();
});

test('tick records failures without copying exception contents and does not bypass stopped service intent', async t => {
  const options = fixture(t);
  await assert.rejects(recordManagedTick({ ...options, run: () => { throw Object.assign(new Error('private result'), { code: 'CHECK_FAILED' }); } }), /private result/);
  const layout = resolveRuntimeLayout(options), record = readRuntimeJSON(layout.tickPath);
  assert.equal(record.phase, 'failed'); assert.equal(record.errorCode, 'CHECK_FAILED'); assert.doesNotMatch(JSON.stringify(record), /private result/);
  const previous = process.env.JS_LONGRUN_SERVICE_ID; process.env.JS_LONGRUN_SERVICE_ID = 'test-stopped';
  try { await assert.rejects(recordManagedTick({ ...options, run: () => assert.fail('must not execute') }), { code: 'LONGRUN_SERVICE_STOPPED' }); }
  finally { if (previous === undefined) delete process.env.JS_LONGRUN_SERVICE_ID; else process.env.JS_LONGRUN_SERVICE_ID = previous; }
  assert.equal(readRuntimeJSON(layout.tickOwnerPath), null);
});

test('unowned plist edits, symlink locks and runtime directories are rejected', async t => {
  const options = fixture(t), h = harness(options); await h.manager.install();
  fs.appendFileSync(h.manager.status().plistPaths.watch, '\n<!-- external -->');
  await assert.rejects(h.manager.start(), { code: 'LONGRUN_SERVICE_CONFLICT' });
  const outside = path.join(options.scratch, 'external-lock'); fs.writeFileSync(outside, 'preserved');
  fs.symlinkSync(outside, path.join(options.projectRoot, 'working/longrun/control-lock.sqlite3'));
  assert.throws(() => withLongrunLockSync(options.projectRoot, () => assert.fail()), { code: 'LONGRUN_UNSAFE_PATH' });
  assert.equal(fs.readFileSync(outside, 'utf8'), 'preserved');
});

test('read-only executable hard links are supported while runtime control hard links remain rejected', async t => {
  const options = fixture(t), executable = path.join(options.scratch, 'node-original'), nodePath = path.join(options.scratch, 'node-linked');
  fs.writeFileSync(executable, '#!/bin/sh\nexit 0\n', { mode: 0o755 }); fs.linkSync(executable, nodePath);
  const entrypoint = path.join(options.projectRoot, 'entry-linked.mjs'); fs.linkSync(options.entrypoint, entrypoint);
  const h = harness({ ...options, nodePath, entrypoint });
  assert.equal((await h.manager.install()).installed, true);
  assert.equal(readRuntimeJSON(h.manager.layout.manifestPath).nodePath, nodePath);
  fs.linkSync(h.manager.layout.manifestPath, path.join(options.scratch, 'manifest-linked.json'));
  assert.throws(() => h.manager.status(), { code: 'LONGRUN_UNSAFE_PATH' });
  const lock = path.join(options.projectRoot, 'working/longrun/control-lock.sqlite3');
  fs.writeFileSync(lock, ''); fs.linkSync(lock, path.join(options.scratch, 'lock-linked.sqlite3'));
  assert.throws(() => withLongrunLockSync(options.projectRoot, () => assert.fail()), { code: 'LONGRUN_UNSAFE_PATH' });
});

test('process exit releases watcher singleton so a new process can recover without deleting locks', async t => {
  const options = fixture(t), module = new URL('../src/service-runtime.mjs', import.meta.url).href;
  const code = `import {runManagedWatcher} from ${JSON.stringify(module)};const w=await runManagedWatcher({...${JSON.stringify(options)},start:({onReady})=>{onReady();return {ready:Promise.resolve(),close:async()=>{}}}});await w.ready;console.log('ready');setInterval(()=>{},1000);`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => { if (child.exitCode === null) child.kill('SIGKILL'); });
  await Promise.race([once(child.stdout, 'data'), once(child, 'exit').then(([code]) => { throw new Error(`child exited ${code}`); })]);
  await assert.rejects(runManagedWatcher({ ...options, start: () => assert.fail() }), { code: 'LONGRUN_SERVICE_BUSY' });
  child.kill('SIGKILL'); await once(child, 'exit');
  const next = await runManagedWatcher({ ...options, start: ({ onReady }) => { onReady(); return { ready: Promise.resolve(), close: async () => {} }; } });
  await next.close();
});

test('reconciliation policy is stored independently of the business tick', async t => {
  const options = { ...fixture(t), intervalSeconds: 1800, reconcileIntervalSeconds: 12 }, h = harness(options);
  await h.manager.install(); h.setOnSleep(() => h.receipt('watch')); await h.manager.start();
  const manifest = readRuntimeJSON(h.manager.layout.manifestPath), health = await h.manager.health();
  assert.equal(manifest.intervalSeconds, 1800); assert.equal(manifest.reconcileIntervalSeconds, 12);
  assert.equal(health.observation.reconcileIntervalMs, 12000); assert.equal(health.observation.freshnessMs, 36000);
  assert.equal(health.healthy, true);
  assert.match(fs.readFileSync(h.manager.status().plistPaths.tick, 'utf8'), /<key>StartInterval<\/key><integer>1800/);
});

test('fresh heartbeat cannot conceal delayed reconciliation and its 90-second threshold is not the 300-second check budget', async t => {
  const h = harness(fixture(t)); await h.manager.install(); h.setOnSleep(() => h.receipt('watch')); await h.manager.start();
  const original = readRuntimeJSON(h.manager.layout.watchPath);
  h.advance(90000);
  writeRuntimeJSON(h.manager.layout.watchPath, { ...original, heartbeatAt: h.manager.status().observedAt, checkStartedAt: original.startedAt });
  assert.equal((await h.manager.health()).observation.state, 'fresh');
  h.advance(1);
  writeRuntimeJSON(h.manager.layout.watchPath, { ...original, heartbeatAt: h.manager.status().observedAt, checkStartedAt: original.startedAt });
  const delayed = await h.manager.health();
  assert.equal(delayed.healthy, false); assert.equal(delayed.observation.state, 'stale'); assert.equal(delayed.observation.checking, true);
  assert.ok(delayed.reasons.includes('watch-reconcile-stale-or-unobserved'));
  assert.ok(!delayed.reasons.includes('watch-heartbeat-stale-or-unobserved'));
  assert.ok(!delayed.reasons.includes('watch-check-overdue'));
  h.advance(210000);
  writeRuntimeJSON(h.manager.layout.watchPath, { ...original, heartbeatAt: h.manager.status().observedAt, checkStartedAt: original.startedAt });
  assert.ok((await h.manager.health()).reasons.includes('watch-check-overdue'));
});

test('health distinguishes partial observation, projection failure and legacy unobserved policy', async t => {
  const h = harness(fixture(t)); await h.manager.install(); h.setOnSleep(() => h.receipt('watch')); await h.manager.start();
  const original = readRuntimeJSON(h.manager.layout.watchPath);
  writeRuntimeJSON(h.manager.layout.watchPath, { ...original, reconcileStatus: 'partial' });
  const partial = await h.manager.health(); assert.equal(partial.observation.state, 'partial'); assert.equal(partial.healthy, false);
  writeRuntimeJSON(h.manager.layout.watchPath, { ...original, projectionStatus: 'partial', projectionError: { code: 'HOST_CONTEXT_SYNC_PENDING' } });
  const projection = await h.manager.health(); assert.equal(projection.observation.state, 'fresh'); assert.equal(projection.projection.state, 'partial');
  assert.ok(projection.reasons.includes('watch-projection-incomplete')); assert.equal(projection.healthy, false);
  const legacy = { ...original }; delete legacy.reconciliationVersion;
  writeRuntimeJSON(h.manager.layout.watchPath, legacy);
  assert.equal((await h.manager.health()).observation.state, 'unobserved');
});

test('managed runtime records progress and projection separately from complete observation', async t => {
  const options = fixture(t); let callbacks;
  const watcher = await runManagedWatcher({ ...options, reconcileIntervalMs: 12000, start: input => {
    callbacks = input; assert.equal(input.reconcileIntervalMs, 12000); return { ready: Promise.resolve(), close: async () => {} };
  } });
  callbacks.onActivity({ kind: 'checking', reasons: ['sdk', 'periodic'] });
  callbacks.onActivity({ kind: 'collected' }); callbacks.onActivity({ kind: 'observation', complete: false });
  callbacks.onActivity({ kind: 'reconcile', ok: false, complete: false });
  let record = readRuntimeJSON(watcher.layout.watchPath);
  assert.equal(record.settlements, 1); assert.equal(record.lastSuccessfulReconcileAt, null); assert.equal(record.reconcileStatus, 'partial');
  callbacks.onActivity({ kind: 'checking', reasons: ['retry'] });
  callbacks.onActivity({ kind: 'observation', complete: true });
  callbacks.onActivity({ kind: 'error', scope: 'projection', code: 'HOST_CONTEXT_SYNC_PENDING' });
  callbacks.onActivity({ kind: 'projection', complete: false });
  callbacks.onActivity({ kind: 'reconcile', ok: false, complete: true });
  record = readRuntimeJSON(watcher.layout.watchPath);
  assert.ok(record.lastSuccessfulReconcileAt); assert.equal(record.projectionStatus, 'partial'); assert.equal(record.reconcileError, null);
  assert.equal(record.projectionError.code, 'HOST_CONTEXT_SYNC_PENDING'); assert.deepEqual(record.lastTriggerSources, ['retry']);
  assert.equal(record.checkStartedAt, null);
  await watcher.close();
});

test('a successful safety read preserves source failure independently of reconciliation and projection health', async t => {
  const options = fixture(t); let callbacks;
  const watcher = await runManagedWatcher({ ...options, start: input => {
    callbacks = input; return { ready: Promise.resolve(), close: async () => {} };
  } });
  callbacks.onActivity({ kind: 'error', scope: 'source', code: 'WATCH_FAILED' });
  callbacks.onActivity({ kind: 'checking', reasons: ['periodic'] });
  callbacks.onActivity({ kind: 'observation', complete: true });
  callbacks.onActivity({ kind: 'projection', complete: true });
  callbacks.onActivity({ kind: 'reconcile', complete: true, ok: true });
  const record = readRuntimeJSON(watcher.layout.watchPath);
  assert.equal(record.sourceError.code, 'WATCH_FAILED');
  assert.equal(record.reconcileError, null); assert.equal(record.projectionError, null); assert.equal(record.lastError, null);
  assert.ok(record.lastSuccessfulReconcileAt);
  await watcher.close();
  const replacement = await runManagedWatcher({ ...options, start: () => ({ ready: Promise.resolve(), close: async () => {} }) });
  assert.equal(readRuntimeJSON(replacement.layout.watchPath).sourceError, null);
  await replacement.close();

  const h = harness(fixture(t)); await h.manager.install(); h.setOnSleep(() => h.receipt('watch')); await h.manager.start();
  const healthy = readRuntimeJSON(h.manager.layout.watchPath);
  writeRuntimeJSON(h.manager.layout.watchPath, { ...healthy, sourceError: record.sourceError, lastError: null });
  const report = await h.manager.health();
  assert.equal(report.observation.state, 'fresh'); assert.equal(report.projection.state, 'complete');
  assert.equal(report.source.state, 'failed'); assert.equal(report.source.error.code, 'WATCH_FAILED');
  assert.equal(report.healthy, false); assert.ok(report.reasons.includes('watch-source-failed'));
});
