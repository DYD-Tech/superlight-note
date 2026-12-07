# 样式对齐 Notion

本文是网页版（`web/`）与共享编辑器（`tools/note-editor-bundle/`）对齐 Notion 外观的对照台账：逐项列出 Notion 的值、我们站上的现值、以及判定。改样式前先在这里登记，避免凭印象改。

## 依据

数值来源：

- **R** = `agent-workspace/rnx/package/src/styles.css`，react-notion-x 8.0.8（npm tarball）——正文块级、行内、控件的权威。
- **I** = `agent-workspace/superlight-notion/src/index.css`——色板 token、外壳尺寸、侧栏与顶栏的权威（参考仓，`DYD-Tech/superlight-notion`）。
- **N** = 2026-12-07 直接取自 Notion 自己（第一方）：headless Chrome 打开公开页 `https://nepton-x-o.notion.site/...`，读 `getComputedStyle` 拿到 Notion 挂的 757 个 `--c-*` 设计 token，浅色落 `agent-workspace/tokens-notion1.json`、深色落 `tokens-notion1-dark.json`（同页还留了计算后的正文色 `rgb(44,44,43)`、页标题 `40px/700` 作为对照）；选中底色另取 `https://www.notion.so/_assets/main-7bc0bfd60a0cfd7e.css` 的 `::selection{background:#2383e224}`。颜色冲突时以 N 为准——R/I 冻结在 2021–2023 年的 Notion，N 是现在的 Notion；排版仍以 R/I 为准。
- **S** = `web/src/style.css`（本站外壳与编辑器标记样式）。
- **B** = `tools/note-editor-bundle/src/index.js` 里 `EditorView.theme` 那段（:1020 起）——表格、图片、任务框的样式。

判定分三类：**偏差**（Notion 有对应项，数值不同）、**缺失**（Notion 有，我们完全没有）、**自创**（我们写了但权威里没有）。两份旧权威互相冲突时以 R 为准，采用哪一份写在该条目的注释里；颜色项另有 N 时以 N 为准。

公开网页侧的 Notion 帮助中心仍只有定性说明；N 取的是一次真实渲染后的 token 表，不是帮助页文案。

## 一、偏差（本轮已全部改完，取值见注释）

