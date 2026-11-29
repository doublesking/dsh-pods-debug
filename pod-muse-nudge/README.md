# pod-muse-nudge

DSH Pods 的服务端小插件：主会话在 `muse/tasks/` 放下新契约时提醒 Surf 去接单；任务到终态且回执落稳后提醒 Pod 读回执汇报。不碰界面。

## 安装

```bash
# 从 GitHub 子目录安装（pnpm git 子目录语法）
dsh plugin --profile <profile> add "github:doublesking/dsh-pods#main&path:/pod-muse-nudge"

# 或者从本地检出安装
dsh plugin --profile <profile> add file:/path/to/dsh-pods/pod-muse-nudge
```

装上即用，默认 **dry** 模式：只写日志 `<workDir>/.nudge/muse.log`，不投递。把 `<workDir>/.nudge/muse.mode` 的内容写成 `live` 才真投递，切换不用重载插件。

> 正在运行的实例上执行 `dsh plugin add` 会立刻热加载；生产实例请在服务停着时装，见仓库根目录 README 的部署一节。

## 配置

写在 profile `cordis.patch.yml` 的本插件行（`name: pod-muse-nudge`）的 `config` 下，全部可选：

| 键 | 默认值 | 说明 |
| --- | --- | --- |
| `workDir` | `$HOME/work` | 下面五个路径都从它推出；必须是绝对路径 |
| `tasksDir` | `<workDir>/modules/surf/muse/tasks` | 契约目录 |
| `boardFile` | `<workDir>/modules/surf/muse/board.json` | Surf 维护的状态板 |
| `stateDir` | `<workDir>/.nudge` | 本插件唯一会写的目录（state、日志、模式开关） |
| `surfCwd` | `<workDir>/modules/surf` | 去程提醒投给 cwd 在这里的 Surf 会话 |
| `podCwd` | `<workDir>` | 回程提醒投给 cwd 在这里、置顶且名为 Pod 的会话 |
| `pollMs` | `20000` | 轮询间隔 |

限流类参数（`maxPerHour`、`maxNudgesPerTask` 等）见 `lib/index.js` 的 `DEFAULTS`。

## 测试

```bash
npm run check
npm test
```
