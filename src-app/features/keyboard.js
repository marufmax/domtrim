import { $ } from '../dom.js';
import { state } from '../state.js';
import { switchTool } from '../sidebar.js';
import { showEmptyState } from '../workspace.js';
import { openCommandPalette, closeCommandPalette, isCommandPaletteOpen } from './command-palette.js';
import { openSettings, closeSettings } from './settings.js';

document.addEventListener('keydown', e=>{
  if ((e.ctrlKey||e.metaKey) && e.key==='k'){ e.preventDefault(); isCommandPaletteOpen() ? closeCommandPalette() : openCommandPalette(); return; }
  if (e.key==='Escape'){ closeCommandPalette(); closeSettings(); return; }
  if ((e.ctrlKey||e.metaKey) && e.key===','){ e.preventDefault(); openSettings(); return; }
  if (isCommandPaletteOpen()) return;
  if ((e.ctrlKey||e.metaKey) && !e.shiftKey){
    const tools = ['overview','fields','selectors','patterns','domtree','payload','source'];
    const idx = parseInt(e.key,10)-1;
    if (idx>=0 && idx<tools.length && state.rawHTML){ e.preventDefault(); switchTool(tools[idx]); }
    if (e.key==='r' || e.key==='R'){ e.preventDefault(); showEmptyState(); }
  }
});

$('clearSourceBtn').addEventListener('click', showEmptyState);
