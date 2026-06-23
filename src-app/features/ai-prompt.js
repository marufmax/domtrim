import { $ } from '../dom.js';
import { state } from '../state.js';
import { escapeHtml } from '../engine.js';
import { copyText } from '../clipboard.js';
import { currentPayloadContent } from '../render/payload.js';

function loadSavedPrompts(){
  try{ return JSON.parse(localStorage.getItem('domtrim-prompts')||'[]'); }catch(e){ return []; }
}
function saveSavedPromptsList(list){
  try{ localStorage.setItem('domtrim-prompts', JSON.stringify(list)); }catch(e){}
}

export function renderSavedPromptsList(){
  const list = loadSavedPrompts();
  const el = $('aipList');
  if (!list.length){ el.innerHTML = '<div class="aip-empty">No saved prompts yet.</div>'; return; }
  el.innerHTML = list.map(p=>
    `<div class="aip-item" data-id="${p.id}"><span class="aip-item-name">${escapeHtml(p.name)}</span>` +
    `<button class="aip-item-del" data-id="${p.id}" title="Delete"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button></div>`
  ).join('');
  el.querySelectorAll('.aip-item').forEach(row=>{
    row.addEventListener('click', e=>{
      if (e.target.closest('.aip-item-del')) return;
      const p = loadSavedPrompts().find(x=>String(x.id)===String(row.dataset.id));
      if (p){ $('aipInstructions').value = p.body; persistDraft(); }
    });
  });
  el.querySelectorAll('.aip-item-del').forEach(btn=>{
    btn.addEventListener('click', e=>{
      e.stopPropagation();
      saveSavedPromptsList(loadSavedPrompts().filter(x=>String(x.id)!==String(btn.dataset.id)));
      renderSavedPromptsList();
    });
  });
}

export function persistDraft(){
  try{ localStorage.setItem('domtrim-prompt-draft', $('aipInstructions').value); }catch(e){}
}
export function restoreDraft(){
  let v=''; try{ v = localStorage.getItem('domtrim-prompt-draft')||''; }catch(e){}
  $('aipInstructions').value = v;
}

export function composeFullPrompt(){
  const instructions = $('aipInstructions').value.trim();
  const label = state.payloadView==='markdown'?'Markdown':state.payloadView==='json'?'JSON':state.payloadView==='html'?'HTML':'AI payload';
  return (instructions?instructions+'\n\n':'')+`--- Page payload (${label}) ---\n`+currentPayloadContent();
}

export function renderAIPromptMeta(){
  const label = state.payloadView==='markdown'?'Markdown':state.payloadView==='json'?'JSON':state.payloadView==='html'?'HTML':'AI payload';
  $('aipMeta').textContent = state.summary ? `Payload included: ${label} view (live)` : 'Paste a page to include its payload.';
}

$('aipInstructions').addEventListener('input', persistDraft);
$('aipSaveBtn').addEventListener('click', ()=>{
  const nameInput = $('aipSaveName');
  const name = nameInput.value.trim();
  const body = $('aipInstructions').value.trim();
  if (!name||!body) return;
  const list = loadSavedPrompts();
  list.push({id:Date.now(), name, body});
  saveSavedPromptsList(list);
  nameInput.value = '';
  renderSavedPromptsList();
});
$('aipSaveName').addEventListener('keydown', e=>{
  if (e.key==='Enter') $('aipSaveBtn').click();
});
$('aipCopyBtn').addEventListener('click', e=>copyText(composeFullPrompt(), e.currentTarget));

restoreDraft();
renderSavedPromptsList();
