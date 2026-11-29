# DSH Pods 总体架构与从零复现部署指南（精简通用版）

- **适用对象**：自动化部署 Agent / 运维工程师 / 插件市场上架准备
- **基准版本**：`dsh 0.2.1-rc.5` · `dsh-pod-ui 1.0.1` · `pod-muse-nudge 0.2.0` · `dsh-email 0.22.1` · `Node.js v24.x`（要求 `^22.19.0 || >=24.0.0`）
- **目标**：在主流 Linux 发行版（Debian/Ubuntu、RHEL/Oracle/Rocky/Alma、Arch）上从零复现一套完整的 DSH Pods 个人助理工作台，包含基座、UI 插件、邮件插件、隔离浏览器、五大通用子模块（`inbox`、`todo`、`ops`、`surf`、`radar`）、多层记忆体系、品牌标识、吉祥物素材与 Glow 全局调色参数，并具备三层健康检查与 10 项验收能力。

---

## 1. 总体架构与组件边界

整体采用「反代入口 → 非特权 DSH 基座 + 插件生态 → 沙箱化外部能力（浏览器/运维执行器）」的分层架构：

- **HTTPS 反向代理（Caddy / Nginx / Lucky）**：对外暴露 Web UI（反代至 `127.0.0.1:3083`）与 Pod 浏览器人工接管页（反代至 `127.0.0.1:3000`）。
- **DSH 基座（`systemd: dsh-personal.service`）**：独立非特权用户 `dsh:dsh`，监听 `127.0.0.1:3083`，负责会话调度、模型路由、子智能体并发（`maxActiveSubagents: 6`、`maxDepth: 2`、`workflow-ptc maxConcurrentAgents: 3`）、Cordis 插件加载与 Web 宿主。
- **DSH Pods UI 插件（`dsh-pod-ui v1.0.1`）**：零侵入接管侧栏品牌位与会话流，提供单入口 Pod 主会话 + 侧栏模块列表、全局 Glow 主题、液态注水主题切换、品牌标识、吉祥物互动、Worker/外援气泡、悬浮附件小气泡与高不透明度 `+` 指令弹窗。
- **邮件插件（`dsh-email v0.22.1`，MIT 开源）**：多账号 IMAP/SMTP/POP3/OAuth2 收发、图文阅读、草稿预览与发信审批（`sendApproval`）。
- **Pod 浏览器（Docker Compose，独立 UID/GID 1002）**：持久化登录态的容器化 Chromium（`lscr.io/linuxserver/chromium`，Selkies 网页桌面 `127.0.0.1:3000`）+ `alpine/socat` 边车转发 CDP（`127.0.0.1:9224 -> 9223`）+ 独立网桥 `br-podbrowser` + `nftables` 出站围栏（`pod-browser-fence.service`）+ `bwrap` 断网单通道 Playwright MCP（`/home/dsh/mcp/run.sh`）。
- **五大通用子模块（`/home/dsh/work/modules/{inbox,todo,ops,surf,radar}`）**：按独立工作区目录隔离沙箱并叠加加载专属 `AGENTS.md`，各自维护单行状态文件 `status.txt` 与候选记忆 `memory-candidates.md`。
- **多层记忆与系统守护**：全局准则（`~/.dsh/AGENTS.md`）+ 长期记忆库（`~/work/memory/` + `INDEX.md`）+ 每日账本（`.agent-log/`）+ `pod-history.timer`（每日 Git 版本快照）+ `pod-ops.path/service`（Ops 白名单 root 执行器）+ `pod-health.timer`（三层健康探针）。

### 核心组件职责矩阵

| 模块 | 路径或服务 | 核心职责 |
| --- | --- | --- |
| HTTPS 反代 | Caddy / Nginx / Lucky | 对外 Web UI 安全接入、SSL 终止与网页桌面端口映射 |
| DSH 基座 | `dsh-personal.service` (`127.0.0.1:3083`) | 会话调度、模型路由、并发控制与 Cordis 插件宿主 |
| Pods UI 插件 | `dsh-pod-ui` (`v1.0.1`) | 品牌界面、侧栏路由、Glow/液态主题及吉祥物交互 |
| 邮件插件 | `dsh-email` (`v0.22.1`) | 邮件收发、协议解析、草稿生成与发信人工审批控制 |
| Pod 浏览器 | Docker Compose (`/srv/pod-browser`) | 容器化带态 Chromium、CDP 转发、nftables 围栏与 bwrap 隔离 |
| 通用子模块 | `/home/dsh/work/modules/*` | Inbox / Todo / Ops / Surf / Radar 隔离沙箱与独立 Agent 调度 |

