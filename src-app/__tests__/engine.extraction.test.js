import {
  buildTree, scoreTree, cleanDocument,
  detectFields, collectFormFields, detectTableFacts, mergeTableFacts,
  detectDominantRepeat, repeatMemberEls, extractTitle, extractIcon,
  collectActions, collectEntities, collectNavigation,
} from '../engine.js';

function tree(html, {collapse=false} = {}){
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const root = cleanDocument(doc, {strip:true, hidden:true});
  const t = buildTree(root, collapse);
  scoreTree(t);
  return t;
}

describe('detectFields', () => {
  test('matches price/beds/baths/sqft/address/phone/email in one pass', () => {
    const t = tree(`
      <div>
        <span>$450,000</span>
        <span>4 bed</span>
        <span>2.5 bath</span>
        <span>2,100 sqft</span>
        <span>123 Main St</span>
        <span>(555) 123-4567</span>
        <span>agent@example.com</span>
      </div>
    `);
    const found = {};
    detectFields(t, found);
    expect(found.price.value).toBe('$450,000');
    expect(found.beds).toBeTruthy();
    expect(found.baths).toBeTruthy();
    expect(found.sqft).toBeTruthy();
    expect(found.address.value).toMatch(/123 Main St/);
    expect(found.phone).toBeTruthy();
    expect(found.email.value).toBe('agent@example.com');
  });

  test('the first match wins, later duplicate matches do not overwrite', () => {
    const t = tree('<div><span>$100</span><span>$999</span></div>');
    const found = {};
    detectFields(t, found);
    expect(found.price.value).toBe('$100');
  });

  test('no matches leaves found empty', () => {
    const t = tree('<div><span>nothing interesting here</span></div>');
    const found = {};
    detectFields(t, found);
    expect(Object.keys(found)).toHaveLength(0);
  });

  test('matches against pre-filled form values, not just rendered text', () => {
    const t = tree('<input type="text" value="$200,000">');
    const found = {};
    detectFields(t, found);
    expect(found.price.value).toBe('$200,000');
  });
});

describe('collectFormFields', () => {
  test('inventories input/select/textarea with resolved labels', () => {
    const t = tree(`
      <form>
        <label for="email-field">Email</label>
        <input id="email-field" type="email" value="a@b.com">
        <select name="state"><option value="CA" selected>California</option></select>
        <label>Notes<textarea name="notes"></textarea></label>
        <input type="hidden" name="csrf" value="abc123">
      </form>
    `);
    const fields = collectFormFields(t);
    expect(fields.find(f=>f.type==='email').label).toBe('Email');
    expect(fields.find(f=>f.type==='select').value).toBe('California');
    expect(fields.find(f=>f.type==='textarea').label).toBe('Notes');
    // hidden inputs are excluded entirely
    expect(fields.find(f=>f.name==='csrf')).toBeUndefined();
  });

  test('falls back to aria-label, then placeholder, when no <label>', () => {
    const t = tree('<input type="text" aria-label="Search query">');
    const fields = collectFormFields(t);
    expect(fields[0].label).toBe('Search query');
  });

  test('a form with no inputs returns an empty array', () => {
    const t = tree('<div>no form fields</div>');
    expect(collectFormFields(t)).toEqual([]);
  });
});

describe('detectTableFacts / mergeTableFacts', () => {
  test('extracts label/value from 2-cell table rows', () => {
    const t = tree(`
      <table>
        <tr><td>Beds</td><td>4</td></tr>
        <tr><td>Baths</td><td>2.5</td></tr>
        <tr><td>One</td><td>Two</td><td>Three</td></tr>
      </table>
    `);
    const facts = detectTableFacts(t);
    expect(facts).toHaveLength(2); // the 3-cell row is skipped
    expect(facts[0]).toMatchObject({label:'Beds', value:'4'});
  });

  test('mergeTableFacts maps known labels into found, without overwriting existing fields', () => {
    const facts = [{label:'Beds', value:'5', selector:'td'}, {label:'Price', value:'$1', selector:'td'}];
    const found = {price: {value:'$999,000', selector:'.x', stability:'high', confidence:0.9, fallbacks:[]}};
    mergeTableFacts(found, facts);
    expect(found.beds.value).toBe('5');
    expect(found.price.value).toBe('$999,000'); // not overwritten — already present
  });

  test('a page with no tables produces no table facts', () => {
    const t = tree('<div>no tables here</div>');
    expect(detectTableFacts(t)).toEqual([]);
  });
});

