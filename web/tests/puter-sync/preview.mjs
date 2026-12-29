import assert from 'node:assert/strict';
import { inspection, manifestDigest, APP, classify } from '../../src/puter-sync/preview.ts';
import { prepare } from '../../src/puter-sync/revisions.ts';
const vault = '1'.repeat(32),
  note = '2'.repeat(32),
  root = 'notes-v1/' + vault + '/docs',
  dir = root + '/' + note;
const folder = (name) => ({ name, is_dir: true });
let user = 'alice',
  signed = true,
  wrong = false,
  reads = 0;
const pages = new Map(),
  files = new Map();
const sdk = {
  appID: APP,
  auth: { getUser: async () => ({ username: user }), isSignedIn: () => signed },
  fs: new Proxy(
    {
      async readdir({ path, cursor }) {
        const key = path + (cursor || '');
        if (!pages.has(key)) throw { code: 'subject_does_not_exist' };
        const page = pages.get(key);
        return typeof page === 'function' ? page() : page;
      },
      async read(path) {
        reads++;
        assert(files.has(path));
        return new Blob([files.get(path)]);
      },
    },
    {
      get(t, k) {
        assert(k in t, 'unexpected method ' + k);
        return t[k];
      },
    },
  ),
};
const api = (control = new AbortController()) => inspection(sdk, control.signal, () => {});
const scan = (id = '', local = []) => api().preview(id, local);
assert.deepEqual(await scan(), []);
signed = false;
await assert.rejects(scan(), /identity/);
signed = true;
sdk.appID = 'other';
await assert.rejects(scan(), /identity/);
sdk.appID = APP;
pages.set('notes', () => {
  throw Error('network');
});
await assert.rejects(scan(), /network/);
pages.set('notes', () => {
  user = 'bob';
  return [];
});
await assert.rejects(scan(), /identity/);
pages.set('notes', [{ name: '../x.md' }]);
await assert.rejects(scan(), /incomplete/);
pages.set('notes', { items: [], hasMore: true });
await assert.rejects(scan(), /incomplete/);
pages.set('notes', { items: [], cursor: 'x' });
pages.set('notesx', { items: [], cursor: 'x' });
await assert.rejects(scan(), /incomplete/);
const c = new AbortController();
pages.set('notes', () => {
  c.abort();
  return [];
});
await assert.rejects(api(c).preview('', []), { name: 'AbortError' });
pages.set('notes', { items: [{ name: 'a.md' }], cursor: 'more' });
pages.set('notesmore', { items: [folder('子目录')], cursor: null });
pages.set('notes/子目录', [{ name: 'b.md' }]);
files.set('notes/a.md', 'A');
files.set('notes/子目录/b.md', '乙');
const local = (text) => [new File([text], 'a.md')];
assert.deepEqual(classify(await scan('', local('A'))), ['add', 'add', 'reuse']);
assert.deepEqual(classify(await scan('', local('B'))), ['conflict', 'add', 'conflict']);
assert.deepEqual(classify(await scan('', [new File(['A'], 'A.md')])), ['collision', 'add', 'collision']);
assert.deepEqual(classify(await scan('', [new File([new Uint8Array([255])], 'bad.md')])), [
  'add',
  'add',
  'encoding',
]);
assert((await scan())[0].uploadBytes > 1);
const base = await scan();
assert.equal(await manifestDigest(base), await manifestDigest([...base].reverse()));
assert.notEqual(
  await manifestDigest(base),
  await manifestDigest([{ ...base[0], path: 'changed.md' }, base[1]]),
);
assert.notEqual(
  await manifestDigest(base),
  await manifestDigest([{ ...base[0], hash: 'changed' }, base[1]]),
);
const image = new File(['![alt](./test.png)'], 'c.md');
const withImage = await scan('', [image, new File(['png'], 'test.png')]);
assert.equal(withImage[2].attachment, 'present');
assert.equal(classify(withImage)[2], 'attachment');
assert.equal((await scan('', [image]))[2].attachment, 'unresolved');
assert.equal((await scan('', [new File(['![[missing.png]]'], 'c.md')]))[2].attachment, 'unresolved');
assert.equal((await scan('', [new File(['![a](https://example.org/)'], 'c.md')]))[2].attachment, undefined);
assert.equal(await manifestDigest(withImage), await manifestDigest(base));
pages.set('notes-v1', [folder(vault)]);
assert.deepEqual(await api().vaults(), [vault]);
pages.set(root, [folder(note)]);
const items = [];
pages.set(dir, items);
async function commit(id, text) {
  const plan = await prepare({ note, id, parents: [], path: 'a.md', text });
  for (const [name, value] of [
    [id + '.md', plan.body],
    [id + '.json', plan.record],
  ]) {
    files.set(dir + '/' + name, value);
    items.push({ name });
  }
}
await commit('3'.repeat(32), 'A');
assert.deepEqual(classify(await scan(vault)), ['reuse', 'add', 'existing']);
await commit('4'.repeat(32), 'B');
assert.deepEqual(classify(await scan(vault)), ['conflict', 'add', 'branches', 'branches']);
items.pop();
await assert.rejects(scan(vault), /incomplete/);
console.log('Read-only preview passed', reads, 'reads');
