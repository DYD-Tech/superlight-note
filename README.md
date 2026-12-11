# superlight-note

笔记应用主线仓库。复用 `superlight-browser` 家族现有的笔记库，做成独立笔记应用；打磨后的界面同时用于浏览器内置页，并可被他人复用。

## 现状

编辑器由 [superlight-markdown-editor](https://github.com/DYD-Tech/superlight-markdown-editor) 提供。极轻笔记是它的应用示例，负责笔记列表、会话和存储。网页版设计与接入见 [`web/README.md`](web/README.md)。

## 目录

- `.agent-rules/`、`.agents/skills/`：项目规则与技能，来源见 `agent-rules-and-skills.lock.json`。
- `web/`：网页版笔记应用，计划部署到 Cloudflare Workers 静态资源；设计见其 README。
- `tools/`：长期维护的工具。[`note-session-bundle/`](tools/note-session-bundle/README.md) 生成 Android 使用的笔记会话产物。
- `agent-workspace/`：agent 临时工作区，不进 Git。
- `doc/`：长期文档，入口见 [`doc/README.md`](doc/README.md)。
