import type { Puter, PuterApp, PuterFSItem } from './puter';

const APP_ID = 'app-mock';
const ROOT = '/mock/AppData/app-mock/';

interface MockFile {
  text: string;
  created: number;
  modified: number;
}

const seed: Record<string, string> = {
  'notes/欢迎.md': [
    '# 欢迎使用 Superlight Note',
    '',
    '这是一个本地模拟环境，不会读写 Puter 账号。',
    '',
    '## 可以试试',
    '',
    '- 编辑左边任意一篇笔记，停手一秒后会自动保存',
    '- 右上角切换「源码 / 分栏 / 预览」',
    '- 点 ＋ 新建一篇笔记',
    '- 打开 `项目/浏览器计划.md` 看看目录效果',
    '',
    '> 刷新页面后，模拟数据会重置成初始内容。',
    '',
    '```js',
    'const notes = await fs.readdir({ path: "notes", recursive: true });',
    '```',
    '',
    '| 功能 | 状态 |',
    '| --- | --- |',
    '| 编辑 | 可用 |',
    '| 自动保存 | 可用 |',
    '',
    '相关：[[项目/浏览器计划]]',
    '',
  ].join('\n'),
  'notes/项目/浏览器计划.md': [
    '# 浏览器计划',
    '',
    'S1 要把笔记编辑的最小闭环先在网页应用里跑通，再逐步补冲突、改名、删除和搜索。',
    '',
    '## 顺序',
    '',
    '1. 文件树与打开',
    '2. 编辑与自动保存',
    '3. 冲突提示',
    '4. 改名、删除、搜索',
    '',
    '- [x] 文件树',
    '- [x] 自动保存',
    '- [ ] 冲突提示',
    '',
  ].join('\n'),
  'notes/随手记/今天的想法.md': [
    '# 今天的想法',
    '',
    '先写下来，再慢慢整理。',
    '',
    '- 笔记应用的第一目标是把文字安全地存下来',
    '- 自动保存要让人看得见「已保存」',
    '',
  ].join('\n'),
};

function parseRel(path: string): string {
  const normalized = path.replace(/^~?\//, '');
  const idx = normalized.indexOf('AppData/app-mock/');
  return idx >= 0 ? normalized.slice(idx + 'AppData/app-mock/'.length) : normalized;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function installMockPuter(): void {
  const now = Math.floor(Date.now() / 1000);
  const files = new Map<string, MockFile>();
  for (const [rel, text] of Object.entries(seed)) {
    files.set(rel, { text, created: now, modified: now });
  }

  const item = (rel: string, file: MockFile): PuterFSItem => ({
    id: `mock-${rel}`,
    name: rel.slice(rel.lastIndexOf('/') + 1),
    path: `${ROOT}${rel}`,
    isDir: false,
    created: file.created,
    modified: file.modified,
    accessed: file.modified,
    size: new TextEncoder().encode(file.text).length,
  });

  const fs: Puter['fs'] = {
    async write(path, data, options) {
      await delay(120);
      const rel = parseRel(path);
      const exists = files.has(rel);
      if (exists && options?.overwrite === false) {
        const error = new Error(`item_with_same_name_exists: ${rel}`) as Error & { code: string };
        error.code = 'item_with_same_name_exists';
        throw error;
      }
      const file: MockFile = {
        text: data,
        created: exists ? files.get(rel)!.created : now,
        modified: Math.floor(Date.now() / 1000),
      };
      files.set(rel, file);
      return item(rel, file);
    },
    async read(path) {
      await delay(80);
      const rel = parseRel(path);
      const file = files.get(rel);
      if (!file) throw new Error(`item_not_found: ${rel}`);
      return new Blob([file.text], { type: 'text/markdown' });
    },
    async stat(path) {
      const rel = parseRel(path).replace(/\/$/, '');
      const file = files.get(rel);
      if (file) return item(rel, file);
      const isDir = rel === 'notes' || [...files.keys()].some((key) => key.startsWith(`${rel}/`));
      if (isDir) {
        return {
          id: `mock-dir-${rel}`,
          name: rel.slice(rel.lastIndexOf('/') + 1),
          path: `${ROOT}${rel}`,
          isDir: true,
          created: now,
          modified: now,
          accessed: now,
          size: null,
        };
      }
      throw new Error(`item_not_found: ${rel}`);
    },
    async mkdir(path) {
      const rel = parseRel(path);
      return {
        id: `mock-dir-${rel}`,
        name: rel,
        path: `${ROOT}${rel}`,
        isDir: true,
        created: now,
        modified: now,
        accessed: now,
        size: null,
      };
    },
    async readdir(pathOrOptions: string | { path: string; recursive?: boolean; depth?: number }) {
      await delay(60);
      const path = typeof pathOrOptions === 'string' ? pathOrOptions : pathOrOptions.path;
      const recursive = typeof pathOrOptions === 'string' ? false : pathOrOptions.recursive === true;
      const base = parseRel(path).replace(/\/$/, '');
      const prefix = base ? `${base}/` : '';
      const out: PuterFSItem[] = [];
      for (const [rel, file] of files) {
        if (!rel.startsWith(prefix)) continue;
        const rest = rel.slice(prefix.length);
        if (!recursive && rest.includes('/')) continue;
        out.push(item(rel, file));
      }
      return out;
    },
  };

  const app: PuterApp = {
    uid: APP_ID,
    name: 'superlight-note',
    index_url: location.origin + '/',
  };

  const mock: Puter = {
    appID: APP_ID,
    appDataPath: '~/AppData/app-mock',
    auth: {
      isSignedIn: () => true,
      signIn: async () => ({ username: '本地模拟' }),
      signOut: () => undefined,
      getUser: async () => ({ username: '本地模拟' }),
      getDetailedAppUsage: async () => ({
        total: 0,
        unit: 'credits',
        'storage:write:ops': { units: 0, cost: 0, count: 4 },
      }),
    },
    apps: {
      get: async () => app,
    },
    fs,
  };

  window.puter = mock;
}
