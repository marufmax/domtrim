import { $ } from '../dom.js';
import { state } from '../state.js';
import { escapeHtml, truncate } from '../engine.js';
import { copyText } from '../clipboard.js';
import { updateInspector } from './inspector.js';

$('copyFieldsCsvBtn').addEventListener('click', e=>{
  const keys = Object.keys(state.fields); if (!keys.length) return;
  copyText('field,value,selector,stability,confidence\n'+keys.map(k=>{const f=state.fields[k];return[k,f.value,f.selector,f.stability,Math.round((f.confidence||0)*100)+'%'].join(',');}).join('\n'), e.currentTarget);
});

export function renderFieldsPanel(){
  const container = $('fields-content');
  const fKeys = Object.keys(state.fields);
  $('fields-count').textContent = fKeys.length ? `(${fKeys.length})` : '';
  let html = '';
  if (!fKeys.length){
    html = '<div class="empty-msg">No semantic fields matched. Try a different region.</div>';
  } else {
    html = `<table class="ft"><thead><tr><th>Field</th><th>Value</th><th>Selector</th><th>Stability</th><th>Conf</th><th>Src</th><th></th></tr></thead><tbody>`;
    fKeys.forEach(k=>{
      const f = state.fields[k];
      const conf = Math.round((f.confidence||0)*100);
      const ct = conf>=85?'high':conf>=60?'medium':'low';
      const sel = k===state.selectedField ? 'sel-row' : '';
      html += `<tr class="${sel}" data-field="${escapeHtml(k)}">` +
        `<td class="f-name">${escapeHtml(k)}</td>` +
        `<td class="f-val" title="${escapeHtml(f.value)}">${escapeHtml(truncate(f.value,32))}</td>` +
        `<td class="f-sel" title="${escapeHtml(f.selector)}"><code>${escapeHtml(truncate(f.selector,36))}</code></td>` +
        `<td class="stab-${f.stability}">${f.stability}</td>` +
        `<td class="conf-${ct}">${conf}%</td>` +
        `<td style="color:var(--dim);font-size:11px">${escapeHtml(f.source||'dom')}</td>` +
        `<td><button class="f-copy" data-copy="${escapeHtml(f.selector)}">copy</button></td></tr>`;
    });
    html += '</tbody></table>';
  }
  if (state.tableFacts && state.tableFacts.length){
    html += '<div class="subhead">Table Facts</div>';
    html += `<table class="ft"><thead><tr><th>Label</th><th>Value</th><th>Selector</th></tr></thead><tbody>`;
    state.tableFacts.forEach(f=>{
      html += `<tr><td class="f-name">${escapeHtml(f.label)}</td><td class="f-val">${escapeHtml(truncate(f.value,40))}</td><td class="f-sel"><code>${escapeHtml(f.selector)}</code></td></tr>`;
    });
    html += '</tbody></table>';
  }
  container.innerHTML = html;
  container.querySelectorAll('.ft tr[data-field]').forEach(row=>{
    row.addEventListener('click',e=>{
      if (e.target.classList.contains('f-copy')) return;
      state.selectedField = row.dataset.field;
      container.querySelectorAll('.ft tr').forEach(r=>r.classList.remove('sel-row'));
      row.classList.add('sel-row');
      updateInspector({type:'field', key:state.selectedField, field:state.fields[state.selectedField]});
    });
  });
  container.querySelectorAll('.f-copy').forEach(btn=>{
    btn.addEventListener('click',e=>{ e.stopPropagation(); copyText(btn.dataset.copy, btn); });
  });
}