---

## 2. 跨 Linux 发行版兼容性与用户权限模型

### 2.1 跨发行版依赖与差异矩阵

| 发行版系列 | 基础依赖包安装命令 | 防火墙与网络安全策略 | MAC 安全机制 / Docker 标记 |
| --- | --- | --- | --- |
| Debian / Ubuntu (22.04 / 24.04+) | `apt install -y curl git rsync socat bubblewrap nftables python3 ca-certificates` | `ufw` 启用时，独立 `table inet pod_browser_fence` 与其互不覆盖 | AppArmor（Ubuntu 24.04+ 须显式放行 `bwrap`）；Docker 卷无需 `:Z/:z` 标记 |
| RHEL / Rocky / Oracle / Alma 9+ | `dnf install -y curl git rsync socat bubblewrap nftables python3 ca-certificates` | `firewalld` 启用时，声明 `After=firewalld.service Before=docker.service` | SELinux Enforcing 模式，容器挂载卷必须包含 `:Z` 或 `:z` 标签 |
| Arch / openSUSE | `pacman -S curl git rsync socat bubblewrap nftables python` | 确认 `nftables.service` 可正常启动运行 | 视具体内核模块与配置放行，使用标准 Linux 隔离规则 |

> 注：所有发行版统一将 Node.js 官方二进制包解压至 `/opt/node`（满足 `v24.x` 或 `>=22.19.0`），并创建软链接至 `/usr/local/bin/{node,npm,npx}`。架构支持 `x86_64` 与 `aarch64`。

### 2.2 三层用户与权限隔离模型

1. **DSH 运行用户（`dsh`，建议 UID 1001，无 `sudo` 权限）**
   - 拥有路径：`/home/dsh/`、`~/.dsh/`（权限 `0700`）、`/home/dsh/plugins/`、`/home/dsh/work/`。
   - 敏感文件：凭据文件（`~/.dsh/.credentials.yaml`、`~/.dsh/profiles/personal/cordis.patch.yml`）严格设为 `0600`；环境变量文件 `/etc/dsh-personal.env` 设为 `0600`（属主 `root:root`）：systemd 以 root 读取 `EnvironmentFile`，`dsh` 不需要读权限。
2. **Pod 浏览器身份（数字 UID/GID 1002，宿主机上不建账号）**
   - 容器环境：`PUID/PGID=1002`，与 `dsh`（1001）互相隔离，切断浏览器控制权逃逸至 `~/.dsh` 凭据文件的路径。
   - 数据共享：下载目录 `/srv/pod-downloads`（`1002:1002`）以只读镜像挂载给 `surf/downloads/`。
3. **系统特权边界（`root`，仅白名单触发）**
   - `dsh` 永不授予 `sudo` 权限。Ops 模块发起的系统维护动作写入 `modules/ops/requests`，由 `pod-ops.path` 唤醒 `pod-ops.service`（执行 `/usr/local/libexec/pod-ops/runner.py`）按预设白名单受控执行。白名单外操作一律导出为操作单（`modules/ops/tickets/`）提交人工审批。

### 2.3 跨发行版关键兼容性坑点与对策

- **Ubuntu 24.04+ `bwrap` 限制**：若受 `kernel.apparmor_restrict_unprivileged_userns=1` 限制，需创建 `/etc/apparmor.d/bwrap` 并设置 `flags=(unconfined)` 包含 `/usr/bin/bwrap` 路径后重载 AppArmor。
- **Debian 旧内核 `bwrap` 报错**：设置 `sysctl kernel.unprivileged_userns_clone=1` 并持久化到 `/etc/sysctl.d/99-bwrap.conf`。
- **Docker 卷标签兼容**：在非 SELinux 宿主机（如 Debian/Ubuntu）上删除 `compose.yml` 中的 `:Z` / `:z` 标签。
- **nftables 围栏网络拦截**：按宿主机真实 DNS 解析器 IP（如云厂商 `169.254.169.254`）放行 `53/tcp,udp`；其余私网/宿主机/IPv6 流量必须使用 `reject with icmpx type admin-prohibited`（禁止使用 `drop`，避免浏览器陷入无休止等待拖死 CDP 链接）。
- **Chromium `SingletonLock` 问题**：容器配置必须固定 `hostname: pod-browser`，防止容器重建改变主机名导致文件锁冲突。

