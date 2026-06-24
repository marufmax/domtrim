// Central app state — replaces ~20 scattered module-level `let` variables.
// Plain mutable object, no pub-sub: every mutation site already explicitly
// calls the relevant render function right after, so a subscription layer
// would just be ceremony with nothing to subscribe.
export const state = {
  rawHTML: '',
  tree: null,
  candidates: [],
  pageType: 'unknown',
  docTitle: '',
  candidateIdx: 0,
  summary: '',
  summaryHtml: '',
  fields: {},
  tableFacts: [],
  structured: [],
  repeat: null,
  formFields: [],
  multiSectionRoot: null,
  sourceViewerInfo: null,
  reconstructedHTML: null,
  beforeTokens: 0,
  beforeLines: 0,
  activeTool: 'overview',
  selectedField: null,
  payloadView: 'dsl',
  payloadEdits: {},
  payloadEditing: false,
  tokenStrength: 'high', // 'high'|'medium'|'low' — verbosity of the dom_snapshot body, persisted like theme/font
};

// debug-only escape hatch — lets the console inspect live pipeline state
// (state.reconstructedHTML, state.candidates, etc.) without re-deriving it
window.__domtrimState = state;

// Reset to the empty-state shape (paste/drop a new page, or Clear).
export function resetState(){
  state.rawHTML = '';
  state.tree = null;
  state.summary = '';
  state.summaryHtml = '';
  state.fields = {};
  state.structured = [];
  state.candidates = [];
  state.sourceViewerInfo = null;
  state.reconstructedHTML = null;
  state.beforeTokens = 0;
  state.payloadView = 'dsl';
  state.payloadEdits = {};
}
