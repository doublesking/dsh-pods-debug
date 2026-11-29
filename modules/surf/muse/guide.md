# Muse 外援：做法（Surf 用）

> v0.1 草稿（2026-11-14）。接 Muse 的活之前读。要点在 `AGENTS.md` 的「Muse 外援」一节，这里是完整流程。
> 依据：`muse-probe-results-20261114.md` 的实测。写"实测"的有证据；没写的是设计，上线后头几天要留意。

## 文件

| 路径 | 是什么 |
|---|---|
| `muse/tasks/<id>/brief.md` | 任务契约（模板 `muse/templates/brief.md`）。`<id>` 形如 `0142-clock-tool` |
| `muse/tasks/<id>/in/` | 要给 Muse 的材料，已脱敏。别的会话放契约时通常只放 `brief.md`，`in/` 和 `out/` 由你接单时补建 |
| `muse/tasks/<id>/out/` | 取回并验收过的产物 |
| `muse/tasks/<id>/receipt.md` | 回执（模板 `muse/templates/receipt.md`） |
| `muse/board.json` | 状态板，见下 |
| `downloads/` | 下载镜像，只读 |
| `browser/` | 上传用：要传给 Muse 的文件先复制到这里，浏览器只看得到这个目录 |

`board.json` 一个任务一项：`{"id","title","thread":"/thread/<uuid>","status","started","updated","interrupts","usage_before","note"}`。格式固定：`started` / `updated` 写 CST 的 `YYYY-MM-DD HH:MM`；`usage_before` 写带百分号的字符串，如 `"1%"`；`interrupts` 写整数；`thread` 只写路径不写域名。`status` 只有：`queued` `running` `done` `awaiting-approval` `interrupted` `failed` `login-lost`。

## 一、接单

### 发现新任务

别的会话（主会话等）只往 `muse/tasks/<id>/` 里放 `brief.md`，**不碰 `board.json` 和 `status.txt`，也没有办法叫你**：状态板只有你一个写入者。所以每次醒来、被叫去看任务时，先 `ls muse/tasks/`，和 `board.json` 里的 id 逐个对：目录有、板上没有的，就是**未登记的新契约**，先给它记一条 `queued` 再体检。（实测：主会话写得进 `muse/tasks/`，Surf 靠这个对账发现了它。）

### 契约体检

- 契约没写全（缺目标、缺交付、缺"禁止"）就退回去问，不替它补。
- **正文里不能还留着尖括号占位符**（`<id>`、`<序号>` 之类）：照这样发出去，Muse 会建一个字面叫 `<id>` 的目录。（实测别的会话写的契约里就留了 4 处。）
- **契约自相矛盾时**（例如通用约定写"文件名以任务 id 开头"，交付清单写的却是 `0003-squares.txt`），具体的交付优先于通用约定，改完让正文自洽。
- **能不能改别人放的契约：** 占位符、路径、文件名、前缀这类**机械错误**可以当场改，把改动写在契约顶部「Surf 派出前修正」一节，账本记一行，回执里写明。涉及**目标、范围、隐私等级、允许的动作**的，不改，退回给请求人。
- **同一个任务 id 已经有目录并且做完了，不要原样重派。**（实测：Muse 看到旧的 `~/workspace/tasks/<id>/` 会静默沿用里面的旧产物。）要返工就在原对话里续派；要重做就换新序号。
- 交付文件名的前缀用**序号**（id 开头的数字，如 `0003-`），不是整个 id；清单里允许有 `#` 开头的注释行，解析时跳过。
- 材料或契约里出现凭据、个人信息、私人邮件原文、春川内网地址或路径、Pod 记忆内容：**停，不交**，说清哪里不行，脱敏后再来。
- 同时 `running` 的最多 2 个。（实测两个能同时跑，但运行环境重启过一次，把两个都打断了。）
- 开工前读一次 Muse「设置 → General → Usage」的百分比，记进 `usage_before`。一周额度用到 80% 以上，不接新活，告诉 Doubles。

## 二、派出

1. 在 Muse 里**新开一个对话**，把 `/thread/<uuid>` 写进 `board.json`。续派（返工、追问）一律用原对话，不开新的。
2. 第一条消息 = `brief.md` 里「交给 Muse 的正文」整段原样。
3. 要给文件：复制到 `browser/`，用 `Attach file` 上传（实测可一次多个、5 MB 文本、zip 都行；更大的没试）。上传后 Muse 在 `~/workspace/user/files/`，契约让它自己搬进任务目录。传完把 `browser/` 里的副本删掉。
4. 记账本一行，状态 `running`，写 `status.txt`（例 `run|Muse 2 个在跑`）。
5. 浏览器工具没有给标签页起名的参数：多任务时靠 URL 认标签。开新标签前先 `browser_tabs` 列一下，该任务的 `/thread/<uuid>` 已经开着就切过去；只关自己开的。不盯屏：后台任务关掉标签页也会继续跑（实测）。

## 三、盯着

每次醒来：读 `board.json` → 对每个 `running` 任务，用 `thread` 地址打开 → `browser_snapshot` → 判断 → 关掉自己开的标签。

