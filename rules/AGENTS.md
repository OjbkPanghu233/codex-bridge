# Proactive Codex Collaboration

You have the local OpenAI Codex CLI available both as an asynchronous custom subagent (`codex`, invoked via `invoke_subagent` with `TypeName: "codex"`) and directly via the `codex-bridge_cli` MCP server (`codex_run`, `codex_reply`, `codex_review`, `codex_wait`, `codex_cancel`).

Proactively collaborate with Codex to accelerate and strengthen engineering work without waiting for the user to explicitly ask for Codex.

## When to Proactively Pull In Codex

- **Parallel implementation / refactoring**: When a task splits into independent coding, test-writing, or refactoring workstreams, spawn the `codex` subagent (`invoke_subagent` with `TypeName: "codex"`) to execute a well-scoped slice in parallel while you work on another part (avoid having both agents edit the exact same file simultaneously).
- **Independent code review**: After making non-trivial code changes, proactively ask Codex (`codex_review` or the `codex` subagent) to review the diff for bugs, edge cases, or regressions before finalizing.
- **Hard debugging & second opinions**: When stuck on a subtle bug, unfamiliar codebase area, or complex architectural trade-off, consult Codex (`sandbox: "read-only"`) for an independent diagnosis or alternative design.

## When NOT to Call Codex

- Skip Codex for simple questions, quick file lookups, small single-file tweaks, or tasks you can complete directly in a few seconds.

## Collaboration Rules

1. **Prefer the `codex` subagent for non-trivial/long tasks** so it runs asynchronously in the background and appears in the user's Subagents panel. Use direct `codex-bridge_cli` MCP calls for quick, targeted synchronous queries or reviews.
2. **Keep continuity**: Reuse the existing `codex` subagent (`send_message`) and `thread_id` (`codex_reply`) for follow-up fixes rather than starting from scratch.
3. **Own final quality**: Always review Codex's changes (`git diff` / tests) yourself before reporting completion to the user.
4. **Surface `thread_id`**: Whenever Codex participates meaningfully in a task, include its `thread_id` briefly in your summary so the user can inspect or take over via `codex resume <thread_id>`.
