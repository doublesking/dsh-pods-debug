# dsh-pod-ui

DSH Pods 的唯一入口界面：Pod 主会话 + 侧栏模块、会话头部、气泡、单行输入框、Pod 字形状态灯、Worker 气泡，统一 Glow 磨砂玻璃风格。

## 3.0.0：顶部星铃与实时任务气泡

![星铃位于会话顶部，气泡在她下方，正文独立排列](../docs/images/xingling-main-light.png)

- 气泡可选择自动、工作、完善、学习、干饭、听音乐、睡觉；当前浏览器记住空闲形态。
- 真实任务自动优先，气泡实时显示任务及处理阶段，完成后恢复所选形态。
- 星铃保持清晰，正文从她与气泡下方开始；主会话去掉重复标题和分隔线。
- 兼容深浅色、手机及矮屏，支持减少动态效果，无声音，不展示思维链或原始工具数据。

现有配置和会话数据无需迁移。[六种形态与更多界面图](../README.md#30星铃实时陪伴) · [更新记录](CHANGELOG.md)

## 安装

```bash
# 从 GitHub 子目录安装（pnpm git 子目录语法）
dsh plugin --profile <profile> add "github:doublesking/dsh-pods#main&path:/dsh-pod-ui"

# 或者从本地检出安装
dsh plugin --profile <profile> add file:/path/to/dsh-pods/dsh-pod-ui
```

装上即用：不写任何配置时，主会话和模块都在 `$HOME/work` 下开会话，内置五个模块（Inbox、Todo、Ops、Surf、Radar），Gemini / Muse 外援面板开启（对应状态板文件不存在时面板保持空白）。

> 正在运行的实例上执行 `dsh plugin add` 会立刻热加载；生产实例请在服务停着时装，见仓库根目录 README 的部署一节。

## 配置

写在 profile `cordis.patch.yml` 的本插件行（`name: dsh-pod-ui`）的 `config` 下，全部可选：

| 键 | 默认值 | 说明 |
| --- | --- | --- |
| `workDir` | `$HOME/work` | 主会话和没有专属目录的模块在这里开会话；必须是绝对路径 |
| `modules` | 内置五个模块 | 数组；元素可以是内置模块名（`"Todo"`），也可以是 `{ name, desc?, dir? }`。`dir` 相对 `workDir` 或绝对路径，省略则在 `workDir` 开会话；名字最多 6 个字，最多 12 个 |
| `externalBoards` | `false` | `true` 打开 Gemini（`gemini/_board/board.json`）和 Muse（`modules/surf/muse/board.json`）面板；也可写 `{ gemini, muse }` 分别控制。装了 AGY 时写 `{ gemini: true }` |

宿主半侧把补全后的配置挂在只读路由 `GET /api/dsh-pod-ui/config`（走 dsh 的连接鉴权），浏览器半侧启动时读一次；读不到时用默认值。

## 构建与测试

```bash
npm run build   # node tools/build.mjs，生成 lib/client.js（内嵌吉祥物立绘与 lib/config.js）
npm run check
npm test
```

## 卸载

`dsh plugin --profile <profile> remove dsh-pod-ui`。补丁里只停用了 `ui-brand-official` 并插入本插件一行，卸载后官方界面原样恢复。
