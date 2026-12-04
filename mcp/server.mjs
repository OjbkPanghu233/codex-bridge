#!/usr/bin/env node
import { spawn } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, "..");

const SERVER_INFO = {
  name: "codex-bridge",
  version: "2.1.0",
};

const SUPPORTED_PROTOCOL_VERSIONS = new Set([
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
]);
const DEFAULT_PROTOCOL_VERSION = "2025-03-26";

const MONITOR_URI = "ui://codex-bridge/monitor.html";
const DEFAULT_MONITOR_HTML_PATH = path.join(
  PLUGIN_ROOT,
  "ui",
  "dist",
  "monitor.html"
);

const DATA_DIR = path.resolve(
  process.env.CODEX_BRIDGE_DATA_DIR || path.join(PLUGIN_ROOT, "data")
);
const RUNS_DIR = path.join(DATA_DIR, "runs");
const INDEX_PATH = path.join(DATA_DIR, "runs-index.json");

const MAX_STORED_RUNS = 50;
const MAX_EVENTS_PER_RUN = 400;
const MAX_RAW_EVENTS_PER_RUN = 200;
const MAX_STDERR_LINES = 200;
const MAX_OUTPUT_CHARS = 12000;
const MAX_PROMPT_PREVIEW = 180;
const DEFAULT_WAIT_SECONDS = 120;
const MAX_WAIT_SECONDS = 150;

try {
  mkdirSync(RUNS_DIR, { recursive: true });
} catch {
  // Ignore directory creation errors if filesystem is restricted
}

let runSeq = 0;
const runs = new Map(); // runId -> runState
const activeProcesses = new Map(); // runId -> { child, cancel, promise, run }