| 项目 | Notion 的值 | 本站现值 | 出处 |
| --- | --- | --- | --- |
| 标题上间距 | h1 `font-size:1.875em`+`margin-top:1.08em`、h2 `1.5em`/`1.1em`、h3 `1.25em`/`1em`、h4 `1.15em`/`1em`；`.notion-h` 另有 `line-height:1.3`、`font-weight:600`、`padding:3px 2px`、`margin-bottom:1px` | 单行源码排不出「块」，把 `margin-top` 折进行内缩：h1 `calc(3px + 1.08em)`、h2 `calc(3px + 1.1em)`、h3/h4 `calc(3px + 1em)`，下边 4px＝`margin-bottom:1px`＋`padding-bottom:3px`；h5/h6 只给下边 4px（rnx 没有 h5/h6 的上间距规则） | R:486-495、R:501-536 ／ S:615-657 |
| 正文第一行是标题 | 紧跟页标题的 h1–h4 `margin-top:0`；整页第一块 h1 也归零 | 首行的 h1–h4 `padding-top:3px`（只剩 `.notion-h` 自身那 3px 行内缩）。页标题浮在正文上方，正文容器顶部已按 `--title-band` 空出它的位置，所以首行不能再叠一次上间距 | R:512-520 ／ S:659-667 |
| 链接的淡与过渡 | `color:inherit`、`border-bottom:.05em solid`＋`border-color:var(--fg-color-2)`＋`opacity:.7`，hover→`--fg-color-6`＋`opacity:1`，`transition:100ms ease-in` | 照搬：下边框 `0.05em`、`--link`/`--link-hover`、`opacity .7→1`、100ms ease-in；wiki 链接与正文链接同一档 | R:772-787 ／ S:746-763 |
| 空行 | `.notion-blank{min-height:1rem; padding:3px 2px; margin:1px 0}` ≈ 22px | `line-height:12px`、上下不叠 3px＝12px（2026-12-07 用户定的折中档：rnx 的空白块约 22px，压到 12px 让两段正文的文字间距＝18px，接近 Notion 又不至于点不进空行）。收行高而不是把字号设 0——字号 0 会把光标矩形压没 | R:793-799 ／ S:569-576 |
| 列表 | `padding-inline-start:1.7em`（无序）/`1.6em`（有序），`li{padding:6px 0}` | 缩进 `1.7em`（有序共用这一档，差 0.1em 不值得分两档），上下各 `6px`（`li{padding:6px 0}`；rnx 的块级 3px 只在整张列表上下各一次，不逐行加）；任务行不走这一档，见任务项行 | R:861-884、R:919 ／ S:669-675 |
| 围栏代码块 | `padding:1em`、`margin:4px 0`、`tab-size:2`、`font-size:85%`、`background:var(--bg-color-1)`、圆角 `--notion-corner-radius` | 左右 `1em`（单位是代码字号，实测 13.6px）、首末行补 `calc(1em + 4px)` 顶出那 4px 块距、`tab-size:2`、`font-size:.85em`、圆角 8px | R:933-950、R:91 ／ S:682-706 |
| 行内代码 | `padding:.2em .4em`、`font-size:85%`、`color:#eb5757`、圆角 rnx 用 8px 的 `--notion-corner-radius` | `padding:.2em .4em`、`font-size:85%`、`--code` 红字照搬；圆角留 4px（I:25 的 `--radius`，编辑器与预览统一优先） | R:841-849、R:91 ／ S:726-737 |
| 引用 | `border-left:3px solid currentcolor`、`padding:.2em .9em`、`margin:6px 0`、`font-size:1.2em` | 左边线 3px＋`padding: calc(.2em + 6px) .9em`（把 6px 块距折进上下内缩）；**不放大字号**——真 Notion 的引用不放大，1.2em 是 rnx 的偏离 | R:753-762 ／ S:738-744 |
| 删除线 | 走浏览器默认 `line-through`，无额外透明度 | 删掉自创的 `opacity:.85`，只留 `line-through` | R 全篇无 ／ S:716-719 |
| 分割线 | `border-bottom:1px solid var(--bg-color-0)`（参考仓暗色改 `--divider`）、`margin:6px 0` | `.cm-md-hr`：1px 下边线 `--hr-line`＋上 6px；`---` 三个字符在非活动行透明、光标回来才浮现 | R:764-769、I:885 ／ S:573-584 |
| 任务项 | 方框 `16px`、未选 `border:1.3px solid var(--fg-color)`、勾 SVG 14px 白色、方框右距 `8px`、勾选后 `line-through`＋`opacity:.375`；行最小高 `calc(1.5em+6px)`＝30px，没有普通列表项的 `li{padding:6px 0}`。勾选底色 rnx 是 `--select-color-0`＝`rgb(46,170,220)`，N 的全部 token 里已没有这个青色调 | `appearance:none` 自绘：16px 方框、1.3px 边、勾用内嵌 SVG、右距 8px；勾选后文字用 `color-mix` 淡到 37.5%＋删除线，**方框保持满色蓝**——整行 `opacity` 会连方框一起洗白，真 Notion 勾选框不淡；光标停在那一行时不淡（否则改不了字）。**删除线挂文字、不挂整行**（2026-12-07 修）：行级 `text-decoration` 会沿行盒画过勾选框与框前空格，看着像一条线压在方框下面；现在由 bundle 用 `Decoration.mark` 只罩文字，标记替换时连符号后的空格一起收掉。方框蓝取 N 的动作蓝 `#2783de`（`--c-bluBacAccPri`，2026-12-07 改，之前是 rnx 的青色）。行高按 to-do 块单独收：上下 3px＝30px（普通列表行仍是 36px，2026-12-07 补，之前误跟列表行）。rnx 8.0.8 的 `notion-to-do-checked` 类挂错层（挂在 `.notion-to-do-body` 上，选择器却写 `.notion-to-do-checked .notion-to-do-item`），只读视图里该规则实际不生效，所以这里按真 Notion 的观感落地 | R:1818-1843、R:2186-2193、R:2199-2211、R:22 ／ N ／ S:779-821 |
| 表格表头底色 | `var(--bg-color-0)` = `rgba(135,131,120,.15)` | 改用同值的 `--chip`，删掉自创的 `--field` | R:18、R:3023-3029 ／ B:`.cm-md-table-head`、S:26 |
| 表格边框 | rnx 用 `var(--fg-color-5)` = `rgba(55,53,47,.024)`；N 的边框 token `--c-borPri` 是 `#e6e5e3`（深色 `#383836`） | 走 `--line`，2026-12-07 起值即 N 的 `--c-borPri`。仍属有意偏离 rnx：0.024 的线在 1px 上等于看不见。旧值 `rgba(55,53,47,.09)` 与今日 `#e6e5e3` 在白底上几乎同色，所以旧观感碰巧接近，但出处已换成 N | R:12、R:3014-3018 ／ N ／ B:`.cm-md-table-*` |
| 编辑区选中色 | rnx `.notion *::selection{background:var(--select-color-1)}` = `rgba(45,170,219,.3)`；今日 Notion 从 `www.notion.so` 的 main CSS 取到 `::selection{background:#2383e224}` | 外壳 `::selection` 与编辑器 `.cm-selectionBackground` 统一走 `--select`；2026-12-07 起值 `rgba(35,131,226,.14)`＝`#2383e224`（旧的青 `.3` 已不在今日 token 里） | R:23、R:160-161 ／ N ／ S:123-125、S:603-607 |
| 按钮 focus | `outline:2px solid var(--fg-color)`、`outline-offset:2px` | 照搬（`button`/`summary` 的 `:focus-visible`） | R:1263-1264 ／ S:133-138 |
| 按钮过渡与禁用 | `min-height:32px`、`transition:background-color .15s ease`、`:disabled{opacity:.4; cursor:not-allowed}` | `.primary` 32px＋`.15s` 过渡＋`:active` 加深一档＋`:disabled .4`；`.ghost`/`.foot-btn` 同套过渡 | R:1244-1270 ／ S:827-853、S:855-877 |
| 页脚按钮禁用 | rnx `.4`＋`not-allowed`；参考仓的禁用是 `.6` | `.foot-btn:disabled{opacity:.4; cursor:not-allowed}`。两份冲突取 rnx。这个按钮运行中真会被禁用（用量查询期间，`web/src/main.ts:412`），之前没有任何禁用态反馈 | R:1267-1269（对 I:549）／ S:382-388 |
| 顶栏标题与保存状态之间距 | `.topbar{gap:12px; padding:0 12px 0 16px}` | `.doc-head` 的 `gap` 由 8px 改成 12px，左右内缩本来就和参考仓一致 | I:361-370 ／ S:433-441 |
| 对话框输入框 | `padding:10px 12px`、`border-radius:6px`、`border:1px solid var(--line)` | 照搬，删掉自创的 `height:32px`（高度由内缩撑） | I:537-541 ／ S:1022-1034 |
| 保存状态 | `padding:0 6px`；保存中→`--ink`、已保存→`--accent`、错误→`--danger` | `padding:0 6px`＋`[data-kind="saving"]` 用 `--ink`，并联动顶部进度条 | I:437-440 ／ S:456-475 |
| 侧栏标题 | `.workspace-label{font-size:14px;font-weight:500;color:var(--sb-text)}` | 14px／500／`--sb-text`（原 600／`--ink`，参考仓渲染比对后改） | I:185-192 ／ S:192-203 |
| 侧栏头部 | `.sidebar-head{padding:10px 8px 4px}` | 曾按参考仓用 `10px 8px 4px`（高 38px）。2026-12-07 用户要求侧栏顶栏与正文顶栏同高、那一行对齐，改为与 `.doc-head` 同取 `--topbar-height`（45px），左右内缩也相同（左 16px／右 12px）；实测两栏内容中心线都在 22.5px（`agent-workspace/head-align.mjs`，产物 `style-audit/head-align.json`） | I:91-96 ／ S:182-190 |
| 正文左右内缩 | `padding:0 calc(min(16px, 8vw))`，内容列宽 720 | 内缩算法照抄：`--side-pad: calc(max(0px,(100% - 900px)/2) + min(16px,8vw))`，窄屏 `min(16px,8vw)` 自己收到 16px。**列宽有意偏离 720→900px**（用户 2026-12-07 要求加宽，兼顾行宽与两侧留白；1280 窗宽下两侧空白从各 176px 收到各 86px，900px 是上限、更宽的屏不继续拉） | R:735-741、R:52 ／ S:488-495、S:589 |
| 页底留白 | `padding-bottom:calc(max(10vh, 120px))` | 照搬，写在 `.cm-content` 的下内缩上 | R:611-613 ／ S:588-589 |
| 页标题 | `2.5em`（16px 基准＝40px）、`line-height:1.2`、`margin-bottom:20px`、无封面页顶距 `margin-top:48px`；字重旧权威冲突（rnx 600、参考仓 700），今日 notion.site 实测 `40px/700` | `--title-top:48px`、`--title-band:116px`＝48＋40×1.2＋20；字重 700（2026-12-07 按 N 的实测改回：本机 headless Chrome 在今日 notion.site 上读到页标题 `font-weight 700`；此前按 R:481 取 600 是在 2021–2023 的 rnx 渲染页上量的，那页已不代表现在的 Notion）；删掉自创的 `letter-spacing:-.02em`（那是参考仓另一处大标题的字距，不是 `.notion-title` 的）。左边缘另补 6px，见「三、自创」末条 | R:478-484、R:615-617、I:884 ／ N ／ S:491-494、S:511-537 |
| 暗色触发 | `:root.dark` ＋ `.dark-mode` 两套类，由脚本 `matchMedia` 初始化，侧栏有深浅切换按钮 | **未改**，仍是 `@media (prefers-color-scheme)`：应用内切换要的是设置项与开关，属功能不是样式，挪到表四 | I:32-53、R:94-137 ／ S:61-95 |

