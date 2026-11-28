import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";
import { z } from "zod";

/* =====================================================================
 * Codex Monitor v3
 *
 * Design principles (fixes for v2 issues):
 *  - The DOM shell is mounted ONCE. Polls never wipe `innerHTML` of the
 *    whole app; each region is patched only when its HTML actually changes.
 *  - Timeline / logs / raw lists use keyed reconciliation: unchanged items
 *    are never touched, so expansion state, text selection, inner scroll
 *    and in-flight clicks survive live updates.
 *  - Expand/collapse state lives in JS state (not <details>), so it is
 *    preserved even when an item is re-rendered.
 *  - Each tab owns its own scroll container. "Follow latest" only sticks
 *    while the user is at the bottom; scrolling up pauses it and shows a
 *    "N new events" jump button.
 *  - List children are `flex: none`, fixing the card overlap/clipping bug.
 *  - Inline (chat) embedding gets a fixed height so internal scrolling works
 *    instead of fighting the host auto-resize.
 * ===================================================================== */

const app = new App({ name: "Codex Monitor", version: "3.0.0" }, {});

/* ------------------------------ Icons ------------------------------ */
const svg = (paths, cls = "icon") =>
  `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

const P = {
  terminal: '<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>',
  message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  sparkle: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 16l.7 1.8 1.8.7-1.8.7L19 21l-.7-1.8-1.8-.7 1.8-.7z"/>',
  plug: '<path d="M9 2v5M15 2v5"/><path d="M6 7h12v4a6 6 0 0 1-12 0z"/><path d="M12 17v5"/>',
  globe: '<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
  list: '<path d="M10 6h10M10 12h10M10 18h10"/><path d="M3 6l1.5 1.5L7 5M3 12l1.5 1.5L7 11M3 18l1.5 1.5L7 17"/>',
  alert: '<path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
  dot: '<circle cx="12" cy="12" r="6" fill="currentColor" stroke="none"/>',
  code: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  checkCircle: '<circle cx="12" cy="12" r="10"/><polyline points="16 9 10.5 15 8 12.5"/>',
  xCircle: '<circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  ban: '<circle cx="12" cy="12" r="10"/><line x1="4.9" y1="4.9" x2="19.1" y2="19.1"/>',
  loader: '<path d="M21 12a9 9 0 1 1-6.22-8.56"/>',
  chevron: '<polyline points="9 18 15 12 9 6"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  refresh: '<path d="M21 12a9 9 0 0 1-15.5 6.2L3 16"/><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"/><polyline points="21 3 21 8 16 8"/><polyline points="3 21 3 16 8 16"/>',
  pause: '<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>',
  play: '<polygon points="7 4 20 12 7 20 7 4"/>',
  trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  search: '<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
  menu: '<line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/>',
  arrowDown: '<line x1="12" y1="5" x2="12" y2="19"/><polyline points="19 12 12 19 5 12"/>',
  external: '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>',
  expand: '<polyline points="7 15 12 20 17 15"/><polyline points="7 9 12 4 17 9"/>',
  collapse: '<polyline points="7 20 12 15 17 20"/><polyline points="7 4 12 9 17 4"/>',
  folder: '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>',
  hash: '<line x1="4" y1="9" x2="20" y2="9"/><line x1="4" y1="15" x2="20" y2="15"/><line x1="10" y1="3" x2="8" y2="21"/><line x1="16" y1="3" x2="14" y2="21"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  zap: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
  inbox: '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  minimize: '<polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/>',
  maximize: '<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/>',
  logo: '<path d="M8 8l-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14"/>',
};
const ic = (name, cls) => svg(P[name] || P.dot, cls);

/* ------------------------------ Labels ------------------------------ */
const STATUS = {
  running: { label: "运行中", icon: "loader" },
  completed: { label: "已完成", icon: "checkCircle" },
  failed: { label: "失败", icon: "xCircle" },
  timed_out: { label: "超时", icon: "clock" },
  cancelled: { label: "已取消", icon: "ban" },
  interrupted: { label: "已中断", icon: "alert" },
};
const statusInfo = (s) => STATUS[s] || { label: String(s || "未知"), icon: "dot" };
const statusIcon = (s, cls = "status-ico") => {
  const info = statusInfo(s);
  return svg(P[info.icon], `${cls}${s === "running" ? " spin" : ""}`);
};

const KIND = {
  command: { label: "命令", icon: "terminal" },
  file_change: { label: "文件", icon: "file" },
  agent_message: { label: "回复", icon: "message" },
  reasoning: { label: "思考", icon: "sparkle" },
  mcp_tool: { label: "MCP", icon: "plug" },
  web_search: { label: "搜索", icon: "globe" },
  todo_list: { label: "计划", icon: "list" },
  error: { label: "错误", icon: "alert" },
  system: { label: "系统", icon: "dot" },
  stdout: { label: "输出", icon: "terminal" },
  event: { label: "事件", icon: "code" },
};

const TOOL_LABEL = {
  codex_run: "run",
  codex_reply: "reply",
  codex_review: "review",
};

const FILTERS = [
  { id: "all", label: "全部" },
  { id: "agent_message", label: "回复" },
  { id: "command", label: "命令" },
  { id: "file_change", label: "文件" },
  { id: "reasoning", label: "思考" },
  { id: "error", label: "错误" },
];

const TABS = [
  { id: "activity", label: "活动" },
  { id: "response", label: "回复" },
  { id: "files", label: "文件" },
  { id: "logs", label: "日志" },
  { id: "raw", label: "原始事件" },
];

/* ------------------------------ Utils ------------------------------ */
function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatDuration(ms) {
  const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  if (m > 0) return `${m}m ${String(s).padStart(2, "0")}s`;
  return `${s}s`;
}

function clock(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString([], { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function relTime(iso) {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const diff = Math.max(0, Date.now() - t) / 1000;
  if (diff < 45) return "刚刚";
  if (diff < 3600) return `${Math.round(diff / 60)} 分钟前`;
  if (diff < 86400) return `${Math.round(diff / 3600)} 小时前`;
  const d = new Date(t);
  return `${d.getMonth() + 1}/${d.getDate()} ${clock(iso).slice(0, 5)}`;
}

function compactNum(n) {
  const v = Number(n) || 0;
  if (v >= 1e6) return `${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(v >= 1e4 ? 0 : 1)}k`;
  return String(v);
}

function hash(str) {
  let h = 5381;
  const s = String(str);
  for (let i = 0; i < s.length; i += 1) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

function shortText(text, max = 120) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function lineCount(text) {
  if (!text) return 0;
  return String(text).replace(/\n+$/, "").split(/\r?\n/).length;
}

function splitPath(p) {
  const s = String(p || "");
  const idx = Math.max(s.lastIndexOf("/"), s.lastIndexOf("\\"));
  return idx >= 0 ? { dir: s.slice(0, idx + 1), name: s.slice(idx + 1) } : { dir: "", name: s };
}

function toFileUri(filePath, cwd) {
  if (!filePath) return null;
  let full = String(filePath).trim().replace(/:\d+(:\d+)?$/, "").replace(/#L\d+.*$/, "");
  const absWin = /^[a-zA-Z]:[\\/]/.test(full);
  const absUnix = full.startsWith("/");
  if (!absWin && !absUnix && cwd) full = `${String(cwd).replace(/[\\/]+$/, "")}/${full}`;
  const norm = full.replace(/\\/g, "/");
  const enc = (p) => p.split("/").map((seg, i) => (i === 0 && /^[a-zA-Z]:$/.test(seg) ? seg : encodeURIComponent(seg))).join("/");
  if (/^[a-zA-Z]:\//.test(norm)) return `file:///${enc(norm)}`;
  if (norm.startsWith("/")) return `file://${enc(norm)}`;
  return null;
}

const isLiveStatus = (s) => s === "in_progress" || s === "running";

function setHTML(el, html) {
  if (!el) return false;
  if (el.__html === html) return false;
  el.innerHTML = html;
  el.__html = html;
  return true;
}

function distanceToBottom(el) {
  return el.scrollHeight - el.scrollTop - el.clientHeight;
}

