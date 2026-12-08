export type Locale = 'zh' | 'en';

const zh = {
  appName: '极轻笔记',
  collapseSidebar: '收起侧栏',
  collapseSidebarHint: '收起侧栏（Ctrl+\\）',
  expandSidebar: '展开侧栏',
  expandSidebarHint: '展开侧栏（Ctrl+\\）',
  syncNotes: '同步笔记',
  syncing: '正在同步…',
  synced: '已同步',
  syncFailed: '同步失败',
  syncFailedDetail: '同步失败：{error}',
  retry: '重试',
  newFolder: '新建文件夹',
  newNote: '新建笔记',
  select: '多选',
  selectAll: '全选',
  deselectAll: '取消全选',
  delete: '删除',
  searchNotes: '搜索笔记',
  noteList: '笔记列表',
  notes: '笔记',
  currentAccount: '当前账号',
  signOut: '退出',
  diagnostics: '诊断',
  usage: '查看本应用用量',
  usageQuerying: '查询中…',
  language: '语言',
  langZh: '中文',
  langEn: 'English',
  search: '搜索',
  back: '返回',
  close: '退出',
  jumpTo: '返回到',
  enterFolder: '进入',
  format: '格式',
  signedIn: '已登录',
  appId: 'appID：{id}',
  appIdUnknown: '未知',
  usageFailed: '失败：{error}',
  usageNoAppId: '页面没有拿到 puter.appID',
  signOutFailed: '退出失败：{error}',
  boot: '正在打开笔记…',
  loadFailed: '加载失败：{error}',
  previewHint: '临时编辑，不保存',
  signIn: '登录',
  signInWithPuter: '使用 Puter 登录',
  signInHelp: '使用 Puter 账号保存笔记，并在设备之间同步。',
  loginLoading: '正在连接 Puter…',
  loginUnavailable: '暂时连不上 Puter，请重试。',
  signingIn: '请在 Puter 窗口完成登录。',
  signInCanceled: '已取消登录，你可以继续体验。',
  signInBlocked: '浏览器拦截了登录窗口。允许弹出窗口后重试。',
  signInFailed: '未能登录，请重试。',
  openingLibrary: '正在打开笔记库…',
  openLibraryFailed: '暂时打不开笔记库，请重试。',
  noMatches: '没有匹配项',
  emptyTree: '还没有笔记，点上方新建一篇。',
  emptyFolder: '这个文件夹是空的。',
  emptyMobile: '还没有笔记',
  collapse: '折叠',
  expand: '展开',
  more: '更多',
  open: '打开',
  rename: '重命名',
  copyWiki: '复制双向链',
  copyFailed: '复制失败',
  copyFailedHint: '没能写入剪贴板。',
  gotIt: '知道了',
  deleteNamed: '删除「{name}」？',
  deleteN: '删除 {n} 项？',
  deleteFolderHint: '文件夹里的内容会一起删除。',
  deleteFailed: '删除失败',
  goUp: '跳到上层',
  emptyFolderCaption: '空文件夹',
  nFolders: '{n} 个文件夹',
  nNotes: '{n} 篇笔记',
  cancel: '取消',
  create: '创建',
  noteName: '笔记名称',
  folderName: '文件夹名称',
  renameTitle: '重命名',
  renameNote: '重命名笔记',
  renameFolder: '重命名文件夹',
  name: '名称',
  needNoteName: '先给笔记起个名字',
  needFolderName: '先给文件夹起个名字',
  nameTooLong: '名称不能超过 100 个字符',
  nameIllegal: '名称不能包含 \\ / : * ? " < > |',
  unsaved: '未保存',
  switchBlocked: '当前修改还没保存成功，先处理保存再切换。',
  openFailed: '打开失败：{error}',
  conflict: '文件已被其它设备修改',
  conflictBanner: '文件已被其它设备修改。',
  reload: '重新加载',
  overwrite: '覆盖保存',
  saving: '保存中…',
  saved: '已保存',
  saveFailed: '保存失败：{error}',
  reloaded: '已重新加载',
  reloadFailed: '重新加载失败：{error}',
  unsavedCreate: '当前笔记还有修改没保存，先处理保存再新建',
  noteExists: '已有同名笔记',
  folderExists: '已有同名文件夹',
  createFailed: '创建失败：{error}',
  unsavedDelete: '当前笔记还有修改没保存，先处理保存再删除。',
  notFound: '找不到这一项',
  unsavedRename: '当前笔记还有修改没保存，先处理保存再改名',
  renameFailed: '改名失败：{error}',
  needHeading: '第一行不是「# 标题」，先写上标题',
  badTitleName: '标题里没有能用作文件名的字符',
  nameMatches: '文件名已经和标题一致',
  saveBeforeRename: '改名前要先把当前修改保存成功',
  renamedTo: '文件名已改为「{name}」',
  existsName: '已经有这篇：{name}',
  linkOutside: '这个链接指向笔记外面，打不开。',
  wikiMissing: '没有找到笔记「{name}」。',
  emptyDoc: '从列表选一篇笔记，或新建一篇。',
  moreFormat: '更多格式',
  fmtBold: '粗体',
  fmtItalic: '斜体',
  fmtStrike: '删除线',
  fmtHighlight: '高亮',
  fmtCode: '行内代码',
  fmtLink: '链接',
  fmtHeading: '标题',
  fmtQuote: '引用',
  fmtList: '列表',
  fmtTask: '待办',
  fmtUndo: '撤销',
  fmtRedo: '重做',
  fmtRename: '用标题作为文件名',
} as const;

