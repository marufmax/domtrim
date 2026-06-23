import { $ } from '../dom.js';
import { state } from '../state.js';
import { truncate, isHashedClass } from '../engine.js';
import { updateInspector } from './inspector.js';

function makeTreeLine(node, depth){
  const line = document.createElement('div');
  line.className = 'dom-line';
  line.style.paddingLeft = (8+depth*14)+'px';
  const toggle = document.createElement('span'); toggle.className = 'dom-toggle';
  toggle.textContent = (node.children && node.children.length) ? '▶' : ' ';
  const tagSp = document.createElement('span'); tagSp.className = 'dom-tag'; tagSp.textContent = node.tag;
  line.appendChild(toggle); line.appendChild(tagSp);
  if (node.id){ const s = document.createElement('span'); s.className = 'dom-id'; s.textContent = '#'+node.id; line.appendChild(s); }
  const sc = (node.classes||[]).filter(c=>!isHashedClass(c)).slice(0,2);
  if (sc.length){ const s = document.createElement('span'); s.className = 'dom-cls'; s.textContent = '.'+sc.join('.'); line.appendChild(s); }
  if (node.ownText){ const s = document.createElement('span'); s.className = 'dom-txt'; s.textContent = ' "'+truncate(node.ownText,50)+'"'; line.appendChild(s); }
  return {line, toggle};
}

function makeTreeNode(node, depth){
  const div = document.createElement('div'); div.className = 'dom-node';
  const {line, toggle} = makeTreeLine(node, depth);
  div.appendChild(line);
  const hasKids = node.children && node.children.length > 0;
  if (hasKids){
    const ch = document.createElement('div'); ch.className = 'dom-children';
    div._ch = ch; div._rendered = false; div.appendChild(ch);
    const doExpand = ()=>{
      if (!div._rendered){
        node.children.slice(0,300).forEach(c=>ch.appendChild(makeTreeNode(c,depth+1)));
        if (node.children.length>300){
          const m = document.createElement('div');
          m.style.cssText = `padding:3px 8px;font:11px/1 var(--mono);color:var(--dim);padding-left:${8+(depth+1)*14}px`;
          m.textContent = `… ${node.children.length-300} more`;
          ch.appendChild(m);
        }
        div._rendered = true;
      }
      const open = div.classList.toggle('open');
      toggle.textContent = open ? '▼' : '▶';
    };
    toggle.addEventListener('click', e=>{ e.stopPropagation(); doExpand(); });
    line.addEventListener('click', ()=>{ doExpand(); updateInspector({type:'domnode', node}); });
  } else {
    line.addEventListener('click', ()=>updateInspector({type:'domnode', node}));
  }
  return div;
}

export function renderDomTreePanel(){
  const pb = $('pb-domtree');
  if (!state.candidates.length){ pb.innerHTML = '<div class="empty-msg">No tree data.</div>'; return; }
  const roi = (state.candidates[state.candidateIdx] || state.candidates[0]).node;
  pb.innerHTML = '';
  const wrapper = document.createElement('div'); wrapper.className = 'dom-tree';
  const root = makeTreeNode(roi, 0);
  if (roi.children && roi.children.length){
    roi.children.slice(0,300).forEach(c=>root._ch.appendChild(makeTreeNode(c,1)));
    root._rendered = true; root.classList.add('open');
    const t = root.querySelector('.dom-toggle'); if (t) t.textContent = '▼';
  }
  wrapper.appendChild(root); pb.appendChild(wrapper);

  $('expandAllBtn').onclick = ()=>{
    pb.querySelectorAll('.dom-node').forEach(n=>{
      n.classList.add('open');
      const t = n.querySelector(':scope>.dom-line .dom-toggle');
      if (t && t.textContent.trim()) t.textContent = '▼';
    });
  };
  $('collapseAllBtn').onclick = ()=>{
    pb.querySelectorAll('.dom-node').forEach(n=>{
      if (n!==root) n.classList.remove('open');
      const t = n.querySelector(':scope>.dom-line .dom-toggle');
      if (t && t.textContent.trim()) t.textContent = '▶';
    });
    root.classList.add('open');
    const rt = root.querySelector(':scope>.dom-line .dom-toggle');
    if (rt) rt.textContent = '▼';
  };
}
