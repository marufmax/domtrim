import { $ } from '../dom.js';
import { state } from '../state.js';
import { escapeHtml } from '../engine.js';
import { copyText } from '../clipboard.js';
import { showEmptyState } from '../workspace.js';
import { switchTool } from '../sidebar.js';
import { exportJSON, exportMarkdown } from '../render/payload.js';
import { openSettings } from './settings.js';

const CMD_ITEMS = [
  {ico:'▶', lbl:'New HTML — paste to analyze',  kb:'Ctrl+V', fn:()=>showEmptyState()},
  {ico:'{}', lbl:'Copy Payload',                 kb:'',       fn:()=>copyText(state.summary)},
  {ico:'↓', lbl:'Export JSON',                   kb:'',       fn:exportJSON},
  {ico:'↓', lbl:'Export Markdown',                kb:'',       fn:exportMarkdown},
  {ico:'◈', lbl:'View → Overview',                kb:'Ctrl+1', fn:()=>switchTool('overview')},
  {ico:'≡', lbl:'View → Fields',                  kb:'Ctrl+2', fn:()=>switchTool('fields')},
  {ico:'#', lbl:'View → Selectors',               kb:'Ctrl+3', fn:()=>switchTool('selectors')},
  {ico:'∿', lbl:'View → Patterns',                kb:'Ctrl+4', fn:()=>switchTool('patterns')},
  {ico:'⊢', lbl:'View → DOM Tree',                kb:'Ctrl+5', fn:()=>switchTool('domtree')},
  {ico:'{}', lbl:'View → Payload',                kb:'Ctrl+6', fn:()=>switchTool('payload')},
  {ico:'<>', lbl:'View → Source',                 kb:'Ctrl+7', fn:()=>switchTool('source')},
  {ico:'⚙', lbl:'Open Settings',                  kb:'Ctrl+,', fn:openSettings},
  {ico:'✕', lbl:'Clear / Reset',                  kb:'Ctrl+R', fn:()=>showEmptyState()},
];
let cmdHi = 0, cmdFiltered = CMD_ITEMS;

export function openCommandPalette(){
  $('cmdpalette').classList.add('visible');
  $('cmdInput').value = '';
  renderCmdList('');
  $('cmdInput').focus();
}
export function closeCommandPalette(){ $('cmdpalette').classList.remove('visible'); }
export function isCommandPaletteOpen(){ return $('cmdpalette').classList.contains('visible'); }

function renderCmdList(q){
  const lq = q.toLowerCase();
  cmdFiltered = CMD_ITEMS.filter(c=>!lq||c.lbl.toLowerCase().includes(lq));
  cmdHi = 0;
  let html = '';
  cmdFiltered.forEach((c,i)=>{
    html += `<div class="cmd-item${i===0?' hi':''}" data-idx="${i}">` +
      `<span class="cmd-ico">${escapeHtml(c.ico)}</span>` +
      `<span class="cmd-lbl">${escapeHtml(c.lbl)}</span>` +
      (c.kb?`<span class="cmd-kb">${escapeHtml(c.kb)}</span>`:'') +
      `</div>`;
  });
  $('cmdList').innerHTML = html || '<div class="cmd-item" style="color:var(--dim)">No results</div>';
}
function execCmd(idx){ const item = cmdFiltered[idx]; if (item){ closeCommandPalette(); item.fn(); } }
function refreshCmdHi(){ document.querySelectorAll('#cmdList .cmd-item').forEach((el,i)=>el.classList.toggle('hi', i===cmdHi)); }

$('cmdInput').addEventListener('input', e=>renderCmdList(e.target.value));
$('cmdInput').addEventListener('keydown', e=>{
  if (e.key==='ArrowDown'){ cmdHi = Math.min(cmdHi+1, cmdFiltered.length-1); refreshCmdHi(); e.preventDefault(); }
  if (e.key==='ArrowUp'){ cmdHi = Math.max(cmdHi-1, 0); refreshCmdHi(); e.preventDefault(); }
  if (e.key==='Enter') execCmd(cmdHi);
  if (e.key==='Escape') closeCommandPalette();
});
$('cmdList').addEventListener('click', e=>{
  const item = e.target.closest('.cmd-item'); if (item) execCmd(parseInt(item.dataset.idx,10));
});
$('cmdpalette').addEventListener('click', e=>{
  if (e.target === $('cmdpalette')) closeCommandPalette();
});