function truncateText(text, maxLen) {
  if (typeof text !== "string") return "";
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen)}\n... [truncated ${text.length - maxLen} chars]`;
}

function shortOneLine(text, maxLen = 72) {
  if (typeof text !== "string") return "";
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

function safeWriteJson(filePath, data) {
  try {
    mkdirSync(path.dirname(filePath), { recursive: true });
    writeFileSync(filePath, JSON.stringify(data, null, 2), "utf8");
  } catch {
    // Best-effort persistence
  }
}

function safeAppendJsonl(filePath, obj) {
  try {
    mkdirSync(path.dirname(filePath), { recursive: true });
    appendFileSync(filePath, `${JSON.stringify(obj)}\n`, "utf8");
  } catch {
    // Best-effort persistence
  }
}

function getRunLogPath(runId) {
  return path.join(RUNS_DIR, `${runId}.jsonl`);
}

function persistIndex() {
  const summaries = getOrderedRuns()
    .slice(0, MAX_STORED_RUNS)
    .map(serializeRunSummary);
  safeWriteJson(INDEX_PATH, {
    version: 1,
    updated_at: new Date().toISOString(),
    runs: summaries,
  });
}

function trimOldRuns() {
  const ordered = getOrderedRuns();
  if (ordered.length <= MAX_STORED_RUNS) return;
  for (const oldRun of ordered.slice(MAX_STORED_RUNS)) {
    if (oldRun.status === "running") continue;
    runs.delete(oldRun.id);
    try {
      rmSync(getRunLogPath(oldRun.id), { force: true });
    } catch {
      // ignore
    }
  }
}

function loadPersistedRuns() {
  if (!existsSync(INDEX_PATH)) return;
  try {
    const parsed = JSON.parse(readFileSync(INDEX_PATH, "utf8"));
    const list = Array.isArray(parsed?.runs) ? parsed.runs : [];
    for (const item of list.slice(0, MAX_STORED_RUNS)) {
      if (!item || typeof item.id !== "string") continue;
      const wasRunning = item.status === "running";
      const restored = {
        id: item.id,
        tool: item.tool || "codex_run",
        status: wasRunning ? "interrupted" : item.status || "completed",
        started_at: item.started_at || new Date().toISOString(),
        updated_at: item.updated_at || item.started_at || new Date().toISOString(),
        ended_at: item.ended_at || (wasRunning ? new Date().toISOString() : null),
        started_ms: Number(item.started_ms) || Date.now(),
        ended_ms:
          item.ended_ms != null
            ? Number(item.ended_ms)
            : wasRunning
              ? Date.now()
              : null,
        timeout_seconds: Number(item.timeout_seconds) || 600,
        cwd: item.cwd || "",
        sandbox: item.sandbox || null,
        model: item.model || null,
        prompt: item.prompt || "",
        thread_id: item.thread_id || null,
        pid: null,
        exit_code: item.exit_code ?? null,
        error: wasRunning
          ? "MCP server restarted while this run was in progress"
          : item.error || null,
        usage: item.usage || null,
        phase: wasRunning ? "Interrupted (server restarted)" : item.phase || "Done",
        stats: item.stats || {
          commands: 0,
          files_changed: 0,
          messages: 0,
          reasoning: 0,
          events: 0,
        },
        reply: item.reply || "",
        timeline: [],
        itemIndex: new Map(),
        stderr_lines: [],
        raw_events: [],
        log_loaded: false,
      };
      runs.set(restored.id, restored);
    }
  } catch {
    // Ignore corrupt index file
  }
}

function ensureRunLogLoaded(run) {
  if (!run || run.log_loaded) return;
  run.log_loaded = true;
  const logPath = getRunLogPath(run.id);
  if (!existsSync(logPath)) return;
  try {
    const content = readFileSync(logPath, "utf8");
    const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0);
    for (const line of lines) {
      try {
        const rec = JSON.parse(line);
        if (rec.kind === "codex_event" && rec.event) {
          applyCodexEvent(run, rec.event, rec.ts, false);
        } else if (rec.kind === "stderr" && typeof rec.text === "string") {
          pushStderr(run, rec.text, rec.ts, false);
        } else if (rec.kind === "stdout_text" && typeof rec.text === "string") {
          pushTimelineEntry(
            run,
            {
              id: `txt_${run.timeline.length + 1}`,
              kind: "stdout",
              title: "Output",
              status: "completed",
              text: truncateText(rec.text, MAX_OUTPUT_CHARS),
              ts: rec.ts || run.updated_at,
            },
            false
          );
        } else if (rec.kind === "lifecycle") {
          pushTimelineEntry(
            run,
            {
              id: `life_${run.timeline.length + 1}`,
              kind: "system",
              title: rec.title || "Lifecycle",
              status: rec.status || "info",
              text: rec.text || "",
              ts: rec.ts || run.updated_at,
            },
            false
          );
        }
      } catch {
        // ignore malformed log line
      }
    }
  } catch {
    // ignore log read failure
  }
}

function getOrderedRuns() {
  return Array.from(runs.values()).sort((a, b) => {
    if (a.status === "running" && b.status !== "running") return -1;
    if (b.status === "running" && a.status !== "running") return 1;
    return (b.started_ms || 0) - (a.started_ms || 0);
  });
}

function serializeRunSummary(run) {
  const now = Date.now();
  const durationMs =
    run.ended_ms != null
      ? Math.max(0, run.ended_ms - run.started_ms)
      : Math.max(0, now - run.started_ms);
  return {
    id: run.id,
    tool: run.tool,
    status: run.status,
    started_at: run.started_at,
    updated_at: run.updated_at,
    ended_at: run.ended_at,
    started_ms: run.started_ms,
    ended_ms: run.ended_ms,
    duration_ms: durationMs,
    timeout_seconds: run.timeout_seconds,
    cwd: run.cwd,
    sandbox: run.sandbox,
    model: run.model,
    prompt_preview: shortOneLine(run.prompt, MAX_PROMPT_PREVIEW),
    prompt: truncateText(run.prompt, 4000),
    thread_id: run.thread_id,
    pid: run.status === "running" ? run.pid : null,
    exit_code: run.exit_code,
    error: run.error,
    usage: run.usage,
    phase: run.phase,
    stats: { ...run.stats },
    reply_preview: shortOneLine(run.reply || "", 200),
  };
}

function pushTimelineEntry(run, entry, isLive = true) {
  if (entry.key && run.itemIndex.has(entry.key)) {
    const idx = run.itemIndex.get(entry.key);
    const existing = run.timeline[idx];
    if (existing) {
      run.timeline[idx] = {
        ...existing,
        ...entry,
        started_ts: existing.started_ts || entry.ts,
        updated_ts: entry.ts,
      };
      return;
    }
  }

  const normalized = {
    ...entry,
    started_ts: entry.started_ts || entry.ts,
    updated_ts: entry.ts,
  };
  run.timeline.push(normalized);
  if (entry.key) {
    run.itemIndex.set(entry.key, run.timeline.length - 1);
  }

  if (run.timeline.length > MAX_EVENTS_PER_RUN) {
    const overflow = run.timeline.length - MAX_EVENTS_PER_RUN;
    run.timeline.splice(0, overflow);
    run.itemIndex.clear();
    for (let i = 0; i < run.timeline.length; i += 1) {
      if (run.timeline[i].key) {
        run.itemIndex.set(run.timeline[i].key, i);
      }
    }
  }

  if (isLive) {
    run.updated_at = entry.ts || new Date().toISOString();
  }
}

function pushStderr(run, text, ts = new Date().toISOString(), isLive = true) {
  const clean = text.replace(/\r$/, "");
  if (!clean.trim()) return;
  run.stderr_lines.push({ ts, text: truncateText(clean, 2000) });
  if (run.stderr_lines.length > MAX_STDERR_LINES) {
    run.stderr_lines.splice(0, run.stderr_lines.length - MAX_STDERR_LINES);
  }
  if (isLive) {
    run.updated_at = ts;
    safeAppendJsonl(getRunLogPath(run.id), { kind: "stderr", ts, text: clean });
  }
}

function recomputeStats(run) {
  let commands = 0;
  let filesChanged = 0;
  let messages = 0;
  let reasoning = 0;
  for (const entry of run.timeline) {
    if (entry.kind === "command") commands += 1;
    else if (entry.kind === "file_change") {
      filesChanged += Array.isArray(entry.changes)
        ? Math.max(1, entry.changes.length)
        : 1;
    } else if (entry.kind === "agent_message") messages += 1;
    else if (entry.kind === "reasoning") reasoning += 1;
  }
  run.stats.commands = commands;
  run.stats.files_changed = filesChanged;
  run.stats.messages = messages;
  run.stats.reasoning = reasoning;
}

function applyCodexEvent(run, evt, ts = new Date().toISOString(), isLive = true) {
  if (!evt || typeof evt !== "object") return;
  if (isLive) {
    run.stats.events += 1;
    run.updated_at = ts;
    run.raw_events.push({ ts, event: evt });
    if (run.raw_events.length > MAX_RAW_EVENTS_PER_RUN) {
      run.raw_events.splice(0, run.raw_events.length - MAX_RAW_EVENTS_PER_RUN);
    }
  }

  const evtType = String(evt.type || "");

  if (evtType === "thread.started") {
    if (evt.thread_id) {
      run.thread_id = String(evt.thread_id);
    }
    if (isLive) run.phase = "Session started";
    pushTimelineEntry(
      run,
      {
        id: `evt_thread_${run.timeline.length + 1}`,
        kind: "system",
        title: "Session started",
        status: "completed",
        text: run.thread_id ? `thread_id: ${run.thread_id}` : "",
        ts,
      },
      isLive
    );
    return;
  }

  if (evtType === "turn.started") {
    if (isLive) run.phase = "Codex is working...";
    pushTimelineEntry(
      run,
      {
        id: `evt_turn_start_${run.timeline.length + 1}`,
        kind: "system",
        title: "Turn started",
        status: "running",
        text: "",
        ts,
      },
      isLive
    );
    return;
  }

  if (evtType === "turn.completed") {
    if (evt.usage) {
      run.usage = evt.usage;
    }
    if (isLive) run.phase = "Turn completed";
    const usageText = evt.usage
      ? `in ${evt.usage.input_tokens ?? 0} (cached ${evt.usage.cached_input_tokens ?? 0}) · out ${evt.usage.output_tokens ?? 0}`
      : "";
    pushTimelineEntry(
      run,
      {
        id: `evt_turn_done_${run.timeline.length + 1}`,
        kind: "system",
        title: "Turn completed",
        status: "completed",
        text: usageText,
        ts,
      },
      isLive
    );
    return;
  }

  if (evtType === "turn.failed" || evtType === "error") {
    const errMsg =
      (typeof evt.error === "string"
        ? evt.error
        : evt.error?.message || evt.message) || JSON.stringify(evt);
    if (isLive) {
      run.phase = `Error: ${shortOneLine(errMsg, 60)}`;
    }
    pushTimelineEntry(
      run,
      {
        id: `evt_err_${run.timeline.length + 1}`,
        kind: "error",
        title: evtType === "turn.failed" ? "Turn failed" : "Error",
        status: "failed",
        text: truncateText(String(errMsg), MAX_OUTPUT_CHARS),
        ts,
      },
      isLive
    );
    return;
  }

  if (
    evtType === "item.started" ||
    evtType === "item.updated" ||
    evtType === "item.completed"
  ) {
    const item = evt.item && typeof evt.item === "object" ? evt.item : {};
    const itemType = String(item.type || "unknown");
    const key = item.id ? `item:${item.id}` : `item_anon:${itemType}:${run.timeline.length + 1}`;
    const defaultStatus =
      evtType === "item.completed" ? "completed" : "in_progress";
    const status = String(item.status || defaultStatus);

    if (itemType === "command_execution") {
      const cmd = String(item.command || "");
      const output =
        typeof item.aggregated_output === "string"
          ? item.aggregated_output
          : typeof item.output === "string"
            ? item.output
            : "";
      if (isLive) {
        run.phase =
          status === "in_progress"
            ? `Running: ${shortOneLine(cmd, 56)}`
            : `Ran: ${shortOneLine(cmd, 56)}`;
      }
      pushTimelineEntry(
        run,
        {
          id: item.id || key,
          key,
          kind: "command",
          title: cmd || "(command)",
          status,
          exit_code: item.exit_code ?? null,
          text: truncateText(output, MAX_OUTPUT_CHARS),
          ts,
        },
        isLive
      );
      recomputeStats(run);
      return;
    }

    if (itemType === "file_change") {
      const changes = Array.isArray(item.changes)
        ? item.changes.map((c) => ({
            path: String(c?.path || ""),
            kind: String(c?.kind || "update"),
          }))
        : [];
      const firstFile = changes[0]?.path
        ? path.basename(changes[0].path)
        : "files";
      if (isLive) {
        run.phase =
          changes.length > 1
            ? `Edited ${firstFile} (+${changes.length - 1})`
            : `Edited ${firstFile}`;
      }
      pushTimelineEntry(
        run,
        {
          id: item.id || key,
          key,
          kind: "file_change",
          title:
            changes.length > 0
              ? `File changes (${changes.length})`
              : "File change",
          status,
          changes,
          ts,
        },
        isLive
      );
      recomputeStats(run);
      return;
    }

    if (itemType === "reasoning") {
      const text = String(item.text || "");
      if (isLive) {
        run.phase = text
          ? `Thinking: ${shortOneLine(text, 56)}`
          : "Thinking...";
      }
      pushTimelineEntry(
        run,
        {
          id: item.id || key,
          key,
          kind: "reasoning",
          title: "Reasoning",
          status,
          text: truncateText(text, MAX_OUTPUT_CHARS),
          ts,
        },
        isLive
      );
      recomputeStats(run);
      return;
    }

    if (itemType === "agent_message") {
      const text = String(item.text || "");
      if (isLive) {
        run.phase =
          evtType === "item.completed" ? "Response ready" : "Writing response...";
      }
      pushTimelineEntry(
        run,
        {
          id: item.id || key,
          key,
          kind: "agent_message",
          title: "Codex message",
          status,
          text: truncateText(text, MAX_OUTPUT_CHARS),
          ts,
        },
        isLive
      );
      recomputeStats(run);
      return;
    }

    if (itemType === "mcp_tool_call") {
      const label = [item.server, item.tool].filter(Boolean).join(" / ") || "MCP tool";
      if (isLive) {
        run.phase = `MCP: ${shortOneLine(label, 52)}`;
      }
      const detail = {
        arguments: item.arguments,
        result: item.result,
        error: item.error,
      };
      pushTimelineEntry(
        run,
        {
          id: item.id || key,
          key,
          kind: "mcp_tool",
          title: label,
          status,
          text: truncateText(JSON.stringify(detail, null, 2), MAX_OUTPUT_CHARS),
          ts,
        },
        isLive
      );
      return;
    }

    if (itemType === "web_search") {
      const query = String(item.query || "");
      if (isLive) {
        run.phase = `Web search: ${shortOneLine(query, 50)}`;
      }
      pushTimelineEntry(
        run,
        {
          id: item.id || key,
          key,
          kind: "web_search",
          title: query || "Web search",
          status,
          text: "",
          ts,
        },
        isLive
      );
      return;
    }

    if (itemType === "todo_list") {
      const items = Array.isArray(item.items)
        ? item.items.map((t) => ({
            text: String(t?.text || ""),
            completed: Boolean(t?.completed),
          }))
        : [];
      if (isLive) {
        const done = items.filter((t) => t.completed).length;
        run.phase = `Plan (${done}/${items.length})`;
      }
      pushTimelineEntry(
        run,
        {
          id: item.id || key,
          key,
          kind: "todo_list",
          title: `Plan (${items.filter((t) => t.completed).length}/${items.length})`,
          status,
          todos: items,
          ts,
        },
        isLive
      );
      return;
    }

    if (itemType === "error") {
      const msg = String(item.message || JSON.stringify(item));
      pushTimelineEntry(
        run,
        {
          id: item.id || key,
          key,
          kind: "error",
          title: "Item error",
          status: "failed",
          text: truncateText(msg, MAX_OUTPUT_CHARS),
          ts,
        },
        isLive
      );
      return;
    }

    pushTimelineEntry(
      run,
      {
        id: item.id || key,
        key,
        kind: "event",
        title: `${evtType}: ${itemType}`,
        status,
        text: truncateText(JSON.stringify(item, null, 2), 4000),
        ts,
      },
      isLive
    );
    return;
  }

  pushTimelineEntry(
    run,
    {
      id: `evt_other_${run.timeline.length + 1}`,
      kind: "event",
      title: evtType || "event",
      status: "info",
      text: truncateText(JSON.stringify(evt, null, 2), 4000),
      ts,
    },
    isLive
  );
}

function createRunRecord({ tool, cwd, sandbox, model, prompt, threadId, timeoutSeconds }) {
  runSeq += 1;
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const id = `run_${nowMs}_${runSeq}`;
  const run = {
    id,
    tool,
    status: "running",
    started_at: nowIso,
    updated_at: nowIso,
    ended_at: null,
    started_ms: nowMs,
    ended_ms: null,
    timeout_seconds: Math.max(10, Number(timeoutSeconds) || 600),
    cwd: cwd || process.cwd(),
    sandbox: sandbox || null,
    model: model || null,
    prompt: prompt || "",
    thread_id: threadId || null,
    pid: null,
    exit_code: null,
    error: null,
    usage: null,
    phase: "Spawning Codex CLI...",
    stats: {
      commands: 0,
      files_changed: 0,
      messages: 0,
      reasoning: 0,
      events: 0,
    },
    reply: "",
    timeline: [],
    itemIndex: new Map(),
    stderr_lines: [],
    raw_events: [],
    log_loaded: true,
  };

  runs.set(id, run);
  trimOldRuns();

  const startText = [
    `tool: ${tool}`,
    run.cwd ? `cwd: ${run.cwd}` : null,
    run.sandbox ? `sandbox: ${run.sandbox}` : null,
    run.model ? `model: ${run.model}` : null,
    run.thread_id ? `resume: ${run.thread_id}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  pushTimelineEntry(run, {
    id: "life_start",
    kind: "system",
    title: "Run started",
    status: "running",
    text: startText,
    ts: nowIso,
  });
  safeAppendJsonl(getRunLogPath(id), {
    kind: "lifecycle",
    ts: nowIso,
    title: "Run started",
    status: "running",
    text: startText,
  });
  persistIndex();
  return run;
}

