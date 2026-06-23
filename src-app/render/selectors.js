import { $ } from '../dom.js';
import { state } from '../state.js';
import { escapeHtml } from '../engine.js';
import { updateInspector } from './inspector.js';

function stars(s){ return s==='high' ? '★★★★★' : s==='medium' ? '★★★☆☆' : '★★☆☆☆'; }

export function renderSelectorsPanel(){
  const pb = $('pb-selectors');
  const fKeys = Object.keys(state.fields);
  if (!fKeys.length){ pb.innerHTML = '<div class="empty-msg">No selectors detected.</div>'; return; }
  let html = '';
  fKeys.forEach(k=>{
    const f = state.fields[k];
    const alts = f.fallbacks || [];
    html += `<div class="selrow" data-field="${escapeHtml(k)}">` +
      `<div class="selrow-head">` +
      `<span class="sel-fieldname">${escapeHtml(k)}</span>` +
      `<span class="sel-primary sel">${escapeHtml(f.selector)}</span>` +
      `<span class="sel-stars">${stars(f.stability)}</span></div>`;
    if (alts.length){
      html += `<div class="sel-alts">`;
      alts.forEach(a=>{ html += `<span class="sel-alt sel">↳ ${escapeHtml(a)}</span>`; });
      html += `</div>`;
    }
    html += `</div>`;
  });
  pb.innerHTML = html;
  pb.querySelectorAll('.selrow').forEach(row=>{
    row.addEventListener('click',()=>{
      row.classList.toggle('expanded');
      const k = row.dataset.field;
      if (state.fields[k]) updateInspector({type:'field', key:k, field:state.fields[k]});
    });
  });
}
