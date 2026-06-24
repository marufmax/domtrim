import { $ } from '../dom.js';
import { state } from '../state.js';
import { estimateTokens } from '../engine.js';
import { downloadBlob } from '../clipboard.js';
import { renderAIPromptMeta } from '../features/ai-prompt.js';
import { showEmptyState } from '../workspace.js';
import { computeForSelection } from '../pipeline.js';

export function buildJSONPayload(){
  const data = {
    pageType: state.pageType, fields: state.fields, repeat: state.repeat,
    tableFacts: state.tableFacts, formFields: state.formFields,
    structured: state.structured, payload: state.summary
  };
  return JSON.stringify(data, null, 2);
}

export function buildMarkdownPayload(){
  let md = `# DOMTrim Output\n\n**Page Type:** ${state.pageType}\n\n`;
  const fKeys = Object.keys(state.fields);
  if (fKeys.length){
    md += `## Detected Fields\n\n`;
    fKeys.forEach(k=>{ const f = state.fields[k]; md += `- **${k}**: \`${f.value}\` (selector: \`${f.selector}\`, confidence: ${Math.round((f.confidence||0)*100)}%)\n`; });
    md += '\n';
  }
  if (state.repeat) md += `## Repeating Structure\n\n- **Row Selector:** \`${state.repeat.fullRowSelector}\`\n- **Occurrences:** ${state.repeat.occurrences}\n\n`;
  md += `## DOM Snapshot\n\n\`\`\`\n${state.summary}\n\`\`\`\n`;
  return md;
}

export function currentPayloadContent(){
  if (state.payloadEdits[state.payloadView] != null) return state.payloadEdits[state.payloadView];
  if (state.payloadView === 'markdown') return buildMarkdownPayload();
  if (state.payloadView === 'json') return buildJSONPayload();
  if (state.payloadView === 'html') return state.summaryHtml;
  return state.summary;
}

export function setPayloadEditing(on){
  state.payloadEditing = on;
  const el = $('payloadContent');
  if (on) el.textContent = currentPayloadContent(); // drop highlight spans, edit raw text
  el.contentEditable = on ? 'true' : 'false';
  el.classList.toggle('editing', on);
  $('editPayloadBtn').classList.toggle('accent', on);
  $('editPayloadBtn').lastChild.textContent = on ? 'Done' : 'Edit';
  if (on) el.focus();
  updateStrengthControls();
}

// ── token strength (High/Medium/Low verbosity of the dom_snapshot body) ──
function updateStrengthControls(){
  const locked = state.payloadEditing || state.payloadEdits[state.payloadView] != null;
  document.querySelectorAll('.ph-strength-btn').forEach(btn=>{
    btn.classList.toggle('active', btn.dataset.strength === state.tokenStrength);
    btn.disabled = locked;
  });
}
try{ state.tokenStrength = localStorage.getItem('domtrim-token-strength') || 'high'; }catch(e){}
updateStrengthControls();
document.querySelectorAll('.ph-strength-btn').forEach(btn=>{
  btn.addEventListener('click', ()=>{
    if (btn.disabled || btn.dataset.strength === state.tokenStrength) return;
    state.tokenStrength = btn.dataset.strength;
    try{ localStorage.setItem('domtrim-token-strength', state.tokenStrength); }catch(e){}
    updateStrengthControls();
    if (state.rawHTML.trim()){
      computeForSelection(parseInt($('optGroupMin').value,10)||4);
      renderPayloadPanel();
      renderAIPromptMeta();
    }
  });
});

export function lineNumbers(text){
  const n = (text ? text.split('\n').length : 1);
  const out = new Array(n);
  for (let i=0; i<n; i++) out[i] = i+1;
  return out.join('\n');
}

const PAYLOAD_LANG = {dsl:'domtrimdsl', html:'markup', markdown:'markdown', json:'json'};

export function renderPayloadPanel(){
  const content = currentPayloadContent();
  const pre = $('payloadContent');
  if (state.payloadEditing){
    pre.textContent = content;
  } else if (window.Prism){
    const lang = PAYLOAD_LANG[state.payloadView] || 'domtrimdsl';
    pre.innerHTML = window.Prism.highlight(content, window.Prism.languages[lang], lang);
  } else {
    pre.textContent = content;
  }
  $('payloadLines').textContent = lineNumbers(content);
  renderPayloadBanner();
  $('payloadSearchInput').disabled = state.payloadEditing;
  const q = $('payloadSearchInput').value.trim();
  if (!state.payloadEditing && q) runSearch(q); else { searchMatches = []; searchIndex = -1; updateSearchCount(); }
  updateStrengthControls();
}

// ── search (within the current payload tab) ─────────────────────────
let searchMatches = [], searchIndex = -1;

function clearSearchHighlights(){
  const pre = $('payloadContent');
  pre.querySelectorAll('mark.search-hit').forEach(m=>{ m.replaceWith(document.createTextNode(m.textContent)); });
  pre.normalize();
}

