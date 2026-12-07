# 网页版笔记应用（web/）

> 状态：S0 已完成（2026-12-06，两个账号在正式域名上写入读回成功）。S1 第一刀已落并经真实账号验收（2026-12-06，用户实测新建、编辑、自动保存、刷新不丢、跨设备可见）：文件树、打开、编辑、源码/分栏/预览、自动保存、新建笔记、冲突提示；手机浏览器登录弹窗待验证。界面已换 Notion 风格皮肤（2026-12-06，侧栏同日按参考仓二次对齐列位与底部；文件名同日按 Notion 页标题显示在正文上方），源码模式已改为实时预览（2026-12-06，桌面目视通过，手机待验）。第一期不做 AI，只做登录 + 笔记。正式地址定为 `https://note.dydlab.com`；`https://superlight-note.<账号子域>.workers.dev` 只做上线前的预览与冒烟测试，不承载真实数据。本文回答“能不能用 Puter”“网站能不能读写本地文件”“换域名有什么影响”“app id 能不能自己定”，并给出推荐实现。数值与接口结论来自 2026-12-06 查到的官方文档、`https://js.puter.com/v2/` 前端源码和 Puter 开源后端代码；标“待验证”的条目需要真实账号实测。

## 目标与边界

做一个打开网页就能用的 Markdown 笔记应用：登录后读写自己的笔记，界面与浏览器内置笔记页保持同一套编辑体验。第一期部署到 `https://note.dydlab.com`。

**做**

- Puter 账号登录，笔记存在用户自己的 Puter 空间。
- Markdown 编辑（原地实时预览）；文件树、搜索、双向链。
- 静态站点部署到 Cloudflare Workers（静态资源），不要自建后端。

**边界（第一期）**

- AI（后续可选；见「AI 设计（后续）」）。
- 免登录本地模式（第一期建议不做；原因见「本地文件与免登录模式」）。
- 多人协同、公开分享、评论。
- 端到端加密。
- 关系型数据库、SQL 查询。
- 离线编辑（第二期再做；第一期只缓存静态资源）。
- 图片/附件上传（第二期再做）。

## 四项 Puter 能力：结论

| 问题 | 结论 | 关键限制 |
| --- | --- | --- |
| 能用 Puter 登录吗 | **能**。`puter.auth.signIn()` 打开 Puter 登录页；访问云服务时 SDK 也会自动要求登录 | 用户必须有 Puter 账号；支持 Google / Apple / Microsoft / 密码登录；登录弹窗需要用户点击触发 |
| 能用 Puter 的 AI 吗 | **能，但第一期不接**。`puter.ai.chat()`，支持流式输出，官方称 500+ 模型 | 用量记在**登录用户**账上，开发者不付钱；免费用户有月度额度，用完返回 `402 insufficient_funds`；免费档限流 30 请求/10 秒、3 并发 |
| 能用 Puter 的存储吗 | **能**。`puter.fs` 提供读写、目录、改名、删除、容量查询 | 每个账号免费 **200 MiB**，超出写入返回 `413`；应用只能访问自己的沙箱目录 `~/AppData/<app-id>/` |
| 能用 Puter 的数据库吗 | **能，但它是键值库 `puter.kv`，不是关系库** | 单个值上限 **408,576 字节（约 399 KB）**，按 `JSON.stringify` 后的 UTF-8 字节计算；免费档 400 次读写/10 秒，前缀扫描 120 次/分钟 |

第一期实际只用登录、文件、KV 三项；AI 的能力和限制留在这里，避免以后重新调研。

来源：

