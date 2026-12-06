# 网页版笔记应用（web/）

> 状态：S0 已完成（2026-12-06，两个账号在正式域名上写入读回成功）。S1 第一刀已落并经真实账号验收（2026-12-06，用户实测新建、编辑、自动保存、刷新不丢、跨设备可见）：文件树、打开、编辑、源码/分栏/预览、自动保存、新建笔记、冲突提示；手机浏览器登录弹窗待验证。界面已换 Notion 风格皮肤（2026-12-06），源码模式已改为实时预览（2026-12-06，桌面目视通过，手机待验）。第一期不做 AI，只做登录 + 笔记。正式地址定为 `https://note.dydlab.com`；`https://superlight-note.<账号子域>.workers.dev` 只做上线前的预览与冒烟测试，不承载真实数据。本文回答“能不能用 Puter”“网站能不能读写本地文件”“换域名有什么影响”“app id 能不能自己定”，并给出推荐实现。数值与接口结论来自 2026-12-06 查到的官方文档、`https://js.puter.com/v2/` 前端源码和 Puter 开源后端代码；标“待验证”的条目需要真实账号实测。

## 目标与边界

做一个打开网页就能用的 Markdown 笔记应用：登录后读写自己的笔记，界面与浏览器内置笔记页保持同一套编辑体验。第一期部署到 `https://note.dydlab.com`。

**做**

- Puter 账号登录，笔记存在用户自己的 Puter 空间。
- Markdown 编辑、预览、分栏；文件树、搜索、双向链。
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
| 编辑 | 复用 `tools/note-editor-bundle` 产物 | bundle 已导出 `createEditor`、`renderMarkdown`、`toggleNthTask`，与桌面/手机同一套 CodeMirror 6 行为 |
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

- 三种模式：源码 / 预览 / 分栏；预览用 `Note.renderMarkdown()`，任务勾选回写源码。源码模式是实时预览：光标行显示标记，其余行按预览样式渲染（见「源码模式实时预览」）。
- `[[` 自动补全、wiki 链接点击、反向链接条、文件树。
- 保存改为**自动保存 + 手动保存**：停止输入约 800–1500 ms 后写一次；顶栏显示「保存中 / 已保存 / 保存失败」。
- 保存前用 `stat` 比对修改时间与大小；如果别的设备改过，弹出冲突选择：重新加载 / 覆盖 / 另存副本。没有冲突时最后写入者生效。
- 路径必须经过统一规范化函数再拼给 Puter，禁止把用户输入直接拼进文件路径。

移动端：窄屏单列，文件树从侧边滑出；桌面端保持侧栏常驻。断点与内置页一致，不另造一套。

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
    ├── main.ts             # 启动、登录门、文件树、打开/保存、视图模式、新建
    ├── puter.ts            # Puter 类型、SDK 加载、错误文案
    ├── vault.ts            # 笔记根 notes/ 的列目录、读、写、新建
    ├── editor.ts           # 懒加载 bundle，封装 createEditor / renderMarkdown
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

本刀交付：文件树、打开、Markdown 编辑、源码/分栏/预览、自动保存、新建笔记、冲突提示。改名、删除、搜索、wiki 链接留给后续刀。

**关键做法**

- 笔记根为 `notes/`，相对路径即身份。树只列 `.md` 文件，目录由路径归组显示（空目录暂不显示）；新建只允许根目录单段名称，拒绝 `/ \ : * ? " < > |`，重名靠 `overwrite: false` 拦截。
- Puter 的 `FSItem.path` 可能带用户名前缀或 `~`，统一从 `/AppData/<appID>/notes/` 标记处截出相对路径；`isDir` 与 `is_dir` 两种写法都认。
- 全页只建一个 CodeMirror 实例，切换笔记用 `setDoc()`；切换时抑制 `onChange`，避免把加载内容误标成未保存。
- 自动保存：停止输入 1 秒写一次，`Ctrl/Cmd+S` 立即写。写前先 `stat` 比对 `modified` 与 `size`，与打开时基准不一致就停在冲突条，给「重新加载 / 覆盖保存」两个动作。代价是每次保存多一次读操作（约 0.004 credits），换来跨设备修改可发现。
- 上次打开的笔记与视图模式记在 `localStorage`，刷新后自动回到原笔记；窄屏（≤720px）分栏退化为只显示编辑或预览。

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

