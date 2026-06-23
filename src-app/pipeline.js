import { $ } from './dom.js';
import { state } from './state.js';
import { showWorkspace } from './workspace.js';
import { renderAllPanels } from './render/index.js';
import {
  estimateTokens, detectSourceViewer, reconstructFromSourceViewer,
  extractStructuredData, cleanDocument, buildTree, scoreTree,
  findROICandidates, findMultiSectionRoot, detectPageType,
  detectDominantRepeat, detectFields, detectTableFacts, mergeTableFacts,
  collectFormFields, buildSelectorCandidates, extractTitle, extractIcon,
  collectActions, collectEntities, collectNavigation, repeatMemberEls,
  buildSectionMap, serializeBody, assembleSummary,
} from './engine.js';

export function runPipeline(){
  if (!state.rawHTML.trim()) return;
  state.payloadEdits = {};
  state.beforeLines = state.rawHTML.split('\n').length;
  state.beforeTokens = estimateTokens(state.rawHTML);

  const groupMin    = parseInt($('optGroupMin').value, 10) || 4;
  const optStrip     = $('optStrip').checked;
  const optHidden    = $('optHidden').checked;
  const optCollapse  = $('optCollapse').checked;

  const parser = new DOMParser();
  let doc = parser.parseFromString(state.rawHTML, 'text/html');

  // a view-source / devtools-export wrapper isn't the page itself — it's a
  // syntax-highlighted picture of the page's escaped markup (one <tr> per
  // source line). Reconstruct the real page from it before anything else
  // runs, so every later stage analyzes the actual page, not its photo.
  const svInfo = detectSourceViewer(doc);
  state.sourceViewerInfo = svInfo.isSourceViewer ? svInfo : null;
  state.reconstructedHTML = null;
  if (svInfo.isSourceViewer){
    const reconstructed = reconstructFromSourceViewer(doc);
    if (reconstructed.trim()){
      state.reconstructedHTML = reconstructed;
      doc = parser.parseFromString(reconstructed, 'text/html');
    }
  }

  state.docTitle = (doc.querySelector('title')?.textContent || '').trim();
  state.structured = extractStructuredData(doc);
  const root = cleanDocument(doc, {strip: optStrip, hidden: optHidden});
  const tree = buildTree(root, optCollapse);
  scoreTree(tree);
  state.tree = tree;

  state.candidates = findROICandidates(tree, groupMin);
  if (!state.candidates.length){
    state.candidates = [{node: tree, ratio:0, maxGroup:0, density: tree.subtreeScore/Math.max(tree.elementCount,1), candidateScore: tree.subtreeScore, reason:'whole page (no strong sub-region found)'}];
  }
  state.multiSectionRoot = findMultiSectionRoot(tree, groupMin);
  state.pageType = detectPageType(tree, groupMin, state.candidates, state.multiSectionRoot);
  state.candidateIdx = 0;
  computeForSelection(groupMin);
  showWorkspace();
  renderAllPanels();
}

export function computeForSelection(groupMin){
  const gm = groupMin != null ? groupMin : (parseInt($('optGroupMin').value,10)||4);
  const candidate = state.candidates[state.candidateIdx] || state.candidates[0];
  const roi = candidate.node;
  state.repeat = detectDominantRepeat(roi, gm);
  const fsn = state.repeat ? state.repeat.members[0] : roi;
  state.fields = {};
  detectFields(fsn, state.fields);
  state.tableFacts = detectTableFacts(fsn);
  mergeTableFacts(state.fields, state.tableFacts);
  state.formFields = collectFormFields(roi);
  const isMultiSection = state.pageType === 'multi_section' && state.multiSectionRoot;
  const sourceNote = state.reconstructedHTML
    ? `view-source export detected — reconstructed ${state.sourceViewerInfo.lineContentCount.toLocaleString()} source lines into the original page before analysis`
    : null;
  const skip = repeatMemberEls(state.repeat);
  const common = {
    pageType: state.pageType,
    roiSelector: buildSelectorCandidates(roi.el).primary.selector,
    fields: state.fields, repeat: state.repeat,
    tableFacts: state.tableFacts, formFields: state.formFields, sourceNote,
    title: extractTitle(roi, skip), icon: extractIcon(roi, skip),
    actions: collectActions(roi, skip), entities: collectEntities(roi, skip), navigation: collectNavigation(roi, skip)
  };
  const sectionsDsl  = isMultiSection ? buildSectionMap(state.multiSectionRoot.qualifying, gm, false) : null;
  const sectionsHtml = isMultiSection ? buildSectionMap(state.multiSectionRoot.qualifying, gm, true)  : null;
  state.summary     = assembleSummary({...common, format:'dsl',  sections: sectionsDsl,  body: serializeBody(roi, gm, false)});
  state.summaryHtml = assembleSummary({...common, format:'html', sections: sectionsHtml, body: serializeBody(roi, gm, true)});
}
