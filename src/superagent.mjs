import fs from 'node:fs';
import { createProjectAgent } from 'js-superagent';
import * as superagent from 'js-superagent';

function explicitRoot(projectRoot) {
  if (typeof projectRoot !== 'string' || !projectRoot.trim()) {
    throw new Error('projectRoot is required; js-longrun never infers a project from its installation directory');
  }
  const root = fs.realpathSync(projectRoot);
  if (!fs.statSync(root).isDirectory()) throw new Error('projectRoot must be a directory');
  return root;
}

const unsupportedObserver = () => Object.assign(new Error('js-superagent must support public read-only project observers; upgrade the bound component'), { code: 'LONGRUN_OBSERVER_UNSUPPORTED' });
function existingObserver(root, openObserver) {
  if (!openObserver && (superagent.projectObserverCapabilities?.().version !== 1 || typeof superagent.openProjectObserver !== 'function')) throw unsupportedObserver();
  const observer = openObserver ? openObserver(root) : superagent.openProjectObserver({ projectRoot: root });
  if (observer.capabilities?.().version !== 1) { observer.close(); throw unsupportedObserver(); }
  return observer;
}

/**
 * Client for an existing js-superagent project. It submits and reads work; it
 * never runs a worker, configures an executor, or starts another channel listener.
 * `open` is a host/test integration seam, not a task-definition option.
 */
export function serviceClient({ projectRoot, open, openObserver } = {}) {
  const root = explicitRoot(projectRoot);
  const opener = open ?? (projectRoot => createProjectAgent({ projectRoot }).init());
  async function withProject(fn) {
    const runtime = opener(root);
    try { return await fn(runtime); }
    finally {
      try { await runtime.stop(); }
      finally { runtime.close(); }
    }
  }
  function withObserver(fn) {
    const observer = existingObserver(root, openObserver);
    try { return fn(observer); } finally { observer.close(); }
  }
  const capabilities = runtime => typeof runtime.hostFactsCapabilities === 'function' ? runtime.hostFactsCapabilities() : { version: 0 };
  function identity(runtime, id, detail = typeof runtime.getDetailed === 'function' ? runtime.getDetailed(id) : null) {
    return { domainId: detail?.domainId ?? null, initialDomainId: detail?.initialDomainId ?? null,
      assignmentId: detail?.assignmentId ?? null, initialAssignmentId: detail?.initialAssignmentId ?? null,
      hostReferenceDomainId: detail?.hostReferenceDomainId ?? null, hostReferenceAssignmentId: detail?.hostReferenceAssignmentId ?? null,
      hostReference: detail?.hostReference ?? null };
  }
  return {
    readNotificationConfiguration: () => withObserver(observer => observer.readNotificationConfiguration()),
    findTicketsByHostReferences: references => withObserver(observer => observer.findTicketsByHostReferences(references)),
    hostFactsCapabilities: () => withProject(capabilities),
    publishHostFacts: fact => withProject(runtime => capabilities(runtime)?.version === 1 && typeof runtime.publishHostFacts === 'function'
      ? runtime.publishHostFacts(fact) : { status: 'unavailable', reason: 'host-facts-unsupported' }),
    listHostFacts: (filters = {}) => withProject(runtime => capabilities(runtime)?.version === 1 && typeof runtime.listHostFacts === 'function'
      ? runtime.listHostFacts(filters) : null),
    identity: id => withProject(runtime => identity(runtime, id)),
    materialCapabilities: () => withProject(runtime => {
      if (typeof runtime.materialCapabilities !== 'function') throw Object.assign(new Error('js-superagent does not support the frozen material contract'), { code: 'LONGRUN_MATERIAL_UNSUPPORTED' });
      return runtime.materialCapabilities();
    }),
    createMaterialSnapshot: options => withProject(runtime => {
      if (typeof runtime.createMaterialSnapshot !== 'function') throw Object.assign(new Error('js-superagent cannot freeze project materials'), { code: 'LONGRUN_MATERIAL_UNSUPPORTED' });
      return runtime.createMaterialSnapshot(options);
    }),
    submit: (text, options = {}) => withProject(runtime => runtime.submit({ text,
      ...(options.operatorNotifications === undefined ? {} : { operatorNotifications: options.operatorNotifications }),
      ...(options.managedJobs === undefined ? {} : { managedJobs: options.managedJobs }),
      ...(options.attentionSnapshotPaths?.length ? { attentionSnapshotPaths: options.attentionSnapshotPaths } : {}),
      ...(options.materials === undefined ? {} : { materials: structuredClone(options.materials) }),
      ...(options.hostReference && capabilities(runtime)?.version === 1 ? { hostReference: structuredClone(options.hostReference) } : {}),
    }).id),
    snapshot: (id, options = {}) => withProject(runtime => {
      const view = runtime.get(id);
      const report = runtime.getDomainTicket(id).assignments.at(-1)?.report ?? null;
      const detail = typeof runtime.getDetailed === 'function' ? runtime.getDetailed(id) : null;
      const workspace = runtime.getWorkspace(id), strict = !!(options.contractHash || detail?.materialBinding);
      const inspection = strict && workspace ? runtime.inspectWorkspace(id) : null;
      if (inspection?.workspace && inspection.workspace.provisionId !== workspace.provisionId) throw new Error('Workspace changed during material evidence collection');
      return { status: view.status, report: report?.state ?? null, summary: report?.summary ?? null,
        ...identity(runtime, id, detail),
        workspacePath: workspace?.path ?? (strict ? null : root),
        ...(strict ? { workspace: workspace ?? null, materialBinding: detail?.materialBinding ?? null,
          workspacePreparation: detail?.workspacePreparation ?? null, workspaceHistory: detail?.workspaceHistory ?? [],
          materialObservations: detail?.materialObservations ?? [], workerChanges: inspection?.changes ?? null } : {}),
        answers: runtime.listAnswers(id), attentionSnapshots: runtime.listAttentionSnapshots(id) };
    }),
    changes: id => withProject(runtime => runtime.inspectWorkspace(id).changes),
    jobs: id => withProject(runtime => runtime.listJobs(id).map(job => ({ id: job.id, profileId: job.profileId, status: job.status }))),
    reply: (id, text) => withProject(runtime => runtime.reply(id, text).status),
    answer: (id, answers) => withProject(runtime => runtime.answer(id, { answers }).attentionId),
    cancel: (id, options = {}) => withProject(runtime => runtime.cancel(id, ...(capabilities(runtime)?.version === 1 ? [options] : [])).status),
  };
}

