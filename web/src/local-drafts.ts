import { durable } from './note-sync/durable';
import { LocalVault, tr } from './local-vault';
import type { NotesSession } from './notes-session';
import type { Dialogs } from './dialogs';

type Draft = { id: string; rel: string; text: string; external: boolean; time: number };
const prefix = 'sl-note-draft:';
export async function protectDrafts(
  session: NotesSession,
  dialogs: Dialogs,
  current: () => LocalVault,
  saveFile: (name: string, blob: Blob) => void,
) {
  const db = await durable<Draft>('sl-local-recovery-v1');
  const id = crypto.randomUUID();
  const lock = prefix + id;
  // Each tab owns its own slot until it exits. A recovery never rewrites the source.
  if (navigator.locks) void navigator.locks.request(lock, () => new Promise<void>(() => {}));
  let last: Draft | undefined;
  let generation = 0;
  let warned = false;
  const warn = () => {
    if (warned) return;
    warned = true;
    dialogs.ask(
      tr('无法备份草稿', 'Draft backup unavailable'),
      tr('请勿关闭页面，立即导出当前修改。', 'Export your changes before closing.'),
      tr('导出', 'Export'),
      () => {
        const doc = session.currentMarkdown;
        if (doc) saveFile('draft.md', new Blob([doc.text]));
      },
    );
  };
  // Bound in-flight full-document writes to one per tab. Keep the newest pending edit.
  let flushing = false;
  async function flush() {
    if (flushing) return;
    flushing = true;
    try {
      while (true) {
        const version = generation;
        try {
          if (last) await db.put(id, last);
          else await db.remove(id);
        } catch {
          if (last && generation === version) warn();
        }
        if (generation === version) break;
      }
    } finally {
      flushing = false;
    }
  }
  session.subscribe(() => {
    const note = session.currentMarkdown;
    if (!note?.dirty) {
      if (last) {
        last = undefined;
        generation++;
        warned = false;
        void flush();
      }
      return;
    }
    if (last?.rel === note.rel && last.text === note.text) return;
    const draft = { id, rel: note.rel, text: note.text, external: current().external, time: Date.now() };
    last = draft;
    generation++;
    void flush();
  }, 'doc');

  async function recover(manual = false) {
    const candidates = (await db.all()).filter((d) => d.id !== id).sort((a, b) => b.time - a.time);
    const held = new Set((await navigator.locks?.query())?.held?.map((l) => l.name));
    const draft = candidates.find((d) => !held.has(prefix + d.id));
    if (!draft) {
      if (manual)
        dialogs.ask(
          tr('恢复草稿', 'Recover draft'),
          tr('没有待恢复的草稿。', 'No drafts to recover.'),
          tr('关闭', 'Close'),
          () => {},
        );
      return;
    }
    const name = 'Recovered-' + draft.id + '.md';
    const restore = async () => {
      if (!(await db.get(draft.id))) return;
      try {
        const device = await LocalVault.device();
        // Deterministic destination also covers termination after write but before acknowledgement.
        try {
          await device.create(name, draft.text);
        } catch (e) {
          if ((await device.readEntry(name)).raw !== draft.text) throw e;
        }
        if ((await device.readEntry(name)).raw !== draft.text) throw Error('Readback failed');
        await db.remove(draft.id);
        if (!current().external) {
          await session.sync();
          if (session.leaveEditorAction() === 'leave') await session.open(name);
        }
      } catch {
        dialogs.ask(
          tr('草稿已保留', 'Draft retained'),
          tr('无法创建本地副本。请先导出。', 'Could not create a local copy. Export first.'),
          tr('导出', 'Export'),
          () => saveFile(name, new Blob([draft.text])),
        );
      }
    };
    dialogs.ask(
      tr('恢复未保存的草稿', 'Recover unsaved draft'),
      draft.rel +
        ' · ' +
        new Date(draft.time).toLocaleString() +
        '\n' +
        tr(
          '将另存到本地笔记，原文件保持不变。',
          'Save a separate copy in Local notes. The original stays unchanged.',
        ),
      tr('恢复副本', 'Recover copy'),
      () => {
        void (
          navigator.locks
            ? navigator.locks.request(prefix + draft.id, { ifAvailable: true }, (l) =>
                l ? restore() : undefined,
              )
            : restore()
        ).catch(warn);
      },
    );
  }
  return recover;
}
