import { $ } from '../dom.js';
import { updateTitlebarLabel } from './titlebar.js';
import { renderOverviewPanel } from './overview.js';
import { renderFieldsPanel } from './fields.js';
import { renderSelectorsPanel } from './selectors.js';
import { renderPatternsPanel } from './patterns.js';
import { renderStructurePanel } from './structure.js';
import { renderPayloadPanel } from './payload.js';
import { renderSourcePanel } from './source.js';
import { renderStructuredPanel } from './structured.js';
import { renderDomTreePanel } from './domtree.js';
import { renderAIPromptMeta } from '../features/ai-prompt.js';
import { updateBadges } from './badges.js';

export function renderAllPanels(){
  const groupMin = parseInt($('optGroupMin').value,10) || 4;
  updateTitlebarLabel();
  renderOverviewPanel();
  renderFieldsPanel();
  renderSelectorsPanel();
  renderPatternsPanel(groupMin);
  renderStructurePanel();
  renderPayloadPanel();
  renderSourcePanel();
  renderStructuredPanel();
  renderDomTreePanel();
  renderAIPromptMeta();
  updateBadges(groupMin);
}
