import { $ } from './dom.js';
import { state, resetState } from './state.js';

export function showWorkspace(){
  $('emptyState').style.display = 'none';
  $('workspace').classList.add('visible');
}

export function showEmptyState(){
  $('workspace').classList.remove('visible');
  $('emptyState').style.display = '';
  resetState();
  document.querySelectorAll('.ph-tab[data-view]').forEach(t=>t.classList.toggle('active', t.dataset.view==='dsl'));
  $('tbPageType').textContent = '—';
  $('tbPageType').classList.remove('has-data');
}