/* ------------------------------ Markdown (safe subset) ------------------------------ */
function mdInline(src) {
  const codes = [];
  let s = String(src).replace(/`([^`\n]+)`/g, (_, c) => {
    codes.push(c);
    return `\u0000${codes.length - 1}\u0000`;
  });
  s = esc(s);
  s = s.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_, text, href) => {
    if (/^https?:\/\//i.test(href)) {
      return `<a data-action="open-link" data-href="${href}" title="${href}">${text}</a>`;
    }
    return `<a data-action="open-file" data-path="${href}" title="${href}">${text}</a>`;
  });
  s = s
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, "$1<em>$2</em>");
  s = s.replace(/\u0000(\d+)\u0000/g, (_, n) => `<code>${esc(codes[Number(n)])}</code>`);
  return s;
}

function codeBlockHTML(code, { label = "", attrs = "" } = {}) {
  return `<div class="code"><div class="code-tools">${label ? `<span class="tag">${esc(label)}</span>` : ""}<button class="btn btn-xs btn-icon" data-action="copy-pre" title="复制">${ic("copy", "icon icon-sm")}</button></div><pre ${attrs}>${esc(code)}</pre></div>`;
}

function renderMarkdown(src) {
  const lines = String(src || "").replace(/\r\n?/g, "\n").split("\n");
  let html = "";
  let para = [];
  const flush = () => {
    if (para.length) {
      html += `<p>${mdInline(para.join("\n")).replace(/\n/g, "<br>")}</p>`;
      para = [];
    }
  };
  const listRe = /^\s*([-*+]|\d+[.)])\s+(.*)$/;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const fence = line.match(/^\s*(```+|~~~+)\s*([\w+#.-]*)/);
    if (fence) {
      flush();
      const buf = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) {
        buf.push(lines[i]);
        i += 1;
      }
      i += 1;
      html += codeBlockHTML(buf.join("\n"), { label: fence[2] });
      continue;
    }
    if (!line.trim()) {
      flush();
      i += 1;
      continue;
    }
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      flush();
      const lv = Math.min(4, h[1].length);
      html += `<h${lv}>${mdInline(h[2])}</h${lv}>`;
      i += 1;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush();
      html += "<hr>";
      i += 1;
      continue;
    }
    if (/^\s*>/.test(line)) {
      flush();
      const buf = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        buf.push(lines[i].replace(/^\s*>\s?/, ""));
        i += 1;
      }
      html += `<blockquote>${mdInline(buf.join("\n")).replace(/\n/g, "<br>")}</blockquote>`;
      continue;
    }
    const li = line.match(listRe);
    if (li) {
      flush();
      const ordered = /\d/.test(li[1]);
      const items = [];
      while (i < lines.length) {
        const m = lines[i].match(listRe);
        if (m && /\d/.test(m[1]) === ordered) {
          items.push(m[2]);
          i += 1;
        } else if (items.length && /^\s{2,}\S/.test(lines[i])) {
          items[items.length - 1] += `\n${lines[i].trim()}`;
          i += 1;
        } else break;
      }
      const tag = ordered ? "ol" : "ul";
      html += `<${tag}>${items.map((t) => `<li>${mdInline(t).replace(/\n/g, "<br>")}</li>`).join("")}</${tag}>`;
      continue;
    }
    para.push(line);
    i += 1;
  }
  flush();
  return html;
}

/* ------------------------------ State ------------------------------ */
const S = {
  connected: false,
  runs: [],
  activeCount: 0,
  serverVersion: "",
  selectedRunId: null,
  pendingRunId: null, // run requested via tool input that may not exist in snapshots yet
  pendingPolls: 0,
  details: new Map(), // runId -> detail (cache, so switching back is instant)
  entries: new Map(), // key -> timeline entry for the rendered run
  tab: "activity",
  filter: "all",
  evQuery: "",
  runQuery: "",
  runFilter: "all",
  autoPoll: true,
  polling: false,
  pollSeq: 0,
  appliedSeq: 0,
  lastError: null,
  lastOkAt: 0,
  expanded: new Map(), // `${runId}::${key}` -> boolean
  rawOpen: new Set(),
  promptOpen: false,
  headCompact: null, // null = auto (compact when the frame is short)
  confirmCancel: null,
  confirmClear: false,
  stick: { activity: true, logs: true, raw: false, response: false, files: false },
  scrollMem: {},
  unseen: 0,
  drawer: false,
  renderedRunId: null,
};
let confirmTimer = null;
let clearTimer = null;
let toastTimer = null;

/* ------------------------------ Shell ------------------------------ */
const root = document.getElementById("root");
const R = {}; // element refs

function mountShell() {
  root.innerHTML = `
    <header class="topbar">
      <button class="btn btn-ghost btn-icon only-narrow" data-action="toggle-drawer" title="运行列表">${ic("menu")}</button>
      <div class="brand">
        <div class="brand-logo">${ic("logo", "icon")}</div>
        <div class="brand-text">
          <span class="brand-title">Codex Monitor</span>
          <span class="brand-sub" data-ref="brandSub">实时监控 Codex CLI 任务</span>
        </div>
      </div>
      <span class="live-chip" data-ref="liveChip"></span>
      <div class="topbar-spacer"></div>
      <div class="topbar-actions">
        <button class="btn btn-ghost" data-action="toggle-poll" data-ref="pollBtn"></button>
        <button class="btn btn-ghost btn-icon" data-action="refresh" data-ref="refreshBtn" title="立即刷新">${ic("refresh")}</button>
        <button class="btn btn-ghost" data-action="clear-history" data-ref="clearBtn" title="清除所有已结束的运行">${ic("trash")}<span class="btn-label">清除</span></button>
      </div>
    </header>

    <div class="body">
      <div class="scrim" data-action="close-drawer"></div>
      <aside class="sidebar">
        <div class="sidebar-head">
          <div class="sidebar-title-row">
            <span class="section-label" data-ref="runsLabel">运行</span>
          </div>
          <label class="search">${ic("search")}<input type="search" placeholder="搜索任务…" data-ref="runSearch" spellcheck="false" /></label>
          <div class="seg" data-ref="runSeg"></div>
        </div>
        <div class="run-list" data-ref="runList" role="listbox" tabindex="0" aria-label="运行列表"></div>
        <div class="sidebar-foot" data-ref="foot"></div>
      </aside>

      <main class="main">
        <div class="toast" data-ref="toast"></div>
        <div class="empty" data-ref="mainEmpty" hidden>
          <div class="empty-ico">${ic("zap", "icon-lg")}</div>
          <div class="empty-title">还没有 Codex 运行记录</div>
          <div class="empty-hint">让 Antigravity 通过 <code>codex_run</code>、<code>codex_reply</code> 或 <code>codex_review</code> 委派任务，执行步骤、命令、文件改动和 Token 用量会实时显示在这里。</div>
        </div>

        <section class="detail" data-ref="detail" hidden>
          <header class="run-head" data-ref="head">
            <div class="run-head-top">
              <div class="run-head-main">
                <div class="chips" data-ref="chips"></div>
                <div data-ref="prompt"></div>
              </div>
              <div class="run-actions" data-ref="actions"></div>
            </div>
            <div class="phase-row" data-ref="phase"></div>
            <div data-ref="error"></div>
            <div class="stats" data-ref="stats"></div>
            <div class="meta-row" data-ref="meta"></div>
          </header>

          <nav class="tabbar" role="tablist">
            ${TABS.map((t) => `<button class="tab" role="tab" data-action="set-tab" data-tab="${t.id}">${t.label}<span class="count" data-count="${t.id}" hidden></span></button>`).join("")}
          </nav>

          <div class="toolbar" data-ref="toolbar">
            <div class="filters">
              ${FILTERS.map((f) => `<button class="pill" data-action="set-filter" data-filter="${f.id}">${f.label}<span class="n" data-fcount="${f.id}"></span></button>`).join("")}
            </div>
            <label class="search">${ic("search")}<input type="search" placeholder="筛选事件…  ( / )" data-ref="evSearch" spellcheck="false" /></label>
            <div class="tool-actions">
              <button class="btn btn-ghost btn-icon btn-xs" data-action="expand-all" title="全部展开">${ic("expand", "icon icon-sm")}</button>
              <button class="btn btn-ghost btn-icon btn-xs" data-action="collapse-all" title="全部折叠">${ic("collapse", "icon icon-sm")}</button>
            </div>
          </div>

          <div class="stream-wrap">
            <div class="stream pane" role="tabpanel" data-pane="activity">
              <div data-ref="evNote"></div>
              <div class="list" data-ref="evList"></div>
              <div data-ref="evEmpty"></div>
            </div>
            <div class="stream pane" role="tabpanel" data-pane="response"><div data-ref="respBody"></div></div>
            <div class="stream pane" role="tabpanel" data-pane="files"><div data-ref="filesBody"></div></div>
            <div class="stream pane" role="tabpanel" data-pane="logs">
              <div class="list" data-ref="logList"></div>
              <div data-ref="logEmpty"></div>
            </div>
            <div class="stream pane" role="tabpanel" data-pane="raw">
              <div class="list" data-ref="rawList"></div>
              <div data-ref="rawEmpty"></div>
            </div>
            <button class="jump" data-action="jump" data-ref="jump">${ic("arrowDown")}<span data-ref="jumpText">回到最新</span></button>
          </div>
        </section>
      </main>
    </div>
  `;
  root.querySelectorAll("[data-ref]").forEach((el) => {
    R[el.dataset.ref] = el;
  });
  R.panes = {};
  root.querySelectorAll("[data-pane]").forEach((el) => {
    R.panes[el.dataset.pane] = el;
  });
  R.tabs = {};
  root.querySelectorAll(".tab[data-tab]").forEach((el) => {
    R.tabs[el.dataset.tab] = el;
  });

  // Scroll tracking for follow-latest behaviour.
  for (const [name, pane] of Object.entries(R.panes)) {
    pane.addEventListener(
      "scroll",
      () => {
        if (name !== S.tab) return;
        const atBottom = distanceToBottom(pane) < 48;
        if (name === "activity" || name === "logs") {
          S.stick[name] = atBottom;
          if (atBottom && name === "activity") S.unseen = 0;
          updateJump();
        }
      },
      { passive: true }
    );
  }

  R.runSearch.addEventListener("input", () => {
    S.runQuery = R.runSearch.value.trim().toLowerCase();
    renderRunList();
  });
  R.evSearch.addEventListener("input", () => {
    S.evQuery = R.evSearch.value.trim().toLowerCase();
    applyEventFilter();
  });

  renderTabs();
  renderFilters();
}