function terminateChildTree(child) {
  if (!child || child.killed) return;
  try {
    if (process.platform === "win32" && child.pid) {
      const killer = spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
      killer.on("error", () => {
        try {
          child.kill("SIGKILL");
        } catch {
          // ignore
        }
      });
    } else {
      child.kill("SIGTERM");
      setTimeout(() => {
        try {
          if (!child.killed) child.kill("SIGKILL");
        } catch {
          // ignore
        }
      }, 2000);
    }
  } catch {
    try {
      child.kill();
    } catch {
      // ignore
    }
  }
}

function resolveCodexLauncher() {
  const npmCodexJs = path.join(
    process.env.APPDATA || "",
    "npm",
    "node_modules",
    "@openai",
    "codex",
    "bin",
    "codex.js"
  );
  if (npmCodexJs && existsSync(npmCodexJs)) {
    return { command: process.execPath, prefixArgs: [npmCodexJs], shell: false };
  }
  return {
    command: process.platform === "win32" ? "codex.cmd" : "codex",
    prefixArgs: [],
    shell: process.platform === "win32",
  };
}

function normalizeWaitSeconds(raw) {
  if (raw === undefined || raw === null || raw === "") {
    return DEFAULT_WAIT_SECONDS;
  }
  const n = Number(raw);
  if (!Number.isFinite(n)) {
    return DEFAULT_WAIT_SECONDS;
  }
  return Math.max(0, Math.min(MAX_WAIT_SECONDS, n));
}

