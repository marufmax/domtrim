import { state } from '../state.js';
import { runPipeline } from '../pipeline.js';
import { switchTool } from '../sidebar.js';

function processHTML(html){
  if (!html || !html.trim()) return;
  state.rawHTML = html;
  runPipeline();
  switchTool('payload');
}

document.addEventListener('dragover', e=>{ e.preventDefault(); document.body.classList.add('drag-active'); });
document.addEventListener('dragleave', e=>{ if (!e.relatedTarget) document.body.classList.remove('drag-active'); });
document.addEventListener('drop', e=>{
  e.preventDefault(); document.body.classList.remove('drag-active');
  if (e.dataTransfer.files.length){
    const reader = new FileReader();
    reader.onload = ev=>processHTML(ev.target.result);
    reader.readAsText(e.dataTransfer.files[0]);
    return;
  }
  processHTML(e.dataTransfer.getData('text/html') || e.dataTransfer.getData('text/plain'));
});

document.addEventListener('paste', e=>{
  const tgt = e.target;
  if (tgt && (tgt.tagName==='INPUT'||tgt.tagName==='TEXTAREA') && tgt.id!=='pasteInput') return;
  const text = e.clipboardData.getData('text/html') || e.clipboardData.getData('text/plain');
  if (text && text.trim()) processHTML(text);
});
