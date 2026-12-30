import { unzipSync, strFromU8 } from 'fflate';
export async function verify(phase) {
  if (location.protocol !== 'file:' || window.puter) throw Error('test origin only');
  const results = [];
  const ok = (test, label) => {
    if (!test) throw Error(label);
    results.push(label);
  };
  const el = (id) => document.getElementById(id);
  const wait = async (fn) => {
    for (let n = 0; n < 200; n++) {
      if (fn()) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw Error(document.body.innerText.slice(-380));
  };
  const restarting = phase === 'ui-resume';
  const prefix = 'note-imports-v1/';
  const stored = () => Object.keys(localStorage).filter((x) => x.startsWith('ui-' + prefix));
  let bytes,
    writes = 0,
    cancel = !restarting,
    account = 'synthetic-ui';
  const input = new Map([
    ['中文.md', '# 测试\r\n🌿'],
    ['empty.md', ''],
  ]);
  window.puter = {
    appID: 'app-8c6d7fc1-3451-45c0-ad35-09ca972a6dba',
    auth: { isSignedIn: () => true, getUser: async () => ({ username: account }) },
    fs: {
      readdir: async ({ path }) => (path === 'notes' ? [...input.keys()].map((name) => ({ name })) : []),
      read: async (path) => {
        if (path.startsWith('notes/')) return new Blob([input.get(path.slice(6))]);
        if (!path.startsWith(prefix)) throw Error('unexpected read');
        const body = localStorage.getItem('ui-' + path);
        if (body === null) throw { code: 'subject_does_not_exist' };
        return new Blob([body]);
      },
      write: async (path, text, opts) => {
        if (
          !path.startsWith(prefix) ||
          opts.overwrite !== false ||
          opts.dedupeName !== false ||
          localStorage.getItem('ui-' + path) !== null
        )
          throw Error('unsafe write');
        localStorage.setItem('ui-' + path, text);
        writes++;
        if (cancel && writes === 2) {
          cancel = false;
          el('stop').click();
        }
        return { name: path.split('/').at(-1) };
      },
    },
  };
  window.NoteBackupExport = {
    postMessage(data) {
      bytes = new Uint8Array(data);
      this.onmessage({ data: 'saved' });
    },
  };
  await import('../../src/preview-page.ts');
  await wait(() => !el('scan').hidden && !el('connect').disabled);
  const open = async () => {
    el('scan').click();
    await wait(() => el('prepare'));
    el('prepare').click();
    await wait(() => el('export'));
  };
  await open();
  ok(el('commit').hidden && !writes, 'preview does not write');
  el('export').click();
  await wait(() => bytes);
  if (restarting) {
    delete window.NoteBackupExport;
    await el('export').onclick();
    window.exportDigest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
      b.toString(16).padStart(2, '0'),
    ).join('');
  }
  const zip = unzipSync(bytes);
  ok(
    strFromU8(zip['data/中文.md']) === input.get('中文.md') &&
      zip['data/empty.md'].length === 0 &&
      zip['manifest.json'],
    'ZIP payload',
  );
  async function choose(data) {
    const selection = new DataTransfer();
    selection.items.add(new File([data], 'notes.zip'));
    el('backup').files = selection.files;
    await el('backup').onchange();
  }
  const wrong = bytes.slice();
  wrong[wrong.length - 1] ^= 1;
  await choose(wrong);
  ok(el('commit').hidden && !writes, 'wrong ZIP blocked');
  await choose(bytes);
  ok(!el('commit').hidden && el('commit').disabled && !writes, 'consent required');
  ok(
    document.documentElement.scrollWidth <= innerWidth && document.body.scrollWidth <= innerWidth,
    'fits ' + innerWidth,
  );
  if (!restarting) {
    account = 'different';
    el('agree').click();
    await el('commit').onclick();
    ok(!writes && !stored().length, 'wrong account blocked');
    account = 'synthetic-ui';
  }
  el('agree').click();
  el('commit').click();
  await wait(() => el('stop').hidden);
  if (!restarting) {
    ok(
      writes === 2 && stored().length === 2 && !stored().some((x) => x.endsWith('complete.json')),
      'cancel mid-write',
    );
    ok(!el('scan').disabled && !el('agree').checked, 'unlocked');
  } else {
    ok(
      writes === 6 && stored().length === 8 && el('migration').querySelector('progress').position === 1,
      'resume and verify',
    );
    await el('commit').onclick();
    ok(writes === 6 && el('migration').querySelector('progress').position === 1, 'verify without writes');
    await open();
    ok(!el('commit').hidden && el('agree').closest('label').hidden, 'completed batch recognized');
    const body = stored().find((x) => x.endsWith('.md'));
    localStorage.setItem(body, 'tampered');
    await el('commit').onclick();
    ok(
      !/通过|verified/i.test(el('migration').querySelector('strong').textContent) &&
        el('migration').querySelector('progress').hidden &&
        localStorage.getItem(body) === 'tampered' &&
        writes === 6,
      'reject corrupt result',
    );
  }
  return results;
}