/* ------------------------------ Selectors ------------------------------ */
const selectedSummary = () => S.runs.find((r) => r.id === S.selectedRunId) || null;
const selectedDetail = () => (S.selectedRunId ? S.details.get(S.selectedRunId) || null : null);

function currentRun() {
  const summary = selectedSummary();
  const detail = selectedDetail();
  if (detail && summary) {
    // Summary is fresher for status/phase; detail carries timeline.
    return { ...detail, ...summary, timeline: detail.timeline, stderr_lines: detail.stderr_lines, raw_events: detail.raw_events, can_cancel: detail.can_cancel, total_timeline_count: detail.total_timeline_count, __hasDetail: true };
  }
  if (detail) return { ...detail, __hasDetail: true };
  if (summary) return { ...summary, __hasDetail: false };
  return null;
}

/* ------------------------------ Render: top + sidebar ------------------------------ */
function renderTopbar() {
  const n = S.activeCount;
  setHTML(R.liveChip, `<span class="dot ${n > 0 ? "is-live" : ""}"></span>${n > 0 ? `${n} 个运行中` : "空闲"}`);
  R.liveChip.classList.toggle("is-active", n > 0);

  setHTML(R.pollBtn, S.autoPoll ? `${ic("pause")}<span class="btn-label">实时</span>` : `${ic("play")}<span class="btn-label">已暂停</span>`);
  R.pollBtn.classList.toggle("btn-on", S.autoPoll);
  R.pollBtn.title = S.autoPoll ? "暂停实时刷新" : "恢复实时刷新";

  const svgEl = R.refreshBtn.querySelector("svg");
  if (svgEl) svgEl.classList.toggle("spin", S.polling);

  const finished = S.runs.filter((r) => r.status !== "running").length;
  R.clearBtn.disabled = finished === 0;
  R.clearBtn.classList.toggle("btn-danger", S.confirmClear);
  R.clearBtn.classList.toggle("is-confirm", S.confirmClear);
  R.clearBtn.classList.toggle("btn-ghost", !S.confirmClear);
  setHTML(R.clearBtn, S.confirmClear ? `${ic("trash")}<span class="btn-label">确认清除 ${finished} 条?</span>` : `${ic("trash")}<span class="btn-label">清除</span>`);
}

function renderFoot() {
  let html;
  if (S.lastError) {
    html = `<span class="err" title="${esc(S.lastError)}">${ic("alert", "icon icon-sm")} ${esc(shortText(S.lastError, 60))}</span>`;
  } else if (!S.autoPoll) {
    html = `<span>${ic("pause", "icon icon-sm")} 已暂停</span>`;
  } else {
    html = `<span class="ok"><span class="dot"></span>&nbsp;已连接</span><span data-tick-ago>${S.lastOkAt ? "" : "…"}</span>`;
  }
  html += `<span>v${esc(S.serverVersion || "—")}</span>`;
  setHTML(R.foot, html);
}

function runMatches(r) {
  if (S.runFilter === "running" && r.status !== "running") return false;
  if (S.runFilter === "failed" && !["failed", "timed_out", "interrupted", "cancelled"].includes(r.status)) return false;
  if (S.runQuery) {
    const hay = `${r.prompt_preview || ""} ${r.tool || ""} ${r.id} ${r.cwd || ""} ${r.phase || ""}`.toLowerCase();
    if (!hay.includes(S.runQuery)) return false;
  }
  return true;
}

function runItemHTML(r) {
  const running = r.status === "running";
  const dur = running
    ? `<span class="dur" data-tick-start="${esc(r.started_ms)}"></span>`
    : `<span class="dur">${formatDuration(r.duration_ms)}</span>`;
  return `
    <span class="run-status-ico st-${esc(r.status)}">${statusIcon(r.status)}</span>
    <span class="run-title">${esc(r.prompt_preview || r.reply_preview || r.tool)}</span>
    <span class="run-sub">
      <span class="run-tool">${esc(TOOL_LABEL[r.tool] || r.tool)}</span><span class="sep">·</span>
      <span class="phase" title="${esc(r.phase || "")}">${running ? esc(r.phase || "运行中") : esc(relTime(r.started_at))}</span>
      ${dur}
    </span>`;
}

function renderRunList() {
  const counts = {
    all: S.runs.length,
    running: S.runs.filter((r) => r.status === "running").length,
    failed: S.runs.filter((r) => ["failed", "timed_out", "interrupted", "cancelled"].includes(r.status)).length,
  };
  setHTML(
    R.runSeg,
    [
      ["all", "全部"],
      ["running", "运行中"],
      ["failed", "异常"],
    ]
      .map(([id, label]) => `<button class="${S.runFilter === id ? "is-on" : ""}" data-action="set-run-filter" data-filter="${id}">${label} ${counts[id] ? counts[id] : ""}</button>`)
      .join("")
  );
  R.runsLabel.textContent = `运行 · ${S.runs.length}`;

  const list = S.runs.filter(runMatches);
  if (list.length === 0) {
    R.runList.__keyed = false;
    setHTML(
      R.runList,
      `<div class="empty" style="min-height:140px;padding:24px 12px"><div class="empty-hint">${S.runs.length === 0 ? "暂无运行记录" : "没有匹配的运行"}</div></div>`
    );
    return;
  }
  if (!R.runList.__keyed) {
    R.runList.innerHTML = "";
    R.runList.__html = null;
    R.runList.__keyed = true;
  }
  reconcile(R.runList, list, {
    tag: "button",
    key: (r) => r.id,
    render: (el, r) => {
      const html = runItemHTML(r);
      setHTML(el, html);
      el.className = `run-item${r.id === S.selectedRunId ? " is-selected" : ""}`;
      el.dataset.action = "select-run";
      el.dataset.runId = r.id;
      el.setAttribute("role", "option");
      el.setAttribute("aria-selected", r.id === S.selectedRunId ? "true" : "false");
      el.title = r.prompt_preview || r.id;
    },
  });
}

/* ------------------------------ Keyed reconciliation ------------------------------ */
function reconcile(container, items, { key, render, tag = "div", sig, onCreate }) {
  const existing = new Map();
  for (const child of Array.from(container.children)) {
    if (child.dataset && child.dataset.key != null) existing.set(child.dataset.key, child);
    else child.remove();
  }
  let prev = null;
  const seen = new Set();
  let added = 0;
  for (const item of items) {
    const k = key(item);
    seen.add(k);
    let el = existing.get(k);
    const isNew = !el;
    if (isNew) {
      el = document.createElement(tag);
      el.dataset.key = k;
      added += 1;
    }
    const s = sig ? sig(item) : null;
    if (isNew || !sig || el.__sig !== s) {
      render(el, item, isNew);
      el.__sig = s;
    }
    if (isNew && onCreate) onCreate(el, item);
    const ref = prev ? prev.nextSibling : container.firstChild;
    if (el !== ref) container.insertBefore(el, ref);
    prev = el;
  }
  for (const [k, el] of existing) if (!seen.has(k)) el.remove();
  return added;
}

/* ------------------------------ Render: header ------------------------------ */
const isCompact = () =>
  S.headCompact == null ? root.clientHeight > 0 && root.clientHeight < 560 : S.headCompact;

