import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const result = await build({
  entryPoints: [fileURLToPath(new URL('../../../web/src/notes-session.ts', import.meta.url))],
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
});
const { NotesSession } = await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'));

globalThis.window = { clearTimeout() {}, setTimeout() { return 1; } };
globalThis.document = { title: '' };
globalThis.localStorage = { setItem() {} };

async function open(vault) {
  let draft = '';
  const session = new NotesSession(vault);
  session.bindEditor({ setDoc: (text) => { draft = text; }, getDoc: () => draft }, () => []);
  await session.sync();
  await session.open('A.md');
  return {
    session,
    edit(text) {
      draft = text;
      session.onEditorChange();
    },
    text: () => draft,
  };
}

test('a save acknowledges only the submitted text and preserves newer input', async () => {
  let modified = 1;
  const writes = [];
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  const { session, edit, text } = await open({
    list: async () => [{ rel: 'A.md', isDir: false }],
    read: async () => '# A',
    stat: async () => ({ modified }),
    write: async (_rel, body) => {
      writes.push(body);
      started.resolve();
      await release.promise;
      return { modified: ++modified };
    },
  });
  edit('# First');
  assert.equal(session.leaveEditorAction(), 'confirm');
  const saving = session.saveNow();
  await started.promise;
  assert.equal(session.leaveEditorAction(), 'wait');
  assert.equal(session.discardEdits(), false);
  edit('# Newer');
  release.resolve();
  assert.equal(await saving, false);
  assert.equal(session.snapshot().dirty, true);
  assert.equal(session.leaveEditorAction(), 'confirm');
  assert.equal(text(), '# Newer');
  assert.equal(await session.saveNow(), true);
  assert.deepEqual(writes, ['# First', '# Newer']);
  assert.equal(session.leaveEditorAction(), 'leave');
});

test('discard restores the last successfully saved text after a failed write', async () => {
  const { session, edit, text } = await open({
    list: async () => [{ rel: 'A.md', isDir: false }],
    read: async () => '# A',
    stat: async () => ({ modified: 1 }),
    write: async () => { throw new Error('write failed'); },
  });
  edit('# Draft');
  assert.equal(await session.saveNow(), false);
  assert.equal(session.leaveEditorAction(), 'confirm');
  assert.equal(session.discardEdits(), true);
  assert.equal(text(), '# A');
  assert.equal(session.leaveEditorAction(), 'leave');
});

test('save after a rename uses the renamed file metadata', async () => {
  let rel = 'A.md', modified = 1;
  const { session, edit } = await open({
    list: async () => [{ rel, isDir: false }],
    read: async () => '# A',
    stat: async () => ({ modified }),
    rename: async (_, name) => ({ rel: (rel = name), item: { modified: ++modified } }),
    write: async (path) => {
      assert.equal(path, 'B.md');
      return { modified: ++modified };
    },
  });
  assert.deepEqual(await session.rename('A.md', 'B'), { ok: true, rel: 'B.md' });
  edit('# Updated after rename');
  assert.equal(await session.saveNow(), true);
  assert.equal(session.snapshot().conflict, false);
});


test('a new note focuses its empty title and adopts the first saved title once', async () => {
  let rel, body, modified = 0, focused = false;
  const changes = [];
  const session = new NotesSession({
    list: async () => rel ? [{ rel, isDir: false }] : [],
    create: async (path, text) => { rel = path; body = text; modified++; },
    read: async () => body,
    stat: async () => ({ modified, size: body.length }),
    write: async (path, text) => {
      assert.equal(path, rel);
      body = text;
      return { modified: ++modified, size: body.length };
    },
    rename: async (_, name) => {
      changes.push(name);
      if (name === 'Title.md') throw new Error('item_with_same_name_exists');
      rel = name;
      return { rel, item: { modified: ++modified, size: body.length } };
    },
  });
  let draft;
  session.bindEditor({
    setDoc: text => { draft = text; },
    getDoc: () => draft,
    placeEmptyTitleCaret: focus => { focused = focus; },
  }, () => []);
  const created = await session.createNote();
  assert.ok(created.ok);
  assert.equal(draft, '# \n');
  assert.equal(focused, true);

  draft = '# Title\nBody';
  session.onEditorChange();
  assert.equal(await session.saveNow(), true);
  assert.equal(session.snapshot().currentRel, 'Title (2).md');
  draft = '# Updated\nBody';
  session.onEditorChange();
  assert.equal(await session.saveNow(), true);
  assert.equal(session.snapshot().currentRel, 'Title (2).md');
  assert.deepEqual(changes, ['Title.md', 'Title (2).md']);
});
