# Changelog

## 1.1.0

- 插件化：工作目录、模块列表、外援面板开关改为读本插件行的 `config`（`workDir` / `modules` / `externalBoards`），默认值为 `$HOME/work` 与原内置七个模块，不写配置时行为不变。
- 宿主半侧新增只读路由 `GET /api/dsh-pod-ui/config`，浏览器半侧启动时读取；读不到时回退默认值。
- 模块归属与 Muse 气泡判断跟随配置的 `workDir`，不再写死路径。
- `package.json` 补齐 dsh 插件清单字段（`manifestVersion`、`kind`、`icon`、`capabilities`、`engines`、`repository`），新增 `icon.svg`、README、CHANGELOG。

## 1.0.1

- 此前版本，见仓库提交历史。
