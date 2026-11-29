# 定时任务清单（错峰表）

> 部署位置：`/home/dsh/work/docs/schedule.md`。所有时间为 CST（Asia/Shanghai，服务器系统时区为 UTC，减 8 小时即 UTC）。
> 清单是「应有的样子」：dsh 定时任务以 `~/.dsh/storages/schedule.json` 为准，systemd 以 `systemctl list-timers` 为准，对不上就告诉 Doubles，不自己改本文件。

## 错峰规则

1. 下表「类型」为 `dsh`、`timer`、`窗口` 的行，两两之间至少隔 **15 分钟**（每周的任务也和每天的比）。
2. **22:45–23:15 只留给每晚复盘**：复盘是主会话里最重的一轮（中位 9 步、74 秒，最长约 95 秒），这段时间不放别的任务。
3. dsh 任务不落在「系统」行标了 **避开** 的时间段里。
4. 每 5–10 分钟一次的探针（`pod-health`、`listener-watch`、`pod-ops` 兜底、`dnf-makecache` 等）几秒内结束，不参与错峰。

## 定点任务

| 时间（CST） | 频率 | 任务 | 归属 | 类型 | 状态 / 说明 |
|---|---|---|---|---|---|
| 07:40 | 每天（另开机 10 分钟后一次） | `pod-verify.timer` 部署只读自检 | root | timer | 未装（需 Doubles 批准）；赶在 08:00 巡检前写好 `/var/lib/pod-verify/latest.txt` |
| 08:00 | 每天 | 春川机器巡检 | Ops | dsh | 已建。不挪：审计日报的 `fence-report` 取 UTC「昨天」起的日志，08:00 正好是 UTC 0 点 |
| 08:30 | 每天 | 每日简报 | Inbox | dsh | 未建（两个邮箱都登录后再建） |
| 08:45 | 每天 | AI 要闻精选推送 | Radar | dsh | 已建。原 09:00 和 Todo 同一分钟触发，Doubles 定在 08:45 |
| 09:00 | 每天 | 每日回顾 | Todo | dsh | 已建。排在 Inbox 简报之后，先收 Inbox 转来的事项 |
| 21:00 | 每周日 | 垃圾清理 | Inbox | dsh | 未建（两个邮箱都登录后再建） |
| 23:00 | 每天 | 每日复盘 | Pod 主会话 | dsh | 已建 |
| 23:30 | 每周日 | 维护窗口（有准备的重启） | Doubles 批准 | 窗口 | 复盘之后 |
| 23:45 | 每天 | `pod-history.timer` 准则与记忆快照 | root | timer | 已建；复盘写完记忆之后再拍快照 |

## 系统任务（参考）

| 时间（CST） | 频率 | 任务 | 耗时 | 处理 |
|---|---|---|---|---|
| 08:00–08:11 | 每天 | `logrotate`、`mlocate-updatedb`、`pmie_daily`、`pmlogger_daily` | 合计约 25 秒 | 可与 08:00 巡检同时 |
| 12:30–12:48 | 每天 | `aide-check`（随机延迟 ≤15 分钟） | 约 2.5 分钟，占满 1 核 | 避开 |
| 14:00–15:05 | 每天 | `dnf-automatic`（随机延迟 ≤60 分钟） | 数秒，会装更新 | 避开 |
