# 部署配置与脱敏模板 (`deploy/`)

本目录提供从零复现 DSH Pods 所需的**脱敏配置模板、系统服务单元与长期记忆空白骨架**，配合 [DSH Pods 总体架构与从零复现部署指南](../docs/DSH-Pods-总体架构与从零复现部署指南.md) 使用。

## 目录说明

| 路径 | 目标部署位置 | 说明 |
| --- | --- | --- |
| `dsh/AGENTS.md` | `/home/dsh/.dsh/AGENTS.md` | 全局行为准则（已脱敏，替换域名与邮箱占位符即可使用） |
| `dsh/charter.md` | `/home/dsh/work/docs/charter.md` | Router-Worker 详细工作准则（已脱敏） |
| `dsh/cordis.patch.yml.example` | `/home/dsh/.dsh/profiles/personal/cordis.patch.yml` | Cordis 插件与并发配置补丁（权限须设 `0600`） |
| `systemd/dsh-personal.env.example` | `/etc/dsh-personal.env` | API Key 与公网域名环境变量（权限 `0600 root:root`） |
| `systemd/dsh-personal.service` | `/etc/systemd/system/dsh-personal.service` | DSH 基座主服务单元 |
| `systemd/pod-verify.service`、`systemd/pod-verify.timer` | `/etc/systemd/system/` | 定时部署自检：开机 10 分钟后和每天 07:40（CST）以 root 跑 `/usr/local/libexec/pod-verify/verify-e2e.sh --save /var/lib/pod-verify`，Ops 巡检读 `latest.txt` |
| `journald/50-dsh-persistent.conf` | `/etc/systemd/journald.conf.d/50-dsh-persistent.conf` | systemd journal 跨重启保留（上限 1G、留 2G、最多 3 个月），装后 `systemctl restart systemd-journald && journalctl --flush` |
| `browser/compose.yml` | `/srv/pod-browser/compose.yml` | 隔离 Chromium + socat CDP 边车容器编排 |
| `browser/pod-browser-fence.nft` | `/etc/nftables/pod-browser-fence.nft` | 浏览器出站网络围栏（阻断宿主机与内网） |
| `browser/pod-browser-fence.service` | `/etc/systemd/system/pod-browser-fence.service` | 出站围栏开机自启单元 |
| `schedule.md` | `/home/dsh/work/docs/schedule.md` | 定时任务错峰表：dsh 定时任务与 systemd 定时器的时间、错峰规则 |
| `memory-template/` | `/home/dsh/work/memory/` | 长期记忆库空白骨架（`INDEX.md` 及 5 类子文件） |
| `verify-e2e.sh` | 手动跑不用部署；定时跑要复制一份到 `/usr/local/libexec/pod-verify/`（root 所有） | 复现部署只读自检：按部署指南 §6.2 逐项输出 `PASS / FAIL / SKIP`；以 `dsh` 运行时需 root 的项记 SKIP，`--trial` 检查试验实例 3084 |

> 注：`bwrap` Playwright MCP 启动脚本（`/home/dsh/mcp/run.sh`）与三层健康探针脚本（`pod-health`）见 [部署指南第 4.3 节与第 6.1 节](../docs/DSH-Pods-总体架构与从零复现部署指南.md)。