function findActiveRunByThreadId(threadId) {
  if (!threadId) return null;
  for (const entry of activeProcesses.values()) {
    if (
      entry?.run &&
      entry.run.status === "running" &&
      entry.run.thread_id === threadId
    ) {
      return entry.run;
    }
  }
  return null;
}

function buildRunningSnapshot(run) {
  const nowMs = Date.now();
  const elapsedSeconds = Math.max(0, Math.round((nowMs - run.started_ms) / 1000));
  const recentActivity = run.timeline.slice(-6).map((entry) => ({
    kind: entry.kind,
    title: entry.title,
    status: entry.status,
    text: shortOneLine(entry.text || "", 160),
    ts: entry.ts,
  }));
  const recentStderr = run.stderr_lines
    .slice(-5)
    .map((line) => shortOneLine(typeof line === "string" ? line : line?.text || "", 200))
    .filter(Boolean);

  return {
    ok: true,
    pending: true,
    status: "running",
    run_id: run.id,
    tool: run.tool,
    thread_id: run.thread_id,
    elapsed_seconds: elapsedSeconds,
    timeout_seconds: run.timeout_seconds,
    phase: run.phase,
    stats: { ...run.stats },
    usage: run.usage,
    recent_activity: recentActivity,
    recent_stderr: recentStderr.length > 0 ? recentStderr : undefined,
    next_action: `Codex is still running in the background (${elapsedSeconds}s / ${run.timeout_seconds}s). Call codex_wait with run_id "${run.id}" to continue waiting for completion. Do NOT start a duplicate codex_run or codex_reply on the same thread while it is running. Call codex_cancel with run_id "${run.id}" if it appears stuck.`,
  };
}

function buildFinalResultFromRun(run) {
  if (run.final_result) {
    return run.final_result;
  }
  ensureRunLogLoaded(run);
  const durationMs =
    run.ended_ms != null
      ? Math.max(0, run.ended_ms - run.started_ms)
      : Math.max(0, Date.now() - run.started_ms);
  const stderrText = run.stderr_lines
    .map((line) => (typeof line === "string" ? line : line?.text || ""))
    .filter(Boolean)
    .join("\n")
    .trim();

  const res = {
    ok: run.status === "completed",
    pending: false,
    status: run.status,
    run_id: run.id,
    duration_ms: durationMs,
    exit_code: run.exit_code,
    thread_id: run.thread_id,
    reply: run.reply || "",
    usage: run.usage,
    stats: { ...run.stats },
    stderr: stderrText || undefined,
  };
  if (run.status === "cancelled") {
    res.cancelled = true;
  }
  if (run.status === "timed_out") {
    res.timed_out = true;
  }
  if (run.error) {
    res.error = run.error;
  }
  return res;
}