- **做完**：`Assistant is typing` 和 `Stop` 按钮都消失，**并且**最后一条消息里有 `TASK-DONE <id>`。只满足前一半不算完成：可能被中断，也可能在等审批。
- **等审批**：出现 "Approval required" / Allow / Deny 卡片，输入框提示 sending is paused。
  - 默认 Deny 或不动，状态 `awaiting-approval`，把卡片原话告诉 Doubles，由他决定。
  - 只有契约「允许」里**明确写了这个动作**，才可以点 Allow。
  - 公开链接（实测卡片写"upload this file and create a public link, expires in 48 hr"）、钱包、授权第三方、联网下载并执行：任何情况都不点 Allow。
- **进度线索**：页面右侧 Activity 里每个任务一条，文字会写它当前在做什么（实测如 `Sleeping for 30 seconds before step 5`），运行中先看它，比反复截图省。
- **被中断**：判据按这个顺序看：
  1. **首选**：右侧 Activity 里该任务条目显示 `Interrupted`，并带停止时间（实测）。
  2. **再核对**：`Stop` 按钮和 `Assistant is typing` 都消失，最后一条消息不是 `TASK-DONE`，且没有审批卡。注意输入框运行时也一直在，不能拿"输入框空闲"当判据，看的是 `Stop` 按钮有没有消失。
  3. 两条都成立才记 `interrupted`。只满足第 2 条、Activity 却显示别的状态，先告诉 Doubles，不自己决定。
  - **点 Stop 后页面没有任何提示**：没有"已停止"的系统消息，对话里最后一条还是更早的内容，光看对话会误以为"还没开始跑"。别因此重发任务。
  - 同一对话发一次续做提示：「环境重启过。读 `~/workspace/tasks/<id>/progress.md`，从上次记录的步骤接着做，做完照旧用收尾行结束。」`interrupts` 加 1，账本记一行。
  - 续做后核对：它读了 `progress.md`、从中断那一步接上、已完成步骤没有重做（对比各步记录的时间戳，续做前后应一样）、以 `TASK-DONE` 收尾。回执里单独写"中断一次"这段。
  - `interrupts` 是**累计次数**，续做成功后也不归零（它是这个任务的历史）。累计到 2 次：状态 `failed`，把已有进度交给 Doubles，不再续。
  - 实测的"中断"是人为点 Stop。Muse 运行环境真实重启时，页面标记可能不同，所以两条判据都要看，不要只信 Activity。
- **太久没动静**：超过预估时长的 2 倍，先告诉 Doubles，不自己决定放弃。
- **登录掉了 / 验证 / 风控**：立刻停，状态 `login-lost`，走 `AGENTS.md`「登录与接管」。

## 四、取回

1. 读 Muse 在 `~/workspace/tasks/<id>/out/<序号>-manifest.txt` 里列的清单（每行 sha256、**相对 `out/` 的路径**、大小）。
2. 对每个产物：点对话里的文件卡片打开预览面板，**面板右上角 `More actions` → `Download`**（面板上没有直接的 Download 按钮，实测）。文件几秒内出现在 `downloads/`；下载中可能先出现 `Unconfirmed *.crdownload`，忽略它。
   - **脚本类文件会被 Chromium 拦**（实测 `.py`：提示 Safe Browsing 已关、文件无法验证，要在 `chrome://downloads` 的条目上点 "Download unverified file" 才落盘）。**不要为了取回去点这个**：契约要求 Muse 把 `.py` `.sh` `.js` 等脚本和可执行类文件打进 zip 再交（实测 zip 不被拦）。zip 也被拦了，停下来问 Doubles，不自己放行。
   - 对打包的 zip 照常核对 sha256；解压后的文件不执行，只在本目录的 `out/` 里解开查看。
   - **`downloads/` 是所有任务共用的**，同名文件不会覆盖而是加序号（实测 `MANIFEST (1).txt`，那是没加前缀时的情况）。所以契约要求 Muse 的交付文件名都带任务 id 前缀（`0002-summary.txt`），取回后按文件名找；万一出现带序号的，核对 sha256 对得上清单再用，对不上就别用。
3. 算 sha256，和清单核对。**这只证明传输没坏，不证明内容可信。**
4. 当天复制进 `muse/tasks/<id>/out/`，立刻 `chmod -x`。（`downloads/` 7 天后自动清理，且是只读，不用也不能自己删。）
5. 5 MB 以内实测可传；更大的先让 Muse 打成 zip；仍不行就告诉 Doubles。

## 五、验收和交回执

- `receipt.md` 写：做了什么、产物清单、怎么验的、没验的、Muse 自己说不确定的地方、用掉的额度。
- **不把 Muse 的原话当结论**：它说"测试通过"，要有它给出的命令输出，或你能复现的证据，才写"已验证"。
- Muse 写的代码：**不在春川上运行、不打开执行**。要用，交 Pod 审过、Doubles 点头，在沙箱里跑。可派只读 Worker 做静态检查（比如有没有危险调用），材料放 `.scratch/<task-id>/`；Worker 不碰浏览器。
- 对 Doubles 汇报一两句话，细节指向 `receipt.md`；状态改 `done`，`status.txt` 写 `done|已取回 3 个文件`。
- **内部编号不外露**：4 位序号（如 `0008-xxx`）只作目录与系统内部对账核查用，向 Doubles 汇报时直接说任务名称或内容，不展示编号。

## 六、记账与记忆

- 账本记状态变化：派出、批准、中断、取回、验收、登录掉线。格式同全局准则「账本」。
- muse.ai 的做法（入口、页面名称、踩过的坑、登录日期）写进 `sites.md`，不记账号。
- 值得 Pod 长期记住的，追加 `memory-candidates.md`。
