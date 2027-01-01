import { byId } from './dom';
import { containDialogTab } from './dialog-focus';
import { t } from './i18n';
import type { NotesSession } from './notes-session';

export interface Dialogs {
  confirmLeaveEditor(action: () => void): void;
  newNote(dir?: string): void;
  newFolder(dir?: string): void;
  rename(
    currentName: string,
    kind: 'note' | 'folder',
    submit: (name: string) => Promise<{ ok: true } | { ok: false; message: string }>,
  ): void;
  ask(title: string, text: string, confirmLabel: string, action: () => void, danger?: boolean): void;
}

export function mountDialogs(session: NotesSession): Dialogs {
  let askAction: (() => void) | null = null;
  const leaveDialog = byId<HTMLDialogElement>('leave-editor-dialog');
  const leaveError = byId('leave-editor-error');
  const leaveSave = byId<HTMLButtonElement>('leave-editor-save');
  const leaveDiscard = byId<HTMLButtonElement>('leave-editor-discard');
  let afterLeave: (() => void) | null = null;
  let folderDir = '';
  let renameSubmit: ((name: string) => Promise<{ ok: true } | { ok: false; message: string }>) | null =
    null;

  for (const id of ['leave-editor-dialog', 'ask-dialog', 'new-folder-dialog', 'rename-dialog']) {
    const dialog = byId<HTMLDialogElement>(id);
    containDialogTab(dialog);
    let pressedOutside = false;
    const isBackdrop = (event: MouseEvent) => {
      const rect = dialog.getBoundingClientRect();
      return event.target === dialog && (event.clientX < rect.left || event.clientX >= rect.right
        || event.clientY < rect.top || event.clientY >= rect.bottom);
    };
    dialog.addEventListener('pointerdown', (event) => { pressedOutside = isBackdrop(event); });
    dialog.addEventListener('click', (event) => {
      if (pressedOutside && isBackdrop(event)) dialog.close();
      pressedOutside = false;
    });
    dialog.addEventListener('close', () => {
      pressedOutside = false;
      if (id === 'ask-dialog' && !dialog.open) askAction = null;
    });
  }

  function confirmLeaveEditor(action: () => void): void {
    if (leaveDialog.open) return;
    afterLeave = action;
    leaveError.hidden = true;
    leaveDialog.showModal();
  }

  function finishLeave(): void {
    const action = afterLeave;
    leaveDialog.close();
    action?.();
  }

  leaveDialog.addEventListener('close', () => {
    if (!leaveDialog.open) afterLeave = null;
  });
  byId('leave-editor-cancel').addEventListener('click', () => leaveDialog.close());
  leaveDiscard.addEventListener('click', () => {
    if (session.discardEdits()) finishLeave();
  });
  leaveSave.addEventListener('click', async () => {
    const action = afterLeave;
    if (document.activeElement === leaveSave || document.activeElement === leaveDiscard) {
      byId<HTMLButtonElement>('leave-editor-cancel').focus();
    }
    leaveSave.disabled = leaveDiscard.disabled = true;
    const saved = await session.saveNow();
    leaveSave.disabled = leaveDiscard.disabled = false;
    if (!leaveDialog.open || afterLeave !== action) return;
    if (saved) finishLeave();
    else {
      leaveError.textContent = session.snapshot().statusText;
      leaveError.hidden = false;
    }
  });

  function openAsk(title: string, text: string, confirmLabel: string, action: () => void, danger = false): void {
    byId('ask-title').textContent = title;
    const body = byId('ask-text');
    body.textContent = text;
    body.hidden = !text;
    const confirm = byId('ask-ok');
    confirm.textContent = confirmLabel;
    confirm.classList.toggle('danger', danger);
    askAction = action;
    byId<HTMLDialogElement>('ask-dialog').showModal();
  }

  function closeAsk(): void {
    byId<HTMLDialogElement>('ask-dialog').close();
    askAction = null;
  }

  let creatingNote = false;

  async function openNewNote(dir = ''): Promise<void> {
    if (creatingNote) return;
    creatingNote = true;
    try {
      const result = await session.createNote(dir);
      if (!result.ok) openAsk(t('newNote'), result.message, t('close'), () => {});
    } finally {
      creatingNote = false;
    }
  }

  function openNewFolder(dir = ''): void {
    folderDir = dir;
    const dialog = byId<HTMLDialogElement>('new-folder-dialog');
    const input = byId<HTMLInputElement>('new-folder-name');
    const error = byId('new-folder-error');
    input.value = '';
    error.textContent = '';
    input.removeAttribute('aria-invalid');
    delete error.dataset.kind;
    dialog.showModal();
    input.focus();
  }

  byId('new-folder-cancel').addEventListener('click', () => {
    byId<HTMLDialogElement>('new-folder-dialog').close();
  });
  byId('new-folder-form').addEventListener('submit', (event) => {
    event.preventDefault();
    void submitNewFolder();
  });
  byId('rename-cancel').addEventListener('click', () => {
    byId<HTMLDialogElement>('rename-dialog').close();
  });
  byId('rename-form').addEventListener('submit', (event) => {
    event.preventDefault();
    void submitRename();
  });
  byId('ask-cancel').addEventListener('click', closeAsk);
  byId('ask-ok').addEventListener('click', () => {
    const action = askAction;
    closeAsk();
    if (action) action();
  });

  async function submitNewFolder(): Promise<void> {
    const error = byId('new-folder-error');
    const input = byId<HTMLInputElement>('new-folder-name');
    const name = input.value;
    input.removeAttribute('aria-invalid');
    error.dataset.kind = 'error';
    const result = await session.createFolder(name, folderDir);
    if (!result.ok) {
      input.setAttribute('aria-invalid', 'true');
      error.textContent = result.message;
      return;
    }
    error.textContent = '';
    byId<HTMLDialogElement>('new-folder-dialog').close();
  }

  function openRename(
    currentName: string,
    kind: 'note' | 'folder',
    submit: (name: string) => Promise<{ ok: true } | { ok: false; message: string }>,
  ): void {
    renameSubmit = submit;
    byId('rename-title').textContent = kind === 'note' ? t('renameNote') : t('renameFolder');
    const input = byId<HTMLInputElement>('rename-name');
    const error = byId('rename-error');
    input.value = currentName;
    input.placeholder = kind === 'note' ? t('noteName') : t('folderName');
    error.textContent = '';
    input.removeAttribute('aria-invalid');
    delete error.dataset.kind;
    byId<HTMLDialogElement>('rename-dialog').showModal();
    input.focus();
    input.select();
  }

  async function submitRename(): Promise<void> {
    const error = byId('rename-error');
    const input = byId<HTMLInputElement>('rename-name');
    const name = input.value;
    input.removeAttribute('aria-invalid');
    error.dataset.kind = 'error';
    const submit = renameSubmit;
    if (!submit) return;
    const result = await submit(name);
    if (!result.ok) {
      input.setAttribute('aria-invalid', 'true');
      error.textContent = result.message;
      return;
    }
    error.textContent = '';
    byId<HTMLDialogElement>('rename-dialog').close();
  }

  return {
    newNote: openNewNote,
    newFolder: openNewFolder,
    rename: openRename,
    ask: openAsk, confirmLeaveEditor,
  };
}