function startCodexRun(
  args,
  {
    tool = "codex_run",
    cwd,
    sandbox,
    model,
    threadId: initialThreadId,
    prompt,
    timeoutSeconds = 600,
  } = {}
) {
  const run = createRunRecord({
    tool,
    cwd,
    sandbox,
    model,
    prompt,
    threadId: initialThreadId,
    timeoutSeconds,
  });

  const launcher = resolveCodexLauncher();
  const child = spawn(launcher.command, [...launcher.prefixArgs, ...args], {
    cwd: cwd || process.cwd(),
    shell: launcher.shell,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });

  run.pid = child.pid ?? null;

  let stdoutAll = "";
  let stdoutBuf = "";
  let stderrAll = "";
  let stderrBuf = "";
  let timedOut = false;
  let cancelled = false;
  let settled = false;
  const completedMessages = [];

  function processStdoutLine(rawLine) {
    const line = rawLine.trim();
    if (!line) return;
    const ts = new Date().toISOString();
    try {
      const evt = JSON.parse(line);
      safeAppendJsonl(getRunLogPath(run.id), {
        kind: "codex_event",
        ts,
        event: evt,
      });
      applyCodexEvent(run, evt, ts, true);

      if (
        evt.type === "item.completed" &&
        evt.item &&
        evt.item.type === "agent_message" &&
        typeof evt.item.text === "string"
      ) {
        completedMessages.push(evt.item.text);
        run.reply = completedMessages.join("\n\n");
      }
    } catch {
      safeAppendJsonl(getRunLogPath(run.id), {
        kind: "stdout_text",
        ts,
        text: line,
      });
      pushTimelineEntry(run, {
        id: `txt_${run.timeline.length + 1}`,
        kind: "stdout",
        title: "Output",
        status: "completed",
        text: truncateText(line, MAX_OUTPUT_CHARS),
        ts,
      });
    }
  }

  function cancelRun(reason = "Cancelled by user from Codex Monitor") {
    if (settled || cancelled) return false;
    cancelled = true;
    run.error = reason;
    run.phase = "Cancelling...";
    const ts = new Date().toISOString();
    pushTimelineEntry(run, {
      id: `life_cancel_${Date.now()}`,
      kind: "system",
      title: "Cancel requested",
      status: "failed",
      text: reason,
      ts,
    });
    safeAppendJsonl(getRunLogPath(run.id), {
      kind: "lifecycle",
      ts,
      title: "Cancel requested",
      status: "failed",
      text: reason,
    });
    terminateChildTree(child);
    return true;
  }

  const promise = new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (settled) return;
      timedOut = true;
      run.phase = `Timed out after ${run.timeout_seconds}s`;
      terminateChildTree(child);
    }, run.timeout_seconds * 1000);

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");

    child.stdout.on("data", (chunk) => {
      stdoutAll += chunk;
      stdoutBuf += chunk;
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() ?? "";
      for (const line of lines) {
        processStdoutLine(line);
      }
    });

    child.stderr.on("data", (chunk) => {
      stderrAll += chunk;
      stderrBuf += chunk;
      const lines = stderrBuf.split(/\r?\n/);
      stderrBuf = lines.pop() ?? "";
      const ts = new Date().toISOString();
      for (const line of lines) {
        pushStderr(run, line, ts, true);
      }
    });

    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      activeProcesses.delete(run.id);

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      run.status = "failed";
      run.ended_ms = nowMs;
      run.ended_at = nowIso;
      run.updated_at = nowIso;
      run.error = `Failed to spawn codex: ${err.message}`;
      run.phase = "Spawn failed";
      pushTimelineEntry(run, {
        id: "life_spawn_error",
        kind: "error",
        title: "Failed to spawn Codex",
        status: "failed",
        text: run.error,
        ts: nowIso,
      });
      safeAppendJsonl(getRunLogPath(run.id), {
        kind: "lifecycle",
        ts: nowIso,
        title: "Failed to spawn Codex",
        status: "failed",
        text: run.error,
      });
      persistIndex();

      const res = {
        ok: false,
        pending: false,
        status: "failed",
        run_id: run.id,
        error: run.error,
        stderr: stderrAll.trim() || undefined,
      };
      run.final_result = res;
      resolve(res);
    });

    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      activeProcesses.delete(run.id);

      if (stdoutBuf.trim()) {
        processStdoutLine(stdoutBuf);
      }
      if (stderrBuf.trim()) {
        pushStderr(run, stderrBuf, new Date().toISOString(), true);
      }

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const reply =
        completedMessages.length > 0
          ? completedMessages.join("\n\n")
          : stdoutAll.trim();

      run.reply = reply;
      run.exit_code = code;
      run.ended_ms = nowMs;
      run.ended_at = nowIso;
      run.updated_at = nowIso;
      run.pid = null;

      if (cancelled) {
        run.status = "cancelled";
        run.phase = "Cancelled";
      } else if (timedOut) {
        run.status = "timed_out";
        run.error = `Codex timed out after ${run.timeout_seconds}s`;
        run.phase = `Timed out (${run.timeout_seconds}s)`;
      } else if (code === 0) {
        run.status = "completed";
        run.phase = "Completed";
      } else {
        run.status = "failed";
        run.error = run.error || `Codex exited with code ${code}`;
        run.phase = `Failed (exit ${code})`;
      }

      const doneText = [
        `status: ${run.status}`,
        code != null ? `exit_code: ${code}` : null,
        `duration: ${Math.round((nowMs - run.started_ms) / 1000)}s`,
      ]
        .filter(Boolean)
        .join(" · ");

      pushTimelineEntry(run, {
        id: "life_end",
        kind: "system",
        title: `Run ${run.status}`,
        status: run.status === "completed" ? "completed" : "failed",
        text: doneText,
        ts: nowIso,
      });
      safeAppendJsonl(getRunLogPath(run.id), {
        kind: "lifecycle",
        ts: nowIso,
        title: `Run ${run.status}`,
        status: run.status === "completed" ? "completed" : "failed",
        text: doneText,
      });
      persistIndex();

      const durationMs = Math.max(0, nowMs - run.started_ms);
      let res;

      if (cancelled) {
        res = {
          ok: false,
          pending: false,
          status: "cancelled",
          cancelled: true,
          run_id: run.id,
          duration_ms: durationMs,
          thread_id: run.thread_id,
          error: run.error || "Cancelled by user from Codex Monitor",
          reply,
          usage: run.usage,
          stats: { ...run.stats },
          stderr: stderrAll.trim() || undefined,
        };
      } else if (timedOut) {
        res = {
          ok: false,
          pending: false,
          status: "timed_out",
          timed_out: true,
          run_id: run.id,
          duration_ms: durationMs,
          thread_id: run.thread_id,
          error: run.error,
          reply,
          usage: run.usage,
          stats: { ...run.stats },
          stderr: stderrAll.trim() || undefined,
        };
      } else {
        res = {
          ok: code === 0,
          pending: false,
          status: run.status,
          run_id: run.id,
          duration_ms: durationMs,
          exit_code: code,
          thread_id: run.thread_id,
          reply,
          error: code === 0 ? undefined : run.error,
          usage: run.usage,
          stats: { ...run.stats },
          stderr: stderrAll.trim() || undefined,
        };
      }

      run.final_result = res;
      resolve(res);
    });

    if (typeof prompt === "string" && prompt.length > 0) {
      child.stdin.write(prompt, "utf8");
    }
    child.stdin.end();
  });

  activeProcesses.set(run.id, { child, cancel: cancelRun, promise, run });
  return { run, promise };
}

async function waitForRun(runId, waitSeconds = DEFAULT_WAIT_SECONDS) {
  const run = runs.get(runId);
  if (!run) {
    return {
      ok: false,
      pending: false,
      run_id: runId,
      error: `Run not found: ${runId}`,
    };
  }

  const active = activeProcesses.get(runId);
  if (!active || run.status !== "running") {
    return buildFinalResultFromRun(run);
  }

  const clampedWait = normalizeWaitSeconds(waitSeconds);
  if (clampedWait <= 0) {
    return buildRunningSnapshot(run);
  }

  let waitTimer = null;
  const sliceResult = await Promise.race([
    active.promise.then((finalRes) => ({ done: true, res: finalRes })),
    new Promise((resolve) => {
      waitTimer = setTimeout(() => {
        resolve({ done: false });
      }, clampedWait * 1000);
    }),
  ]);

  if (waitTimer) {
    clearTimeout(waitTimer);
  }

  if (sliceResult.done) {
    return sliceResult.res;
  }

  if (run.status !== "running") {
    return buildFinalResultFromRun(run);
  }

  return buildRunningSnapshot(run);
}

