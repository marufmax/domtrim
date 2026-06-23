import { $ } from '../dom.js';
import { state } from '../state.js';
import { estimateTokens, truncate, escapeHtml, buildSelectorCandidates } from '../engine.js';
import { copyText } from '../clipboard.js';
import { switchTool } from '../sidebar.js';
import { renderFieldsPanel } from './fields.js';

$('copyOverviewBtn').addEventListener('click', e=>copyText(state.summary, e.currentTarget));

export function renderOverviewPanel(){
  const pb = $('pb-overview');
  const afterTokens = estimateTokens(state.summary);
  const pct = state.beforeTokens ? Math.round((1-afterTokens/state.beforeTokens)*100) : 0;
  const fKeys = Object.keys(state.fields);
  const candidate = state.candidates[state.candidateIdx] || state.candidates[0];
  const roiSel = candidate ? buildSelectorCandidates(candidate.node.el).primary.selector : '—';

  const rows = [
    {lbl:'Page Type',      val:state.pageType,                                  nav:null},
    {lbl:'ROI Container',  val:truncate(roiSel,48),                             nav:'structure'},
    {lbl:'Fields',         val:fKeys.length+' extracted',                       nav:'fields'},
    {lbl:'Patterns',       val:state.repeat?'1 detected':'None',                nav:'patterns'},
    {lbl:'Structured Data',val:state.structured.length?state.structured.length+' source(s)':'None', nav:'structured'},
    {lbl:'Table Facts',    val:state.tableFacts.length?state.tableFacts.length+' rows':'None',      nav:'fields'},
    {lbl:'Form Fields',    val:state.formFields.length?state.formFields.length+' inputs':'None',    nav:'fields'},
  ];

  let html = '<div class="ov-section-lbl">Analysis Summary</div>';
  rows.forEach(r=>{
    html += `<div class="ov-row"${r.nav?` data-nav="${r.nav}"`:''}>` +
      `<span class="ov-lbl">${escapeHtml(r.lbl)}</span>` +
      `<span class="ov-val">${escapeHtml(r.val)}</span></div>`;
  });

  html += '<div class="ov-section-lbl">Token Reduction</div>';
  html += `<div class="ov-row"><span class="ov-lbl">Before</span><span class="ov-val">~${state.beforeTokens.toLocaleString()} tokens</span></div>`;
  html += `<div class="ov-row"><span class="ov-lbl">After</span><span class="ov-val">~${afterTokens.toLocaleString()} tokens</span></div>`;
  html += `<div class="ov-row"><span class="ov-lbl">Reduction</span><span class="ov-val" style="color:var(--good)">${pct}%</span></div>`;

  if (fKeys.length){
    html += '<div class="ov-section-lbl">Detected Fields</div>';
    fKeys.forEach(k=>{
      const f = state.fields[k];
      html += `<div class="ov-row" data-nav="fields" data-field="${escapeHtml(k)}">` +
        `<span class="ov-lbl">${escapeHtml(k)}</span>` +
        `<span class="ov-val">${escapeHtml(truncate(f.value,40))}</span>` +
        `<span class="ov-badge stab-${f.stability}">${f.stability}</span></div>`;
    });
  }

  pb.innerHTML = html;
  pb.querySelectorAll('.ov-row[data-nav]').forEach(row=>{
    row.addEventListener('click',()=>{
      switchTool(row.dataset.nav);
      if (row.dataset.field){ state.selectedField = row.dataset.field; renderFieldsPanel(); }
    });
  });
}
