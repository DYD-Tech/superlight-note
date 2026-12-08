import { byId } from './dom';
import { t } from './i18n';
import type { NotesSession } from './notes-session';

export interface Dialogs {
  newNote(dir?: string): void;
  newFolder(dir?: string): void;
  rename(
    currentName: string,
    kind: 'note' | 'folder',
    submit: (name: string) => Promise<{ ok: true } | { ok: false; message: string }>,
  ): void;
  ask(title: string, text: string, confirmLabel: string, action: () => void): void;
}

export function mountDialogs(session: NotesSession): Dialogs {
  let askAction: (() => void) | null = null;
  let noteDir = '';
  let folderDir = '';
  let renameSubmit: ((name: string) => Promise<{ ok: true } | { ok: false; message: string }>) | null =
    null;

  function openAsk(title: string, text: string, confirmLabel: string, action: () => void): void {
    byId('ask-title').textContent = title;
    const body = byId('ask-text');
    body.textContent = text;
    body.hidden = !text;
    byId('ask-ok').textContent = confirmLabel;
    askAction = action;
    byId<HTMLDialogElement>('ask-dialog').showModal();
  }

  function closeAsk(): void {
    byId<HTMLDialogElement>('ask-dialog').close();
    askAction = null;
  }

  function openNewNote(dir = ''): void {
    noteDir = dir;
    const dialog = byId<HTMLDialogElement>('new-note-dialog');
    const input = byId<HTMLInputElement>('new-note-name');
    const error = byId('new-note-error');
    input.value = '';
    error.textContent = '';
    delete error.dataset.kind;
    dialog.showModal();
    input.focus();
  }

  function openNewFolder(dir = ''): void {
    folderDir = dir;
    const dialog = byId<HTMLDialogElement>('new-folder-dialog');
    const input = byId<HTMLInputElement>('new-folder-name');
    const error = byId('new-folder-error');
    input.value = '';
    error.textContent = '';
    delete error.dataset.kind;
    dialog.showModal();
    input.focus();
  }

  byId('new-note-cancel').addEventListener('click', () => {
    byId<HTMLDialogElement>('new-note-dialog').close();
  });
  byId('new-note-form').addEventListener('submit', (event) => {
    event.preventDefault();
    void submitNewNote();
  });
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

  async function submitNewNote(): Promise<void> {
    const error = byId('new-note-error');
    const name = byId<HTMLInputElement>('new-note-name').value;
    error.dataset.kind = 'error';
    const result = await session.createNote(name, noteDir);
    if (!result.ok) {
      error.textContent = result.message;
      return;
    }
    error.textContent = '';
    byId<HTMLDialogElement>('new-note-dialog').close();
  }

  async function submitNewFolder(): Promise<void> {
    const error = byId('new-folder-error');
    const name = byId<HTMLInputElement>('new-folder-name').value;
    error.dataset.kind = 'error';
    const result = await session.createFolder(name, folderDir);
    if (!result.ok) {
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
    delete error.dataset.kind;
    byId<HTMLDialogElement>('rename-dialog').showModal();
    input.focus();
    input.select();
  }

  async function submitRename(): Promise<void> {
    const error = byId('rename-error');
    const name = byId<HTMLInputElement>('rename-name').value;
    error.dataset.kind = 'error';
    const submit = renameSubmit;
    if (!submit) return;
    const result = await submit(name);
    if (!result.ok) {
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
    ask: openAsk,
  };
}
