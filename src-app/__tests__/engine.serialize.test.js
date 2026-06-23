import {
  buildTree, scoreTree, cleanDocument,
  nodeLabel, buildRelativeSelector, collectAllPatterns,
  buildSectionMap, assembleSummary, serializeBody,
} from '../engine.js';

function tree(html, {collapse=false} = {}){
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const root = cleanDocument(doc, {strip:true, hidden:true});
  const t = buildTree(root, collapse);
  scoreTree(t);
  return t;
}

describe('nodeLabel', () => {
  test('includes tag, id, stable classes, key attrs, and truncated text', () => {
    const t = tree('<a id="cta" class="btn primary" href="/buy" role="button">Buy Now</a>');
    const label = nodeLabel(t.children[0]);
    expect(label).toContain('a#cta');
    expect(label).toContain('.btn.primary');
    expect(label).toContain('href="/buy"');
    expect(label).toContain('role="button"');
    expect(label).toContain('"Buy Now"');
  });

  test('omits hashed/generated classes from the label', () => {
    const t = tree('<div class="css-1a2b3c4d real"></div>');
    const label = nodeLabel(t.children[0]);
    expect(label).not.toContain('css-1a2b3c4d');
    expect(label).toContain('real');
  });
});

describe('buildRelativeSelector', () => {
  test('uses stable classes when present', () => {
    const t = tree('<div class="card"></div>');
    expect(buildRelativeSelector(t.children[0].el)).toBe('div.card');
  });

  test('falls back to a hashed class, then role, then bare tag', () => {
    const t1 = tree('<div class="css-xyz123ab"></div>');
    expect(buildRelativeSelector(t1.children[0].el)).toBe('div.css-xyz123ab');

    const t2 = tree('<div role="listitem"></div>');
    expect(buildRelativeSelector(t2.children[0].el)).toBe('[role="listitem"]');

    const t3 = tree('<span></span>');
    expect(buildRelativeSelector(t3.children[0].el)).toBe('span');
  });
});

describe('collectAllPatterns', () => {
  test('finds repeating groups anywhere in the tree, not just at the root', () => {
    const t = tree(`
      <div>
        <section>
          <div class="row">a</div><div class="row">b</div><div class="row">c</div><div class="row">d</div>
        </section>
      </div>
    `);
    const patterns = collectAllPatterns(t, 4);
    expect(patterns).toHaveLength(1);
    expect(patterns[0].occurrences).toBe(4);
    expect(patterns[0].rowSel).toContain('row');
  });

  test('a tree with no repeats yields no patterns', () => {
    const t = tree('<div><span>a</span><span>b</span></div>');
    expect(collectAllPatterns(t, 4)).toEqual([]);
  });
});

describe('buildSectionMap', () => {
  test('maps each node to a selector/label/hint plus full field detail', () => {
    const t = tree('<div class="widget"><h2>Revenue</h2><span>$5,000</span></div>');
    const sections = buildSectionMap([t.children[0]], 4, false);
    expect(sections).toHaveLength(1);
    expect(sections[0].label).toContain('widget');
    expect(sections[0].fields.price.value).toBe('$5,000');
    expect(sections[0].title).toBe('Revenue');
  });

  test('hint reflects a repeating list when the node has a dominant group', () => {
    const t = tree('<ul><li class="i">a</li><li class="i">b</li><li class="i">c</li><li class="i">d</li></ul>');
    const sections = buildSectionMap([t.children[0]], 4, false);
    expect(sections[0].hint).toMatch(/repeating list of 4/);
  });

  test('hint reflects a form-like block when the node has real inputs', () => {
    const t = tree('<div><input type="text"><input type="text"></div>');
    const sections = buildSectionMap([t.children[0]], 4, false);
    expect(sections[0].hint).toMatch(/form-like block, 2 inputs/);
  });

  test('htmlMode flag controls whether body is DSL or HTML', () => {
    const t = tree('<div><p>hello</p></div>');
    const dslSections = buildSectionMap([t.children[0]], 4, false);
    const htmlSections = buildSectionMap([t.children[0]], 4, true);
    expect(dslSections[0].body).not.toContain('<');
    expect(htmlSections[0].body).toContain('<p>');
  });
});

describe('assembleSummary', () => {
  function baseCtx(extra){
    return {
      pageType: 'single_record', roiSelector: '#roi',
      fields: {}, repeat: null, tableFacts: [], formFields: [],
      title: null, icon: null, actions: [], entities: [], navigation: [],
      body: 'div\n  span "hi"\n',
      ...extra,
    };
  }

  test('single-ROI path includes roi_selector and a dom_snapshot of the body', () => {
    const out = assembleSummary(baseCtx());
    expect(out).toContain('roi_selector: "#roi"');
    expect(out).toContain('page_type: single_record');
    expect(out).toContain('dom_snapshot: |');
    expect(out).toContain('span "hi"');
    expect(out).not.toContain('sections:');
  });

  test('format and source_note prepend when present', () => {
    const out = assembleSummary(baseCtx({format:'html', sourceNote:'reconstructed from view-source'}));
    const lines = out.split('\n');
    expect(lines[0]).toBe('format: html');
    expect(lines[1]).toBe('source_note: "reconstructed from view-source"');
  });

  test('fields_detected lists every field, or {} when none', () => {
    const withField = assembleSummary(baseCtx({fields: {price: {value:'$5', selector:'.p', stability:'high', confidence:0.9}}}));
    expect(withField).toContain('price: { value: "$5"');
    const noFields = assembleSummary(baseCtx());
    expect(noFields).toContain('fields_detected:\n  {}');
  });

  test('multi_section path emits a sections list instead of a single dom_snapshot, and skips roi_selector', () => {
    const out = assembleSummary({
      pageType: 'multi_section', roiSelector: '#unused',
      sections: [{
        selector: '.widget-1', label: 'div.widget-1', hint: 'text block: hi',
        fields: {}, repeat: null, tableFacts: [], formFields: [],
        title: null, icon: null, actions: [], entities: [], navigation: [],
        body: '<div>hi</div>',
      }],
    });
    expect(out).toContain('sections:');
    expect(out).toContain('selector: ".widget-1"');
    expect(out).not.toContain('roi_selector:');
  });

  test('multi_section with an empty sections array falls through to the single-ROI path', () => {
    const out = assembleSummary(baseCtx({pageType:'multi_section', sections: []}));
    expect(out).toContain('roi_selector: "#roi"');
  });
});

describe('serializeBody integration with a real multi-line tree', () => {
  test('a section with mixed text and element children still serializes via the normal path', () => {
    const t = tree('<div>intro text<p>paragraph one</p></div>');
    expect(t.children.length).toBe(1);
    expect(serializeBody(t.children[0], 4, false)).not.toBe('');
  });
});
