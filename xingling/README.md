# 星玲 · 形象设定图集

星玲（DSH Pods 原项目写作「星铃」）的原画复用包：36 张透明 PNG，包含 9 种状态与动作、6 种日常形态、5 张引导表情、16 个视线方向。不用安装 DSH Pods，也不用自行从精灵图裁切。

[状态清单（JSON）](manifest.json) · [透明 PNG 原图](states/) · [查看大图](contact-sheet.png)

![星玲的状态、动作、日常形态、引导表情与视线方向总览](contact-sheet.png)

## 直接给其他 Agent 用

你的 Agent 能上传图像时，直接上传所需的 PNG（默认用 [待命](states/idle.png)）；需要多种状态时，把整个 `xingling/` 目录复制过去，按 `manifest.json` 的 `states[].file` 取图。路径相对于清单，同一份清单也能用在本地或静态站点。

能读取图片链接时，把下面这段复制给 Agent 即可（`main` 链接在合并后可用）：

```text
星玲是友好、专注的任务伙伴。形象以参考 PNG 为准：Q 版猫耳、蓝紫长卷发、星形发夹、异色瞳和蓝紫系星饰服装。保持原有配色、发型、饰品和比例，不另造造型。
读取 https://raw.githubusercontent.com/doublesking/dsh-pods-debug/main/xingling/manifest.json ，用真实任务状态选图。把对应条目的 file 拼在该清单的网址目录后；不能确认状态时用 defaultState。直接展示原画 PNG，不重绘。
```

| 当前情况 | 推荐状态 ID |
| --- | --- |
| 空闲 / 默认 / 自动装扮 | `idle` |
| 打招呼 / 害羞 / 刚被唤醒 | `waving` |
| 俏皮互动 / 气鼓鼓 | `jumping` |
| 分派任务 / 执行中 | `running`；聊天式带道具形象用 `activity-work` |
| 等确认 / 等帮手 / 思考中 | `waiting`；带道具的思考立绘用 `portrait-ponder` |
| 完成、待验收 | `review`；聊天式完成提示用 `activity-refine` |
| 失败 / 受阻 / 取消 | `failed` |
| 休息 / 睡觉 | `activity-sleep` |

「自动」是选图模式，不是一张新图。真实工作优先于空闲装扮；未完成的任务不要显示成休息或庆祝。视线方向以画面上方为 0°，顺时针每 22.5° 一张；具体角度见清单的 `directionDegrees`。

## 原画来源

源图来自本仓库的 [精灵图和状态定义](../dsh-pod-ui/assets-src/xingling/)与[原始立绘](../dsh-pod-ui/assets-src/)。精灵图每个动作选一张代表帧（192 × 208），视线按原图逐格导出；日常与引导图保留原始尺寸。总览有底色，实际使用请选 `states/` 下的透明 PNG。

只有更新原画时才需要重新生成。仓库根目录下使用 Python 3、Pillow 和支持简体中文的字体：

```sh
python3 dsh-pod-ui/tools/export-xingling.py --font "/System/Library/Fonts/Supplemental/Songti.ttc"
```
