# Changelog

## 3.0.0

- 大版本更新：以星铃为中心的实时会话状态体验，README 补充六种形态、实时任务气泡及桌面/手机界面图；沿用现有配置，不需要迁移。
- 主会话顶部去掉重复的 Pod 头像、标题和说明；星铃及下方气泡上移，移除区域底部分隔线，保留侧栏身份与必要操作。
- 星铃气泡实时显示当前任务与思考、查资料、执行、回复等阶段，优先展示模块最新进度，并提示等待确认、帮手和异常；长文字单行省略，悬停可查看完整气泡文字。
- 星铃移到对话区顶部居中，主会话、模块和新会话都能看到，不再依赖输入框左侧的空白宽度。
- 新增工作（笔记本）、完善（清单）、学习（书本）、干饭（饭碗）、听音乐（耳机）和睡觉（抱枕）六种全身形态，可从菜单切换并记住空闲形态；真实任务运行时自动切回工作，完成后短暂庆祝。
- 星铃始终清晰，状态气泡放在她下方并沿用 Glow 毛玻璃渐变；对话区从星铃和气泡下方开始，自动滚动也不会遮挡立绘。若消息与星铃区域重叠，只降低消息框和文字的不透明度，不改变立绘或阻挡正文点击；兼容深浅色、窄屏和减少动态效果设置，不播放声音。

## 2.6.0

- 增强 `deploy/install.sh --with-auth`：在运行中的 `dsh-<profile>.service` 内调用时自动通过 `systemd-run --user` 脱离当前 cgroup 完成停服安装与重启，避免在 DSH 对话中安装登录插件时中断自身。
- 新增 `deploy/uninstall.sh`：卸载前自动清理 `pnpm-workspace.yaml` 中的 `patchedDependencies`，解决 `dsh plugin remove dsh-auth-gate` 报 `ERR_PNPM_UNUSED_PATCH` 的问题，并支持 `--purge-work`。
- 更新 `README.md` 安装路径为 `~/dsh-pods-debug`（避免在 DSH 内 clone 污染 `~/work`），补充卸载说明并同步顶部版本号。

## 2.5.0

- 修复 `pod-gemini/egress-proxy.mjs` 展开形式 IPv6（如 `0:0:0:0:0:0:0:1`、展开的 IPv4-mapped / NAT64 / 6to4 地址）绕过出站封锁的安全漏洞，并补齐单元测试。
- 修复 `deploy/install.sh` 使用自定义 `DSH_HOME` 时误停/重启线上 `dsh-<profile>.service` 的问题，并补齐缺参校验。
- 修复 `modules/ops/bin/check.sh` 残留未脱敏 tailnet 地址过滤规则，修正 `dsh-pod-ui/package.json` 仓库元数据链接。

## 2.4.0

- 会话首页和输入框旁使用原设计稿的全身星铃动画，随任务、休息和点击切换动作；五个模块的新手引导使用半身星铃。

## 2.3.0

- 新手引导卡片最大宽度从 560px 收窄到 420px，并减少两侧留白。

## 2.2.0

- 新手引导：吉祥物移到卡片外面，居中放大；卡片文字和按钮居中。
- 登录页品牌标识去掉外面那圈方形底板，图形撑满 52px，略宽于标题里的 “DSH”。
- 「带我设置」改用粘贴填入，Inbox、Radar 话术里的下划线不再被 Markdown 快捷键吃掉；没填进去时引导不会被标成完成。
- 窗口太矮时引导先收起吉祥物，正文可滚动。

## 2.1.0

- 回复里的标题也放进气泡，和正文一个样式。
- 去掉原生会话列表底部的白色渐隐条，左下用户栏和侧栏上半部分同一主题。
- 安装脚本写入 Pod 的回复规则（`~/.dsh/AGENTS.md`）和完整准则；登录插件按补丁版安装、关闭统计，装时先停 dsh。
- 安装脚本把准则额度（`agent-instructions` 的 `maxBytes`）设为 64 KB，否则 dsh 会丢掉全局准则，回复格式不生效。
- 登录补丁：纯 http 访问时首次设置能建管理员，退出登录后回到登录页。

## 2.0.0

- 默认模块改为 Inbox、Todo、Ops、Surf、Radar 五个；NAS、Cinema 改为可选，在 `modules` 里按名字写上即可加回。
- 修复第一次打开模块报 `workspace/invalid-path … ENOENT`：插件启动时建好工作目录和各模块目录，宿主半侧新增 `POST /api/dsh-pod-ui/ensure-dir`（只建配置里的目录），开模块会话前先调它。
- 新增模块新手引导：第一次进入内置模块时，吉祥物在输入框上方说明这一步要做什么（Inbox 连邮箱、Todo 记第一条、Ops 体检、Surf 装浏览器、Radar 配 AI HOT MCP），「带我设置」把引导话术填进输入框。
- 默认用户名改为 `Pod User`（缩写 PU）。
- 桌面端输入框下移（底部留白 24px → 8px），左下用户栏跟着变矮。
- `externalBoards` 默认关闭；装了 AGY（Gemini 外援）时写 `{ gemini: true }` 打开。

## 1.1.0

- 插件化：工作目录、模块列表、外援面板开关改为读本插件行的 `config`（`workDir` / `modules` / `externalBoards`），默认值为 `$HOME/work` 与原内置七个模块，不写配置时行为不变。
- 宿主半侧新增只读路由 `GET /api/dsh-pod-ui/config`，浏览器半侧启动时读取；读不到时回退默认值。
- 模块归属与 Muse 气泡判断跟随配置的 `workDir`，不再写死路径。
- `package.json` 补齐 dsh 插件清单字段（`manifestVersion`、`kind`、`icon`、`capabilities`、`engines`、`repository`），新增 `icon.svg`、README、CHANGELOG。

## 1.0.1

- 此前版本，见仓库提交历史。