## 二、缺失：纯观感件（本轮补了这些）

| 项目 | Notion 的值 | 状态 |
| --- | --- | --- |
| 过渡动效 | 行 hover `background 120ms ease-in`（R:806-808）、链接 `100ms ease-in`（R:779-781）、按钮 `background-color .15s ease`（R:1251） | 已补（S:273、S:754-756、S:839、S:864-866、S:374）；另加 `@media (prefers-reduced-motion: reduce)` 一键关掉全部过渡（S:151-159）。树箭头 `transform .15s`（I:273-276）、下拉 `slideDownAndFade 400ms`（R:3263-3268）、窄屏侧栏 `transform .2s`（I:594-608）三处依附的件站上没有，见表四 |
| 顶部进度条 | `height:2px`、`linear-gradient(90deg,transparent,var(--accent),transparent)`（I:581-586） | 已补（S:497-507）：保存中亮、落定收。I 用 `position:sticky`，本站的滚动容器是 CodeMirror 的 `.cm-scroller`，绝对定位在正文顶端才等效，写法不同、观感相同 |
| 离屏跳渲染 | `.tree-row{content-visibility:auto; contain-intrinsic-size:auto 30px}`（I:905-908） | 已补在 `.tree-file`（S:274-276） |
| 弹层阴影 | 搜索面板 `0 0 0 1px rgba(15,15,15,.05), 0 5px 10px rgba(15,15,15,.1), 0 15px 40px rgba(15,15,15,.2)`（R:2820-2824）、浮层 `0 8px 24px rgba(0,0,0,.12)`（I:762 里 `var(--shadow, …)` 的兜底值）、卡片 `0 1px 3px rgba(15,15,15,.08)`（I:21） | 已补成 `--pop-shadow`/`--float-shadow`/`--card-shadow` 三枚 token（S:45-48）；深色档两份权威都没给单独值，`--pop-shadow` 深浅同值，另两枚跟 I:52 的深色写法 |
| 树行 hover 才出现的行内按钮 | 22x22，默认 `display:none`，行 hover 与 `:focus-visible` 时 `display:grid`（I:315-327） | **未做**：要的是重命名/删除入口，属功能 |
| tooltip | `background:#222; color:#fff; padding:6px 8px; border-radius:6px; font-size:14px`（R:1006-1023） | **未做**：rnx 那枚挂在「复制代码」按钮上，站上没有该按钮；现在用原生 `title` |
| 加载 spinner | `@keyframes spinner{to{transform:rotate(360deg)}}`、`0.6s linear infinite`（R:2905-2912） | 转速已用在启动提示的转环上（S:967-986）；**圈的形状是自创**（权威里那是 SVG 图标），见表三 |
| 9 档文字色/底色 | `.notion-red`…`.notion-gray` 与 `_background`，深色另有一套（R:26-44、R:110-118） | **未做**：要 Markdown 之外的颜色语法，属功能 |