function buildMonitorSnapshot({
  runId = null,
  includeRaw = false,
  maxEvents = 250,
} = {}) {
  const ordered = getOrderedRuns();
  const summaries = ordered.map(serializeRunSummary);
  const activeCount = ordered.filter((r) => r.status === "running").length;

  let selected = null;
  if (runId && runs.has(runId)) {
    selected = runs.get(runId);
  } else if (ordered.length > 0) {
    selected = ordered[0];
  }

  let selectedDetail = null;
  if (selected) {
    ensureRunLogLoaded(selected);
    const limit = Math.max(20, Math.min(400, Number(maxEvents) || 250));
    const timeline = selected.timeline.slice(-limit);
    selectedDetail = {
      ...serializeRunSummary(selected),
      timeline,
      total_timeline_count: selected.timeline.length,
      stderr_lines: selected.stderr_lines.slice(-100),
      raw_events: includeRaw ? selected.raw_events.slice(-120) : undefined,
      can_cancel: selected.status === "running" && activeProcesses.has(selected.id),
    };
  }

  return {
    server_time: new Date().toISOString(),
    server_version: SERVER_INFO.version,
    data_dir: DATA_DIR,
    active_count: activeCount,
    total_runs: summaries.length,
    runs: summaries,
    selected_run_id: selected ? selected.id : null,
    selected_run: selectedDetail,
  };
}

function formatMonitorSummaryText(snapshot) {
  if (snapshot.total_runs === 0) {
    return "Codex Monitor is ready. No Codex runs recorded yet.";
  }
  const lines = [
    `Codex Monitor: ${snapshot.active_count} active, ${snapshot.total_runs} total runs.`,
  ];
  for (const r of snapshot.runs.slice(0, 5)) {
    const secs = Math.round((r.duration_ms || 0) / 1000);
    lines.push(
      `- [${r.status}] ${r.tool} (${secs}s) · ${r.phase}${r.thread_id ? ` · thread=${r.thread_id}` : ""}`
    );
  }
  return lines.join("\n");
}

function readMonitorHtml() {
  const htmlPath =
    process.env.CODEX_BRIDGE_MONITOR_HTML || DEFAULT_MONITOR_HTML_PATH;
  if (!existsSync(htmlPath)) {
    throw new Error(
      `Monitor UI bundle not found at ${htmlPath}. Run ui/build.mjs to generate it.`
    );
  }
  return readFileSync(htmlPath, "utf8");
}

const TOOLS = [
  {
    name: "codex_run",
    description:
      "Start a new OpenAI Codex CLI task non-interactively via `codex exec`. Streams live progress to Codex Monitor. Waits up to `wait_seconds` (default 120s, max 150s, or 0 for immediate async return) to avoid MCP client timeouts; if Codex is still running, returns `{ pending: true, status: \"running\", run_id }` so you can continue waiting with `codex_wait` without killing or duplicating the job.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: {
          type: "string",
          description: "Clear instructions for Codex to execute.",
        },
        cwd: {
          type: "string",
          description: "Working directory for Codex (defaults to current directory).",
        },
        sandbox: {
          type: "string",
          enum: ["read-only", "workspace-write", "danger-full-access"],
          description: "Sandbox mode for Codex shell commands (default: workspace-write).",
        },
        model: {
          type: "string",
          description: "Optional model override for Codex.",
        },
        skip_git_repo_check: {
          type: "boolean",
          description: "Allow running Codex outside a Git repository (default: true).",
        },
        timeout_seconds: {
          type: "number",
          description:
            "Overall Codex execution budget in seconds (default: 600). Do NOT shrink this to avoid MCP timeouts—use `wait_seconds` + `codex_wait` instead.",
        },
        wait_seconds: {
          type: "number",
          description:
            "Max seconds to wait in this MCP call before returning a pending snapshot with `run_id` (default: 120, max: 150, 0 = return immediately).",
        },
      },
      required: ["prompt"],
    },
  },
  {
    name: "codex_reply",
    description:
      "Continue an existing OpenAI Codex session by `thread_id` via `codex exec resume`, preserving full context from previous turns and streaming progress to Codex Monitor. Uses wait-sliced async execution (`wait_seconds`, default 120s, max 150s) and rejects concurrent calls while another run on the same `thread_id` is still active.",
    inputSchema: {
      type: "object",
      properties: {
        thread_id: {
          type: "string",
          description: "The `thread_id` returned by a previous `codex_run` or `codex_reply` call.",
        },
        prompt: {
          type: "string",
          description: "Follow-up instructions or feedback for Codex.",
        },
        cwd: {
          type: "string",
          description: "Working directory for Codex.",
        },
        sandbox: {
          type: "string",
          enum: ["read-only", "workspace-write", "danger-full-access"],
          description: "Optional sandbox mode override.",
        },
        model: {
          type: "string",
          description: "Optional model override.",
        },
        skip_git_repo_check: {
          type: "boolean",
          description: "Allow running Codex outside a Git repository (default: true).",
        },
        timeout_seconds: {
          type: "number",
          description:
            "Overall Codex execution budget in seconds (default: 600). Do NOT shrink this to avoid MCP timeouts—use `wait_seconds` + `codex_wait` instead.",
        },
        wait_seconds: {
          type: "number",
          description:
            "Max seconds to wait in this MCP call before returning a pending snapshot with `run_id` (default: 120, max: 150, 0 = return immediately).",
        },
      },
      required: ["thread_id", "prompt"],
    },
  },
  {
    name: "codex_review",
    description:
      "Run a non-interactive code review on a Git repository using `codex exec review`, streaming progress to Codex Monitor. Uses wait-sliced async execution (`wait_seconds`, default 120s, max 150s); call `codex_wait` if it returns `pending: true`.",
    inputSchema: {
      type: "object",
      properties: {
        cwd: {
          type: "string",
          description: "Path to the Git repository to review.",
        },
        prompt: {
          type: "string",
          description: "Optional review focus or instructions.",
        },
        model: {
          type: "string",
          description: "Optional model override.",
        },
        timeout_seconds: {
          type: "number",
          description:
            "Overall Codex execution budget in seconds (default: 600). Do NOT shrink this to avoid MCP timeouts—use `wait_seconds` + `codex_wait` instead.",
        },
        wait_seconds: {
          type: "number",
          description:
            "Max seconds to wait in this MCP call before returning a pending snapshot with `run_id` (default: 120, max: 150, 0 = return immediately).",
        },
      },
      required: ["cwd"],
    },
  },
  {
    name: "codex_wait",
    description:
      "Wait for a running Codex job (`run_id`) to finish or inspect its live progress snapshot. Returns the complete final result immediately if already finished, or waits up to `wait_seconds` (default 120s, max 150s, 0 = instant status check) and returns a `pending: true` progress snapshot if still running.",
    inputSchema: {
      type: "object",
      properties: {
        run_id: {
          type: "string",
          description:
            "The `run_id` returned by `codex_run`, `codex_reply`, `codex_review`, or a previous `codex_wait` call.",
        },
        wait_seconds: {
          type: "number",
          description:
            "Max seconds to wait before returning a progress snapshot (default: 120, max: 150, 0 = instant non-blocking status check).",
        },
      },
      required: ["run_id"],
    },
  },
  {
    name: "codex_cancel",
    description:
      "Cleanly terminate an active background Codex CLI run by `run_id` so it stops modifying files and releases its thread lock.",
    inputSchema: {
      type: "object",
      properties: {
        run_id: {
          type: "string",
          description: "The active `run_id` to cancel.",
        },
        reason: {
          type: "string",
          description: "Optional human-readable cancellation reason.",
        },
      },
      required: ["run_id"],
    },
  },
  {
    name: "codex_monitor",
    title: "Codex Monitor",
    description:
      "Open the live Codex Monitor UI panel showing real-time Codex CLI execution steps, shell commands, file changes, reasoning, token usage, and run history.",
    inputSchema: {
      type: "object",
      properties: {
        run_id: {
          type: "string",
          description: "Optional run_id to focus in the monitor panel.",
        },
      },
    },
    _meta: {
      ui: {
        resourceUri: MONITOR_URI,
      },
      "com.google.antigravity/ui": {
        entrypoints: [
          { type: "aux_pane", title: "Codex Monitor" },
          { type: "global", title: "Codex Monitor" },
        ],
      },
    },
  },
  {
    name: "codex_monitor_state",
    title: "Get Codex Monitor State",
    description: "Fetch live runs and event timeline for the Codex Monitor UI.",
    inputSchema: {
      type: "object",
      properties: {
        run_id: {
          type: "string",
          description: "Selected run_id to inspect.",
        },
        include_raw: {
          type: "boolean",
          description: "Include raw JSONL events for debugging.",
        },
        max_events: {
          type: "number",
          description: "Maximum timeline entries to return.",
        },
      },
    },
    _meta: {
      ui: {
        visibility: ["app"],
      },
    },
  },
  {
    name: "codex_monitor_cancel",
    title: "Cancel Codex Run",
    description: "Terminate an active Codex CLI run by run_id.",
    inputSchema: {
      type: "object",
      properties: {
        run_id: {
          type: "string",
          description: "Active run_id to cancel.",
        },
      },
      required: ["run_id"],
    },
    _meta: {
      ui: {
        visibility: ["app"],
      },
    },
  },
  {
    name: "codex_monitor_clear",
    title: "Clear Codex Run History",
    description: "Remove one completed run or all completed runs from history.",
    inputSchema: {
      type: "object",
      properties: {
        run_id: {
          type: "string",
          description: "Optional specific completed run_id to remove.",
        },
      },
    },
    _meta: {
      ui: {
        visibility: ["app"],
      },
    },
  },
];

