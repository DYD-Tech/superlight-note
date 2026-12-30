// Pure port of NotesReconciler / reconciler.rs. Output describes intent only.
export type Probe = { sha256?: string | null; etag?: string | null };
type Entry = Probe & { path: string; sha256: string; pending_move?: { from: string } | null };
export type Round = {
  level: number;
  device_tag: string;
  now_utc: string;
  remote_truncated: boolean;
  baseline?: Entry[];
  local: Record<string, Probe>;
  remote: Record<string, Probe>;
  tombstones?: { path: string }[];
  fuse?: { max_ratio: number; min_count: number; max_count: number };
};
export type Op =
  | 'upload'
  | 'download'
  | 'move'
  | 'rename_local'
  | 'conflict_copy'
  | 'drop_baseline'
  | 'delete_local'
  | 'delete_remote'
  | 'abort_deletes';
export type Action = { op: Op; path: string; from?: string; to?: string };
function unique(paths: string[], target: string) {
  const dir = (v: string) => v.slice(0, v.lastIndexOf('/') + 1);
  const name = (v: string) => v.slice(v.lastIndexOf('/') + 1);
  if (paths.length <= 1) return paths[0];
  const nearby = paths.filter((v) => dir(v) === dir(target));
  if (nearby.length === 1) return nearby[0];
  const matches = (nearby.length ? nearby : paths).filter((v) => name(v) === name(target));
  return matches.length === 1 ? matches[0] : undefined;
}
const same = (a?: Probe, b?: Probe) => a?.sha256 != null && a.sha256 === b?.sha256;
export function reconcile(input: Round): Action[] {
  const base = new Map((input.baseline ?? []).map((e) => [e.path, e]));
  const local = new Map(Object.entries(input.local)),
    remote = new Map(Object.entries(input.remote));
  const removed = new Set(input.tombstones?.map((t) => t.path));
  const moves: Action[] = [],
    transfers: Action[] = [],
    cleanup: Action[] = [],
    deletes: Action[] = [];
  // Explicit moves precede digest-based pairing. Mutate only round-local maps.
  for (const { path, pending_move } of input.baseline ?? []) {
    const from = pending_move?.from;
    if (!from || remote.has(path) || !remote.has(from)) continue;
    moves.push({ op: 'move', path, from });
    remote.set(path, remote.get(from)!);
    remote.delete(from);
  }
  for (const e of input.baseline ?? []) {
    const from = e.path;
    if (!base.has(from) || local.has(from) || !remote.has(from)) continue;
    const path = unique(
      [...local.keys()].filter((k) => !base.has(k) && same(local.get(k), e)),
      from,
    );
    if (!path) continue;
    moves.push({ op: 'move', from, path });
    base.delete(from);
    base.set(path, { ...e, path });
    remote.set(path, remote.get(from)!);
    remote.delete(from);
  }
  for (const path of Object.keys(input.remote).sort()) {
    const r = input.remote[path];
    if (base.has(path) || r.sha256 == null) continue;
    const orphan = unique(
      [...base.keys()].filter((k) => !remote.has(k) && same(base.get(k), r)),
      path,
    );
    if (!orphan) continue;
    const from = local.has(orphan)
      ? orphan
      : ([...local.keys()].sort().find((k) => !base.has(k) && same(local.get(k), r)) ?? orphan);
    moves.push({ op: 'rename_local', path, from });
    base.delete(orphan);
    base.set(path, { path, sha256: r.sha256, etag: r.etag });
    const file = local.get(from);
    local.delete(from);
    if (file) local.set(path, file);
  }
  const stamp = input.now_utc.slice(0, 19).replace('T', ' ').replaceAll(':', '');
  for (const path of [...new Set([...local.keys(), ...remote.keys(), ...base.keys()])].sort()) {
    const b = base.get(path),
      l = local.get(path),
      r = remote.get(path);
    const transfer = (op: 'upload' | 'download') => transfers.push({ op, path });
    const conflict = () =>
      transfers.push({
        op: 'conflict_copy',
        path,
        to: path.replace(/\.[^./]+$/, (ext) => ' (冲突 ' + stamp + ' ' + input.device_tag + ')' + ext),
      });
    if (!b) {
      if (l && !r) transfer('upload');
      else if (!l && r) transfer('download');
      else if (l && r && !same(l, r)) conflict();
      continue;
    }
    const changed = r && (b.etag != null && r.etag != null ? b.etag !== r.etag : !same(b, r));
    if (!l && !r) cleanup.push({ op: 'drop_baseline', path });
    else if (!l) {
      if (removed.has(path)) {
        if (changed) transfer('download');
        else deletes.push({ op: 'delete_remote', path });
      }
    } else if (!r) {
      if (same(l, b)) deletes.push({ op: 'delete_local', path });
      else if (!input.remote_truncated) transfer('upload');
    } else if (same(l, b)) {
      if (changed) transfer('download');
    } else if (!changed) transfer('upload');
    else if (!same(l, r)) conflict();
  }
  moves.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const result = [...moves, ...transfers, ...cleanup];
  const f = input.fuse ?? { max_count: 20, min_count: 5, max_ratio: 0.5 };
  const n = deletes.length;
  if (input.level >= 2 && n) {
    if (
      input.remote_truncated ||
      n > f.max_count ||
      (n > f.min_count && n / Math.max(input.baseline?.length ?? 0, 1) > f.max_ratio)
    )
      result.push({ op: 'abort_deletes', path: '' });
    else result.push(...deletes);
  }
  return result;
}
