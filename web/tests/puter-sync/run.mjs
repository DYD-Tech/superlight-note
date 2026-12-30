// Run from Node. All assets are local. No login or remote Puter calls.
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
const binary =
  process.env.NOTE_TEST_BROWSER ||
  join(process.env['ProgramFiles(x86)'] || '', 'Microsoft/Edge/Application/msedge.exe');
const root = await mkdtemp(join(tmpdir(), 'note-sync-'));
const url = pathToFileURL(join(root, 'test.html')).href;
const marker = join(root, 'DevToolsActivePort');
async function test(phase) {
  await rm(marker, { force: true });
  const child = spawn(
    binary,
    [
      '--headless=new',
      '--user-data-dir=' + root,
      '--no-first-run',
      '--disable-background-networking',
      '--disable-extensions',
      '--remote-debugging-port=0',
      url,
    ],
    { windowsHide: true, stdio: 'ignore' },
  );
  child.on('error', (e) => console.error(e.message));
  let port, ws;
  try {
    for (let i = 0; i < 100; i++) {
      await delay(100);

      port = Number((await readFile(marker, 'utf8').catch(() => '')).split('\n')[0]);
      if (!port) continue;
      const tabs = await fetch('http://127.0.0.1:' + port + '/json')
        .then((r) => r.json())
        .catch(() => []);
      const page = tabs.find((x) => x.type === 'page' && x.url === url);
      if (!page) continue;
      ws = new WebSocket(page.webSocketDebuggerUrl);
      await once(ws, 'open');
      ws.send(
        JSON.stringify({
          id: 3,
          method: 'Runtime.evaluate',
          params: {
            expression:
              'document.readyState === "complete" && !!globalThis.Lab && location.href === ' +
              JSON.stringify(url),
          },
        }),
      );
      const [ready] = await once(ws, 'message', { signal: AbortSignal.timeout(5000) });
      if (!JSON.parse(ready.data).result?.result?.value) {
        ws.close();
        continue;
      }
      if (phase.startsWith('ui-')) {
        const command = async (method, params) => {
          ws.send(JSON.stringify({ id: 4, method, params }));
          const [reply] = await once(ws, 'message', { signal: AbortSignal.timeout(5000) });
          if (JSON.parse(reply.data).error) throw Error('Harness setup failed: ' + method);
        };
        await command('Emulation.setDeviceMetricsOverride', {
          width: phase === 'ui-resume' ? 1100 : 360,
          height: 800,
          deviceScaleFactor: 1,
          mobile: false,
        });
        await command('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: root });
      }
      const expression =
        '(async()=>{while(!globalThis.Lab)await new Promise(r=>setTimeout(r,50));return Lab.verify(' +
        JSON.stringify(phase) +
        ')})()';
      ws.send(
        JSON.stringify({
          id: 1,
          method: 'Runtime.evaluate',
          params: { expression, awaitPromise: true, returnByValue: true },
        }),
      );
      const [event] = await once(ws, 'message', { signal: AbortSignal.timeout(20000) });
      const msg = JSON.parse(event.data);
      const results = msg.result?.result?.value;
      if (!Array.isArray(results))
        throw Error(
          msg.result?.exceptionDetails?.exception?.description || JSON.stringify(msg).slice(0, 500),
        );
      if (phase === 'ui-resume') {
        ws.send(
          JSON.stringify({
            id: 5,
            method: 'Runtime.evaluate',
            params: { expression: 'window.exportDigest', returnByValue: true },
          }),
        );
        const [reply] = await once(ws, 'message', { signal: AbortSignal.timeout(5000) });
        const expected = JSON.parse(reply.data).result.result.value;
        for (let i = 0; i < 50; i++) {
          const zip = (await readdir(root)).find((name) => name.endsWith('.zip'));
          if (zip) {
            if (
              !expected ||
              createHash('sha256')
                .update(await readFile(join(root, zip)))
                .digest('hex') !== expected
            )
              throw Error('ZIP download mismatch');
            results.push('download bytes verified');
            break;
          }
          if (i === 49) throw Error('ZIP was not downloaded');
          await delay(100);
        }
      }
      console.log(phase, results.length, results.join(', '));
      return;
    }
    throw Error('No test tab');
  } finally {
    ws?.close();
    if (port) {
      const version = await fetch('http://127.0.0.1:' + port + '/json/version').then((r) => r.json());
      const end = new WebSocket(version.webSocketDebuggerUrl);
      await once(end, 'open');
      end.send(JSON.stringify({ id: 2, method: 'Browser.close' }));
      await once(end, 'close', { signal: AbortSignal.timeout(8000) });
      await delay(1500);
    }
  }
}
try {
  await build({
    entryPoints: [fileURLToPath(new URL('./verify.mjs', import.meta.url))],
    bundle: true,
    globalName: 'Lab',
    outfile: join(root, 'lab.js'),
  });
  await writeFile(
    join(root, 'test.html'),
    '<!doctype html><meta charset=utf-8><script src="lab.js"></script>',
  );
  await test('start');
  await test('recover');
  await build({
    entryPoints: [fileURLToPath(new URL('./migration.mjs', import.meta.url))],
    bundle: true,
    globalName: 'Lab',
    outfile: join(root, 'lab.js'),
  });
  await test('import-start');
  await test('import-recover');
  const html = await readFile(new URL('../../preview/index.html', import.meta.url), 'utf8');
  await build({
    entryPoints: [fileURLToPath(new URL('./preview-ui.mjs', import.meta.url))],
    bundle: true,
    globalName: 'Lab',
    outfile: join(root, 'lab.js'),
  });
  await writeFile(
    join(root, 'test.html'),
    html.replace(
      /<script type="module".*?<\/script>/,
      '<link rel="stylesheet" href="lab.css"><script src="lab.js"></script>',
    ),
  );
  await test('preview');
  await test('first-sync');
  await test('digest');
  await test('rust-digest');
  await build({
    entryPoints: [fileURLToPath(new URL('./import-ui.mjs', import.meta.url))],
    bundle: true,
    globalName: 'Lab',
    outfile: join(root, 'lab.js'),
  });
  await test('ui-import');
  await test('ui-resume');
} finally {
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
}
