# 笔记会话打包

`npm ci && npm test && npm run build:session` 构建 `tmp/note-session/note-session.min.js`。Android 将产物复制到 `app/src/main/assets/note-session.min.js`，通过 `SuperlightNoteSession.NoteSaveState` 使用。网页版直接导入 `web/src/note-session-core.ts`。

会话管理已保存正文、在途保存和退出判断。编辑器从独立的 `superlight-markdown-editor` 获取，见 [网页版接入](../../web/public/note-editor/README.md)。
