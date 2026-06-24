import {
  detectSourceViewer, reconstructFromSourceViewer, extractStructuredData,
  cleanDocument, buildTree, scoreTree,
  detectPageType, findROICandidates, findMultiSectionRoot,
} from '../engine.js';

function parse(html){ return new DOMParser().parseFromString(html, 'text/html'); }

describe('detectSourceViewer / reconstructFromSourceViewer', () => {
  test('Chromium view-source table id is a definitive signal', () => {
    const doc = parse('<table id="viewsource"><tr><td class="line-content">&lt;div&gt;</td></tr></table>');
    const r = detectSourceViewer(doc);
    expect(r.isSourceViewer).toBe(true);
    expect(r.confidence).toBe(0.99);
  });

  test('line-content alone (no highlighter spans, below threshold) is not enough', () => {
    const doc = parse('<table><tr><td class="line-content">hi</td></tr></table>');
    const r = detectSourceViewer(doc);
    expect(r.isSourceViewer).toBe(false);
    expect(r.confidence).toBe(0);
  });

  test('enough line-content rows + highlighter spans together count as a source viewer', () => {
    const rows = Array.from({length: 12}, (_,i)=>
      `<tr><td class="line-content"><span class="html-tag">div</span> line ${i}</td></tr>`
    ).join('');
    const doc = parse(`<table>${rows}</table>`);
    const r = detectSourceViewer(doc);
    expect(r.isSourceViewer).toBe(true);
    expect(r.lineContentCount).toBe(12);
  });

  test('reconstructFromSourceViewer joins decoded line content with newlines', () => {
    const doc = parse('<table><tr><td class="line-content">&lt;div&gt;</td></tr><tr><td class="line-content">&lt;/div&gt;</td></tr></table>');
    expect(reconstructFromSourceViewer(doc)).toBe('<div>\n</div>');
  });

  test('reconstructFromSourceViewer returns empty string with nothing to reconstruct', () => {
    const doc = parse('<div>plain page</div>');
    expect(reconstructFromSourceViewer(doc)).toBe('');
  });

  // Regression: a real article page's view-source export had ~700 literal
  // U+00A0 (non-breaking space) characters — Chrome pads indentation with
  // NBSP, not regular spaces, in its syntax-highlighted markup. The HTML5
  // tokenizer does NOT treat U+00A0 as valid whitespace between a tag name
  // and its attributes, so "<header x-data=...>" breaks that tag's
  // parsing — <head> ends up empty, <h1> and everything around it gets
  // swallowed as inert text. Root cause of a long real-world debugging
  // session that looked like a scoring/detection bug but was actually this.
  test('NBSP between a tag name and its attribute is normalized, not left to corrupt parsing', () => {
    const raw = `<header x-data="{}"><h1>Real Title</h1></header>`;
    const escaped = raw.replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const doc = parse(`<table><tr><td class="line-content">${escaped}</td></tr></table>`);
    const reconstructed = reconstructFromSourceViewer(doc);
    expect(reconstructed).not.toContain(' ');
    const reparsed = parse(reconstructed);
    expect(reparsed.querySelector('h1')?.textContent).toBe('Real Title');
  });
});

