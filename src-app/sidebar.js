import { $ } from './dom.js';
import { state } from './state.js';
import { renderAIPromptMeta } from './features/ai-prompt.js';
import { renderSourceVisible } from './render/source.js';

export function switchTool(name){
  state.activeTool = name;
  document.querySelectorAll('.sb-tool[data-tool]').forEach(t=>t.classList.toggle('active', t.dataset.tool===name));
  document.querySelectorAll('.panel').forEach(p=>p.classList.toggle('active', p.id==='panel-'+name));
  const isPayload = name==='payload';
  $('inspector').style.display = name==='source' ? 'none' : 'flex';
  $('inspBody').style.display = isPayload ? 'none' : '';
  $('aipBody').style.display = isPayload ? 'flex' : 'none';
  $('inspTitle').textContent = isPayload ? 'AI Prompt' : 'Inspector';
  if (isPayload) renderAIPromptMeta();
  if (name==='source') renderSourceVisible();
}

document.querySelectorAll('.sb-tool[data-tool]').forEach(t=>{
  t.addEventListener('click', ()=>switchTool(t.dataset.tool));
});
