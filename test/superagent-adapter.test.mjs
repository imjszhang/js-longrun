import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { serviceClient, watchServiceClient } from '../src/superagent.mjs';

test('adapter requires an explicit consumer root and does not use installation cwd', () => {
  assert.throws(() => serviceClient(), /projectRoot is required/);
  assert.throws(() => watchServiceClient(), /projectRoot is required/);
});

test('adapter submits only requested options, snapshots host evidence, and closes each connection', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'longrun-adapter-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const calls = []; let stops = 0, closes = 0;
  const open = projectRoot => {
    assert.equal(projectRoot, root);
    return {
      submit: options => { calls.push(options); return { id: 'ticket' }; },
      get: id => ({ id, status: 'waiting' }),
      getDomainTicket: () => ({ assignments: [{ report: { state: 'waiting', summary: 'Review' } }] }),
      getWorkspace: () => ({ path: root }),
      listAnswers: () => [{ kind: 'structured' }],
      listAttentionSnapshots: () => [{ attentionId: 'question' }],
      stop: async () => { stops++; }, close: () => { closes++; },
    };
  };
  const client = serviceClient({ projectRoot: root, open });
  await client.submit('plain');
  assert.deepEqual(calls[0], { text: 'plain' }, 'no project-specific defaults or snapshot paths');
  await client.submit('review', { operatorNotifications: true, managedJobs: false, attentionSnapshotPaths: ['research/longrun/report/runs/R0001/result.json'] });
  assert.equal(calls[1].managedJobs, false);
  assert.deepEqual(calls[1].attentionSnapshotPaths, ['research/longrun/report/runs/R0001/result.json']);
  const snapshot = await client.snapshot('ticket');
  assert.equal(snapshot.status, 'waiting');
  assert.equal(snapshot.report, 'waiting');
  assert.equal(snapshot.attentionSnapshots[0].attentionId, 'question');
  assert.equal(stops, 3); assert.equal(closes, 3);
});

test('observer reuses its public read session and closes once without opening a writer', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'longrun-observer-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  let opens = 0, closes = 0, observed, checks = 0;
  const client = watchServiceClient({ projectRoot: root, open: () => assert.fail('read path must not initialize a writer'), openObserver: value => {
    assert.equal(value, root); opens++;
    return { capabilities: () => ({ version: 1 }), assertCurrent: () => { checks++; },
      readTicket: () => ({ status: 'completed', attentionId: 'question', report: { state: 'completed', summary: 'Report' } }),
      hostFactsCapabilities: () => ({ version: 1 }), listHostFacts: () => [], previewHostFacts: () => ({ status: 'unchanged' }),
      inspectWorkspace: () => ({ changes: [] }), listJobs: () => [], materialCapabilities: () => ({ version: 1 }),
      readNotificationConfiguration: () => ({ feishu: { operatorConfigured: true } }),
      findTicketsByHostReferences: references => references.map(reference => ({ reference, matches: [] })),
      watchChanges: callback => { observed = callback; return () => {}; }, close: () => { closes++; } };
  } });
  for (let n = 0; n < 10; n++) {
    assert.deepEqual(client.observe('ticket'), { status: 'completed', attentionId: 'question', domainId: null, assignmentId: null });
    assert.equal(client.snapshot('ticket').summary, 'Report');
    assert.equal(client.hostFactsCapabilities().version, 1); assert.deepEqual(client.listHostFacts(), []);
    assert.equal((await client.publishHostFacts({})).status, 'unchanged');
    assert.deepEqual(client.jobs('ticket'), []); assert.deepEqual(client.changes('ticket'), []);
    assert.equal(client.materialCapabilities().version, 1); client.identity('ticket');
    client.readNotificationConfiguration(); client.findTicketsByHostReferences([{}]);
  }
  const callback = () => {}; client.watchChanges(callback); assert.equal(observed, callback);
  await client.close(); await client.close();
  assert.equal(opens, 1); assert.equal(closes, 1); assert.ok(checks > 100);
  assert.throws(() => client.snapshot('ticket'), { code: 'OBSERVER_CLOSED' });
});

test('material adapter forwards only explicit frozen contract and does not fall back to project root', async t => {
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'longrun-material-adapter-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  let submitted;
  const capabilities={version:1,boundedReadsVersion:1,workspacePreparationVersion:1,localApplicationVersion:1,schemaVersion:15};
  const materials={version:1,access:'native',workspaceSourceId:'inputs',sources:[{id:'inputs',view:{kind:'snapshot',snapshotId:'snap-1'}}],allowPreparation:true,allowApply:false,owner:{kind:'longrun',contractHash:'a'.repeat(64)}};
  const client=serviceClient({projectRoot:root,open:()=>({
    materialCapabilities:()=>capabilities,createMaterialSnapshot:options=>({id:'snap-1',source:options.sourceId}),
    submit:options=>{submitted=options;return{id:'ticket'};},get:()=>({status:'queued'}),getDomainTicket:()=>({assignments:[]}),
    getWorkspace:()=>null,getDetailed:()=>({materialBinding:materials}),listAnswers:()=>[],listAttentionSnapshots:()=>[],stop(){},close(){},
  })});
  assert.deepEqual(await client.materialCapabilities(),capabilities);
  assert.deepEqual(await client.createMaterialSnapshot({sourceId:'inputs'}),{id:'snap-1',source:'inputs'});
  await client.submit('frozen task',{materials});assert.deepEqual(submitted.materials,materials);
  const observed=await client.snapshot('ticket',{contractHash:'a'.repeat(64)});
  assert.equal(observed.workspacePath,null);assert.equal(observed.workspace,null);assert.equal(observed.workerChanges,null);
});

