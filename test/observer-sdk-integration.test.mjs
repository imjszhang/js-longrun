import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { watchServiceClient } from '../src/superagent.mjs';
import { startProjectWatcher } from '../src/project.mjs';

const candidate = process.env.JS_LONGRUN_OBSERVER_SDK;
const execute = promisify(execFile);
async function until(fn) {
  const deadline = Date.now() + 5000;
  while (!fn()) { if (Date.now() > deadline) assert.fail('candidate observer did not reconcile'); await delay(5); }
}

test('candidate observer reconciles another process with zero native events and no idle writer initialization', {
  skip: !candidate && 'Set JS_LONGRUN_OBSERVER_SDK to the public observer SDK entrypoint',
}, async t => {
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'longrun-observer-sdk-')));
  const previous = Object.fromEntries(['JS_SUPERAGENT_HOME', 'JS_SUPERAGENT_MACHINE_DIRECTORY'].map(key => [key, process.env[key]]));
  process.env.JS_SUPERAGENT_HOME = path.join(scratch, 'state');
  process.env.JS_SUPERAGENT_MACHINE_DIRECTORY = path.join(scratch, 'machine');
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    fs.rmSync(scratch, { recursive: true, force: true });
  });
  const entry = pathToFileURL(path.resolve(candidate)).href, sdk = await import(entry);
  const root = path.join(scratch, 'project'); fs.mkdirSync(root);
  let driverRuns = 0;
  const registry = sdk.createHarnessRegistry();
  registry.register({ id: 'observation-fixture', version: '1', roles: ['worker', 'coordinator'], validate: value => value,
    createAssessor: () => ({ explicitRoutingVersion: 1,
      async routeExplicit() { assert.fail('Observation cannot route a request'); },
      async assess() { assert.fail('Observation cannot assess a request'); },
      async handleEvent() { assert.fail('Observation cannot coordinate a request'); },
    }), createDriver: () => ({ reportVersion: 2,
    async run() { driverRuns++; assert.fail('observation cannot start a Worker'); },
  }) });
  const open = projectRoot => sdk.createProjectAgent({ projectRoot, harnessRegistry: registry, execution: { driver: 'observation-fixture' } }).init();
  const setup = open(root);
  let ticket;
  try {
    setup.configureCoordinator({ assessor: { driver: 'observation-fixture' }, routingMode: 'explicit' }, { expectedRevision: 0 });
    assert.equal(setup.coordinatorStatus().settings.routingMode, 'explicit');
    setup.configureJobs({ paths: ['observation.json'], profiles: {
      'fixture-command': { kind: 'command', version: '1', command: process.execPath,
        args: ['-e', 'process.exit(0)'], environment: 'host', allowHostExecution: true, timeoutMs: 30000 },
    }, limits: { backgroundTimeoutMs: 1800000, maxPreviewTtlMs: 60000 } }, { expectedRevision: 0 });
    await setup.prepareExecution(); ticket = setup.submit({ text: 'Isolated queued observation fixture', managedJobs: false, operatorNotifications: false }).id;
  }
  finally { await setup.stop(); setup.close(); }
  let readerOpens = 0, writerOpens = 0, passes = 0;
  const client = watchServiceClient({ projectRoot: root, open: projectRoot => { writerOpens++; return open(projectRoot); },
    openObserver: projectRoot => {
      readerOpens++;
      const observer = sdk.openProjectObserver({ projectRoot });
      return { ...observer, watchChanges: () => () => {} }; // lose every SDK event
    } });
  const observed = [];
  const routes = {
    list: () => [{ id: 'external' }], registryDirectories: () => ['automation'], instanceDirectory: () => 'automation',
    load: () => ({ running: null }), facts: () => [],
    reconcile: async () => { passes++; observed.push(client.snapshot(ticket).status); return { action: 'unchanged' }; },
  };
  const watcher = startProjectWatcher({ root, client, routes, reconcileIntervalMs: 20, debounceMs: 1,
    watchDirectory: () => () => {} }); // lose every directory event
  t.after(async () => { await watcher.close(); await client.close(); });
  await watcher.ready;
  assert.equal(observed[0], 'queued');
  const sqlite = fs.readdirSync(process.env.JS_SUPERAGENT_HOME, { recursive: true }).find(name => name.endsWith('state.sqlite'));
  assert.ok(sqlite);
  const monitor = new DatabaseSync(path.join(process.env.JS_SUPERAGENT_HOME, sqlite), { readOnly: true });
  t.after(() => monitor.close());
  assert.equal(monitor.prepare('PRAGMA user_version').get().user_version, 17);
  const before = monitor.prepare('PRAGMA data_version').get().data_version, initialWriters = writerOpens, initialPasses = passes;
  await until(() => passes >= initialPasses + 3);
  assert.equal(readerOpens, 1); assert.equal(writerOpens, initialWriters);
  assert.equal(monitor.prepare('PRAGMA data_version').get().data_version, before);
  const code = `import * as sdk from ${JSON.stringify(entry)};
    const registry=sdk.createHarnessRegistry();
    registry.register({id:'observation-fixture',version:'1',roles:['worker','coordinator'],validate:v=>v,
      createAssessor:()=>({explicitRoutingVersion:1,routeExplicit(){throw Error('must not route');},assess(){throw Error('must not assess');},handleEvent(){throw Error('must not coordinate');}}),
      createDriver:()=>({reportVersion:2,run(){throw Error('must not run');}})});
    const runtime=sdk.createProjectAgent({projectRoot:process.argv[1],harnessRegistry:registry,execution:{driver:'observation-fixture'}}).init();
    try{runtime.cancel(process.argv[2]);}finally{await runtime.stop();runtime.close();}`;
  await execute(process.execPath, ['--input-type=module', '-e', code, root, ticket], { env: process.env });
  await until(() => observed.includes('cancelled'));
  assert.equal(driverRuns, 0); assert.equal(readerOpens, 1); assert.equal(writerOpens, initialWriters);
  await watcher.close(); await client.close();
});
