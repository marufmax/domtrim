import { $ } from '../dom.js';
import { state } from '../state.js';
import { escapeHtml, truncate, collectAllPatterns } from '../engine.js';
import { updateInspector } from './inspector.js';

export function renderPatternsPanel(groupMin){
  const pb = $('pb-patterns');
  if (!state.tree){ pb.innerHTML = '<div class="empty-msg">No tree data.</div>'; return; }
  const patterns = collectAllPatterns(state.tree, groupMin);
  $('patterns-count').textContent = patterns.length ? `(${patterns.length})` : '';
  if (!patterns.length){ pb.innerHTML = '<div class="empty-msg">No repeating patterns found at current threshold.</div>'; return; }
  let html = '';
  patterns.forEach(p=>{
    const structLines = p.struct ? p.struct.split('\n').map((l,i)=>(i===0?'':'  ')+'└─ '+l).join('\n') : '';
    html += `<div class="patrow">` +
      `<div class="patrow-head"><span class="pat-sel">${escapeHtml(p.rowSel)}</span><span class="pat-count">${p.occurrences} occurrences</span></div>` +
      `<div style="font:11px/1 var(--mono);color:var(--dim);margin-bottom:4px">in: ${escapeHtml(truncate(p.containerSel,60))}</div>` +
      (structLines ? `<pre class="pat-struct">${escapeHtml(structLines)}</pre>` : '') +
      `</div>`;
  });
  pb.innerHTML = html;
  pb.querySelectorAll('.patrow').forEach((row,i)=>{
    row.addEventListener('click',()=>updateInspector({type:'pattern', pattern:patterns[i]}));
  });
}
