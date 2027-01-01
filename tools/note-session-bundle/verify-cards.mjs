import { build } from 'esbuild';
import { readFileSync, writeFileSync, readdirSync, mkdirSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const browser = process.argv[2];
assert(browser, 'Pass the browser executable path');
const web = fileURLToPath(new URL('../../web/', import.meta.url));
const tmp = fileURLToPath(new URL('./tmp/', import.meta.url));
mkdirSync(tmp, { recursive: true });
const dir = mkdtempSync(join(tmp, 'cards-'));
const assets = join(web, 'dist/assets');
const css = readdirSync(assets).filter(f => /^index-.*\.css$/.test(f));
assert.equal(css.length, 1, 'Build the web app first');
const dialogs = readFileSync(join(web, 'app/index.html'), 'utf8').match(/<dialog\b[\s\S]*?<\/dialog>/g).join('');
const { outputFiles } = await build({
  stdin: {
    contents: `export {mountDialogs} from './dialogs';
      export {mountWebFooters} from './account-chrome';
      export {createFmtBar} from './fmt-bar';
      export {mountWebAuth} from './web-auth';`,
    resolveDir: join(web, 'src'),
  },
  bundle: true, globalName: 'fixture', write: false, outdir: dir,
  loader: { '.html': 'text' },
  plugins: [{name: 'offline', setup(b) {
    b.onLoad({filter: /puter\.ts$/}, () => ({contents: "export async function loadPuter(){throw Error('offline')}"}));
  }}],
});

async function check() {
  const q = x => document.querySelector(x);
  const mobile = innerWidth < 800;
  const standard = mobile ? 270 : 380;
  const expect = (pass, message) => { if (!pass) throw Error(message); };
  const key = (name, shiftKey = false) => {
    const event = new KeyboardEvent('keydown', { key: name, shiftKey, bubbles: true, cancelable: true });
    document.activeElement.dispatchEvent(event);
    return event.defaultPrevented;
  };
  function card(selector, width) {
    const p = q(selector), s = getComputedStyle(p);
    expect(p.offsetWidth && s.borderRadius === '16px' && s.boxShadow !== 'none', selector);
    if (width) expect(p.offsetWidth === width, selector + ' width ' + p.offsetWidth);
  }
  q('#app').className = mobile ? 'shell-mobile' : 'shell-desktop';
  const session = {saveNow: async () => false, snapshot: () => ({statusText: 'failed'})};
  const d = fixture.mountDialogs(session);
  d.newFolder();
  card('#new-folder-dialog', standard);
  q('#new-folder-cancel').click();
  d.rename('test', 'note', async () => ({ok:false, message:'duplicate'}));
  card('#rename-dialog', standard);
  const bounds = selector => q('#rename-dialog ' + selector).getBoundingClientRect();
  const title = bounds('h2'), input = bounds('input'), bar = bounds('.note-dialog-actions');
  const top = title.top - bounds('.note-dialog-body').top;
  expect(top === 12 && input.top - title.bottom === top, 'balanced title line');
  expect(bar.top - input.bottom === (mobile ? 16 : 17), 'field to action divider');
  expect(input.height === (mobile ? 44 : 42), 'field height');
  q('#rename-form').requestSubmit();
  await Promise.resolve();
  expect(q('#rename-error').textContent === 'duplicate', 'rename error');
  q('#rename-cancel').click();
  d.confirmLeaveEditor(() => {});
  card('#leave-editor-dialog', mobile ? Math.min(innerWidth - 48, 400) : 440);
  const buttons = [...q('#leave-editor-dialog').querySelectorAll('button')];
  expect(buttons.map(b => b.id.split('-').pop()).join() === 'discard,cancel,save'
    && buttons.every(b => b.offsetTop === buttons[0].offsetTop), 'three actions');
  q('#leave-editor-save').click();
  await Promise.resolve();
  expect(!q('#leave-editor-error').hidden, 'save error');
  q('#leave-editor-cancel').click();
  d.ask('title', 'message', 'delete', () => {}, true);
  card('#ask-dialog', standard);
  expect(q('#ask-ok').classList.contains('danger'), 'delete action');
  q('#ask-cancel').click();
  const auth = fixture.mountWebAuth(async () => {});
  const footer = fixture.mountWebFooters([q('#foot')], session, auth.show, document.body);
  const trigger = q('.who');
  trigger.focus();
  trigger.click();
  card('#sign-in-dialog', standard);
  expect(document.activeElement === q('#sign-in-cancel'), 'login initial safe focus');
  expect(key('Tab', true) && document.activeElement === q('#sign-in-cancel'), 'login busy focus loop');
  await Promise.resolve();
  await Promise.resolve();
  q('#sign-in-confirm').focus();
  expect(key('Tab') && document.activeElement === q('#sign-in-cancel'), 'login forward focus loop');
  q('#sign-in-cancel').focus();
  expect(key('Tab', true) && document.activeElement === q('#sign-in-confirm'), 'login backward focus loop');
  q('#sign-in-dialog').close();
  expect(document.activeElement === trigger, 'login trigger restored');
  footer.showAccount({}, true);
  for (const btn of ['.who', '.lang-trigger']) {
    q(btn).focus();
    expect(key('ArrowDown'), 'keyboard open ' + btn);
    card('.tree-menu', 242);
    const items = [...q('.tree-menu').querySelectorAll('button')];
    expect(document.activeElement === items[0], 'menu first focus');
    expect(items.every(item => item.tabIndex === -1), 'menu composite tab order');
    expect(key('End') && document.activeElement === items.at(-1), 'menu End');
    expect(key('Home') && document.activeElement === items[0], 'menu Home');
    expect(key('Escape') && !q('.tree-menu') && document.activeElement === q(btn), 'menu Escape restores anchor');
    q(btn).click();
    card('.tree-menu', 242);
    expect(getComputedStyle(q('.tree-menu')).paddingLeft === '6px', 'menu inset');
    expect(q('.tree-menu button').offsetHeight === 36, 'menu row height');
    q(btn).click();
    expect(!q('.tree-menu'), 'toggle ' + btn);
  }
  fixture.createFmtBar(q('#bar'), () => {}, {}).setEnabled(true);
  const row = [...q('#bar').querySelectorAll('.fmt-row button, .fmt-more')].filter(b => !b.hidden && !b.disabled);
  expect(row.filter(b => b.tabIndex === 0).length === 1, 'toolbar single tab stop');
  row[0].focus();
  expect(key('ArrowRight') && document.activeElement === row[1], 'toolbar keyboard navigation');
  if (mobile) {
    expect(!q('.fmt-more').hidden, 'format overflow trigger');
    q('.fmt-more').click();
    card('.fmt-menu');
    q('.fmt-more').click();
    expect(q('.fmt-menu').hidden, 'format toggle');
  }
}
const page = join(dir, 'cards.html');
writeFileSync(page, `<!doctype html><meta charset="utf-8"><style>${readFileSync(join(assets, css[0]),'utf8')}</style>
<body>${dialogs}<div id="app"></div><div id="foot"></div><div id="bar" class="fmt-bar"></div>
<pre id="result"></pre><script>${outputFiles.find(f => f.path.endsWith('.js')).text}
(${check})().then(()=>document.querySelector('#result').textContent='PASS',
  e=>document.querySelector('#result').textContent=e.message)</script>`);
for (const width of [1100, 360]) {
  const html = execFileSync(browser, ['--headless','--disable-gpu','--no-first-run',
    '--user-data-dir='+join(dir,'profile'), '--window-size='+width+',880',
    '--virtual-time-budget=2000','--dump-dom',page], {encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']});
  assert.equal(html.match(/<pre id="result">([^<]*)/i)?.[1], 'PASS');
  console.log('PASS note cards', width);
}