---

## 3. 品牌标识、吉祥物素材与 Glow 风格调色参数

### 3.1 全局 Glow 主题调色板

| Design Token | 浅色模式 (`body`) | 暗黑模式 (`body[data-ds-dark-theme]`) | 说明 / 适用场景 |
| --- | --- | --- | --- |
| `--dsw-alias-bg-base` | `#F1F0ED` | `#060609` | 基础背景（暖灰纸感 / 极深蓝黑） |
| `--dsw-alias-bg-layer-2` | `#F7F6F3` | `#141319` | 第二层容器与卡片背景 |
| `--dsw-alias-label-primary` | `#141319` | `#F4F2F8` | 主要文本与强强调标签 |
| `--dsw-alias-label-secondary` | `#585663` | `#B2AFC0` | 次要说明与辅助文本 |
| `--dsw-alias-label-tertiary` | `#8A8794` | `#7B788A` | 禁用态与暗色边框标识 |
| `--cc-accent` / `--cc-glow-blue` | `#2F6BFF` | `#6ea0ff` | 品牌主色亮蓝 |
| `--cc-glow-teal` | `#14A3A8` | `#14A3A8` | 次级辉光青色 |
| `--cc-glow-orange` | `#E07A2E` | `#E07A2E` | 警示/特别状态橙色 |
| `--cc-ok` | `#0f8a52` | `#3fcf8e` | 系统运行正常（绿） |

特效与主题交互规则：

- **微光背景与磨砂玻璃**：全局微光背景场（`[class*="_frame"]`）与侧栏（`[data-slot="sidebar"] > [class*="_root"]`）叠加蓝/青/橙三色径向微光渐变。所有磨砂玻璃（侧栏 `blur 26px`、右侧栏 `24px`、输入框/菜单 `22px`、指令弹窗 `26px` 且不透明度 `0.95`、消息气泡 `18px`、移动端 `12px`）均附带 `-webkit-backdrop-filter`。
- **液态注水主题切换（`src/theme-pour.js`）**：基于 View Transitions API 与动态 SVG `clipPath`（`#cc-liquid-clip`），运行 `1200ms` 四阶段动画（下探 `0–180ms` / 触底飞溅 `180–320ms` / 波浪上涨 `320–1000ms` / 收尾 `1000–1200ms`），单帧路径点 `<= 220`。在不兼容环境或设置 `prefers-reduced-motion` 时自动平滑降级。

### 3.2 品牌标识与通用模块图标规范

- **几何结构（64x64 SVG 网格）**：主圆 Router `(cx=24, cy=37, r=18)` + 两颗卫星 Worker `(cx=48, cy=17, r=8)` 与 `(cx=53, cy=39, r=4.5)`。
- **品牌标识**：左上角无外圈圆形底，图标 `42px`（大屏 `>=1600px` 时 `52px`）。仅在 `BrandMark` 实例内渲染 `<linearGradient id="cc-pod-brand-grad" x1="100%" y1="0%" x2="0%" y2="100%">` 避免 ID 冲突。
  - 浅色渐变：`rgba(56, 128, 255, .82) -> rgba(34, 92, 255, .92)`，描边 `rgba(47, 107, 255, .85) 1.25px`，文字 `#2F6BFF`。
  - 暗黑渐变：`rgba(96, 158, 255, .86) -> rgba(47, 107, 255, .92)`，描边 `rgba(140, 188, 255, .88) 1.25px`，文字 `#6ea0ff`。

