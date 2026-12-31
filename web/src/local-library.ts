import { protectDrafts } from './local-drafts';
import { remember } from './note-sync/local-history';
import './local.css';
import { LocalVault, picker, tr, decode } from './local-vault';
import './auto-sync.js';
import { LAST_NOTE_KEY, type NotesSession } from './notes-session';
import { entryName, validateEntryName } from './note-name';
import type { Dialogs } from './dialogs';
import { errorText } from './error-text';
import { getLocale, onLocaleChange } from './i18n';

export type LibraryMenu = { label: () => string; tip: () => string; items: () => [string, () => void][]; sync:()=>void };
function download(name: string, blob: Blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
async function archive(vault: LocalVault) {
  const { Zip, ZipPassThrough } = await import('fflate');
  const chunks: BlobPart[] = [];
  const zip = new Zip((err, data) => {
    if (err) throw err;
    chunks.push(data.slice().buffer);
  });
  const items = await vault.list();
  if (!items.length) throw new Error(tr('笔记库为空', 'Library is empty'));
  for (const item of items) {
    if (/[\\:]/.test(item.rel))
      throw new Error(tr('文件名不能安全导出：', 'Unsafe archive path: ') + item.rel);
    const entry = new ZipPassThrough(item.rel + (item.isDir ? '/' : ''));
    zip.add(entry);
    entry.push(
      item.isDir ? new Uint8Array() : new TextEncoder().encode((await vault.readEntry(item.rel)).raw),
      true,
    );
  }
  zip.end();
  download('notes.zip', new Blob(chunks, { type: 'application/zip' }));
}
export async function localLibrary(
  session: NotesSession,
  dialogs: Dialogs,
  repaint: () => void,
): Promise<LibraryMenu> {
  let vault = await LocalVault.device();
  const app = document.getElementById('app')!;
  let busy = false;
  let automatic:ReturnType<typeof window.slNoteAuto.start>|undefined;
  function notify(text: string) {
    dialogs.ask(tr('本地笔记', 'Local notes'), text, tr('关闭', 'Close'), () => {});
  }
  function run(work: () => Promise<void>) {
    if (busy) return;
    busy = true;
    automatic?.stop();
    void work()
      .catch((e) => {
        if (e?.name === 'AbortError') return;
        notify(
          e?.name === 'NotAllowedError'
            ? tr(
                '没有读写权限。请重新打开文件夹，或导出当前笔记。',
                'Access denied. Reopen the folder or export this note.',
              )
            : errorText(e),
        );
      })
      .finally(() => {
        busy = false;
        automatic?.wake();
        app.inert = false;
      });
  }
  async function ready() {
    if (session.leaveEditorAction() !== 'leave' && !(await session.saveNow()))
      throw new Error(tr('请先保存或导出当前修改。', 'Save or export your changes first.'));
  }
  async function enter(next: LocalVault) {
    app.inert = true;
    try {
      await ready();
      const items = await next.list();
      if (session.leaveEditorAction() !== 'leave' || session.snapshot().syncState === 'running')
        throw new Error(tr('请等待当前操作完成。', 'Wait for the current operation.'));
      vault = next;
      session.enterLibrary(vault, items);
      repaint();
      if (!vault.external) {
        let last: string | null = null;
        try {
          last = localStorage.getItem(LAST_NOTE_KEY + '.device');
        } catch {}
        if (last && items.some((i) => i.rel === last && !i.isDir)) await session.open(last);
      }
    } finally {
      app.inert = false;
    }
  }
  function exportNote() {
    const current = session.currentMarkdown;
    if (!current) return;
    download(
      entryName(current.rel),
      new Blob([!current.dirty && current.raw !== undefined ? current.raw : current.text], {
        type: 'text/markdown;charset=utf-8',
      }),
    );
  }
  const quickExport = document.createElement('button');
  quickExport.type = 'button';
  quickExport.className = 'web-doc-sign-in local-export';
  const chip = document.createElement('span');
  chip.className = 'web-doc-sign-in-chip';
  quickExport.append(chip);
  quickExport.onclick = exportNote;
  document.getElementById('editor-actions')!.append(quickExport);
  session.subscribe(() => {
    const state = session.snapshot();
    quickExport.hidden = !state.currentRel || state.conflict;
  }, 'doc');
  const rescue = document.createElement('button');
  rescue.type = 'button';
  rescue.className = 'ghost';
  rescue.onclick = exportNote;
  const warning = document.querySelector<HTMLElement>('#conflict span')!;
  warning.removeAttribute('data-i18n');
  const keep = document.createElement('button');
  keep.type = 'button';
  keep.className = 'ghost';
  keep.onclick = () => run(async () => {
    const current = session.currentMarkdown;
    if (vault.external || !session.snapshot().conflict || !current?.dirty) return;
    // Take the editor's current draft, even if it changed after the first failed save.
    const id = await remember(current.rel, 'conflict', current.text);
    const {showHistory} = await import('./local-history-panel');
    await showHistory(download, async () => {
      if (!vault.external && session.leaveEditorAction() === 'leave') await session.sync();
    }, id);
  });
  document.getElementById('conflict')!.append(rescue, keep);
  const updateKeep = () => {
    keep.hidden = vault.external || !session.snapshot().conflict || !session.currentMarkdown?.dirty;
  };
  updateKeep();
  session.subscribe(updateKeep, 'doc');
  function labels() {
    warning.textContent = tr(
      '原文件有变化。重新加载会放弃当前修改。',
      'File changed. Reload discards your edits.',
    );
    chip.textContent = rescue.textContent = tr('导出', 'Export');
    keep.textContent = tr('保留当前冲突稿','Keep current conflict draft');
  }
  labels();
  onLocaleChange(labels);
  await enter(vault);
  const recover = await protectDrafts(session, dialogs, () => vault, download).catch(() => null);
  if (recover)
    await recover().catch(() => notify(tr('暂时无法读取恢复草稿。', 'Could not read recovery drafts.')));
  else
    notify(
      tr('无法启用崩溃恢复。请及时导出修改。', 'Crash recovery unavailable. Export changes regularly.'),
    );
  automatic=window.slNoteAuto.start(
    ()=>!busy&&!vault.external&&!session.snapshot().dirty&&!session.snapshot().conflict&&session.snapshot().syncState!=='running',
    async(config,signal,valid)=>{
      const channel=typeof BroadcastChannel==='undefined'?null:new BroadcastChannel('sl-device-sync-revoke');
      if(channel)channel.onmessage=()=>automatic?.stop();
      try{
        const {background}=await import('./note-sync/background');
        return await background(config,signal,valid,pulls=>setTimeout(async()=>{
          if(!valid())return;
          const rel=session.snapshot().currentRel;
          const current=session.currentMarkdown;
          if(rel&&pulls.includes(rel)&&current&&!current.dirty){
            const entry=await vault.readEntry(rel).catch(()=>null);
            if(entry&&valid()&&session.snapshot().currentRel===rel&&entry.raw!==current.raw)await session.reloadCurrent();
          }
          if(valid())void session.sync();
        },0));
      }finally{channel?.close()}
    });
  window.addEventListener('sl-device-saved',()=>automatic?.edit());
  function importFiles() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.md';
    input.multiple = true;
    input.onchange = () =>
      run(async () => {
        const files = Array.from(input.files ?? []);
        if (!files.length) return;
        app.inert = true;
        const failed: string[] = [];
        let count = 0;
        for (const file of files) {
          try {
            if (!/\.md$/i.test(file.name) || validateEntryName(file.name, 'note'))
              throw Error(tr('文件名无效', 'Invalid name'));
            await vault.create(file.name, decode(new Uint8Array(await file.arrayBuffer())));
            count++;
          } catch (e) {
            const msg = errorText(e);
            failed.push(
              file.name +
                ' · ' +
                (msg.includes('item_with_same_name_exists') ? tr('已有同名文件', 'Already exists') : msg),
            );
          }
        }
        await session.sync();
        notify(
          [
            tr(
              '已导入 ' + count + ' / ' + files.length + ' 篇。',
              'Imported ' + count + ' of ' + files.length + '.',
            ),
            ...failed.slice(0, 4),
          ].join('\n'),
        );
      });
    input.click();
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && session.snapshot().dirty && session.leaveEditorAction() === 'confirm')
      void session.saveNow();
  });
  const openSync=()=>window.open('/sync/?lang=' + getLocale() + (vault.external ? '' : '&local=device'), '_blank', 'noopener,noreferrer');
  return {
    sync:openSync,
    label: () => (vault.external ? vault.root.name : tr('本地笔记', 'Local notes')),
    tip: () =>
      vault.external
        ? tr(
            '直接修改所选文件夹中的文件。刷新网页后需重新选择文件夹。',
            'Edits change files in this folder. Reopen it after reloading.',
          )
        : tr(
            '仅存于此浏览器。清除网站数据会删除笔记，请定期导出。',
            'Stored only in this browser. Export before clearing site data.',
          ) +
          ' ' +
          (navigator.serviceWorker?.controller
            ? tr('可离线打开。', 'Available offline.')
            : tr('离线启动尚未就绪。', 'Offline launch not ready.')),
    items: () => {
      const entries: [string, () => void][] = [];
      entries.push([tr('笔记同步', 'Note sync'), openSync]);
      if (vault.external)
        entries.push([
          tr('返回本地笔记', 'Back to local notes'),
          () => run(async () => enter(await LocalVault.device())),
        ]);
      if (!vault.external) entries.push([tr('本机历史与恢复','Local history and recovery'), () => run(async()=>{
        const {showHistory}=await import('./local-history-panel');
        await showHistory(download,async()=>{if(!vault.external)await session.sync()});
      })]);
      if (recover) entries.push([tr('恢复草稿', 'Recover draft'), () => run(() => recover(true))]);
      const choose = picker();
      if (choose)
        entries.push([
          tr('打开本地文件夹', 'Open folder'),
          () => run(async () => enter(new LocalVault(await choose(), true))),
        ]);
      entries.push([tr('导入 Markdown', 'Import Markdown'), importFiles]);
      if (session.snapshot().currentRel) entries.push([tr('导出当前笔记', 'Export note'), exportNote]);
      entries.push([
        tr('导出全部笔记 (.zip)', 'Export all (.zip)'),
        () =>
          run(async () => {
            app.inert = true;
            await ready();
            await archive(vault);
          }),
      ]);
      entries.push([
        tr('刷新列表', 'Refresh list'),
        () =>
          run(async () => {
            await session.sync();
            if (session.syncErrorCause()) notify(session.syncErrorCause());
          }),
      ]);
      entries.push([
        tr('打开 Puter 笔记', 'Open Puter notes'),
        () =>
          run(async () => {
            await ready();
            location.assign('/app/?signin=1&lang=' + getLocale());
          }),
      ]);
      return entries;
    },
  };
}
