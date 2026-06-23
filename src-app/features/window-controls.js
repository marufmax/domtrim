import { $ } from '../dom.js';

const tauriWin = window.__TAURI__ && window.__TAURI__.window;
if (!tauriWin){
  $('winControls').style.display = 'none';
} else {
  const win = tauriWin.getCurrentWindow();
  $('winMin').addEventListener('click', ()=>win.minimize());
  $('winMax').addEventListener('click', ()=>win.toggleMaximize());
  $('winClose').addEventListener('click', ()=>win.close());
}