function renderHeader(run) {
  const running = run.status === "running";
  const compact = isCompact();
  R.head.classList.toggle("is-compact", compact);

  setHTML(
    R.chips,
    [
      `<span class="chip s-${esc(run.status)}">${statusIcon(run.status, "icon icon-sm")}${esc(statusInfo(run.status).label)}</span>`,
      `<span class="chip mono">${esc(run.tool)}</span>`,
      run.model ? `<span class="chip mono" title="模型">${esc(run.model)}</span>` : "",
      run.sandbox ? `<span class="chip" title="沙箱">${esc(run.sandbox)}</span>` : "",
      `<span class="chip" title="${esc(run.started_at)}">${ic("clock", "icon icon-sm")}${esc(clock(run.started_at))}</span>`,
    ].join("")
  );

  const promptText = run.prompt || run.prompt_preview || "";
  const longPrompt = promptText.length > 140 || promptText.includes("\n") || (compact && promptText.length > 50);
  setHTML(
    R.prompt,
    promptText
      ? `<div class="run-prompt ${S.promptOpen ? "is-open" : ""}">${esc(promptText)}</div>${
          longPrompt
            ? `<button class="link-btn" data-action="toggle-prompt">${S.promptOpen ? "收起完整提示词" : "查看完整提示词"}</button>`
            : ""
        }`
      : `<div class="run-prompt">${esc(run.tool)}</div>`
  );

  const isConfirm = S.confirmCancel === run.id;
  setHTML(
    R.actions,
    [
      run.can_cancel
        ? `<button class="btn btn-danger ${isConfirm ? "is-confirm" : ""}" data-action="cancel-run" data-run-id="${esc(run.id)}">${ic("stop")}${isConfirm ? "确认停止?" : "停止"}</button>`
        : "",
      !running
        ? `<button class="btn btn-ghost btn-icon" data-action="delete-run" data-run-id="${esc(run.id)}" title="从历史中移除">${ic("trash")}</button>`
        : "",
      `<button class="btn btn-ghost btn-icon" data-action="toggle-head" title="${compact ? "展开概览" : "折叠概览"}">${ic(compact ? "maximize" : "minimize")}</button>`,
    ].join("")
  );

  setHTML(
    R.phase,
    `${running ? svg(P.loader, "icon spin st-running") : `<span class="st-${esc(run.status)}">${statusIcon(run.status, "icon")}</span>`}<span class="phase-text" title="${esc(run.phase || "")}">${esc(run.phase || "")}</span>`
  );

  setHTML(R.error, run.error ? `<div class="banner err">${ic("alert")}<span>${esc(run.error)}</span></div>` : "");

  const st = run.stats || {};
  const u = run.usage;
  const timeoutMs = Math.max(10000, Number(run.timeout_seconds || 600) * 1000);
  const durHTML = running
    ? `<span data-tick-start="${esc(run.started_ms)}"></span><small>/ ${formatDuration(timeoutMs)}</small>`
    : formatDuration(run.duration_ms);
  setHTML(
    R.stats,
    compact
      ? ""
      : `
      <div class="stat"><span class="stat-label">${ic("clock", "icon icon-sm")}耗时</span><span class="stat-value">${durHTML}</span>${
        running ? `<div class="progress"><span data-tick-progress data-start="${esc(run.started_ms)}" data-timeout="${timeoutMs}"></span></div>` : ""
      }</div>
      <div class="stat"><span class="stat-label">${ic("terminal", "icon icon-sm")}命令</span><span class="stat-value">${Number(st.commands || 0)}</span></div>
      <div class="stat"><span class="stat-label">${ic("file", "icon icon-sm")}文件</span><span class="stat-value">${Number(st.files_changed || 0)}</span></div>
      <div class="stat"><span class="stat-label">${ic("message", "icon icon-sm")}消息</span><span class="stat-value">${Number(st.messages || 0)}</span></div>
      <div class="stat" title="${u ? `输入 ${Number(u.input_tokens || 0).toLocaleString()}（缓存 ${Number(u.cached_input_tokens || 0).toLocaleString()}）· 输出 ${Number(u.output_tokens || 0).toLocaleString()}` : "尚无 Token 数据"}"><span class="stat-label">${ic("zap", "icon icon-sm")}Tokens</span><span class="stat-value">${
        u ? `${compactNum(u.input_tokens)}<small>入</small> ${compactNum(u.output_tokens)}<small>出</small>` : "—"
      }</span></div>`
  );

  const metaItem = (iconName, label, value, copyable = true) =>
    value
      ? `<span class="meta">${ic(iconName, "icon icon-sm")}<span>${label}</span><span class="meta-val" title="${esc(value)}">${esc(value)}</span>${
          copyable ? `<button class="copy-inline" data-action="copy-text" data-text="${esc(value)}" title="复制">${ic("copy", "icon icon-sm")}</button>` : ""
        }</span>`
      : "";
  setHTML(
    R.meta,
    compact
      ? ""
      : [
          metaItem("folder", "目录", run.cwd),
          metaItem("link", "会话", run.thread_id),
          metaItem("hash", "运行", run.id),
          run.exit_code != null && !running ? metaItem("terminal", "退出码", String(run.exit_code), false) : "",
        ].join("")
  );
}

/* ------------------------------ Render: tabs ------------------------------ */
function renderTabs(run) {
  const timeline = run?.timeline || [];
  const counts = {
    activity: run?.total_timeline_count || timeline.length,
    response: timeline.filter((e) => e.kind === "agent_message" && e.text).length,
    files: aggregateFiles(timeline).length,
    logs: (run?.stderr_lines || []).length,
    raw: 0,
  };
  for (const t of TABS) {
    const btn = R.tabs[t.id];
    const on = S.tab === t.id;
    btn.classList.toggle("is-on", on);
    btn.setAttribute("aria-selected", on ? "true" : "false");
    const c = btn.querySelector(".count");
    if (counts[t.id]) {
      c.hidden = false;
      c.textContent = counts[t.id] > 999 ? "999+" : String(counts[t.id]);
    } else c.hidden = true;
  }
  for (const [name, pane] of Object.entries(R.panes)) pane.classList.toggle("is-on", name === S.tab);
  R.toolbar.hidden = S.tab !== "activity";
}

function renderFilters(timeline = []) {
  const counts = { all: timeline.length };
  for (const e of timeline) {
    counts[e.kind] = (counts[e.kind] || 0) + 1;
    if (isErrorEntry(e)) counts.error = (counts.error || 0) + 1;
  }
  R.toolbar.querySelectorAll("[data-filter]").forEach((btn) => {
    const id = btn.dataset.filter;
    btn.classList.toggle("is-on", S.filter === id);
    const n = btn.querySelector("[data-fcount]");
    if (n) n.textContent = counts[id] ? String(counts[id]) : "";
  });
}

/* ------------------------------ Render: activity timeline ------------------------------ */
const isErrorEntry = (e) => e.kind === "error" || e.status === "failed" || (e.exit_code != null && e.exit_code !== 0);

function entryKeys(timeline) {
  const seen = new Map();
  return timeline.map((e, i) => {
    const base = String(e.id || e.key || `${e.kind}_${e.started_ts || e.ts || ""}_${i}`);
    if (seen.has(base)) {
      const n = seen.get(base) + 1;
      seen.set(base, n);
      return `${base}#${n}`;
    }
    seen.set(base, 0);
    return base;
  });
}

function defaultOpen(e, runRunning) {
  const live = runRunning && isLiveStatus(e.status);
  switch (e.kind) {
    case "agent_message":
    case "error":
    case "todo_list":
    case "file_change":
      return true;
    case "command":
      return live || (e.exit_code != null && e.exit_code !== 0);
    case "mcp_tool":
      return e.status === "failed";
    default:
      return false;
  }
}

function isOpen(runId, key, e, runRunning) {
  const v = S.expanded.get(`${runId}::${key}`);
  return v == null ? defaultOpen(e, runRunning) : v;
}

function evBodyHTML(e, cwd, live) {
  switch (e.kind) {
    case "command": {
      const parts = [];
      const cmd = e.title || "";
      if (cmd.length > 90 || cmd.includes("\n")) {
        parts.push(`<div><div class="code-label">命令</div>${codeBlockHTML(cmd)}</div>`);
      }
      if (e.text) {
        parts.push(
          `<div><div class="code-label"><span>输出 · ${lineCount(e.text)} 行</span></div>${codeBlockHTML(e.text, { attrs: 'data-out="1"' })}</div>`
        );
      } else if (live) {
        parts.push(`<div class="muted">${svg(P.loader, "icon icon-sm spin")} 等待输出…</div>`);
      } else {
        parts.push(`<div class="muted">无输出</div>`);
      }
      return `<div class="stack">${parts.join("")}</div>`;
    }
    case "file_change": {
      const changes = Array.isArray(e.changes) ? e.changes : [];
      if (!changes.length) return "";
      return `<div class="files">${changes.map((c) => fileRowHTML(c.path, c.kind, cwd)).join("")}</div>`;
    }
    case "agent_message":
      return e.text ? `<div class="md">${renderMarkdown(e.text)}</div>` : "";
    case "reasoning":
      return e.text ? `<div class="md reasoning">${renderMarkdown(e.text)}</div>` : "";
    case "todo_list": {
      const todos = Array.isArray(e.todos) ? e.todos : [];
      if (!todos.length) return "";
      const done = todos.filter((t) => t.completed).length;
      return `<div class="todo-progress"><span style="width:${Math.round((done / todos.length) * 100)}%"></span></div><ul class="todos">${todos
        .map((t) => `<li class="todo ${t.completed ? "done" : ""}"><span class="box">${t.completed ? ic("check", "icon icon-sm") : ""}</span><span class="txt">${esc(t.text)}</span></li>`)
        .join("")}</ul>`;
    }
    case "system":
      return "";
    default:
      return e.text ? codeBlockHTML(e.text) : "";
  }
}