- **可直接用**：`src/index.css` 的 light/dark 色板（页面 `#ffffff` / `#191919`、侧栏 `#f9f8f7` / `#202020`、正文 `#37352f`、高亮蓝 `#2383e2`、分隔线 `rgba(55,53,47,.09)`）、240px 侧栏、45px 顶栏、30px 树行、4–6px 圆角、字体栈。
- **照数值复刻**：正文排版来自 `react-notion-x` 8.0.8 的 `styles.css`——16px/1.5 正文、720px 内容宽、标题 1.875/1.5/1.25/1.15em、行内代码红字 `#eb5757` + `rgba(135,131,120,.15)` 底、代码块 `#f7f6f3`、引用 3px 左边线、链接继承文字色 + 细下划线。它的 `.notion-*` 类绑在 react-notion-x 的 DOM 上，我们不用，只把数值写进自己的选择器。
- **不适用**：数据库表、PDF 卡片、react-notion-x 的侧栏抽屉与面包屑组件；我们的文件树与顶栏保持自己的 DOM。
- 编辑器是 CodeMirror：把 bundle 的 `--text/--dim/--accent/--chip` 映射到 Notion 色板，隐藏行号、去掉活动行底色；标题字号、行内代码红字、引用左边线在 `.cm-md-*` 上补齐；`--page-width` 让源码与预览都落在 720px 内容列。
- 验证：`npx tsc --noEmit`、`npm run build` 通过；浅色与深色、1280 宽与 533 宽、源码/分栏/预览、新建弹窗都目视过；控制台无报错。登录门只在未登录时出现，mock 下看不到，样式按同一套 token 编写，待真实退出登录时复核。

## 源码模式实时预览（2026-12-06）

用户要求编辑时（源码模式）看到的样子尽量等同预览。做法在共享 bundle 的 `livePreviewPlugin`，不引额外预览库，仍是同一个 CodeMirror 实例：

- **光标/选区所在行**保留原始 Markdown 标记，透明度 0.38，仍可直接编辑。
- **其它行按预览渲染**：标题字号与字重、粗体/斜体/删除线、行内代码（红字灰底）、`==高亮==`、引用左边线、列表换成 `•`/序号并左缩进 24px、任务列表显示复选框、链接与 `[[wiki]]` 加下划线、围栏代码块把围栏行内容隐藏并给整块加代码底色。
- 点任意行，该行立即恢复原始标记；移走光标，该行回到预览样式。装饰随选区、视口与文档变化重建。

限制（本刀明确不做）：

- 表格、图片仍按源码显示。把表格渲染成真正的表格需要块级控件并接管单元格编辑，属于下一刀的量级。
- 围栏代码块在光标不在块内时只隐藏围栏行文字，行本身保留（顶部/底部留白）；光标移到围栏行会恢复 ` ```js`。
- 光标进入某行时该行标记出现，文字会有一次横向位移；这是实时预览的固有行为。

验证（headless Chrome CDP，mock 存储）：欢迎页的标题、列表、引用、行内代码、围栏代码块、wiki 链接；任务页 3 个复选框与点行恢复序号；暗色模式；输入后约 1 秒显示「已保存」；控制台无报错。`npx tsc --noEmit` 与 `npm run build` 通过。手机浏览器未验。

同一 bundle 已同步到 C#、Rust、Android 三仓的内置笔记页，并给三仓 `note.html` 补了列表与代码块的配套 CSS；三端源码模式同样进入实时预览，真机效果待验证。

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
