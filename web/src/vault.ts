import { itemIsDir, type Puter, type PuterFSItem } from './puter';

export const VAULT_DIR = 'notes';

export interface VaultItem {
  /** 相对笔记根目录的路径，例如 `项目/计划.md` */
  rel: string;
  name: string;
  isDir: boolean;
}

export class Vault {
  private readonly marker: string;

  constructor(private readonly puter: Puter) {
    // 不依赖前导斜杠：不同接口返回的 path 可能以 / 或 ~ 开头
    this.marker = `AppData/${puter.appID ?? ''}/${VAULT_DIR}/`;
  }

  async ensure(): Promise<void> {
    try {
      await this.puter.fs.stat(VAULT_DIR);
      return;
    } catch {
      // 目录不存在才创建
    }
    try {
      await this.puter.fs.mkdir(VAULT_DIR);
    } catch {
      // 另一个标签页可能刚好建好；确认存在就算成功
      await this.puter.fs.stat(VAULT_DIR);
    }
  }

  async list(): Promise<VaultItem[]> {
    const items = await this.puter.fs.readdir({
      path: VAULT_DIR,
      recursive: true,
      depth: 10,
    });
    const out: VaultItem[] = [];
    for (const item of items) {
      const rel = this.relativePath(item);
      if (rel === null) continue;
      out.push({ rel, name: item.name, isDir: itemIsDir(item) });
    }
    return out;
  }

  async read(rel: string): Promise<string> {
    const data = await this.puter.fs.read(this.fullPath(rel));
    return typeof data === 'string' ? data : await data.text();
  }

  async stat(rel: string): Promise<PuterFSItem> {
    return this.puter.fs.stat(this.fullPath(rel));
  }

  async write(rel: string, text: string): Promise<PuterFSItem> {
    return this.puter.fs.write(this.fullPath(rel), text);
  }

  async create(rel: string, content = ''): Promise<PuterFSItem> {
    return this.puter.fs.write(this.fullPath(rel), content, { overwrite: false });
  }

  async mkdir(rel: string): Promise<PuterFSItem> {
    return this.puter.fs.mkdir(this.fullPath(rel));
  }

  /** 删笔记或文件夹；Puter 的 recursive 默认 true，文件夹会连内容一起删。 */
  async delete(rel: string): Promise<void> {
    await this.puter.fs.delete(this.fullPath(rel));
  }

  /** 改名只换名字、不换目录：newName 是不带目录的文件名，返回新相对路径与改名后的条目。 */
  async rename(rel: string, newName: string): Promise<{ rel: string; item: PuterFSItem }> {
    const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/') + 1) : '';
    const item = await this.puter.fs.rename(this.fullPath(rel), newName);
    return { rel: `${dir}${newName}`, item };
  }

  private fullPath(rel: string): string {
    return `${VAULT_DIR}/${rel}`;
  }

  private relativePath(item: PuterFSItem): string | null {
    const path = item.path ?? '';
    // Puter 返回的路径可能带用户前缀或 `~`，统一从 AppData 标记处截取
    const idx = path.indexOf(this.marker);
    if (idx >= 0) return path.slice(idx + this.marker.length);
    if (path.startsWith(`${VAULT_DIR}/`)) return path.slice(VAULT_DIR.length + 1);
    return null;
  }
}

export type NoteStore = Pick<Vault,'list'|'read'|'stat'|'create'|'mkdir'|'rename'|'delete'> & {
 readonly local?:boolean
 readonly external?:boolean
 readEntry?(rel:string):Promise<{text:string;stat:PuterFSItem;raw:string}>
 write(rel:string,text:string,expected?:string):Promise<PuterFSItem & {raw?:string}>
}
