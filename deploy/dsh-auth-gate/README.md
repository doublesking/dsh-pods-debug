# dsh-auth-gate 登录页：Glow 外观 + 中文文案补丁

线上入口要加一层登录，选用社区插件 [dsh-auth-gate](https://github.com/TecFancy/dsh-auth-gate)，锁定版本 **0.23.1**。插件自带的登录页是英文的中性卡片，也没有自定义样式的配置项，所以这里用 pnpm 的 `patchedDependencies` 打补丁，让登录页换成 DSH Pods 的 Glow 外观和中文界面。

## 补丁范围

补丁主要改**外观和文案**，认证逻辑只改了密码最短长度这一处（见表格下方说明）：

| 文件 | 改动 |
|---|---|
| `lib/host/shared/login-page/login-page-assets.js` | 在 `CARD_STYLE` 末尾追加 Glow 皮肤（深浅色跟随系统）；提交中按钮文字 |
| `lib/host/shared/login-page/login-page.js` | `lang="zh-CN"`；登录页、两步验证页、令牌页的标题、提示、标签、占位符、按钮 |
| `lib/host/shared/login-page/passkey-login.js` | 通行密钥按钮和失败提示文案；按钮改成胶囊形 |
| `lib/host/shared/login-page/passkey-only-login-page.js` | 仅通行密钥模式的文案 |
| `lib/host/features/password/ui/login-failure-pages.js` | 用户名或密码错误、验证码错误、限速锁定的提示文案 |
| `lib/host/features/password/model/login-notice.js` | 改密后回到登录页的提示文案 |
| `lib/host/features/bootstrap/model/setup-page.js` | 首次设置向导的文案；不再显示底部的启动配置摘要（模式、用户文件、Cookie Secure、会话有效期） |
| `lib/host/features/bootstrap/api/setup-endpoint.js` | 首次设置的报错文案改成中文 |
| `lib/host/features/bootstrap/model/respond.js` | 纯文本报错加 `charset=utf-8`，中文不乱码；首次设置页的 `referrer-policy` 从 `no-referrer` 改成 `same-origin`（纯 http 访问时浏览器不发 `Sec-Fetch-Site`，`no-referrer` 又让表单 POST 的 `Origin` 变成 `null`，建管理员会被拒成 untrusted origin） |
| `lib/host/shared/guard/http.js` | 纯 http 访问时浏览器不发 `Sec-Fetch-*`：没有这两个头时，GET 且 `Accept` 以 `text/html` 开头也算页面导航，未登录跳登录页，不再停在纯文本 unauthorized（退出登录后就是这种请求） |
| `lib/host/features/password/ui/password-change.ssr.js`、`lib/client.js` | 改密页和设置里「账号安全」的密码规则说明跟着改成 8 位；改密页同样改成 `same-origin` |

另外，登录页的品牌图标三个圆都改成 Glow 蓝 `#2F6BFF`；页面上只有输入框显示光标、可以选中文字，点卡片其他地方不会再冒出光标。

**唯一一处规则改动**：`lib/host/entities/user/model/password-policy.js` 的 `PASSWORD_MIN_LENGTH` 从 14 改成 8（Doubles 决定）。大写、小写、数字、符号四类字符的要求不变，首次设置、改密和命令行建号共用这一条规则。

这些文案常量在插件里只用于渲染，没有被拿来做判断。设置页里的「账号安全」改密面板和「退出登录」按钮本来就跟随 dsh 的界面语言，不在补丁范围内。

## 两个坑（2026-11-19 线上事故）

- **`dsh plugin add/install/remove` 会对运行中的实例热加载。** 不用重启，插件就直接挂进正在跑的 dsh；在运行时改 profile 的 `package.json`（加依赖或 bundle）也会触发同样的热加载。线上那次只加载了一半：守卫生效了，`/auth/*` 路由却是 404，整个站点都进不去。事后把磁盘文件还原也卸不掉，只能重启。热加载时 dsh 还会自己往 `cordis.patch.yml` 写一行只有 `installId` 的配置，把事先写好的 `telemetry: false` 盖掉，于是统计按默认值开着。所以对线上 profile，这些操作一律在服务停着时做。
- **线上 profile 没有 pnpm lockfile，而且是 `nodeLinker: hoisted`。** 任何 `dsh plugin add/install` 都会把所有插件的依赖重新解析一遍（`dsh-email` 的依赖被升了大版本），`file:` 插件也会被重新复制（`node_modules/dsh-pod-ui` 里热同步留下的 `.bak` 会被清掉）。所以线上不跑 `dsh plugin`，改用下面的离线装法。

## 应用到一个 profile（离线装法，已在 3084 上用和线上相同的 hoisted profile 验证）

1. **在隔离目录里构建打好补丁的插件**，比如 `~/.dsh-staging/build/gate`：`package.json` 只依赖 `"dsh-auth-gate": "0.23.1"`；`pnpm-workspace.yaml` 写 `nodeLinker: hoisted`、`autoInstallPeers: false`、`storeDir:`（指到 staging 里），把 `pnpm-workspace.snippet.yaml` 的 `patchedDependencies` 和 `minimumReleaseAgeExclude` 也写进去，再把 `patches/` 复制过来，然后跑 `pnpm install`。
2. **组装成独立目录**，比如 `/home/dsh/plugins/dsh-auth-gate`：内容是 `node_modules/dsh-auth-gate` 本身，再把构建目录 `node_modules` 下的其他包（它自己的依赖）复制到这个目录的 `node_modules/` 里，已经存在的不覆盖。peer 依赖（cordis、dsh-storage-domain）由宿主提供，不打包进去。对所有 `.js` 跑一遍 `node --check`。
3. **停服务**（线上是 `systemctl stop dsh-personal`；停之前先 `cp -a` 备份整个 profile）。
4. **服务停着时依次做**：
   - 把组装好的目录 `cp -a` 到 profile 的 `node_modules/dsh-auth-gate`；
   - 把 `cordis.patch.snippet.yml` 的那一行追加到 `cordis.patch.yml`（带上 `name: dsh-auth-gate`，线上是 `cookieSecure: true`）；
   - 在 `package.json` 的 `dependencies` 里加 `"dsh-auth-gate": "file:<第 2 步的目录>"`，在 `dsh.profile.bundles` 里加 `"dsh-auth-gate"`。
5. **启动服务**，然后核对：
   - 访问 `/` 跳转到 `/auth/login`，登录页是中文；
   - 未登录访问 `/api` 返回 401；
   - `cordis.patch.yml` 和启动前逐字节一致；
   - 对照备份比对 `node_modules`，除 `dsh-auth-gate` 外逐字节一致；
   - 抓包确认没有请求发往 `t.hi-ruofei.com`。

这种装法不跑 pnpm，不会生成 lockfile，启动时也不会重新安装。

**回退**：停服务，把 profile 目录换回备份（原目录改名留着，不要删），再启动。

## 升级插件

补丁只对 0.23.1 有效。升级前先在新版本上重新生成补丁并核对页面结构，确认后再同时改 `package.json` 的版本号和 `patchedDependencies` 的键。版本对不上时 pnpm 会报错，不会静默跳过。

## 上线前要一起处理

- 装上插件后，dsh 打印的一次性 `/?token=` 链接单独用已经进不去了，第一次要走插件的首次设置向导建管理员账号。
- `pod-health` 第 3 层探针用 dsh 的 token cookie 调 `/api`，装上插件后会一直拿到 401，探针要跟着改。