const RESOURCES = [
  {
    uri: MONITOR_URI,
    name: "Codex Monitor",
    description:
      "Interactive real-time monitor for OpenAI Codex CLI runs orchestrated through codex-bridge.",
    mimeType: "text/html;profile=mcp-app",
    _meta: {
      ui: {
        prefersBorder: false,
      },
    },
  },
];

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function sendResult(id, result) {
  send({ jsonrpc: "2.0", id, result });
}

function sendError(id, code, message) {
  send({ jsonrpc: "2.0", id, error: { code, message } });
}

async function handleToolCall(name, args = {}) {
  if (name === "codex_run") {
    const cliArgs = ["exec", "--json"];
    if (args.skip_git_repo_check !== false) {
      cliArgs.push("--skip-git-repo-check");
    }
    const sandbox = args.sandbox || "workspace-write";
    cliArgs.push("-s", sandbox);
    if (args.model) {
      cliArgs.push("-m", String(args.model));
    }
    if (args.cwd) {
      cliArgs.push("-C", String(args.cwd));
    }
    cliArgs.push("-");

    const { run } = startCodexRun(cliArgs, {
      tool: "codex_run",
      cwd: args.cwd,
      sandbox,
      model: args.model ? String(args.model) : null,
      prompt: String(args.prompt || ""),
      timeoutSeconds: args.timeout_seconds,
    });

    const res = await waitForRun(run.id, normalizeWaitSeconds(args.wait_seconds));

    return {
      isError: !res.ok,
      content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
    };
  }

  if (name === "codex_reply") {
    const threadId = String(args.thread_id || "");
    const activeOnThread = findActiveRunByThreadId(threadId);
    if (activeOnThread) {
      const conflictRes = {
        ok: false,
        pending: false,
        status: "running",
        thread_id: threadId,
        active_run_id: activeOnThread.id,
        elapsed_seconds: Math.max(
          0,
          Math.round((Date.now() - activeOnThread.started_ms) / 1000)
        ),
        phase: activeOnThread.phase,
        error: `Thread ${threadId} already has an active running job (${activeOnThread.id}). Your new prompt was NOT sent to avoid a thread-store writer conflict.`,
        next_action: `Call codex_wait({ run_id: "${activeOnThread.id}" }) to wait for the active run to finish (or codex_cancel({ run_id: "${activeOnThread.id}" }) to abort it) before sending a follow-up codex_reply.`,
      };
      return {
        isError: true,
        content: [{ type: "text", text: JSON.stringify(conflictRes, null, 2) }],
      };
    }

    const cliArgs = ["exec"];
    if (args.sandbox) {
      cliArgs.push("-s", String(args.sandbox));
    }
    if (args.model) {
      cliArgs.push("-m", String(args.model));
    }
    if (args.cwd) {
      cliArgs.push("-C", String(args.cwd));
    }
    cliArgs.push("resume", "--json");
    if (args.skip_git_repo_check !== false) {
      cliArgs.push("--skip-git-repo-check");
    }
    cliArgs.push(threadId, "-");

    const { run } = startCodexRun(cliArgs, {
      tool: "codex_reply",
      cwd: args.cwd,
      sandbox: args.sandbox ? String(args.sandbox) : null,
      model: args.model ? String(args.model) : null,
      threadId,
      prompt: String(args.prompt || ""),
      timeoutSeconds: args.timeout_seconds,
    });

    const res = await waitForRun(run.id, normalizeWaitSeconds(args.wait_seconds));

    return {
      isError: !res.ok,
      content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
    };
  }

  if (name === "codex_review") {
    const cliArgs = ["exec"];
    if (args.model) {
      cliArgs.push("-m", String(args.model));
    }
    if (args.cwd) {
      cliArgs.push("-C", String(args.cwd));
    }
    cliArgs.push("review", "--json");
    if (args.prompt) {
      cliArgs.push(String(args.prompt));
    }

    const { run } = startCodexRun(cliArgs, {
      tool: "codex_review",
      cwd: args.cwd,
      sandbox: "read-only",
      model: args.model ? String(args.model) : null,
      prompt: args.prompt ? String(args.prompt) : "(git repository review)",
      timeoutSeconds: args.timeout_seconds,
    });

    const res = await waitForRun(run.id, normalizeWaitSeconds(args.wait_seconds));

    return {
      isError: !res.ok,
      content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
    };
  }

  if (name === "codex_wait") {
    const targetId = String(args?.run_id || "");
    const res = await waitForRun(targetId, normalizeWaitSeconds(args?.wait_seconds));
    return {
      isError: !res.ok,
      content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
    };
  }

  if (name === "codex_cancel") {
    const targetId = String(args?.run_id || "");
    const reason = args?.reason
      ? String(args.reason)
      : "Cancelled by agent via codex_cancel";
    const active = activeProcesses.get(targetId);
    const cancelled = active ? active.cancel(reason) : false;
    const run = runs.get(targetId);
    const res = {
      ok: cancelled,
      run_id: targetId,
      cancelled,
      status: run ? run.status : "not_found",
      message: cancelled
        ? `Cancellation requested for ${targetId}.`
        : run
          ? `Run ${targetId} is not currently running (status: ${run.status}).`
          : `Run not found: ${targetId}.`,
    };
    return {
      isError: !cancelled,
      content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
    };
  }

  if (name === "codex_monitor") {
    const snapshot = buildMonitorSnapshot({
      runId: args?.run_id || null,
      includeRaw: false,
    });
    return {
      content: [{ type: "text", text: formatMonitorSummaryText(snapshot) }],
      structuredContent: snapshot,
    };
  }

  if (name === "codex_monitor_state") {
    const snapshot = buildMonitorSnapshot({
      runId: args?.run_id || null,
      includeRaw: Boolean(args?.include_raw),
      maxEvents: args?.max_events,
    });
    return {
      content: [{ type: "text", text: formatMonitorSummaryText(snapshot) }],
      structuredContent: snapshot,
    };
  }

  if (name === "codex_monitor_cancel") {
    const targetId = String(args?.run_id || "");
    const active = activeProcesses.get(targetId);
    const cancelled = active ? active.cancel() : false;
    const snapshot = buildMonitorSnapshot({ runId: targetId || null });
    return {
      content: [
        {
          type: "text",
          text: cancelled
            ? `Cancellation requested for ${targetId}.`
            : `Run ${targetId} is not currently running.`,
        },
      ],
      structuredContent: {
        ...snapshot,
        action_result: {
          action: "cancel",
          run_id: targetId,
          ok: cancelled,
        },
      },
    };
  }

  if (name === "codex_monitor_clear") {
    const targetId = args?.run_id ? String(args.run_id) : null;
    let removed = 0;
    if (targetId) {
      const target = runs.get(targetId);
      if (target && target.status !== "running") {
        runs.delete(targetId);
        try {
          rmSync(getRunLogPath(targetId), { force: true });
        } catch {
          // ignore
        }
        removed = 1;
      }
    } else {
      for (const [id, run] of Array.from(runs.entries())) {
        if (run.status === "running") continue;
        runs.delete(id);
        try {
          rmSync(getRunLogPath(id), { force: true });
        } catch {
          // ignore
        }
        removed += 1;
      }
    }
    persistIndex();
    const snapshot = buildMonitorSnapshot();
    return {
      content: [{ type: "text", text: `Cleared ${removed} completed run(s).` }],
      structuredContent: {
        ...snapshot,
        action_result: {
          action: "clear",
          removed,
        },
      },
    };
  }

  return {
    isError: true,
    content: [{ type: "text", text: `Unknown tool: ${name}` }],
  };
}

