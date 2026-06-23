import { $ } from '../dom.js';
import { state } from '../state.js';

export function updateTitlebarLabel(){
  $('tbPageType').textContent = state.docTitle || state.pageType;
  $('tbPageType').classList.add('has-data');
}
