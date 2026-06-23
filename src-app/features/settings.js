import { $ } from '../dom.js';
import { state } from '../state.js';
import { runPipeline } from '../pipeline.js';

export function openSettings(){ $('settingsSheet').classList.add('visible'); }
export function closeSettings(){ $('settingsSheet').classList.remove('visible'); }

$('settingsClose').addEventListener('click', closeSettings);
$('settingsSbBtn').addEventListener('click', openSettings);
[$('optStrip'), $('optHidden'), $('optCollapse'), $('optGroupMin')].forEach(ctrl=>{
  ctrl.addEventListener('change', ()=>{ if (state.rawHTML) runPipeline(); });
});

$('optLightMode').checked = document.documentElement.classList.contains('light');
$('optLightMode').addEventListener('change', e=>{
  document.documentElement.classList.toggle('light', e.target.checked);
  try{ localStorage.setItem('domtrim-theme', e.target.checked ? 'light' : 'dark'); }catch(err){}
});

function applyFontScale(pct){
  document.body.style.zoom = (pct/100);
}
let savedScale = '100';
try{ savedScale = localStorage.getItem('domtrim-font-scale') || '100'; }catch(e){}
$('optFontScale').value = savedScale;
applyFontScale(parseInt(savedScale,10));
$('optFontScale').addEventListener('change', e=>{
  applyFontScale(parseInt(e.target.value,10));
  try{ localStorage.setItem('domtrim-font-scale', e.target.value); }catch(err){}
});