const en: { [K in keyof typeof zh]: string } = {
  appName: 'Superlight Note',
  collapseSidebar: 'Collapse sidebar',
  collapseSidebarHint: 'Collapse sidebar (Ctrl+\\)',
  expandSidebar: 'Expand sidebar',
  expandSidebarHint: 'Expand sidebar (Ctrl+\\)',
  syncNotes: 'Sync notes',
  syncing: 'Syncing…',
  synced: 'Synced',
  syncFailed: 'Couldn’t sync',
  syncFailedDetail: 'Couldn’t sync: {error}',
  retry: 'Try again',
  newFolder: 'New folder',
  newNote: 'New note',
  select: 'Select',
  selectAll: 'Select all',
  deselectAll: 'Deselect all',
  delete: 'Delete',
  searchNotes: 'Search notes',
  noteList: 'Notes',
  notes: 'Notes',
  currentAccount: 'Account',
  signOut: 'Sign out',
  diagnostics: 'Diagnostics',
  usage: 'Check usage',
  usageQuerying: 'Checking…',
  language: 'Language',
  langZh: '中文',
  langEn: 'English',
  search: 'Search',
  back: 'Back',
  close: 'Close',
  jumpTo: 'Go to',
  enterFolder: 'Open',
  format: 'Formatting',
  signedIn: 'Signed in',
  appId: 'App ID: {id}',
  appIdUnknown: 'unknown',
  usageFailed: 'Couldn’t check: {error}',
  usageNoAppId: 'This page didn’t get a Puter app ID',
  signOutFailed: 'Couldn’t sign out: {error}',
  boot: 'Opening notes…',
  loadFailed: 'Couldn’t load: {error}',
  previewHint: 'Edits aren’t saved',
  signIn: 'Sign in',
  signInWithPuter: 'Sign in with Puter',
  signInHelp: 'Use a Puter account to save notes and sync them across devices.',
  loginLoading: 'Connecting to Puter…',
  loginUnavailable: 'Couldn’t reach Puter. Try again.',
  signingIn: 'Continue in the Puter window.',
  signInCanceled: 'Sign-in canceled. You can keep exploring.',
  signInBlocked: 'Your browser blocked the sign-in window. Allow pop-ups and try again.',
  signInFailed: 'Couldn’t sign in. Try again.',
  openingLibrary: 'Opening your notes…',
  openLibraryFailed: 'Couldn’t open your notes. Try again.',
  noMatches: 'No matches',
  emptyTree: 'No notes yet. Create one above.',
  emptyFolder: 'This folder is empty.',
  emptyMobile: 'No notes yet',
  collapse: 'Collapse',
  expand: 'Expand',
  more: 'More',
  open: 'Open',
  rename: 'Rename',
  copyWiki: 'Copy wiki link',
  copyFailed: 'Couldn’t copy',
  copyFailedHint: 'Couldn’t copy to the clipboard.',
  gotIt: 'OK',
  deleteNamed: 'Delete “{name}”?',
  deleteN: 'Delete {n} items?',
  deleteFolderHint: 'Everything in the folder will be deleted too.',
  deleteFailed: 'Couldn’t delete',
  goUp: 'Go up',
  emptyFolderCaption: 'Empty folder',
  nFolders: '{n} folders',
  nNotes: '{n} notes',
  cancel: 'Cancel',
  create: 'Create',
  noteName: 'Note name',
  folderName: 'Folder name',
  renameTitle: 'Rename',
  renameNote: 'Rename note',
  renameFolder: 'Rename folder',
  name: 'Name',
  needNoteName: 'Enter a name for the note',
  needFolderName: 'Enter a name for the folder',
  nameTooLong: 'Names can’t be longer than 100 characters',
  nameIllegal: 'Names can’t include \\ / : * ? " < > |',
  unsaved: 'Unsaved',
  switchBlocked: 'Save your changes before switching notes.',
  openFailed: 'Couldn’t open: {error}',
  conflict: 'This file was changed on another device',
  conflictBanner: 'This file was changed on another device.',
  reload: 'Reload',
  overwrite: 'Overwrite',
  saving: 'Saving…',
  saved: 'Saved',
  saveFailed: 'Couldn’t save: {error}',
  reloaded: 'Reloaded',
  reloadFailed: 'Couldn’t reload: {error}',
  unsavedCreate: 'Save your changes before creating a new note',
  noteExists: 'A note with this name already exists',
  folderExists: 'A folder with this name already exists',
  createFailed: 'Couldn’t create: {error}',
  unsavedDelete: 'Save your changes before deleting.',
  notFound: 'That item isn’t here',
  unsavedRename: 'Save your changes before renaming',
  renameFailed: 'Couldn’t rename: {error}',
  needHeading: 'The first line isn’t a “# heading”',
  badTitleName: 'The heading doesn’t have characters that can be used in a file name',
  nameMatches: 'The file name already matches the heading',
  saveBeforeRename: 'Save your changes before renaming',
  renamedTo: 'File name is now “{name}”',
  existsName: '“{name}” already exists',
  linkOutside: 'That link points outside your notes.',
  wikiMissing: 'Couldn’t find the note “{name}”.',
  emptyDoc: 'Choose a note from the list, or create one.',
  moreFormat: 'More formatting',
  fmtBold: 'Bold',
  fmtItalic: 'Italic',
  fmtStrike: 'Strikethrough',
  fmtHighlight: 'Highlight',
  fmtCode: 'Code',
  fmtLink: 'Link',
  fmtHeading: 'Heading',
  fmtQuote: 'Quote',
  fmtList: 'List',
  fmtTask: 'To-do',
  fmtUndo: 'Undo',
  fmtRedo: 'Redo',
  fmtRename: 'Use heading as file name',
};

