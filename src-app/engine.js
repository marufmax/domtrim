// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
const STRIP_TAGS = ['script','style','link','meta','svg','canvas','iframe','noscript','template'];
const ATTR_ALLOWLIST = ['id','class','name','href','src','role','aria-label','type','value','for','colspan','rowspan','scope'];
const GENERIC_TAGS = ['div','span','section','article'];

const SCORE = {
  hasText: 5, hasHref: 10, tableish: 10, formInput: 10,
  price: 50, address: 50, fieldish: 30, emptyWrapper: -20
};

const FIELD_PATTERNS = {
  price:   /\$\s?\d{1,3}(,\d{3})+(\.\d{2})?|\$\s?\d{3,}/,
  beds:    /\b(\d+)\s*(bed|bd|br)s?\b/i,
  baths:   /\b(\d+(\.\d)?)\s*(bath|ba)s?\b/i,
  sqft:    /\b([\d,]{3,})\s*(sq\.?\s?ft\.?|sqft|square\s?feet)\b/i,
  mls:     /\bMLS\s*#?\s*[:#]?\s*([A-Z0-9-]{5,})\b/i,
  address: /\b\d{1,6}\s+[A-Za-z0-9.'\s]{2,40}\s+(St|Street|Ave|Avenue|Rd|Road|Blvd|Boulevard|Ln|Lane|Dr|Drive|Ct|Court|Way|Pl|Place|Pkwy|Circle|Cir)\b\.?/i,
  status:  /\b(active|pending|sold|contingent|coming soon|new listing)\b/i,
  // separators are required (not optional) — otherwise this matches any bare
  // 10-digit run, including listing IDs like "Listing #20261046735"
  phone:   /\(\d{3}\)[-.\s]?\d{3}[-.\s]?\d{4}\b|\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b/,
  email:   /[\w.+-]+@[\w-]+\.[a-zA-Z]{2,}/
};

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------
function $all(sel, root){ return Array.from((root||document).querySelectorAll(sel)); }
function estimateTokens(str){ return Math.round((str||'').length / 4); }
function truncate(str, n){ str = str||''; return str.length>n ? str.slice(0,n)+'…' : str; }
function escapeHtml(str){ return (str||'').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function cssEscape(s){ return window.CSS && CSS.escape ? CSS.escape(s) : s.replace(/([^a-zA-Z0-9_-])/g,'\\$1'); }
// el.className is an SVGAnimatedString (not a string) on SVG-namespace
// elements (<svg>, <circle>, <path>, ...) — .toString() on that yields the
// literal "[object SVGAnimatedString]", which then gets treated as two real
// class names. el.classList is a DOMTokenList on every element type and
// doesn't have this quirk.
function getClasses(el){
  if (el.classList) return Array.from(el.classList);
  return (el.className||'').toString().split(/\s+/).filter(Boolean);
}

// ---------------------------------------------------------------------------
// Tier -1 — view-source / devtools-export detection (must run BEFORE
// everything else). Chromium's "View Page Source" (and several devtools
// HTML-export tools) render escaped markup into a table — one <tr> per
// source line, td.line-number + td.line-content, with span.html-tag /
// html-attribute-name / html-attribute-value / html-doctype highlighting.
// Analyzing THAT structure produces a payload that's complete but
// semantically empty: "a table of 41,910 identical rows" — true, but
// useless, because the actual page (the thing with forms/fields/JSON to
// reverse-engineer) is sitting inside as escaped text, never parsed.
// Detect it and reconstruct the real page before the rest of the pipeline
// ever runs, so every later stage (field detection, ROI, dashboard
// detection, JSON-LD extraction) operates on the real page, not its photo.
// ---------------------------------------------------------------------------
function detectSourceViewer(doc){
  const hasViewsourceTable = !!doc.querySelector('table#viewsource');
  const lineContentCount = doc.querySelectorAll('.line-content').length;
  const highlightSpanCount = doc.querySelectorAll(
    'span.html-tag, span.html-attribute-name, span.html-attribute-value, span.html-doctype, span.html-comment'
  ).length;
  // "line-content"/"line-number" alone is too generic a class-name pair to
  // be definitive — a real page could coincidentally use it for unrelated
  // content. Only trust it once corroborated by the syntax-highlighter spans
  // (html-tag/html-attribute-*), which are unambiguous, or the exact
  // Chromium view-source table id.
  const isSourceViewer = hasViewsourceTable || (lineContentCount >= 10 && highlightSpanCount >= 5);
  const confidence = hasViewsourceTable ? 0.99 : (isSourceViewer ? 0.9 : 0);
  return {isSourceViewer, lineContentCount, highlightSpanCount, confidence};
}
function reconstructFromSourceViewer(doc){
  const rows = Array.from(doc.querySelectorAll('.line-content'));
  if (!rows.length) return '';
  // textContent already has entities decoded by the parser (&lt; -> <), so
  // this yields the literal original markup, not its escaped representation
  const text = rows.map(r => r.textContent).join('\n');
  // Chrome's view-source rendering pads indentation with literal U+00A0
  // (non-breaking space) characters, not regular spaces — and the HTML5
  // tokenizer does NOT treat U+00A0 as valid whitespace between a tag name
  // and its first attribute. A real page reconstructed this way had ~700
  // NBSPs; any one landing right after a tag name (e.g. "<header x-data=")
  // breaks that tag's parsing and cascades — empty <head>, missing <h1>,
  // whole sections silently swallowed as inert text. Visually identical to
  // a regular space either way, so normalizing is safe.
  return text.replace(/ /g, ' ');
}

// ---------------------------------------------------------------------------
// Tier 0 — structured data probe (must run BEFORE script tags are stripped)
// ---------------------------------------------------------------------------
// engine.js stays Tauri/DOM-app-free by design (see header comment) — parse
// failures can't be written to a log file from here. Instead of silently
// dropping them (the original behavior, which made a real parse failure on
// a real page indistinguishable from "no structured data present" — exactly
// what made this bug hard to find), push a visible error entry. It carries
// `error`/`raw` instead of `json`, so summarizeStructuredFact/appendStructuredFacts
// (which check truthiness of `.json`) skip it automatically — it never
// pollutes the DSL/HTML payload, but pipeline.js can scan for `.error` and
// route it to the on-disk debug log.
//
// JSON-LD is found via regex on the raw HTML string, not doc.querySelectorAll
// — a real-world bug: a single malformed/unbalanced <script> tag earlier in
// a reconstructed view-source export can put the browser's HTML parser into
// "raw text" mode, silently swallowing every subsequent tag (head ends up
// empty, the ld+json script never becomes a real DOM node at all) even
// though the literal text is still perfectly intact in the source string.
// Regex on that string sidesteps DOM-parser corruption entirely.
// __NEXT_DATA__/window.__X__ stay DOM-based — much harder to delimit
// reliably with regex (arbitrary nested object literals as script content).
function extractStructuredData(doc, rawHtml){
  const results = [];
  const tryParse = (source, text) => {
    try { results.push({source, json: JSON.parse(text)}); }
    catch(e){ results.push({source, json: null, error: e.message, raw: truncate(text, 500)}); }
  };
  const html = rawHtml != null ? rawHtml : (doc.documentElement ? doc.documentElement.outerHTML : '');
  const ldJsonRe = /<script[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi;
  let m;
  while ((m = ldJsonRe.exec(html))) tryParse('JSON-LD', m[1]);

  const nextData = doc.getElementById('__NEXT_DATA__');
  if (nextData) tryParse('__NEXT_DATA__', nextData.textContent);
  $all('script[type="application/json"]', doc).forEach(s=>{
    if (s.id === '__NEXT_DATA__') return;
    tryParse(s.id || 'application/json', s.textContent);
  });
  $all('script', doc).forEach(s=>{
    if (s.type && s.type !== '' && s.type !== 'text/javascript') return;
    const m2 = (s.textContent||'').match(/window\.__(INITIAL_STATE|NUXT|APOLLO_STATE)__\s*=\s*(\{[\s\S]*?\})\s*;?\s*(?:<\/script>|$)/);
    if (m2) tryParse('window.__'+m2[1]+'__', m2[2]);
  });
  return results;
}

// ---------------------------------------------------------------------------
// Tier 1 — deterministic cleanup
// ---------------------------------------------------------------------------
// UI-library auxiliary panels (Bootstrap modals/offcanvas, popovers, dropdown
// menus, toasts) are hidden by their stylesheet (transform/translate or a CSS
// class toggle), not by inline style or aria-hidden — so the checks below
// (isHidden) never catch them. They're still real page content though — a
// certification modal's Continue/Cancel buttons or an "invite a photographer"
// offcanvas drawer's form fields are things an AI may need to act on — so
// they must NOT be deleted from the tree. Instead they're excluded from ROI
// *scoring* only (findROICandidates/findMultiSectionRoot, below), since their
// compact, field-dense markup would otherwise out-score real page content,
// and surfaced separately as their own `modals:` block (see findAuxPanels).
const AUX_PANEL_CLASS = /\b(modal|offcanvas|popover|tooltip|dropdown-menu|toast)\b/i;
const AUX_PANEL_ROLE = /^(dialog|alertdialog|tooltip|menu)$/i;
// operates on the Tier-2 tree-model node (node.classes/node.attrs), not a raw
// DOM element — used post-buildTree by ROI/section scoring and findAuxPanels,
// not during cleanDocument (these panels are deliberately kept in the tree)
function isAuxPanel(node){
  if (AUX_PANEL_ROLE.test(node.attrs.role||'')) return true;
  if ((node.attrs['aria-modal']||'').toLowerCase()==='true') return true;
  return AUX_PANEL_CLASS.test(node.classes.join(' '));
}
function isHidden(el){
  if (el.hasAttribute('hidden')) return true;
  if ((el.getAttribute('aria-hidden')||'').toLowerCase()==='true') return true;
  const style = (el.getAttribute('style')||'').toLowerCase();
  if (/display\s*:\s*none/.test(style) || /visibility\s*:\s*hidden/.test(style)) return true;
  return false;
}
function removeComments(root){
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_COMMENT, null);
  const toRemove = []; let n;
  while ((n = walker.nextNode())) toRemove.push(n);
  toRemove.forEach(c=>c.remove());
}
// NOTE: we never rewrite the `class` attribute here. Generated/hashed classes
// are kept on the element (they may be the only usable selector on some
// sites) — they're only filtered OUT of the compact DSL display, not deleted.
function stripAttributes(el){
  Array.from(el.attributes).forEach(attr=>{
    const name = attr.name.toLowerCase();
    if (ATTR_ALLOWLIST.includes(name) || name.startsWith('data-')) return;
    el.removeAttribute(attr.name);
  });
}
function cleanDocument(doc, opts){
  const root = doc.body || doc.documentElement;
  if (opts.strip){
    STRIP_TAGS.forEach(tag => $all(tag, root).forEach(el=>el.remove()));
    // site-wide chrome (nav/header/footer landmarks) is never the scrape
    // target — remove it outright rather than merely excluding it from ROI
    // candidacy, otherwise it still clutters whichever larger ancestor wins.
    // <nav> and explicit navigation/banner/contentinfo roles are always
    // chrome regardless of where they sit.
    $all('nav, [role="navigation"], [role="banner"], [role="contentinfo"]', root)
      .forEach(el=>{ if (el.isConnected !== false) el.remove(); });
    // <header>/<footer> are different: per HTML5 semantics they're scoped to
    // their nearest sectioning ancestor, not always the whole page. A
    // <header> nested inside <main>/<article>/<section> is a LOCAL section
    // header — e.g. an article's own <header><h1>Title</h1>...</header>,
    // the textbook semantic pattern for a blog post's title block — not
    // site-wide chrome. Blindly stripping those deletes real content (the
    // page's actual H1, byline, dateline). Only strip ones with no
    // sectioning ancestor, i.e. genuine page-level chrome.
    $all('header, footer', root).forEach(el=>{
      if (el.isConnected === false) return;
      if (el.closest('main, article, section')) return;
      el.remove();
    });
    removeComments(root);
  }
  if (opts.hidden){
    $all('*', root).forEach(el=>{ if (el.isConnected !== false && isHidden(el)) el.remove(); });
  }
  $all('*', root).forEach(el=> stripAttributes(el));
  return root;
}

// ---------------------------------------------------------------------------
// Tier 2 — internal node model
// ---------------------------------------------------------------------------
function getOwnText(el){
  let t = '';
  el.childNodes.forEach(n=>{ if (n.nodeType===3) t += n.textContent; });
  return t.replace(/\s+/g,' ').trim();
}
function getAttrs(el){
  const out = {};
  Array.from(el.attributes||[]).forEach(a=>{ out[a.name] = a.value; });
  return out;
}
function buildTree(el, collapse){
  const children = Array.from(el.children).map(c=>buildTree(c, collapse));
  const node = {
    el, tag: el.tagName.toLowerCase(), id: el.id||'',
    classes: getClasses(el), attrs: getAttrs(el),
    ownText: getOwnText(el), children
  };
  if (collapse){
    const noIdentity = !node.id && node.classes.length===0;
    if (GENERIC_TAGS.includes(node.tag) && noIdentity && !node.ownText && node.children.length===1){
      return node.children[0];
    }
  }
  return node;
}

// ---------------------------------------------------------------------------
// Scoring engine
// ---------------------------------------------------------------------------
function scoreTree(node){
  let fullText = node.ownText || '';
  node.children.forEach(c=>{ scoreTree(c); fullText += ' ' + c.fullText; });
  node.fullText = fullText.trim();

  // form fields (inputs/selects pre-filled with real data, e.g. an edit form)
  // carry their value in the `value` attribute, not as text content — without
  // this, a form full of populated price/address/beds inputs scores near zero
  // and loses ROI ranking to any small node that merely *mentions* those
  // words in plain text (e.g. a page-title breadcrumb).
  const matchText = node.ownText + ' ' + (node.attrs.value||'') + ' ' + (node.attrs.placeholder||'');

  let score = 0;
  // hasText was a flat per-element bonus regardless of how much text — so a
  // 700-character article paragraph scored the same +5 as a two-letter
  // label, and a small cluster of many short labeled links (share-icon
  // buttons, breadcrumb crumbs) could out-density an entire prose block
  // just by being split into more elements. Scale with text length (capped,
  // sub-linear) so substantial running text actually counts as substantial.
  // Short text — the vast majority of real links/labels/buttons — keeps
  // essentially its original score, so this only matters for genuine
  // long-form content.
  if (node.ownText) score += SCORE.hasText * Math.min(4, 1 + node.ownText.trim().length / 80);
  if (node.attrs.href) score += SCORE.hasHref;
  if (['table','ul','ol'].includes(node.tag) || ['grid','row','listitem'].includes(node.attrs.role)) score += SCORE.tableish;
  if (['input','select','textarea'].includes(node.tag)) score += SCORE.formInput;
  if (FIELD_PATTERNS.price.test(matchText)) score += SCORE.price;
  if (FIELD_PATTERNS.address.test(matchText)) score += SCORE.address;
  if (FIELD_PATTERNS.beds.test(matchText) || FIELD_PATTERNS.baths.test(matchText) ||
      FIELD_PATTERNS.sqft.test(matchText) || FIELD_PATTERNS.mls.test(matchText)) score += SCORE.fieldish;
  if (!node.ownText && node.children.length<=1 && node.classes.length===0 && !node.id) score += SCORE.emptyWrapper;

  node.score = score;
  node.elementCount = 1 + node.children.reduce((s,c)=>s+c.elementCount, 0);
  node.subtreeScore = score + node.children.reduce((s,c)=>s+c.subtreeScore, 0);
  // count of real (non-hidden) interactive fields in this subtree — a form
  // full of legitimate inputs (e.g. an open-house time-slot scheduler) is a
  // strong ROI signal on its own, even when none of its values look like a
  // price/address/bed match. Tracked separately from formInput's small
  // per-element score bump, which alone gets diluted away in big forms.
  const isRealInput = ['input','select','textarea'].includes(node.tag) && (node.attrs.type||'').toLowerCase()!=='hidden';
  node.inputCount = (isRealInput?1:0) + node.children.reduce((s,c)=>s+c.inputCount, 0);
}

// ---------------------------------------------------------------------------
// Page-type detection (runs right after Tier 0/2, before ROI ranking — the
// scoring/ROI weighting below behaves differently depending on this)
// ---------------------------------------------------------------------------
function countMatches(node, pattern){
  let n = pattern.test(node.ownText) ? 1 : 0;
  node.children.forEach(c=> n += countMatches(c, pattern));
  return n;
}
function maxRepeatGroupSize(node, groupMin){
  let max = 0;
  function walk(n){
    // a <select>'s <option> list is a form-control internal, not page
    // content — without this, any dropdown with a handful of options gets
    // mistaken for "this whole page is a repeating list" (e.g. a 10-option
    // filter dropdown on a dashboard wrongly classifying it as search results)
    if (n.tag === 'select') return;
    groupChildrenForRepeats(n.children, groupMin).filter(g=>g.type==='group').forEach(g=>{
      if (g.members.length > max) max = g.members.length;
    });
    n.children.forEach(walk);
  }
  walk(node);
  return max;
}
function hasLoginForm(node){
  if (node.tag === 'input' && (node.attrs.type||'').toLowerCase() === 'password') return true;
  return node.children.some(hasLoginForm);
}
const FORM_CONTROL_TAGS = ['input','select','textarea','label','button','option'];
function dominantGroupTag(node, groupMin){
  const groups = groupChildrenForRepeats(node.children, groupMin).filter(g=>g.type==='group');
  if (!groups.length) return null;
  groups.sort((a,b)=>b.members.length - a.members.length);
  return groups[0].members[0].tag;
}
// Generic, structure-driven page classification — no MLS-specific regex here
// (those still power field *detection* below, they just don't gate page type
// anymore). Works on any site: a dashboard, a blog, a SaaS settings page.
function detectPageType(tree, groupMin, candidates, multiSectionRoot){
  // a password input is a strong "this is a login/auth page" signal that
  // should override anything else on the page
  if (hasLoginForm(tree)) return 'login_form';

  candidates = candidates || [];
  const totalInputs = tree.inputCount || 0;
  const top = candidates[0];
  // share is measured by element count, not cumulative score — score sums
  // can go deeply negative on pages with heavy wrapper-div nesting (each
  // empty wrapper is -20), which would make a score-ratio meaningless;
  // element count is always positive and gives a sane 0..1 fraction
  const topScoreShare = top ? top.node.elementCount / Math.max(tree.elementCount, 1) : 0;

  // several distinct, individually-substantial sections and nothing single
  // dominates the page — a dashboard of independent widgets, not one thing
  // to extract. Checked before repeated_list/single_record since those are
  // ROI-candidate-driven and can be fooled by one big widget inside a
  // dashboard (e.g. a 7-link list panel) scoring higher than the rest.
  //
  // "nothing dominates" has to be measured among the widgets themselves,
  // not against the whole tree — the dashboard's own container (e.g. a real
  // homepage's <main>, wrapping a hero + recent articles + events +
  // categories + popular + trending, each substantial) legitimately
  // aggregates every widget's score and is almost always the single
  // highest-scoring ROI candidate in the whole document. Comparing THAT
  // against the whole tree makes this check fire essentially never on a
  // real multi-widget page; comparing the largest widget against the
  // dashboard container it lives in measures the thing the comment
  // actually describes.
  const widgetShare = multiSectionRoot && multiSectionRoot.qualifying.length
    ? Math.max(...multiSectionRoot.qualifying.map(q=>q.elementCount)) / Math.max(multiSectionRoot.node.elementCount, 1)
    : 1;
  if (multiSectionRoot && multiSectionRoot.qualifying.length >= 5 && widgetShare < 0.45){
    return 'multi_section';
  }

  if (!top) return totalInputs >= 4 ? 'form' : 'unknown';

  const second = candidates[1];
  const gapToSecond = second ? top.candidateScore / Math.max(second.candidateScore, 0.01) : Infinity;

  // fingerprinting only looks at tag+class+child-shape, not name/type/id —
  // so a handful of bare <label>/<input> siblings with no distinguishing
  // classes (plain semantic markup, no framework styling) fingerprint-match
  // as a "repeat group" even though they're just a flat form's fields, not
  // repeated content rows. Treat a dominant group made of form controls as
  // a form signal, not a content-list signal.
  const dominantTag = top.maxGroup >= groupMin ? dominantGroupTag(top.node, groupMin) : null;
  const dominantIsFormControls = dominantTag && FORM_CONTROL_TAGS.includes(dominantTag);
  const hasRealContentRepeat = top.maxGroup >= groupMin && !dominantIsFormControls;

  // a genuine repeating content list (cards, rows, search results) is a
  // stronger, more specific signal than raw input count — check it first
  if (hasRealContentRepeat && topScoreShare > 0.25) return 'repeated_list';
  // several real inputs make this fundamentally a form/data-entry page,
  // whether they're scattered across the page or — the common case —
  // concentrated in one dominant block because the form itself IS the ROI
  if (totalInputs >= 4) return 'form';
  // one region clearly dominates everything else — a detail/article page
  if (topScoreShare > 0.4 || gapToSecond > 2.5) return 'single_record';

  return topScoreShare > 0.12 ? 'single_record' : 'unknown';
}

// ---------------------------------------------------------------------------
// Repetition grouping (shared by ROI detection + both serializers)
// ---------------------------------------------------------------------------
// Fingerprint must capture inner shape, not just the container's own tag+class —
// otherwise structurally different rows (e.g. a login form's username vs.
// password vs. submit-button wrapper, all sharing the same wrapper class) get
// wrongly collapsed into one "repeated" group and hidden from the output.
// A shallow, one-level shape ("this child is a <div> wrapping [h2, div]")
// isn't enough to tell two page sections apart when both happen to open
// with the same generic "<div class="max-w-[1440px] mx-auto px-6"><h2>
// Heading</h2><div>...content...</div></div>" pattern — a hero banner, an
// events list, and a category grid all look identical at that depth, even
// though their actual content (one level further in: a list of date+title
// links vs. a grid of name+count cards) is completely different. Recurse a
// few levels so the signature reflects real branching structure, not just
// the outermost wrapper. Found on a real homepage where the shallow version
// made 8 distinct sections fingerprint-match as "repeated", swallowing the
// whole page into one false repeat group.
function shapeSignature(node, depth){
  let s = node.tag;
  if (node.attrs.type) s += ':' + node.attrs.type;
  if (node.attrs.role) s += ':' + node.attrs.role;
  if (depth > 0 && node.children.length){
    s += '(' + node.children.map(c=>shapeSignature(c, depth-1)).join(',') + ')';
  }
  return s;
}
function childShape(node){
  return node.children.map(c=>shapeSignature(c, 4)).join(',');
}
function fingerprint(node){
  // Deliberately excludes the node's own class list: a row whose only
  // difference from its siblings is a status/color class (e.g.
  // border-red-500 on an "ongoing" incident vs border-green-500 on
  // "resolved" ones) would otherwise never fingerprint-match, leaving a
  // real repeating list undetected. childShape already protects against
  // the different-row-types-sharing-a-wrapper-class case described above.
  return node.tag + '|' + childShape(node);
}

function groupChildrenForRepeats(children, groupMin){
  // modals/offcanvas/popovers are always surfaced separately via the
  // dedicated `modals:` block (see findAuxPanels), never inline here — without
  // this, a page with several Bootstrap dialogs as body-level siblings (they
  // share near-identical wrapper markup) fingerprint-matches them into one
  // big "repeated list", hijacking ROI/page-type detection for the whole page
  children = children.filter(c=>!isAuxPanel(c));
  const buckets = new Map();
  children.forEach(c=>{
    const fp = fingerprint(c);
    if (!buckets.has(fp)) buckets.set(fp, []);
    buckets.get(fp).push(c);
  });
  const items = []; const consumed = new Set();
  children.forEach(c=>{
    if (consumed.has(c)) return;
    const group = buckets.get(fingerprint(c));
    if (group.length >= groupMin){
      group.forEach(g=>consumed.add(g));
      items.push({type:'group', members:group, fingerprint:fingerprint(c)});
    } else {
      consumed.add(c);
      items.push({type:'single', node:c});
    }
  });
  return items;
}

// ---------------------------------------------------------------------------
// ROI candidate detection — weighting depends on detected page type:
// search_results pages favor repetition; detail/profile pages favor density.
// ---------------------------------------------------------------------------
// <nav>/<header>/<footer> (and their ARIA landmark equivalents) are site-wide
// chrome, never the scrape target — but nav links score real density (each
// has hasHref), so without an explicit exclusion they get bundled into
// whichever ancestor candidate wins, polluting the ROI with menu/login-status
// noise. Exclude them and their subtrees from ROI candidacy entirely (they're
// still kept in the tree itself, just never chosen as the region of interest).
const CHROME_TAGS = ['nav','header','footer'];
const CHROME_ROLES = ['navigation','banner','contentinfo'];
// many nav/menu widgets (jQuery plugins, Bootstrap, hand-rolled markup) never
// use a semantic <nav> tag or role — class-name conventions are the only
// generic signal available across arbitrary sites
const CHROME_CLASS_RE = /\b(nav|navbar|navigation|menu|sidebar|breadcrumbs?|pagination|topnav)\b/i;
function isChrome(node){
  if (CHROME_TAGS.includes(node.tag) || CHROME_ROLES.includes(node.attrs.role)) return true;
  return node.classes.some(c=>CHROME_CLASS_RE.test(c));
}
function findROICandidates(root, groupMin){
  // repetition is always a positive ROI signal regardless of page type —
  // page type itself is now derived FROM these candidates (see
  // detectPageType), so it can no longer feed back into how they're scored
  const repeatWeight = 2;
  const candidates = [];
  function walk(node){
    if (isChrome(node)) return;
    // never let a Bootstrap-style modal/offcanvas/popover out-score real page
    // content just because it's dense (see isAuxPanel above) — it's surfaced
    // separately via findAuxPanels instead
    if (isAuxPanel(node)) return;
    // a <select>'s options aren't independently-selectable ROI content
    if (node.tag === 'select') return;
    if (node.children.length >= 3){
      const groups = groupChildrenForRepeats(node.children, groupMin).filter(g=>g.type==='group');
      const maxGroup = groups.reduce((m,g)=>Math.max(m, g.members.length), 0);
      const ratio = maxGroup / node.children.length;
      const density = node.elementCount ? node.subtreeScore / node.elementCount : 0;
      // a repeated group of bare, childless leaves (hashtag chips, breadcrumb
      // crumbs, badge pills — each just one <span> with text) isn't "content
      // rows" the way repeated cards are. Without this, 8 one-word tag chips
      // can out-score a real article body that simply doesn't happen to
      // repeat — found on a real blog page where the tag list became the ROI
      // instead of the actual article. Each member needs some internal
      // structure (more than just itself) to earn the repetition bonus.
      const bestGroup = groups.find(g=>g.members.length===maxGroup);
      const avgMemberElements = bestGroup ? bestGroup.members.reduce((s,m)=>s+m.elementCount,0)/bestGroup.members.length : 0;
      const repeatBonusActive = avgMemberElements >= 2;
      // subtreeScore alone is cumulative down the tree, so the document root
      // (which sums every descendant's score) would always out-rank any
      // smaller, more focused container. Normalize by sqrt(elementCount) so a
      // dense, on-topic subtree beats a diffuse ancestor padded with empty
      // wrapper divs, while still crediting nodes with real volume.
      const densityScore = (density * Math.sqrt(node.elementCount || 1)) * (1 + (repeatBonusActive ? ratio*repeatWeight : 0));
      // a flat per-field bonus, not folded into density: a form full of real
      // (non-hidden) inputs is itself a strong ROI signal even when none of
      // its values look like a price/address/bed match (e.g. an open-house
      // time-slot scheduler) — density alone dilutes this away in any form
      // with more than a couple of wrapper divs per field. But the bonus
      // must scale with how much of the node IS the form — otherwise any
      // huge ancestor that merely contains one unrelated input somewhere
      // deep inside it (e.g. a single comment-box textarea nested inside a
      // wrapper spanning the whole article+comments+related-posts section)
      // inherits the same flat bonus as an actual data-entry form, inflating
      // it past a far smaller, far more focused, genuinely on-topic
      // container. Found on a real article page where this let the entire
      // page body out-score the actual <article> region.
      const inputDensity = node.elementCount ? node.inputCount / node.elementCount : 0;
      const inputBonus = inputDensity >= 0.15 ? node.inputCount * 15 : 0;
      const candidateScore = densityScore + inputBonus;
      candidates.push({
        node, ratio, maxGroup, density, candidateScore,
        reason: maxGroup >= groupMin
          ? `${maxGroup} similar children (${Math.round(ratio*100)}% match) · score ${node.subtreeScore}`
          : `score ${node.subtreeScore} · density ${density.toFixed(1)}`
      });
    }
    node.children.forEach(walk);
  }
  walk(root);
  candidates.sort((a,b)=>b.candidateScore - a.candidateScore);
  return candidates.slice(0, 10);
}

// ---------------------------------------------------------------------------
// ROI widening for single_record (article/detail) pages — findROICandidates
// above is tuned to find the densest, most repetitive node, which on a
// long-form article is almost always narrower than what a reader (or AI)
// actually wants: it locks onto the tight paragraph block and walks straight
// past sibling metadata (tags, author bio) that sits just outside it. Widen
// by walking up the DOM ancestor chain — capped so it can't balloon into
// "basically the whole page" — stopping as soon as an ancestor introduces a
// heading not already covered (a good signal we've reached a natural
// section boundary, e.g. the post-body "About the Author" block).
// Deliberately NOT used for repeated_list/multi_section/form — those page
// types already get this scoring right; only single_record has the gap.
function findNodeByEl(node, el){
  if (node.el === el) return node;
  for (const c of node.children){
    const found = findNodeByEl(c, el);
    if (found) return found;
  }
  return null;
}
function widenSingleRecordROI(tree, roiNode){
  const MAX_MULTIPLIER = 4; // never let the widened ROI exceed 4x the original element count
  const MAX_LEVELS = 6;
  let best = roiNode;
  let currentEl = roiNode.el;
  for (let i=0; i<MAX_LEVELS; i++){
    const parentEl = currentEl.parentElement;
    if (!parentEl || /^(BODY|HTML)$/.test(parentEl.tagName)) break;
    const parentNode = findNodeByEl(tree, parentEl);
    if (!parentNode) break; // chrome/aux-panel ancestor not in the candidate tree, or outside it entirely
    if (parentNode.elementCount > best.elementCount * MAX_MULTIPLIER) break;
    const heading = parentEl.querySelector('h1, h2, h3');
    const gainedHeading = heading && !best.el.contains(heading);
    best = parentNode;
    currentEl = parentEl;
    if (gainedHeading) break;
  }
  return best;
}

// ---------------------------------------------------------------------------
// Multi-section root — the ROI candidates above are tuned to find ONE best
// target to extract, so on a dashboard they latch onto whichever single
// widget scores highest (and site chrome like a <ul> nav menu or a giant
// ASP.NET postback <form> wrapping the entire page can outscore everything).
// This is a different question: "does this page consist of several distinct,
// individually-substantial widgets rather than one thing to extract?" Answered
// by finding the node whose children are mostly NOT one repeating group, where
// at least several of those children are independently substantial.
// ---------------------------------------------------------------------------
function isQualifyingSection(c){
  return c.subtreeScore > 8 || c.inputCount > 0 || (c.fullText && c.fullText.length > 20);
}
function findMultiSectionRoot(root, groupMin){
  let best = null;
  function walk(node){
    if (isChrome(node) || isAuxPanel(node) || node.tag === 'select') return;
    // a modal/offcanvas sibling shouldn't count as one of the dashboard's
    // widgets either — it's surfaced separately via findAuxPanels
    const qualifying = node.children.filter(c=>isQualifyingSection(c) && !isAuxPanel(c));
    if (qualifying.length >= 4){
      const groups = groupChildrenForRepeats(node.children, groupMin).filter(g=>g.type==='group');
      const maxGroupSize = groups.reduce((m,g)=>Math.max(m, g.members.length), 0);
      // if most of this node's children belong to one repeating group, it's
      // a list/grid container (handled by repeated_list), not a dashboard
      if (maxGroupSize < node.children.length * 0.6){
        if (!best || qualifying.length > best.qualifying.length) best = {node, qualifying};
      }
    }
    node.children.forEach(walk);
  }
  walk(root);
  // dashboard widgets are often laid out in a grid (bootstrap rows/columns,
  // CSS grid), so the actual widgets are siblings-of-cousins several levels
  // apart, not direct children of one node — the direct-children scan above
  // misses them entirely, landing on a shallow layout wrapper instead. Fall
  // back to a class-based pass: many dashboard frameworks mark every widget
  // with a shared "panel/widget/card"-style class even though each widget's
  // internal content differs (so they never fingerprint-match as a repeat).
  if (!best || best.qualifying.length < 5){
    const byClass = new Map();
    function collect(node){
      if (isChrome(node) || isAuxPanel(node) || node.tag === 'select') return;
      node.classes.forEach(c=>{
        if (isHashedClass(c)) return;
        if (!byClass.has(c)) byClass.set(c, []);
        byClass.get(c).push(node);
      });
      node.children.forEach(collect);
    }
    collect(root);
    byClass.forEach(nodes=>{
      const qualifying = nodes.filter(isQualifyingSection);
      // collapse ancestor/descendant pairs sharing the class (e.g. a "panel"
      // class on both an outer wrapper and one of its own inner sections) so
      // each real widget is only counted once, at its outermost match
      const outermost = qualifying.filter(n=>!qualifying.some(o=>o!==n && o.el.contains(n.el)));
      if (outermost.length < 5) return;
      // a shared class can just as easily mark a tiny decorative repeat
      // (header icons, badges) as a real widget — require enough internal
      // structure per instance to be worth summarizing as its own section
      const avgElements = outermost.reduce((s,n)=>s+n.elementCount, 0) / outermost.length;
      if (avgElements < 6) return;
      if (!best || outermost.length > best.qualifying.length){
        best = {node: root, qualifying: outermost};
      }
    });
  }
  return best;
}

// ---------------------------------------------------------------------------
// Auxiliary panels — Bootstrap-style modals/offcanvas/popovers/toasts are
// excluded from ROI scoring (above) so they can't hijack the main extraction
// target, but their content (a certification dialog's Continue/Cancel
// buttons, an "invite a photographer" drawer's form fields) is still real
// and actionable. Surface each one as its own entry rather than silently
// dropping it. Only the outermost match is kept per nesting chain (e.g. a
// tooltip nested inside a modal isn't a separate top-level entry).
// ---------------------------------------------------------------------------
function findAuxPanels(root){
  const found = [];
  function walk(node, insideAux){
    if (isAuxPanel(node) && !insideAux){
      found.push(node);
      insideAux = true;
    }
    node.children.forEach(c=>walk(c, insideAux));
  }
  walk(root, false);
  return found;
}

// ---------------------------------------------------------------------------
// Class stability analysis
// ---------------------------------------------------------------------------
function isHashedClass(cls){
  if (/^css-[a-zA-Z0-9]+$/.test(cls)) return true;
  if (/^jsx-\d+$/.test(cls)) return true;
  if (/^sc-[A-Za-z0-9]+$/.test(cls)) return true;
  if (/^(jss|emotion|styled|chakra)-/.test(cls)) return true;
  if (/^[a-z0-9]{8,}$/i.test(cls)) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Selector generation — returns a primary selector plus ranked fallbacks,
// so a fragile primary still leaves the AI with options.
// ---------------------------------------------------------------------------
function buildNthPath(el, depth){
  depth = depth || 4;
  const parts = []; let node = el;
  for (let i=0; i<depth && node && node.nodeType===1; i++){
    if (node.id){ parts.unshift('#'+cssEscape(node.id)); break; }
    const parent = node.parentElement;
    if (!parent){ parts.unshift(node.tagName.toLowerCase()); break; }
    const idx = Array.from(parent.children).indexOf(node) + 1;
    parts.unshift(`${node.tagName.toLowerCase()}:nth-child(${idx})`);
    node = parent;
  }
  return parts.join(' > ');
}
// A class/role/aria-label selector is only useful as a PRIMARY selector if it
// actually picks out this one element — a list of sibling action buttons that
// differ only by their text (e.g. a "Manage Open Houses" button next to
// "Manage Photos", both `button.list-group-item.list-group-item-action`)
// otherwise all resolve to the exact same selector, so clicking by selector
// silently hits whichever one happens to match first. nth-of-type pins down
// this element's position among same-tag siblings (ignoring class), so
// appending it disambiguates regardless of which classes collided.
function nthOfTypeIndex(el){
  const parent = el.parentElement;
  if (!parent) return 1;
  let idx = 0;
  for (const sib of parent.children){
    if (sib.tagName === el.tagName){
      idx++;
      if (sib === el) return idx;
    }
  }
  return idx || 1;
}
function disambiguate(selector, el){
  const doc = el.ownerDocument;
  if (!doc) return selector;
  try {
    if (doc.querySelectorAll(selector).length <= 1) return selector;
  } catch(e){ return selector; }
  return `${selector}:nth-of-type(${nthOfTypeIndex(el)})`;
}
function buildSelectorCandidates(el){
  const candidates = [];
  if (el.id) candidates.push({selector:'#'+cssEscape(el.id), stability:'high'});
  Array.from(el.attributes||[]).forEach(a=>{
    if (a.name.startsWith('data-') && /test|qa|field|id|key|name/i.test(a.name) && !/^\d+$/.test(a.value)){
      candidates.push({selector:`[${a.name}="${a.value}"]`, stability:'high'});
    }
  });
  const allClasses = getClasses(el);
  const stable = allClasses.filter(c=>!isHashedClass(c));
  const generated = allClasses.filter(isHashedClass);
  if (stable.length) candidates.push({selector: disambiguate(el.tagName.toLowerCase()+'.'+stable.slice(0,2).join('.'), el), stability:'medium'});
  const role = el.getAttribute('role');
  if (role) candidates.push({selector: disambiguate(`[role="${role}"]`, el), stability:'medium'});
  const ariaLabel = el.getAttribute('aria-label');
  if (ariaLabel) candidates.push({selector: disambiguate(`[aria-label*="${truncate(ariaLabel,20)}"]`, el), stability:'medium'});
  // generated classes are a last-resort fallback, not deleted — some sites have nothing else
  if (generated.length) candidates.push({selector: disambiguate(el.tagName.toLowerCase()+'.'+generated.slice(0,1).join('.'), el), stability:'low'});
  candidates.push({selector: buildNthPath(el), stability:'low'});
  const seen = new Set();
  const unique = candidates.filter(c=>{ if (seen.has(c.selector)) return false; seen.add(c.selector); return true; });
  return {primary: unique[0], fallbacks: unique.slice(1,4)};
}
function buildRelativeSelector(el){
  const classes = getClasses(el);
  const stable = classes.filter(c=>!isHashedClass(c));
  if (stable.length) return el.tagName.toLowerCase()+'.'+stable.slice(0,2).join('.');
  const generated = classes.filter(isHashedClass);
  if (generated.length) return el.tagName.toLowerCase()+'.'+generated.slice(0,1).join('.');
  if (el.getAttribute('role')) return `[role="${el.getAttribute('role')}"]`;
  return el.tagName.toLowerCase();
}

// ---------------------------------------------------------------------------
// Field confidence
// ---------------------------------------------------------------------------
function fieldConfidence(field, value, ownText){
  if (/upon request|call for price|contact for price|price upon request|\btbd\b/i.test(ownText)) return 0.4;
  switch(field){
    case 'price': return /^\$\s?\d{1,3}(,\d{3})+(\.\d{2})?$/.test(value.trim()) ? 0.98 : 0.7;
    case 'address': return value.trim().length > 10 ? 0.9 : 0.6;
    case 'mls': return 0.85;
    case 'beds': case 'baths': case 'sqft': return 0.85;
    case 'status': return 0.75;
    case 'phone': return /^\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}$/.test(value.trim()) ? 0.9 : 0.65;
    case 'email': return /.+@.+\..+/.test(value) ? 0.9 : 0.6;
    default: return 0.6;
  }
}

// ---------------------------------------------------------------------------
// Field detection
// ---------------------------------------------------------------------------
function detectFields(node, found){
  // include value/placeholder so pre-filled form inputs (edit forms) are
  // matched too, not just rendered text content
  const text = (node.ownText || '') + ' ' + (node.attrs.value||'') + ' ' + (node.attrs.placeholder||'');
  Object.keys(FIELD_PATTERNS).forEach(field=>{
    if (found[field]) return;
    const m = text.match(FIELD_PATTERNS[field]);
    if (m){
      const sel = buildSelectorCandidates(node.el);
      found[field] = {
        value: m[0],
        selector: sel.primary.selector,
        stability: sel.primary.stability,
        fallbacks: sel.fallbacks.map(f=>f.selector),
        confidence: fieldConfidence(field, m[0], text),
        source: 'dom'
      };
    }
  });
  node.children.forEach(c=>detectFields(c, found));
}

// ---------------------------------------------------------------------------
// Form field inventory — generic, label-aware list of every interactive
// input/select/textarea in the ROI. Unlike detectFields (which only matches
// MLS-specific regex patterns), this lets an AI write fill/select code for
// ANY form — login, search filters, data-entry — regardless of whether the
// field's purpose matches a known semantic pattern.
// ---------------------------------------------------------------------------
function getInputLabel(el){
  const id = el.id;
  if (id){
    const doc = el.ownerDocument;
    const lbl = doc && doc.querySelector(`label[for="${cssEscape(id)}"]`);
    if (lbl && lbl.textContent.trim()) return lbl.textContent.trim();
  }
  const wrappingLabel = el.closest('label');
  if (wrappingLabel && wrappingLabel.textContent.trim()) return wrappingLabel.textContent.replace(el.value||'','').trim();
  const ariaLabel = el.getAttribute('aria-label');
  if (ariaLabel) return ariaLabel.trim();
  const placeholder = el.getAttribute('placeholder');
  if (placeholder) return placeholder.trim();
  return '';
}
function collectFormFields(node, acc){
  acc = acc || [];
  if (['input','select','textarea'].includes(node.tag) && (node.attrs.type||'').toLowerCase() !== 'hidden'){
    const sel = buildSelectorCandidates(node.el);
    let value = node.attrs.value || '';
    if (node.tag === 'select'){
      const selectedOpt = node.children.find(c=>c.tag==='option' && (c.attrs.selected!==undefined));
      value = (selectedOpt || node.children[0] || {}).ownText || value;
    }
    acc.push({
      label: getInputLabel(node.el),
      name: node.attrs.name || node.id || '',
      type: node.tag === 'input' ? (node.attrs.type || 'text') : node.tag,
      value: truncate(value, 60),
      selector: sel.primary.selector
    });
  }
  node.children.forEach(c=>collectFormFields(c, acc));
  return acc;
}

// ---------------------------------------------------------------------------
// Table semantics as first-class citizens — many MLS systems still render
// detail facts as <tr><td>label</td><td>value</td></tr>. Extract those
// directly instead of relying on generic scoring to stumble onto them.
// ---------------------------------------------------------------------------
function findDescendants(node, tag, acc){
  acc = acc || [];
  if (node.tag === tag) acc.push(node);
  node.children.forEach(c=>findDescendants(c, tag, acc));
  return acc;
}
function detectTableFacts(node){
  const results = [];
  findDescendants(node, 'table').forEach(table=>{
    findDescendants(table, 'tr').forEach(row=>{
      const cells = row.children.filter(c=>c.tag==='td'||c.tag==='th');
      if (cells.length === 2){
        const label = (cells[0].fullText || cells[0].ownText || '').trim();
        const value = (cells[1].fullText || cells[1].ownText || '').trim();
        if (label && value && label.length < 40){
          results.push({label, value, selector: buildSelectorCandidates(cells[1].el).primary.selector});
        }
      }
    });
  });
  return results;
}
const TABLE_LABEL_MAP = [
  [/bed/i,'beds'], [/bath/i,'baths'], [/sq\.?\s?ft|square\s?feet/i,'sqft'],
  [/mls/i,'mls'], [/price/i,'price'], [/status/i,'status'], [/address/i,'address']
];
function mergeTableFacts(found, tableFacts){
  tableFacts.forEach(fact=>{
    for (const [re, field] of TABLE_LABEL_MAP){
      if (re.test(fact.label) && !found[field]){
        found[field] = {value: fact.value, selector: fact.selector, stability:'medium', fallbacks: [], confidence: 0.9, source:'table'};
        break;
      }
    }
  });
}
function tryRowFacts(node){
  if (node.tag !== 'tr') return null;
  const cells = node.children.filter(c=>c.tag==='td'||c.tag==='th');
  if (cells.length === 2){
    const label = (cells[0].fullText || cells[0].ownText || '').trim();
    const value = (cells[1].fullText || cells[1].ownText || '').trim();
    if (label && value) return {label, value};
  }
  return null;
}

// ---------------------------------------------------------------------------
// Repeat detection at a single node (for the chosen ROI)
// ---------------------------------------------------------------------------
function detectDominantRepeat(node, groupMin){
  const groups = groupChildrenForRepeats(node.children, groupMin).filter(g=>g.type==='group');
  if (!groups.length) return null;
  groups.sort((a,b)=>b.members.length - a.members.length);
  const dominant = groups[0];
  const rowSel = buildRelativeSelector(dominant.members[0].el);
  const containerSel = buildSelectorCandidates(node.el).primary.selector;
  return {
    members: dominant.members,
    occurrences: dominant.members.length,
    rowSelector: rowSel,
    fullRowSelector: containerSel + ' ' + rowSel
  };
}

// ---------------------------------------------------------------------------
// Region semantics — title/icon/actions/entities/navigation. Generic signals
// that exist on (almost) any site, deliberately stopping short of inventing
// a closed taxonomy of "widget types" (hotsheet_widget, market_watch, ...) —
// that's page-specific business knowledge no deterministic scan can know,
// and is exactly the inference an AI should make FROM a title like "Hot
// Sheets", not something this tool should guess and bake in as fact.
// All of these skip descending into an already-identified repeat group's
// members — those rows are list content (covered by samples/entities at the
// row level already), not one-off section metadata, and walking into them
// would just duplicate/noise the result.
// ---------------------------------------------------------------------------
function repeatMemberEls(repeat){
  return repeat ? new Set(repeat.members.map(m=>m.el)) : null;
}
function extractTitle(node, skip){
  let found = null;
  // no depth cap — real widget headers are routinely 6-7 levels deep
  // (div > div > table > tbody > tr > td > span.title), the early exit on
  // `found` already bounds the work to one short-circuited pre-order walk
  function walk(n){
    if (found || (skip && skip.has(n.el))) return;
    if (/\b(title|heading)\b/i.test(n.classes.join(' ')) && n.ownText){ found = n.ownText; return; }
    if (/^h[1-6]$/.test(n.tag) && n.fullText){ found = n.fullText; return; }
    n.children.forEach(walk);
  }
  walk(node);
  return found ? truncate(found, 60) : null;
}
function extractIcon(node, skip){
  let found = null;
  function walk(n){
    if (found || (skip && skip.has(n.el))) return;
    const iconClass = n.classes.find(c=>/^icon[_-]/i.test(c));
    if (iconClass){ found = iconClass; return; }
    n.children.forEach(walk);
  }
  walk(node);
  return found;
}
const ACTION_CHROME_RE = /\b(toggle|collapse|hide|expand|dismiss)\b/i;
function collectActions(node, skip, acc){
  acc = acc || [];
  if (skip && skip.has(node.el)) return acc;
  const isButton = node.tag === 'button' || (node.tag === 'input' && ['submit','button'].includes((node.attrs.type||'').toLowerCase()));
  const isPostbackLink = node.tag === 'a' && /^javascript:/i.test(node.attrs.href||'');
  if (isButton || isPostbackLink){
    const idAndClass = node.id + ' ' + node.classes.join(' ');
    const label = (node.ownText || node.attrs.value || '').trim();
    if (label && !ACTION_CHROME_RE.test(idAndClass)){
      acc.push({label: truncate(label,40), selector: buildSelectorCandidates(node.el).primary.selector});
    }
  }
  node.children.forEach(c=>collectActions(c, skip, acc));
  return acc;
}
const ENTITY_COUNT_RE = /^(.{2,60}?)\s*\((\d+)\)$/;
function collectEntities(node, skip, acc){
  acc = acc || [];
  if (acc.length >= 30 || (skip && skip.has(node.el))) return acc;
  const m = (node.ownText||'').trim().match(ENTITY_COUNT_RE);
  if (m) acc.push({name: m[1].trim(), count: parseInt(m[2],10), selector: buildSelectorCandidates(node.el).primary.selector});
  node.children.forEach(c=>collectEntities(c, skip, acc));
  return acc;
}
function collectNavigation(node, skip, acc){
  acc = acc || [];
  if (acc.length >= 15 || (skip && skip.has(node.el))) return acc;
  if (node.tag === 'a' && node.attrs.href && !/^javascript:/i.test(node.attrs.href)){
    const label = (node.ownText||'').trim();
    if (label) acc.push({label: truncate(label,50), target: node.attrs.href});
  }
  node.children.forEach(c=>collectNavigation(c, skip, acc));
  return acc;
}

// ---------------------------------------------------------------------------
// Serializers
// ---------------------------------------------------------------------------
// "Token strength" (Settings/payload tab) controls only how much text/sample
// detail survives in the dom_snapshot body — never which fields/selectors/
// ROI get chosen, that's analysis, not verbosity. `high` reproduces the
// exact original truncation numbers, so the default behavior is unchanged.
const VERBOSITY_PROFILES = {
  high:   {textMax:200,      hrefMax:40,       sampleCount:3, sampleMax:80,  collapseRepeats:true},
  medium: {textMax:600,      hrefMax:80,       sampleCount:6, sampleMax:160, collapseRepeats:true},
  low:    {textMax:Infinity, hrefMax:Infinity, sampleCount:0, sampleMax:0,   collapseRepeats:false},
};
function nodeLabel(node, profile){
  const textMax = profile && profile.textMax!=null ? profile.textMax : 200;
  const hrefMax = profile && profile.hrefMax!=null ? profile.hrefMax : 40;
  let label = node.tag;
  if (node.id) label += '#'+node.id;
  // generated/hashed classes are omitted from the DSL label (not deleted from the node — see buildSelectorCandidates)
  const stableClasses = node.classes.filter(c=>!isHashedClass(c));
  if (stableClasses.length) label += '.'+stableClasses.slice(0,3).join('.');
  const bits = [];
  if (node.attrs.href) bits.push(`href="${truncate(node.attrs.href,hrefMax)}"`);
  if (node.attrs.role) bits.push(`role="${node.attrs.role}"`);
  if (node.attrs.type) bits.push(`type="${node.attrs.type}"`);
  let line = label;
  if (bits.length) line += ' ' + bits.join(' ');
  if (node.ownText) line += ` "${truncate(node.ownText,textMax)}"`;
  return line;
}
function serializeDSL(node, depth, groupMin, profile){
  depth = depth||0;
  profile = profile || VERBOSITY_PROFILES.high;
  const indent = '  '.repeat(depth);
  const groups = groupChildrenForRepeats(node.children, groupMin);
  let out = '';
  groups.forEach(item=>{
    const repNode = item.type==='single' ? item.node : item.members[0];
    const rowFacts = tryRowFacts(repNode);
    if (rowFacts){
      out += indent + `row: { label: "${rowFacts.label}", value: "${rowFacts.value}" }`;
      if (item.type==='group') out += ` [×${item.members.length}]`;
      out += '\n';
      return;
    }
    if (item.type==='single'){
      out += indent + nodeLabel(item.node, profile) + '\n';
      out += serializeDSL(item.node, depth+1, groupMin, profile);
      return;
    }
    // at low strength, no member is collapsed away — every row is shown in
    // full instead of one sample + "…N more" + a 3-line text digest
    if (!profile.collapseRepeats){
      item.members.forEach(m=>{
        out += indent + nodeLabel(m, profile) + '\n';
        out += serializeDSL(m, depth+1, groupMin, profile);
      });
      return;
    }
    out += indent + nodeLabel(item.members[0], profile) + ` [×${item.members.length}]\n`;
    out += serializeDSL(item.members[0], depth+1, groupMin, profile);
    if (item.members.length>1){
      out += indent + `  …${item.members.length-1} more, same structure (selector: ${buildRelativeSelector(item.members[0].el)})\n`;
    }
    // member[0] is just whichever row happened to sort first — on a real
    // page that's frequently a blank/placeholder row (e.g. an empty source
    // line, an ad slot, a "no data" row), so its structural shape alone can
    // look meaningless even though the OTHER 40,000 members carry real
    // content. Scan forward for a few non-blank rows and show their actual
    // text, so the AI sees real values instead of just an empty skeleton.
    if (profile.sampleCount > 0){
      const scanLimit = Math.min(item.members.length, 50);
      const textSamples = [];
      for (let i=0; i<scanLimit && textSamples.length<profile.sampleCount; i++){
        const t = (item.members[i].fullText||'').trim();
        if (t) textSamples.push(t);
      }
      if (textSamples.length){
        out += indent + 'samples:\n';
        textSamples.forEach(t=>{ out += indent + `  - "${truncate(t, profile.sampleMax)}"\n`; });
      }
    }
  });
  return out;
}
function openTag(node){
  let tag = `<${node.tag}`;
  if (node.id) tag += ` id="${node.id}"`;
  if (node.classes.length) tag += ` class="${node.classes.join(' ')}"`;
  Object.keys(node.attrs).forEach(k=>{
    if (k==='id' || k==='class') return;
    tag += ` ${k}="${escapeHtml(node.attrs[k])}"`;
  });
  tag += '>';
  return tag;
}
function serializeHTML(node, depth, groupMin, profile){
  depth = depth||0;
  profile = profile || VERBOSITY_PROFILES.high;
  const indent = '  '.repeat(depth);
  const groups = groupChildrenForRepeats(node.children, groupMin);
  let html = '';
  groups.forEach(item=>{
    if (item.type==='single'){
      html += indent + openTag(item.node) + (item.node.ownText ? escapeHtml(item.node.ownText) : '') + '\n';
      html += serializeHTML(item.node, depth+1, groupMin, profile);
      html += indent + `</${item.node.tag}>\n`;
      return;
    }
    if (!profile.collapseRepeats){
      item.members.forEach(m=>{
        html += indent + openTag(m) + (m.ownText ? escapeHtml(m.ownText) : '') + '\n';
        html += serializeHTML(m, depth+1, groupMin, profile);
        html += indent + `</${m.tag}>\n`;
      });
      return;
    }
    const sample = item.members[0];
    html += indent + openTag(sample) + (sample.ownText ? escapeHtml(sample.ownText) : '') + '\n';
    html += serializeHTML(sample, depth+1, groupMin, profile);
    html += indent + `</${sample.tag}>\n`;
    if (item.members.length>1) html += indent + `<!-- ${item.members.length-1} more ${sample.tag}, same structure -->\n`;
  });
  return html;
}

// serializeDSL/serializeHTML only walk element children — a leaf node (e.g.
// a bare <code>/<p> with just text, no child elements) always serializes to
// '' in both formats. Fall back to the node's own tag+text so leaf ROIs/
// sections still show their content instead of a blank dom_snapshot.
function serializeBody(node, groupMin, htmlMode, profile){
  profile = profile || VERBOSITY_PROFILES.high;
  if (node.children.length) return htmlMode ? serializeHTML(node, 0, groupMin, profile) : serializeDSL(node, 0, groupMin, profile);
  if (!node.ownText && !node.fullText) return '';
  const text = node.ownText || node.fullText;
  return htmlMode ? `${openTag(node)}${escapeHtml(text)}</${node.tag}>` : nodeLabel(node, profile);
}

// ---------------------------------------------------------------------------
// Section map — for multi_section pages (dashboards), summarize every
// candidate region as a one-line entry instead of fully expanding just one,
// so the AI sees the whole page's shape and can pick a target to drill into
// ---------------------------------------------------------------------------
// `hint` alone is a table of contents, not something an AI can act on without
// guessing — it can't see a section's actual fields, selectors, or text. Run
// each section through the same field-detection/serialization treatment a
// single-ROI page gets, so every widget's full detail is inline and no
// region needs to be hand-picked just to find out what's inside it.
function buildSectionMap(nodes, groupMin, htmlMode, profile){
  return nodes.map(node=>{
    const selector = buildSelectorCandidates(node.el).primary.selector;
    // label is a one-line section title, not the dom_snapshot body — always
    // the default truncation regardless of strength, so the sections: list
    // itself doesn't change shape between High/Medium/Low.
    const label = truncate(nodeLabel(node), 70);
    const groups = groupChildrenForRepeats(node.children, groupMin).filter(g=>g.type==='group');
    const maxGroup = groups.reduce((m,g)=>Math.max(m, g.members.length), 0);
    let hint;
    if (maxGroup >= groupMin){
      const sampleTag = node.children[0] ? node.children[0].tag : 'item';
      hint = `repeating list of ${maxGroup} ${sampleTag} items`;
    } else if (node.inputCount > 0){
      hint = `form-like block, ${node.inputCount} input${node.inputCount===1?'':'s'}`;
    } else if (node.fullText){
      hint = `text block: ${truncate(node.fullText.replace(/\s+/g,' '), 60)}`;
    } else {
      hint = `${node.elementCount} elements, no text`;
    }

    const repeat = detectDominantRepeat(node, groupMin);
    const sampleNode = repeat ? repeat.members[0] : node;
    const fields = {};
    detectFields(sampleNode, fields);
    const tableFacts = detectTableFacts(sampleNode);
    mergeTableFacts(fields, tableFacts);
    const formFields = collectFormFields(node);
    const body = serializeBody(node, groupMin, htmlMode, profile);

    const skip = repeatMemberEls(repeat);
    const title = extractTitle(node, skip);
    const icon = extractIcon(node, skip);
    const actions = collectActions(node, skip);
    const entities = collectEntities(node, skip);
    const navigation = collectNavigation(node, skip);

    return {selector, label, hint, fields, repeat, tableFacts, formFields, body, title, icon, actions, entities, navigation};
  });
}

// ---------------------------------------------------------------------------
// Summary assembler
// ---------------------------------------------------------------------------
// Shared by the single-ROI path and each multi_section entry — emits
// fields_detected/repeating_structures/table_facts/form_fields/dom_snapshot
// at a given indent level, so a dashboard's section map carries the same
// full field/selector detail a single-region page gets, not just a hint.
function appendRegionDetail(lines, pad, ctx){
  if (ctx.title) lines.push(`${pad}title: "${ctx.title}"`);
  if (ctx.icon) lines.push(`${pad}icon: "${ctx.icon}"`);
  if (ctx.actions && ctx.actions.length){
    lines.push(pad+'actions:');
    ctx.actions.forEach(a=>{ lines.push(`${pad}  - { label: "${a.label}", selector: "${a.selector}" }`); });
  }
  if (ctx.navigation && ctx.navigation.length){
    lines.push(pad+'navigation:');
    ctx.navigation.forEach(n=>{ lines.push(`${pad}  - { label: "${n.label}", target: "${n.target}" }`); });
  }
  if (ctx.entities && ctx.entities.length){
    lines.push(pad+'entities:');
    ctx.entities.forEach(e=>{ lines.push(`${pad}  - { name: "${e.name}", count: ${e.count}, selector: "${e.selector}" }`); });
  }
  lines.push(pad+'fields_detected:');
  const fieldKeys = Object.keys(ctx.fields||{});
  if (!fieldKeys.length) lines.push(pad+'  {}');
  fieldKeys.forEach(k=>{
    const f = ctx.fields[k];
    const fallbackStr = (f.fallbacks && f.fallbacks.length) ? `, fallbacks: [${f.fallbacks.map(s=>`"${s}"`).join(', ')}]` : '';
    lines.push(`${pad}  ${k}: { value: "${f.value}", selector: "${f.selector}", stability: "${f.stability}", confidence: ${f.confidence}${fallbackStr} }`);
  });
  lines.push(pad+'repeating_structures:');
  if (ctx.repeat){
    lines.push(`${pad}  - row_selector: "${ctx.repeat.fullRowSelector}"`);
    lines.push(`${pad}    occurrences: ${ctx.repeat.occurrences}`);
  } else {
    lines.push(pad+'  []');
  }
  if (ctx.tableFacts && ctx.tableFacts.length){
    lines.push(pad+'table_facts:');
    ctx.tableFacts.forEach(f=>{
      lines.push(`${pad}  - { label: "${f.label}", value: "${f.value}", selector: "${f.selector}" }`);
    });
  }
  if (ctx.formFields && ctx.formFields.length){
    // generic — every interactive field in the region, regardless of whether
    // it matched a semantic pattern, so the AI can write fill/select code for
    // login forms, search filters, or data-entry forms, not just read listings
    lines.push(pad+'form_fields:');
    const cap = 60;
    ctx.formFields.slice(0, cap).forEach(f=>{
      lines.push(`${pad}  - { label: "${f.label}", name: "${f.name}", type: "${f.type}", value: "${f.value}", selector: "${f.selector}" }`);
    });
    if (ctx.formFields.length > cap) lines.push(`${pad}  # …${ctx.formFields.length - cap} more fields omitted`);
  }
  lines.push(pad+'dom_snapshot: |');
  ctx.body.split('\n').forEach(l=> lines.push(pad+'  '+l));
}
// Modals/offcanvas/popovers are page-wide overlays, not part of whichever
// region won ROI/section scoring — so they're appended once, after the main
// content, regardless of page_type (a login form, a dashboard, and a detail
// page can each have their own certification dialog or filter drawer).
function appendModals(lines, ctx){
  if (!ctx.modals || !ctx.modals.length) return;
  lines.push('modals:');
  ctx.modals.forEach(m=>{
    lines.push(`  - selector: "${m.selector}"`);
    lines.push(`    label: "${m.label}"`);
    appendRegionDetail(lines, '    ', m);
  });
}
// Schema.org JSON-LD/__NEXT_DATA__/etc. blobs are extracted document-wide,
// before ROI selection ever runs — so they carry title/author/date/tags
// even when the chosen ROI is much narrower than the whole article (e.g. a
// blog post's <h1> lives in a page-wide <header>, never a descendant of the
// dense paragraph block that wins ROI scoring). Surfacing them here closes
// that gap for any page that ships structured data, independent of layout.
const STRUCTURED_SKIP_TYPES = ['BreadcrumbList', 'WebSite', 'SiteNavigationElement'];
function summarizeStructuredFact(json){
  const type = json['@type'];
  if (!type || STRUCTURED_SKIP_TYPES.includes(type)) return null;
  const title = json.headline || json.name || json.title;
  const author = json.author ? (typeof json.author === 'string' ? json.author : json.author.name) : null;
  const date = json.datePublished || json.dateCreated || json.uploadDate;
  const keywords = Array.isArray(json.keywords) ? json.keywords
    : (typeof json.keywords === 'string' ? json.keywords.split(',').map(s=>s.trim()).filter(Boolean) : null);
  const fact = {type};
  if (title) fact.title = truncate(String(title), 120);
  if (author) fact.author = String(author);
  if (date) fact.date = String(date);
  if (json.description) fact.description = truncate(String(json.description), 200);
  if (keywords && keywords.length) fact.keywords = keywords.slice(0, 10);
  // a bare {"@type": "X"} with nothing else useful isn't worth a line
  return Object.keys(fact).length > 1 ? fact : null;
}
function appendStructuredFacts(lines, structured){
  if (!structured || !structured.length) return;
  const facts = structured.map(s => s.json ? summarizeStructuredFact(s.json) : null).filter(Boolean);
  if (!facts.length) return;
  lines.push('structured_data:');
  facts.forEach(f=>{
    lines.push(`  - type: ${f.type}`);
    if (f.title) lines.push(`    title: "${f.title}"`);
    if (f.author) lines.push(`    author: "${f.author}"`);
    if (f.date) lines.push(`    date: "${f.date}"`);
    if (f.description) lines.push(`    description: "${f.description}"`);
    if (f.keywords) lines.push(`    keywords: [${f.keywords.map(k=>`"${k}"`).join(', ')}]`);
  });
}
function assembleSummary(ctx){
  const lines = [];
  if (ctx.format) lines.push(`format: ${ctx.format}`);
  if (ctx.sourceNote) lines.push(`source_note: "${ctx.sourceNote}"`);
  lines.push(`page_type: ${ctx.pageType}`);
  appendStructuredFacts(lines, ctx.structured);
  if (ctx.pageType === 'multi_section' && ctx.sections && ctx.sections.length){
    // no single region represents this page — emit full detail for every
    // section (not just a hint), so the AI never has to guess at a widget's
    // actual fields/selectors or hand-pick a region just to see what's inside
    lines.push('sections:');
    ctx.sections.forEach(s=>{
      lines.push(`  - selector: "${s.selector}"`);
      lines.push(`    label: "${s.label}"`);
      lines.push(`    hint: "${s.hint}"`);
      appendRegionDetail(lines, '    ', s);
    });
    appendModals(lines, ctx);
    return lines.join('\n');
  }
  lines.push(`roi_selector: "${ctx.roiSelector}"`);
  appendRegionDetail(lines, '', ctx);
  appendModals(lines, ctx);
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Pattern collection (pure analysis used by UI rendering)
// ---------------------------------------------------------------------------
function collectAllPatterns(node, groupMin){
  const results=[];
  function walk(n){
    if(!n.el) return;
    const groups=groupChildrenForRepeats(n.children,groupMin).filter(g=>g.type==='group');
    groups.forEach(g=>{
      const containerSel=buildSelectorCandidates(n.el).primary.selector;
      const rowSel=buildRelativeSelector(g.members[0].el);
      const struct=g.members[0].children.slice(0,6).map(c=>nodeLabel(c).split('\n')[0]).join('\n');
      results.push({containerSel,rowSel,fullRowSel:containerSel+' '+rowSel,occurrences:g.members.length,struct});
    });
    n.children.forEach(walk);
  }
  walk(node);
  return results;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------
export {
  VERBOSITY_PROFILES,
  estimateTokens,
  truncate,
  escapeHtml,
  isHashedClass,
  detectSourceViewer,
  reconstructFromSourceViewer,
  extractStructuredData,
  cleanDocument,
  buildTree,
  scoreTree,
  detectPageType,
  findROICandidates,
  widenSingleRecordROI,
  findMultiSectionRoot,
  findAuxPanels,
  buildSelectorCandidates,
  buildRelativeSelector,
  nodeLabel,
  detectFields,
  collectFormFields,
  detectTableFacts,
  mergeTableFacts,
  detectDominantRepeat,
  collectAllPatterns,
  buildSectionMap,
  repeatMemberEls,
  extractTitle,
  extractIcon,
  collectActions,
  collectEntities,
  collectNavigation,
  serializeDSL,
  serializeHTML,
  serializeBody,
  assembleSummary,
};
