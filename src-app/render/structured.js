import { $ } from '../dom.js';
import { state } from '../state.js';
import { escapeHtml, truncate } from '../engine.js';
import { copyText } from '../clipboard.js';

export function renderStructuredPanel(){
  const pb = $('pb-structured');
  $('structured-count').textContent = state.structured.length ? `(${state.structured.length})` : '';
  $('badge-structured').textContent = state.structured.length || '0';
  if (!state.structured.length){ pb.innerHTML = '<div class="empty-msg">No JSON-LD / __NEXT_DATA__ / hydration blobs found.</div>'; return; }
  let html = '';
  state.structured.forEach((item,i)=>{
    html += `<div class="struct-data-item">` +
      `<div class="struct-data-hdr" data-idx="${i}">` +
      `<span class="struct-data-src">${escapeHtml(item.source)}</span>` +
      `<button class="ph-btn" data-copy-idx="${i}">Copy</button></div>` +
      `<pre class="struct-data-pre sel">${escapeHtml(truncate(JSON.stringify(item.json,null,2),8000))}</pre></div>`;
  });
  pb.innerHTML = html;
  pb.querySelectorAll('.struct-data-hdr').forEach(hdr=>{
    hdr.addEventListener('click', e=>{ if (e.target.matches('button')) return; hdr.closest('.struct-data-item').classList.toggle('open'); });
  });
  pb.querySelectorAll('[data-copy-idx]').forEach(btn=>{
    btn.addEventListener('click', e=>{ e.stopPropagation(); copyText(JSON.stringify(state.structured[parseInt(btn.dataset.copyIdx,10)].json,null,2), btn); });
  });
}
