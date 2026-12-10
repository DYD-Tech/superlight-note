import { byId } from './dom';
import { onLocaleChange } from './i18n';
import { loadEditorBundle, type EditorHandle } from './editor';
import { createFmtBar } from './fmt-bar';
import type { NotesSession } from './notes-session';

export interface EditorPage {
  editor: EditorHandle;
}

/** 共用编辑页：顶栏、格式栏、正文、冲突条。不知道侧栏或列表长什么样。 */
export async function mountEditorPage(
  session: NotesSession,
  rename: () => void,
): Promise<EditorPage> {
  const bundle = await loadEditorBundle();
  let fmtBar: ReturnType<typeof createFmtBar> | null = null;
  const editorHost = byId('editor-host');
  const editor = bundle.createEditor(editorHost, {
    doc: '',
    kind: 'markdown',
    lineReordering: true,
    onChange: () => session.onEditorChange(),
    onOpenLink: (target) => session.onOpenLink(target),
    onFormats: (fmt) => fmtBar?.setFormats(fmt),
    onHistory: (state) => fmtBar?.setHistory(state),
  });
  editorHost.addEventListener('click', (event) => {
    if (session.snapshot().currentRel) editor.handleTitleClick(event);
  }, true);
  fmtBar = createFmtBar(byId('fmt-bar'), (kind) => editor.toggleFmt(kind), {
    undo: () => editor.undo(),
    redo: () => editor.redo(),
    rename,
  });
  session.bindEditor(editor, bundle.wikiTargets);

  byId('conflict-reload').addEventListener('click', () => void session.reloadCurrent());
  byId('conflict-overwrite').addEventListener('click', () => void session.saveNow({ force: true }));

  const paint = (): void => {
    const snap = session.snapshot();
    const status = byId('save-status');
    status.textContent = snap.statusText;
    if (snap.statusKind) status.dataset.kind = snap.statusKind;
    else delete status.dataset.kind;
    byId('progress').hidden = snap.statusKind !== 'saving';
    byId('conflict').hidden = !snap.conflict;
    const open = snap.currentRel !== null;
    byId('doc-body').hidden = !open;
    byId('doc-empty').hidden = open;
    fmtBar?.setEnabled(open);
  };

  session.subscribe(paint, 'doc');
  onLocaleChange(() => {
    fmtBar?.refreshLabels();
    paint();
  });
  return { editor };
}
