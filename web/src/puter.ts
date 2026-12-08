export interface PuterUser {
  username?: string;
  email?: string;
}

export interface PuterApp {
  uid?: string;
  name?: string;
  index_url?: string;
}

export interface PuterFSItem {
  id?: string;
  name: string;
  path: string;
  isDir?: boolean;
  // 旧文档与实现可能用 snake_case，读取时两者都认
  is_dir?: boolean;
  created?: number;
  modified?: number;
  accessed?: number;
  size?: number | null;
}

export interface PuterFS {
  write(
    path: string,
    data: string,
    options?: { overwrite?: boolean; createMissingParents?: boolean },
  ): Promise<PuterFSItem>;
  read(path: string): Promise<string | Blob>;
  stat(path: string): Promise<PuterFSItem>;
  /** newName 只是新的名字（不带目录），条目留在原目录里；返回改名后的条目。 */
  rename(path: string, newName: string): Promise<PuterFSItem>;
  mkdir(path: string): Promise<PuterFSItem>;
  /** docs.puter.com/FS/delete：paths 可给单条或数组，recursive 默认 true。 */
  delete(
    paths: string | string[],
    options?: { recursive?: boolean; descendantsOnly?: boolean },
  ): Promise<void>;
  readdir(path: string): Promise<PuterFSItem[]>;
  readdir(options: {
    path: string;
    recursive?: boolean;
    depth?: number;
  }): Promise<PuterFSItem[]>;
}

export interface Puter {
  appID?: string;
  appDataPath?: string;
  auth: {
    isSignedIn(): boolean;
    signIn(): Promise<unknown>;
    signOut(): unknown;
    getUser(): Promise<PuterUser>;
    getDetailedAppUsage(appId: string): Promise<unknown>;
  };
  apps: {
    get(origin: string): Promise<PuterApp>;
  };
  fs: PuterFS;
}

declare global {
  interface Window {
    puter?: Puter;
  }
}

let puterPromise: Promise<Puter> | null = null;

export function loadPuter(): Promise<Puter> {
  if (window.puter) return Promise.resolve(window.puter);
  if (!puterPromise) {
    puterPromise = new Promise<Puter>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://js.puter.com/v2/';
      script.async = true;
      const fail = (message: string): void => {
        script.remove();
        reject(new Error(message));
      };
      script.onload = () => {
        if (window.puter) resolve(window.puter);
        else fail('Puter 脚本加载了，但没有找到 puter 全局对象');
      };
      script.onerror = () => fail('Puter 脚本加载失败，检查网络后重试');
      document.head.appendChild(script);
    }).catch((error: unknown) => {
      puterPromise = null;
      throw error;
    });
  }
  return puterPromise;
}

export function itemIsDir(item: PuterFSItem): boolean {
  return item.isDir === true || item.is_dir === true;
}

export function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object') {
    const value = error as { message?: unknown; error?: unknown; code?: unknown };
    if (typeof value.message === 'string') return value.message;
    if (typeof value.error === 'string') return value.error;
    try {
      return JSON.stringify(error);
    } catch {
      return String(error);
    }
  }
  return String(error);
}
