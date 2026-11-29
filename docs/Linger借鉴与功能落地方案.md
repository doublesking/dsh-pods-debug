# Linger 借鉴与功能落地方案（提案）

- **状态**：方案提案。⑤b 只读自检脚本已落地（2026-11-22，`deploy/verify-e2e.sh`）；① 主动推送规则按收窄范围在 Ops、Todo 试点（2026-11-22，仓库文本已改，线上准则未写入）；其余各项**暂不执行**（待主人拍板启动后分阶段落地）
- **日期**：2026-11-20
- **参考来源**：[simplexai-labs/linger](https://github.com/simplexai-labs/linger)（另参考第三方评测 [Hermes AI News](https://hermes-ai.net/news/simplexai-s-linger-runs-a-full-ai-agent-on-your-pc-for-free/)）
- **适用范围**：DSH Pods 路线图「阶段 2（团队不解散）」「阶段 3（主动）」及底座演进

> **⚠️ 致后续执行 Agent 的强制提醒**
>
> 1. **暂不执行**：本 PR 仅归档设计方案，不要直接修改线上服务、运行配置或插件代码；等主人明确指定某一阶段后再动手。
> 2. **必须在 `README.md` 注明来源**：当本方案中的**任意一项功能**正式进入实施并合并时，执行 Agent **必须在仓库根目录 [`README.md`](../README.md) 中明确注明设计参考来源**（例如新增「设计参考与致谢」小节或在对应功能章节附注），写明灵感来自 [`simplexai-labs/linger`](https://github.com/simplexai-labs/linger) 且「仅借鉴产品与架构设计思路，未复用源码」。
> 3. **严禁搬运源码**：`simplexai-labs/linger` 采用带附加商业服务/托管限制的定制 Apache 2.0 协议（Linger Open Source License），所有落地功能必须基于 DSH Pods 现有技术栈独立实现。
> 4. **明确不采用项**：**会议语音转写与自动派发闭环（LiveKit 实时转写链路）不采用**，后续无需纳入排期或开发。
> 5. **严守 DSH Pods 红线**：所有改动不得放宽 [`deploy/dsh/AGENTS.md`](../deploy/dsh/AGENTS.md) 与 `charter.md` 的安全边界（无 `sudo`、L3 人工审批、容器浏览器隔离、`dsh-pod-ui` 零音频等）。

---

## 一、背景与总体取舍

[Linger](https://github.com/simplexai-labs/linger) 是面向个人电脑的开源 Personal Agent（定位「Another Me」，TypeScript + Go 实现），主打本地 MoE 推理与本机桌面接管；**DSH Pods** 则是运行在春川 ARM64 云主机（2 vCPU / ~11 GB RAM，无 GPU）上的云端单人工作台，强项在多层安全沙箱（`dsh` / `podbrowser` / `root` 白名单）、容器化浏览器与透明可控的文本化工作流。

两者底座路线不同，但 Linger 在**主动推送自我调优、跨 Agent 共享 Wiki 记忆、多 Agent 协作契约、前台优先调度、外援 Runtime 抽象与端到端自检**上的设计，能直接补齐 DSH Pods 当前最缺的演进环节。

| 优先级 | 功能模块 | 对应 DSH Pods 阶段 / 组件 | 改动类型 |
| --- | --- | --- | --- |
| **P0** | 夜间「Dreaming」递归调优主动推送规则 | 阶段 3（主动）· 每晚 23:00 复盘 + `Inbox` / `Radar` / `Todo` / `Ops` | 规范 + 模板（纯文本，零侵入） |
| **P1** | 跨模块共享的 Wiki 化长期记忆与受控共编 | 长期记忆体系 + `dsh-pod-ui` 阅读页 | 规范先行；UI 共编（Phase B）**暂缓** |
| **P1** | 多 Agent 协作的共享 `team.md` 契约 | 阶段 2（团队不解散）· 主会话派发与 Worker 协作 | 规范 + 模板 |
| **P2** | 前台对话优先的并发调度与后台让路 | 春川 2 vCPU / 6 并发 Worker 配额 | 定时任务错峰（配额约定需核实） |
| **P2** | 外援 Runtime 统一适配器与端到端实测验收 | `pod-gemini` / `Muse` + `deploy/` 复现部署验收 | 只读自检脚本；适配器规范**暂缓** |

---

## 二、5 项功能详细落地方案

### 1. [P0] 夜间「Dreaming」递归调优主动推送规则

**借鉴点**：[Linger](https://github.com/simplexai-labs/linger) 将每次主动提醒都视为一次实验——夜间 `Dreaming` 任务会回看当天推送的用户反应，直接重写一份简短的决策规则表，无需微调模型。同一类提醒被拒两次自动静默，被催促两次则提前推送，用户口头指定类型或时段则过一晚生效。

**DSH Pods 现状**：已有每晚 23:00 定时复盘（由 Router 独占执行）和统一通知渠道（`podrops` 邮件通知 + 各模块会话推送），但主动触发策略目前硬编码在各模块 `AGENTS.md` 中，缺乏根据 Doubles 日常反馈自动收敛噪音的闭环。

**与[评估报告](评估报告.md) M1 / M3 的关系（落地前必读）**：
- **以复盘时推断为主，账本标签为辅**：M1 实测「先读 `INDEX.md`」这类靠模型自觉执行的规则 50 轮只执行了 3 轮，实时打 `推送反馈:` 标签很可能漏记。因此第 3 步复盘时应先用会话搜索回看每条主动推送之后 Doubles 的回复，从中推断拒收 / 催促 / 偏好；第 2 步的账本标签只作补充证据，缺失时不影响判断。
- **和复盘迁移一起做**：M3 指出 23:00 复盘已经偏重（中位 9 步、74 秒，两晚触发压缩）。本项应与[改进实施文档](改进实施文档.md) L-6「每晚复盘移到专用新会话」一起落地；在那之前，若先行试点，这一步须限制在 1–2 次工具调用内。

**试点落地（2026-11-22，收窄范围）**：只在 Ops、Todo 两个模块试点，Inbox、Radar 暂不接入。仓库里改了：
- 新增模板 [`deploy/memory-template/proactive-rules.md`](../deploy/memory-template/proactive-rules.md)：必达、显式偏好、静默、提前、观察五段，不超过 40 行；`INDEX.md` 模板加一行。
- [`modules/ops/AGENTS.md`](../modules/ops/AGENTS.md)、[`modules/todo/AGENTS.md`](../modules/todo/AGENTS.md) 加「主动推送规则（试点）」：推之前先读规则，账本带类别，`推送反馈:` 候选只作辅助。
- [`deploy/dsh/AGENTS.md`](../deploy/dsh/AGENTS.md)「每晚复盘」加一步：会话回复为主、最多 2 次会话搜索（M3 的限制），拒收、催促各 2 次才生效。
- 线上准则文件尚未写入，写入需要主人另行批准；仓库里的 `deploy/dsh/AGENTS.md` 是脱敏副本，要手工改线上原件，不能直接覆盖。

**原方案落地步骤（完整版，供后续扩展参考）**：
1. **新增规则文件与模板**：
   - 在仓库新增脱敏模板 `deploy/memory-template/proactive-rules.md`，运行时落盘至 `~/work/memory/proactive-rules.md`。
   - 写权限归属 Router 独占（与 `~/work/memory/` 一致），`Inbox`、`Radar`、`Todo`、`Ops` 等模块在发送主动提醒/邮件通知前**只读**引用。
   - 建议文件结构（保持简短，总行数 ≤ 60 行）：
     ```markdown
     # 主动推送决策规则（proactive-rules）
     最后更新：YYYY-MM-DD（由每晚 23:00 复盘维护）

     ## 静默规则（连续拒收/忽略 2 次自动写入）
     - [模块/类别] 规则描述 | 触发证据：账本 YYYY-MM-DD、YYYY-MM-DD | 复核日期：YYYY-MM-DD

     ## 提速规则（连续催促/追问 2 次自动写入）
     - [模块/类别] 规则描述 | 触发证据：账本 YYYY-MM-DD、YYYY-MM-DD | 复核日期：YYYY-MM-DD

     ## 显式偏好（Doubles 口头指定，1 次复盘即生效）
     - [模块/类别] 时段或阈值约定 | 来源：用户原话（账本 YYYY-MM-DD）
     ```
2. **补齐账本反馈标签（辅助证据）**：
   - 在 `deploy/dsh/AGENTS.md`「账本」与「通知渠道」章节补充约定：每次主动推送记账时标明类别；Doubles 明确拒收、嫌吵、催促或指定推送时间时，在主账本或模块账本记录一行 `推送反馈:<拒收|催促|偏好> | <模块/类别>`。
3. **扩展每晚 23:00 复盘流程**：
   - 在 `deploy/dsh/AGENTS.md`「每晚复盘」增加一步「主动规则复盘」：用会话搜索回看当天每条主动推送之后的回复并推断反馈（账本中的 `推送反馈:` 记录作为补充），按「拒收 2 次 → 静默 / 催促 2 次 → 提速 / 口头明确 1 次 → 显式偏好」更新 `proactive-rules.md`，并在 `~/work/review/YYYY-MM-DD.md` 的「被纠正的和学到的」段落汇总规则增删。
   - 超过 30 天未命中的非核心规则按现有 `normal` 记忆复核机制清理或移入 `~/work/.trash/`。
4. **接入模块判断链路**：
   - 更新 `modules/inbox/AGENTS.md`、`modules/radar/AGENTS.md`、`modules/todo/AGENTS.md`、`modules/ops/AGENTS.md`，要求主动推送前先读 `~/work/memory/proactive-rules.md`，命中静默规则则仅记入日报/待办而不主动打扰。

**安全边界**：`proactive-rules.md` 只能调节通知频率、静默时段和优先级，**绝不能覆写或放宽任何安全/授权红线**（如 L3 人工审批、发信逐封确认、安全告警必达）。

**验收标准**：在试验实例模拟 3 组账本反馈（同类拒收 2 次、同类催促 2 次、口头指定静默时段 1 次），手动触发一轮复盘，确认 `proactive-rules.md` 自动更新、旧规则未被破坏，且模块下一次推送按新规则生效。

---

### 2. [P1] 跨模块共享的 Wiki 化长期记忆与受控人机共编

**借鉴点**：[Linger](https://github.com/simplexai-labs/linger) 强调「告诉一个 Agent，所有 Agent 都知道」——每晚将邮件、对话和记录归档为结构化 Markdown Wiki，并借助 `BlockNote` + `Yjs` + `Hocuspocus` 支持人与 Agent 共同编辑文档。

**DSH Pods 现状**：现有 4 层记忆（`AGENTS.md` / `~/work/memory/` + `INDEX.md` / `memory-candidates.md` / `.agent-log/`）清晰可靠，但长期记忆偏扁平按 5 类存放，跨实体检索依赖 `INDEX.md`；`dsh-pod-ui` 的记忆阅读页目前为纯只读，Doubles 发现某条记忆过时时必须通过对话让 Pod 改。

**分阶段落地步骤**：
- **Phase A：记忆目录 Wiki 化（纯文档规范，不改 UI）**
  1. 在 `~/work/memory/` 下增加可选的实体主题页目录（如 `~/work/memory/wiki/`，按 `people/`、`projects/`、`hosts/` 组织），保留现有 `INDEX.md` 作为 ≤ 80 行 / ≤ 4 KB 的总入口。
  2. 引入轻量双向引用约定（标准 Markdown 相对链接 `[条目名](wiki/projects/xxx.md)`），方便阅读页与 Agent 沿链接跳转。
  3. 调整每晚复盘规则：处理各模块 `memory-candidates.md` 时，凡涉及跨模块共享的实体事实（如主机变更、联系人偏好、长期项目状态），统一归并到对应 Wiki 主题页，避免同一事实散落在多个文件。
- **Phase B：UI 受控人机共编（⏸ 暂缓）**
  > 暂缓原因：`dsh-pod-ui` 目前没有任何写文件接口，这会是它的第一个写入面（需鉴权、防路径穿越、乐观锁、XSS 转义），并且与 [`deploy/dsh/AGENTS.md`](../deploy/dsh/AGENTS.md)「只有 Router 写记忆」的准则冲突。先解决记忆召回（M1/M2）后再评估是否启动；以下步骤仅作为届时的参考。
  1. 在 `dsh-pod-ui` 记忆阅读卡片右上角增加「编辑」开关，**白名单严格限定为 `~/work/memory/**/*.md`**（账本 `.agent-log/`、复盘 `review/`、`~/.dsh/` 保持只读）。
  2. 保存接口做 `mtime` / 内容哈希并发校验（Optimistic Lock），避免覆盖 Router 夜间复盘刚刚写入的内容；保存成功后自动往当天主账本追加一行 `- HH:MM | Doubles 编辑记忆 | memory/<相对路径>`。
  3. 保持现有安全与视觉约束：原文里的 HTML/脚本一律纯文本转义不执行，不引入第三方富文本重依赖（如 Yjs/Hocuspocus 服务端），沿用轻量化原生编辑器 + Glow 风格，且严禁加入任何音频代码。

**验收标准**：
- Phase A：跨模块读取同一实体主题页信息一致，`INDEX.md` 体积不超限。
- Phase B（暂缓，启动时适用）：`dsh-pod-ui` 单测覆盖白名单路径校验、路径穿越拦截、并发冲突提示和 XSS 转义；修改后 `pod-history.timer` 可正常记录 Git diff。

---

### 3. [P1] 多 Agent 协作的共享 `team.md` 契约（对应阶段 2：团队不解散）

**借鉴点**：[Linger](https://github.com/simplexai-labs/linger) 在需要多 Agent 配合时，由主 Agent 组织团队并在共享空间写入一份所有成员共同遵循的 `team.md` 行动计划。

**DSH Pods 现状**：当前 `deploy/dsh/AGENTS.md` 定义了面向单个 Worker 的 6 项派发契约，以及「同一路径同一时刻只能有一个写者」的并发规则，但在跨模块或 ≥3 个并发 Worker 协作的复杂任务中，缺少一份持久化的共享任务板/协作契约，容易出现上下文割裂或重复劳动。

**落地步骤**：
1. **新增标准模板**：在仓库新增 `deploy/dsh/templates/team.md`，运行时每个复合任务建目录 `~/work/teams/<YYYYMMDD-短名>/team.md`（由 Router 创建与更新总状态，成员只读 `team.md`、各自写入专属子目录）。
2. **模板核心字段**：
   - **目标与验收标准**：一句话目标 + 可验证的交付物清单。
   - **成员与职责分工**：列出参与的模块 / Worker / Gemini 外援及其角色定位。
   - **路径所有权矩阵**：明确每个成员允许写入的目录（如 `.scratch/<task-id>/`），显式标明禁止触碰路径，硬性防止并发写冲突。
   - **阶段依赖与并行组**：标明哪些步骤可一次 `subagent` 并发派发，哪些必须串行等待上游产物。
   - **状态看板与止损条件**：`pending` / `running` / `done` / `blocked`，以及触发人工介入的条件。
3. **与现有派发契约衔接**：
   - 更新 `deploy/dsh/AGENTS.md`「派发契约」章节：单步任务与小查询继续使用精简 3/6 项契约；仅在涉及 **≥2 个模块协同** 或 **≥3 个并发 Worker 分工** 时启用 `team.md`，并在派发 prompt 中只传 `team.md` 路径与该成员对应的角色段（遵守「说明写路径不贴全文」）。

**验收标准**：在试验实例执行一次跨模块或多 Worker 并行任务，所有子任务回执均对齐 `team.md` 的验收项，无同一路径并发写冲突，主会话汇总轮不超过 3 步。

---

### 4. [P2] 前台对话优先的并发调度与后台让路策略

**借鉴点**：[Linger](https://github.com/simplexai-labs/linger) 的模型调度将用户正在等待的前台交互设为最高优先级，后台任务和定时作业在系统空闲时执行。

**DSH Pods 现状**：春川 VPS 仅 2 vCPU、内存 ~10.9 GB，且 dsh 限制 Worker 并发 ≤ 6、CPU 密集任务 ≤ 2。当早间巡检、Radar 日报、Muse 轮询或夜间复盘与 Doubles 前台对话撞车时，可能争抢并发配额或拉高响应延迟。

**落地方式（定时错峰 + 配额约定）**：
- 梳理所有定时任务（`Ops` 巡检、`Radar` 推送、每晚 23:00 复盘、`pod-history.timer`），统一错峰至少 15 分钟，避免同一整点同时拉起多个重任务。
  - **✅ 已落地（仓库）**：错峰表 [`deploy/schedule.md`](../deploy/schedule.md)，规则写进 `deploy/dsh/AGENTS.md`「并发」，`deploy/test/schedule-stagger.test.mjs` 校验。线上核对（11-23）：23:00 附近只有复盘一个任务（`pod-history` 在 23:45），真正同分钟撞车的是 09:00 的 Todo 每日回顾与 Radar 推送，Radar 改到 08:45（错峰表先排 09:15，Doubles 定为 08:45）；08:00 的系统任务合计约 25 秒，巡检不挪。复盘两晚压缩来自主会话上下文过长，不是任务撞车，错峰解决不了，仍靠 L-6「复盘移到专用新会话」。
- 配额约定（**需核实 `subagent.maxActiveSubagents` 的作用范围后再写入**）：拟在 `deploy/dsh/AGENTS.md`「并发」章节约定后台定时任务（巡检、复盘、批量整理）同时最多占用 2 个 Worker 名额与 1 个 CPU 密集槽位，为前台对话预留 ≥4 个。[`charter.md`](../deploy/dsh/charter.md) 写的是 6 个名额「整棵树共用」；如果它按单个会话的派发树计算而非全局计算，这条约定在不同会话之间无法执行，应改为只保留错峰。

> `pod-muse-nudge` 无需另加「前台活跃让路」：它投递任务提醒和回程提醒时已使用 `mode: 'queue'`（排队到当前轮结束后，不打断当前对话），已由 queue 投递覆盖。

**验收标准**：各定时任务触发时间至少相隔 15 分钟；若配额约定经核实后写入，前台连续对话期间触发后台定时任务时，主会话响应不被后台任务抢光配额。

---

### 5. [P2] 外援 Runtime 统一适配器（BYOR）与端到端实测验收脚本

**借鉴点**：[Linger](https://github.com/simplexai-labs/linger) 将上层协作 UI 与底层执行 Runtime（`Claude Code`、`Codex`、`Pi`）解耦；同时其 `Model Autopilot` 只有在部署完毕并**真正跑通一轮真实问答后**才判定安装完成。

**DSH Pods 现状**：已具备两个异构外援——`pod-gemini`（本地 `bwrap` 沙箱 + `relay.mjs` + `board.json`）和 `Muse`（云端电脑 + `Surf` + `brief.md` + `board.json`），两套状态板与契约格式略有差异；复现部署指南第 6 节列有 10 项人工验收清单，尚缺少一键只读端到端自检脚本。

**落地步骤**：
1. **统一外援适配器规范（⏸ 暂缓）**：
   - 暂缓原因：目前只有 `pod-gemini` 和 `Muse` 两个外援，且 `Muse` 的状态集（含 `interrupted`、`login-lost`）与下文列出的 5 个状态并不一致，现在写统一 Schema 属于过早抽象。等确定接入第三种外援时再启动，以下内容仅作参考。
   - 新增设计文档 `docs/external-runtime-adapter.md`，抽象外援的最小统一接口：输入契约（`brief.md` / `@runtime` 头）、状态机（`queued` / `running` / `done` / `awaiting-approval` / `failed`）、统一的 `board.json` Schema、超时降级策略与沙箱隔离要求。
   - 不强行重构已稳定运行的 `pod-gemini` 与 `Muse`，而是作为未来接入第三种外援（如 Claude Code CLI / Codex CLI）时的统一准入标准，同时便于 `dsh-pod-ui` 用一套组件展示所有外援状态。
2. **新增端到端实测验收脚本（✅ 已落地只读部分：[`deploy/verify-e2e.sh`](../deploy/verify-e2e.sh)）**：
   - 已实现：§6.2 中可脚本化的检查；需要 root 的项以 `dsh` 运行时记 SKIP。未实现：真实问答探针（会耗 token 并写账本，不属于只读检查；dsh 的问答接口在仓库里也没有文档），待在试验实例上摸清接口后另议。
   - 在 `deploy/` 下新增只读验收脚本 `deploy/verify-e2e.sh`（不修改生产配置、不重启服务），自动检查：
     - 账号权限边界（`dsh` 无 sudo、`podbrowser` nologin）
     - `dsh-personal` 仅监听 `127.0.0.1:3083`
     - `dsh-pod-ui` / `pod-muse-nudge` / `pod-gemini` 语法与单测通过
     - `nftables` 浏览器出站围栏与 `auditd` 围栏规则已加载
     - **端到端真实问答探针**：向隔离试验会话发起一条只读问答，校验正常返回且账本可正常写入，全项通过才输出 `PASS`。

**验收标准**：`deploy/verify-e2e.sh` 在试验实例完整跑通并返回明确逐项状态码；（适配器启动时适用）外援适配器文档覆盖现有外援的字段映射且无敏感信息。

---

## 三、明确不采用 / 不照搬的设计

为保持 DSH Pods 的架构简洁与安全边界，以下 Linger 能力**明确不采用**：

1. **会议语音转写与自动派发闭环（不采用）**：[Linger](https://github.com/simplexai-labs/linger) 通过 `LiveKit` 实现实时录音转写、会中问答与会后派发。经主人确认，DSH Pods **不采用此场景**，不引入音频采集、实时音视频服务或相关语音链路。
2. **直接接管本机已登录 Chrome 与桌面应用（不照搬）**：[Linger](https://github.com/simplexai-labs/linger) 通过 `Cua` 继承用户日常 Chrome 的全部登录态与桌面控制权限；正如[第三方评测](https://hermes-ai.net/news/simplexai-s-linger-runs-a-full-ai-agent-on-your-pc-for-free/)指出，这会显著扩大账号权限暴露面。DSH Pods 继续坚持「Docker 独立浏览器 + `nftables` 出站围栏 + `bwrap` 沙箱 + 人工接管登录」路线。
3. **纯本地 125B MoE 推理（不照搬）**：[Linger](https://github.com/simplexai-labs/linger) 的 `PolyStrata` 面向配备 12–32 GB 显存与大内存的本地 PC/Mac，[实测](https://hermes-ai.net/news/simplexai-s-linger-runs-a-full-ai-agent-on-your-pc-for-free/)在 12 GB 显存上运行 125B 模型在 62K 上下文下首字延迟约 3 分钟，完全不适配春川 2 vCPU 无 GPU 的 ARM64 VPS。
4. **源码直接复用（禁止）**：[Linger](https://github.com/simplexai-labs/linger) 采用带商业服务/托管附加条款的 Linger Open Source License，本仓库仅借鉴设计思想，不引入任何 Linger 代码片段。

---

## 四、后续执行 Agent 落地前检查清单

当主人指示启动本方案中的任意一项时，执行 Agent 必须依次核对：

- [ ] 确认主人明确批准本次要落地的具体条目（P0 / P1 / P2）及实施顺序
- [ ] 所有改动先在本地单测或隔离试验实例验证，不未经批准重启线上 `dsh-personal`
- [ ] **在根目录 [`README.md`](../README.md) 中补充来源标注**，写明该功能的设计灵感参考自 [`simplexai-labs/linger`](https://github.com/simplexai-labs/linger)（仅借鉴设计思路，未复用源码）
- [ ] 核对未包含任何已排除项（如语音/会议转写）且未违反 `AGENTS.md` / `charter.md` 红线
- [ ] 更新本提案顶部的「状态」字段及各条目落地进展，并同步更新 `docs/项目演进脉络文档.md`
