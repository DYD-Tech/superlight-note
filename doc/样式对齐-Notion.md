# 样式对齐 Notion

本文是网页版（`web/`）与共享编辑器（`superlight-markdown-editor/`）对齐 Notion 外观的对照台账：逐项列出 Notion 的值、我们站上的现值、以及判定。改样式前先在这里登记，避免凭印象改。

## 依据

数值来源：

- **R** = `agent-workspace/rnx/package/src/styles.css`，react-notion-x 8.0.8（npm tarball）——正文块级、行内、控件的权威。
- **I** = `agent-workspace/superlight-notion/src/index.css`——色板 token、外壳尺寸、侧栏与顶栏的权威（参考仓，`DYD-Tech/superlight-notion`）。
- **N** = 2026-12-07 直接取自 Notion 自己（第一方）：headless Chrome 打开公开页 `https://nepton-x-o.notion.site/...`，读 `getComputedStyle` 拿到 Notion 挂的 757 个 `--c-*` 设计 token，浅色落 `agent-workspace/tokens-notion1.json`、深色落 `tokens-notion1-dark.json`（同页还留了计算后的正文色 `rgb(44,44,43)`、页标题 `40px/700` 作为对照）；选中底色另取 `https://www.notion.so/_assets/main-7bc0bfd60a0cfd7e.css` 的 `::selection{background:#2383e224}`。颜色冲突时以 N 为准——R/I 冻结在 2021–2023 年的 Notion，N 是现在的 Notion；排版仍以 R/I 为准。
- **S** = `web/src/style.css`（本站外壳与编辑器标记样式）。
- **B** = `superlight-markdown-editor/src/index.js` 里 `EditorView.theme` 那段（:1020 起）——表格、图片、任务框的样式。

判定分三类：**偏差**（Notion 有对应项，数值不同）、**缺失**（Notion 有，我们完全没有）、**自创**（我们写了但权威里没有）。两份旧权威互相冲突时以 R 为准，采用哪一份写在该条目的注释里；颜色项另有 N 时以 N 为准。

公开网页侧的 Notion 帮助中心仍只有定性说明；N 取的是一次真实渲染后的 token 表，不是帮助页文案。

## 一、偏差（本轮已全部改完，取值见注释）