describe('extractStructuredData', () => {
  test('extracts JSON-LD', () => {
    const doc = parse('<script type="application/ld+json">{"@type":"Product","name":"Widget"}</script>');
    const results = extractStructuredData(doc);
    expect(results).toHaveLength(1);
    expect(results[0].source).toBe('JSON-LD');
    expect(results[0].json.name).toBe('Widget');
  });

  // Regression: a real-world reconstructed view-source export had an
  // earlier unbalanced <script> that put the browser's HTML parser into
  // "raw text" mode, swallowing every subsequent tag — the ld+json script
  // never became a real DOM node (doc.querySelectorAll found zero), even
  // though the literal text was still fully intact in the raw HTML string.
  test('finds JSON-LD via the raw HTML string even when DOM parsing corrupts script discovery', () => {
    const rawHtml = `<!doctype html><html><head>
      <script>var x = 1; // an unclosed/malformed script tag upstream
      <script type="application/ld+json">{"@type":"BlogPosting","headline":"Real Headline"}</script>
      </head><body><div>content</div></body></html>`;
    const doc = parse(rawHtml);
    // confirms the premise: DOM-based discovery genuinely fails here
    expect(doc.querySelectorAll('script[type="application/ld+json"]').length).toBe(0);

    const results = extractStructuredData(doc, rawHtml);
    expect(results).toHaveLength(1);
    expect(results[0].json.headline).toBe('Real Headline');
  });

  test('without a rawHtml argument, falls back to the live DOM (backward compatible)', () => {
    const doc = parse('<script type="application/ld+json">{"@type":"Product","name":"Widget"}</script>');
    const results = extractStructuredData(doc); // no second arg
    expect(results[0].json.name).toBe('Widget');
  });

  test('extracts __NEXT_DATA__', () => {
    const doc = parse('<script id="__NEXT_DATA__" type="application/json">{"props":{"a":1}}</script>');
    const results = extractStructuredData(doc);
    expect(results[0].source).toBe('__NEXT_DATA__');
    expect(results[0].json.props.a).toBe(1);
  });

  test('extracts a named application/json script that is not __NEXT_DATA__', () => {
    const doc = parse('<script id="page-data" type="application/json">{"x":2}</script>');
    const results = extractStructuredData(doc);
    expect(results[0].source).toBe('page-data');
  });

  test('extracts window.__INITIAL_STATE__ assignment from an inline script', () => {
    const doc = parse('<script>window.__INITIAL_STATE__ = {"user":"alice"};</script>');
    const results = extractStructuredData(doc);
    expect(results[0].source).toBe('window.__INITIAL_STATE__');
    expect(results[0].json.user).toBe('alice');
  });

  test('malformed JSON never throws, and is reported as a visible error entry instead of silently dropped', () => {
    // a real-world bug: silently dropping parse failures made them
    // indistinguishable from "no structured data on this page", which is
    // exactly what made a real page's broken JSON-LD invisible to debug.
    const doc = parse('<script type="application/ld+json">{not valid json</script>');
    expect(() => extractStructuredData(doc)).not.toThrow();
    const results = extractStructuredData(doc);
    expect(results).toHaveLength(1);
    expect(results[0].json).toBeNull();
    expect(results[0].error).toBeTruthy();
    expect(results[0].raw).toContain('not valid json');
  });

  test('a page with no structured data returns an empty array', () => {
    const doc = parse('<div>nothing here</div>');
    expect(extractStructuredData(doc)).toEqual([]);
  });
});

describe('cleanDocument', () => {
  test('strip removes script/style and site-chrome landmarks', () => {
    const doc = parse(`
      <body>
        <nav>menu</nav>
        <header>top</header>
        <script>evil()</script>
        <style>.x{}</style>
        <main>content</main>
        <footer>bottom</footer>
      </body>
    `);
    const root = cleanDocument(doc, {strip:true, hidden:false});
    expect(root.querySelector('nav')).toBeNull();
    expect(root.querySelector('header')).toBeNull();
    expect(root.querySelector('footer')).toBeNull();
    expect(root.querySelector('script')).toBeNull();
    expect(root.querySelector('style')).toBeNull();
    expect(root.querySelector('main')).not.toBeNull();
  });

  test('strip removes HTML comments', () => {
    const doc = parse('<div><!-- secret -->visible</div>');
    const root = cleanDocument(doc, {strip:true, hidden:false});
    expect(root.innerHTML).not.toContain('secret');
    expect(root.textContent).toContain('visible');
  });

  test('hidden removes elements with [hidden], aria-hidden, or inline display:none', () => {
    const doc = parse(`
      <div>
        <span hidden>a</span>
        <span aria-hidden="true">b</span>
        <span style="display:none">c</span>
        <span>visible</span>
      </div>
    `);
    const root = cleanDocument(doc, {strip:false, hidden:true});
    expect(root.textContent.trim()).toBe('visible');
  });

  test('without strip/hidden, chrome and hidden elements are not removed', () => {
    // stripAttributes always runs (it's unconditional), so the literal
    // `hidden` attribute itself is gone either way — only its element
    // removal is gated by the `hidden` option.
    const doc = parse('<div><nav>menu</nav><span class="x" hidden>x</span></div>');
    const root = cleanDocument(doc, {strip:false, hidden:false});
    expect(root.querySelector('nav')).not.toBeNull();
    expect(root.querySelector('span.x')).not.toBeNull();
  });

  test('strips non-allowlisted attributes but keeps data-* and the allowlist', () => {
    const doc = parse('<div id="x" class="y" data-test="z" onclick="evil()" style="color:red"></div>');
    const root = cleanDocument(doc, {strip:false, hidden:false});
    const el = root.querySelector('div');
    expect(el.getAttribute('id')).toBe('x');
    expect(el.getAttribute('class')).toBe('y');
    expect(el.getAttribute('data-test')).toBe('z');
    expect(el.hasAttribute('onclick')).toBe(false);
    expect(el.hasAttribute('style')).toBe(false);
  });
});

