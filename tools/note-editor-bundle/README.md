# note-editor-bundle

笔记编辑器的打包工具：把 CodeMirror 6、markdown-it 和少量适配代码打成单文件 IIFE，供浏览器仓的笔记页加载。这里只做打包，不是笔记应用本体。

## 使用

```bash
npm install
npm run build
```

产物固定写到 `tmp/note-editor/`（不进 Git），包含：

- `note-editor.min.js`：挂到 `window.SuperlightNote`
- `VERSION`：产物 sha256 前 12 位的来源标记
- `README.md`：产物说明

## 同步到浏览器仓

三个浏览器仓各自保留一份产物副本（用户机不跑 Node），更新后把 `tmp/note-editor/` 三个文件复制到：

- C#：`src/SuperlightBrowser/Assets/note-editor/`
- Rust：`assets/note-editor/`
- Android：`app/src/main/assets/note-editor/`

三份必须逐字节相同。

## 约束

- 依赖版本以 `package.json` 为准，升级后重新构建并核对产物体积。
- 不要手改产物；改源码后重新构建。
