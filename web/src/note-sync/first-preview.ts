import { safe, type Row } from '../puter-sync/preview.ts';

// Initial comparisons have no deletion history. Never infer a deletion or a winner.
export function compareFirst(rows: Row[], completeLocal: boolean) {
  const groups = new Map<string, Row[]>();
  const dirs = new Set<string>();
  const ambiguous = new Set<string>();
  const spelling = new Map<string, string>();
  for (const row of rows) {
    const key = row.path.normalize('NFC').toLowerCase();
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
    let dir = '';
    for (const part of row.path.split('/').slice(0,-1)) {
      dir += (dir ? '/' : '') + part;
      const id = dir.normalize('NFC').toLowerCase();
      if (spelling.has(id) && spelling.get(id) !== dir) ambiguous.add(id);
      spelling.set(id, dir);
      dirs.add(id);
    }
  }
  const report = { review: [] as string[], conflict: [] as string[], upload: [] as string[],
    download: [] as string[], same: [] as string[], cloud: [] as string[] };
  for (const [key, group] of groups) {
    const [first, second] = group;
    let parent = key;
    let unsafe = dirs.has(key);
    while (parent.includes('/')) {
      parent = parent.slice(0,parent.lastIndexOf('/'));
      if (groups.has(parent) || ambiguous.has(parent)) unsafe = true;
    }
    if (unsafe || group.some(r => r.issue || !r.hash || !safe(r.path) || r.path !== first.path) ||
        group.length > 2 || (second && first.source === second.source)) {
      report.review.push(...group.map(r => r.path));
    } else if (second) report[first.hash === second.hash ? 'same' : 'conflict'].push(first.path);
    else report[first.source === 'local' ? 'upload' : completeLocal ? 'download' : 'cloud'].push(first.path);
  }
  return report;
}

export async function deviceFiles(signal: AbortSignal) {
  const root = await navigator.storage.getDirectory();
  const dir = await root.getDirectoryHandle('superlight-local-notes-v1');
  const files: File[] = [];
  let count = 0;
  async function walk(folder: FileSystemDirectoryHandle, prefix: string) {
    for await (const handle of (folder as FileSystemDirectoryHandle & {values(): AsyncIterable<FileSystemHandle>}).values()) {
      signal.throwIfAborted();
      if (++count > 10000) throw Error('budget');
      const path = prefix + handle.name;
      if (handle.kind === 'directory' && handle.name.startsWith('.')) continue;
      if (handle.kind === 'directory') await walk(handle as FileSystemDirectoryHandle, path + '/');
      else if (/\.md$/i.test(path)) {
        const f = await (handle as FileSystemFileHandle).getFile();
        files.push(new File([f],path,{lastModified:f.lastModified}));
      }
    }
  }
  await walk(dir,'');
  return files;
}
