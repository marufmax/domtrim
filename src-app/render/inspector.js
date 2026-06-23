import { $ } from '../dom.js';
import { truncate, escapeHtml, buildSelectorCandidates } from '../engine.js';

const FIELD_REASONING = {
  price:'Dollar amount pattern matched.', beds:'Bedroom count matched.',
  baths:'Bathroom count matched.', sqft:'Square footage matched.',
  mls:'MLS number matched.', address:'Street address matched.',
  status:'Listing status keyword.', phone:'Phone number matched.',
  email:'Email address matched.'
};

function irow(k, v){
  return `<div class="insp-row"><span class="insp-k">${escapeHtml(k)}</span><span class="insp-v">${v}</span></div>`;
}

export function updateInspector(data){
  const body = $('inspBody');
  if (!data){ body.innerHTML = '<div class="insp-empty">Select a field or element<br>to inspect.</div>'; return; }
  if (data.type === 'field'){
    const f = data.field;
    const conf = Math.round((f.confidence||0)*100);
    const ct = conf>=85?'high':conf>=60?'medium':'low';
    let html = '<div class="insp-section">Field</div>';
    html += irow('Name',data.key) + irow('Value',truncate(f.value,60)) + irow('Selector',f.selector);
    html += irow('Stability',`<span class="stab-${f.stability}">${f.stability}</span>`);
    html += irow('Confidence',`<span class="conf-${ct}">${conf}%</span>`);
    html += irow('Source', f.source||'dom');
    html += `<div class="insp-confbar"><div class="insp-confill" style="width:${conf}%"></div></div>`;
    if (f.fallbacks && f.fallbacks.length){ html += '<div class="insp-section">Fallbacks</div>'; f.fallbacks.forEach(fb=>{ html += irow('',fb); }); }
    html += '<div class="insp-section">Reasoning</div>' + irow('', FIELD_REASONING[data.key] || 'Pattern-based detection.');
    body.innerHTML = html;
  } else if (data.type === 'domnode'){
    const n = data.node; const sel = buildSelectorCandidates(n.el);
    let html = '<div class="insp-section">Element</div>';
    html += irow('Tag', n.tag);
    if (n.id) html += irow('ID', '#'+n.id);
    if (n.classes.length) html += irow('Classes', n.classes.slice(0,3).join(' '));
    html += irow('Selector', sel.primary.selector);
    html += irow('Stability', `<span class="stab-${sel.primary.stability}">${sel.primary.stability}</span>`);
    html += irow('Children', String(n.children.length));
    if (n.ownText) html += irow('Text', truncate(n.ownText,80));
    body.innerHTML = html;
  } else if (data.type === 'pattern'){
    const p = data.pattern;
    let html = '<div class="insp-section">Pattern</div>';
    html += irow('Row Selector',p.rowSel) + irow('Container',truncate(p.containerSel,60)) + irow('Occurrences',String(p.occurrences)) + irow('Full Selector',p.fullRowSel);
    body.innerHTML = html;
  }
}
