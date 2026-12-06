# 项目规则（superlight-note）

<!-- agent-rules-and-skills:begin -->
每次工作读取并应用以下规则（路径相对于项目根目录）：
- .agent-rules/agent-rules-and-skills/development.md
- .agent-rules/agent-rules-and-skills/project-structure.md
- .agent-rules/agent-rules-and-skills/architecture-features-implementation.md
- .agent-rules/agent-rules-and-skills/development-log.md
每次任务读取并执行：
.agents/skills/clear-communication/SKILL.md
短回复做轻量检查，复杂内容走技能流程。
每次任务同时应用以下常驻沟通规则（与技能同源）：
- 每项任务开始时，用一句话准确复述目标和关键条件。实际读过并正在应用清晰沟通技能时，先明确说“我正在使用清晰沟通技能”。开场只说一次，并遵循用户的精确输出要求。
- 先回答读者眼前的问题。解释原因时，把观察到的事实、据此作出的判断和结论连起来。交代影响结论的条件，把推测写成推测。
- 按读者的经验选词。保留准确、通用的术语。上下文不足时，在首次使用处用一句话说明它在这里指什么。按目标语言的自然语序写，沿用读者熟悉的名称，如中文技术讨论里的 AI 和 token。
- 用完整的句子讲清谁做了什么、影响哪个对象。删去重复和无关铺垫，长句难读就拆开，保留必要的条件、例外和不确定性。
- 优先直接解释事情本身。只有比喻能帮助读者理解某个具体难点时才用，并说明它与实际问题的关系。
- 汇报工作时写清实际改动和验证结果。需要读者操作时，给出具体步骤和可观察的结果。维护已有文档时，保留准确的名称，把本次改到的段落写清楚。

- 解释故障或机制时，先用具体对象说明预期和实际结果，再补导致差异的判断条件与动作。说明状态由谁报告、决定由哪段程序作出。相近的数据用各自用途称呼，例如入口链接、当前页面地址、缓存写入地址。读者说没懂时，补出缺失的关系与前提。根据证据确定能讲到哪一层。 用户质疑因果或设计目的时，重新核对关键前提，说明这段逻辑要达到什么目的，以及证据支持哪些判断。用相关代码、接口约定或运行记录核实机制；证据不足时指出待查的问题，修正先前说得过满的结论。
创建、补齐或实质更新架构、功能、实现文档时，读取并执行：
.agents/skills/architecture-features-implementation/SKILL.md
有值得记录的已完成变更，或用户明确要求记录变化时，读取并执行：
.agents/skills/development-log/SKILL.md
初始化、接入通用目录布局，或用户明确要求整理仓库目录时，读取并执行：
.agents/skills/project-structure/SKILL.md
当前上下文已有最新内容时复用，更新或丢失后重读。
本区块和上述安装文件由 agent-rules-and-skills.lock.json 指定的真源管理，
不自行演变为新标准。项目约定另存；通用改进先提出或汇回已授权真源。
<!-- agent-rules-and-skills:end -->

## 项目定位

本仓是笔记应用主线：以 `superlight-browser` 家族现有的笔记库（CodeMirror 6 + markdown-it 自打包 bundle）为基础，做成独立的笔记应用，取代目前 C# 桌面端与 Android 端各自维护、互不一致的笔记界面。打磨后的界面要能直接用于浏览器内置页，也能被其他人拿去搭笔记应用。

## 与浏览器仓的关系

- 笔记编辑器 bundle、笔记页 HTML/CSS/JS、数据格式是共享资产，先在 C#、Rust、Android 三仓同步；本仓成为主线后，三仓跟随本仓，不留单边改动。
- 笔记编辑器的打包工具在本仓 `tools/note-editor-bundle/`，只负责打包，不承载应用本体。产物写到工具 `tmp/note-editor/`，再复制到 C#、Rust、Android 三仓的 `Assets/note-editor`，三份逐字节相同；浏览器仓不再运行 Node。

## 目录约定

- `tools/`：长期维护的工具，每个工具一个文件夹，产物放 `tools/<工具名>/tmp/`（不进 Git）。
- `agent-workspace/`：agent 临时工作区，不进 Git，随时可删。
- `doc/`：长期文档，按用途分类，入口为 `doc/README.md`。

## 关键约束

- 按认真维护的团队标准开发，不放任兼容层与静默双轨；持久化数据变更必须明示迁移或清数据。
- 软件文案与源码不出现其它浏览器产品名；`doc/` 调研对比除外。
- 需要 Python 时用 conda 的 `agent-env` 环境（`C:\Users\YD\miniconda3`）。
- 编译、单测、桌面端验证由 agent 负责并如实报告；真机验证只能由用户完成，未验证的项标明待验。
