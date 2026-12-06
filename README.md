# superlight-note

笔记应用主线仓库。复用 `superlight-browser` 家族现有的笔记库，做成独立笔记应用；打磨后的界面同时用于浏览器内置页，并可被他人复用。

## 现状

打包工具已迁入 [`tools/note-editor-bundle/`](tools/note-editor-bundle/README.md)。网页版笔记应用的设计见 [`web/README.md`](web/README.md)，代码尚未开始。

## 目录

- `.agent-rules/`、`.agents/skills/`：项目规则与技能，来源见 `agent-rules-and-skills.lock.json`。
- `web/`：网页版笔记应用，计划部署到 Cloudflare Workers 静态资源；设计见其 README。
- `tools/`：长期维护的工具。`note-editor-bundle/` 生成笔记编辑器单文件产物，写到工具自己的 `tmp/`，再复制到三个浏览器仓。
- `agent-workspace/`：agent 临时工作区，不进 Git。
- `doc/`：长期文档，入口见 [`doc/README.md`](doc/README.md)。