function runSearch(query){
  clearSearchHighlights();
  searchMatches = [];
  searchIndex = -1;
  if (!query){ updateSearchCount(); return; }
  const pre = $('payloadContent');
  const lcQuery = query.toLowerCase();
  const walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT, null);
  const textNodes = [];
  let n; while ((n = walker.nextNode())) textNodes.push(n);
  textNodes.forEach(node=>{
    const text = node.textContent;
    const lcText = text.toLowerCase();
    if (!lcText.includes(lcQuery)) return;
    const frag = document.createDocumentFragment();
    let last = 0, idx;
    while ((idx = lcText.indexOf(lcQuery, last)) !== -1){
      if (idx > last) frag.appendChild(document.createTextNode(text.slice(last, idx)));
      const mark = document.createElement('mark');
      mark.className = 'search-hit';
      mark.textContent = text.slice(idx, idx+query.length);
      frag.appendChild(mark);
      searchMatches.push(mark);
      last = idx + query.length;
    }
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    node.replaceWith(frag);
  });
  updateSearchCount();
  if (searchMatches.length) goToMatch(0);
}

function updateSearchCount(){
  const hasQuery = $('payloadSearchInput').value.trim().length > 0;
  $('payloadSearchCount').textContent = searchMatches.length ? `${searchIndex+1}/${searchMatches.length}` : (hasQuery ? '0/0' : '');
}

function goToMatch(i){
  if (!searchMatches.length) return;
  if (searchIndex>=0 && searchMatches[searchIndex]) searchMatches[searchIndex].classList.remove('active');
  searchIndex = (i + searchMatches.length) % searchMatches.length;
  const mark = searchMatches[searchIndex];
  mark.classList.add('active');
  updateSearchCount();
  if (mark.scrollIntoView) mark.scrollIntoView({block:'center'});
}

$('payloadSearchInput').addEventListener('input', e=>{ if (!state.payloadEditing) runSearch(e.target.value.trim()); });
$('payloadSearchInput').addEventListener('keydown', e=>{
  if (e.key==='Enter'){ e.preventDefault(); goToMatch(searchIndex + (e.shiftKey ? -1 : 1)); }
});
$('payloadSearchNext').addEventListener('click', ()=>goToMatch(searchIndex+1));
$('payloadSearchPrev').addEventListener('click', ()=>goToMatch(searchIndex-1));

export function renderPayloadBanner(){
  const banner = $('payloadBanner');
  if (!state.beforeTokens){ banner.classList.add('empty'); banner.innerHTML = ''; return; }
  const afterTokens = estimateTokens(currentPayloadContent());
  const pct = Math.round((1-afterTokens/state.beforeTokens)*100);
  banner.classList.remove('empty');
  banner.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="19 12 12 19 5 12"/><line x1="12" y1="19" x2="12" y2="5"/></svg>` +
    `<span>~${state.beforeTokens.toLocaleString()} to ~${afterTokens.toLocaleString()} tokens · ${pct>0?'-'+pct+'%':pct+'%'}</span>`;
}

export function exportJSON(){ downloadBlob(buildJSONPayload(), 'domtrim-output.json', 'application/json'); }
export function exportMarkdown(){ downloadBlob(buildMarkdownPayload(), 'domtrim-output.md', 'text/markdown'); }
export function exportCurrentPayload(){
  if (state.payloadView === 'markdown') downloadBlob(buildMarkdownPayload(), 'domtrim-output.md', 'text/markdown');
  else if (state.payloadView === 'json') downloadBlob(buildJSONPayload(), 'domtrim-output.json', 'application/json');
  else downloadBlob(state.summary, 'domtrim-output.yaml', 'text/yaml');
}

// ── wiring ──────────────────────────────────────────────────────────
import { copyText } from '../clipboard.js';

$('copyPayloadBtn').addEventListener('click', e=>copyText(currentPayloadContent(), e.currentTarget));
$('exportPayloadBtn').addEventListener('click', exportCurrentPayload);
$('newPayloadBtn').addEventListener('click', showEmptyState);
$('editPayloadBtn').addEventListener('click', ()=>{
  if (state.payloadEditing){
    state.payloadEdits[state.payloadView] = $('payloadContent').textContent;
    setPayloadEditing(false);
    renderPayloadPanel();
  } else {
    setPayloadEditing(true);
  }
});
$('payloadContent').addEventListener('input', ()=>{
  if (!state.payloadEditing) return;
  $('payloadLines').textContent = lineNumbers($('payloadContent').textContent);
});
document.querySelectorAll('.ph-tab[data-view]').forEach(tab=>{
  tab.addEventListener('click', ()=>{
    if (state.payloadEditing){
      state.payloadEdits[state.payloadView] = $('payloadContent').textContent;
      setPayloadEditing(false);
    }
    state.payloadView = tab.dataset.view;
    document.querySelectorAll('.ph-tab[data-view]').forEach(t=>t.classList.toggle('active', t===tab));
    renderPayloadPanel();
    renderAIPromptMeta();
  });
});
