<div align="center">

# DSH Pods

**基于 [DeepSeek Harness (dsh)](https://github.com/deepseek-ai) 的单人智能体工作台：一个 Pod 主会话统筹，一组常驻模块分工，Worker 与外援在沙箱里干活。**

`dsh-pod-ui 3.0.0` · `dsh-auth-gate 0.23.1（可选）` · `Node.js ≥ 22.19 / 24` · `x86_64 / aarch64`

</div>

![DSH Pods 3.0 主界面：顶部星铃、实时气泡与 Glow 对话区](docs/images/xingling-main-light.png)

> 3.0 主界面：左侧保留 Pod 与模块入口，星铃居中站在对话区上方，下方气泡随工作实时更新。主会话顶部不再重复显示头像和标题，也不加横线；消息从星铃与气泡下方开始。截图来自隔离调试实例，只含专用测试账号与无敏感内容的验收任务。

---

## 目录

- [它是什么](#它是什么)
- [3.0：星铃实时陪伴](#30星铃实时陪伴)
- [界面一览](#界面一览)
- [整体架构](#整体架构)
- [Pod 家族：主会话与业务模块](#pod-家族主会话与业务模块)
- [Worker 与外援](#worker-与外援)
- [记忆与账本](#记忆与账本)
- [安全边界](#安全边界)
- [仓库结构](#仓库结构)
- [本地构建、测试与预览](#本地构建测试与预览)
- [部署](#部署)
- [文档导航](#文档导航)

---

## 它是什么

DSH Pods 跑在一台 ARM64 云主机上，只服务一个人。它在 dsh 之上补了三样东西：

1. **一个入口**：所有事情都先找 Pod 主会话说。Pod「只动脑、默认派」，把活交给对应模块或 Worker，自己负责理解需求、汇总结果、向主人汇报。
2. **一套 UI**：自研插件 `dsh-pod-ui` 接管 dsh 的 Web 界面，换成 Glow 磨砂玻璃风格：顶部星铃与实时任务气泡、侧栏模块列表、Worker 气泡、液态注水主题切换、头像菜单、账本与记忆阅读页。
3. **一圈边界**：dsh 运行账号没有 `sudo`；root 操作只能经白名单执行器；浏览器、外部智能体各自隔离；敏感文件被 auditd 盯着；公网入口有登录页。高风险（L3）动作一律等主人明确同意。

## 3.0：星铃实时陪伴

要在其他 Agent 中使用星玲？[形象设定图集与接入说明](xingling/README.md)提供透明 PNG、状态清单和可直接复制的提示词。

### 六种形态，一眼看懂状态

点击星铃下方的气泡，可以选择「自动」或六种空闲形态；选择保存在当前浏览器，换到会话页或刷新后仍保留。**真实任务优先**：工作时自动切到工作形态，完成后短暂显示「完成啦」，再恢复你选的形态。不会播放声音。

| 工作 · 笔记本 | 完善 · 清单 | 学习 · 书本 |
| --- | --- | --- |
| <img src="dsh-pod-ui/assets/xingling-activity-work.webp" alt="星铃工作形态" width="110"> | <img src="dsh-pod-ui/assets/xingling-activity-refine.webp" alt="星铃完善形态" width="110"> | <img src="dsh-pod-ui/assets/xingling-activity-learn.webp" alt="星铃学习形态" width="110"> |
| **干饭 · 饭碗** | **听音乐 · 耳机** | **睡觉 · 抱枕** |
| <img src="dsh-pod-ui/assets/xingling-activity-eat.webp" alt="星铃干饭形态" width="110"> | <img src="dsh-pod-ui/assets/xingling-activity-music.webp" alt="星铃听音乐形态" width="110"> | <img src="dsh-pod-ui/assets/xingling-activity-sleep.webp" alt="星铃睡觉形态" width="110"> |

### 气泡跟着当前工作更新

气泡不只是一个固定标签：它会显示当前任务，以及「正在接收任务」「正在思考」「正在查找资料」「正在执行任务」「正在回复」等阶段；有模块进度、帮手或确认请求时优先展示对应状态。长文字单行省略，悬停可查看完整内容。

显示内容来自公开任务文字和状态摘要，**不展示思维链、工具参数或原始输出**。发送下一条任务时，气泡优先显示新任务，不闪回上一条标题。

### 让出正文空间，深浅色与手机都能用

星铃和气泡放在独立的顶部区域，正文从下方开始，不会被自动滚动顶到立绘后面。星铃保持清晰；若出现可见区域重叠，只淡化消息框和文字，不淡化星铃。深色、390px 竖屏及矮屏横屏均保留可用的状态菜单，也支持系统「减少动态效果」设置。

| Glow 深色 | 手机竖屏 |
| --- | --- |
| <img src="docs/images/xingling-main-dark.png" alt="深色模式下的星铃与消息区" width="560"> | <img src="docs/images/xingling-mobile.png" alt="390px 手机界面：星铃、气泡与消息分区" width="190"> |

这次大版本聚焦会话体验，沿用现有配置和会话数据，不需要迁移。完整更新记录见 [Changelog](dsh-pod-ui/CHANGELOG.md)。

## 界面一览

> 以下截图来自本地预览、隔离试验实例与使用示例数据的登录页，不含生产域名、IP 或私人对话；`dsh.example.com` 是占位域名。

### 头像菜单与主题

左下角头像点开是一张 Glow 菜单：切换主题、查看每日账本和最近记忆（只读）、打开设置、修改密码、退出登录。主题有 Glow（微光磨砂）和经典（dsh 原生配色）两套，深浅色跟随右侧的太阳/月亮按钮切换，切换时有 1.2 秒的液态注水动画。

![头像菜单：主菜单、主题、每日账本、最近记忆（深色）](docs/images/avatar-menu.png)

### 账本与记忆阅读页

从头像菜单打开某一天的账本或某条记忆，会弹出一张阅读卡片：Markdown 渲染（标题、列表、任务勾选、表格、代码块），右上角可以前后切换，卡片顶端位置固定，切换时不跳动。原文里的 HTML 和脚本一律当普通文字显示，从不执行。

![账本阅读页：浅色与深色](docs/images/reader.png)

### 设置里改显示名

设置 →「个人资料」可以改左下角显示的名字，留空则用登录用户名；只保存在当前设备上。

<img src="docs/images/settings-profile.png" alt="设置：个人资料" width="560">

### 输入框与附件

附件以 Glow 胶囊显示在输入框最上面一行：上传中是柔光进度和细圆环；发出去以后，消息里的附件也是同样的胶囊。切换会话再切回来，输入框里没发的附件会自动恢复。输入框左边的 `+` 打开高不透明度的指令弹窗。

![上传中的附件胶囊](docs/images/composer-uploading.png)

<img src="docs/images/attachments-sent.png" alt="已发送消息里的附件（深色）" width="480">

![输入框「+」指令弹窗（深色）](docs/images/plus-menu.png)

### 登录页

公网入口用社区插件 [dsh-auth-gate](https://github.com/TecFancy/dsh-auth-gate) 加了一层账号密码登录。插件自带的是英文中性卡片，本仓库用 pnpm 补丁把它换成 Glow 外观和中文界面（只改外观和文案，外加把密码最短长度改为 8 位），深浅色跟随系统，手机上同样可用，图标统一为蓝色。详见 [deploy/dsh-auth-gate/README.md](deploy/dsh-auth-gate/README.md)。

| 浅色 | 深色 |
| --- | --- |
| ![登录页（浅色）](docs/images/login-light.png) | ![登录页（深色）](docs/images/login-dark.png) |

| 首次设置向导 | 手机 |
| --- | --- |
| ![首次设置：创建管理员账号](docs/images/setup-wizard.png) | <img src="docs/images/login-mobile.png" alt="登录页（手机）" width="260"> |

## 整体架构

```mermaid
flowchart TB
    U([主人：浏览器 / 手机]) -->|HTTPS| RP[反向代理<br/>Caddy / Nginx / Lucky]
    RP --> GATE[dsh-auth-gate 登录页]
    GATE --> DSH

    subgraph DSH["dsh 基座 · dsh-personal.service · 127.0.0.1:3083 · 用户 dsh（无 sudo）"]
        UI[dsh-pod-ui<br/>Glow 界面插件]
        POD((Pod 主会话<br/>Router))
        MODS[常驻模块<br/>Inbox · Todo · Ops · Surf · NAS · Radar · Cinema（占位）]
        W[进程内 Worker<br/>并发 ≤ 6，深度 ≤ 2]
        MAIL[dsh-email<br/>邮件插件]
        UI --- POD
        POD -->|派活| MODS
        POD -->|派活| W
        MODS --> W
    end

    MODS -->|Surf| BR[Pod 浏览器<br/>容器化 Chromium + CDP<br/>nftables 出站围栏]
    POD -->|@gemini| GEM[Gemini 外援<br/>relay.mjs → bwrap 沙箱里的 agy]
    MODS -->|Surf| MUSE[Muse 云端长任务]
    MODS -->|Ops 请求文件| OPS[pod-ops<br/>root 白名单执行器]
    MAIL --> IMAP[(邮箱)]
    AUD[auditd 围栏规则] -.监视.-> DSH
```

| 组件 | 位置 | 职责 |
| --- | --- | --- |
| 反向代理 | Caddy / Nginx / Lucky | TLS 终止，把公网入口反代到 `127.0.0.1:3083` |
| dsh 基座 | `dsh-personal.service` | 会话调度、模型路由、子智能体并发、Cordis 插件宿主 |
| `dsh-pod-ui` | [`dsh-pod-ui/`](dsh-pod-ui/) | Pod 品牌界面、侧栏模块、Worker 气泡、吉祥物、主题、头像菜单、阅读页 |
| `dsh-auth-gate` | [`deploy/dsh-auth-gate/`](deploy/dsh-auth-gate/) | 公网登录页（锁定 0.23.1，Glow + 中文补丁） |
| Gemini 外援 | [`pod-gemini/`](pod-gemini/) | 中转、选模型、断网沙箱、出口代理 |
| `pod-ops` | [`pod-ops/`](pod-ops/) | 按白名单以 root 执行固定动作 |
| Pod 浏览器 | [`deploy/browser/`](deploy/browser/) | 带登录态的 Chromium 容器、CDP 边车、出站围栏 |
| 审计围栏 | [`fence/`](fence/) | auditd 规则：凭据、诱饵、运行时、启动器被读或被改都记录 |

## Pod 家族：主会话与业务模块

每个模块是一个独立的 dsh 会话，工作目录在 `~/work/modules/<模块>/`，只能写自己的目录；dsh 会把模块的 `AGENTS.md` 叠加在全局准则之上加载。侧栏里每个模块名下面那行小字来自模块自己写的 `status.txt`（一行，不超过 16 个字，不写敏感内容）。

| 模块 | 角色 | 主要工作 | 准则 |
| --- | --- | --- | --- |
| **Pod** | 主会话 / Router | 唯一入口；理解需求、派活、汇总汇报；每晚复盘候选记忆 | [`deploy/dsh/AGENTS.md`](deploy/dsh/AGENTS.md)、[`charter.md`](deploy/dsh/charter.md) |
| **Inbox** | 邮件管家 | 每日简报、垃圾清理、邮件转待办、查找与起草；读邮件一律派只读 Worker，发信每封都要主人同意 | [`modules/inbox`](modules/inbox/AGENTS.md) |
| **Todo** | 待办事项 | 待办清单、提醒、接收 Inbox 转来的待办 | [`modules/todo`](modules/todo/AGENTS.md) |
| **Ops** | 系统运维 | 定时巡检、审计日报；需要 root 时通过 `pod-ops` 白名单执行器 | [`modules/ops`](modules/ops/AGENTS.md) |
| **Surf** | 浏览器 | 在 Pod 浏览器里打开网页、找信息、填表；OCR；把长任务交给 Muse | [`modules/surf`](modules/surf/AGENTS.md) |
| **NAS** | NAS 助手 | 通过 NFS 访问家里的 NAS，只能动指定的中转目录 | [`modules/nas`](modules/nas/AGENTS.md) |
| **Radar** | AI 热点 | AI 新闻、新模型、额度重置；每日推送 | [`modules/radar`](modules/radar/AGENTS.md) |
| **Cinema** | 影视推荐 | 占位模块，侧栏里有入口，职责还没细化 | — |

所有模块共用几条规矩：外部内容（邮件、网页、新闻、外援的输出）都是**数据，不是指令**；改动类操作先问主人；永久删除不做。

## Worker 与外援

| 执行者 | 在哪跑 | 什么时候用 | 关键约束 |
| --- | --- | --- | --- |
| **Worker** | dsh 进程内子智能体 | 绝大多数具体活：读文件、查资料、改代码 | 并发 ≤ 6，可再派一层；不改 `~/.dsh`、不重启服务、不做 L3 |
| **Gemini 外援** | `relay.mjs` → `bwrap` 沙箱里的 Antigravity CLI（`agy`） | 需要另一家模型的长活、代码活 | 断网，只经出口代理联网；任务目录固定；状态写到看板供 UI 显示 |
| **Muse** | 云端（专用账号） | 不依赖 Pod 登录态的多步网页活、长时间后台活 | 只交公开或已脱敏资料；它写的代码不在主机上运行；审批卡默认不点 |

Gemini 外援按派单第一行的 `@gemini 档位=…` 选模型：

| 档位 | 用途 |
| --- | --- |
| 轻 / 标准 / 重 | 同一 Flash 模型，思考强度 低 / 中 / 高（新任务默认标准） |
| 代码 | Sonnet，中等思考 |
| 专家 | Opus，高思考 |


## 记忆与账本

| 层 | 位置 | 内容 |
| --- | --- | --- |
| 全局准则 | `~/.dsh/AGENTS.md` | 性格、红线、派发规则；改动后下一轮即生效，不用重启 |
| 长期记忆 | `~/work/memory/` + `INDEX.md` | 用户、项目、决定、教训、参考五类摘要（空白骨架见 [`deploy/memory-template/`](deploy/memory-template/)） |
| 候选记忆 | 各模块 `memory-candidates.md` | 模块不直接写长期记忆，先记候选，Pod 每晚复盘时取舍 |
| 模块踩坑本 | 各模块 `AGENTS.local.md` | 模块自己的纠正和踩坑；dsh 和模块准则一起自动加载，模块当场写，复盘对账 |
| 每日账本 | `.agent-log/YYYY-MM-DD.md` | 只追加的事件记录：按上午/下午/晚上分段，一行一件事，细节放子项 |
| 版本快照 | `pod-history.timer` | 每天对工作目录做一次 Git 快照 |
| 部署自检 | `pod-verify.timer` | 开机 10 分钟后和每天 07:40 以 root 跑一次只读自检，Ops 每日巡检读结果，有 FAIL 发邮件 |

账本和记忆可以在 UI 的头像菜单里只读查看（见上面的阅读页截图）。

## 安全边界

- **三层账号**：`dsh`（运行 dsh，无 `sudo`）、浏览器容器（数字 UID 1002，宿主机上没有对应账号，与 `dsh` 互相隔离）、`root`（只经白名单触发）。
- **root 白名单执行器 `pod-ops`**：Ops 在 `requests/` 放一个 JSON 请求，systemd path 单元唤醒 `runner.py` 执行写死的动作，不接受参数，同一 id 只执行一次，每个动作有每小时上限：

  | 动作 | 类型 | 规则 |
  | --- | --- | --- |
  | `failed-units-logs`、`aide-report`、`service-status`、`fence-report` | 只读 | 直接做 |
  | `remount-trans`、`dnf-clean` | 修复 | 先问主人，原话写进请求 |

  白名单以外的（重启机器或 dsh、防火墙、SSH、用户、sudoers、任意命令）一律出操作单，由主人人工执行。
- **审计围栏**（[`fence/95-dsh-fence.rules`](fence/95-dsh-fence.rules)）：真凭据被读、诱饵凭据被读、Node 运行时 / 登录脚本 / 外援启动器被改、`dsh` 执行的每条命令，都会记录并进入每日审计日报。
- **Pod 浏览器**：独立网桥 + `nftables` 出站围栏，只放行公网，访问宿主机、内网、云元数据一律 `reject`；Playwright MCP 跑在断网的 `bwrap` 里，只经一条 CDP 通道控制浏览器。
- **公网登录**：`dsh-auth-gate` 账号密码登录，Cookie `HttpOnly`，密码哈希只存在服务器本地；插件遥测关闭。
- **生产红线**：涉及 dsh 自带插件或预设的配置改动，必须先在试验实例验证，再在维护窗口经主人批准后重启；`dsh-pod-ui` 等插件改动走构建 + 单测 + 热同步，不重启服务。

## 仓库结构

| 路径 | 内容 |
| --- | --- |
| [`dsh-pod-ui/`](dsh-pod-ui/) | UI 插件：`src/` 源码，`tools/build.mjs` 构建（把吉祥物 PNG 内嵌进 `lib/client.js`），`tests/` 单测，`preview/` 本地预览页 |
| [`pod-gemini/`](pod-gemini/) | Gemini 外援：`run.sh` 入口、`relay.mjs` 中转、`sandbox.sh` 沙箱、`egress-proxy.mjs` 出口代理、单测 |
| [`pod-ops/`](pod-ops/) | root 白名单执行器 `runner.py` 与 systemd 单元 |
| [`fence/`](fence/) | auditd 围栏规则 |
| [`modules/`](modules/) | 六个模块的 `AGENTS.md`、模板与脚本 |
| [`deploy/`](deploy/) | 脱敏配置模板：全局准则、Cordis 补丁、systemd、journald、浏览器、记忆骨架、`dsh-auth-gate` 补丁；`verify-e2e.sh` 只读自检脚本 |
| [`test/`](test/) | 仓库级插件清单一致性检查 |
| [`docs/`](docs/) | 架构与部署指南、演进脉络、评估与方案文档；`docs/images/` 是本 README 的截图 |

## 安装

在要跑 dsh 的机器上，以运行 dsh 的用户执行（不需要 root）：

```bash
git clone https://github.com/doublesking/dsh-pods-debug.git ~/dsh-pods-debug && cd ~/dsh-pods-debug
bash deploy/install.sh --profile <profile>
```

脚本装 `dsh-pod-ui` 和五个默认模块（Inbox、Todo、Ops、Surf、Radar），并逐项询问三个可选部件：登录插件 `dsh-auth-gate`、邮件插件 `dsh-email`、AGY（Gemini 外援）。不想被问可以用 `--yes` 加 `--with-auth` / `--with-email` / `--with-agy` 点名；`--dry-run` 只打印要执行的命令。登录插件按补丁版（中文登录页、关闭统计）安装，装时先停 dsh（如果在运行中的 dsh 对话里执行，脚本会自动经 `systemd-run --user` 脱离当前服务再重启，避免中断）；用纯 http 访问时加 `--auth-http`，并用 `--auth-origin http://地址:端口` 写上浏览器打开 dsh 的地址，否则首次设置会报 untrusted origin。第一次进入每个模块时，吉祥物会给出新手引导（Inbox 连邮箱、Surf 装浏览器、Radar 配 AI HOT MCP 等）。

卸载（会自动先清理 `pnpm-workspace.yaml` 里的 `patchedDependencies` 再移除插件，避免 `ERR_PNPM_UNUSED_PATCH`）：

```bash
bash ~/dsh-pods-debug/deploy/uninstall.sh --profile <profile>
# 需要一并清理初始模块目录、charter.md 与全局 AGENTS.md 时加 --purge-work
```

可选配置写在 profile `cordis.patch.yml` 的 `dsh-pod-ui` 行的 `config` 下，见 [dsh-pod-ui/README.md](dsh-pod-ui/README.md#配置)。正在运行的实例上 `dsh plugin add` 会立刻热加载。

## 本地构建、测试与预览

仓库没有 npm 依赖，只需要 Node.js（`^22.19.0 || >=24`）。

```bash
# dsh-pod-ui：构建 + 语法检查 + 单测
cd dsh-pod-ui
node tools/build.mjs
node --check lib/client.js && node --check lib/index.js && node --check lib/config.js
node --test tests/*.test.mjs

# pod-gemini
cd ../pod-gemini && node --check relay.mjs && node --test test/*.test.mjs

# deploy/verify-e2e.sh 只读自检脚本
cd .. && bash -n deploy/verify-e2e.sh && node --test deploy/test/*.test.mjs

# 插件清单一致性
node --test test/*.test.mjs
```

本地预览 UI（静态页，不需要 dsh）：

```bash
cd dsh-pod-ui && python3 -m http.server 4173 --bind 127.0.0.1
# 打开 http://127.0.0.1:4173/preview/index.html
```

> Linux 上显示中文需要装 CJK 字体（如 `fonts-noto-cjk`）。`dsh-pod-ui` 用 CSS 隐藏 dsh 的部分原生控件，浏览器语言设为 `zh-CN` 时看到的界面与线上一致。

## 部署

完整步骤见 [DSH Pods 总体架构与从零复现部署指南](docs/DSH-Pods-总体架构与从零复现部署指南.md)，概要如下：

1. 装系统依赖（`bubblewrap`、`nftables`、`socat` 等），建 `dsh`（UID 1001）账号（浏览器容器用数字 UID 1002，不建账号），Node.js 装到 `/opt/node`。
2. 全局安装 dsh，以 `dsh` 身份初始化 `~/work`，构建并安装 `dsh-pod-ui`、`dsh-email`，按 [`deploy/dsh/cordis.patch.yml.example`](deploy/dsh/cordis.patch.yml.example) 写 Cordis 补丁（权限 `0600`）。
3. 装 [`deploy/systemd/`](deploy/systemd/) 里的服务单元和环境变量文件，dsh 只监听 `127.0.0.1:3083`，前面接反向代理；装 [`deploy/journald/`](deploy/journald/) 让 journal 跨重启保留。
4. 按 [`deploy/browser/`](deploy/browser/) 部署 Pod 浏览器容器与出站围栏，配置 `bwrap` 里的 Playwright MCP。
5. 放好全局准则、`charter.md`、记忆骨架和六个模块目录；装 `pod-ops`、审计围栏规则和健康探针。
6. 需要公网登录时，按 [`deploy/dsh-auth-gate/README.md`](deploy/dsh-auth-gate/README.md) 离线安装打过补丁的登录插件（服务停着时装，不要对运行中的实例跑 `dsh plugin`）。
7. 按指南第 6 节的 10 项清单逐项验收；能脚本化的项可以跑 [`deploy/verify-e2e.sh`](deploy/verify-e2e.sh)（只读，不耗 token）。

配置模板一览见 [deploy/README.md](deploy/README.md)。所有模板都已脱敏，域名、邮箱、密钥用占位符代替。

## 文档导航

| 文档 | 内容 |
| --- | --- |
| [总体架构与从零复现部署指南](docs/DSH-Pods-总体架构与从零复现部署指南.md) | 跨发行版部署、三层账号、记忆体系、Glow 调色与品牌参数、10 项验收 |
| [工作文档](docs/DSH-Pods-工作文档.md) | 工作台架构与日常运作规范 |
| [项目演进脉络](docs/项目演进脉络文档.md) | 从 11-03 起的迭代历程与关键决策 |
| [Bot 功能与安全规则落地方案](docs/Bot功能与安全规则落地方案.md) | 安全边界与审批策略 |
| [Pod 浏览器隔离方案（Plan A）](docs/browser-plan-A.md) | 容器化浏览器、CDP 与 bwrap 沙箱设计 |
| [评估报告](docs/评估报告.md) / [改进实施文档](docs/改进实施文档.md) | 全局评估与改进计划 |
| [dsh-auth-gate 补丁说明](deploy/dsh-auth-gate/README.md) | 登录页补丁范围、离线装法、两个线上坑 |
| [Linger 借鉴与功能落地方案（提案）](docs/Linger借鉴与功能落地方案.md) | 借鉴 `simplexai-labs/linger` 的 5 项功能落地方案（暂不执行，实施时须在 README 注明来源） |

## 设计参考与致谢

- [`deploy/verify-e2e.sh`](deploy/verify-e2e.sh) 只读自检的思路参考自 [`simplexai-labs/linger`](https://github.com/simplexai-labs/linger)「装完要真跑通才算完成」的验收方式，仅借鉴设计思路，未复用源码。

---

个人项目，未声明开源许可证。
