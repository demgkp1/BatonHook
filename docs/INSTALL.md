# BatonHook 运行安装目录

此目录包含 **BatonHook** 插件运行文件、提示词、纯矢量图标和日志复盘工具。维护工程位于 `{{MAINTENANCE_DIR}}`，安装目录为 `{{INSTALL_DIR}}`。

## 升级说明

### 1. 从 `v1.0.0+` 免 Git 一键在线升级（推荐）

在 Antigravity App 打开 **Plugins → batonhook**，在 **BatonHook** 侧边栏面板（支持右上角 `中 / EN` 语言切换与深浅主题自适应）中可实时切换统一 Worker 档位、任务规模（`auto` / `S` / `M` / `L` / `XL`）、单批并发（`自动 (≤10)` / `5` / `8` / `10` / `12` / `16`）与原生编排共存模式（`coexist` / `lite-full`），也可点击 **检查更新 / Check for updates** 原地升级。环境变量与轮内 `[SCALE=X]` / `BATON_TASK_TIER`（兼容 `PRO_*`）仍优先于面板设置。

CLI 用户无需 Git，可运行安装目录中的更新脚本拉取 GitHub Releases 最新精简包（保留 `.state/` 目录与用户配置）：

```powershell
node "{{INSTALL_DIR}}/scripts/update.mjs"
```

- 离线升级：手动下载[官方 Release](https://github.com/demgkp1/BatonHook/releases) 的 `batonhook-antigravity-v*.zip` 后执行：
  ```powershell
  node "{{INSTALL_DIR}}/scripts/update.mjs" --zip "path/to/archive.zip"
  ```
- 支持 `--dry-run` 预览待更新文件；更新会自动校验包结构安全并拒绝路径逃逸或符号链接。

### 2. 从 `v0.9.x`（`pro-flash-orchestrator`）迁移至 `v1.0.0`

因 `v1.0.0` 正式更名为 **BatonHook**，旧版 `v0.9.x` 的 `update.mjs` 无法直连升级。请下载新版 `batonhook-antigravity-v1.0.0.zip`（或源码运行 `node scripts/install.mjs`）完成一次性安装：
- 运行 `node scripts/install.mjs` 会自动检测同级旧目录 `pro-flash-orchestrator`，将 `.state/` 与 `~/.gemini/antigravity/plugin_data/pro-flash-orchestrator/*.json` **仅在目标不存在时**迁移至 `batonhook`，并移除旧目录以防双重 Hook 冲突。
- 原有 `PRO_*` / `ARGON_*` 环境变量与 `/flash-dev`、`[PRO-CONTRACT]`、`[FLASH-WORKER]`、`[FORCE-PRO]` 标记均向下兼容。

### 3. 源码开发者部署更新

```powershell
node "{{MAINTENANCE_DIR}}/scripts/install.mjs" --target "{{INSTALL_DIR}}"
```

部署只复制运行文件，保留 `.state/`。`.state/mode.json` 受 S1 物理保护，默认 `enforce`，支持手动改为 `shadow` 或 `off`。

## 诊断与回归测试

```powershell
node "{{MAINTENANCE_DIR}}/scripts/doctor.mjs"
node "{{INSTALL_DIR}}/scripts/report.mjs"
```

完整 21 条 CI 门禁命令与跨平台安装说明见仓库 `README.md` / `README.zh-CN.md`。