| 项目 | Notion 的值 | 本站现值 | 出处 |
| --- | --- | --- | --- |
| 标题上间距 | h1 `font-size:1.875em`+`margin-top:1.08em`、h2 `1.5em`/`1.1em`、h3 `1.25em`/`1em`、h4 `1.15em`/`1em`；`.notion-h` 另有 `line-height:1.3`、`font-weight:600`、`padding:3px 2px`、`margin-bottom:1px` | 单行源码排不出「块」，把 `margin-top` 折进行内缩：h1 `calc(3px + 1.08em)`、h2 `calc(3px + 1.1em)`、h3/h4 `calc(3px + 1em)`，下边 4px＝`margin-bottom:1px`＋`padding-bottom:3px`；h5/h6 只给下边 4px（rnx 没有 h5/h6 的上间距规则） | R:486-495、R:501-536 ／ S:615-657 |
| 正文第一行是标题 | 紧跟页标题的 h1–h4 `margin-top:0`；整页第一块 h1 也归零 | 首行的 h1–h4 `padding-top:3px`（只剩 `.notion-h` 自身那 3px 行内缩）。2026-12-07 起这条只管首行直接写 h2–h4 的笔记：页标题在 Notion 是页面属性、不在正文里，本站把标题做成文档第一行的 `# `，那一行不再套 `.cm-md-h1`，改套 `.cm-md-title`（上 0、下 20px），正文容器顶部按 R:616 留 48px（`--title-top`） | R:512-520 ／ S:673-681 |
| 链接的淡与过渡 | `color:inherit`、`border-bottom:.05em solid`＋`border-color:var(--fg-color-2)`＋`opacity:.7`，hover→`--fg-color-6`＋`opacity:1`，`transition:100ms ease-in` | 照搬：下边框 `0.05em`、`--link`/`--link-hover`、`opacity .7→1`、100ms ease-in；wiki 链接与正文链接同一档 | R:772-787 ／ S:746-763 |
| 空行 | `.notion-blank{min-height:1rem; padding:3px 2px; margin:1px 0}` ≈ 22px | `line-height:12px`、上下不叠 3px＝12px（2026-12-07 用户定的折中档：rnx 的空白块约 22px，压到 12px 让两段正文的文字间距＝18px，接近 Notion 又不至于点不进空行）。收行高而不是把字号设 0——字号 0 会把光标矩形压没 | R:793-799 ／ S:569-576 |
| 列表 | `padding-inline-start:1.7em`（无序）/`1.6em`（有序），`li{padding:6px 0}` | 缩进 `1.7em`（有序共用这一档，差 0.1em 不值得分两档），上下各 `6px`（`li{padding:6px 0}`；rnx 的块级 3px 只在整张列表上下各一次，不逐行加）；任务行不走这一档，见任务项行 | R:861-884、R:919 ／ S:669-675 |
| 围栏代码块 | `padding:1em`、`margin:4px 0`、`tab-size:2`、`font-size:85%`、`background:var(--bg-color-1)`、圆角 `--notion-corner-radius` | 左右 `1em`（单位是代码字号，实测 13.6px）、首末行补 `calc(1em + 4px)` 顶出那 4px 块距、`tab-size:2`、`font-size:.85em`、圆角 8px | R:933-950、R:91 ／ S:682-706 |
| 行内代码 | `padding:.2em .4em`、`font-size:85%`、`color:#eb5757`、圆角 rnx 用 8px 的 `--notion-corner-radius`；字体 `'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, Courier, monospace` | 内缩、字号、红字照搬；圆角留 4px（I:25 的 `--radius`）。`--mono` 西文原样抄 rnx，前头加 `Note CJK`，标题里反引号那截红字的汉字不跟界面语言换字体 | R:841-849、R:91 ／ S:82-84、S:1249-1256 |
| 引用 | `border-left:3px solid currentcolor`、`padding:.2em .9em`、`margin:6px 0`、`font-size:1.2em` | 左边线 3px＋`padding: calc(.2em + 6px) .9em`（把 6px 块距折进上下内缩）；**不放大字号**——真 Notion 的引用不放大，1.2em 是 rnx 的偏离 | R:753-762 ／ S:738-744 |
| 删除线 | 走浏览器默认 `line-through`，无额外透明度 | 删掉自创的 `opacity:.85`，只留 `line-through` | R 全篇无 ／ S:716-719 |
| 分割线 | `border-bottom:1px solid var(--bg-color-0)`（参考仓暗色改 `--divider`）、`margin:6px 0` | `.cm-md-hr`：1px 下边线 `--hr-line`＋上 6px；`---` 三个字符在非活动行透明、光标回来才浮现 | R:764-769、I:885 ／ S:573-584 |
| 任务项 | 方框 `16px`、未选 `border:1.3px solid var(--fg-color)`、勾 SVG 14px 白色、方框右距 `8px`、勾选后 `line-through`＋`opacity:.375`；行最小高 `calc(1.5em+6px)`＝30px，没有普通列表项的 `li{padding:6px 0}`。勾选底色 rnx 是 `--select-color-0`＝`rgb(46,170,220)`，N 的全部 token 里已没有这个青色调 | `appearance:none` 自绘：16px 方框、1.3px 边、勾用内嵌 SVG、右距 8px；勾选后文字用 `color-mix` 淡到 37.5%＋删除线，**方框保持满色蓝**——整行 `opacity` 会连方框一起洗白，真 Notion 勾选框不淡；光标停在那一行时不淡（否则改不了字）。**删除线挂文字、不挂整行**（2026-12-07 修）：行级 `text-decoration` 会沿行盒画过勾选框与框前空格，看着像一条线压在方框下面；现在由 bundle 用 `Decoration.mark` 只罩文字，标记替换时连符号后的空格一起收掉。方框蓝取 N 的动作蓝 `#2783de`（`--c-bluBacAccPri`，2026-12-07 改，之前是 rnx 的青色）。行高按 to-do 块单独收：上下 3px＝30px（普通列表行仍是 36px，2026-12-07 补，之前误跟列表行）。rnx 8.0.8 的 `notion-to-do-checked` 类挂错层（挂在 `.notion-to-do-body` 上，选择器却写 `.notion-to-do-checked .notion-to-do-item`），只读视图里该规则实际不生效，所以这里按真 Notion 的观感落地 | R:1818-1843、R:2186-2193、R:2199-2211、R:22 ／ N ／ S:779-821 |
| 表格表头底色 | `var(--bg-color-0)` = `rgba(135,131,120,.15)` | 改用同值的 `--chip`，删掉自创的 `--field` | R:18、R:3023-3029 ／ B:`.cm-md-table-head`、S:26 |
| 表格边框 | rnx 用 `var(--fg-color-5)` = `rgba(55,53,47,.024)`；N 的边框 token `--c-borPri` 是 `#e6e5e3`（深色 `#383836`） | 走 `--line`，2026-12-07 起值即 N 的 `--c-borPri`。仍属有意偏离 rnx：0.024 的线在 1px 上等于看不见。旧值 `rgba(55,53,47,.09)` 与今日 `#e6e5e3` 在白底上几乎同色，所以旧观感碰巧接近，但出处已换成 N | R:12、R:3014-3018 ／ N ／ B:`.cm-md-table-*` |
| 编辑区选中色 | rnx `.notion *::selection{background:var(--select-color-1)}` = `rgba(45,170,219,.3)`；今日 Notion 从 `www.notion.so` 的 main CSS 取到 `::selection{background:#2383e224}` | 外壳 `::selection` 与编辑器 `.cm-selectionBackground` 统一走 `--select`；2026-12-07 起值 `rgba(35,131,226,.14)`＝`#2383e224`（旧的青 `.3` 已不在今日 token 里） | R:23、R:160-161 ／ N ／ S:123-125、S:603-607 |
| 按钮 focus | `outline:2px solid var(--fg-color)`、`outline-offset:2px` | 照搬正文色（`button`/`summary` 的 `:focus-visible`，键盘聚焦可见；普通点击不画焦点框）。Card 的按钮也用主题正文色，蓝框只用于输入与选值字段，主操作文字与真实选中标志不变 | R:1263-1264 ／ S:133-138 |
| 按钮过渡与禁用 | `min-height:32px`、`transition:background-color .15s ease`、`:disabled{opacity:.4; cursor:not-allowed}` | `.primary` 32px＋`.15s` 过渡＋`:active` 加深一档＋`:disabled .4`；`.ghost`/`.foot-btn` 同套过渡 | R:1244-1270 ／ S:827-853、S:855-877 |
| 页脚按钮禁用 | rnx `.4`＋`not-allowed`；参考仓的禁用是 `.6` | `.foot-btn:disabled{opacity:.4; cursor:not-allowed}`。两份冲突取 rnx。这个按钮运行中真会被禁用（用量查询期间，`web/src/main.ts:412`），之前没有任何禁用态反馈 | R:1267-1269（对 I:549）／ S:382-388 |
| 顶栏标题与保存状态之间距 | `.topbar{gap:12px; padding:0 12px 0 16px}` | `.doc-head` 的 `gap` 由 8px 改成 12px，左右内缩本来就和参考仓一致 | I:361-370 ／ S:433-441 |
| 对话框输入框 | `padding:10px 12px`、`border-radius:6px`、`border:1px solid var(--line)` | 照搬，删掉自创的 `height:32px`（高度由内缩撑） | I:537-541 ／ S:1022-1034 |
| 保存状态 | `padding:0 6px`；保存中→`--ink`、已保存→`--accent`、错误→`--danger` | `padding:0 6px`＋`[data-kind="saving"]` 用 `--ink`，并联动顶部进度条 | I:437-440 ／ S:456-475 |
| 侧栏标题 | `.workspace-label{font-size:14px;font-weight:500;color:var(--sb-text)}` | 14px／500／`--sb-text`（原 600／`--ink`，参考仓渲染比对后改） | I:185-192 ／ S:192-203 |
| 侧栏头部 | `.sidebar-head{padding:10px 8px 4px}` | 曾按参考仓用 `10px 8px 4px`（高 38px）。2026-12-07 用户要求侧栏顶栏与正文顶栏同高、那一行对齐，改为与 `.doc-head` 同取 `--topbar-height`（当时 45px），左右内缩也相同（左 16px／右 12px）；2026-12-08 该变量全局改 50px（与安卓笔记顶栏 `note.html #toolbar` 同高），复测四种状态两栏高都 50、中心线都 25px（`agent-workspace/topbar-probe.mjs`，产物 `style-audit/topbar.json`） | I:91-96 ／ S:182-190 |
| 正文左右内缩 | `padding:0 calc(min(16px, 8vw))`，内容列宽 720 | 内缩算法照抄：`--side-pad: calc(max(0px,(100% - 900px)/2) + min(16px,8vw))`，窄屏 `min(16px,8vw)` 自己收到 16px。**列宽有意偏离 720→900px**（用户 2026-12-07 要求加宽，兼顾行宽与两侧留白；1280 窗宽下两侧空白从各 176px 收到各 86px，900px 是上限、更宽的屏不继续拉） | R:735-741、R:52 ／ S:488-495、S:589 |
| 页底留白 | `padding-bottom:calc(max(10vh, 120px))` | 照搬，写在 `.cm-content` 的下内缩上 | R:611-613 ／ S:588-589 |
| 页标题 | `2.5em`（16px 基准＝40px）、`line-height:1.2`、`margin-bottom:20px`、无封面页顶距 `margin-top:48px`；字重旧权威冲突（rnx 600、参考仓 700），今日 notion.site 实测 `40px/700`；空页标题与正文是两个可点位置 | 2026-12-07 起标题是文档第一行的 `# `（不再是浮在正文上方的独立元素），数值由编辑器 bundle 的 `.cm-line.cm-md-title` 给：40px、`line-height 1.2`、字重 700、下内边距 20px、上 0；画布顶部留 `--title-top:48px`。字重取 700 的依据不变（本机 headless Chrome 在今日 notion.site 上读到页标题 `font-weight 700`；此前按 R:481 取 600 是在 2021–2023 的 rnx 渲染页上量的，那页已不代表现在的 Notion）；自创的 `letter-spacing:-.02em` 已删。左边缘不再单独补 6px——标题就是正文的一行，天然跟着 CodeMirror 每行那 6px 左内缩。首行没写 `# ` 时显示浅色「无标题」占位（`--dim`，不进文档）。**空笔记**由 `ensureMarkdownScaffold` 写成 `# \n`，标题行与正文行分开，对标 Notion 空页 | R:478-484、R:615-617、I:884 ／ N ／ S:529-531、`superlight-markdown-editor/src/index.js` `ensureMarkdownScaffold` / 标题装饰 |
| 正文字体 | rnx `--notion-font`：`ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, "Apple Color Emoji", Arial, sans-serif, "Segoe UI Emoji", "Segoe UI Symbol"`（R:2-5；今日 notion.site 公开页同一串）。不点名 Segoe UI Variable Display | `--sans` 前头加 `Note CJK`（只覆盖汉字，见下条自创），后面原样抄 `--notion-font`。编辑器 `.cm-editor` / `.cm-scroller` / 标题行都走这套，bundle 不再写 Segoe + 微软雅黑 | R:2-5 ／ N ／ S:14-81、S:1051-1134、B:`.cm-editor` |
| 暗色触发 | `:root.dark` ＋ `.dark-mode` 两套类，由脚本 `matchMedia` 初始化，侧栏有深浅切换按钮 | **未改**，仍是 `@media (prefers-color-scheme)`：应用内切换要的是设置项与开关，属功能不是样式，挪到表四 | I:32-53、R:94-137 ／ S:61-95 |

