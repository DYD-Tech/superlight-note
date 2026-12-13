const names = new Intl.Collator('zh-u-co-pinyin', { numeric: true, sensitivity: 'accent' });

export function compareNoteNames(a: string, b: string, pathA: string, pathB: string): number {
  return names.compare(a, b) || (pathA < pathB ? -1 : pathA > pathB ? 1 : 0);
}