| 模块 | 浅色主色 | 暗黑主色 | Worker 气泡色 | 主圆中心 `[cx, cy]` | 卫星圆参数 `[cx, cy, r]` |
| --- | --- | --- | --- | --- | --- |
| Pod (主会话) | `#2F6BFF` | `#6ea0ff` | `#4d6bfe` | `[24, 37]` | `[48, 17, 8]`, `[53, 39, 4.5]` |
| Inbox | `#f59e0b` | `#f59e0b` | `#d97706` | `[28, 30]` | `[50, 46, 8]`, `[36, 56, 3.5]` |
| Todo | `#14a38b` | `#14a38b` | `#0f8f79` | `[26, 34]` | `[50, 20, 7]`, `[52, 44, 5]` |
| Ops | `#7c5cff` | `#7c5cff` | `#7c5cff` | `[36, 36]` | `[14, 22, 7]`, `[16, 46, 4]` |
| Surf | `#2f9bff` | `#2f9bff` | `#1d7fe0` | `[34, 40]` | `[18, 14, 6]`, `[52, 18, 4.5]` |
| Radar | `#e2543a` | `#e2543a` | `#e2543a` | `[30, 34]` | `[52, 14, 6]`, `[14, 52, 4.5]` |

### 3.3 吉祥物素材打包清单 (`dsh-pod-ui/assets/`)

构建脚本 `tools/build.mjs` 会将 7 张透明底 PNG（`276x312` 基准比例）以 Base64 Data URI 内嵌至 `lib/client.js`，实现无外部静态依赖打包：

| 资产文件名 | 姿态类型与状态描述 | 偏移控制与锚点定位 (Pivot) |
| --- | --- | --- |
| `idle-body.png` | 待命/静止基础身体 | `POSE_DY -0.9%`, `pivot 72.2% 74.07%` |
| `idle-tail.png` | 待命状态尾巴动画 | 与身体配合实现呼吸微动效果 |
| `idle-blink-eyes.png` | 待命随机眨眼图层 | `position: absolute; left: 26.81%; top: 28.21%` |
| `think-body.png` | 深度思考状态身体 | `POSE_DY +28.9%`, `pivot 81.0% 53.39%` |
| `think-tail.png` | 思考状态尾巴动画 | 随思考节奏进行摆动 |
| `dispatch-body.png` | 派发/任务执行身体 | `POSE_DY +11.6%`, `pivot 86.1% 60.12%` |
| `dispatch-tail.png` | 派发状态尾巴动画 | 保持高频任务响应态 |

---

## 4. 从零复现部署步骤

### Step 1: 环境依赖准备与基础账号建立

```bash
# 1.1 安装系统工具链 (以 Ubuntu 为例)
apt update && apt install -y curl git rsync socat bubblewrap nftables python3 ca-certificates

# 1.2 创建非特权隔离账户
groupadd -g 1001 dsh && useradd -u 1001 -g dsh -m -s /bin/bash dsh
# 浏览器容器只用数字 UID/GID 1002（compose 里的 PUID/PGID），宿主机上不建 podbrowser 账号，也就没有可登录的身份

# 1.3 安装 Node.js v24 到 /opt/node 并配置软链
ARCH=$(uname -m | sed 's/x86_64/x64/;s/aarch64/arm64/')
curl -fsSL https://nodejs.org/dist/v24.0.0/node-v24.0.0-linux-${ARCH}.tar.gz | tar -xz -C /opt/
mv /opt/node-v24.0.0-linux-${ARCH} /opt/node
ln -sf /opt/node/bin/{node,npm,npx} /usr/local/bin/

# 1.4 全局安装 DSH 基座
npm install -g @deepseek-ai/dsh@0.2.1-rc.5
```

### Step 2: 目录骨架与 Cordis 插件依赖部署

```bash
# 2.1 以 dsh 用户身份初始化工作目录
sudo -u dsh bash -c '
mkdir -p ~/plugins ~/.dsh/profiles/personal ~/work/{memory,.agent-log,docs,out}
mkdir -p ~/work/modules/{inbox,todo,ops,surf,radar} ~/mcp/playwright
chmod 700 ~/.dsh
'

# 2.2 构建 dsh-pod-ui UI 插件
cd /home/dsh/plugins/dsh-pod-ui
node tools/build.mjs && node --check lib/client.js && node --test tests/theme-pour.test.mjs

# 2.3 安装 dsh-email 插件
cd /home/dsh/plugins/dsh-email && npm install --production

# 2.4 配置 Cordis 配置文件 (~/.dsh/profiles/personal/cordis.patch.yml)
sudo -u dsh tee ~/.dsh/profiles/personal/cordis.patch.yml > /dev/null << 'EOF'
# 脱敏 Cordis 补丁配置
webserver:
  host: 127.0.0.1
  port: 3083
plugins:
  "ui-brand-official": false
  "dsh-pod-ui":
    path: "/home/dsh/plugins/dsh-pod-ui"
  "dsh-email":
    path: "/home/dsh/plugins/dsh-email"
llm-pi-ai:
  apiKey: "ENV_DEEPSEEK_API_KEY"
  maxActiveSubagents: 6
  maxDepth: 2
workflow-ptc:
  maxConcurrentAgents: 3
EOF
chmod 600 ~/.dsh/profiles/personal/cordis.patch.yml
```

