import type { Puter, PuterApp, PuterFSItem } from './puter';
import { createWelcomePreview } from './welcome-preview';

const APP_ID = 'app-mock';
const ROOT = '/mock/AppData/app-mock/';

interface MockFile {
  text: string;
  created: number;
  modified: number;
}

const preview = createWelcomePreview();
const welcomeSeed = (['zh', 'en'] as const).flatMap((locale) =>
  preview.items(locale).filter((item) => !item.isDir).map(({ rel }) => [`notes/${rel}`, preview.read(rel) ?? '']),
);
const seed: Record<string, string> = {
  ...Object.fromEntries(welcomeSeed),
  'notes/项目/浏览器计划.md': [
    '# 浏览器计划',
    '',
    'S1 要把笔记编辑的最小闭环先在网页应用里跑通，再逐步补冲突、改名、删除和搜索。',
    '',
    '语法示例见 [[欢迎]] / [[Welcome|English guide]]。',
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
    '也可以补到 [[项目/浏览器计划]]。',
    '',
    '- 笔记应用的第一目标是把文字安全地存下来',
    '- 自动保存要让人看得见「已保存」',
    '',
  ].join('\n'),
  // 故意不给开头写 `# `：用来验「无标题」占位与在占位处打字起标题这条路径。
  'notes/随手记/速记本.md': [
    '周三 14:20：接口先按老地址走，等对方确认再切。',
    '',
    '买牛奶、预约牙医。',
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
  const dirs = new Set<string>();
  for (const [rel, text] of Object.entries(seed)) {
    files.set(rel, { text, created: now, modified: now });
    // 种子文件所在的每一层上级目录都登记成真实目录，空文件夹才能和真实 Puter 一样列出来。
    let at = rel.lastIndexOf('/');
    while (at > 0) {
      dirs.add(rel.slice(0, at));
      at = rel.lastIndexOf('/', at - 1);
    }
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

  const dirItem = (rel: string): PuterFSItem => ({
    id: `mock-dir-${rel}`,
    name: rel.slice(rel.lastIndexOf('/') + 1),
    path: `${ROOT}${rel}`,
    isDir: true,
    created: now,
    modified: now,
    accessed: now,
    size: null,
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
      if (dirs.has(rel)) return dirItem(rel);
      throw new Error(`item_not_found: ${rel}`);
    },
    async rename(path, newName) {
      await delay(120);
      const rel = parseRel(path).replace(/\/$/, '');
      const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/') + 1) : '';
      const target = `${dir}${newName}`;
      const exists = files.has(target) || dirs.has(target);
      if (target !== rel && exists) {
        const error = new Error(`item_with_same_name_exists: ${target}`) as Error & { code: string };
        error.code = 'item_with_same_name_exists';
        throw error;
      }
      const file = files.get(rel);
      if (file) {
        if (target === rel) return item(rel, file);
        files.delete(rel);
        const renamed: MockFile = { ...file, modified: Math.floor(Date.now() / 1000) };
        files.set(target, renamed);
        return item(target, renamed);
      }
      if (!dirs.has(rel)) throw new Error(`item_not_found: ${rel}`);
      if (target === rel) return dirItem(rel);
      const prefix = `${rel}/`;
      const nextPrefix = `${target}/`;
      dirs.delete(rel);
      dirs.add(target);
      for (const key of [...dirs]) {
        if (!key.startsWith(prefix)) continue;
        dirs.delete(key);
        dirs.add(`${nextPrefix}${key.slice(prefix.length)}`);
      }
      for (const [key, child] of [...files]) {
        if (!key.startsWith(prefix)) continue;
        files.delete(key);
        files.set(`${nextPrefix}${key.slice(prefix.length)}`, child);
      }
      return dirItem(target);
    },
    async mkdir(path) {
      await delay(100);
      const rel = parseRel(path).replace(/\/$/, '');
      if (files.has(rel) || dirs.has(rel)) {
        const error = new Error(`item_with_same_name_exists: ${rel}`) as Error & { code: string };
        error.code = 'item_with_same_name_exists';
        throw error;
      }
      dirs.add(rel);
      let at = rel.lastIndexOf('/');
      while (at > 0) {
        dirs.add(rel.slice(0, at));
        at = rel.lastIndexOf('/', at - 1);
      }
      return dirItem(rel);
    },
    async delete(paths, options) {
      await delay(100);
      const recursive = options?.recursive !== false;
      for (const path of Array.isArray(paths) ? paths : [paths]) {
        const rel = parseRel(path).replace(/\/$/, '');
        if (files.delete(rel)) continue;
        if (!dirs.has(rel)) throw new Error(`item_not_found: ${rel}`);
        const prefix = `${rel}/`;
        const kids = [...files.keys()].filter((key) => key.startsWith(prefix));
        if (kids.length > 0 && !recursive) {
          throw new Error(`directory_not_empty: ${rel}`);
        }
        kids.forEach((key) => files.delete(key));
        [...dirs]
          .filter((key) => key === rel || key.startsWith(prefix))
          .forEach((key) => dirs.delete(key));
      }
    },
    async readdir(pathOrOptions: string | { path: string; recursive?: boolean; depth?: number }) {
      await delay(60);
      const path = typeof pathOrOptions === 'string' ? pathOrOptions : pathOrOptions.path;
      const recursive = typeof pathOrOptions === 'string' ? false : pathOrOptions.recursive === true;
      const base = parseRel(path).replace(/\/$/, '');
      const prefix = base ? `${base}/` : '';
      const out: PuterFSItem[] = [];
      for (const rel of dirs) {
        if (rel === base || !rel.startsWith(prefix)) continue;
        const rest = rel.slice(prefix.length);
        if (!recursive && rest.includes('/')) continue;
        out.push(dirItem(rel));
      }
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