- [Security and Permissions](https://docs.puter.com/security/)：登录方式、应用沙箱目录、独立 KV。
- [User-Pays Model](https://docs.puter.com/user-pays-model/)：开发者零成本，用户承担自己的用量。
- [Rate Limits and Quotas](https://docs.puter.com/rate-limits-and-quotas/)：AI / KV / 文件 / 登录限流与 200 MiB 存储配额。
- [FS](https://docs.puter.com/FS/)、[KV](https://docs.puter.com/KV/)、[MAX_VALUE_SIZE](https://docs.puter.com/KV/MAX_VALUE_SIZE/)。
- [AI chat](https://docs.puter.com/AI/chat/)：流式对话与模型数量。
- [Deployments](https://docs.puter.com/deployments/)：静态站点可放任意静态主机（本项目选 Cloudflare Workers）。
- [Site Configuration](https://docs.puter.com/site-config/)：只控制 404 与 SPA 回退，不决定 app id。

由此得出两条硬约束：

1. **笔记正文存文件，不存 KV。** 长笔记很容易超过 399 KB；文件才是 Markdown 的自然单位，也方便导出。
2. **KV 只放设置和小索引。** 例如视图模式、上次打开的笔记、主题、AI 模型。索引必须能从文件重建，不能成为第二份真相。

## 推荐架构

静态单页应用 + Puter，Cloudflare Workers 只托管静态文件，不需要服务器、数据库或密钥。

```
浏览器
  ├─ 静态资源（Cloudflare Workers）
  ├─ Puter.js（js.puter.com）
  │    ├─ 登录 / 用户资料
  │    ├─ 文件（笔记 md）
  │    └─ KV（设置）
  └─ Cloudflare 侧无代码、无数据
```

第一期不接 AI；后续要加时，只需在浏览器侧增加一个 `ai/` 模块，不改存储与部署。

**技术选型**

| 层 | 选型 | 理由 |
| --- | --- | --- |
| 构建 | Vite + TypeScript | 静态产物直接给 Workers 静态资源；类型约束路径、存储和消息协议 |
| UI | 原生 DOM，不引框架 | 单屏应用（侧栏 + 编辑区，后续可加 AI 面板），现有笔记页就是原生实现，样式和交互可直接搬；代价是手写 DOM |
| 编辑 | 复用 `tools/note-editor-bundle` 产物 | bundle 已导出 `createEditor`、`renderMarkdown`、`toggleNthTask`，与桌面/手机同一套 CodeMirror 6 行为。本网页只调 `createEditor`（2026-12-07 起预览栏删除）；`renderMarkdown` 仍留在 bundle 里给三仓内置笔记页用，删它要三仓一起动 |
| 存储 | `puter.fs` + `puter.kv` | 文件是正文真相，KV 只放设置 |
| 部署 | Cloudflare Workers（静态资源） | 纯静态；无 Worker 脚本、无环境变量 |

不选 React/Svelte 的原因：当前只有一个主界面，引入框架会让样式与现有 `note.html` 分叉。若后续出现多窗格、命令面板等复杂状态，再评估 Svelte。

## 数据模型

与浏览器内置笔记库保持一致，保证以后能导入导出、甚至与桌面同步：

```
~/AppData/<app-id>/
├── notes/                  # 笔记根
│   ├── 根上笔记.md
│   └── 项目/浏览器/xx.md
└── （Puter 自己的其它数据）
```

`<app-id>` 由 Puter 按**站点 origin** 解析，不是每个用户随机分配：同一 origin 的所有用户进入同一个站点 app，各自的数据仍放在自己账号下的 `~/AppData/<app-id>/`。因此换 origin 会换 app id，也就看不到旧目录；详见「域名与 app id」。

- **身份 = 相对 `notes/` 的路径**，不以数据库 id 标识笔记。
- 文件名规则沿用桌面：单段 ≤ 100 字符，完整路径 ≤ 240，wiki 路径 ≤ 200；拒绝空段、`..`、绝对路径。
- 正文里的 `[[项目/浏览器/xx]]` 是相对笔记根的链接，不带 `.md`；根上文件才写短名。
- 反向链接、搜索、文件树都在打开时从文件重建，不持久化成真相。
- 附件第二期做；图片届时存 `notes/assets/`，读取时转 Blob URL，避免临时签名 URL 过期。

KV 建议只放这些键：

| 键 | 内容 |
| --- | --- |
| `settings` | 主题、编辑模式、侧栏宽度（AI 模型等后续再加） |
| `last-note` | 上次打开的笔记路径（可失效，打开时校验） |

## 本地文件与免登录模式

**普通网站不能静默读写任意本地文件。** 浏览器能给的本地能力只有下面几类：

| 能力 | 能做到什么 | 限制 |
| --- | --- | --- |
| 文件选择 / 拖入 | 用户选一个文件，页面读一份副本 | 只读；每次都要用户操作 |
| 下载 | 页面生成文件让用户保存 | 用户手动选位置；不能回写原文件 |
| File System Access API | 用户授权一个文件或文件夹，页面可读写真实文件 | Chromium 桌面版为主；需要用户手势和授权；Safari、Firefox 和多数手机浏览器不支持或只支持一部分；API 仍是 experimental |
| OPFS / IndexedDB | 浏览器给本站一块私有存储，可当本地数据库 | 用户看不见文件；清站点数据就删；按 origin 隔离 |

桌面/手机内置笔记页之所以能打开本地文件夹，是因为它跑在本项目自己的 WebView2 / Android 外壳里：页面只发消息，真正读写文件的是 Rust / C# / Kotlin 原生侧。普通网站借不到这层能力；如果以后把这个页面嵌进自家浏览器，可以由外壳注入桥接，但那就不是可独立部署的网页应用了。

**免登录本地模式能不能做？** 能做，但只能落在 OPFS/IndexedDB，或 Chromium 桌面的文件夹授权上：

- **OPFS + IndexedDB**：跨浏览器基线（2023-03 起），可离线，适合“本机草稿”。代价是数据按 origin 隔离、用户看不见文件、清站点数据会丢，必须提供导出/导入。换域名同样看不到旧数据。
- **File System Access API**：最接近桌面版，能直接改真实 `.md` 文件；但只有 Chromium 桌面版可靠，手机和 Firefox 不行，不能作为默认方案。
- **只用导入/导出**：任何浏览器都能用，但没有自动保存与跨设备。

**第一期建议不做免登录模式。** 理由是它会引入第二套存储与冲突规则：同一篇笔记可能同时存在于 Puter 和本机，合并、删除、迁移都要另写一套。若确实需要“先试用再登录”，更稳的做法是后加一个明确标记的「本机草稿」：数据只进 OPFS，顶部常驻提示“仅本机，清除网站数据会丢失”，并提供「导入到 Puter」；不默认双写，也不把本地存储当第二真相。

来源：[OPFS](https://developer.mozilla.org/en-US/docs/Web/API/File_System_API/Origin_private_file_system)、[showDirectoryPicker 兼容性](https://developer.mozilla.org/en-US/docs/Web/API/Window/showDirectoryPicker)、[Puter Security](https://docs.puter.com/security/)。

## 编辑与界面

复用现有编辑壳，不重写编辑器：

- 一个视图：原地渲染、原地编辑（2026-12-07 起，原来的源码 / 分栏 / 预览三档已删）。光标所在那一行显示标记，其余行按排版样式渲染；任务勾选直接回写源码（见「源码模式实时预览」与「收成单视图」）。
- `[[` 自动补全、wiki 链接点击、反向链接条、文件树。
- 保存改为**自动保存 + 手动保存**：停止输入约 800–1500 ms 后写一次；顶栏显示「保存中 / 已保存 / 保存失败」。
- 保存前用 `stat` 比对修改时间与大小；如果别的设备改过，弹出冲突选择：重新加载 / 覆盖 / 另存副本。没有冲突时最后写入者生效。
- 路径必须经过统一规范化函数再拼给 Puter，禁止把用户输入直接拼进文件路径。

移动端：窄屏（≤800px）侧栏收成覆盖式抽屉、正文始终满宽（2026-12-07 起，之前的上叠布局已删）；桌面端侧栏常驻、可收合。触摸设备（`pointer: coarse`）另有一档尺寸：列表行 42px、图标按钮 34px、弹窗按钮 40px、输入框 16px 字号（低于 16px 安卓聚焦会放大整页）、任务方框 22px，正文字号两档都是 16px。断点与内置页一致，不另造一套。

## AI 设计（后续，不排期）

第一期不接 AI；以下是后续设计，避免以后返工。

- 只做用户主动触发：选中文字 → 总结 / 改写 / 翻译 / 续写；结果可插入、替换或放弃。
- 侧栏对话可选，默认不自动把整篇笔记发出去。
- 流式输出，可取消；失败分三类提示：未登录、额度用完（402，提示去 Puter 升级或等下月）、限流（429，稍后重试）。
- 模型下拉只列少量默认模型，不把 500 个模型一次铺开。
- 明确告知：内容会离开浏览器，经 Puter 转给模型提供方；不做端到端加密。

## Cloudflare Workers 部署

部署方式是 Workers 的静态资源（Static Assets）：没有 Worker 脚本，`wrangler.jsonc` 只声明静态目录与 SPA 回退。

| 项 | 值 |
| --- | --- |
| Worker 名 | `superlight-note`（也是 `workers.dev` 子域前缀） |
| 代码仓库 | `DYD-Tech/superlight-note`，生产分支 `main` |
| Root directory | `web` |
| 构建命令 | `npm ci && npm run build` |
| 部署命令 | `npx wrangler deploy` |
| 输出目录 | `dist`（由 `wrangler.jsonc` 的 `assets.directory` 指定） |
| 预览构建 | 关闭；以后需要时在 `Settings` → `Build` → `Branch control` 打开 |
| API token | 保留默认，Cloudflare 自动生成，不用手建 |
| 预览地址 | `https://superlight-note.<账号子域>.workers.dev`，只做上线前预览与冒烟测试 |
| 正式地址 | `https://note.dydlab.com`，挂到该 Worker 的自定义域名 |
| 环境变量 | 无 |

Preview command 默认是 `npx wrangler preview`，要求 Wrangler 4.135 以上；仓库锁定 4.171，满足要求。预览构建关闭后它不会执行，以后打开预览构建也不用改。

**域名与 app id（重要）**

结论：**换域名主要影响的就是 app id 和它对应的数据目录。** Puter 按站点 origin 解析 app，`note.dydlab.com` 与 `superlight-note.<账号子域>.workers.dev` 是两个不同的 app，`~/AppData/<app-id>/` 也是两套目录；在预览域名上写的真实笔记，正式域名看不到。

这里的 origin 指“协议 + 主机名 + 端口”，不是 `dydlab.com` 这个可注册域。`note.dydlab.com`、`www.dydlab.com`、`dydlab.com` 是三个 origin、三个 app；只有路径或查询串不同（例如 `/a` 与 `/b`）仍算同一个 app。`http://` 与 `https://` 也算两个 origin，默认端口省略不影响判断。

为什么：

- 官方文档写明：没有注册成 app 的网站，第一次有用户从该页面登录 Puter 时，会获得一个 app；这个 app 的 `name` 和 `title` 都等于它的 uid（[Apps get](https://docs.puter.com/Apps/get/)）。
- 后端 `AuthService.appUidFromOrigin(origin)` 先查 `index_url` 与该 origin 匹配的 app，返回它的真实 uid；查不到就用 UUIDv5 从 origin 派生一个确定性的 `app-<uuid>`。所以同一 origin 每次登录得到同一个 uid，换 origin 就换 uid。
- 登录令牌里的 `app_uid` 决定数据沙箱；前端 `?puter.app.id=` 或 `setAppID()` 只能改前端变量，会被登录返回的 `app_uid` 覆盖，不是换身份的手段。

**可以自己创建 app 吗？** 可以，但只能选名字，不能自选 uid：

- `puter.apps.create(name, indexURL)` 创建一个指向自己站点的 app；`name` 全局唯一，形如 `app-<uuid>` 的名字会被拒绝，返回结果里的 `uid` 由 Puter 生成（[Apps create](https://docs.puter.com/Apps/create/)）。
- 如果该 origin 已经有登录时自动生成的 bootstrap app，再创建同 `indexURL` 的 app 会走认领/合并路径：源码只允许吸收这种未认领的 origin bootstrap 行，uid 通常保持 origin 派生值；普通同 owner 的 app 不允许共享 `indexURL`。合并后存活 app 的数据保留，被删源 app 的 KV 数据与共享会移除。
- 创建 app 本身要登录；因此不要试图靠“先手动建 app 还是先登录”来控制 uid。代码只需要运行时读取，不写死。

**可以用自动分配的 app id 吗？** 可以：

- 运行时用 `puter.appID` 读取当前 app id（[Utils appID](https://docs.puter.com/Utils/appID/)），或用 `await puter.apps.get(location.origin)` 取 `uid`、`name`。读写路径用 `puter.appDataPath` 或直接拼 `~/AppData/<puter.appID>/`，不要硬编码具体 uid。
- 如果“浏览器的 app id”指内置助手页的 app：Android 助手在内置页 `https://app.superlight` 调 `puter.auth.signIn()`，把用户 token 交给原生侧；AI 请求只带 `Authorization: Bearer <token>`，没有调用 `apps.create`，也没有保存或复用 app id。这个 origin 在 Puter 眼里会派生/创建一个 app，但它是内置页的沙箱，不是已注册、可选、可跨 origin 复用的身份。网页版在 `note.dydlab.com` 登录时仍是另一个 app id；两者共享的是 Puter **账号**，不是 `~/AppData` 目录。
- 每个用户的笔记仍在各自 Puter 账号的 `~/AppData/<app-id>/` 下；站点 app 只是同一 origin 的共用身份，不是共享数据。

**不要随意改已有数据 app 的 `indexURL`：** 文档明确说改 `indexURL` 可能把 app 合并到该托管 origin 的已有 app，返回的 app 可能具有不同的 UID（[Apps update](https://docs.puter.com/Apps/update/)）。已有真实笔记后，优先导出/导入迁移，不要拿改 `indexURL` 当搬家手段。

**操作顺序：**

1. 先部署 Worker，拿到 `https://superlight-note.<账号子域>.workers.dev`，只做页面加载、登录弹窗、CSP 等冒烟测试；不要在这里写真实笔记。
2. 在同一个 Worker 上添加 Custom Domain `note.dydlab.com`，等 DNS 与 HTTPS 生效。
3. 在 `note.dydlab.com` 上完成第一次真实登录，记录 `puter.appID`、`puter.appDataPath`、`await puter.apps.get(location.origin)` 的 `uid`/`name`，写读一个测试文件，刷新后确认 app id 不变。
4. 可选：把 `workers.dev` 预览地址 301 到 `note.dydlab.com`，避免有人把预览域名当入口。预览域名上只有测试数据，迁移成本为零。

具体的 Cloudflare 后台操作见本文末尾「上线操作清单」。

**现行 `_headers`**

```
/*
  Content-Security-Policy: default-src 'self'; script-src 'self' https://js.puter.com; connect-src 'self' https://api.puter.com https://*.puter.com https://*.amazonaws.com; img-src 'self' data: blob: https://*.puter.com; style-src 'self' 'unsafe-inline'; font-src 'self'; frame-src https://*.puter.com; object-src 'none'; base-uri 'none'
  Referrer-Policy: strict-origin-when-cross-origin
  X-Content-Type-Options: nosniff
```

- `connect-src https://*.amazonaws.com`：**必须有。** `fs.write` 的流程是先用 `api.puter.com` 换一条预签名地址，再由浏览器把文件内容直接 PUT 到 Puter 分配的 S3 桶（实测为 `puter-london.s3.eu-west-2.amazonaws.com`）。不放行时浏览器在请求发出前就拦下，SDK 只报 `Network error during signed upload`（HTTP 状态 0），看起来像网络错误。CSP 通配符只能放在最左一段，写不出 `puter-*.s3...`，而桶和区域由 Puter 按访问位置分配，所以只能放宽到整个 `amazonaws.com`。
- `style-src 'unsafe-inline'`：CodeMirror 运行时注入样式，需要放开。
- `frame-src https://*.puter.com`：登录/授权界面可能用 iframe，按实际网络请求收紧。
- **不要设置 `Cross-Origin-Opener-Policy: same-origin`**：登录弹窗要靠 `window.opener` 与主页面通信，`same-origin` 会切断这条通道。需要 COOP 时用 `same-origin-allow-popups`。
- 后续接入图片/附件时，预览若也走 S3 直链，`img-src` 同样要补。

## 目录结构（当前）

```
web/
├── index.html              # 应用壳：侧栏文件树、文档区、登录门、新建对话框
├── package.json
├── tsconfig.json
├── vite.config.ts
├── wrangler.jsonc          # Worker 名、静态目录、SPA 回退
├── public/
│   ├── _headers            # CSP、Referrer-Policy 等响应头
│   └── note-editor/        # 编辑器 bundle，从 tools 产物手工复制（见下）
└── src/
    ├── main.ts             # 启动、登录门、文件树、打开/保存、新建
    ├── puter.ts            # Puter 类型、SDK 加载、错误文案
    ├── vault.ts            # 笔记根 notes/ 的列目录、读、写、新建
    ├── editor.ts           # 懒加载 bundle，取 createEditor
    ├── mock.ts             # 仅开发模式的本地假存储（?mock=1）
    ├── style.css
    └── vite-env.d.ts
```

`public/note-editor/` 的文件来自 `tools/note-editor-bundle/tmp/note-editor/`，三件（`note-editor.min.js`、`VERSION`、`README.md`）原样复制：

```bash
cp tools/note-editor-bundle/tmp/note-editor/{note-editor.min.js,VERSION,README.md} web/public/note-editor/
```

Cloudflare 构建只跑 `npm ci && npm run build`，不跑 bundle 打包；更新编辑器后必须重新复制并提交这三个文件。改编辑器要同时改 bundle 源码与三处浏览器仓的副本，最终以本仓 `tools/note-editor-bundle` 为准。

### 开发用 mock 存储

`npm run dev` 后访问 `http://localhost:5173/?mock=1`：页面用一个内存假存储顶上 Puter，预置三篇笔记，不登录、不联网、不花额度，刷新即重置。判断条件是 `import.meta.env.DEV` 且查询串带 `mock`，生产构建里这段代码会被整段剔除（`npm run build` 产物中搜不到 `app-mock`）。

## S0 实测记录（2026-12-06，已完成）

页面是 `web/` 下的 Vite 骨架：登录门、站点身份读数、沙箱探针（写入并读回 `s0-probe.txt`）。先在 Dev Center 建了 `superlight-note`（Index URL `https://note.dydlab.com/`）再首次登录，认领生效。

| 项 | 读数 |
| --- | --- |
| 站点 origin | `https://note.dydlab.com` |
| `puter.appID` | `app-8c6d7fc1-3451-45c0-ad35-09ca972a6dba` |
| `puter.appDataPath` | `~/AppData/app-8c6d7fc1-3451-45c0-ad35-09ca972a6dba` |
| `apps.get(origin)` 的 uid | 同上 |
| `apps.get(origin)` 的 name | `superlight-note`（可读名，不是兜底行的 `name=uid`） |
| `apps.get(origin)` 的 index_url | `https://note.dydlab.com/` |

- 两个不同的 Puter 账号在同一 origin 读到同一个 app id，但写入路径各自在 `/<各自用户名>/AppData/app-8c6d…/` 下：站点身份共用，数据按账号隔离。
- 刷新页面后 app id 与首次记录一致（页面提示「与上次记录一致」）。
- 写入 44 字节、读回一致。`stat` 的修改时间是 Unix 秒（如 `1796540980`），不是 ISO 字符串。
- 第一版 CSP 没有放行 S3，写入在直传预签名地址这一步被 `connect-src` 拦下（`Network error during signed upload`，状态 0）；放行 `https://*.amazonaws.com` 后两个账号都成功。详见上文「现行 `_headers`」。
- 额度耗尽的账号写入仍然成功，但 Puter 会自己弹 "Out of Usage"（"files and saved data keep working for a limited time"）。即存储有保底额度：额度用完后还能读写一段时间，之后才会真正失败。产品里遇到写入失败要按 HTTP 402/413 提示，不要当网络错误处理。

### 用量实测（2026-12-06，0 credits 账号）

`puter.auth.getDetailedAppUsage(puter.appID)` 的读数，`unit: credits`：

| 项 | 次数 | 计费 | 说明 |
| --- | --- | --- | --- |
| `storage:write:ops` | 3 | 0.06 | 每次写文件约 0.02 credits |
| `storage:delete:ops` | 2 | 0 | 页面从未调用删除；应是服务端覆盖已有文件或清理上传的内部记账 |
| `storage:read:ops` | 1 | 0.004 | 读回一次 |
| `egress:bytes` | 40,590 字节 / 9 个响应 | 0.015 | 约每 MB 0.39 credits；读大笔记时这部分会超过操作费 |
| 合计 | — | 0.079 | |

账号仪表盘上的 `kv:read` 187 / `storage:read:ops` 90 不在这份明细里。该接口只统计当前应用，说明那些来自 Puter 桌面/仪表盘或同一账号上的其它应用，不是笔记页。

对 S1 的约束：自动保存防抖（一次保存约 0.02 credits，别写循环）；把已读笔记留在内存，切换标签不重读；egress 按字节计，重复打开大笔记比操作费更贵。

## S1 第一刀记录（2026-12-06）

本刀交付：文件树、打开、Markdown 编辑（当时是源码/分栏/预览三档，2026-12-07 收成单视图，见「收成单视图」）、自动保存、新建笔记、冲突提示。改名、删除、搜索、wiki 链接留给后续刀。

**关键做法**

- 笔记根为 `notes/`，相对路径即身份。树只列 `.md` 文件，目录由路径归组显示（空目录暂不显示）；新建只允许根目录单段名称，拒绝 `/ \ : * ? " < > |`，重名靠 `overwrite: false` 拦截。
- Puter 的 `FSItem.path` 可能带用户名前缀或 `~`，统一从 `/AppData/<appID>/notes/` 标记处截出相对路径；`isDir` 与 `is_dir` 两种写法都认。
- 全页只建一个 CodeMirror 实例，切换笔记用 `setDoc()`；切换时抑制 `onChange`，避免把加载内容误标成未保存。
- 自动保存：停止输入 1 秒写一次，`Ctrl/Cmd+S` 立即写。写前先 `stat` 比对 `modified` 与 `size`，与打开时基准不一致就停在冲突条，给「重新加载 / 覆盖保存」两个动作。代价是每次保存多一次读操作（约 0.004 credits），换来跨设备修改可发现。
- 上次打开的笔记记在 `localStorage`，刷新后自动回到原笔记；窄屏（≤800px）侧栏改为覆盖抽屉、正文始终满宽（见「侧栏收合与窄屏抽屉」）。

**本地验证（mock 存储）**

- `npx tsc --noEmit` 与 `npm run build` 通过；产物中搜不到 mock 代码。
- 点验：打开笔记后正文与预览一致；插入文字约 1 秒后显示「已保存」；切到另一篇再切回，修改仍在（写入已落到存储层）；三种模式的显示/隐藏关系正确；新建空笔记出现在树中并自动打开；重名提示「已有同名笔记」；从存储层模拟另一设备写入后继续编辑，出现「文件已被其它设备修改」，「重新加载」取回外部内容、「覆盖保存」写入本地版本；控制台无报错。
- 533×633（内置浏览器面板，窄屏单列）与 1254×800（headless Chrome 经 CDP，桌面双栏）都目视过；断点按 800px 切换。

**真实账号验收（2026-12-06，用户实测）**

1. 线上用真实 Puter 账号走通：新建、编辑、自动保存、刷新不丢。
2. 两台设备同账号可见同一文件。
3. 手机浏览器登录弹窗仍是 S0 遗留项，待验证。

## Notion 风格皮肤（2026-12-06）

参考 `https://github.com/DYD-Tech/superlight-notion`（React + react-notion-x 的 Notion 客户端），只搬视觉规则，不引它的依赖：

- **可直接用**：`src/index.css` 的 light/dark 色板（页面 `#ffffff` / `#191919`、侧栏 `#f9f8f7` / `#202020`、240px 侧栏、45px 顶栏、30px 树行、4–6px 圆角、字体栈）。**颜色后来按今日 Notion 又校正过一轮**（2026-12-07，正文 `#2c2c2b`、边框 `#e6e5e3`、动作蓝 `#2783de`），细节见下面「整站样式对齐 Notion」的配色审计一节。
- **照数值复刻**：正文排版来自 `react-notion-x` 8.0.8 的 `styles.css`——16px/1.5 正文、720px 内容宽（本站后来按用户要求取 900px，见「正文列加宽」）、标题 1.875/1.5/1.25/1.15em、行内代码红字 `#eb5757` + `rgba(135,131,120,.15)` 底、代码块 `#f7f6f3`、引用 3px 左边线、链接继承文字色 + 细下划线。它的 `.notion-*` 类绑在 react-notion-x 的 DOM 上，我们不用，只把数值写进自己的选择器。
- **不适用**：数据库表、PDF 卡片、react-notion-x 的侧栏抽屉与面包屑组件；我们的文件树与顶栏保持自己的 DOM。（窄屏抽屉后来照 `src/index.css` 自己实现，不用 rnx 组件，见「侧栏收合与窄屏抽屉」。）
- 编辑器是 CodeMirror：把 bundle 的 `--text/--dim/--accent/--chip` 映射到 Notion 色板，隐藏行号、去掉活动行底色；标题字号、行内代码红字、引用左边线在 `.cm-md-*` 上补齐；`--page-width` 让正文落在居中内容列（现为 900px）。
- 验证：`npx tsc --noEmit`、`npm run build` 通过；浅色与深色、1280 宽与 533 宽、源码/分栏/预览、新建弹窗都目视过；控制台无报错。登录门只在未登录时出现，mock 下看不到，样式按同一套 token 编写，待真实退出登录时复核。

### 侧栏二次对齐（2026-12-06）

第一轮皮肤只换了色板和字号，侧栏的**列位与底部结构**仍是我们自己的样子。这次照参考仓 `Sidebar.tsx` + `src/index.css` 的数值对齐：

- **首行与顶栏同高**：`.side-head` 与 `.doc-head` 同取 `--topbar-height`（45px），左右内缩也相同（左 16px、右 12px），两行图标与标题落在同一条水平中线上；2026-12-07 用户指出侧栏那一行偏高，实测旧值 38px（`padding: 10px 8px 4px`），改为固定 45px 后两栏中心线都在 22.5px（`agent-workspace/head-align.mjs`，读数 `style-audit/head-align.json`）。（同日侧栏顶栏改为纯图标行，应用名已去掉，见「侧栏收合与窄屏抽屉」。）
- **两条竖线**：参考仓的行首留了 20px 折叠箭头位（`pad = 8 + level*16`，再加 20px chevron），我们没有逐行折叠，就用同样的缩进把图标落在 36px、标题落在 58px（`main.ts` 里行内缩进改成 `28 + depth*16`）。分组题注按参考仓的 `.sidebar-heading` 落在 14px，比图标更靠左（`6 + depth*16`），不再和图标错位。
- **底部换成 workspace 行**：原来是「账号文字 + 退出」一行加孤零零的「诊断」。现在按参考仓 `.sidebar-footer`：20px 圆角头像块（浅色底 `#5f5e59` 白字、深色底 `#8e8b86` 深字，取账号名首字母）+ 14px/500 账号名，下面一行小按钮（12px、`--sb-label`、6px 圆角、hover `--sb-hover`）。「诊断」保留原来的 `<details>`，合着时和「退出」排在同一行，展开后独占一行把 appID 和用量往下摊。
- 参考仓侧栏顶部还有一个搜索框（28px、`Ctrl K`）。搜索是 S1 没做的功能，不放一个假框，等功能落地时一起加。
- 验证：headless Chrome + CDP 量过浅色/深色的实际矩形与取用色值（首行 45px、行 30px、图标 x=36、题注 x=14、头像 20×20、hover 底色 `#eeeceb`），目视浅/深两张截图与展开诊断的截图；`npx tsc --noEmit`、`npm run build` 通过，产物不含 mock。手机与小窗（≤800px 侧栏折到顶部）未重新目视，待验。

## 页标题用文件名（2026-12-06）

用户要求：文件名就是标题，要像 Notion 那样显示在正文上方。

- **标题从哪来**：`openNote()` 里把去掉 `.md` 的文件名同时写进顶栏 `#doc-title` 和正文上方的 `#page-title`。没打开笔记时 `.doc-body` 整块隐藏，标题自然不出现。现在标题是只读的：改名是 S1 剩下的功能，需要 `puter.fs.rename`，做完才能把「编辑标题＝改文件名」接上。
- **数值出处**：react-notion-x 8.0.8 `styles.css` 的 `.notion-title` 是 `2.5em`（=40px）、`line-height:1.2`、`font-weight:600`（`styles.css:478-484`）。参考仓覆盖成 700（`superlight-notion/src/index.css:884`）。这一处后来改按今日 notion.site 的实测取 700（N，2026-12-07），见下面「整站样式对齐 Notion」；先前自补的 `-0.02em` 字距也已删（那是参考仓另一处大标题的写法，不是 `.notion-title` 的）。窄屏不再单独降字号，先前那档 32px 是自定值，已随对齐删掉。
- **标题随正文滚走（第二轮改）**：第一版把标题钉成正文上方的独立网格行，用户指出 Notion 的标题会跟着内容一起往上划出视野，钉住的行为不对。参考仓的结构证实了这点：它的页标题由 react-notion-x 渲染在 `.page-canvas` 里面（`superlight-notion/src/components/PageView.tsx:395`），滚动的是整篇文档，标题只是文档的第一块；只有顶栏和侧栏 `position: sticky`。
- **本仓怎么实现滚动**：编辑器和预览是两个各自滚动的容器，不能真把标题塞进去（那会让 CodeMirror 丢掉按视口裁剪行的虚拟滚动，长笔记会卡）。改成：`.doc-body` 设 `overflow: hidden`，标题绝对定位浮在正文上方，脚本 `syncPageTitle()` 把当前栏的 `scrollTop` 取负写进标题的 `transform`，于是标题和第一行文字一起上移、一起被顶栏下沿裁掉。两栏的滚动容器各挂一个 passive `scroll` 监听，切模式和换笔记时再手动同步一次。
- **间距恒定的办法**：标题的上边位置和整带高度做成两个变量 `--title-top` / `--title-band`，正文容器的顶部内边距直接引用 `--title-band`。带高 = 上边 + 字身 1.2 倍 + 下边，所以无论滚到哪里，标题底到第一行文字顶的间距是常数：单栏 12px、分栏 8px、窄屏 7.6px（实测 scrollTop 0/60/400/3878 四档都不变）。
- **分栏时标题只盖左半边**：`.doc-body[data-mode="split"] .page-title { right: 50% }`。右栏自己滚，文字会滚到标题带的位置，横跨两栏的标题会压住它。窄屏竖排不分行，媒体查询里把 `right` 收回 0。
- **顺带修的两条**：① 源码列原来用 `max-width: 720px` + 内边距 48px，文字比预览列偏右 48px；改成和预览同一套算法 `padding: var(--title-band) max(48px, (100% - var(--page-width))/2)`，标题、源码、预览左边缘同线。② 窄屏（≤800px）`.app` 竖排后 `.doc` 缺 `min-height: 0`，被内容顶高、滚动条跑到整页上，正文栏自己不滚、标题也就不跟着走；补上后实测栏内 `clientHeight 483 / scrollHeight 2347`。
- **仍然存在的差异**：正文里自己写的 `#` 一级标题会和文件名标题各显示一次（Notion 的页标题不在正文里）。要不要在两者相同藏掉一个，等定完改名交互再决定。
- 验证：headless Chrome + CDP 写了 60 段长笔记，在 source/preview/split 三档分别滚到 0/60/400/末尾，量标题矩形、首行位置、间距和 `transform`（产物 `agent-workspace/title-scroll.json`）；超长标题（31 字）在分栏下实测右边缘 760 = 分栏线 760、不越线，单栏下截成省略号（`split-title.json`）；窄屏、深色截图目视。`npx tsc --noEmit`、`npm run build` 通过（CSS 14.89 kB），产物不含 mock。手机真机未看。

## 块级排版对齐 Notion（2026-12-06）

用户要求「好好研究 Notion 的样式再对齐」。调研到的可用数值全部来自本地两份权威来源，逐条写进 CSS 注释：`agent-workspace/rnx/package/src/styles.css`（react-notion-x 8.0.8，3605 行，Notion 页面 CSS 的移植）和 `agent-workspace/superlight-notion/src/index.css`（参考仓自己的覆盖）。公开网页侧只找到定性说明（字号大小、宽页/适应屏幕开关），没有第一方数值 CSS，见 [字体、排版与主题](https://www.notion.com/help/customize-and-style-your-content) 与 [写作与编辑基础](https://www.notion.com/help/writing-and-editing-basics)。

本轮按数值改到的（括号里是 rnx `styles.css` 行号）：

| 项 | 取值 | 出处 |
| --- | --- | --- |
| 每个块上下留白 | 3px | `.notion > *`（:152），编辑器和预览同一档 |
| 正文行高 | 1.5（原 1.65） | `.notion`（:143） |
| 各级标题 | h1 1.875em / h2 1.5em / h3 1.25em，上边距 1.08/1.1/1em，下边 1px、内边距 3px | :501/:525/:529/:493 |
| 列表 | 上下 0.6em、无序左缩进 1.7em、有序 1.6em、条目内边距 6px | :855/:861/:867/:882 |
| 引用 | 上下 6px、内边距 .2em .9em、3px 左边线 | :753 |
| 代码块 | 上下 4px、内边距 1em、圆角 8px、`tab-size: 2`、85% 字号 | :937 |
| 表格单元格 | 内边距 5px 8px 6px、14px | :1677 |
| 链接 | 继承文字色、0.05em 细下划线、透明度 0.7 | :772 |
| 任务列表 | 勾选框右留 8px；勾掉的整条划删除线、透明度 0.375（2026-12-07 已换成：文字局部淡 37.5%＋删除线、方框不淡，任务行 30px，见下节「整站样式对齐 Notion」） | :2205/:2186 |
| 分割线 | 上下 6px、1px 边线 | :764；边线色参考仓 `index.css:885` 用 `--divider`，与我们的 `--line` 同值 |

故意没照抄的三处，都写进了代码注释：① rnx 的引用块字号放大到 1.2em（:753），没有第一方证据说明现在的 Notion 还放大引用，为了密度不跟；② 行内代码圆角 rnx 用 `--notion-corner-radius`（8px，:841），我们编辑器和预览统一保持 4px，内部一致优先；③ 勾选框用原生 13px，Notion 是 16px 自绘，换它要连勾选态一起自绘，不值（2026-12-07 已换：自绘 16px，见下节「整站样式对齐 Notion」）。内容宽 `--page-width` 原定 720px（与 rnx :89 一致），2026-12-07 按用户要求改为 900px，见「正文列加宽」。

验证：CDP 造了一份覆盖标题/列表/引用/代码/表格/分割线/任务项/行内代码/链接的样例笔记，逐条读回 `getComputedStyle` 对照上表（产物 `agent-workspace/blocks.json`、截图 `blocks-top.png`、`blocks-bottom.png`）；勾选态实测 `line-through` + `opacity 0.375` + `list-style: none`。手机真机未看。

## 源码模式实时预览（2026-12-06）

用户要求编辑时（源码模式）看到的样子尽量等同预览。做法在共享 bundle 的 `livePreviewPlugin`，不引额外预览库，仍是同一个 CodeMirror 实例：

- **光标/选区所在行**保留原始 Markdown 标记，透明度 0.38，仍可直接编辑。
- **其它行按预览渲染**：标题字号与字重、粗体/斜体/删除线、行内代码（红字灰底）、`==高亮==`、引用左边线、列表换成 `•`/序号并左缩进 24px、任务列表显示复选框、链接与 `[[wiki]]` 加下划线、围栏代码块把围栏行内容隐藏并给整块加代码底色。
- 点任意行，该行立即恢复原始标记；移走光标，该行回到预览样式。装饰随选区、视口与文档变化重建。

限制（本刀明确不做）：

- 图片仍按源码显示（`![]()` 只显示 alt 文本和标记）。
- 表格已改成真正的表格排版，见下一节「源码模式表格排版」。
- 围栏代码块在光标不在块内时只隐藏围栏行文字，行本身保留（顶部/底部留白）；光标移到围栏行会恢复 ` ```js`。
- 光标进入某行时该行标记出现，文字会有一次横向位移；这是实时预览的固有行为。

验证（headless Chrome CDP，mock 存储）：欢迎页的标题、列表、引用、行内代码、围栏代码块、wiki 链接；任务页 3 个复选框与点行恢复序号；暗色模式；输入后约 1 秒显示「已保存」；控制台无报错。`npx tsc --noEmit` 与 `npm run build` 通过。手机浏览器未验。

同一 bundle 已同步到 C#、Rust、Android 三仓的内置笔记页，并给三仓 `note.html` 补了列表与代码块的配套 CSS；三端源码模式同样进入实时预览，真机效果待验证。

## 源码模式表格排版（2026-12-06）

用户要求「把表格也渲染成最终样式，而不是源码」。改动全在共享 bundle（`tools/note-editor-bundle/src/index.js` 的 `addTableDecorations`），宿主页不用加 CSS。

做法：

- 语法树里 `Table` 节点一次给出整表，按行拆。**每行**是一个 `Decoration.line`，加 `.cm-md-table-row` 变成 flex 容器；**每个单元格**是一个 `Decoration.mark`，被 flex 块化成一个列；**竖线**留着但压成零宽（`.cm-md-td-pipe`：颜色透明 + `letter-spacing:-1em`，字号保持正常，既不显示也不占宽；语法高亮会在竖线外面再套一层自带灰色的 span，所以这条规则要连直接子层一起写）；每根竖线归**它右边那一格**（行尾那根留给末格），这样「向右跨过竖线」那一步一次按键就到下一格；向左跨和行尾那一步的空步靠方向键处理补掉，见坑⑦；**分隔行**（`|---|---|`）整行压成 0 高，表头下面那条线由首个数据行的上边线提供。
- 列宽一次算好：用 canvas `measureText`（14px，表头按 500 字重）量每列最宽内容，夹在 40–400px，再加 17px 单元格内边距，写成 `flex: 1 1 <基准>px`。同一张表每行拿到同一组基准，所以列位置逐行对齐。
- 对齐按 GFM 语义：`:--` 左、`--:` 右、`:-:` 中，落到单元格的 `text-align`。
- **畸形表退回源码**：只有每行段数与分隔行列数一致、且每个分隔格都匹配 `/^:?-+:?$/` 才渲染，否则整表按源码显示。这和 [CommonMark 讨论里那位实时预览作者](https://talk.commonmark.org/t/three-things-i-decided-not-to-parse-building-a-live-preview-editor/9126)的做法一致——不给半成品排版。
- **编辑行（光标所在那一行）不塌，格间分割线是一根画出来的 `|`**：flex 网格、表头底色、列宽与其余行完全一致；相邻格之间那根 1px 线在这一行左右两侧一起透明（只改颜色不改宽度，格子尺寸不动），改由每格右边缘的 `::after`（首格再补左边缘的 `::before`）画一个 `|` 当分割线，透明度 0.35、垂直居中，所以比格子（33px）短，正好当「这一行在编辑」的记号。**口径是 `|` 替代边线，端头也不例外**：这一行连表格外框（首格左边、末格右边）一起透明，整行只剩画出来的 `|`，不再有 1px 竖线。
- **为什么分割线不用真实竖线字符摆上去**：用户反馈「光标要永远和字在一块，不要跑到 `|` 那一边；文字和 `|` 中间间距很大，光标有时贴文字、有时贴线」。两件事会造成这个观感：① 把竖线字符绝对定位钉到分割线上，CM6 的光标矩形按字符实际画出的位置算，光标走到该字符上就被带到格子另一头（实测 639，而文字尾在 443）；② 用 `Decoration.replace` 整根抹掉竖线，格子里行末那个空格就成了「行末空格」被折叠，光标停在竖线前一位时浏览器给的矩形是整个格子的右边缘，同样落到分割线上。现在的做法是竖线字符留着但压成零宽（不显示、不占宽），它排在空格后面，空格就不再是行末空格，折叠不发生，光标经过竖线两侧都贴文字。备选是「编辑行不显分割线、只留 1px 边线」，用户当时否掉了，理由是看不出哪一行在编辑。
- 分隔行是唯一的例外：它平时压成 0 高，光标落上去时整行还原成 `| :- | :-: | --: |`，那是改对齐唯一的入口。实测方向键会跳过它（0 高的行 `cursorDown` 不停），要改对齐得**从表头拖选到数据行**，选中范围覆盖到它时它就显出来（实测高度 30、`cm-activeLine`，产物 `agent-workspace/table-sep.json`、截图 `table-sep-drag.png`）。

数值来源仍是 rnx `styles.css`：行 `display:flex`（:1672）、单元格内边距 5px 8px 6px 与 14px（:1677）、末格不画右边线（:1688）；表头底色取 `--field`、字重 500，与预览的 `th` 同一档。因为 Notion 的表格块占满正文那一列（:1667），预览侧 `.preview table` 从按内容收缩改成 `width: 100%`，两边才对得上。

故意偏离社区做法：[`codemirror-live-markdown` 的 ROADMAP](https://github.com/blueberrycongee/codemirror-live-markdown/blob/main/ROADMAP.md) 里表格是「整块 widget + 点进去编辑单元格」，社区也有[把表格做成独立控件](https://discourse.joplinapp.org/t/plugin-rich-tables-table-editing-rendering-in-markdown-editor/48101?page=2)这条路。widget 是一块不可编辑的黑盒，和本插件「逐行装饰、活动行显出标记」的模型冲突，所以自研了 flex 行方案；代价是列宽靠测量而不是真表格布局，长内容换行时列宽不跟着重算。

踩到的八个坑（都写进代码注释）：① `Decoration.set(ranges, true)` 的第二参是「让它排序」，不是「已经排好」。表格装饰按整表一次性推出、顺序和语法树遍历交错，不传 `true` 就抛 `Ranges must be added sorted by 'from' position and 'startSide'`，CM 报成 plugin crashed。② 单元格 mark 的区间要吞掉紧邻的竖线，好严格包住里面的行内标记——否则 `|**x**|` 这种整格加粗时两个区间完全相同、谁在外层不确定，flex 项落到内层 span 上、列宽失效。③ 但吞法不能两侧都吞：同一根竖线被相邻两格同时吞，两格区间重叠，CM6 会把右格的 span 嵌进左格，右格就不再是行的直接 flex 项，列宽同样失效。④ 竖线别用 `Decoration.replace` 抹掉（原因见上两条），要压成零宽留着。⑤ 藏竖线别用 `font-size:0`：光标矩形的高度跟着那一位上字符的字号走，字号 0 会把光标压成 0 高，用户看到的就是「光标跨 `|` 的时候丢了」——x 还在（443），只是画不出来。字号保持 14px，用透明色＋`-1em` 字距抵掉宽度。⑥ 只给 `.cm-md-td-pipe` 本身写 `color: transparent` 遮不住字形：语法高亮（`ͼx ͼ12`，实测 `rgb(139,147,158)`）会在竖线外面再套一层 span，外层透明、内层照样画出来，看着就像「藏好的竖线又贴着文字冒出来了」。选择器要写成 `.cm-md-td-pipe, .cm-md-td-pipe > *`。用 `font-size:0` 时不会露出来，是因为字号 0 会继承到内层，字形压根没尺寸——这也是坑⑤和坑⑥会串在一起的原因。⑦ 竖线归哪一格不是随便定的：光标矩形按字符画出的位置走，竖线夹在两格文字中间，归左格时「过了竖线」那一步仍停在左格文字尾（实测竖线前一位 443、竖线后一位还是 443，再按一次才跳到 756），用户看到的就是「按了没动，下一次凭空跳一大截」。改成**每格吞自己左边那根、末格再吞行尾那根**（行尾那根不给下一格，是因为没有下一格；留着不装饰就多出一个匿名 flex 项、分走一列宽度），这一步直接落到右格内容开头（443 → 752.8 → 756.1）。零宽竖线放在格子内容开头不影响居中/右对齐的排字：同一份文档里 `' 3 '` 改前改后都在 753–768。**但归属只能修好一个方向**：竖线夹在两位光标之间，CM6 的光标贴合方向（affinity）按「从哪边走过来」给矩形，所以向左跨每格开头那根仍留一次空步（实测 1080.5 → 1080.5 → 763.7），行尾那根也是（1110 → 1110）。这一步不再靠摆放归属去凑，改由方向键处理 `arrowSkipPipe`（配 `gridPipesAt`）补掉：向左跨每格开头那根、向右只跨行尾那根——格首那根不跨，因为向右走到它右侧已经落在这一格内容开头，本来就该停那儿（用户 2026-12-06 定的口径）。`gridPipesAt` 与装饰走同一个 `tableShape` 形状门，畸形表里方向键行为完全交回默认。带 Shift 时同一套规则（只在「继续往外扩」那一头接管，往回收按默认逐字退），否则选中会停在看不见的位置上、看着像按了没动。键位要包 `Prec.high`，否则宿主页同一批 extensions 里的 `defaultKeymap` 先命中。取 `Table` 节点区间时只能在 `iterate` 回调里把 `node.from/to` 抄成数字——那个 `SyntaxNodeRef` 是复用的临时对象，出了回调它的位置就不认了（写成存节点的话，`gridPipesAt` 对每个位置都返回空，症状是方向键全废）。另外选择器要带 `.cm-line`（`.cm-line.cm-md-table-row`），否则宿主页 `.editor-host .cm-line` 的 3px 上下留白压不住，分隔行高度实测 6px 而不是 0。⑧ 主题样式那张表里**同一个选择器不能写两个键**：把「编辑行外框也透明」这条单独加一行、和已有的 `.cm-line.cm-md-table-edit .cm-md-td`（只有 `position: relative`）撞成重复键，后者整条被静默吞掉，`::after` 失去定位基准，画出来的 `|` 不再落在格子边界上。症状是「分割线跑到别处」而不是报错。做法：改颜色就并进同一条声明里；要压过 `.cm-line.cm-md-table-row .cm-md-td` 的三枚类边框规则，把选择器写成四枚类（`.cm-line.cm-md-table-row.cm-md-table-edit .cm-md-td`），别靠样式表的书写顺序。

验证（headless Chrome + CDP，mock 存储）：4 列表格逐行读回单元格 x 位置 400/548/696/844 完全一致；表头底色 `rgba(55,53,47,.04)`＝`--field`、边线 `rgba(55,53,47,.09)`＝`--line`、字号 14px、内边距 5px 8px；分隔行高度 0；左中右三档对齐生效；畸形表（某行 2 段 vs 3 列）保持 `display:block` 且竖线可见；窄屏 533px 与分栏模式列位置逐行一致（分栏左右两栏表格同为 456px）；暗色截图目视；控制台无报错。整格加粗那种行也复核了（探针 `agent-workspace/check-table.mjs`，产物 `table.json`）：粗体 span 的父节点仍是行本身（`boldCellParent` 读回 `cm-line cm-md-table-row cm-md-table-head`），说明单元格仍是直接的 flex 项（坑③没复发）；改归属后单元格文字变成「`| 甲`」开头，即竖线已在格子里 ✓。光标贴文字这一版复测（3 列表格，探针 `agent-workspace/caret-on-pipe2.mjs`，产物 `caret-text-side.json`、截图 `caret-text-side.png`、`caret-text-side-dark.png`）：编辑行单元格仍是 400-640/640-880/880-1120，零宽竖线落在 409/743/1076/1111、宽度 0（竖线改归它右边那一格之后，中间两根落到右格内容开头）；`::after` 读回 `content:"|"`、`opacity 0.35`，首格另有 `::before`，所以四根分割线画在 400/640/880/1120；边框逐格读回＝编辑行每格左右都是 `rgba(0,0,0,0)`（透明但保留 1px 占位，格子尺寸不动），非编辑行仍是 `rgba(55,53,47,.09)`，暗色对应 `rgba(255,255,255,.09)`；端头用像素证实「只有 `|`、没有框线」（探针 `agent-workspace/edit-row-ends.mjs`，产物 `edit-row-ends.json`、`edit-row-ends.png`）：非编辑行 x=400 与 x=1119 各 31 个深色像素（整行高的 1px 线）、内侧 401–403/1116–1118 零墨迹，编辑行同一两处 0 个深色像素，`|` 落在 402/403 与 1117、14 像素高；从行首按 → 走 18 步（`→`×16 后越到下一行），光标 x 依次 408/412/426/440/443/753/756/764/767/1081/1084/1089/1097/1100/1107/1110，然后 405/405 落在下一行（`top` 从 261 变 292），**每一步都是 1×19**（没有 0 高的一步），**也没有落在 639、640、880 这些分割线上**；原先记着的「行末还剩一步不动（1110 → 1110）」已经没了，按到行尾那根就直接出格。逐位还回读 DOM 选区落在哪个文本节点的第几个偏移（探针 `agent-workspace/caret-index-map.mjs` / `caret-index-map-left.mjs`，产物同名 `.json`/`.txt`），向右确认「第一格文字尾 → 下一格内容开头」是一次按键完成的 443 → 752.8，中间不再有一步原地不动（改前是 443 → 443 → 756）；向左从行尾按 11 步，x 依次 1110.4/1107.1/1099.6/1096.6/1089.1/1083.8/1080.5 → **763.7** → 756.1/752.8 → **439.7**，两处加粗即跨过的空步（改前 1080.5 后面还跟一个 1080.5、752.8 后面还跟一个 752.8）。按住 Shift 的选区走同一条门：向左 11 次得到同样跳过两处的选区（末端 x 1080.5 → 763.7、752.8 → 439.7），向右逐字 1 字符一步，删除后按 `Ctrl+Z` 整行原样回来（探针 `agent-workspace/shift-skip3.mjs`，产物 `shift-skip3.json`）。第一格 20%/60%/95% 三种点法打字仍都落进第一列，DOM 与文件都是 `| 苹果 7| 3 | 12.5 |`，Ctrl+Z 还原；表头行光标 743；控制台无报错。竖线藏没藏住不靠肉眼判断，改用像素量：把截图转灰度后扫非编辑行那一段（y 255–286），四根竖线所在的列 405–415/745–775/1071–1082/1105–1118 全没有连续深色像素（藏之前那里有 14 像素高、亮度约 169 的灰竖条），格子边线所在的 400/640/880/1119 仍是 1px 线，编辑行画出来的 `|`（`::after` 透明度 0.35）落在格子边界上、比格子矮一截。测文件时要等自动保存的 1000ms 防抖（`src/main.ts:8` `SAVE_DELAY_MS`）落盘后再读，早读会误判成「没写进去」。`npx tsc --noEmit` 与 `npm run build` 通过（CSS 14.90 kB），bundle 版本 `cm6+markdown-it@a06ccb654239`。表格排版、列宽、畸形表退源码、打字落格这些字段在改方向键前后逐项复读过，与前一版一字不差。手机真机未看。

**已知不一致（未改，等你定）**：表格后面紧跟一行不带竖线的正文时，源码模式整表退回源码，预览仍渲染成表格。实测（探针 `agent-workspace/table-after-text.mjs`、`table-preview-parity.mjs`）：案例A「表后紧跟正文」源码 rowCount=0、预览 tables=1 rows=3；案例D「表后紧跟一行数字」同样 rowCount=0；案例E「表后紧跟带竖线的行」rowCount=3 正常；案例F「表前紧跟正文」rowCount=2 正常。原因在 `addTableDecorations` 的畸形表门：按 GFM，末行后面那行不带竖线的文本仍算表格的一行（只有一格），语法树把它并进 `Table`，于是「每行段数＝列数」这条不成立，整表被判畸形。改法是把缺竖线的短行按列数补空再排版（和 GFM、和预览一致），代价是这种行看着是正文却被排进格子里，点下去会跳进表格。

**本轮没同步三仓**：按「先只改笔记」的要求，C#、Rust、Android 的 `Assets/note-editor` 仍是上一版 bundle，不含表格排版；笔记应用与浏览器内置笔记页的表格显示暂时不一致，要同步时须连三仓 `note.html` 一起点验。

## 收成单视图（2026-12-07）

按「不要预览这种东西，就一个界面，有渲染、能编辑」把界面收成一个视图，并把编辑区缺的图片补上。这套编辑器以后要原样搬进浏览器（电脑端与手机端内置笔记页），所以图片渲染和手机适配都落在共享 bundle 里，不写在网页的 CSS 上。

**删掉的东西**：顶栏的 源码 / 分栏 / 预览 三个按钮、`<article id="preview">`、`data-mode` 布局规则，以及 `main.ts` 里的 `renderPreview` / `applyMode` / `readMode` / `MODE_KEY` / 预览防抖计时器。`editor.ts` 的接口只剩 `createEditor`。网页侧 CSS 从 14.90 kB 减到 11.69 kB（加下面的触摸档后 12.18 kB）。

**markdown-it 没减下来**：本网页确实不再调它，但 bundle 仍导出 `renderMarkdown`，esbuild 就会把它和四个插件一直打进产物（148.8 KB 原样 / 53.1 KB gzip，约占 bundle 22%）。三仓的内置笔记页还在调这个导出（C# 侧 `src/SuperlightBrowser/Assets/app/note.html:1624`），所以删除要三仓一起动，这一轮没做。

**图片（bundle 侧，`tools/note-editor-bundle/src/index.js` 的 `ImageWidget` 与 `imageTarget`）**：

- 非光标行把 `![alt](url)` 整段换成真图；单独占一行的当块级图，句子里的按行内基线排。尺寸见下面「图片尺寸改成 Notion 那一档」。
- 点这张图 = 把手感送进这一行，于是按既有约定塌回源码，地址可以直接改。鼠标端交给 CodeMirror（`ignoreEvent()` 返回 false）；触摸端要自己补一次——CodeMirror 把触摸合成出来的 `mousedown` 认作「触摸交互」放行给浏览器，浏览器又没法把光标放进替换件里，所以加了指针类型为 touch 的 `pointerup`，按坐标取位置自己 dispatch。
- 故意保持源码样子两种：引用式 `![alt][ref]`（要跨节点查定义）、链接套图 `[![图](i)](链接)`（两层替换区间会重叠，CodeMirror 不允许）。
- 加载失败只留一枚小牌写 alt，不显示地址和错误码。做法是给图套一层盒子、出错时把 `<img>` 藏起来——直接给 `<img>` 加错误类压不掉浏览器那个「裂开的图标」。牌的样式见下面第二轮。

**图片尺寸改成 Notion 那一档（同日第二轮，bundle `cm6+markdown-it@23daae253fcb`）**：上面那套尺寸（`max-height: min(320px,45vh)`、圆角 3px、块级图上下各 6px、失败态虚线框）是按「别占满两屏」自己定的，不是 Notion 的数值，这一轮换成有出处的：

- 块图 `display:block`、圆角 1px（rnx `styles.css:1169-1172`）；宽按原图，只在超过正文列时夹到列宽——rnx 写的是 `width:100%`，那样 120×80 的小图会被拉成通栏且发糊，这里按产品实际行为偏离（官方帮助 [Images, files & media](https://www.notion.com/help/images-files-and-media) 说图块靠拖左右边缘改宽、最大到内容宽度，没写「拉满」）。
- 去掉高度上限：两份本地来源里正文图都没有 `max-height`（只有页封面 30vh，rnx `:561-568`），官方帮助也只讲拖宽 / 裁剪 / 对齐 / 全屏看原图，没讲超长截图的缩略规则 ⇒ 长截图就按原比例排成长条，Notion 客户端那个「点开看全图」这里不复刻。
- 上下留白归零，靠每行自己的 3px（同 rnx `:152` `.notion > * { padding: 3px 0 }`，相邻两块之间正好 6px），不再另加 6px。
- 行内图：Notion 没有「夹在句子里的图」这一档（图都是块，同上帮助页），本地来源也就没有数值 ⇒ 自定一条，按正文行高夹住（rnx `:143-144` 是 16px/1.5 ⇒ `max-height:1.5em`），免得一枚小图标把整行撑成半屏。
- 失败态从虚线框换成 Notion 的灰牌：底色用正文行内代码那块灰（rnx `:841`，`--chip`），字 14px（图注那档，rnx `:1175-1182`），圆角跟图一样 1px。alt 不当图注显示——官方帮助里 caption 和 alt text 是两个东西（`•••` → `Alt text`，图注是图下方那行灰字），markdown 的 `[]` 里那份是 alt。

验证补测（探针 `agent-workspace/notion-img.mjs`，产物 `notion-img.json`、`notion-img-{desktop,inline,phone,dark}.png`）：正文列 712px 时，900×240 排成 712×190、120×80 仍是 120×80（不拉满）、600×2200 排成 600×2200；圆角读回 1px；块图与上下正文之间各 6px（图行 280→上一行 250+30）；行内那枚 24×24（`max-height:1.5em` 生效，行高从 30 抬到 32）；失败牌 120×33、底色浅色档 `rgba(135,131,120,.15)`、深色档 `rgba(255,255,255,.08)`、字 14px；393 档同一张长图按列宽缩成 345×1265，`scrollW == clientW`。深色是 `prefers-color-scheme`，`Emulation.setEmulatedMedia` 对它有效（和 `pointer` 不同）。

**手机与触摸**：编辑栏与列表 `overscroll-behavior-y: contain`（滚到头不传给整页，免得拽出下拉刷新）、`-webkit-tap-highlight-color: transparent`、`-webkit-text-size-adjust: 100%`（关掉 WebView 按屏宽放大正文）、外壳文字 `user-select: none`、按钮 `touch-action: manipulation`（连点两下不放大页面）、窄屏顶栏左边距让开安全区。`(pointer: coarse)` 另开一档尺寸：列表行 30→42px、图标 24→34px、弹窗输入框 32px/14px→40px/16px（低于 16px 安卓聚焦会放大整页）、任务方框 16→22px；正文字号两档都是 16px，排版不因触摸而变。

验证（headless Chrome + CDP，mock 存储；探针 `agent-workspace/img-check.mjs`、`touch-check.mjs`、`welcome-phone.mjs`，产物同名 JSON 与截图）：

- 图片三档视口 1280 / 393 / 360：块图 900×240 分别排成 712×190 / 345×92 / 312×83；行内 48×48；表格格内 160×90；`![a](<url> "标题")` 320×80；坏地址与带空格地址各排成 120×34 的虚线牌；三档 `scrollW == clientW`，没有横向溢出。点块图那一行塌回源码、打字后 `Ctrl+Z`，八枚图全部回来。
- 触摸：真 `touchstart/touchend` 点块图，光标行读回 `![块图](data:image/svg...`、图消失（`boxes` 0），点到正文行后图又回来（`boxes` 1）。触摸档与基准档实测 42/34/40px·16px 与 30/24/32px·14px，把那条媒体规则摘掉再装回，两档可复现。
- headless Chrome 的 `pointer` 永远是 coarse，`Emulation.setEmulatedMedia` 改不动 `matchMedia`，所以「鼠标端尺寸」是把 `(pointer: coarse)` 那条媒体查询临时改成永不匹配后量的，不是推算。
- 教程那篇（格式最杂）在 393 宽逐段滚到底：最宽行恒为 353 = 393 − 2×20 内缩，没有一行撑出横向滚动。
- `npx tsc --noEmit` 与 `npm run build` 通过；bundle 版本 `cm6+markdown-it@2e38b101277d`，已复制到 `web/public/note-editor/`。

**空行（2026-12-07 已定）**：源码里两个块之间的空行原来占一整行高 22px（16px 行高 + 上下各 3px），Notion 相邻块之间只有约 8px。按用户决定压到 12px（行高 12、上下不加那 3px），两段正文的文字间距 18px；没压到 0，因为 0 高会把光标压没（表格分隔行那条坑同一个病）。

**没做与待验**：手机真机未看（Chromium 114 那一档只做了特性核对——`color-mix()` 111+、`100dvh` 108+、`:has()` 105+、`overscroll-behavior` 63+ 都在 114 以下；`scrollbar-width` 是 Chrome 121+，114 上整条忽略、退回系统滚动条，不影响排版）。wiki 链接仍是 Ctrl/Cmd+点才跳，手机上没有跳的入口——要不要给触摸加一条，等你定。上一轮记的「表格后面紧跟一行不带竖线的正文」那条不一致仍在。

## 整站样式对齐 Notion（2026-12-07）

用户要求「整个网站的样式都要按 Notion 的走，只要你有的，不要漏」，范围定为**样式 + 纯观感件**：已有的控件全部照 Notion 的数值改，Notion 那边不需要新能力就能做的（过渡、进度条、弹层阴影、离屏跳渲染）补上；要后端或新渲染才成立的件只登记不建。逐条对照、数值出处、有意偏离都写进 `doc/样式对齐-Notion.md`（表一偏差 26 行、表二纯观感件 8 行、表三自创 13 条、表四待功能支撑），本文只记结论与本轮实际动过的地方。

**出处有三份，颜色以第三份为准**：`agent-workspace/rnx/package/src/styles.css`（react-notion-x 8.0.8，简称 R，正文块级与控件的权威）与 `agent-workspace/superlight-notion/src/index.css`（简称 I，参考仓，侧栏与顶栏的权威）都冻结在 2021–2023 年的 Notion；2026-12-07 又从今日 notion.site 公开页直接取到 Notion 自己挂的 757 个 `--c-*` 设计 token（简称 N，headless Chrome 读 `getComputedStyle`，落 `agent-workspace/tokens-notion1.json` 与 `-dark.json`，另从 `www.notion.so` 的 main CSS 取到 `::selection{background:#2383e224}`）。**颜色冲突时取 N，排版仍取 R/I**，采用哪一份写在 CSS 注释里。本轮据此改掉的错误引用有四处：暗色 `--error`、`--accent`、`--code-bg`、`--hr-line` 原先注释的行号指向了参考仓里不相干的规则（I:71 是 `a{color}`、I:531 是 `gap:12px`、I:879 是 `overflow-x`），已换成 `:root.dark` 那一段的 I:51／I:49／I:41／I:48。

**本轮新落的三处**（都先确认是「Notion 有对应规则、我们漏了」）：

- 正文第一行是标题时不再叠上间距：`padding-top` 收到 3px。rnx 两处同口径——紧跟页标题的 h1–h4 `margin-top:0`（:512-516）与整页第一块 `margin-top:0`（:519-520）。改前首行 h1 上边 35.4px，标题下方空出一大截。
- `.foot-btn:disabled` 补 `opacity:.4`＋`not-allowed`。侧栏底部「查看本应用用量」在查询期间真会被禁用（`web/src/main.ts:412`），之前禁用与可用看起来一样，违反「操作必须有反馈」。rnx 是 .4（:1267-1269），参考仓是 .6（:549），按冲突规则取 rnx。
- `.doc-head` 的 `gap` 8px→12px，跟参考仓 `.topbar{gap:12px}`（:365）一致；左右内缩本来就已照 I:367。

**侧对侧比对后的三处**（用户指出「明显和 notion 不一样」后补的量法：把 rnx 自己的 `styles.css` 用等价标记渲染成对照页 `agent-workspace/notion-ref/`，量矩形与 `getComputedStyle` 再来改）：

- 页标题字重一度 700 → 600（R:481），因上一版跟了参考仓的 700（I:884）、与「冲突取 rnx」相悖；**2026-12-07 又改回 700**：那次量的是 2021–2023 年的 rnx 渲染页，今日 notion.site 实测页标题就是 700，按新权威 N 取 700（见下面配色审计）。
- 编辑器列表逐行上下内缩 9px → 6px，行高 42px → 36px。rnx 逐行只有 `li{padding:6px 0}`（:883），块级 3px（:919）只在整张列表上下各一次；上一版把 3px 摊到了每一行。
- 侧栏工作区名 600/`--ink` → 500/`--sb-text`，对齐参考仓 `.workspace-label`（I:185-192）；14px 字号本来就一致。（2026-12-07 侧栏顶栏改为纯图标行后，该标题已删。）
- 勾选任务行原来整行 `opacity:.375`，把蓝色勾选框一起洗白；改成文字 `color-mix` 淡到 37.5%＋删除线，方框保持满色。rnx 8.0.8 那条规则其实挂错层（类在 `.notion-to-do-body` 上、选择器找更上层），只读视图里不生效，所以按真 Notion 的观感落地。**2026-12-07 又修了一处**：删除线原先挂在整行上，会沿行盒横穿勾选框、在框前空格和框后外边距上露出，看着像一条线压在方框下面；现在由 bundle 给文字加 `.cm-md-taskdone`（`Decoration.mark`）只罩文字，标记替换时把 `-` 后与 `[x]` 后的空格一起收掉，勾选框和文字之间只留 8px 外边距。
- 任务行高 36px → 30px。Notion 的 `.notion-to-do-item` 最小高 `calc(1.5em+6px)`＝30px（R:2186-2193），没有普通列表项的 `li{padding:6px 0}`（R:883）；上一轮把列表行的 36px 也套到了任务行上。普通列表行仍是 36px。

**实测**（headless Chrome + CDP，`http://localhost:5173/?mock=1` 打开「欢迎」；探针 `agent-workspace/style-audit*.mjs`，读数与截图在 `agent-workspace/style-audit/`）：首行标题 `padding` 读回 `3px / 4px`、同页后面的 h2 仍 `29.4px / 4px`；`.doc-head` gap 12px；`.foot-btn:disabled` 规则在 CSSOM 里、运行时计算值 `0.4 / not-allowed`。几何与竖线沿用上一轮的量：h1 78px、正文行 30px、空行 12px（用户 2026-12-07 定，改前 22px）、列表行 36px（上一轮量到 42px，因上方那处偏差），引用 42.4px、代码块行 26.8px、表格行 38px、分割线 16px、任务框 16×16、行内代码 21.4px；页标题与正文首行文字左边缘 1280 档同为 422px、393 档同为 22px。三处改动复测（`agent-workspace/style-audit/v2.txt`、`v2-1280.png`、`v2-393.png`）：侧栏标题 `500 / rgb(95,94,89)`、正文首行仍 `3px / 4px`；页标题当时读回 `600 / 40px`，配色审计后重测为 `700 / 40px`（见下条）。空行与勾选项复测（`v3.txt`、`v3-lists.png`）：空行 `12px`；勾选行文字 `srgb(55,53,47)/0.375`、行 `opacity 1`，方框当时 `rgb(46,170,220)`、配色审计后重测 `rgb(39,131,222)`、`opacity 1`。任务行收高复测（`v5.txt`、`v7-task-view.png`）：勾选与未选行高都 `36px → 30px`、方框仍 `16×16` 满色蓝、勾选行删除线＋`37.5%` 文字色。删除线修正复测（`task-strike2.json`、`task-strike-zoom.png`、`task-strike-active.json`）：行级 `text-decoration: none`，文字 mark 才是 `line-through`；勾选框左边缘 443px 与列表符号同一条缩进线、文字从 467px 起；点进该行后 mark 消失、行色回到 `rgb(44,44,43)`。`npx tsc --noEmit` 与 `npm run build` 通过。

**配色审计（2026-12-07，按 N 校正）**：用户追问「你的颜色都和 notion 不一样」，于是不再凭印象，改为逐项量：先用 headless Chrome 在今日 notion.site 上枚举出 Notion 自己的 757 个 token（N），再把我们 `getComputedStyle` 的每个颜色映射到对应 token 上比。查出的差异与改法：正文 `#37352f`→`#2c2c2b`、次级文字 `rgba(55,53,47,.65)`→`#7d7a75`、弱文字 `rgba(55,53,47,.4)`→`#a19e99`、边框 `rgba(55,53,47,.09)`→`#e6e5e3`、动作蓝 `#2383e2`→`#2783de`、选中共青 `rgba(45,170,219,.3)`→`#2383e224`、勾选框 `#2eaadc`→`#2783de`、错误红 `#eb5757`→`#e56458`，深色正文 `.81`→`#f0efed`、深色动作蓝 `#528cca`→`#2783de`、深色错误红 `#e03e3e`→`#e56458`；本来就和 N 逐字节相同的保留不动（`--sb-text #5f5e59`、`--sb-label #7d7a75`、`--sb-icon #8e8b86`、`--highlight #fbf3db`、`--code-bg #f7f6f3`、`--link #37352f40`）。复测（探针 `agent-workspace/audit-colors.mjs`，产物 `style-audit/palette.json`、`palette-light.png`、`palette-dark.png`）：浅色正文 `rgb(44,44,43)`、页标题 `700 / 40px`、勾选框 `rgb(39,131,222)`、选中 `rgba(35,131,226,.14)`；深色正文 `rgb(240,239,237)`、`--line #383836`、`--code-bg rgba(255,255,255,.032)`、`--highlight rgb(86,67,40)`。**没验到的三处**：侧栏 hover/选中（公开页无侧栏，N 只给了选中项底色 `#00000008`）、行内代码红（N 的 token 表里没有对应项）、`--chip`（无对应 token），仍保留 R/I 旧值，等应用内或带侧栏/代码的公开页复核。

**有意不等于 Notion 的地方**（逐条写进代码注释与台账表三）：表格边框走 `--line`、不用 rnx 的 `rgba(55,53,47,.024)`（1px 线上等于看不见；值本身 2026-12-07 已换成 N 的 `#e6e5e3`）；行内代码圆角跟站内 `--radius` 4px 而不是 rnx 的 8px；引用块不放大字号（1.2em 是 rnx 的偏离，真 Notion 不放大）；触摸档任务框 22px 没有出处；滚动条、启动转环、对话框遮罩、页标题那 6px 是自创件。

**没做与待验**：空行已按你的决定压到 12px（`S:569-576`），两段正文的文字间距 18px；行高 12px 是折中档，再压低会牺牲点进空行的手感。其余待验：深浅色仍是 `@media (prefers-color-scheme)`，参考仓那套应用内切换按钮属功能不属样式；侧栏搜索框、面包屑、树行 hover 的行内按钮、tooltip、9 档颜色语法、Callout／数据库视图等要新能力支撑，只在表四列着。headless Chrome 的 `pointer` 恒为 coarse，读到的行高是触摸档 42px，鼠标档 30px 只能从 CSSOM 读——桌面鼠标与手机真机上的观感仍需你点验。

### 正文列加宽（2026-12-07）

用户反馈「两边的空白太大」。`--page-width` 从 Notion 的 720px 改为 900px（`S` 的 `:root` token），侧栏与顶栏不动：

- 900px 是折中：1280 窗宽下正文行盒 868px、左右各留 86px（720px 时各 176px）；1440 窗宽下不再拉宽，只增加两侧留白，避免长行读到串行。393 档仍是 16px 内缩、内容 361px，与加宽前一致。
- 页标题、正文、表格、图片共用同一条列宽与左侧边缘（文字左边缘 1280 档 332px、1440 档 412px），不需要各自改。
- 验证（`agent-workspace/width-probe.mjs`，产物 `style-audit/width.json`、`width-1280.png`、`width-393.png`）：1280 档行盒 326–1194、1440 档 406–1274、393 档 16–377；`npx tsc --noEmit` 与 `npm run build` 通过。真机未看。

### 侧栏收合与窄屏抽屉（2026-12-07）

用户要求「侧栏要可以收起来，看 notion 是怎么做的」，并指出窄屏「上目录下内容」不可接受。

- **Notion 的做法**（官方帮助 [Navigate with the sidebar](https://www.notion.com/help/navigate-with-the-sidebar)，2026-12-07 取）：点顶栏的开合按钮收起/展开侧栏；快捷键 `cmd`/`ctrl` + `\`。帮助文字写的是 `>>` / `<<`，但现产品界面里那枚按钮实际是**侧栏面板图标**——横向圆角矩形加一条靠左约三分之一的竖分隔线，开、合用的是同一个图标、不镜像（2026-12-07 按用户提供的现产品截图放大 `agent-workspace/notion-real-btn.png` 与官方视频帧 `agent-workspace/notion-btn-zoom.png` 核对；帮助文字是旧说法）。
- **桌面收合用负外边距**：侧栏加 `transition: margin-left 160ms ease`，收起态 `margin-left: calc(-1 * var(--sidebar))` 整块滑出，宽度保持 240px——不收窄侧栏，避免树里的名字被挤断；正文随之吃掉整行宽度，内容列仍按 `--page-width` 居中。状态存 `localStorage['superlight-note.sidebar-collapsed']`，刷新保持。
- **按钮位置与图标（2026-12-07 按用户意见改）**：收起按钮放在侧栏顶栏最左，字形照 Notion 现产品：外侧横向圆角矩形（约 13×10.5，圆角 2.6）、一条靠左的竖分隔线，线宽 1.4，开合都用这一枚、不镜像。侧栏顶栏是一条工具图标行——最左「收起」，右侧「新建」「刷新」，不写应用名（与 Notion 左侧面板图标、右侧新建类图标的排法一致）。侧栏滑出后，正文顶栏最左出现**同一枚**面板图标负责展开；窄屏抽屉打开时，收起按钮就在抽屉顶栏里，抽屉自己有关闭入口。两个按钮各带 `aria-label` / `aria-controls`，隐藏的展开按钮走 `hidden`（作者样式的 `display` 会盖掉 UA 的 `[hidden]`，CSS 里显式补了 `.sidebar-toggle[hidden]{display:none}`）。收起时侧栏加 `inert`，焦点进不去。
- **窄屏改覆盖抽屉**：照参考仓 `superlight-notion/src/index.css:594-608`——`position: fixed`、`translateX(-105%)`、打开 `transform: none`、200ms 过渡；宽 `min(240px, 85vw)`，正文保持满宽不被挤压。**没有压暗层**：只有一层透明 backdrop 接外部点击（z-index 14，抽屉 15 在其上），与壳层「禁止整窗暗层」规则一致。
- **关闭路径**：抽屉顶栏的面板图标、点外部、按 Esc、选中笔记（`openNote` 统一调 `closeDrawer`，点当前已打开的那篇也关）。窄屏不记忆开合，每次进入都是关的；回到桌面用记忆值。
- 验证（`agent-workspace/sidebar-probe.mjs`，产物 `style-audit/sidebar.json` 与 `sidebar-1280-open/collapsed.png`、`sidebar-393-closed/open.png`）：桌面起点展开 240px；点按后侧栏 `-240px`、正文 1280px、存储为 `'1'`；刷新后仍收起；`Ctrl+\` 可再收起。393 档关闭时抽屉在 -252px、正文 393px、backdrop 隐藏；打开时抽屉到 0；Esc 与选中笔记都关回。`npx tsc --noEmit` 与 `npm run build` 通过。手机真机未看。

## 分阶段

| 阶段 | 交付 | 验收 |
| --- | --- | --- |
| S0 探路（已完成） | Vite 骨架、登录按钮、Puter 沙箱读写一个文件 | 真实账号在 `note.dydlab.com` 上完成登录、写入、读回；记录 `puter.appID`、`puter.appDataPath` 与 `await puter.apps.get(location.origin)` 的 `uid`/`name`。读数见「S0 实测记录」 |
| S1 可用（第一刀已落，真实账号已验收；进行中） | 文件树、打开、编辑、预览、自动保存、冲突提示、新建笔记；Notion 风格皮肤已换；待做：改名/删除、搜索 | 桌面浏览器走通完整链路；刷新不丢；两台设备同账号可见同一文件（2026-12-06 用户实测通过） |
| S2 链接 | wiki 链接、`[[` 补全、反向链接、改名改写引用 | 与内置笔记库行为一致 |
| S3 发布 | `https://note.dydlab.com` 上线、导出/导入（zip） | 桌面与手机各走一遍；数据可完整导出；确认 `workers.dev` 已跳转或不对外 |
| 后续 | AI（见「AI 设计（后续）」）；离线缓存 / 本机草稿另定 | 决定要做时再排期与验收 |

S0 必须先做：登录与沙箱路径是后续所有功能的前提。S0 在正式域名上做，顺带留下第一次 app id 记录；预览域名只用于确认页面能跑，不写真实数据。

## 备选方案与换档条件

| 方案 | 优点 | 缺点 | 什么时候换 |
| --- | --- | --- | --- |
| **A. Puter（推荐）** | 无后端、零开发成本、登录/存储/KV 一次到位、静态托管即可；AI 后续可加 | 用户必须有 Puter 账号；免费额度按用户算；数据在用户 Puter 账号内；供应商锁定 | 默认方案 |
| B. Cloudflare 原生：Workers + D1 + R2 + 自建登录 | 数据与域名完全自主；无 Puter 账号门槛 | 要写后端与登录安全；AI 要自己的密钥或 Workers AI；开发量最大 | 需要公开分享、协作、审计或数据合规时 |
| C. 浏览器内 WebDAV + 本地缓存 | 复用现有同步协议 | 浏览器直连第三方 WebDAV 受 CORS 限制，多数服务不可用；要代理 | 只服务自有服务器、且愿意加代理时 |
| D. Puter 登录 + 自有 R2 存储（AI 后续） | 保留免登录开发体验，数据自主 | 需要 Worker 与鉴权桥接，复杂度接近 B | 存储配额或数据归属成为硬约束时 |

换档的量化条件（满足任意一条就重新评估存储）：

- 单用户附件/图片需求超过 200 MiB，或愿意为每个用户付存储费。
- 需要公开链接、多人协作、团队共享。
- 需要端到端加密或数据不得经过第三方。
- Puter 连续出现不可接受的故障，或接口/价格发生破坏性变化。
- 正式域名以后必须更换，而旧 origin 的笔记不便导出/导入迁移（app id 随 origin 变化）。

## 风险与待验证

| 项 | 状态 | 处理 |
| --- | --- | --- |
| app id 随 origin 变化、换域名看不到旧笔记 | 源码核实；同一 origin 两个账号实测同 app id | 正式数据只写在 `note.dydlab.com`；`workers.dev` 只做预览。已有真实笔记后不改 `indexURL`，迁移走导出/导入 |
| 自己创建 app 能否固定 uid | 不能自选 uid；同 origin 的 bootstrap app 可被认领/合并，但合并可能换 uid | 不硬编码 uid，运行时读 `puter.appID`；不在有数据后做合并 |
| 登录弹窗在移动浏览器是否正常 | 未验证 | S0 在桌面 Chrome/Edge 与手机上各走一次 |
| 免登录本地模式的数据安全 | 能做，但清站点数据会丢、换域名看不到 | 第一期不做；若做，只用 OPFS 草稿并强制导出/导入 |
| AI 免费额度与模型质量 | 第一期不做 | 后续决定要做时再实测 |
| Puter 服务可用性与接口稳定性 | 未知 | 监控；SDK 固定走 `/v2/`，升级前回归 |
| 200 MiB 是否够用 | 纯 Markdown 足够，图片不够 | 第一期不放附件；第二期评估 |
| 笔记隐私 | Puter 可读明文 | 产品文案写清；不承诺端到端加密 |

## 已定、建议与待验证

**已定**

1. 第一期不做 AI。
2. 正式地址用 `https://note.dydlab.com`；`https://superlight-note.<账号子域>.workers.dev` 只做预览与冒烟测试，不写真实笔记。Puter 的站点 app 按 origin 解析，两者是两套数据目录。
3. app id 由 Puter 按 origin 分配，可以运行时读取，不硬编码；自建 app 只能选名字，不能自选 uid；已有真实数据后不改 `indexURL`。

**建议（待你确认）**

1. 第一期不做免登录本地模式，必须登录才能用。若要做，只做 OPFS「本机草稿」，不做 Puter 与本机双写。

**待验证**

1. 登录弹窗在手机浏览器是否正常。
2. Puter 的 200 MiB 配额和多设备同步在真实笔记量下是否够用。
3. 额度耗尽账号的「有限时间」到底是多久：Puter 只说 "for a limited time"，未给出期限。影响产品对 402/413 的提示文案，等真实耗尽再观察。

## 上线操作清单（Cloudflare Workers + 自定义域名）

前置：`dydlab.com` 已经托管在同一个 Cloudflare 账号，zone 状态为 Active。

**1. 本地先验一遍**

```bash
cd web
npm ci
npm run build
npx wrangler deploy --dry-run
```

`--dry-run` 只读配置和产物，不上传。当前结果：读到 `dist` 七个文件（`index.html`、CSS、JS、`_headers`，以及 `note-editor/` 下的三件，其中编辑器 bundle 约 685 KB）。

**2. 推送仓库**

把 `web/` 骨架（含 `package.json`、`package-lock.json`、`wrangler.jsonc`、`public/_headers`）提交并推到 `main`。这一步由仓库所有者执行。

**3. 在 Cloudflare 建 Worker（Git 集成）**

1. Dashboard → `Workers & Pages` → `Create application` → 选 `GitHub`（连接 Git），授权后选 `DYD-Tech/superlight-note`。
2. 名称填 `superlight-note`。它必须和 `web/wrangler.jsonc` 里的 `name` 一致，否则构建会报名称不匹配。
3. Build command 填 `npm ci && npm run build`；Deploy command 保留默认 `npx wrangler deploy`。
4. 展开页面底部的 `Advanced settings`。Root directory 可能显示为 `Path`，填 `web`；Preview command 默认是 `npx wrangler preview`，不用改；API token 保留默认自动生成。
5. 关闭 `Enable preview builds`。第一期只发布 `main`，不需要分支预览；这个开关以后能再打开。
6. 保存并部署，等首次构建完成。
7. 打开 `https://superlight-note.<账号子域>.workers.dev`，应看到占位页。

如果创建页确实没有 Root directory/Path，就先创建 Worker，然后到 `Settings` → `Build` → `Build Configuration` 把根目录改成 `web`，再点 `Retry build`。首次构建失败不影响这个设置。

Git 集成的菜单文字可能随版本变化，以页面实际文字为准；关键是四个值：仓库、根目录 `web`、构建命令、部署命令。

**4. 绑定 `note.dydlab.com`**

1. 确认 `dydlab.com` 在同一个 Cloudflare 账号下，zone 为 Active。
2. 不要预先给 `note` 建 CNAME 或 A 记录；已有记录先删掉。
3. `Workers & Pages` → `superlight-note` → `Settings` → `Domains & Routes` → `Add` → `Custom Domain`。
4. 输入 `note.dydlab.com` 并确认。Cloudflare 会自动创建 DNS 记录并签发证书，通常几分钟内生效。
5. 打开 `https://note.dydlab.com`，确认与 workers.dev 上的占位页一致。

**5. 回报后再开发**

正式域名可用后告诉我。**不要先在页面上登录或写真实笔记**：S0 第一次登录会在这个 origin 上派生 app id，这一步要一起记录 `puter.appID`、`puter.appDataPath` 和 `apps.get(location.origin)` 的读数。

**常见卡点**

- 自定义域名报 CNAME 已存在：先删掉 `note` 上已有的记录。
- 证书一直 pending：确认 zone 是 Active、DNSSEC 没有异常；必要时删除域名重新添加。
- 构建时报找不到 wrangler：确认 Root directory 是 `web`，`npm ci` 能装到 `devDependencies`。
- 页面 404：确认 `wrangler.jsonc` 的 `assets.directory` 是 `./dist`，且构建产物确实在 `web/dist`。
