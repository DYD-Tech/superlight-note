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
    '下面把 Markdown 的写法过一遍，每节先给效果，右上角切到「源码」就是它的写法。最后一节列出这版不认的写法，免得写了没反应。',
    '',
    '## 标题',
    '',
    '# 一级标题',
    '## 二级标题',
    '###### 六级标题（最深的一档）',
    '',
    '`#` 后面要跟一个空格；七个 `#` 就只是普通文字。',
    '',
    '同一种标题还有另一种写法——在文字下面画一条线，渲染结果和上面完全一样，看不出差别才对：',
    '',
    '一级标题（下面画 =，等于 `# 一级标题`）',
    '===',
    '',
    '二级标题（下面画 -，等于 `## 二级标题`）',
    '---',
    '',
    '两种写法只差在限制上：画线这种只到二级，标题文字必须正好占一行，线要紧贴在那行下面。',
    '',
    '还要当心画线撞分割线：一行文字下面紧贴 `---` 是二级标题，不是分割线；要分割线就得先空一行。',
    '',
    '## 段落与换行',
    '',
    '空一行才算换段。段中直接回车只是软换行，预览里会连成一句。要真的换行，在上一行行尾留两个空格：',
    '',
    '第一行（行尾有两个空格）  ',
    '第二行',
    '',
    '## 强调与行内标记',
    '',
    '*斜体*、_斜体_、**加粗**、__加粗__、***又粗又斜***、~~删除线~~、==高亮==。',
    '',
    '夹在词中间的下划线不会变斜体（`unusual_text_here`），中文里建议统一用星号。',
    '',
    '## 链接',
    '',
    '- 普通链接：[DYD Lab](https://dydlab.com)',
    '- 带悬停提示：[带标题](https://dydlab.com "鼠标停上去看到的字")',
    '- 引用式：[本站首页][home]，地址写在文末',
    '- 尖括号自动链接：<https://dydlab.com>',
    '- 光秃秃的网址也会被识别：https://dydlab.com',
    '- 邮箱要写成 `<mailto:hi@example.com>` 才会变成链接',
    '- wiki 链接（本应用的扩展，用来指别的笔记）：[[项目/浏览器计划]]',
    '',
    '## 图片',
    '',
    '写法是 `![替代文字](图片地址 "标题")`，也可以用引用式把地址放到文末。',
    '',
    '![一张示例照片](https://picsum.photos/seed/superlight/1200/675)',
    '',
    '单独占一行的图片按块排版：图比正文列宽就等比缩到列宽，比列窄就保持原尺寸，不拉伸。',
    '',
    '图片也能夹在一句话里，像这样 ![小图](https://picsum.photos/seed/dot/48/48) 跟着文字走，高度按行高夹住。',
    '',
    '地址取不到时不留空白，显示一块灰牌写着替代文字；点一下灰牌就回到源码改地址。',
    '',
    '## 列表',
    '',
    '无序列表（建议统一用 `-`，混用 `-`、`+`、`*` 会被当成三个独立列表）：',
    '',
    '- 第一项',
    '- 第二项',
    '  - 缩进两格就是子项',
    '    - 再深一层',
    '',
    '有序列表：',
    '',
    '1. 第一步',
    '2. 第二步',
    '   1. 子步骤',
    '',
    '起始数字可以不是 1，`3.` 开头就从 3 数。列表项之间空一行会变成「宽松列表」，每项之间间隙更大。',
    '',
    '任务列表（源码模式点方框就能勾）：',
    '',
    '- [x] 已完成',
    '- [ ] 未完成',
    '',
    '列表里还能嵌引用和代码块：',
    '',
    '- 这一项下面接一个代码块',
    '',
    '  ```',
    '  缩进两格，跟着列表走',
    '  ```',
    '',
    '## 引用',
    '',
    '> 一层引用',
    '>',
    '> > 可以嵌套',
    '>',
    '> 引用里照样能放列表：',
    '>',
    '> - 条目一',
    '> - 条目二',
    '',
    '## 代码',
    '',
    '行内代码用反引号：`fs.readdir()`。代码里本身要带反引号时多用一对：`` a ` b ``。',
    '',
    '```js',
    'const notes = await fs.readdir({ path: "notes", recursive: true });',
    '```',
    '',
    '围栏用三个反引号或三个波浪线都行，后面写语言名会有着色。缩进四个空格也算代码块，但不如围栏好认。',
    '',
    '## 表格',
    '',
    '| 功能 | 状态 | 说明 |',
    '| :-- | :-: | --: |',
    '| 编辑 | 可用 | 停手一秒自动保存 |',
    '| 冲突提示 | 可用 | 单元格能放 `代码` 和**粗体** |',
    '',
    '冒号控制对齐：`:--` 左、`:-:` 中、`--:` 右。每行竖线数要和表头一致，不一致的表会退回源码显示。',
    '',
    '## 分割线',
    '',
    '`---`、`***`、`___` 三种写法等价，独占一行：',
    '',
    '---',
    '',
    '## 转义与实体',
    '',
    '想在文字里出现本来带格式的符号，前面加反斜杠：这一行末尾是 \\* \\# \\\\ 三个字符。',
    '',
    'HTML 实体直接写就认：&amp; 显示成 &，&#65; 显示成 A。',
    '',
    '## HTML',
    '',
    'Markdown 本身允许直接写 HTML，但本应用出于安全把 HTML 关掉了。所以下面这行原样显示成文字，不会被渲染：',
    '',
    '<b>这行不会变粗</b>',
    '',
    '## 这版不认的写法',
    '',
    '下面这些在别处常见，这里没接上，写了会看到实际效果：',
    '',
    '- 脚注（`正文[^1]` 配 `[^1]: 注的内容`）：不做脚注，那个标记会被 wiki 链接规则当成页面名，显示成指向 `^1` 的链接。**别在笔记里写脚注。**',
    '- 数学公式（`$a+b$`、`$$c$$`）：原样显示成文字。',
    '- 定义列表（词换行后 `: 释义`）：当成普通段落。',
    '- 文件开头的 YAML 信息块（两条 `---` 包起来的元数据）：会被读成分割线和标题，别用。',
    '- 给图片指定尺寸（`<img width>`）：依赖 HTML，同上一节不可用。',
    '',
    '相关：[[项目/浏览器计划]]',
    '',
    '[home]: https://dydlab.com "本站首页"',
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
