export const DEFAULT_RECONCILE_INTERVAL_MS = 30_000;

export function reconcileInterval(value = DEFAULT_RECONCILE_INTERVAL_MS) {
  if (!Number.isSafeInteger(value) || value < 1 || value > 86_400_000) {
    throw new Error('reconcileIntervalMs must be an integer between 1 and 86400000');
  }
  return value;
}

export function reconcileSeconds(value = DEFAULT_RECONCILE_INTERVAL_MS / 1000) {
  if (!Number.isSafeInteger(value) || value < 1 || value > 86400) {
    throw new Error('reconcileIntervalSeconds must be an integer between 1 and 86400');
  }
  return value;
}

export const reconcileFreshnessMs = interval => Math.max(30_000, reconcileInterval(interval) * 3);

export const isFatalObservationError = error => ['WATCH_FAILED', 'WATCH_REOPEN_REQUIRED', 'OBSERVER_CLOSED'].includes(error?.code);