## 三、自创（本轮清掉或注明）

- `--field: rgba(55,53,47,.04)`：**已删**，表头与 `.result` 改 `--chip`（R:18），输入框底色改 `--bg`。
- `--shadow`：**已删**，换成分层且有出处的三枚（`--pop-shadow` R:2820-2824、`--float-shadow` I:762、`--card-shadow` I:21）。
- `.cm-md-strike{opacity:.85}`：**已删**，回到浏览器默认删除线。
- 滚动条 `scrollbar-width:thin; scrollbar-color:var(--scroll-thumb)`（S:142-147）：**保留**。两份权威里没有任何通用滚动条规则，只有 `.notion-tab-scroll` 的隐藏写法（R:3529-3540）。深色补了对应 alpha（浅色 `rgba(55,53,47,.22)`、深色 `rgba(255,255,255,.22)`），否则深底上看不见。
- 行内图 `max-height:1.5em`（B:`.cm-md-img`）：**保留**。Notion 没有「夹在一句话里」的图这一档，不夹的话一枚小图标会把整行撑成半屏高。
- 列表符号与文字之间 `margin-right:8px`（S:677-681）：**保留**。rnx 的符号是行内文本带一个空格，没有这条规则；取 8px 是因为任务框右距就是 8px（R:2209-2211），两档对齐。
- 任务方框 `border-radius:3px`（S:778）：**保留**。R:1818-1843 的方框没写圆角，16px 直角框在深色下刺眼。
- 启动提示的转环 `.boot::before`（S:975-986）：**保留**。转速有出处（R:2905-2912），形状没有——权威里那是 SVG。
- 对话框遮罩 `.dlg::backdrop`（S:1006-1013，浅色 `rgba(15,15,15,.35)`、深色 `rgba(0,0,0,.6)`）：**保留**。rnx 与参考仓都没有模态遮罩的数值（`<dialog>` 不写 backdrop 就是全透明），这层是本站为了让对话框抬起来而加的。
- 对话框输入框 focus 的 `outline:2px solid var(--accent-soft)`（S:1035-1037）：**保留**。R:1263-1264 那 2px 描边是给按钮的，输入框这里用系统蓝软底。
- 侧栏账户头像 20x20、圆角 5px、底色 `#5f5e59`（S:325-337）：**保留**。底色跟 I:14 的 `--sb-text` 同值；尺寸两份权威都没有。
- 表格边框用 `--line`（.09）而非 rnx 的 `--fg-color-5`（.024）：见表一该行。
- 页标题左内缩多 6px（S:524-529）：CodeMirror 基础主题给每行留了 `padding: 0 2px 0 6px`（`@codemirror/view/dist/index.js:6854`），正文文字因此比 `--side-pad` 靠右 6px；标题补同样的数才与正文、表格、图片同一条竖线。整栏于是统一右移 6px，Notion 的相对关系不变。

