import {
  buildTree, scoreTree, cleanDocument,
  serializeDSL, serializeHTML, serializeBody, nodeLabel,
  VERBOSITY_PROFILES,
} from '../engine.js';

function tree(html, {collapse=false} = {}){
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const root = cleanDocument(doc, {strip:true, hidden:true});
  const t = buildTree(root, collapse);
  scoreTree(t);
  return t;
}

const cards = (n, textLen) => `<div>${
  Array.from({length:n}, (_,i)=>`<div class="card"><h2>Item ${i}</h2><p>${'x'.repeat(textLen)} ${i}</p></div>`).join('')
}</div>`;

describe('VERBOSITY_PROFILES', () => {
  test('high reproduces the exact original truncation numbers', () => {
    expect(VERBOSITY_PROFILES.high).toEqual({textMax:200, hrefMax:40, sampleCount:3, sampleMax:80, collapseRepeats:true});
  });

  test('calling serializeDSL/serializeHTML/serializeBody with no profile defaults to high (backward compatible)', () => {
    const body = tree(cards(5, 10)).children[0];
    expect(serializeDSL(body, 0, 4)).toBe(serializeDSL(body, 0, 4, VERBOSITY_PROFILES.high));
    expect(serializeHTML(body, 0, 4)).toBe(serializeHTML(body, 0, 4, VERBOSITY_PROFILES.high));
    expect(serializeBody(body, 4, false)).toBe(serializeBody(body, 4, false, VERBOSITY_PROFILES.high));
  });
});

describe('strength affects output size: low >= medium >= high', () => {
  test('a repeating list grows strictly as strength decreases', () => {
    const body = tree(cards(10, 5)).children[0];
    const high   = serializeDSL(body, 0, 4, VERBOSITY_PROFILES.high);
    const medium = serializeDSL(body, 0, 4, VERBOSITY_PROFILES.medium);
    const low     = serializeDSL(body, 0, 4, VERBOSITY_PROFILES.low);
    expect(medium.length).toBeGreaterThan(high.length);
    expect(low.length).toBeGreaterThan(medium.length);
  });

  test('low shows every repeated member instead of collapsing into "…N more"', () => {
    const body = tree(cards(6, 5)).children[0];
    const low = serializeDSL(body, 0, 4, VERBOSITY_PROFILES.low);
    expect(low).not.toContain('more, same structure');
    expect(low).not.toContain('samples:');
    // every item's heading text appears, not just the first
    for (let i=0; i<6; i++) expect(low).toContain(`Item ${i}`);
  });

  test('high collapses repeats and caps samples at 3', () => {
    const body = tree(cards(6, 5)).children[0];
    const high = serializeDSL(body, 0, 4, VERBOSITY_PROFILES.high);
    expect(high).toContain('…5 more, same structure');
    expect(high).toContain('samples:');
    expect((high.match(/- "/g)||[]).length).toBe(3);
  });

  test('long text is truncated more aggressively at high than at low', () => {
    const longText = 'word '.repeat(100); // 500 chars
    const t = tree(`<div><span>${longText}</span></div>`);
    const node = t.children[0].children[0]; // the <span> itself owns the text, not the wrapping <div>
    const high = nodeLabel(node, VERBOSITY_PROFILES.high);
    const low = nodeLabel(node, VERBOSITY_PROFILES.low);
    expect(high.length).toBeLessThan(low.length);
    expect(high).toContain('…'); // truncated
    expect(low).not.toContain('…'); // Infinity textMax — full text kept
  });
});

describe('strength does not affect analysis (fields/selectors/ROI)', () => {
  test('only the body changes between profiles — section label/hint/fields are identical', () => {
    // exercised indirectly via buildSectionMap in engine.serialize.test.js;
    // here we confirm nodeLabel's own non-text parts (tag/id/classes) never
    // move regardless of profile, since selectors are built from node.el,
    // never from the truncated label text.
    const t = tree('<div id="x" class="card">' + 'y'.repeat(300) + '</div>');
    const node = t.children[0];
    const high = nodeLabel(node, VERBOSITY_PROFILES.high);
    const low = nodeLabel(node, VERBOSITY_PROFILES.low);
    expect(high.startsWith('div#x.card')).toBe(true);
    expect(low.startsWith('div#x.card')).toBe(true);
  });
});