### Step 3: 系统服务集成 (Systemd)

创建环境变量配置文件 `/etc/dsh-personal.env`：

```ini
DEEPSEEK_API_KEY=sk-xxxx-placeholder-key
PUBLIC_DOMAIN=dsh.example.com
```

```bash
chmod 600 /etc/dsh-personal.env
chown root:root /etc/dsh-personal.env
```

创建 Systemd 服务文件 `/etc/systemd/system/dsh-personal.service`：

```ini
[Unit]
Description=DSH Personal Assistant Workbench
After=network.target

[Service]
Type=simple
User=dsh
Group=dsh
EnvironmentFile=/etc/dsh-personal.env
ExecStart=/usr/local/bin/dsh run --profile personal --public-url https://${PUBLIC_DOMAIN}/ --trusted-host ${PUBLIC_DOMAIN}
Restart=always
RestartSec=5
MemoryMax=6G
TasksMax=8192

[Install]
WantedBy=multi-user.target
```

```bash
systemctl daemon-reload && systemctl enable --now dsh-personal.service
```

让 systemd journal 跨重启保留。很多云镜像的 journal 默认只在内存里（没有 `/var/log/journal`），整机一重启，之前的记录全丢，事后查不了为什么重启。装上 [`deploy/journald/50-dsh-persistent.conf`](../deploy/journald/50-dsh-persistent.conf)（上限 1G、至少给根分区留 2G、最多留 3 个月）：

```bash
install -D -m 0644 -o root -g root deploy/journald/50-dsh-persistent.conf /etc/systemd/journald.conf.d/50-dsh-persistent.conf
systemctl restart systemd-journald   # 只重启日志守护进程，dsh-personal 不受影响
journalctl --flush                   # 把本次开机还在内存里的记录搬到 /var/log/journal（目录自动建），之后直接写盘
journalctl --disk-usage && journalctl --list-boots | tail -n 3
```

之后查上一次开机：`journalctl -b -1 -e`（全部）、`journalctl -b -1 -u dsh-personal`（单个服务）、`journalctl -b -1 -k`（内核）。

### Step 4: 隔离 Pod 浏览器与 MCP 沙箱搭建

#### 4.1 网络围栏定义 (`/etc/nftables/pod-browser-fence.nft`)

```nft
table inet pod_browser_fence {
    chain output {
        type filter hook output priority 0; policy accept;
        oifname != "br-podbrowser" accept
        udp dport 53 ip daddr 169.254.169.254 accept
        tcp dport 53 ip daddr 169.254.169.254 accept
        ip daddr 10.0.0.0/8 reject with icmpx type admin-prohibited
        ip daddr 172.16.0.0/12 reject with icmpx type admin-prohibited
        ip daddr 192.168.0.0/16 reject with icmpx type admin-prohibited
        ip6 daddr fe80::/10 reject with icmpx type admin-prohibited
        accept
    }
}
```

配套服务 `/etc/systemd/system/pod-browser-fence.service`：

```ini
[Unit]
Description=Pod Browser Output Network Fence
Before=docker.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/sbin/nft -f /etc/nftables/pod-browser-fence.nft
ExecStop=/sbin/nft delete table inet pod_browser_fence

[Install]
WantedBy=multi-user.target
```

#### 4.2 浏览器容器化部署 (`/srv/pod-browser/compose.yml`)

