import { $ } from '../dom.js';
import { state } from '../state.js';
import { collectAllPatterns } from '../engine.js';

export function updateBadges(groupMin){
  const fc = Object.keys(state.fields).length;
  const pats = state.tree ? collectAllPatterns(state.tree, groupMin||4) : [];
  $('badge-fields').textContent = fc || '0';
  $('badge-selectors').textContent = fc || '0';
  $('badge-patterns').textContent = pats.length || '0';
}