export type I18nKey = keyof typeof zh;

const tables: Record<Locale, Record<I18nKey, string>> = { zh, en };
const listeners = new Set<() => void>();
let locale: Locale = 'zh';

function fill(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, key: string) =>
    vars[key] === undefined ? `{${key}}` : String(vars[key]),
  );
}

export function getLocale(): Locale {
  return locale;
}

export function collatorLocale(): string {
  return locale === 'zh' ? 'zh' : 'en';
}

/** 语言由宿主决定；这里更新页面，不读取或保存语言偏好。 */
export function setLocale(next: Locale): void {
  document.documentElement.lang = next === 'zh' ? 'zh-CN' : 'en';
  if (next === locale) return;
  locale = next;
  for (const fn of listeners) fn();
}

export function onLocaleChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function t(key: I18nKey, vars?: Record<string, string | number>): string {
  return fill(tables[locale][key] ?? zh[key] ?? String(key), vars);
}

export function applyStaticI18n(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
    const key = el.dataset.i18n as I18nKey | undefined;
    if (key) el.textContent = t(key);
  });
  root.querySelectorAll<HTMLElement>('[data-i18n-title]').forEach((el) => {
    const key = el.dataset.i18nTitle as I18nKey | undefined;
    if (key) el.title = t(key);
  });
  root.querySelectorAll<HTMLElement>('[data-i18n-aria]').forEach((el) => {
    const key = el.dataset.i18nAria as I18nKey | undefined;
    if (key) el.setAttribute('aria-label', t(key));
  });
  root.querySelectorAll<HTMLElement>('[data-i18n-placeholder]').forEach((el) => {
    const key = el.dataset.i18nPlaceholder as I18nKey | undefined;
    if (key && 'placeholder' in el) (el as HTMLInputElement).placeholder = t(key);
  });
}
