---
name: codex-orchestrator
description: Orchestrate and delegate coding, debugging, refactoring, and code review tasks to the local OpenAI Codex CLI through the codex-bridge MCP server. Use when the user asks to have Codex implement, analyze, or review code.
---

# Codex Orchestrator

Use the `codex-bridge` MCP server tools to direct the local OpenAI Codex CLI:

1. **Open live monitoring (`codex_monitor`)**:
   - Call `codex_monitor` (or let the user open **Codex Monitor** from the side pane "+" menu / left sidebar) to watch live Codex execution steps, commands, file edits, stderr, and token usage, or to cancel an active run.
2. **Start a task (`codex_run`)**:
   - Pass a clear, self-contained `prompt` and the target project path in `cwd`.
   - Use `sandbox: "read-only"` for analysis/planning, and `sandbox: "workspace-write"` when Codex should edit files or run local tests.
   - Set `timeout_seconds` to the real execution budget (default `600`; do NOT shrink it below `180` to avoid MCP timeouts). Use `wait_seconds` (default `120`, max `150`, `0` for immediate return) to bound each MCP round-trip.
   - Save the returned `thread_id` (and `run_id` if `pending: true`) so you can follow up cleanly.
3. **Wait for or cancel long runs (`codex_wait` / `codex_cancel`)**:
   - If `codex_run`, `codex_reply`, or `codex_review` returns `pending: true` (`status: "running"`), call `codex_wait({ run_id })` repeatedly until `pending` is `false`.
   - Never start a duplicate `codex_run` or `codex_reply` on the same task/thread while a run is still active; call `codex_cancel({ run_id })` first if you need to abort it.
4. **Continue a task (`codex_reply`)**:
   - Pass the `thread_id` from a completed `codex_run` or `codex_reply` plus follow-up feedback, test failures, or review comments.
5. **Code review (`codex_review`)**:
   - Pass `cwd` (and optional `prompt`) to have Codex review the repository's current changes.
6. **Verify**:
   - After Codex finishes editing code, inspect `git status` / `git diff` or run tests yourself before reporting completion to the user.