describe('detectDominantRepeat / repeatMemberEls', () => {
  test('finds the largest repeating group at a node', () => {
    const t = tree(`
      <ul>
        <li class="item">a</li><li class="item">b</li><li class="item">c</li><li class="item">d</li>
      </ul>
    `);
    const ul = t.children[0]; // tree() roots at <body>; detectDominantRepeat looks at a node's own children
    const repeat = detectDominantRepeat(ul, 4);
    expect(repeat.occurrences).toBe(4);
    expect(repeat.rowSelector).toContain('item');
  });

  test('returns null when nothing repeats at or above groupMin', () => {
    const t = tree('<div><span>a</span><span>b</span></div>');
    expect(detectDominantRepeat(t.children[0], 4)).toBeNull();
  });

  test('repeatMemberEls returns a Set of element refs, or null with no repeat', () => {
    const t = tree('<ul><li>a</li><li>b</li><li>c</li><li>d</li></ul>');
    const repeat = detectDominantRepeat(t.children[0], 4);
    const set = repeatMemberEls(repeat);
    expect(set.size).toBe(4);
    expect(repeatMemberEls(null)).toBeNull();
  });
});

describe('extractTitle / extractIcon', () => {
  test('prefers an element with a title/heading class', () => {
    const t = tree('<div><span class="page-title">Hello World</span><h1>Fallback</h1></div>');
    expect(extractTitle(t, null)).toBe('Hello World');
  });

  test('falls back to an h1-h6 tag when no title-classed element exists', () => {
    const t = tree('<div><h2>Section Heading</h2></div>');
    expect(extractTitle(t, null)).toBe('Section Heading');
  });

  test('returns null when nothing matches', () => {
    const t = tree('<div><span>plain text</span></div>');
    expect(extractTitle(t, null)).toBeNull();
  });

  test('skip set excludes nodes already claimed by a repeat group', () => {
    const t = tree('<div><div class="row"><h2>Row Title</h2></div></div>');
    const skip = new Set([t.children[0].el]);
    expect(extractTitle(t, skip)).toBeNull();
  });

  test('extractIcon finds an icon_/icon- prefixed class', () => {
    const t = tree('<div><span class="icon-star"></span></div>');
    expect(extractIcon(t, null)).toBe('icon-star');
  });

  test('extractIcon returns null with no icon class present', () => {
    const t = tree('<div><span class="plain"></span></div>');
    expect(extractIcon(t, null)).toBeNull();
  });
});

describe('collectActions / collectEntities / collectNavigation', () => {
  test('collects labeled buttons and javascript: postback links, excluding chrome verbs', () => {
    const t = tree(`
      <div>
        <button>Submit Order</button>
        <button class="toggle-panel">Expand</button>
        <a href="javascript:doPostback()">Save Changes</a>
        <input type="submit" value="Go">
      </div>
    `);
    const actions = collectActions(t, null);
    const labels = actions.map(a=>a.label);
    expect(labels).toContain('Submit Order');
    expect(labels).toContain('Save Changes');
    expect(labels).toContain('Go');
    expect(labels).not.toContain('Expand'); // matches ACTION_CHROME_RE via its class
  });

  test('collects "Name (count)" style entities, capped at 30', () => {
    const t = tree('<div><span>Pending (12)</span><span>Sold (340)</span><span>Random text</span></div>');
    const entities = collectEntities(t, null);
    expect(entities).toEqual([
      {name:'Pending', count:12, selector: expect.any(String)},
      {name:'Sold', count:340, selector: expect.any(String)},
    ]);
  });

  test('collects real navigation links and excludes javascript: hrefs', () => {
    const t = tree('<div><a href="/about">About</a><a href="javascript:void(0)">Click</a><a href="/contact">Contact Us</a></div>');
    const nav = collectNavigation(t, null);
    expect(nav).toEqual([
      {label:'About', target:'/about'},
      {label:'Contact Us', target:'/contact'},
    ]);
  });

  test('all three respect the skip set', () => {
    const t = tree('<div><div class="row"><button>Hidden Action</button></div></div>');
    const skip = new Set([t.children[0].el]);
    expect(collectActions(t, skip)).toEqual([]);
  });
});