## 四、缺失但要功能支撑（本轮不动）

侧栏搜索框（含 ⌘K 徽标，I:105-147）、面包屑（I:374-412）、顶栏按钮组（I:414-435）、层级树与展开箭头（I:249-280）、页面 emoji 图标与封面（R:640-698、R:561-568）、Toggle / Callout / 书签卡 / PDF 卡 / 数据库视图（R:1185-1214、I:829-838、R:1636-1652）、全宽模式（R:742-747）、右侧目录 aside（R:175-222）、树行 hover 的行内按钮（I:315-327，要重命名/删除入口）、9 档颜色语法（R:26-44）、深浅色应用内切换（I:32-53）、下拉与箭头的动效（依附的件还没做）。

## 五、做法

1. 先改 `S` 的 token 与外壳（一、二类里属于 `S` 的行），每处加一行注释写 `R:行号` 或 `I:行号`。
2. 再改 `B` 的 theme 段（表格底色与边框、图片、任务框）。
3. `npm run build` 出新产物并复制进 `web/public/note-editor/`，跑 headless Chrome 量几何与 `getComputedStyle`，浅色/深色、1280 与 393 两档都截图。
4. 表一逐条改完并注明现值，表二按项补，改动只写进本文与 `web/README.md`，不留 TODO。