describe('buildTree collapse behavior', () => {
  test('collapses an identity-less generic wrapper with exactly one child and no text', () => {
    const doc = parse('<div><div><span class="x">content</span></div></div>');
    const root = doc.body;
    const tree = buildTree(root, true);
    // <body> itself is never collapsed (not a GENERIC_TAG) — both nested
    // divs collapse away, leaving body's only child as the span.
    expect(tree.tag).toBe('body');
    expect(tree.children).toHaveLength(1);
    expect(tree.children[0].tag).toBe('span');
    expect(tree.children[0].classes).toContain('x');
  });

  test('does not collapse when collapse=false', () => {
    const doc = parse('<div><div><span class="x">content</span></div></div>');
    const tree = buildTree(doc.body, false);
    expect(tree.tag).toBe('body');
    expect(tree.children[0].tag).toBe('div');
    expect(tree.children[0].children[0].tag).toBe('div');
  });

  test('does not collapse a wrapper that has its own id/class/text or multiple children', () => {
    const doc = parse('<div class="keep"><span>a</span></div>');
    const tree = buildTree(doc.body, true);
    expect(tree.children[0].tag).toBe('div');
    expect(tree.children[0].classes).toContain('keep');
  });
});

describe('scoreTree', () => {
  test('computes elementCount, fullText, and inputCount across a small tree', () => {
    const doc = parse('<div><p>hello</p><input type="text" value="world"><input type="hidden" value="skip-me"></div>');
    const tree = buildTree(doc.body, false);
    scoreTree(tree);
    expect(tree.elementCount).toBe(5); // body, div, p, input(text), input(hidden) — elementCount counts every element regardless of input type
    expect(tree.fullText).toContain('hello');
    expect(tree.inputCount).toBe(1); // only the non-hidden input counts
  });

  test('an empty wrapper with no text/children/identity scores negatively', () => {
    const doc = parse('<div><div></div></div>');
    const tree = buildTree(doc.body, false);
    scoreTree(tree);
    const emptyInner = tree.children[0].children[0];
    expect(emptyInner.score).toBeLessThan(0);
  });
});

describe('detectPageType edge cases', () => {
  test('an unknown, sparse page with no signals falls back to unknown', () => {
    const doc = parse('<div><span>hi</span></div>');
    const tree = buildTree(cleanDocument(doc, {strip:true, hidden:true}), true);
    scoreTree(tree);
    expect(detectPageType(tree, 4, [], null)).toBe('unknown');
  });

  test('4+ real inputs with no dominant repeat is classified as a form', () => {
    const doc = parse(`
      <form>
        <input type="text" name="a">
        <input type="text" name="b">
        <input type="text" name="c">
        <input type="text" name="d">
      </form>
    `);
    const tree = buildTree(cleanDocument(doc, {strip:true, hidden:true}), true);
    scoreTree(tree);
    const candidates = findROICandidates(tree, 4);
    expect(detectPageType(tree, 4, candidates, null)).toBe('form');
  });
});

