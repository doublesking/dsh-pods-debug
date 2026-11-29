# 到期清单

`bin/check.sh` 每次巡检都读这里：到了「提前几天」以内报 WARN，过了日期报 FAIL。
一行一条：`- YYYY-MM-DD | 事项 | 提前几天提醒`（日期按 CST）。Ops 可以建议加，改动前先给 Doubles 看。

- 2026-11-11 | 运维用的 7 天 SSH 密钥（chun_7d）到期，到期后 Mac 端连不上 opc | 3
