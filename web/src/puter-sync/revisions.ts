// Immutable note revisions. A commit references its actual editing parents, never the
// latest tip observed during upload. IDs are opaque lowercase UUIDs without hyphens.
export type Revision = {
  note: string;
  id: string;
  parents: string[];
  path: string;
  text: string | null;
};
export type Plan = { record: string; body?: string };
export type Loaded = Revision & { depth: number; hash: string | null };
type Read = (name: string) => Promise<string>;
type Meta = Omit<Revision, 'text'> & { v: 1; hash: string | null };
type RecordV1 = Meta &
  ({ kind: 'full' | 'delete' } | { kind: 'patch'; base: string; patch: [number, number, string] });

export class InvalidRevision extends Error {}
export function check(ok: unknown): asserts ok {
  if (!ok) throw new InvalidRevision('Invalid note revision');
}
export const validId = (s: unknown) => typeof s === 'string' && /^[a-f0-9]{32}$/.test(s);
const encode = (s: string) => new TextEncoder().encode(s);
const bytes = (s: string) => encode(s).length;
const validText = (s: string) =>
  typeof s === 'string' &&
  s.length <= 20 * 1024 * 1024 &&
  bytes(s) <= 20 * 1024 * 1024 &&
  !/[\ud800-\udfff]/u.test(s);
export async function digest(s: string) {
  const data = await crypto.subtle.digest('SHA-256', encode(s));
  return Array.from(new Uint8Array(data), (b) => b.toString(16).padStart(2, '0')).join('');
}
function validate(v: Omit<Revision, 'text'>) {
  check(v && validId(v.note) && validId(v.id) && Array.isArray(v.parents));
  check(v.parents.length <= 256 && new Set(v.parents).size === v.parents.length);
  check(v.parents.every((id) => validId(id) && id !== v.id));
  check(typeof v.path === 'string' && v.path.length <= 4096 && /\.md$/i.test(v.path));
  check(v.path.split('/').every((s) => s && s !== '.' && s !== '..' && !/[\\:\x00-\x1f]/.test(s)));
}

// Count Unicode scalar values without materializing an array of every character.
function difference(a: string, b: string): [number, number, string] {
  let start = 0,
    end = 0,
    left = 0,
    right = 0;
  while (start < a.length && a.codePointAt(start) === b.codePointAt(start)) {
    start += a.codePointAt(start)! > 65535 ? 2 : 1;
    left++;
  }
  while (end < Math.min(a.length, b.length) - start) {
    const width = /[\udc00-\udfff]/.test(a[a.length - end - 1]) ? 2 : 1;
    if (a.slice(a.length - end - width, a.length - end) !== b.slice(b.length - end - width, b.length - end))
      break;
    end += width;
    right++;
  }
  return [left, right, b.slice(start, b.length - end)];
}
function apply(text: string, patch: [number, number, string]) {
  check(Array.isArray(patch) && patch.length === 3);
  const [left, right, insert] = patch;
  check([left, right].every((n) => Number.isSafeInteger(n) && n >= 0) && validText(insert));
  let start = 0,
    end = text.length;
  for (let i = 0; i < left; i++) {
    check(start < end);
    start += text.codePointAt(start)! > 65535 ? 2 : 1;
  }
  for (let i = 0; i < right; i++) {
    check(end > start);
    end -= /[\udc00-\udfff]/.test(text[end - 1]) ? 2 : 1;
  }
  return text.slice(0, start) + insert + text.slice(end);
}

export async function prepare(v: Revision, parent?: Loaded): Promise<Plan> {
  validate(v);
  const { text, ...fields } = v;
  check(text === null || validText(text));
  const meta: Meta = { v: 1, ...fields, hash: text === null ? null : await digest(text) };
  if (text === null) return { record: JSON.stringify({ ...meta, kind: 'delete' }) };
  const full = JSON.stringify({ ...meta, kind: 'full' });
  if (parent && parent.text !== null && parent.depth < 4 && v.parents.length === 1) {
    check(parent.note === v.note && parent.id === v.parents[0]);
    const record = JSON.stringify({
      ...meta,
      kind: 'patch',
      base: parent.hash,
      patch: difference(parent.text, text),
    });
    if (bytes(record) < 0.75 * (bytes(full) + bytes(text))) return { record };
  }
  return { record: full, body: text };
}

export async function load(read: Read, note: string, id: string, budget = 4): Promise<Loaded> {
  check(validId(note) && validId(id) && budget >= 0);
  const raw = await read(id + '.json');
  check(raw.length <= 24 * 1024 * 1024);
  const m: RecordV1 = JSON.parse(raw);
  validate(m);
  check(m.v === 1 && m.note === note && m.id === id);
  let depth = 0,
    text: string | null = null;
  if (m.kind === 'full') text = await read(id + '.md');
  else if (m.kind === 'patch') {
    check(m.parents.length === 1);
    const base = await load(read, note, m.parents[0], budget - 1);
    check(base.text !== null && base.hash === m.base);
    text = apply(base.text, m.patch);
    depth = base.depth + 1;
  } else check(m.kind === 'delete');
  check(text === null ? m.hash === null : validText(text) && (await digest(text)) === m.hash);
  return { id, note, parents: m.parents, path: m.path, text, depth, hash: m.hash };
}

// Only a complete known graph may be reduced. Missing dependencies are not deletions.
export function heads(all: Loaded[]) {
  const graph = new Map(all.map((v) => [v.id, v]));
  check(graph.size === all.length);
  const children = new Map<string, string[]>();
  const pending = new Map<string, number>();
  for (const v of all) {
    validate(v);
    check(v.note === all[0].note);
    pending.set(v.id, v.parents.length);
    for (const p of v.parents) {
      check(graph.has(p));
      if (!children.has(p)) children.set(p, []);
      children.get(p)!.push(v.id);
    }
  }
  const ready = all.filter((v) => !v.parents.length).map((v) => v.id);
  for (const id of ready)
    for (const child of children.get(id) ?? []) {
      const count = pending.get(child)! - 1;
      pending.set(child, count);
      if (!count) ready.push(child);
    }
  check(ready.length === all.length);
  return all.filter((v) => !children.has(v.id)).sort((a, b) => a.id.localeCompare(b.id));
}