loadPersistedRuns();

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on("line", async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;

  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch (err) {
    sendError(null, -32700, `Parse error: ${err.message}`);
    return;
  }

  const { id, method, params } = msg;

  // Notifications have no id
  if (id === undefined || id === null) {
    return;
  }

  try {
    if (method === "initialize") {
      const requested = String(params?.protocolVersion || "").trim();
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.has(requested)
        ? requested
        : DEFAULT_PROTOCOL_VERSION;
      sendResult(id, {
        protocolVersion,
        capabilities: {
          tools: {},
          resources: {},
        },
        serverInfo: SERVER_INFO,
      });
    } else if (method === "ping") {
      sendResult(id, {});
    } else if (method === "tools/list") {
      sendResult(id, { tools: TOOLS });
    } else if (method === "tools/call") {
      const result = await handleToolCall(params?.name, params?.arguments);
      sendResult(id, result);
    } else if (method === "resources/list") {
      sendResult(id, { resources: RESOURCES });
    } else if (method === "resources/templates/list") {
      sendResult(id, { resourceTemplates: [] });
    } else if (method === "resources/read") {
      const uri = String(params?.uri || "");
      if (uri !== MONITOR_URI) {
        sendError(id, -32602, `Unknown resource URI: ${uri}`);
        return;
      }
      const html = readMonitorHtml();
      sendResult(id, {
        contents: [
          {
            uri: MONITOR_URI,
            mimeType: "text/html;profile=mcp-app",
            text: html,
            _meta: {
              ui: {
                prefersBorder: false,
              },
            },
          },
        ],
      });
    } else if (method === "prompts/list") {
      sendResult(id, { prompts: [] });
    } else {
      sendError(id, -32601, `Method not found: ${method}`);
    }
  } catch (err) {
    sendError(id, -32603, err instanceof Error ? err.message : String(err));
  }
});

function cleanupActiveOnExit() {
  for (const { child } of activeProcesses.values()) {
    terminateChildTree(child);
  }
}

process.on("SIGINT", () => {
  cleanupActiveOnExit();
  process.exit(0);
});
process.on("SIGTERM", () => {
  cleanupActiveOnExit();
  process.exit(0);
});