function fileRowHTML(path, kind, cwd, extra = "") {
  const k = String(kind || "update").toLowerCase();
  const cls = k === "add" ? "fk-add" : k === "delete" ? "fk-delete" : "fk-update";
  const letter = k === "add" ? "A" : k === "delete" ? "D" : "M";
  const { dir, name } = splitPath(path);
  return `<button class="file" data-action="open-file" data-path="${esc(path)}" data-cwd="${esc(cwd || "")}" title="${esc(path)} — 在侧边栏打开">
    <span class="file-kind ${cls}">${letter}</span>
    <span class="file-name">${esc(name || path)}</span>
    <span class="file-dir">${esc(dir)}</span>
    ${extra}
    <span class="open-ico">${ic("external", "icon icon-sm")}</span>
  </button>`;
}

function evHTML(e, key, run) {
  const runRunning = run.status === "running";
  const live = runRunning && isLiveStatus(e.status);
  const k = KIND[e.kind] || KIND.event;
  const body = evBodyHTML(e, run.cwd, live);
  const canToggle = !!body;

  let title;
  let titleCls = "ev-title";
  if (e.kind === "system") {
    title = `${esc(e.title || "")}${e.text ? `<span class="dim">${esc(shortText(e.text, 160))}</span>` : ""}`;
  } else if (e.kind === "command") {
    titleCls += " mono";
    title = esc(shortText(e.title || "(command)", 200));
  } else if (e.kind === "file_change") {
    const changes = Array.isArray(e.changes) ? e.changes : [];
    const names = changes.slice(0, 3).map((c) => splitPath(c.path).name).join(", ");
    title = `${changes.length ? `修改了 ${changes.length} 个文件` : "文件改动"} <span class="dim">${esc(names)}${changes.length > 3 ? " …" : ""}</span>`;
  } else if (e.kind === "agent_message") {
    title = "Codex 回复";
  } else if (e.kind === "reasoning") {
    title = "思考过程";
  } else {
    title = esc(e.title || k.label);
  }

  const right = [];
  if (live) right.push(`<span class="tag live"><span class="dot is-live"></span>进行中</span>`);
  else if (e.exit_code != null) right.push(`<span class="tag ${e.exit_code === 0 ? "ok" : "err"}">exit ${esc(e.exit_code)}</span>`);
  else if (e.status === "failed") right.push(`<span class="tag err">失败</span>`);
  else if (!runRunning && isLiveStatus(e.status) && e.kind !== "system") right.push(`<span class="tag">未完成</span>`);
  if (e.kind === "agent_message" && e.text) {
    right.push(`<button class="copy-inline" data-action="copy-entry" data-key="${esc(key)}" title="复制回复">${ic("copy", "icon icon-sm")}</button>`);
  }
  right.push(`<span class="ev-time">${esc(clock(e.updated_ts || e.ts))}</span>`);
  if (canToggle) right.push(`<span class="chev">${ic("chevron", "icon icon-sm")}</span>`);

  const peekText = e.kind === "reasoning" && e.text ? shortText(String(e.text).replace(/[*_`#>]+/g, ""), 260) : "";
  const peek = peekText ? `<div class="ev-peek" data-action="toggle-ev">${esc(peekText)}</div>` : "";

  return `
    <div class="ev-ico">${ic(k.icon)}</div>
    <div class="ev-card">
      <div class="ev-head" ${canToggle ? `data-action="toggle-ev" role="button" tabindex="0"` : ""}>
        ${e.kind === "system" ? "" : `<span class="ev-kind">${k.label}</span>`}
        <span class="${titleCls}" title="${esc(e.kind === "command" ? e.title : "")}">${title}</span>
        <span class="ev-right">${right.join("")}</span>
      </div>
      ${peek}
      ${body ? `<div class="ev-body">${body}</div>` : ""}
    </div>`;
}

function evSig(e, runRunning, runId) {
  return [
    e.status,
    e.exit_code,
    e.updated_ts || e.ts,
    (e.text || "").length,
    hash(e.text || ""),
    Array.isArray(e.changes) ? hash(e.changes.map((c) => `${c.kind}:${c.path}`).join("\n")) : "",
    Array.isArray(e.todos) ? hash(e.todos.map((t) => `${t.completed ? 1 : 0}${t.text}`).join("\n")) : "",
    e.title,
    runRunning ? 1 : 0,
    runId,
  ].join("|");
}

function entryMatches(e) {
  if (S.filter !== "all") {
    if (S.filter === "error") {
      if (!isErrorEntry(e)) return false;
    } else if (e.kind !== S.filter) return false;
  }
  if (S.evQuery) {
    const hay = `${e.title || ""}\n${e.text || ""}\n${(e.changes || []).map((c) => c.path).join(" ")}\n${(e.todos || []).map((t) => t.text).join(" ")}`.toLowerCase();
    if (!hay.includes(S.evQuery)) return false;
  }
  return true;
}

function applyEventFilter() {
  let lastVisible = null;
  let visible = 0;
  for (const el of R.evList.children) {
    const e = S.entries.get(el.dataset.key);
    const show = e ? entryMatches(e) : true;
    el.hidden = !show;
    el.classList.remove("is-last-visible");
    if (show) {
      lastVisible = el;
      visible += 1;
    }
  }
  if (lastVisible) lastVisible.classList.add("is-last-visible");
  const run = currentRun();
  const total = R.evList.children.length;
  let emptyHTML = "";
  if (run && run.__hasDetail && visible === 0) {
    emptyHTML =
      total === 0
        ? emptyHTMLBlock(run.status === "running" ? "loader" : "inbox", run.status === "running" ? "等待 Codex 事件…" : "没有事件", "Codex 的 JSONL 事件会实时出现在这里。", run.status === "running")
        : emptyHTMLBlock("search", "没有匹配的事件", "试试切换筛选条件或清空搜索。");
  } else if (run && !run.__hasDetail) {
    emptyHTML = skeletonHTML();
  }
  setHTML(R.evEmpty, emptyHTML);
  R.toolbar.querySelectorAll("[data-filter]").forEach((btn) => btn.classList.toggle("is-on", S.filter === btn.dataset.filter));
}

function emptyHTMLBlock(icon, title, hint, spinning = false) {
  return `<div class="empty"><div class="empty-ico">${svg(P[icon], `icon-lg${spinning ? " spin" : ""}`)}</div><div class="empty-title">${esc(title)}</div>${hint ? `<div class="empty-hint">${hint}</div>` : ""}</div>`;
}

function skeletonHTML() {
  const row = (w) => `<div style="display:grid;grid-template-columns:28px 1fr;gap:10px;margin-bottom:14px"><div class="skel" style="height:28px;border-radius:8px"></div><div style="display:flex;flex-direction:column;gap:7px;padding-top:4px"><div class="skel" style="width:${w}%"></div><div class="skel" style="width:${w - 25}%"></div></div></div>`;
  return `<div style="padding:4px 0">${row(70)}${row(55)}${row(80)}${row(45)}</div>`;
}

function renderActivity(run, runChanged) {
  const pane = R.panes.activity;
  if (runChanged) R.evList.innerHTML = "";
  if (!run.__hasDetail) {
    S.entries = new Map();
    setHTML(R.evNote, "");
    applyEventFilter();
    return;
  }
  const timeline = run.timeline || [];
  const keys = entryKeys(timeline);
  S.entries = new Map(keys.map((k, i) => [k, timeline[i]]));
  const runRunning = run.status === "running";
  const items = keys.map((k, i) => ({ k, e: timeline[i] }));

  const shown = timeline.length;
  const total = run.total_timeline_count || shown;
  setHTML(R.evNote, total > shown ? `<div class="banner warn" style="margin-bottom:12px">${ic("alert")}<span>仅显示最近 ${shown} / ${total} 条事件</span></div>` : "");

  const initial = runChanged || R.evList.children.length === 0;

  // Scroll anchoring: when reading history, keep the first visible card fixed
  // even if the server evicts older entries above it.
  let anchor = null;
  if (!S.stick.activity && S.tab === "activity") {
    const top = pane.getBoundingClientRect().top;
    for (const el of R.evList.children) {
      if (el.hidden) continue;
      const r = el.getBoundingClientRect();
      if (r.bottom > top) {
        anchor = { key: el.dataset.key, top: r.top };
        break;
      }
    }
  }
  const pendingBottom = [];

  const added = reconcile(R.evList, items, {
    key: (it) => it.k,
    sig: (it) => evSig(it.e, runRunning, run.id),
    render: (el, it) => {
      // Preserve inner output scroll position across re-render.
      const pre = el.querySelector("pre[data-out]");
      const preTop = pre ? pre.scrollTop : 0;
      const preAtBottom = pre ? distanceToBottom(pre) < 8 : true;
      const open = isOpen(run.id, it.k, it.e, runRunning);
      el.innerHTML = evHTML(it.e, it.k, run);
      const canToggle = !!el.querySelector(".ev-body");
      el.className = `ev k-${it.e.kind || "event"}${canToggle ? " can-toggle" : ""}${open && canToggle ? " is-open" : ""}`;
      const head = el.querySelector(".ev-head[role=button]");
      if (head) head.setAttribute("aria-expanded", open ? "true" : "false");
      const nextPre = el.querySelector("pre[data-out]");
      if (nextPre) {
        const live = runRunning && isLiveStatus(it.e.status);
        if ((live && preAtBottom) || (!pre && live)) pendingBottom.push(nextPre);
        else nextPre.scrollTop = preTop;
      }
    },
    onCreate: (el) => {
      if (!initial) el.classList.add("is-new");
    },
  });
  // Elements are attached now, so scrollHeight is meaningful.
  for (const p of pendingBottom) p.scrollTop = p.scrollHeight;
  applyEventFilter();

  if (anchor) {
    const el = R.evList.querySelector(`[data-key="${CSS.escape(anchor.key)}"]`);
    if (el) pane.scrollTop += el.getBoundingClientRect().top - anchor.top;
  }

  if (runChanged) {
    S.stick.activity = true;
    S.unseen = 0;
  } else if (!S.stick.activity && added > 0) {
    S.unseen += added;
  }
  if (S.tab === "activity" && S.stick.activity) pane.scrollTop = pane.scrollHeight;
  updateJump();
}

function updateJump() {
  const name = S.tab;
  const follow = name === "activity" || name === "logs";
  const pane = R.panes[name];
  const show = follow && pane && !S.stick[name] && distanceToBottom(pane) > 48;
  R.jump.classList.toggle("is-on", !!show);
  R.jumpText.textContent = name === "activity" && S.unseen > 0 ? `${S.unseen} 条新事件` : "回到最新";
}

/* ------------------------------ Render: response / files / logs / raw ------------------------------ */
function renderResponse(run) {
  if (!run.__hasDetail) return setHTML(R.respBody, skeletonHTML());
  const timeline = run.timeline || [];
  const keys = entryKeys(timeline);
  const msgs = [];
  timeline.forEach((e, i) => {
    if (e.kind === "agent_message" && e.text) msgs.push({ e, k: keys[i] });
  });
  if (!msgs.length) {
    return setHTML(
      R.respBody,
      run.status === "running"
        ? emptyHTMLBlock("loader", "Codex 正在工作…", "生成回复后会显示在这里。", true)
        : emptyHTMLBlock("message", "没有回复", run.reply_preview ? esc(run.reply_preview) : "此运行没有产生 Codex 消息。")
    );
  }
  const last = msgs[msgs.length - 1];
  const panel = (m, label) => `
    <div class="panel">
      <div class="panel-head">${ic("message", "icon icon-sm")}<span>${label}</span><span class="grow"></span><span class="ev-time">${esc(clock(m.e.updated_ts || m.e.ts))}</span>
        <button class="btn btn-xs" data-action="copy-entry" data-key="${esc(m.k)}">${ic("copy", "icon icon-sm")}复制</button></div>
      <div class="panel-body md">${renderMarkdown(m.e.text)}</div>
    </div>`;
  let html = panel(last, run.status === "running" ? "最新回复" : "最终回复");
  if (msgs.length > 1) {
    html += `<div class="section-label" style="margin:18px 2px 8px">此前的消息 · ${msgs.length - 1}</div>`;
    html += msgs
      .slice(0, -1)
      .reverse()
      .map((m, i) => panel(m, `消息 #${msgs.length - 1 - i}`))
      .join("");
  }
  setHTML(R.respBody, html);
}

function aggregateFiles(timeline) {
  const map = new Map();
  for (const e of timeline) {
    if (e.kind !== "file_change" || !Array.isArray(e.changes)) continue;
    for (const c of e.changes) {
      if (!c.path) continue;
      const prev = map.get(c.path);
      map.set(c.path, { path: c.path, kind: prev && prev.kind === "add" && c.kind !== "delete" ? "add" : c.kind, count: (prev?.count || 0) + 1 });
    }
  }
  return Array.from(map.values());
}

function renderFiles(run) {
  if (!run.__hasDetail) return setHTML(R.filesBody, skeletonHTML());
  const files = aggregateFiles(run.timeline || []);
  if (!files.length) return setHTML(R.filesBody, emptyHTMLBlock("folder", "没有文件改动", "Codex 修改、新增或删除的文件会汇总在这里，点击即可在侧边栏打开。"));
  const by = { add: 0, update: 0, delete: 0 };
  for (const f of files) {
    const k = String(f.kind || "update").toLowerCase();
    by[k in by ? k : "update"] += 1;
  }
  setHTML(
    R.filesBody,
    `<div class="panel">
      <div class="panel-head">${ic("folder", "icon icon-sm")}<span>改动文件 · ${files.length}</span><span class="grow"></span>
        ${by.add ? `<span class="tag ok">+${by.add} 新增</span>` : ""}${by.update ? `<span class="tag">~${by.update} 修改</span>` : ""}${by.delete ? `<span class="tag err">-${by.delete} 删除</span>` : ""}
      </div>
      <div class="panel-body" style="padding:6px">
        <div class="files">${files
          .sort((a, b) => a.path.localeCompare(b.path))
          .map((f) => fileRowHTML(f.path, f.kind, run.cwd, f.count > 1 ? `<span class="file-count">×${f.count}</span>` : ""))
          .join("")}</div>
      </div>
    </div>`
  );
}

function renderLogs(run, runChanged) {
  const pane = R.panes.logs;
  if (runChanged) R.logList.innerHTML = "";
  const lines = run.stderr_lines || [];
  const seen = new Map();
  const items = lines.map((l) => {
    const base = `${l.ts}|${hash(l.text)}`;
    const n = seen.get(base) || 0;
    seen.set(base, n + 1);
    return { k: n ? `${base}#${n}` : base, l };
  });
  reconcile(R.logList, items, {
    key: (it) => it.k,
    sig: () => "1",
    render: (el, it) => {
      const lv = /\b(error|fatal|panic|failed)\b/i.test(it.l.text) ? "lv-err" : /\bwarn(ing)?\b/i.test(it.l.text) ? "lv-warn" : "";
      el.className = `log-line ${lv}`;
      el.innerHTML = `<span class="ts">${esc(clock(it.l.ts))}</span><span class="tx">${esc(it.l.text)}</span>`;
    },
  });
  setHTML(R.logEmpty, !run.__hasDetail ? skeletonHTML() : !lines.length ? emptyHTMLBlock("terminal", "没有 stderr 输出", "Codex CLI 的诊断日志会显示在这里。") : "");
  if (runChanged) S.stick.logs = true;
  if (S.tab === "logs" && S.stick.logs) pane.scrollTop = pane.scrollHeight;
}

function renderRaw(run, runChanged) {
  if (runChanged) {
    R.rawList.innerHTML = "";
    // Keys are ts+content hashes (unique across runs), so keep open state; just bound it.
    if (S.rawOpen.size > 300) S.rawOpen.clear();
  }
  const events = run.raw_events;
  if (!Array.isArray(events)) {
    if (!R.rawList.children.length) setHTML(R.rawEmpty, S.tab === "raw" ? skeletonHTML() : "");
    return;
  }
  const seen = new Map();
  const items = events.map((it) => {
    const json = JSON.stringify(it.event);
    const base = `${it.ts}|${hash(json)}`;
    const n = seen.get(base) || 0;
    seen.set(base, n + 1);
    return { k: n ? `${base}#${n}` : base, it, json };
  });
  reconcile(R.rawList, items, {
    key: (x) => x.k,
    sig: () => "1",
    render: (el, x) => {
      const type = x.it.event?.type || "event";
      const sub = x.it.event?.item?.type ? ` · ${x.it.event.item.type}` : "";
      el.className = `raw-row${S.rawOpen.has(x.k) ? " is-open" : ""}`;
      el.innerHTML = `<button class="raw-head" data-action="toggle-raw"><span class="chev">${ic("chevron", "icon icon-sm")}</span><span class="ts">${esc(clock(x.it.ts))}</span><span class="ty" title="${esc(type + sub)}">${esc(type + sub)}</span><span class="pv">${esc(x.json.slice(0, 240))}</span></button><div class="raw-body">${codeBlockHTML(JSON.stringify(x.it.event, null, 2))}</div>`;
    },
  });
  setHTML(R.rawEmpty, items.length ? "" : emptyHTMLBlock("code", "没有原始事件", "仅保留当前会话中活跃和最近运行的 JSONL 事件。"));
}

/* ------------------------------ Render: all ------------------------------ */
function render() {
  renderTopbar();
  renderFoot();
  renderRunList();

  const run = currentRun();
  R.mainEmpty.hidden = !!run;
  R.detail.hidden = !run;
  if (!run) {
    S.renderedRunId = null;
    tick();
    return;
  }

  const runChanged = S.renderedRunId !== run.id;
  if (runChanged) {
    S.scrollMem = {};
    S.promptOpen = false;
    for (const p of Object.values(R.panes)) p.scrollTop = 0;
  }

  renderHeader(run);
  renderTabs(run);
  renderFilters(run.timeline || []);
  renderActivity(run, runChanged);
  renderResponse(run);
  renderFiles(run);
  renderLogs(run, runChanged);
  renderRaw(run, runChanged);

  if (run.__hasDetail || runChanged) S.renderedRunId = run.id;
  updateJump();
  tick();
}

/* ------------------------------ Live ticker ------------------------------ */
function tick() {
  const now = Date.now();
  root.querySelectorAll("[data-tick-start]").forEach((el) => {
    const start = Number(el.dataset.tickStart || 0);
    if (start) el.textContent = formatDuration(now - start);
  });
  root.querySelectorAll("[data-tick-progress]").forEach((el) => {
    const start = Number(el.dataset.start || 0);
    const timeout = Number(el.dataset.timeout || 600000);
    if (!start) return;
    const pct = Math.min(100, ((now - start) / timeout) * 100);
    el.style.width = `${pct.toFixed(1)}%`;
    el.classList.toggle("warn", pct >= 60 && pct < 85);
    el.classList.toggle("danger", pct >= 85);
  });
  const ago = root.querySelector("[data-tick-ago]");
  if (ago && S.lastOkAt) {
    const s = Math.round((now - S.lastOkAt) / 1000);
    ago.textContent = s < 2 ? "刚刚更新" : `${s}s 前更新`;
  }
}
setInterval(tick, 1000);

/* ------------------------------ Toast & copy ------------------------------ */
function toast(msg, kind = "") {
  R.toast.textContent = msg;
  R.toast.className = `toast is-on ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    R.toast.className = `toast ${kind}`;
  }, 1800);
}

async function copyText(text) {
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.cssText = "position:fixed;opacity:0;top:0;left:0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

async function copyWithFeedback(text, btn) {
  const ok = await copyText(text);
  toast(ok ? "已复制到剪贴板" : "复制失败", ok ? "" : "err");
  if (ok && btn) {
    const prev = btn.innerHTML;
    btn.innerHTML = btn.innerHTML.replace(/<svg[\s\S]*?<\/svg>/, ic("check", "icon icon-sm"));
    setTimeout(() => {
      if (btn.isConnected) btn.innerHTML = prev;
    }, 1200);
  }
}

/* ------------------------------ Data ------------------------------ */
function applySnapshot(snap) {
  if (!snap || typeof snap !== "object") return;
  S.runs = Array.isArray(snap.runs) ? snap.runs : [];
  S.activeCount = Number(snap.active_count || 0);
  S.serverVersion = snap.server_version || S.serverVersion;
  S.lastOkAt = Date.now();
  S.lastError = null;

  const d = snap.selected_run;
  if (d && d.id) {
    const prev = S.details.get(d.id);
    // Keep last raw events when this poll didn't request them.
    if (prev && d.raw_events === undefined && prev.raw_events) d.raw_events = prev.raw_events;
    S.details.delete(d.id);
    S.details.set(d.id, d);
    while (S.details.size > 12) S.details.delete(S.details.keys().next().value);
  }
  for (const id of Array.from(S.details.keys())) if (!S.runs.some((r) => r.id === id)) S.details.delete(id);

  // Prune expansion state of runs that no longer exist.
  const liveIds = new Set(S.runs.map((r) => r.id));
  for (const k of Array.from(S.expanded.keys())) {
    if (!liveIds.has(k.slice(0, k.indexOf("::")))) S.expanded.delete(k);
  }

  if (S.pendingRunId && liveIds.has(S.pendingRunId)) {
    S.selectedRunId = S.pendingRunId;
    S.pendingRunId = null;
  } else if (!S.selectedRunId || !liveIds.has(S.selectedRunId)) {
    // Keep a tool-requested run selected until it shows up in a snapshot.
    if (!(S.pendingRunId && S.pendingRunId === S.selectedRunId)) {
      S.selectedRunId = snap.selected_run_id || S.runs[0]?.id || null;
    }
  }
  render();
}

function errMessage(err) {
  return err instanceof Error ? err.message : String(err);
}

function resultError(res) {
  if (!res?.isError) return null;
  const t = Array.isArray(res.content) ? res.content.map((c) => c.text || "").join(" ") : "";
  return t || "工具调用失败";
}

async function poll({ force = false } = {}) {
  if (!S.connected) return;
  if (S.polling && !force) return;
  const seq = ++S.pollSeq;
  S.pendingPolls += 1;
  S.polling = true;
  renderTopbar();
  try {
    const res = await app.callServerTool({
      name: "codex_monitor_state",
      arguments: {
        ...(S.selectedRunId ? { run_id: S.selectedRunId } : {}),
        include_raw: S.tab === "raw",
        max_events: 300,
      },
    });
    const e = resultError(res);
    if (e) throw new Error(e);
    if (seq < S.appliedSeq) return; // a newer response already landed
    S.appliedSeq = seq;
    if (res?.structuredContent) applySnapshot(res.structuredContent);
  } catch (err) {
    if (seq < S.appliedSeq) return; // stale failure; a newer poll succeeded
    S.lastError = errMessage(err);
    renderFoot();
  } finally {
    S.pendingPolls = Math.max(0, S.pendingPolls - 1);
    S.polling = S.pendingPolls > 0;
    renderTopbar();
  }
}

async function callAction(name, args, okMsg) {
  try {
    const res = await app.callServerTool({ name, arguments: args });
    const e = resultError(res);
    if (e) throw new Error(e);
    S.appliedSeq = ++S.pollSeq;
    if (res?.structuredContent) applySnapshot(res.structuredContent);
    if (okMsg) toast(okMsg);
  } catch (err) {
    toast(errMessage(err), "err");
  }
}

async function openFile(filePath, cwd) {
  const uri = toFileUri(filePath, cwd || currentRun()?.cwd);
  if (!uri) return toast("无法解析文件路径", "err");
  try {
    const res = await app.request(
      { method: "com.google.antigravity/toggle-aux-pane", params: { tabType: "fileView", uri } },
      z.object({ isError: z.boolean().optional() }).passthrough()
    );
    if (res?.isError) toast("当前视图无法打开文件", "err");
  } catch {
    toast("当前视图无法打开文件", "err");
  }
}

/* ------------------------------ Interaction ------------------------------ */
function selectRun(runId) {
  if (!runId) return;
  S.drawer = false;
  root.classList.remove("drawer-open");
  if (runId === S.selectedRunId) return;
  S.pendingRunId = null; // explicit user choice wins
  S.selectedRunId = runId;
  S.confirmCancel = null;
  render();
  poll({ force: true });
}

function switchTab(tab) {
  if (!tab || tab === S.tab) return;
  const prevPane = R.panes[S.tab];
  if (prevPane) S.scrollMem[S.tab] = prevPane.scrollTop;
  S.tab = tab;
  const run = currentRun();
  renderTabs(run);
  const pane = R.panes[tab];
  if ((tab === "activity" || tab === "logs") && S.stick[tab]) pane.scrollTop = pane.scrollHeight;
  else pane.scrollTop = S.scrollMem[tab] || 0;
  if (tab === "activity" && S.stick.activity) S.unseen = 0;
  updateJump();
  if (tab === "raw") {
    if (run) renderRaw(run, false);
    poll({ force: true });
  }
}

function toggleEvent(el, forceValue) {
  const run = currentRun();
  if (!run || !el.classList.contains("can-toggle")) return;
  const key = el.dataset.key;
  const next = forceValue != null ? forceValue : !el.classList.contains("is-open");
  S.expanded.set(`${run.id}::${key}`, next);
  el.classList.toggle("is-open", next);
  const head = el.querySelector(".ev-head[role=button]");
  if (head) head.setAttribute("aria-expanded", next ? "true" : "false");
}

root.addEventListener("click", (ev) => {
  const target = ev.target.closest("[data-action]");
  if (!target || !root.contains(target)) return;
  const action = target.dataset.action;

  switch (action) {
    case "select-run":
      selectRun(target.dataset.runId);
      return;
    case "set-run-filter":
      S.runFilter = target.dataset.filter || "all";
      renderRunList();
      return;
    case "toggle-drawer":
      S.drawer = !S.drawer;
      root.classList.toggle("drawer-open", S.drawer);
      return;
    case "close-drawer":
      S.drawer = false;
      root.classList.remove("drawer-open");
      return;
    case "toggle-poll":
      S.autoPoll = !S.autoPoll;
      renderTopbar();
      renderFoot();
      if (S.autoPoll) poll({ force: true });
      return;
    case "refresh":
      poll({ force: true });
      return;
    case "clear-history": {
      if (S.confirmClear) {
        S.confirmClear = false;
        clearTimeout(clearTimer);
        callAction("codex_monitor_clear", {}, "已清除已结束的运行");
      } else {
        S.confirmClear = true;
        renderTopbar();
        clearTimeout(clearTimer);
        clearTimer = setTimeout(() => {
          S.confirmClear = false;
          renderTopbar();
        }, 3500);
      }
      return;
    }
    case "delete-run":
      callAction("codex_monitor_clear", { run_id: target.dataset.runId }, "已移除");
      return;
    case "cancel-run": {
      const id = target.dataset.runId;
      if (S.confirmCancel === id) {
        S.confirmCancel = null;
        clearTimeout(confirmTimer);
        callAction("codex_monitor_cancel", { run_id: id }, "已发送停止信号");
      } else {
        S.confirmCancel = id;
        render();
        clearTimeout(confirmTimer);
        confirmTimer = setTimeout(() => {
          S.confirmCancel = null;
          render();
        }, 4000);
      }
      return;
    }
    case "toggle-prompt":
      S.promptOpen = !S.promptOpen;
      renderHeader(currentRun());
      tick();
      return;
    case "toggle-head":
      S.headCompact = !isCompact();
      if (S.headCompact) S.promptOpen = false;
      renderHeader(currentRun());
      tick();
      return;
    case "set-tab":
      switchTab(target.dataset.tab);
      return;
    case "set-filter":
      S.filter = target.dataset.filter || "all";
      applyEventFilter();
      if (S.stick.activity) R.panes.activity.scrollTop = R.panes.activity.scrollHeight;
      updateJump();
      return;
    case "toggle-ev": {
      const el = target.closest(".ev");
      if (!el) return;
      // Don't toggle when the user is selecting text in the preview.
      if (String(window.getSelection?.() || "").length > 0 && target.classList.contains("ev-peek")) return;
      toggleEvent(el);
      // Re-evaluate follow mode: expanding near the bottom shouldn't yank the view.
      S.stick.activity = distanceToBottom(R.panes.activity) < 48;
      updateJump();
      return;
    }
    case "expand-all":
    case "collapse-all": {
      const val = action === "expand-all";
      for (const el of R.evList.children) if (!el.hidden) toggleEvent(el, val);
      S.stick.activity = distanceToBottom(R.panes.activity) < 48;
      updateJump();
      return;
    }
    case "jump": {
      const pane = R.panes[S.tab];
      // Instant jump: a smooth scroll can be overtaken by live content growth.
      pane.scrollTop = pane.scrollHeight;
      S.stick[S.tab] = true;
      S.unseen = 0;
      updateJump();
      return;
    }
    case "toggle-raw": {
      const row = target.closest(".raw-row");
      if (!row) return;
      const k = row.dataset.key;
      if (S.rawOpen.has(k)) S.rawOpen.delete(k);
      else S.rawOpen.add(k);
      row.classList.toggle("is-open", S.rawOpen.has(k));
      return;
    }
    case "copy-pre": {
      const pre = target.closest(".code")?.querySelector("pre");
      copyWithFeedback(pre?.textContent || "", target);
      return;
    }
    case "copy-entry": {
      const e = S.entries.get(target.dataset.key);
      copyWithFeedback(e?.text || "", target);
      return;
    }
    case "copy-text":
      copyWithFeedback(target.dataset.text || "", target);
      return;
    case "open-file":
      ev.preventDefault();
      openFile(target.dataset.path, target.dataset.cwd);
      return;
    case "open-link":
      ev.preventDefault();
      app.openLink({ url: target.dataset.href }).catch(() => toast("无法打开链接", "err"));
      return;
    default:
  }
});

root.addEventListener("keydown", (ev) => {
  const t = ev.target;
  if ((ev.key === "Enter" || ev.key === " ") && t.matches?.('[role="button"][data-action]')) {
    ev.preventDefault();
    t.click();
    return;
  }
  if (t === R.runList && (ev.key === "ArrowDown" || ev.key === "ArrowUp")) {
    ev.preventDefault();
    const list = S.runs.filter(runMatches);
    const idx = list.findIndex((r) => r.id === S.selectedRunId);
    const next = list[Math.max(0, Math.min(list.length - 1, idx + (ev.key === "ArrowDown" ? 1 : -1)))];
    if (next) {
      selectRun(next.id);
      R.runList.querySelector(`[data-key="${CSS.escape(next.id)}"]`)?.scrollIntoView({ block: "nearest" });
    }
  }
});

document.addEventListener("keydown", (ev) => {
  const inInput = ev.target instanceof HTMLInputElement;
  if (ev.key === "/" && !inInput && R.detail && !R.detail.hidden) {
    ev.preventDefault();
    if (S.tab !== "activity") switchTab("activity");
    R.evSearch.focus();
  } else if (ev.key === "Escape") {
    if (S.drawer) {
      S.drawer = false;
      root.classList.remove("drawer-open");
    } else if (inInput && ev.target.value) {
      ev.target.value = "";
      ev.target.dispatchEvent(new Event("input"));
    }
  }
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && S.autoPoll) poll({ force: true });
});

// Re-evaluate auto-compact header when the frame is resized.
let resizeRaf = 0;
window.addEventListener("resize", () => {
  cancelAnimationFrame(resizeRaf);
  resizeRaf = requestAnimationFrame(() => {
    const run = currentRun();
    if (run && S.headCompact == null && R.head) {
      renderHeader(run);
      tick();
    }
  });
});

/* ------------------------------ Polling loop ------------------------------ */
function scheduleNextPoll() {
  const delay = S.lastError ? 5000 : S.activeCount > 0 ? 1000 : 3000;
  setTimeout(async () => {
    if (S.connected && S.autoPoll && !document.hidden) await poll();
    scheduleNextPoll();
  }, delay);
}

/* ------------------------------ Host context ------------------------------ */
function applyHostContext(ctx) {
  if (!ctx) return;
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  const dims = ctx.containerDimensions;
  if (dims && "height" in dims && dims.height) {
    setFillMode();
  } else if (dims && dims.maxHeight) {
    // Inline in chat: use a fixed height so inner panes scroll instead of
    // fighting the host's auto-resize.
    const h = Math.max(380, Math.min(Number(dims.maxHeight) || 640, 680));
    document.documentElement.classList.remove("mode-fill");
    document.documentElement.style.setProperty("--app-h", `${h}px`);
  }
}

function setFillMode() {
  document.documentElement.classList.add("mode-fill");
  document.documentElement.style.setProperty("--app-h", "100vh");
}

/* ------------------------------ Boot ------------------------------ */
app.ontoolinput = ({ arguments: args } = {}) => {
  if (args?.run_id) {
    S.selectedRunId = args.run_id;
    S.pendingRunId = args.run_id;
  }
};
app.ontoolresult = (result) => {
  if (result?.structuredContent) {
    S.appliedSeq = ++S.pollSeq;
    applySnapshot(result.structuredContent);
    S.pendingRunId = null;
  }
};
app.ontoolcancelled = () => {};
app.onhostcontextchanged = (ctx) => applyHostContext(ctx);

async function init() {
  setFillMode();
  mountShell();
  await app.connect();
  S.connected = true;
  applyHostContext(app.getHostContext());
  render();
  await poll({ force: true });
  scheduleNextPoll();
}

init().catch((err) => {
  root.innerHTML = `<div class="empty"><div class="empty-ico">${ic("alert", "icon-lg")}</div><div class="empty-title">Codex Monitor 初始化失败</div><div class="banner err">${esc(errMessage(err))}</div></div>`;
});
