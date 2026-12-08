import { displayName, entryName, titleFromDoc } from './note-name';
import type { VaultItem } from './vault';
import type { Backlink } from './editor';

/** Wiki links use root-relative note paths. A bare name can also resolve to one unique note in a folder. */
export function wikiResolver(items: VaultItem[]): (raw: string) => string | null {
  const paths = new Map<string, string>();
  const basenames = new Map<string, string | null>();
  for (const { rel, isDir } of items) {
    if (isDir || !/\.md$/i.test(rel)) continue;
    const key = displayName(rel);
    paths.set(key, rel);
    const name = entryName(key);
    basenames.set(name, basenames.has(name) ? null : rel);
  }
  return (raw) => {
    const sep = raw.indexOf('|');
    const key = displayName((sep > 0 ? raw.slice(0, sep) : raw).trim().replace(/^\/+|\/+$/g, ''));
    return paths.get(key) ?? (!key.includes('/') ? basenames.get(key) ?? null : null);
  };
}

interface Source {
  title: string;
  targets: string[];
}

/** Browser memory only: reads the existing notes, never writes an index to the library. */
export class BacklinkIndex {
  private readonly sources = new Map<string, Source>();
  private revision = 0;

  constructor(private readonly targets: (text: string) => string[]) {}

  remember(path: string, text: string): void {
    this.sources.set(path, { title: titleFromDoc(text) || displayName(entryName(path)), targets: this.targets(text) });
  }

  cancel(): void {
    this.revision++;
  }

  async scan(items: VaultItem[], read: (path: string) => Promise<string>): Promise<void> {
    const revision = ++this.revision;
    const paths = items.filter(({ rel, isDir }) => !isDir && /\.md$/i.test(rel)).map(({ rel }) => rel);
    const available = new Set(paths);
    for (const path of this.sources.keys()) {
      if (!available.has(path)) this.sources.delete(path);
    }
    let next = 0;
    const worker = async (): Promise<void> => {
      while (revision === this.revision && next < paths.length) {
        const path = paths[next++];
        const previous = this.sources.get(path);
        try {
          const text = await read(path);
          // A save or a newer scan may have refreshed this entry while the read was in flight.
          if (revision === this.revision && this.sources.get(path) === previous) this.remember(path, text);
        } catch {
          if (revision === this.revision && this.sources.get(path) === previous) this.sources.delete(path);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, paths.length) }, worker));
  }

  incoming(target: string, items: VaultItem[]): Backlink[] {
    const resolve = wikiResolver(items);
    return items.flatMap(({ rel, isDir }) => {
      const source = this.sources.get(rel);
      return !isDir && rel !== target && source?.targets.some((raw) => resolve(raw) === target)
        ? [{ path: rel, title: source.title }]
        : [];
    }).sort((a, b) => a.title.localeCompare(b.title) || a.path.localeCompare(b.path));
  }
}
