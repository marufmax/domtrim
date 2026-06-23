import { $ } from '../dom.js';

// Sidebar collapses to icon-only once dragged below `collapseBelow`.
function makeResizer(handle, varName, {min, max, reverse, collapseBelow, collapseEl}){
  handle.addEventListener('mousedown', e=>{
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(varName));
    handle.classList.add('resizing');
    function onMove(e2){
      const delta = reverse ? (startX - e2.clientX) : (e2.clientX - startX);
      const w = Math.max(min, Math.min(max, startWidth + delta));
      document.documentElement.style.setProperty(varName, w+'px');
      if (collapseEl) collapseEl.classList.toggle('collapsed', w <= collapseBelow);
    }
    function onUp(){
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      handle.classList.remove('resizing');
    }
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });
}

makeResizer($('sidebarResizer'), '--sidebar-w', {min:44, max:320, collapseBelow:92, collapseEl:$('sidebar')});
makeResizer($('inspectorResizer'), '--inspector-w', {min:160, max:400, reverse:true});
