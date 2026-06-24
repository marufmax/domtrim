import { $ } from './dom.js';
import { state } from './state.js';
import { showWorkspace } from './workspace.js';
import { renderAllPanels } from './render/index.js';
import { logError } from './debug-log.js';
import {
  estimateTokens, detectSourceViewer, reconstructFromSourceViewer,
  extractStructuredData, cleanDocument, buildTree, scoreTree,
  findROICandidates, widenSingleRecordROI, findMultiSectionRoot, findAuxPanels, detectPageType,
  detectDominantRepeat, detectFields, detectTableFacts, mergeTableFacts,
  collectFormFields, buildSelectorCandidates, extractTitle, extractIcon,
  collectActions, collectEntities, collectNavigation, repeatMemberEls,
  buildSectionMap, serializeBody, assembleSummary, VERBOSITY_PROFILES,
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
  let docSource = state.rawHTML;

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
      docSource = reconstructed;
    }
  }

  state.docTitle = (doc.querySelector('title')?.textContent || '').trim();
  state.structured = extractStructuredData(doc, docSource);
  // engine.js stays Tauri-free, so it can't write the log itself — it just
  // marks failures with `.error`; route any to the on-disk debug log here.
  state.structured.filter(s => s.error).forEach(s =>
    logError(`extractStructuredData (${s.source})`, `${s.error}\nraw: ${s.raw}`)
  );
  // Defensive diagnostic: structured data came back fully empty (no entries
  // at all, not even a parse-error one) right after reconstruction. Found
  // via this exact log once already — a corrupted DOM re-parse (head ends
  // up empty, scripts get swallowed) that JSON-LD extraction is now immune
  // to (regex on the raw string), but other doc-based extraction or future
  // page types could still hit a similar corruption. Cheap, rarely fires.
  if (state.reconstructedHTML && state.structured.length === 0){
    logError('diagnostic: empty structured data', JSON.stringify({
      totalScripts: doc.querySelectorAll('script').length,
      ldJsonScripts: doc.querySelectorAll('script[type="application/ld+json"]').length,
      hasHead: !!doc.head,
      headSnippet: doc.head ? doc.head.innerHTML.slice(0, 800) : null,
    }, null, 2));
  }
  const root = cleanDocument(doc, {strip: optStrip, hidden: optHidden});
  const tree = buildTree(root, optCollapse);
  scoreTree(tree);
  state.tree = tree;

  state.candidates = findROICandidates(tree, groupMin);
  if (!state.candidates.length){
    state.candidates = [{node: tree, ratio:0, maxGroup:0, density: tree.subtreeScore/Math.max(tree.elementCount,1), candidateScore: tree.subtreeScore, reason:'whole page (no strong sub-region found)'}];
  }
  state.multiSectionRoot = findMultiSectionRoot(tree, groupMin);
  // most modals/offcanvas panels on a real site are empty Bootstrap shells
  // (a help dialog, a loading spinner) that JS fills in at runtime — they
  // never carry real content in a static HTML capture, so surfacing all of
  // them would reintroduce the token-bloat problem from the other direction.
  // Keep only ones with actual substance: real text, a real input, or a
  // labeled action button (e.g. the certification modal's Continue/Cancel).
  state.auxPanels = findAuxPanels(tree).filter(p=>
    (p.fullText||'').trim().length > 15 || p.inputCount > 0 || collectActions(p, null).length > 0
  );
  state.pageType = detectPageType(tree, groupMin, state.candidates, state.multiSectionRoot);
  // widen AFTER classification (detectPageType needs the original, narrow
  // scoring) — only single_record gets this; repeated_list/multi_section/
  // form already pick the right scope for their shape.
  if (state.pageType === 'single_record' && state.candidates.length){
    state.candidates[0] = {...state.candidates[0], node: widenSingleRecordROI(tree, state.candidates[0].node)};
  }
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
    structured: state.structured,
    title: extractTitle(roi, skip), icon: extractIcon(roi, skip),
    actions: collectActions(roi, skip), entities: collectEntities(roi, skip), navigation: collectNavigation(roi, skip)
  };
  const profile = VERBOSITY_PROFILES[state.tokenStrength] || VERBOSITY_PROFILES.high;
  const sectionsDsl  = isMultiSection ? buildSectionMap(state.multiSectionRoot.qualifying, gm, false, profile) : null;
  const sectionsHtml = isMultiSection ? buildSectionMap(state.multiSectionRoot.qualifying, gm, true,  profile) : null;
  const modalsDsl  = state.auxPanels && state.auxPanels.length ? buildSectionMap(state.auxPanels, gm, false, profile) : null;
  const modalsHtml = state.auxPanels && state.auxPanels.length ? buildSectionMap(state.auxPanels, gm, true,  profile) : null;
  state.summary     = assembleSummary({...common, format:'dsl',  sections: sectionsDsl,  modals: modalsDsl,  body: serializeBody(roi, gm, false, profile)});
  state.summaryHtml = assembleSummary({...common, format:'html', sections: sectionsHtml, modals: modalsHtml, body: serializeBody(roi, gm, true, profile)});
}
