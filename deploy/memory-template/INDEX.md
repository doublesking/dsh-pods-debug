# 长期记忆索引（INDEX）

> 规则：总行数严格 <= 80 行且体积 <= 4 KB；仅主会话（Router）可写入；与 `.agent-log/` 账本冲突时以账本为准。

| 文件 | 类型 | 级别 | 摘要 |
| --- | --- | --- | --- |
| `user.md` | user | core | 用户画像、称呼、时区、沟通偏好 |
| `decision.md` | decision | core | 重大架构与流程拍板（含日期与原因） |
| `project.md` | project | normal | 进行中项目的当前阶段与关键约束 |
| `lesson.md` | lesson | normal | 实测踩坑与非显而易见的经验教训 |
| `reference.md` | reference | normal | 环境路径、端口、服务拓扑参考（不含凭据） |
| `proactive-rules.md` | user | normal | 主动推送规则（Ops、Todo 试点）：必达、显式偏好、静默、提前 |
