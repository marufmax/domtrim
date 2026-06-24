// Persistent error log. Two surfaces: an in-memory bag shown directly in
// the app (badge + panel, so a parse failure doesn't just vanish silently
// the way it used to), and a plain-text file in the OS temp dir (e.g.
// /tmp on macOS, via Tauri's fs plugin, capability fs:allow-temp-write —
// a build-time capability declaration, not a runtime permission prompt;
// switching base dirs doesn't change that, $TEMP is just easier to find).
import { mkdir, writeTextFile, exists } from '@tauri-apps/plugin-fs';
import { tempDir } from '@tauri-apps/api/path';

const LOG_FILE = 'domtrim-debug.log';
const isTauri = !!window.__TAURI_INTERNALS__ || !!window.__TAURI__;
const errorBag = [];

export function getErrorBag(){ return errorBag; }

function escapeHtml(s){ return String(s).replace(/[&<>]/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c])); }

function renderBadge(){
  const badge = document.getElementById('errorBadge');
  if (!badge) return;
  badge.style.display = errorBag.length ? 'flex' : 'none';
  const count = document.getElementById('errorBadgeCount');
  if (count) count.textContent = errorBag.length;
}

function renderPanel(){
  const list = document.getElementById('errorLogList');
  if (!list) return;
  list.innerHTML = errorBag.length
    ? errorBag.map(e=>
        `<div class="error-log-item">` +
        `<div class="error-log-time">${escapeHtml(e.time)} — ${escapeHtml(e.context)}</div>` +
        `<pre class="error-log-msg">${escapeHtml(e.message)}</pre></div>`
      ).join('')
    : '<div class="empty-msg">No errors logged.</div>';
}

export async function logError(context, error){
  const message = error instanceof Error ? (error.stack || error.message) : String(error);
  const entry = {time: new Date().toISOString(), context, message};
  errorBag.push(entry);
  renderBadge();
  renderPanel();
  console.error(`[debug-log] ${context}`, error);
  if (!isTauri) return; // running in a plain browser (no Tauri runtime) — UI + console only
  try{
    const dir = await tempDir();
    if (!(await exists(dir))) await mkdir(dir, {recursive: true});
    await writeTextFile(`${dir}/${LOG_FILE}`, `[${entry.time}] ${context}: ${message}\n`, {append: true});
  }catch(e){
    console.error('[debug-log] failed to write log file', e);
  }
}

// debug-only escape hatch — dumps an arbitrary string to a file in $TEMP so
// it can be inspected outside the (virtualized, unreliable for large docs)
// Source tab. The console can't `import()` a bare package name (only the
// bundler resolves those), so this wraps the already-imported fs functions
// instead of asking for a fresh import from the console.
window.__domtrimDumpFile = async function(filename, content){
  const dir = await tempDir();
  const path = `${dir}/${filename}`;
  await writeTextFile(path, content || '');
  return path;
};

window.addEventListener('error', e => logError('window.onerror', e.error || e.message));
window.addEventListener('unhandledrejection', e => logError('unhandledrejection', e.reason));

// ── badge/panel wiring ──────────────────────────────────────────────
document.getElementById('errorBadge')?.addEventListener('click', ()=>{
  renderPanel();
  document.getElementById('errorLogPanel').classList.add('visible');
});
document.getElementById('errorLogClose')?.addEventListener('click', ()=>{
  document.getElementById('errorLogPanel').classList.remove('visible');
});
document.getElementById('errorLogClear')?.addEventListener('click', ()=>{
  errorBag.length = 0;
  renderBadge();
  renderPanel();
});
document.getElementById('errorLogCopy')?.addEventListener('click', ()=>{
  const text = errorBag.map(e=>`[${e.time}] ${e.context}: ${e.message}`).join('\n\n');
  navigator.clipboard.writeText(text).catch(()=>{});
});