describe('findMultiSectionRoot', () => {
  test('finds a dashboard root when 5+ distinct, substantial sibling widgets exist', () => {
    const widgets = [
      '<div class="w1"><h2>Revenue</h2><p>Total revenue this quarter across all regions was strong</p></div>',
      '<div class="w2"><table><tr><td>a</td><td>b</td></tr></table><p>Some table widget description text</p></div>',
      '<div class="w3"><input type="text"><input type="text"></div>',
      '<div class="w4"><p>A long block of descriptive text that is well over twenty characters long</p></div>',
      '<div class="w5"><ul><li>one</li><li>two</li><li>three</li></ul><p>List widget with extra description</p></div>',
    ].join('');
    const doc = parse(`<div id="dashboard">${widgets}</div>`);
    const tree = buildTree(cleanDocument(doc, {strip:true, hidden:true}), true);
    scoreTree(tree);
    const result = findMultiSectionRoot(tree, 4);
    expect(result).not.toBeNull();
    expect(result.qualifying.length).toBeGreaterThanOrEqual(4);
  });

  test('a simple single-content page has no multi-section root', () => {
    const doc = parse('<article><h1>Title</h1><p>Just one article of content.</p></article>');
    const tree = buildTree(cleanDocument(doc, {strip:true, hidden:true}), true);
    scoreTree(tree);
    expect(findMultiSectionRoot(tree, 4)).toBeNull();
  });

  // Regression: a real homepage had 8 distinct sections (hero, recent
  // articles, events, categories, popular, political, trending, load-more)
  // that each happened to open with the same generic
  // "<section><div class="max-w-[1440px] mx-auto px-6"><h2>...</h2>
  // <div>...</div></div></section>" wrapper. A shallow one-level fingerprint
  // can't tell them apart, so all 8 false-grouped as one giant "repeated_list",
  // and even after that's fixed, the dashboard's own <main> (aggregating
  // every widget's score) was still the single highest-scoring ROI
  // candidate in the whole document — which the old topScoreShare check
  // (top candidate vs. whole tree) misread as "one thing dominates the
  // page", blocking multi_section. Both needed fixing together.
  test('distinct sections sharing a generic wrapper shape are not false-grouped, and the dashboard root does not block multi_section', () => {
    const section = (heading, contentHtml) =>
      `<section class="py-12"><div class="max-w-[1440px] mx-auto px-6"><h2>${heading}</h2><div>${contentHtml}</div></div></section>`;
    const html = [
      section('Hero', '<a href="/a"><img src="h.jpg"><div><h1>Headline</h1><p>Deck text</p></div></a>'),
      section('Recent', '<article><a href="/b"><img src="b.jpg"></a><h3>One</h3><p>Excerpt</p></article><article><a href="/c"><img src="c.jpg"></a><h3>Two</h3><p>Excerpt</p></article>'),
      section('Events', '<a href="/e1"><div><p>22</p><p>Jun</p></div><div><p>Event one</p><p>Venue</p></div></a><a href="/e2"><div><p>12</p><p>Jun</p></div><div><p>Event two</p><p>Venue</p></div></a>'),
      section('Categories', '<a href="/cat1"><div><span>Cat one</span><span>26</span></div></a><a href="/cat2"><div><span>Cat two</span><span>11</span></div></a>'),
      section('Popular', '<div class="cursor-pointer"><a href="/p1"><div><img src="p1.jpg"></div><h3>Pop one</h3></a></div><div class="cursor-pointer"><a href="/p2"><div><img src="p2.jpg"></div><h3>Pop two</h3></a></div>'),
      section('Political', '<div class="cursor-pointer"><a href="/q1"><div><img src="q1.jpg"></div><h3>Pol one</h3></a></div><div class="cursor-pointer"><a href="/q2"><div><img src="q2.jpg"></div><h3>Pol two</h3></a></div>'),
      section('Trending', '<div class="cursor-pointer"><a href="/t1"><div><img src="t1.jpg"></div><h3>Tr one</h3></a></div><div class="cursor-pointer"><a href="/t2"><div><img src="t2.jpg"></div><h3>Tr two</h3></a></div>'),
      section('More', '<article><a href="/m1"><img src="m1.jpg"></a><h3>More one</h3></article><article><a href="/m2"><img src="m2.jpg"></a><h3>More two</h3></article>'),
    ].join('');
    const doc = parse(`<main>${html}</main>`);
    const tree = buildTree(cleanDocument(doc, {strip:true, hidden:true}), true);
    scoreTree(tree);
    const main = tree.children[0];
    const candidates = findROICandidates(tree, 4);
    const top = candidates[0];
    expect(top.maxGroup).toBeLessThan(4);
    const msr = findMultiSectionRoot(tree, 4);
    expect(msr).not.toBeNull();
    expect(msr.qualifying.length).toBeGreaterThanOrEqual(5);
    expect(detectPageType(tree, 4, candidates, msr)).toBe('multi_section');
  });
});
