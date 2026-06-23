import { $ } from '../dom.js';
import { state } from '../state.js';
import { escapeHtml, nodeLabel } from '../engine.js';
import { computeForSelection } from '../pipeline.js';
import { renderAllPanels } from './index.js';

export function renderStructurePanel(){
  const pb = $('pb-structure');
  if (!state.candidates.length){ pb.innerHTML = '<div class="empty-msg">No candidates found.</div>'; return; }
  $('badge-regions').textContent = state.candidates.length;
  let html = '';
  state.candidates.forEach((c,i)=>{
    html += `<div class="struct-row ${i===state.candidateIdx?'sel':''}" data-idx="${i}">` +
      `<div class="struct-lbl">${escapeHtml(nodeLabel(c.node))}</div>` +
      `<div class="struct-reason">${escapeHtml(c.reason)}</div></div>`;
  });
  pb.innerHTML = html;
  pb.querySelectorAll('.struct-row').forEach(row=>{
    row.addEventListener('click',()=>{
      state.candidateIdx = parseInt(row.dataset.idx,10);
      const gm = parseInt($('optGroupMin').value,10)||4;
      computeForSelection(gm);
      renderAllPanels();
    });
  });
}