test('context adapter gates old SDKs and binds reference, stop provenance and identity on capable peers', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'longrun-host-facts-adapter-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const reference = { producer: 'js-longrun', taskId: 'report', runId: 'R0001', kind: 'round' };
  let capable = false, submitted, cancelled, published;
  const client = serviceClient({ projectRoot: root, open: () => ({
    ...(capable ? { hostFactsCapabilities: () => ({ version: 1 }), publishHostFacts: row => { published = row; return { status: 'stored' }; } } : {}),
    submit: options => { submitted = options; return { id: 'ticket' }; },
    cancel: (...args) => { cancelled = args; return { status: 'cancelled' }; },
    getDetailed: () => ({ domainId: 'current-generation', initialDomainId: 'original-generation', assignmentId: 'current-assignment', initialAssignmentId: 'original-assignment',
      hostReference: reference, hostReferenceDomainId: 'original-generation', hostReferenceAssignmentId: 'original-assignment' }),
    stop() {}, close() {},
  }) });
  assert.equal((await client.hostFactsCapabilities()).version, 0);
  assert.equal((await client.publishHostFacts({})).status, 'unavailable');
  await client.submit('text', { hostReference: reference }); assert.equal(submitted.hostReference, undefined);
  const options = { source: 'js-longrun', reason: 'review_timeout', expectedDomainId: 'current-generation', expectedAssignmentId: 'current-assignment', reference: { taskId: 'report', runId: 'R0001' } };
  await client.cancel('ticket', options); assert.deepEqual(cancelled, ['ticket']);
  capable = true;
  await client.submit('text', { hostReference: reference }); assert.deepEqual(submitted.hostReference, reference);
  await client.cancel('ticket', options); assert.deepEqual(cancelled, ['ticket', options]);
  const record = { scope: 'project', producer: 'js-longrun', key: 'fixture' };
  await client.publishHostFacts(record); assert.equal(published, record);
  assert.deepEqual(await client.identity('ticket'), { domainId: 'current-generation', initialDomainId: 'original-generation', assignmentId: 'current-assignment', initialAssignmentId: 'original-assignment',
    hostReference: reference, hostReferenceDomainId: 'original-generation', hostReferenceAssignmentId: 'original-assignment' });
});

test('observer only opens a writer for a would-store fact and preserves final writer validation', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'longrun-observer-writer-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  let opens = 0, closes = 0, outcome = 'unchanged', valid = true;
  const observer = { capabilities: () => ({ version: 1 }),
    assertCurrent() { if (!valid) throw Object.assign(new Error('replaced'), { code: 'WATCH_REOPEN_REQUIRED' }); },
    previewHostFacts: () => ({ status: outcome }), close() {},
  };
  const client = watchServiceClient({ projectRoot: root, openObserver: () => observer, open: () => {
    opens++; return { hostFactsCapabilities: () => ({ version: 1 }), publishHostFacts: () => ({ status: 'stale' }), stop() {}, close() { closes++; } };
  } });
  assert.equal((await client.publishHostFacts({})).status, 'unchanged'); assert.equal(opens, 0);
  outcome = 'would-store'; assert.equal((await client.publishHostFacts({})).status, 'stale'); assert.equal(opens, 1); assert.equal(closes, 1);
  valid = false; await assert.rejects(client.publishHostFacts({}), { code: 'WATCH_REOPEN_REQUIRED' }); assert.equal(opens, 1);
  await client.close();
});

test('unsupported observer never falls back to runtime initialization', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'longrun-old-observer-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  let closed = 0;
  assert.throws(() => watchServiceClient({ projectRoot: root, open: () => assert.fail('must not initialize'),
    openObserver: () => ({ capabilities: () => ({ version: 0 }), close() { closed++; } }) }), { code: 'LONGRUN_OBSERVER_UNSUPPORTED' });
  assert.equal(closed, 1);
});

test('short-lived notification and reference readers use the public observer, not init', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'longrun-short-observer-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  let opened = 0, closed = 0;
  const client = serviceClient({ projectRoot: root, open: () => assert.fail('read must not initialize'), openObserver: () => {
    opened++; return { capabilities: () => ({ version: 1 }), close() { closed++; },
      readNotificationConfiguration: () => ({ coordinator: { assessorConfigured: true } }),
      findTicketsByHostReferences: references => references.map(reference => ({ reference, matches: [{ id: 'original' }] })),
    };
  } });
  assert.equal(client.readNotificationConfiguration().coordinator.assessorConfigured, true);
  assert.equal(client.findTicketsByHostReferences([{ producer: 'host' }])[0].matches[0].id, 'original');
  assert.equal(opened, 2); assert.equal(closed, 2);
});