```yaml
version: '3.8'
services:
  pod-browser:
    image: lscr.io/linuxserver/chromium:latest
    container_name: pod-browser
    hostname: pod-browser
    environment:
      - PUID=1002
      - PGID=1002
      - TZ=Asia/Shanghai
      - CUSTOM_PORT=3000
    volumes:
      - /srv/pod-browser/config:/config
      - /srv/pod-downloads:/downloads
    ports:
      - "127.0.0.1:3000:3000"
    networks:
      br-podbrowser:
        ipv4_address: 172.28.10.2
    restart: always

  pod-browser-cdp:
    image: alpine:latest
    container_name: pod-browser-cdp
    command: socat TCP-LISTEN:9223,fork,reuseaddr TCP:pod-browser:9222
    ports:
      - "127.0.0.1:9224:9223"
    networks:
      - br-podbrowser
    depends_on:
      - pod-browser
    restart: always

networks:
  br-podbrowser:
    driver: bridge
    ipam:
      config:
        - subnet: 172.28.10.0/24
```

#### 4.3 bwrap 沙箱单通道执行器 (`/home/dsh/mcp/run.sh`)

```bash
#!/usr/bin/env bash
set -euo pipefail
exec bwrap \
  --unshare-all \
  --share-net \
  --ro-bind / / \
  --dev /dev \
  --proc /proc \
  --tmpfs /tmp \
  --bind /home/dsh/work/modules/surf/browser /home/dsh/work/modules/surf/browser \
  -- /usr/local/bin/node /home/dsh/mcp/playwright/node_modules/@playwright/mcp/cli.js --cdp-endpoint http://127.0.0.1:9224
```

### Step 5: 初始化多层记忆体系与通用子模块

#### 5.1 四层记忆闭环结构

- **L1 全局准则**：`~/.dsh/AGENTS.md`，限制所有 Agent 行为准则。
- **L2 长期记忆库**：`~/work/memory/INDEX.md`（严格保证 `<= 80` 行且 `<= 4KB`），下设分类子文件 `user.md`、`reference.md`、`decision.md`、`lesson.md`、`project.md`。
- **L3 模块与临时账本**：子模块踩坑本 `AGENTS.local.md`（dsh 随模块准则自动加载，模块自己写）+ 子模块候选记忆 `memory-candidates.md` + 运行流水日志 `.agent-log/YYYY-MM-DD.md` + 单行状态 `status.txt`。
- **L4 Git 历史快照**：配置 `pod-history.service` 每日由 timer 触发，自动提交全量改动至离线版本库 `/var/lib/pod-history`。

#### 5.2 子模块职责划分

```text
/home/dsh/work/modules/
├── inbox/    # 邮件管家：扫描/阅读邮件、拆解任务给 Worker，涉及发信或敏感修改需人工确认
├── todo/     # 待办管理：以 todo.md 为唯一真源，自动接管来自 Inbox 的分解任务
├── ops/      # 系统运维：提供只读巡检，修改请求写入 runner.py 白名单或生成 tickets
├── surf/     # 网页受控自动化：通过 CDP 操作 Pod 浏览器，落地 flows 与 downloads
└── radar/    # 热点洞察：定时抓取与分析生成 AI 技术热点日报/周报
```

---

## 5. 插件市场上架适配清单

`dsh-pod-ui 1.1.0` / `pod-muse-nudge 0.3.0` 已按下面几项完成插件化（安装方式见根目录 README「安装插件」）：

1. **路径与身份去硬编码（已完成）**：`MAIN_DIR`、`MODULE_CATALOG` 改为读本插件行的 `config`（`workDir`、`modules`），默认 `$HOME/work` 与内置七个模块；宿主半侧经只读路由 `GET /api/dsh-pod-ui/config` 交给浏览器半侧。`pod-muse-nudge` 的路径同样从 `workDir` 推出。
2. **`package.json` 元数据（已完成）**：两包统一 `keywords`、`engines`（`node ^22.19.0 || >=24.0.0`，`dsh >=0.2.1-rc.3 <0.3.0`）、`repository.directory`、`dsh.manifestVersion` / `kind` / `icon` / `capabilities`，各自带 `icon.svg`、`README.md`、`CHANGELOG.md`；仓库级检查在 `test/plugins.test.mjs`。
3. **外援面板可选项化（已完成）**：`externalBoards`（默认 `true`，保持现网行为）可整体关掉或 `{ gemini, muse }` 分别控制。
4. **零侵入挂载与热卸载（保持）**：`cordis.patch.yml` 只停用 `ui-brand-official` 并插入本插件一行。
5. **待主人决定**：上架公开市场前需选定开源许可证（目前 `UNLICENSED` 且 `private: true`，防止误发布到 npm）。

---

## 6. 三层健康检查与 10 项验收清单

### 6.1 三层健康探针机制

