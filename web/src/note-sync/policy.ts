import { reconcile, type Round, type Op } from './reconcile.ts';

// null = confirmed absent, '' = present but digest unavailable.
export function plan(
  op: Op | null,
  base: string | null,
  local: string | null,
  remote: string | null,
  complete: boolean,
) {
  if (!complete || op === 'abort_deletes') return 'incomplete';
  if (op && ['move', 'rename_local', 'delete_local', 'delete_remote', 'drop_baseline'].includes(op))
    return 'review';
  if (base === '' || local === '' || remote === '') return 'need_content';
  if (base !== null && (local === null || remote === null)) return 'review';
  if (local === remote) return local === null ? 'idle' : 'matched';
  if (base === null && local === null) return 'download';
  if (base === null && remote === null) return 'create_only';
  if (base === local) return 'download';
  if (base === remote) return 'stage_only';
  return 'conflict';
}
export type State =
  | 'queued'
  | 'staging'
  | 'staged'
  | 'sending'
  | 'verifying'
  | 'uncertain'
  | 'paused'
  | 'conflict'
  | 'verified';
export type Event =
  | 'start'
  | 'snapshot_ok'
  | 'managed_readback_ok'
  | 'dispatch'
  | 'receipt'
  | 'timeout'
  | 'pause'
  | 'resume'
  | 'diverged'
  | 'readback_ok';
export type Key = { binding: string; operation: string; edit: number };
export type Task = { key: Key; state: State; plan: ReturnType<typeof plan>; expected: string };

// Caller must persist the transition before issuing any I/O.
export function advance(task: Task, key: Key, event: Event, observed?: string | null): Task {
  const { state, plan, expected } = task;
  if (
    task.key.binding !== key.binding ||
    task.key.operation !== key.operation ||
    task.key.edit !== key.edit ||
    !key.binding.trim() ||
    !key.operation.trim() ||
    !Number.isSafeInteger(key.edit) ||
    key.edit < 0 ||
    !expected.trim()
  )
    return task;
  if (state === 'verified' || state === 'conflict') return task;
  const next = (state: State): Task => ({ ...task, state });
  switch (event) {
    case 'start':
      return state === 'queued' && (plan === 'create_only' || plan === 'stage_only')
        ? next('staging')
        : task;
    case 'snapshot_ok':
      return state === 'staging' && observed === expected ? next('staged') : task;
    case 'managed_readback_ok':
      return state === 'staged' && plan === 'stage_only' && observed === expected
        ? next('verified') : task;
    case 'dispatch':
      return state === 'staged' && plan === 'create_only' ? next('sending') : task;
    case 'receipt':
      return state === 'sending' ? next('verifying') : task;
    case 'timeout':
    case 'pause':
      return next(['sending', 'verifying', 'uncertain'].includes(state) ? 'uncertain' : 'paused');
    case 'resume':
      return state === 'paused' ? next('queued') : task;
    case 'diverged':
      return next('conflict');
    case 'readback_ok':
      if (state !== 'verifying' && state !== 'uncertain') return task;
      if (plan !== 'create_only' || !observed?.trim()) return next('uncertain');
      return next(observed === expected ? 'verified' : 'conflict');
  }
}

export function round(input: Round, localComplete: boolean) {
  const entries = input.baseline ?? [];
  const base = new Map(entries.map((e) => [e.path, e.sha256]));
  const local = new Map(Object.entries(input.local)),
    remote = new Map(Object.entries(input.remote));
  const review = new Set(input.tombstones?.map((t) => t.path));
  for (const entry of entries)
    if (entry.pending_move) {
      review.add(entry.path);
      review.add(entry.pending_move.from);
    }
  const complete = localComplete && !input.remote_truncated && base.size === entries.length;
  const actions = complete ? reconcile(input) : [];
  const ops = new Map(actions.map((a) => [a.path, a.op]));
  for (const action of actions)
    if (action.from) {
      review.add(action.path);
      review.add(action.from);
    }
  const safe = complete && !actions.some((a) => a.op === 'abort_deletes');
  const paths = new Set([...base.keys(), ...local.keys(), ...remote.keys(), ...review]);
  const result = new Map<string, ReturnType<typeof plan>>();
  for (const path of paths) {
    const l = local.get(path),
      r = remote.get(path);
    result.set(
      path,
      safe && review.has(path)
        ? 'review'
        : plan(
            ops.get(path) ?? null,
            base.get(path) ?? null,
            l ? (l.sha256 ?? '') : null,
            r ? (r.sha256 ?? '') : null,
            safe,
          ),
    );
  }
  return result;
}