## 二、缺失：纯观感件（本轮补了这些）

| 项目 | Notion 的值 | 状态 |
| --- | --- | --- |
| 过渡动效 | 行 hover `background 120ms ease-in`（R:806-808）、链接 `100ms ease-in`（R:779-781）、按钮 `background-color .15s ease`（R:1251） | 已补（S:273、S:754-756、S:839、S:864-866、S:374）；另加 `@media (prefers-reduced-motion: reduce)` 一键关掉全部过渡（S:151-159）。树箭头 `transform .15s`（I:273-276）、下拉 `slideDownAndFade 400ms`（R:3263-3268）、窄屏侧栏 `transform .2s`（I:594-608）三处依附的件站上没有，见表四 |
| 顶部进度条 | `height:2px`、`linear-gradient(90deg,transparent,var(--accent),transparent)`（I:581-586） | 已补（S:497-507）：保存中亮、落定收。I 用 `position:sticky`，本站的滚动容器是 CodeMirror 的 `.cm-scroller`，绝对定位在正文顶端才等效，写法不同、观感相同 |
| 离屏跳渲染 | `.tree-row{content-visibility:auto; contain-intrinsic-size:auto 30px}`（I:905-908） | 已补在 `.tree-row` |
| 笔记窗口 | 项目采用浏览器 Card V6 | note-overlays.css 统一桌面和手机浮窗的中性描边及双层投影。手机居中菜单和对话框只用描边与原遮罩。公开首页是独立入口，语言菜单采用同样参数，在强制颜色模式下保留系统色边框。编辑器图片按钮沿用控件阴影。 |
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
- 点图亮出的「编辑」按钮（B:`.cm-md-img-edit`，2026-12-07）：**自创件、保留**。查过的来源都没有可抄的数值——R（rnx 8.0.8 `styles.css`）与 I（参考仓 `index.css`）里没有任何图片控件／图块工具栏规则（R 只有 `.notion-image` 的块级与圆角，`:1169`），今日 notion.site 的公开页上没有可直接量的图块工具栏。所以颜色和尺寸全部用站内既有 token 拼一枚浮层：底 `--card`、1px 发丝边 `--line`、圆角 `--radius` 4px、`--card-shadow` 抬起、悬停 `--hover`、字 13px/400 `--text`（触摸档 `6px 10px`）。位置是用户拍板的：排在图外上方、右边缘与图齐平（块图与灰牌），行内图上方没有可让的空间、排在图右侧。详见 `web/README.md`「点图先亮按钮」。
- 链接的点击行为（B:`.cm-md-link[data-href]`，2026-12-07）：**自创行为、保留**。样式有权威（见表一「链接的淡与过渡」，R:772-787），但「点一下就跳」这个交互本轮没在 R／I／今日公开页上找到可对标的说法——Notion 的公开帮助讲怎么插入链接，不讲编辑器里点击的按键组合，故记为按用户拍板自定：普通点击直接打开，光标已经在那一行时只落光标，Ctrl/Cmd+点任何时候都跳。多加的只有手型光标一条（`.cm-md-link[data-href]` 与 `.cm-md-wiki` 给 `cursor:pointer`），因为这里不是真的 `<a>`，浏览器不会自己加。详见 `web/README.md`「点链接直接跳」。
- 格式栏（S:`.fmt-*`，2026-12-07）：**自创件、保留**。R（rnx 8.0.8 `styles.css`）与 I（参考仓 `index.css`）里 `toolbar|fmt` 搜不到任何规则，今日 notion.site 的公开页也量不到格式栏——真 Notion 的这类动作在斜杠菜单和选区浮层里，不是一条常驻栏，所以对不上的不是数值而是这件东西本身。站内能抄的只有浮层语言：底 `--card`、1px `--line`、圆角 6px、`--card-shadow`/`--float-shadow`、悬停 `--hover`、点亮态 `--chip`（不用动作蓝，顶栏同时响两三枚太吵）。尺寸与位置抄自己家：宽屏沿用顶栏按钮那一档（26px，触摸档 32px），窄屏 44px 一条贴屏幕底部、`--fmt-h:52px`、排不下收进「更多」，这几条与安卓端 `note.html` 同值（用户 2026-12-07 指定「手机版按安卓端的做法」）。详见 `web/README.md`「格式栏」。栏尾的撤销/重做与改名（2026-12-08）同属自创件：与格式按钮混成一排、同一套收纳（窄屏放不下一起进「更多」），栈空置灰；Notion 的这几项动作在它自己的浮层与标题菜单里，没有常驻位置可对，也不去对。
- 格式栏图标（含「更多」及其中的按钮）用 `--ink-strong`，比副文色 `--muted` 更容易辨认。选中态仍用 `--chip` 托底，禁用的撤销和重做仍置灰。
- 文首 YAML（B:`front-matter.js`）：参照 Notion 官方[页面属性布局](https://www.notion.com/help/layouts)的截图，展开后左侧是灰色字段名和类型图标，右侧是属性值，列表值用短圆角标签，整组不加背景或边框。灰标签取 N 的 `--c-graBacSec`（浅 `#f0efed`／深 `#383836`），字体沿用正文的 `--sans`。标签和反向链接保留 6px 横向内边距，左侧内边距放入列间空白，所以值的文字起点一致，换行也对齐。默认折叠是本产品的取舍，标题下只留「属性」和箭头。展开时，同行右侧显示「查看 YAML」；编辑原文时换成「取消」和浅灰底的「应用」。这一行鼠标档 30px，触摸档 44px。
- 正文拖动排序（`superlight-markdown-editor/src/line-reorder.js`）：Notion 的[编辑帮助](https://www.notion.com/help/writing-and-editing-basics)说明了左侧六点手柄和蓝色落点线，[块排序演示](https://www.notion.com/help/columns-headings-and-dividers)可看到拖动时随鼠标移动的内容。本站手柄取 18 × 22px、两列三点和 4px 圆角。所有手柄固定在正文左侧同一列，与正文块边缘留 10px（到普通正文文字约 16px）；这里使用本站的间距，不是 Notion 的 CSS 实测值。鼠标编辑时左侧至少留 30px，纯触屏保留原正文内缩。灰点、悬停底和按下底用 `--dim`、`--hover` 和 13% `--text`；原块以浅蓝提示，浮动预览是同宽淡化的原文行（约 38% 透明度，无白底、边框和阴影），落点线为 2px `--accent`。竖直方向仍按首行文字、列表符号、表格或代码首行、图片上沿、分割线分别定位。
- 「用标题作为文件名」那枚图标（S:`.fmt-btn[data-act="rename"]`）是自绘的描边文字框，框内有 `abc`，右侧是 I 形文字光标。它和撤销/重做一样是栏尾一次性动作：鼠标端按钮 26px、触摸档 32px、窄屏 44px，随格式栏一起收纳进「更多」。图标至少 18px 以便看清字母，窄屏仍用工具栏的 22px。详见 `web/README.md`「用标题作为文件名」。
- 列表符号与文字之间 `margin-right:8px`（S:677-681）：**保留**。rnx 的符号是行内文本带一个空格，没有这条规则；取 8px 是因为任务框右距就是 8px（R:2209-2211），两档对齐。
- 任务方框 `border-radius:3px`（S:778）：**保留**。R:1818-1843 的方框没写圆角，16px 直角框在深色下刺眼。
- 启动提示的转环 `.boot::before`（S:975-986）：**保留**。转速有出处（R:2905-2912），形状没有——权威里那是 SVG。
- 对话框遮罩 `.dlg::backdrop`（S:1006-1013，浅色 `rgba(15,15,15,.35)`、深色 `rgba(0,0,0,.6)`）：**保留**。rnx 与参考仓都没有模态遮罩的数值（`<dialog>` 不写 backdrop 就是全透明），这层是本站为了让对话框抬起来而加的。
- 对话框输入框 focus 的 `outline:2px solid var(--accent-soft)`（S:1035-1037）：**保留**。R:1263-1264 那 2px 描边是给按钮的，输入框这里用系统蓝软底。
- 侧栏账户头像 20x20、圆角 5px、底色 `#5f5e59`（S:325-337）：**保留**。底色跟 I:14 的 `--sb-text` 同值；尺寸两份权威都没有。
- `Note CJK`（S:14-25，2026-12-08）：**自创件、保留**。`--notion-font` 的 `ui-sans-serif` / `system-ui`，以及行内代码 `--mono` 末尾的 `monospace`，都会按 `html lang` 换 CJK 回退。用 unicode-range 把汉字钉在同一套本地黑体（PingFang / Noto Sans SC / 微软雅黑这一串 `local()`），`font-weight: 1 1000` 覆盖正文、标题和行内代码。西文分别走 Notion 的系统 UI 栈和 rnx 等宽栈。
- 表格边框用 `--line`（.09）而非 rnx 的 `--fg-color-5`（.024）：见表一该行。
- 侧栏同步、新建文件夹、多选与搜索框（2026-12-08）：**自创件、保留（能力来自安卓笔记）**。参考仓有侧栏搜索框与树行 hover 按钮（I:105-147、I:315-327），但没有同步、新建文件夹、多选删除这一组，R／I 里也没有可抄的数值。用户要求「按移动按的做」，所以同步用 Material `sync` 字形＋右下 11px 状态点（转 900ms；绿 `--saved #46a171`＝N `--c-greTexAccPri`、红 `--error #e56458`＝N `--c-redTexAccPri`）、文件夹 `folderAdd`、多选 `checklist`、删除 `delete`；勾选框 22px／圆角 5／1.5px 描边／选中主色填充白钩（`.trow .chk`）。电脑壳搜索框外观后改对照参考仓 `.sidebar-search`：白底 `--bg`、1px `--line`、圆角 6、高 28、14px 字（I:105-135）；深色底改 `--sb-hover`，好从同色侧栏上抬出来。过滤仍按安卓按名字搜，不是 Notion 的 ⌘K 全站搜索面板。桌面鼠标档图标 26px、触摸档 34px 沿用站内既有两档。
- 电脑壳文件夹行（2026-12-08）：**自创件（Notion 没有文件夹），行型抄参考仓页面行**。结构跟电脑端浏览器笔记树（`NotesStore.BuildVisibleTree`：同层先夹后笔记、点开才露出子项、空夹也占一行），不再用 `.sidebar-heading` 小标题冒充文件夹。样式取 I:232-337：30px 行、`8+level*16` 缩进、20px 三角箭头、16px 图标、14px/500 标题；文件夹图标按页面图标同档描边自画。
- 电脑壳行菜单（2026-12-08）：**能力抄电脑端浏览器笔记树，外观抄参考仓悬停行内钮 + 站内浮层**。三个点和右键同一份菜单，都出现在鼠标右侧。参考仓 I:315-327 是「在 Notion 中打开」，不是这份菜单，所以菜单项不跟它。网页没有系统文件夹和笔记标签，去掉「打开所在文件夹」「在新标签打开」。三个点 22px、默认透明、菜单开着时收起（同电脑端 `.ns-more`）；浮层浅色白底 `--bg`、1px `--line`、`--float-shadow`、8px 圆角。
- 正文比 `--side-pad` 靠右 6px（S:571-572）：CodeMirror 基础主题给每行留了 `padding: 0 2px 0 6px`（`@codemirror/view/dist/index.js:6854`），用来让行首光标不被裁掉。整栏于是统一右移 6px，Notion 的相对关系不变。2026-12-07 之前那个浮在正文上方的页标题要自己补这 6px 才和正文同线；标题改成文档第一行后这条补偿已删——它本来就跟着同一套行内缩。

## 四、缺失但要功能支撑（本轮不动）

侧栏搜索面板（⌘K 浮层，I:105-147；我们的搜索输入框 2026-12-08 已按安卓落地，但不是这套浮层）、面包屑（I:374-412）、顶栏按钮组（I:414-435）、页面 emoji 图标与封面（R:640-698、R:561-568）、Toggle / Callout / 书签卡 / PDF 卡 / 数据库视图（R:1185-1214、I:829-838、R:1636-1652）、全宽模式（R:742-747）、右侧目录 aside（R:175-222）、9 档颜色语法（R:26-44）、深浅色应用内切换（I:32-53）、下拉与箭头的动效（依附的件还没做）。电脑壳树行的展开箭头 2026-12-08 已按 I:249-280 落地，但展开的是文件夹而不是 Notion 嵌套页面。参考仓那枚「在 Notion 中打开」的 `.tree-open`（I:315-327）不做；行尾三个点按电脑端浏览器笔记树落地，外观抄这档悬停行内钮。

## 五、做法

1. 先改 `S` 的 token 与外壳（一、二类里属于 `S` 的行），每处加一行注释写 `R:行号` 或 `I:行号`。
2. 再改 `B` 的 theme 段（表格底色与边框、图片、任务框）。
3. `npm run build` 出新产物并复制进 `web/public/note-editor/`，跑 headless Chrome 量几何与 `getComputedStyle`，浅色/深色、1280 与 393 两档都截图。
4. 表一逐条改完并注明现值，表二按项补，改动只写进本文与 `web/README.md`，不留 TODO。

## 六、验收（2026-12-07 实测）

量法：headless Chrome 开 `http://localhost:5173/?mock=1`，点开「欢迎」这篇教程，逐屏滚动取样 `getComputedStyle` 与矩形；窄屏与深浅色分别用 `Emulation.setDeviceMetricsOverride`、`Emulation.setEmulatedMedia` 切。脚本与读数在 `agent-workspace/style-audit*.mjs`、`agent-workspace/style-audit/`（`readings.json`、`readings2.json`、`align.txt`、`check.txt`、四张 `desktop-*`/`phone-*` 截图、`align-1280.png`、`align-393.png`、`check-1280.png`、`check-393.png`）。

1. **token 读数与出处一致**（浅色／深色，2026-12-07 校正后）：`--text`/`--ink` `#2c2c2b`／`#f0efed`（N `--c-texPri`）、`--ink-strong` `#5f5e59`／`#bcbab6`（N `--c-texAccPri`）、`--muted` `#7d7a75`／`#ada9a3`（N `--c-texSec`）、`--dim` `#a19e99`／`#7d7a75`（N `--c-texTer`）、`--line` `#e6e5e3`／`#383836`（N `--c-borPri`）、`--hover` `rgba(55,53,47,.06)`／`rgba(255,255,255,.055)`（N `--ca-butHovBac` `#37352f0f`／`#ffffff0e`）、`--link` `rgba(55,53,47,.4)`／`rgba(255,255,255,.9)`（N `--cl-linDecCol`、R:777、R:95）、`--select` `rgba(35,131,226,.14)`（N `::selection` `#2383e224`，深浅同值）、`--accent`/`--check` `#2783de`（N `--c-bluBacAccPri`，深浅同值）、`--error` `#e56458`（N `--c-redTexAccPri`，深浅同值）、`--code-bg` `rgb(247,246,243)`／`rgba(255,255,255,.032)`（N `--cd-codBloBac` `#f7f6f3`／`#ffffff08`）、`--highlight` `rgb(251,243,219)`／`rgb(86,67,40)`（N `--c-marEdiBacHovYel` `#fbf3db`／`#564328`）、`--chip` `rgba(135,131,120,.15)`（R:18/20，N 未取到对应 token）、`--hr-line` `rgba(135,131,120,.15)`／`rgba(255,255,255,.094)`（R:769、I:48）、`--radius` 4px、`--row-height` 30px（I:25、I:24）。旧的 `--hairline` 已删（无引用）。
2. **块级几何**（1280 档，实测行高）：正文首行若是标题 → 上 3px／下 4px（本轮改动，改前 35.4px）；非首行 h1 78px（30px 字／39px 行高／上 35.4px＝3px＋1.08em／下 4px）、h2 66px（上 29.4px）、h6 29px（上 3px 只有每行本身那 3px）、正文行 30px、空行 12px（用户定，改前 22px）、列表行 36px（上下各 6px，改前 42px）、任务行 30px（to-do 块单独一档，改前跟着列表行 36px）、引用 42.4px（上下各 9.2px＝.2em＋6px）、代码块行 26.8px、表格行 38px、分割线 16px、任务方框 16x16、行内代码 21.4px；正文块级图在 720px 列下量得 720x480，列宽改 900 后按列宽等比缩（图宽超过 868px 才夹，见第 11 条）。
3. **一条竖线**：1280 档页标题文字左边缘 332px、正文首行文字 332px；393 档 22px／22px。`--side-pad` 在 1280 档算出 86px（正文列 900px，主区 1040，(1040−900)/2＋16），1440 档 166px（文字左边缘 412px），393 档 16px；`.cm-content` 上内缩当时 116px＝`--title-band`，2026-12-07 标题并入正文首行后改成 48px＝`--title-top`。列的右边缘 1280 档在 1194px、393 档在 377px。
4. **上一轮三处改动的实测**（`agent-workspace/style-audit/check.txt`）：首行标题 `padding` 读数 `3px / 4px`（同日标题改成文档首行后，标题位那一行读回 `0px / 20px`，见 `style-audit/title.json`），同页后面的 h2 仍是 `29.4px / 4px`；`.doc-head` 的 `gap` 12px、`padding` `16px 12px`（1280）与 `12px 12px`（393）；`.foot-btn:disabled` 规则在 CSSOM 里存在，运行时计算值 `opacity 0.4 / cursor not-allowed`。
5. **一处量法坑**：headless Chrome 的 `pointer` 恒为 `coarse`（`matchMedia('(pointer: coarse)')` 返回 true），所以截图与读数里侧栏行是触摸档的 42px，不是鼠标档的 30px（S:259 与 S:1081-1084）。鼠标档的值要从 CSSOM 读，不能只看计算值。真机（鼠标／手指）上的行高、深浅色观感、进度条与弹窗观感，只有你点了才算验过。
6. **侧对侧比对后的三处改动**（`agent-workspace/style-audit/v2.txt`）：把 rnx 自己的 `styles.css` 用等价标记渲染成对照页（`agent-workspace/notion-ref/`），量出页标题 600、列表逐行只该有 6px、工作区名是 500 且更淡，三处当时已按 R/I 改回；复测读数：页标题 `font-weight 600 / 40px`、侧栏标题 `500 / rgb(95,94,89)`、正文首行仍是 `3px / 4px`。截图 `v2-1280.png`、`v2-393.png`。**其中页标题那条已在 2026-12-07 被推翻**：那页渲染的是 2021–2023 年的 rnx，今日 notion.site 的页标题实测 700（见第 9 条），现值 700；列表 6px 与侧栏标题两条不受影响。
7. **空行与勾选项复测**（`agent-workspace/style-audit/v3.txt`、`v3-lists.png`、`v3-1280.png`）：空行 `12px`（行高 12、上下不加 3px）；勾选行文字色 `srgb(55,53,47)/0.375`、行 `opacity 1`，方框底色与不透明度保持满值。方框底色当时读数是 `rgb(46,170,220)`（rnx 青），2026-12-07 已改为今日 Notion 的动作蓝 `rgb(39,131,222)`（见第 9 条）。
8. **控制台**：只有一条 404，是浏览器自己请求 `/favicon.ico`（`web/index.html` 里没挂图标），与本轮改动无关。
9. **配色审计（2026-12-07，按 N 校正）**：脚本 `agent-workspace/audit-colors.mjs` 在 headless Chrome 里打开 `?mock=1`，浅色/深色各跑一遍，读 `getComputedStyle` 与目标元素色值，产物 `agent-workspace/style-audit/palette.json`、`palette-light.png`、`palette-dark.png`。复测读数：浅色正文 `rgb(44,44,43)`、页标题 `700 / 40px`、勾选框 `rgb(39,131,222)`、选中 `rgba(35,131,226,.14)`；深色正文 `rgb(240,239,237)`、`--line #383836`、`--code-bg rgba(255,255,255,.032)`、`--highlight rgb(86,67,40)`。逐项旧值→现值：正文 `#37352f`→`#2c2c2b`，次级文字 `rgba(55,53,47,.65)`→`#7d7a75`，弱文字 `rgba(55,53,47,.4)`→`#a19e99`，边框 `rgba(55,53,47,.09)`→`#e6e5e3`，动作蓝 `#2383e2`→`#2783de`，选中共青 `rgba(45,170,219,.3)`→`#2383e224`，勾选框 `#2eaadc`→`#2783de`，错误红 `#eb5757`→`#e56458`，深色正文 `.81`→`#f0efed`，深色动作蓝 `#528cca`→`#2783de`，深色错误红 `#e03e3e`→`#e56458`。本来就和 N 逐字节相同的保留不动：`--sb-text #5f5e59`、`--sb-label #7d7a75`、`--sb-icon #8e8b86`、`--highlight #fbf3db`、`--code-bg #f7f6f3`、`--link #37352f40`、深色 hover `.055`。**没验到的**：侧栏 hover/选中（公开页无侧栏，N 只给了选中项底色 `#00000008`）、行内代码红（N 的 token 表里没有对应项）、`--chip`（无对应 token），这三处仍是 R/I 旧值，要等应用内或带侧栏/代码的公开页复核。
10. **勾选删除线只罩文字（2026-12-07 修）**：用户报告勾选后「选框前面有一条线，像压在选框下面」。探针 `agent-workspace/task-strike-probe2.mjs` 与 `task-strike-active.mjs`，产物 `style-audit/task-strike2.json`、`task-strike-zoom.png`、`task-strike-active.json`。修前读数：整行 `text-decoration-line: line-through`，行内容从 x=443 起、勾选框 447–463，框前 4px 空格与框后 8px 外边距都被线穿过。修后：行级 `text-decoration: none`，文字 mark `.cm-md-taskdone` 为 `line-through`；勾选框落在 443（与列表符号同一条缩进线），文字从 467 起；点进该行后 mark 消失、行色回到 `rgb(44,44,43)`、原文的标记与空格恢复（可编辑时不淡、不划线）。截图 `task-strike-zoom.png` 里勾选框四周无线。bundle 版本 `cm6+markdown-it@51c3b2b8a357`，已复制进 `web/public/note-editor/`。
11. **正文列加宽到 900px（2026-12-07，用户要求）**：探针 `agent-workspace/width-probe.mjs`，产物 `style-audit/width.json`、`width-1280.png`、`width-393.png`。1280 档：正文行盒 326–1194（宽 868＝900−2×16），文字左边缘 332；1440 档：行盒 406–1274、文字 412（列宽被 900px 封顶，不随屏宽继续拉）；393 档：行盒 16–377、文字 22，与加宽前一致。页标题文字与正文首行同一条竖线。原先 720px 列在 1280 档左右各留 176px，现在各 86px；900px 是上限，再宽的屏只增加两侧留白。
12. **侧栏收合与窄屏抽屉（2026-12-07，用户要求；窄屏抽屉已于 2026-12-08 删除，改成独立列表壳，见第 14 条）**：交互出处为 Notion 官方帮助 [Navigate with the sidebar](https://www.notion.com/help/navigate-with-the-sidebar)（2026-12-07 取：按钮开合、`cmd`/`ctrl`+`\`）；按钮字形以现产品界面为准——官方帮助文字写 `>>`/`<<`，实际是**侧栏面板图标**（横向圆角矩形＋靠左约三分之一竖线），开合共用一枚不镜像（按用户 2026-12-07 提供的现产品截图与帮助页官方视频画面核对）。窄屏抽屉数值出处为 `superlight-notion/src/index.css:594-608`（fixed、`translateX(-105%)`、`.open{transform:none}`、200ms）。桌面收合走负外边距 160ms，侧栏保持 240px 宽；窄屏抽屉免压暗层，只用透明 backdrop 接外部点击。探针 `agent-workspace/sidebar-probe.mjs`，产物 `style-audit/sidebar.json` 与四张 `sidebar-*.png`。读数：桌面点按后侧栏 -240px、正文 1280px、`localStorage` 存 `'1'`，刷新后仍收起；`Ctrl+\` 生效；393 档关闭 -252px／正文 393px／backdrop 隐藏，打开 0px，Esc 与选笔记都关。布局按用户意见定：收起按钮在侧栏顶栏最左，顶栏是纯工具图标行（左收起、右新建/刷新），不写应用名；侧栏滑出后正文顶栏最左出现同一枚面板图标。收起时侧栏 `inert`。手机真机未看。
13. **侧栏同步/新建文件夹/搜索/多选（2026-12-08，用户要求照安卓）**：探针 `agent-workspace/sidebar-probe.mjs`（本轮扩展），读数 `style-audit/sidebar.json`，截图 `sidebar-1280-normal/search/folder/select/delete/sync-error.png` 与 `sidebar-393-drawer/select.png`。读数：首屏同步钮 `icon sync-ok`、绿点 opacity 1、title「已同步」、读屏「已同步」；点钮瞬间 `icon syncing`、disabled；拦掉 `readdir` 后 `icon sync-error`、红点 1、读屏「同步失败：网络断了」，再点弹「同步失败／网络断了／重试」，恢复后按重试回 `sync-ok`。搜索「想法」只剩「今天的想法」一行（跨文件夹平铺），新建与多选钮隐藏；无命中「没有匹配项」。新建「空夹」后目录题注即时出现；同名报「已有同名文件夹」。多选态目录与笔记行都有勾选框（22px 档），`aria-pressed` 随点切换；「全选」→「取消全选」；确认框「删除 1 项？」/「文件夹里的内容会一起删除。」；删当前笔记后正文回空态（`doc-body` 隐藏、标题回 `Superlight Note`）；删含笔记的文件夹后目录与内容一起消失。393 档：抽屉首行 240×50、图标 34×34、搜索框 216×34；多选时搜索框收起。`npx tsc --noEmit` 退出码 0；`npm run build` 通过（index 11.07 kB、CSS 20.11 kB、JS 21.78 kB）。整组数值来源是安卓 `note.html`，不是 Notion，已记表三。
14. **两套导航壳（2026-12-08）**：窄屏不再用第 12 条的抽屉。电脑壳沿用 Notion 侧栏数值；手机壳按安卓 `#listView` 全屏列表排（工具序、白卡、双行夹、长按菜单、FAB），色值走本站 token。编辑页共用。结构见 [编辑页与导航壳](架构-功能-实现/架构-编辑页与导航壳.md)。mock 下 1280 为侧栏树，393 为全屏列表并可进入「随手记」。真机未看。
15. **中英切换不换汉字、西文走 Notion 栈（2026-12-08）**：mock 打开「欢迎」，`CSS.getPlatformFontsForNode` 在 `html lang` zh-CN 与 en 下读同一组字。ATX 一级/二级标题和 setext「二级标题（下面画 -）」的汉字都是 Noto Sans SC Medium；页标题汉字是 Noto Sans SC Bold。西文是 Segoe UI / Segoe UI Semibold / Segoe UI Bold（`--notion-font` 在 Windows 上的对应面），没有 Segoe UI Variable Display，也没有随英文界面跳到微软雅黑。setext 标题里反引号红字（`# 一级标题` / `## 二级标题`）原先走 `--mono`，汉字会跟 `monospace` 换字体；钉上 `Note CJK` 后，zh-CN 与 en 都是 Consolas Bold + Noto Sans SC Medium。