## 六、验收（2026-12-07 实测）

量法：headless Chrome 开 `http://localhost:5173/?mock=1`，点开「欢迎」这篇教程，逐屏滚动取样 `getComputedStyle` 与矩形；窄屏与深浅色分别用 `Emulation.setDeviceMetricsOverride`、`Emulation.setEmulatedMedia` 切。脚本与读数在 `agent-workspace/style-audit*.mjs`、`agent-workspace/style-audit/`（`readings.json`、`readings2.json`、`align.txt`、`check.txt`、四张 `desktop-*`/`phone-*` 截图、`align-1280.png`、`align-393.png`、`check-1280.png`、`check-393.png`）。

1. **token 读数与出处一致**（浅色／深色，2026-12-07 校正后）：`--text`/`--ink` `#2c2c2b`／`#f0efed`（N `--c-texPri`）、`--ink-strong` `#5f5e59`／`#bcbab6`（N `--c-texAccPri`）、`--muted` `#7d7a75`／`#ada9a3`（N `--c-texSec`）、`--dim` `#a19e99`／`#7d7a75`（N `--c-texTer`）、`--line` `#e6e5e3`／`#383836`（N `--c-borPri`）、`--hover` `rgba(55,53,47,.06)`／`rgba(255,255,255,.055)`（N `--ca-butHovBac` `#37352f0f`／`#ffffff0e`）、`--link` `rgba(55,53,47,.4)`／`rgba(255,255,255,.9)`（N `--cl-linDecCol`、R:777、R:95）、`--select` `rgba(35,131,226,.14)`（N `::selection` `#2383e224`，深浅同值）、`--accent`/`--check` `#2783de`（N `--c-bluBacAccPri`，深浅同值）、`--error` `#e56458`（N `--c-redTexAccPri`，深浅同值）、`--code-bg` `rgb(247,246,243)`／`rgba(255,255,255,.032)`（N `--cd-codBloBac` `#f7f6f3`／`#ffffff08`）、`--highlight` `rgb(251,243,219)`／`rgb(86,67,40)`（N `--c-marEdiBacHovYel` `#fbf3db`／`#564328`）、`--chip` `rgba(135,131,120,.15)`（R:18/20，N 未取到对应 token）、`--hr-line` `rgba(135,131,120,.15)`／`rgba(255,255,255,.094)`（R:769、I:48）、`--radius` 4px、`--row-height` 30px（I:25、I:24）。旧的 `--hairline` 已删（无引用）。
2. **块级几何**（1280 档，实测行高）：正文首行若是标题 → 上 3px／下 4px（本轮改动，改前 35.4px）；非首行 h1 78px（30px 字／39px 行高／上 35.4px＝3px＋1.08em／下 4px）、h2 66px（上 29.4px）、h6 29px（上 3px 只有每行本身那 3px）、正文行 30px、空行 12px（用户定，改前 22px）、列表行 36px（上下各 6px，改前 42px）、任务行 30px（to-do 块单独一档，改前跟着列表行 36px）、引用 42.4px（上下各 9.2px＝.2em＋6px）、代码块行 26.8px、表格行 38px、分割线 16px、任务方框 16x16、行内代码 21.4px；正文块级图在 720px 列下量得 720x480，列宽改 900 后按列宽等比缩（图宽超过 868px 才夹，见第 11 条）。
3. **一条竖线**：1280 档页标题文字左边缘 332px、正文首行文字 332px；393 档 22px／22px。`--side-pad` 在 1280 档算出 86px（正文列 900px，主区 1040，(1040−900)/2＋16），1440 档 166px（文字左边缘 412px），393 档 16px；`.cm-content` 上内缩 116px＝`--title-band`。列的右边缘 1280 档在 1194px、393 档在 377px。
4. **上一轮三处改动的实测**（`agent-workspace/style-audit/check.txt`）：首行标题 `padding` 读数 `3px / 4px`，同页后面的 h2 仍是 `29.4px / 4px`；`.doc-head` 的 `gap` 12px、`padding` `16px 12px`（1280）与 `12px 12px`（393）；`.foot-btn:disabled` 规则在 CSSOM 里存在，运行时计算值 `opacity 0.4 / cursor not-allowed`。
5. **一处量法坑**：headless Chrome 的 `pointer` 恒为 `coarse`（`matchMedia('(pointer: coarse)')` 返回 true），所以截图与读数里侧栏行是触摸档的 42px，不是鼠标档的 30px（S:259 与 S:1081-1084）。鼠标档的值要从 CSSOM 读，不能只看计算值。真机（鼠标／手指）上的行高、深浅色观感、进度条与弹窗观感，只有你点了才算验过。
6. **侧对侧比对后的三处改动**（`agent-workspace/style-audit/v2.txt`）：把 rnx 自己的 `styles.css` 用等价标记渲染成对照页（`agent-workspace/notion-ref/`），量出页标题 600、列表逐行只该有 6px、工作区名是 500 且更淡，三处当时已按 R/I 改回；复测读数：页标题 `font-weight 600 / 40px`、侧栏标题 `500 / rgb(95,94,89)`、正文首行仍是 `3px / 4px`。截图 `v2-1280.png`、`v2-393.png`。**其中页标题那条已在 2026-12-07 被推翻**：那页渲染的是 2021–2023 年的 rnx，今日 notion.site 的页标题实测 700（见第 9 条），现值 700；列表 6px 与侧栏标题两条不受影响。
7. **空行与勾选项复测**（`agent-workspace/style-audit/v3.txt`、`v3-lists.png`、`v3-1280.png`）：空行 `12px`（行高 12、上下不加 3px）；勾选行文字色 `srgb(55,53,47)/0.375`、行 `opacity 1`，方框底色与不透明度保持满值。方框底色当时读数是 `rgb(46,170,220)`（rnx 青），2026-12-07 已改为今日 Notion 的动作蓝 `rgb(39,131,222)`（见第 9 条）。
8. **控制台**：只有一条 404，是浏览器自己请求 `/favicon.ico`（`web/index.html` 里没挂图标），与本轮改动无关。
9. **配色审计（2026-12-07，按 N 校正）**：脚本 `agent-workspace/audit-colors.mjs` 在 headless Chrome 里打开 `?mock=1`，浅色/深色各跑一遍，读 `getComputedStyle` 与目标元素色值，产物 `agent-workspace/style-audit/palette.json`、`palette-light.png`、`palette-dark.png`。复测读数：浅色正文 `rgb(44,44,43)`、页标题 `700 / 40px`、勾选框 `rgb(39,131,222)`、选中 `rgba(35,131,226,.14)`；深色正文 `rgb(240,239,237)`、`--line #383836`、`--code-bg rgba(255,255,255,.032)`、`--highlight rgb(86,67,40)`。逐项旧值→现值：正文 `#37352f`→`#2c2c2b`，次级文字 `rgba(55,53,47,.65)`→`#7d7a75`，弱文字 `rgba(55,53,47,.4)`→`#a19e99`，边框 `rgba(55,53,47,.09)`→`#e6e5e3`，动作蓝 `#2383e2`→`#2783de`，选中共青 `rgba(45,170,219,.3)`→`#2383e224`，勾选框 `#2eaadc`→`#2783de`，错误红 `#eb5757`→`#e56458`，深色正文 `.81`→`#f0efed`，深色动作蓝 `#528cca`→`#2783de`，深色错误红 `#e03e3e`→`#e56458`。本来就和 N 逐字节相同的保留不动：`--sb-text #5f5e59`、`--sb-label #7d7a75`、`--sb-icon #8e8b86`、`--highlight #fbf3db`、`--code-bg #f7f6f3`、`--link #37352f40`、深色 hover `.055`。**没验到的**：侧栏 hover/选中（公开页无侧栏，N 只给了选中项底色 `#00000008`）、行内代码红（N 的 token 表里没有对应项）、`--chip`（无对应 token），这三处仍是 R/I 旧值，要等应用内或带侧栏/代码的公开页复核。
10. **勾选删除线只罩文字（2026-12-07 修）**：用户报告勾选后「选框前面有一条线，像压在选框下面」。探针 `agent-workspace/task-strike-probe2.mjs` 与 `task-strike-active.mjs`，产物 `style-audit/task-strike2.json`、`task-strike-zoom.png`、`task-strike-active.json`。修前读数：整行 `text-decoration-line: line-through`，行内容从 x=443 起、勾选框 447–463，框前 4px 空格与框后 8px 外边距都被线穿过。修后：行级 `text-decoration: none`，文字 mark `.cm-md-taskdone` 为 `line-through`；勾选框落在 443（与列表符号同一条缩进线），文字从 467 起；点进该行后 mark 消失、行色回到 `rgb(44,44,43)`、原文的标记与空格恢复（可编辑时不淡、不划线）。截图 `task-strike-zoom.png` 里勾选框四周无线。bundle 版本 `cm6+markdown-it@51c3b2b8a357`，已复制进 `web/public/note-editor/`。
11. **正文列加宽到 900px（2026-12-07，用户要求）**：探针 `agent-workspace/width-probe.mjs`，产物 `style-audit/width.json`、`width-1280.png`、`width-393.png`。1280 档：正文行盒 326–1194（宽 868＝900−2×16），文字左边缘 332；1440 档：行盒 406–1274、文字 412（列宽被 900px 封顶，不随屏宽继续拉）；393 档：行盒 16–377、文字 22，与加宽前一致。页标题文字与正文首行同一条竖线。原先 720px 列在 1280 档左右各留 176px，现在各 86px；900px 是上限，再宽的屏只增加两侧留白。
12. **侧栏收合与窄屏抽屉（2026-12-07，用户要求）**：交互出处为 Notion 官方帮助 [Navigate with the sidebar](https://www.notion.com/help/navigate-with-the-sidebar)（2026-12-07 取：按钮开合、`cmd`/`ctrl`+`\`）；按钮字形以现产品界面为准——官方帮助文字写 `>>`/`<<`，实际是**侧栏面板图标**（横向圆角矩形＋靠左约三分之一竖线），开合共用一枚不镜像（按用户 2026-12-07 提供的现产品截图与帮助页官方视频画面核对）。窄屏抽屉数值出处为 `superlight-notion/src/index.css:594-608`（fixed、`translateX(-105%)`、`.open{transform:none}`、200ms）。桌面收合走负外边距 160ms，侧栏保持 240px 宽；窄屏抽屉免压暗层，只用透明 backdrop 接外部点击。探针 `agent-workspace/sidebar-probe.mjs`，产物 `style-audit/sidebar.json` 与四张 `sidebar-*.png`。读数：桌面点按后侧栏 -240px、正文 1280px、`localStorage` 存 `'1'`，刷新后仍收起；`Ctrl+\` 生效；393 档关闭 -252px／正文 393px／backdrop 隐藏，打开 0px，Esc 与选笔记都关。布局按用户意见定：收起按钮在侧栏顶栏最左，顶栏是纯工具图标行（左收起、右新建/刷新），不写应用名；侧栏滑出后正文顶栏最左出现同一枚面板图标。收起时侧栏 `inert`。手机真机未看。