每 5 分钟由 Systemd `pod-health.timer` 触发一次三级联动探针校验：

```bash
#!/usr/bin/env bash
# 探针 L1: 进程状态校验
systemctl is-active --quiet dsh-personal || exit 1

# 探针 L2: HTTP 入口可达性校验
HTTP_CODE=$(curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:3083/)
[[ "$HTTP_CODE" =~ ^(200|401)$ ]] || exit 2

# 探针 L3: 内部 API 业务功能校验
TOKEN=$(journalctl -u dsh-personal -n 100 | grep -oP 'token=\K[a-zA-Z0-9_-]+' | tail -n 1)
curl -sf -X POST http://127.0.0.1:3083/api/session/modelCatalog \
  -H "Cookie: dsh_token=${TOKEN}" \
  -H "Content-Type: application/json" > /dev/null || exit 3
```

### 6.2 复现部署 10 项逐项验收清单

> 第 1–3、6–10 项可以用 [`deploy/verify-e2e.sh`](../deploy/verify-e2e.sh) 一次跑完（只读，不重启、不改配置、不耗 token）。以 `dsh` 运行时，需要 root 的检查（`nft`、`auditctl`、`sudo -l`）记为 `SKIP`，需要时由管理员 `sudo bash deploy/verify-e2e.sh`；第 4、5 项和第 8 项的读凭据实测仍需人工（实测会命中 `fence_secret` 审计）。装上 [`pod-verify.timer`](../deploy/systemd/pod-verify.timer) 后，开机 10 分钟后和每天 07:40 会以 root 自动跑一次（不跑第 3 项），结果在 `/var/lib/pod-verify/latest.txt`，Ops 每日巡检读到 FAIL 就发邮件。

| 序号 | 检查项 | 验证命令或测试方法 | 预期结果 |
| --- | --- | --- | --- |
| 1 | DSH 基座运行状态 | `systemctl is-active dsh-personal && ss -tlnp \| grep 3083` 及 `ls -d /var/log/journal` | 输出 `active` 且仅监听 `127.0.0.1:3083`；journal 写在 `/var/log/journal`，重启不丢 |
| 2 | 插件语法校验 | `node --check /home/dsh/plugins/dsh-pod-ui/lib/client.js` | 退出码为 `0`，版本号为 `1.0.1` |
| 3 | UI 单元测试 | `node --test /home/dsh/plugins/dsh-pod-ui/tests/theme-pour.test.mjs` | 全部测试用例通过（5/5 passed） |
| 4 | Web UI 与 Glow 主题 | 浏览器访问 `https://<PUBLIC_DOMAIN>/` | 正确显示亮蓝品牌标及侧栏，深浅色切换流畅 |
| 5 | 邮件插件可用性 | 在 Inbox 会话中调用 `email_health` 工具 | 返回结构化健康状态或明确的账号配置指引 |
| 6 | Pod 浏览器与 CDP | `docker ps \| grep pod-browser` 及 `curl -sf http://127.0.0.1:9224/json/version` | 两个容器 `Up`，CDP 返回 Chromium 版本 JSON |
| 7 | 浏览器出站围栏 | `nft list table inet pod_browser_fence` 及容器内 `curl 169.254.169.254` | 规则正常存在（逐条 `ip daddr <网段> reject`，或像线上那样用网段集合 `ip daddr @blocked_v4 … reject`）；内网/元数据 IP 访问被立即 `reject` |
| 8 | bwrap MCP 沙箱隔离 | 以 `dsh` 用户执行 `/home/dsh/mcp/run.sh` 尝试读取系统敏感路径 | 正常启动 MCP 且无法读取 `/home/dsh/.dsh/.credentials.yaml` |
| 9 | 五大模块与多层记忆 | 检查 `~/work/memory/INDEX.md`、`5` 个模块的 `AGENTS.md`，手动触发 `pod-history.service` | 文件均存在且属主为 `dsh:dsh`；Git 快照提交成功 |
| 10 | 权限与敏感文件保护 | `stat -c "%a %U:%G" ~/.dsh/.credentials.yaml` 及 `sudo -l -U dsh` | 凭据权限为 `600 dsh:dsh`；`/etc/dsh-personal.env` 为 `600 root:root`；`dsh` 账户无 `sudo` 权限；UID 1002 没有可登录的账号 |