/** Existing-state observer for one watcher lifetime. Explicit commands keep the writer contract. */
export function watchServiceClient({ projectRoot, open, openObserver } = {}) {
  const root = explicitRoot(projectRoot);
  const observer = existingObserver(root, openObserver);
  const writer = serviceClient({ projectRoot: root, open, openObserver });
  let closed = false;
  function current() {
    if (closed) throw Object.assign(new Error('Project observer is closed'), { code: 'OBSERVER_CLOSED' });
    return observer.assertCurrent();
  }
  const read = (method, ...args) => { current(); return observer[method](...args); };
  const identity = value => ({ domainId: value.domainId ?? null, initialDomainId: value.initialDomainId ?? null,
    assignmentId: value.assignmentId ?? null, initialAssignmentId: value.initialAssignmentId ?? null,
    hostReferenceDomainId: value.hostReferenceDomainId ?? null, hostReferenceAssignmentId: value.hostReferenceAssignmentId ?? null,
    hostReference: value.hostReference ?? null });
  const client = {
    assertCurrent: current,
    hostFactsCapabilities: () => read('hostFactsCapabilities'),
    listHostFacts: (filters = {}) => read('listHostFacts', filters),
    publishHostFacts: async fact => {
      const preview = read('previewHostFacts', fact);
      if (preview.status !== 'would-store') return preview;
      current();
      // A preview is only an optimization. The writer still performs the final
      // atomic identity/version checks if another publisher won the race.
      const receipt = await writer.publishHostFacts(fact);
      current(); return receipt;
    },
    identity: id => identity(read('readTicket', id)),
    observe: id => {
      const value = read('readTicket', id);
      return { status: value.status, attentionId: value.attentionId ?? null,
        domainId: value.domainId ?? null, assignmentId: value.assignmentId ?? null };
    },
    snapshot: (id, options = {}) => {
      const value = read('readTicket', id), workspace = value.workspace;
      const strict = !!(options.contractHash || value.materialBinding);
      const inspection = strict && workspace ? read('inspectWorkspace', id) : null;
      if (inspection?.workspace && inspection.workspace.provisionId !== workspace.provisionId) throw new Error('Workspace changed during material evidence collection');
      return { status: value.status, report: value.report?.state ?? null, summary: value.report?.summary ?? null,
        ...identity(value), workspacePath: workspace?.path ?? (strict ? null : root),
        ...(strict ? { workspace: workspace ?? null, materialBinding: value.materialBinding ?? null,
          workspacePreparation: value.workspacePreparation ?? null, workspaceHistory: value.workspaceHistory ?? [],
          materialObservations: value.materialObservations ?? [], workerChanges: inspection?.changes ?? null } : {}),
        answers: value.answers ?? [], attentionSnapshots: value.attentionSnapshots ?? [] };
    },
    changes: id => read('inspectWorkspace', id).changes,
    jobs: id => read('listJobs', id).map(job => ({ id: job.id, profileId: job.profileId, status: job.status })),
    materialCapabilities: () => {
      if (typeof observer.materialCapabilities !== 'function') throw unsupportedObserver();
      return read('materialCapabilities');
    },
    readNotificationConfiguration: () => read('readNotificationConfiguration'),
    findTicketsByHostReferences: references => read('findTicketsByHostReferences', references),
    watchChanges: (listener, options) => { current(); return observer.watchChanges(listener, options); },
    close: async () => { if (closed) return; closed = true; observer.close(); },
  };
  for (const method of ['submit', 'createMaterialSnapshot', 'reply', 'answer', 'cancel']) client[method] = async (...args) => {
    current(); const result = await writer[method](...args); current(); return result;
  };
  return client;
}
