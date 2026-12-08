import { t } from './i18n';

/** 非法字符与新建笔记、用标题当文件名共用这一份。 */
export const ILLEGAL_NAME_CHARS = /[\\/:*?"<>|\u0000-\u001f\u007f]/g;

export function displayName(rel: string): string {
  return rel.replace(/\.md$/i, '');
}

export function parentPath(rel: string): string {
  const slash = rel.lastIndexOf('/');
  return slash === -1 ? '' : rel.slice(0, slash);
}

export function entryName(rel: string): string {
  const slash = rel.lastIndexOf('/');
  return slash === -1 ? rel : rel.slice(slash + 1);
}

/** 校验笔记或文件夹名称。通过返回 null，失败返回给输入框看的那句。 */
export function validateEntryName(raw: string, kind: 'note' | 'folder'): string | null {
  const name = kind === 'note' ? raw.trim().replace(/\.md$/i, '') : raw.trim();
  if (!name) return kind === 'note' ? t('needNoteName') : t('needFolderName');
  if (name.length > 100) return t('nameTooLong');
  if (/[\\/:*?"<>|]/.test(name) || name === '.' || name === '..') {
    return t('nameIllegal');
  }
  return null;
}

/**
 * 正文标题＝front matter 后的 `# 文字`。与编辑器的 titleSlot 一致：允许 YAML 与标题之间
 * 留空行；没有 YAML 时只看首行。`#` 后面必须紧跟空白或就是行尾，`##` 不算一级标题。
 * 返回 null 表示那行不是 `# ` 标题；返回空串表示只有 `# ` 没有文字。
 */
export function titleFromDoc(src: string): string | null {
  const text = src.replace(/^\uFEFF/, '');
  const open = /^(---|\+\+\+)[ \t]*\r?\n/.exec(text);
  let body = text;
  if (open) {
    let i = open[0].length;
    for (;;) {
      const nl = text.indexOf('\n', i);
      const lineEnd = nl < 0 ? text.length : nl;
      if (text.slice(i, lineEnd).replace(/\r$/, '').trimEnd() === open[1]) {
        body = text.slice(nl < 0 ? text.length : nl + 1);
        if (open[1] === '---') body = body.replace(/^(?:[ \t]*\r?\n)+/, '');
        break;
      }
      if (nl < 0) break;
      i = nl + 1;
    }
  }
  const atx = /^#(?!#)(?:[ \t]+|$)(.*)$/.exec(body.split('\n', 1)[0].replace(/\r$/, ''));
  return atx ? atx[1].trim() : null;
}

/** 标题清洗成文件名：去掉不能用的字符、空白并成一格、去尾部的点和 `.md`，截到 100。 */
export function nameFromTitle(title: string): string {
  return title
    .replace(ILLEGAL_NAME_CHARS, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.+$/, '')
    .replace(/\.md$/i, '')
    .slice(0, 100)
    .trim();
}
