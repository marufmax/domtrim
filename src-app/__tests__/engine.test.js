import {
  estimateTokens, truncate, escapeHtml, isHashedClass,
  cleanDocument, buildTree, scoreTree,
  serializeDSL, serializeHTML, serializeBody,
  buildSelectorCandidates, detectPageType, findROICandidates,
  detectDominantRepeat,
} from '../engine.js';

function parse(html){
  return new DOMParser().parseFromString(html, 'text/html');
}
function buildRoi(html, {strip=true, hidden=true, collapse=true} = {}){
  const doc = parse(html);
  const root = cleanDocument(doc, {strip, hidden});
  const tree = buildTree(root, collapse);
  scoreTree(tree);
  return tree;
}

describe('utilities', () => {
  test('estimateTokens roughly chars/4', () => {
    expect(estimateTokens('a'.repeat(40))).toBe(10);
    expect(estimateTokens('')).toBe(0);
  });

  test('truncate adds ellipsis only when over length', () => {
    expect(truncate('hello', 10)).toBe('hello');
    expect(truncate('hello world', 5)).toBe('hello…');
  });

  test('escapeHtml escapes the five reserved characters', () => {
    expect(escapeHtml(`<a href="x">&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  });

  test('isHashedClass flags generated/hashed class names, not plain ones', () => {
    expect(isHashedClass('css-1a2b3c')).toBe(true);
    expect(isHashedClass('sc-AbCdEf')).toBe(true);
    expect(isHashedClass('jsx-12345')).toBe(true);
    expect(isHashedClass('a1b2c3d4e5')).toBe(true); // 10 lowercase hex-ish chars
    expect(isHashedClass('card')).toBe(false);
    expect(isHashedClass('price')).toBe(false);
  });
});

describe('serializeBody (leaf-node fallback)', () => {
  // Regression: a section/ROI that's a bare text leaf (e.g. <code>some text</code>
  // with no child elements) used to serialize to '' in both DSL and HTML mode,
  // making the two payload tabs look identical for leaf-only sections.
  test('a childless node with text falls back to tag+text instead of blank', () => {
    const body = buildRoi('<code>Service disruption resolved</code>');
    const node = body.children[0]; // buildTree roots at <body>; the <code> is its child
    expect(node.children.length).toBe(0);
    expect(serializeBody(node, 4, false)).toContain('Service disruption resolved');
    expect(serializeBody(node, 4, true)).toBe('<code>Service disruption resolved</code>');
  });

  test('a childless node with no text serializes to empty string', () => {
    const body = buildRoi('<hr>');
    const node = body.children[0];
    expect(serializeBody(node, 4, false)).toBe('');
    expect(serializeBody(node, 4, true)).toBe('');
  });

  test('a node with children delegates to serializeDSL/serializeHTML', () => {
    const tree = buildRoi('<div><p>hello</p></div>');
    expect(serializeBody(tree, 4, false)).toBe(serializeDSL(tree, 0, 4));
    expect(serializeBody(tree, 4, true)).toBe(serializeHTML(tree, 0, 4));
  });
});

describe('serializeDSL vs serializeHTML', () => {
  // This is the exact distinction the "HTML tab looks identical to AI payload"
  // debugging session was chasing — assert they're never the same shape.
  test('produce genuinely different output for the same tree', () => {
    const tree = buildRoi(`
      <div class="list">
        <div class="card"><h1 class="title">Listing A</h1><span class="price">$100</span></div>
        <div class="card"><h1 class="title">Listing B</h1><span class="price">$200</span></div>
        <div class="card"><h1 class="title">Listing C</h1><span class="price">$300</span></div>
        <div class="card"><h1 class="title">Listing D</h1><span class="price">$400</span></div>
      </div>
    `);
    const dsl = serializeDSL(tree, 0, 4);
    const html = serializeHTML(tree, 0, 4);
    expect(dsl).not.toBe(html);
    expect(html).toContain('<div class="card">');
    expect(html).toContain('</div>');
    expect(dsl).not.toContain('<');
    expect(dsl).toContain('div.card');
  });
});

describe('buildSelectorCandidates', () => {
  test('prefers #id over classes', () => {
    const doc = parse('<div id="main" class="wrapper"></div>');
    const el = doc.querySelector('#main');
    const {primary} = buildSelectorCandidates(el);
    expect(primary.selector).toBe('#main');
    expect(primary.stability).toBe('high');
  });

  test('falls back to stable classes when no id', () => {
    // isHashedClass treats any 8+ letter lowercase word as "generated" (a
    // known broad heuristic, not something this test should fight) — pick
    // short class names so the assertion isn't tripped by that.
    const doc = parse('<div class="card vip"></div>');
    const el = doc.querySelector('.card');
    const {primary} = buildSelectorCandidates(el);
    expect(primary.selector).toBe('div.card.vip');
    expect(primary.stability).toBe('medium');
  });

  // Regression: el.className on SVG-namespace elements (<svg>, <circle>,
  // <path>, ...) is an SVGAnimatedString, not a string — .toString() on it
  // returns the literal "[object SVGAnimatedString]", which used to get
  // split into two fake "classes" and corrupt every selector/label that
  // touched an SVG icon (extremely common — most icon sets are inline SVG).
  test('does not produce garbage classes for SVG elements', () => {
    const doc = parse('<svg class="lucide lucide-dot"><circle cx="1" cy="1" r="1"></circle></svg>');
    const svg = doc.querySelector('svg');
    const circle = doc.querySelector('circle');
    expect(buildSelectorCandidates(svg).primary.selector).not.toContain('SVGAnimatedString');
    expect(buildSelectorCandidates(svg).primary.selector).toBe('svg.lucide.lucide-dot');
    expect(buildSelectorCandidates(circle).primary.selector).not.toContain('SVGAnimatedString');
  });
});

describe('detectDominantRepeat with status-color rows (regression)', () => {
  // Regression: fingerprinting used to include the row's own full class
  // list, so rows that are structurally identical except for a status/color
  // class (e.g. border-red-500 on one "ongoing" incident vs
  // border-green-500 on five "resolved" ones) never fingerprint-matched —
  // a real repeating list silently reported zero repeating_structures.
  test('rows differing only by a status-color class still group together', () => {
    const row = (color) => `
      <div class="flex border-l-4 border-${color}-500">
        <div class="flex"><div class="rounded-full bg-${color}-500"></div><div class="font-semibold">Incident title</div></div>
        <div><a class="text-primary" href="https://status.example/x">Details</a></div>
      </div>`;
    const body = buildRoi(`<div>${row('red')}${row('green')}${row('green')}${row('green')}${row('green')}${row('green')}</div>`, {collapse:true});
    const repeat = detectDominantRepeat(body.children[0], 4);
    expect(repeat).not.toBeNull();
    // fingerprint now ignores the row's own class, so structurally identical
    // rows group regardless of status color — all 6 are one repeat group
    expect(repeat.occurrences).toBe(6);
  });
});

describe('detectPageType', () => {
  test('a password field always wins as login_form', () => {
    const tree = buildRoi('<form><input type="text"><input type="password"></form>');
    expect(detectPageType(tree, 4, [], null)).toBe('login_form');
  });

  test('a repeating list of cards is detected as repeated_list', () => {
    const tree = buildRoi(`
      <div class="results">
        ${Array.from({length:6}, (_,i)=>`<div class="card"><h2>Item ${i}</h2><p>Some description text here for item ${i}</p></div>`).join('')}
      </div>
    `);
    const candidates = findROICandidates(tree, 4);
    expect(detectPageType(tree, 4, candidates, null)).toBe('repeated_list');
  });
});
