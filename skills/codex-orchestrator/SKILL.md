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
   - Save the returned `thread_id` so you can follow up in the same Codex context.
3. **Continue a task (`codex_reply`)**:
   - Pass the `thread_id` from `codex_run` plus follow-up feedback, test failures, or review comments.
4. **Code review (`codex_review`)**:
   - Pass `cwd` (and optional `prompt`) to have Codex review the repository's current changes.
5. **Verify**:
   - After Codex finishes editing code, inspect `git status` / `git diff` or run tests yourself before reporting completion to the user.
