<div align="center">

<img src="assets/logo.svg" alt="Codex Bridge Logo" width="72" height="72" />

# Codex Bridge

**让 Antigravity 协同调度本地 OpenAI Codex CLI，并内置原生侧边栏实时监控面板**

[![Antigravity Plugin](https://img.shields.io/badge/Antigravity-Plugin-5b7cfa?style=flat-square)](https://github.com/OjbkPanghu233/codex-bridge)
[![MCP App](https://img.shields.io/badge/MCP-App%20%2B%20Server-8b5cf6?style=flat-square)](https://modelcontextprotocol.io/)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20-34d399?style=flat-square)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-ec4899?style=flat-square)](LICENSE)

</div>

---

## 如何使用

### 1. 前置要求

- **Antigravity**
- **Node.js >= 20**
- 已在本地安装并登录 **OpenAI Codex CLI**（`codex --version` 可正常运行）

### 2. 安装插件

仓库已内置打包好的面板产物 `ui/dist/monitor.html`，克隆到 Antigravity 插件目录即可开箱即用：

**Windows (PowerShell)**
```powershell
git clone https://github.com/OjbkPanghu233/codex-bridge.git "$env:USERPROFILE\.gemini\config\plugins\codex-bridge"
```

**macOS / Linux**
```bash
git clone https://github.com/OjbkPanghu233/codex-bridge.git ~/.gemini/config/plugins/codex-bridge
```

Antigravity 会自动发现该目录并加载插件，无需手动注册。

### 3. 日常使用

- **自动协同与委派**：正常在对话中开发即可。内置规则会自动引导 Antigravity 在并行编码、独立 Code Review、疑难排查时拉起异步 `codex` 子代理，或直接调用 `codex_run` / `codex_reply` / `codex_review`（配合 `codex_wait` / `codex_cancel` 分片等待长任务，避免触发宿主 180s MCP 调用超时）。
- **打开实时监控面板**：
  - 点击右侧辅助面板的 **`+`** → **Codex Monitor**，或从 **Plugins** 菜单 / 左侧全局栏打开。
  - 在对话中直接说 *"打开 Codex Monitor"* 也会自动呼出面板。
- **监控与干预**：实时查看当前执行阶段、命令输出、改动文件（点击可在侧边栏直接打开）、Token 消耗与 `stderr` 日志，并支持两步确认一键中止运行中的任务。

> 如需修改前端界面，在 `ui/` 目录下重新构建单文件产物即可：
> ```bash
> cd ui && npm install && npm run build
> ```

---

## 实现原理

### 整体架构

```mermaid
flowchart LR
    AG["Antigravity<br/>Main Agent / codex Subagent"]
    MCP["MCP Server<br/>mcp/server.mjs"]
    CLI["OpenAI Codex CLI<br/>codex exec --json"]
    UI["Codex Monitor<br/>ui://codex-bridge/monitor.html"]
    DISK[("Run Logs<br/>${PLUGIN_DATA}/runs/*.jsonl")]

    AG -- "codex_run / reply / review / wait / cancel" --> MCP
    MCP -- "stdin prompt & spawn" --> CLI
    CLI -- "stdout JSONL / stderr" --> MCP
    MCP -- "实时落盘" --> DISK
    UI -- "codex_monitor_state / cancel" --> MCP
    MCP -- "structuredContent 快照" --> UI
```

### 核心模块

| 模块 | 路径 | 实现说明 |
| :--- | :--- | :--- |
| **MCP 桥接与流式引擎** | `mcp/server.mjs` | 零外部依赖的 Node.js JSON-RPC 2.0 Stdio 服务。通过 `spawn` 拉起 `codex exec --json`（以及 `resume` / `review`），支持分片异步等待（`wait_seconds` 默认 120s / 上限 150s、`codex_wait`、`codex_cancel`）与同 `thread_id` 并发写锁防冲突守卫，按行实时解析 JSONL 事件流并追加写入 `${PLUGIN_DATA}/runs/<run_id>.jsonl`，保证服务重启后仍可回溯历史。中止任务时在 Windows 上通过 `taskkill /T /F` 清理完整子进程树。 |
| **原生 MCP App 面板** | `ui/src/` → `ui/dist/monitor.html` | 基于 `@modelcontextprotocol/ext-apps` 构建，由 `esbuild` 打包为单个自包含 HTML，通过 MCP 资源 `ui://codex-bridge/monitor.html` 挂载到 `aux_pane` 与 `global` 入口。UI 采用壳层一次挂载 + keyed DOM 增量协调，轮询刷新时保留展开状态与滚动位置，自动适配宿主明暗主题。 |
| **子代理与协作规则** | `agents/codex.md`<br/>`rules/AGENTS.md`<br/>`skills/codex-orchestrator/` | 定义独立的异步 `codex` 子代理（默认 `flash` 模型）和全局协作规范，明确何时并行委派、如何复用 `thread_id` 续聊以及何时交由主 Agent 验收 `git diff`。 |

### 目录结构

```text
codex-bridge/
├── plugin.json                        # 插件清单与元信息
├── mcp_config.json                    # MCP 服务启动配置（注入 ${PLUGIN_DATA}）
├── assets/logo.svg                    # 插件图标
├── mcp/server.mjs                     # MCP Server + Codex JSONL 流式解析与持久化
├── ui/
│   ├── src/                           # Codex Monitor 面板源码（app.js / template.html）
│   ├── build.mjs                      # esbuild 单文件内联打包脚本
│   └── dist/monitor.html              # 预构建单文件产物（开箱即用）
├── agents/codex.md                    # 异步 Codex 子代理定义
├── rules/AGENTS.md                    # 主动协作规则
└── skills/codex-orchestrator/SKILL.md # Codex 编排技能说明
```
