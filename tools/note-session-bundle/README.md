# 笔记会话打包

`npm ci && npm test && npm run build:session` 构建 `tmp/note-session/note-session.min.js`。Android 将产物复制到 `app/src/main/assets/note-session.min.js`，通过 `SuperlightNoteSession.NoteSaveState` 使用。网页版直接导入 `web/src/note-session-core.ts`。

会话管理已保存正文、在途保存和退出判断。编辑器从独立的 `superlight-markdown-editor` 获取，见 [网页版接入](../../web/public/note-editor/README.md)。

## 笔记弹窗样式

[共享样式](../../web/src/note-overlays.css)由网页版直接加载，Rust 在 tools/desktop-note/build.mjs 打包进笔记样式。更新后将原文件同步到 Android 的 app/src/main/assets/note-overlays.css。居中表单、确认框、锚定菜单、触控菜单和编辑格式溢出面板使用同一组颜色、圆角、阴影和按钮规则。桌面菜单行高至少 36 CSS 像素，触控操作行高至少 48 CSS 像素。触控菜单使用 18 像素图标，危险操作仅用颜色区分，不额外插入分隔线。窗口外壳仍用浏览器自己的重命名与确认组件。

在 web 目录完成 npm run build 后，在本工具目录运行 node verify-cards.mjs "<浏览器可执行文件绝对路径>"。使用独立临时配置和模拟会话，检查桌面与窄屏的窗口容器、表单错误、三键顺序和菜单开合。请同时更新安卓笔记资源并运行 Rust 的 tools/desktop-note/build.mjs 和 test.py。

同一构建命令还会从 web/src/note-long-press.ts 生成 tmp/note-session/note-gestures.min.js，复制到安卓 app/src/main/assets/。移动网页直接导入源码。安卓仓库执行 node tools/ui-lab/verify-note-gestures.mjs 验证长按与后续点击。
