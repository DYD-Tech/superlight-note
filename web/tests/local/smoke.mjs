import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { strict as assert } from 'node:assert';
import { unzipSync, strFromU8 } from 'fflate';
const { chromium } = await import(
  process.env.PW_CORE ? pathToFileURL(process.env.PW_CORE) : 'playwright-core'
);
const root = resolve(process.argv[2] || 'dist');
const server = createServer(async (req, res) => {
  try {
    const p = new URL(req.url, 'http://localhost').pathname;
    const file = resolve(root, '.' + p + (p.endsWith('/') ? 'index.html' : ''));
    if (!file.startsWith(root + sep)) throw Error();
    const body = await readFile(file);
    res.setHeader(
      'Content-Type',
      { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }[extname(file)] ||
        'text/html; charset=utf-8',
    );
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end();
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = 'http://127.0.0.1:' + server.address().port;
const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });
const ctx = await browser.newContext();
let page = await ctx.newPage();
page.setDefaultTimeout(6000);
const external = [];
page.on('request', (r) => {
  if (/^https?:/.test(r.url()) && !r.url().startsWith(origin + '/')) external.push(new URL(r.url()).host);
});
page.on('pageerror', (e) => console.error(e.message));
const q = (s) => page.locator(s);
async function menu(label) {
  await q('#sidebar .who').click();
  await q('.local-menu').getByText(label, { exact: true }).click();
}
async function files() {
  return page.evaluate(async () => {
    const dir = await (
      await navigator.storage.getDirectory()
    ).getDirectoryHandle('superlight-local-notes-v1');
    const data = {};
    for await (const h of dir.values())
      if (h.kind === 'file' && h.name.endsWith('.md')) data[h.name] = await (await h.getFile()).text();
    return data;
  });
}
async function waitText(t) {
  for (let i = 0; i < 45; i++) {
    if (Object.values(await files()).some((v) => v.includes(t))) return;
    await page.waitForTimeout(100);
  }
  throw Error('missing ' + t + JSON.stringify(await files()));
}
async function download(label) {
  const wait = page.waitForEvent('download');
  await menu(label);
  return readFile(await (await wait).path());
}
try {
  await page.goto(origin + '/en/');
  await q('a[href*="local=1"]').first().click();
  await q('#new-note').click();
  await q('#tree')
    .getByText(/Untitled/)
    .first()
    .waitFor();
  await page.keyboard.insertText('Synthetic');
  await waitText('Synthetic');
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  assert.equal((await download('Export note')).toString(), Object.values(await files())[0]);
  console.log('OPFS create, edit, export OK');
  await ctx.setOffline(true);
  await page.reload();
  await q('#tree')
    .getByText(/Synthetic/)
    .first()
    .waitFor();
  await q('.cm-content').first().click();
  await page.keyboard.press('Control+End');
  await page.keyboard.insertText(' Offline');
  await waitText('Offline');
  const chooser = page.waitForEvent('filechooser');
  await menu('Import Markdown');
  await (
    await chooser
  ).setFiles(
    ['# Imported', '# Duplicate'].map((t) => ({
      name: 'sample.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from(t),
    })),
  );
  await q('#ask-dialog[open]').waitFor();
  await page.keyboard.press('Escape');
  assert.equal((await files())['sample.md'], '# Imported');
  const archive = unzipSync(await download('Export all (.zip)'));
  for (const [k, v] of Object.entries(await files())) assert.equal(strFromU8(archive[k]), v);
  console.log('offline reload, edit, duplicate import and ZIP OK');
  await page.evaluate(() => {
    window.showDirectoryPicker = async () => {
      throw new DOMException('Cancel', 'AbortError');
    };
  });
  await menu('Open folder');
  await page.evaluate(() => {
    window.showDirectoryPicker = async () => {
      const dir = await (
        await navigator.storage.getDirectory()
      ).getDirectoryHandle('fixture', { create: true });
      const sub = await dir.getDirectoryHandle('child', { create: true });
      for (const name of ['demo.md', 'ignore.txt']) {
        const w = await (await sub.getFileHandle(name, { create: true })).createWritable();
        await w.write('# External\r\nBody');
        await w.close();
      }
      return dir;
    };
  });
  await menu('Open folder');
  await q('#tree').getByText('child', { exact: true }).first().click();
  await q('#tree').getByText('demo', { exact: true }).first().click();
  assert.ok(!(await q('#tree').innerText()).includes('ignore'));
  await q('.cm-content').first().click();
  await page.keyboard.press('Control+End');
  await page.keyboard.insertText(' Folder');
  await page.waitForFunction(async () => {
    const file = await (
      await (
        await (await navigator.storage.getDirectory()).getDirectoryHandle('fixture')
      ).getDirectoryHandle('child')
    ).getFileHandle('demo.md');
    return (await (await file.getFile()).text()).includes('\r\nBody Folder');
  });
  await page.evaluate(() => {
    const orig = FileSystemDirectoryHandle.prototype.getFileHandle;
    FileSystemDirectoryHandle.prototype.getFileHandle = async function (name, ...args) {
      if (name === 'demo.md') throw new DOMException('Access revoked', 'NotAllowedError');
      return orig.call(this, name, ...args);
    };
    window.restorePermission = () => (FileSystemDirectoryHandle.prototype.getFileHandle = orig);
  });
  await q('.cm-content').first().click();
  await page.keyboard.insertText('revoked');
  await q('#save-status[data-kind=error]').waitFor();
  assert.ok((await download('Export note')).toString().includes('revoked'));
  await page.evaluate(() => window.restorePermission());
  await page.keyboard.press('Control+s');
  await q('#save-status[data-kind=ok]').waitFor();
  await menu('Back to local notes');
  await q('#tree').getByText('sample', { exact: true }).first().click();
  await page.evaluate(async () => {
    const d = await (
      await navigator.storage.getDirectory()
    ).getDirectoryHandle('superlight-local-notes-v1');
    const w = await (await d.getFileHandle('sample.md')).createWritable();
    await w.write('# Other writer');
    await w.close();
  });
  await q('.cm-content').first().click();
  await page.keyboard.insertText('draft');
  await q('#conflict-reload').waitFor();
  assert.equal((await files())['sample.md'], '# Other writer');
  assert.ok((await download('Export note')).toString().includes('draft'));
  assert.equal(await q('#conflict-overwrite').isVisible(), false);
  await page.keyboard.insertText(' latest');
  await page.getByRole('button',{name:'Keep current conflict draft'}).click();
  const currentHistory=page.getByRole('dialog').filter({has:page.getByText('Local history and recovery',{exact:true})});
  const currentDownload=page.waitForEvent('download');
  await currentHistory.getByRole('button',{name:'Export snapshot'}).click();
  assert.ok((await readFile(await (await currentDownload).path())).toString().includes('latest'));
  await currentHistory.getByRole('button',{name:'Close',exact:true}).click();
  assert.equal((await files())['sample.md'], '# Other writer');
  const narrow = await ctx.newPage();
  await narrow.setViewportSize({ width: 375, height: 760 });
  await narrow.goto(origin + '/app/?local=1&lang=zh');
  narrow.setDefaultTimeout(5000);
  const mobileFile = narrow.waitForEvent('download');
  await narrow.locator('.local-export').click();
  assert.equal((await readFile(await (await mobileFile).path())).toString(), '# Other writer');
  await narrow.locator('#nav-back').click();
  await narrow.locator('#nav-mobile .who').click();
  await narrow.locator('.local-menu').getByText('导入 Markdown').waitFor();
  assert.ok(
    await narrow.locator('.local-menu').evaluate((el) => el.getBoundingClientRect().right <= innerWidth),
  );
  await narrow.close();
  // Simulate process loss without a graceful unload. Previously committed draft must survive.
  const old = await files();
  const gone = page.waitForEvent('crash');
  void (await ctx.newCDPSession(page)).send('Page.crash').catch(() => {});
  await gone;
  await page.close();
  page = await ctx.newPage();
  page.setDefaultTimeout(6000);
  await page.goto(origin + '/app/?local=1&lang=en');
  await q('#ask-dialog[open]').waitFor();
  await q('#ask-ok').click();
  await waitText('draft');
  const recovered = await files();
  assert.equal(recovered['sample.md'], old['sample.md']);
  assert.equal(Object.keys(recovered).filter((k) => k.startsWith('Recovered-')).length, 1);
  await q('#tree').getByText('sample', { exact: true }).first().click();
  for (const failure of ['NotAllowedError', 'QuotaExceededError']) {
    await page.evaluate((name) => {
      const proto = FileSystemFileHandle.prototype;
      const orig = proto.createWritable;
      proto.createWritable = async function (...args) {
        if (this.name === 'sample.md') throw new DOMException(name, name);
        return orig.apply(this, args);
      };
      window.restoreWriter = () => (proto.createWritable = orig);
    }, failure);
    await q('.cm-content').first().click();
    await page.keyboard.insertText(failure);
    await q('#save-status[data-kind=error]').waitFor();
    assert.ok((await download('Export note')).toString().includes(failure));
    assert.equal((await files())['sample.md'], old['sample.md']);
    await page.evaluate(() => window.restoreWriter());
    await page.keyboard.press('Control+s');
    await q('#save-status[data-kind=ok]').waitFor();
    await waitText(failure);
    old['sample.md'] = (await files())['sample.md'];
  }
  // Crash with an ordinary edit while its file commit is still blocked.
  await page.evaluate(() => {
    FileSystemFileHandle.prototype.createWritable = () => new Promise(() => {});
  });
  await q('.cm-content').first().click();
  await page.keyboard.insertText('Uncommitted');
  await page.waitForFunction(async () => {
    const db = await new Promise((ok) => {
      const r = indexedDB.open('sl-local-recovery-v1');
      r.onsuccess = () => ok(r.result);
    });
    const rows = await new Promise((ok) => {
      const r = db.transaction('entries').objectStore('entries').getAll();
      r.onsuccess = () => ok(r.result);
    });
    db.close();
    return rows.some((row) => row.text.includes('Uncommitted'));
  });
  const crashed = page.waitForEvent('crash');
  void (await ctx.newCDPSession(page)).send('Page.crash').catch(() => {});
  await crashed;
  await page.close();
  page = await ctx.newPage();
  page.setDefaultTimeout(6000);
  await page.goto(origin + '/app/?local=1&lang=en');
  await q('#ask-dialog[open]').waitFor();
  await page.keyboard.press('Escape');
  await menu('Recover draft');
  await q('#ask-ok').click();
  await waitText('Uncommitted');
  assert.equal((await files())['sample.md'], old['sample.md']);
  await menu('Local history and recovery');
  const history=page.getByRole('dialog').filter({has:page.getByText('Local history and recovery',{exact:true})});
  const saved=history.getByRole('combobox');
  await saved.locator('option').first().waitFor({state:'attached'});
  const options=await saved.locator('option').allTextContents();
  const conflictIndex=options.findIndex(v=>v.includes('sample.md')&&v.includes('Conflict draft'));
  assert.notEqual(conflictIndex,-1);
  await saved.selectOption({index:conflictIndex});
  const savedFile=page.waitForEvent('download');
  await history.getByRole('button',{name:'Export snapshot'}).click();
  assert.ok((await readFile(await (await savedFile).path())).toString().includes('draft'));
  await history.getByRole('button',{name:'Restore as local copy'}).click();
  await history.getByText(/^Copy: Recovered-history-/).waitFor();
  assert.equal((await files())['sample.md'],old['sample.md']);
  await history.getByRole('button',{name:'Close',exact:true}).click();
  console.log('compiled app: offline history menu, saved conflict, separate export and restore OK');
  console.log('recovery, permissions, quota, export and retry OK');
  console.log('narrow offline editor, export and menu OK');
  await ctx.setOffline(false);
  const trial = await ctx.newPage();
  await trial.goto(origin + '/app/?try=1');
  await trial.locator('#app:not([hidden])').waitFor();
  assert.equal(await trial.locator('html[data-local]').count(), 0);
  await trial.close();
  assert.deepEqual(external, []);
  console.log('cancel, nested folder, CRLF, external change protection and draft export OK');
} catch (e) {
  console.error((await q('body').innerText()).slice(0, 450));
  throw e;
} finally {
  await browser.close();
  server.close();
}
