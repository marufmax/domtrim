import { $ } from '../dom.js';
import { state } from '../state.js';

// Virtual scroll for the source view: a 120k-line paste used to dump the
// whole file into two <pre> text nodes and freeze layout. Only the lines
// in (and just around) the viewport get rendered; padding on the <pre>
// stands in for the skipped lines so the scrollbar size/position stays correct.
let srcLines = null, srcLinesRef = null, srcLineH = 18;

function measureLineHeight(){
  return parseFloat(getComputedStyle($('sourceContent')).lineHeight) || 18;
}

function lineNumbers2(from, to){
  const out = new Array(Math.max(0, to-from+1));
  for (let i=from; i<=to; i++) out[i-from] = i;
  return out.join('\n');
}

export function renderSourceVisible(){
  if (!srcLines) return;
  const body = document.querySelector('#panel-source .panel-body');
  const total = srcLines.length;
  const buffer = 30;
  const start = Math.max(0, Math.floor(body.scrollTop/srcLineH)-buffer);
  const visibleCount = Math.ceil((body.clientHeight||600)/srcLineH)+buffer*2;
  const end = Math.min(total, start+visibleCount);
  $('sourceContent').textContent = srcLines.slice(start,end).join('\n');
  $('sourceLines').textContent = lineNumbers2(start+1, end);
  const topPad = start*srcLineH, bottomPad = (total-end)*srcLineH;
  [$('sourceContent'), $('sourceLines')].forEach(el=>{
    el.style.paddingTop = (14+topPad)+'px';
    el.style.paddingBottom = (14+bottomPad)+'px';
  });
}

document.querySelector('#panel-source .panel-body').addEventListener('scroll', (()=>{
  let raf = null;
  return ()=>{ if (raf) return; raf = requestAnimationFrame(()=>{ raf=null; renderSourceVisible(); }); };
})());

export function renderSourcePanel(){
  const content = state.reconstructedHTML || state.rawHTML;
  if (content !== srcLinesRef){
    srcLinesRef = content;
    srcLines = content.split('\n');
    srcLineH = measureLineHeight();
    document.querySelector('#panel-source .panel-body').scrollTop = 0;
  }
  renderSourceVisible();
  const banner = $('sourceBanner');
  if (state.reconstructedHTML){
    banner.classList.remove('empty');
    banner.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>` +
      `<span>View-source export detected — showing the reconstructed page (${state.sourceViewerInfo.lineContentCount.toLocaleString()} lines), not the highlighter markup you pasted</span>`;
  } else {
    banner.classList.add('empty'); banner.innerHTML = '';
  }
}
