// Regression coverage for a real-world report: a long-form article page's
// AI payload showed only the dense paragraph block, missing the title,
// author, tags, and date — even though most of that was already extracted
// (JSON-LD) or sat just outside the chosen ROI (sibling metadata block).
import {
  extractStructuredData, cleanDocument, buildTree, scoreTree,
  findROICandidates, widenSingleRecordROI, assembleSummary, serializeBody,
} from '../engine.js';

function parse(html){ return new DOMParser().parseFromString(html, 'text/html'); }
function pipeline(html, {collapse=true} = {}){
  const doc = parse(html);
  const structured = extractStructuredData(doc);
  const root = cleanDocument(doc, {strip:true, hidden:true});
  const tree = buildTree(root, collapse);
  scoreTree(tree);
  return {tree, structured};
}

describe('structured_data surfaced in the DSL/HTML payload', () => {
  test('JSON-LD title/author/date/keywords appear in assembleSummary output', () => {
    const {structured} = pipeline(`<script type="application/ld+json">{
      "@context":"https://schema.org","@type":"BlogPosting",
      "headline":"Test Headline","author":{"@type":"Person","name":"Jane Doe"},
      "datePublished":"2026-01-01","keywords":["a","b","c"]
    }</script><div>page content</div>`);
    const out = assembleSummary({pageType:'single_record', roiSelector:'#x', fields:{}, structured, body:'div\n'});
    expect(out).toContain('structured_data:');
    expect(out).toContain('type: BlogPosting');
    expect(out).toContain('title: "Test Headline"');
    expect(out).toContain('author: "Jane Doe"');
    expect(out).toContain('date: "2026-01-01"');
    expect(out).toContain('keywords: ["a", "b", "c"]');
  });

  test('BreadcrumbList (navigational, not content) is skipped', () => {
    const {structured} = pipeline(`<script type="application/ld+json">{
      "@context":"https://schema.org","@type":"BreadcrumbList",
      "itemListElement":[{"@type":"ListItem","position":1,"name":"Home"}]
    }</script><div>page content</div>`);
    const out = assembleSummary({pageType:'single_record', roiSelector:'#x', fields:{}, structured, body:'div\n'});
    expect(out).not.toContain('structured_data:');
  });

  test('a page with no structured data omits the block entirely', () => {
    const out = assembleSummary({pageType:'single_record', roiSelector:'#x', fields:{}, structured:[], body:'div\n'});
    expect(out).not.toContain('structured_data:');
  });

  test('a parse-error entry (json:null) never pollutes the payload, even though it stays visible for debug logging', () => {
    const {structured} = pipeline(`<script type="application/ld+json">{not valid json</script><div>page content</div>`);
    expect(structured[0].error).toBeTruthy(); // confirmed visible to the app layer for logging...
    const out = assembleSummary({pageType:'single_record', roiSelector:'#x', fields:{}, structured, body:'div\n'});
    expect(out).not.toContain('structured_data:'); // ...but never reaches the AI payload
  });

  test('a bare {"@type":"X"} with nothing else useful is dropped, not emitted as an empty entry', () => {
    const {structured} = pipeline(`<script type="application/ld+json">{"@context":"https://schema.org","@type":"Thing"}</script><div>x</div>`);
    const out = assembleSummary({pageType:'single_record', roiSelector:'#x', fields:{}, structured, body:'div\n'});
    expect(out).not.toContain('structured_data:');
  });
});

describe('widenSingleRecordROI', () => {
  const articleHtml = `
    <div class="wrap">
      <div class="prose">
        <p>Paragraph one with enough text to score density.</p>
        <p>Paragraph two with enough text to score density.</p>
        <p>Paragraph three with enough text to score density.</p>
        <p>Paragraph four with enough text to score density.</p>
        <p>Paragraph five with enough text to score density.</p>
      </div>
      <div class="meta">
        <div class="tags"><span>#a</span><span>#b</span></div>
        <div class="author-box"><h3>Author Name</h3><p>Bio text.</p></div>
      </div>
    </div>
  `;

  test('widens past the dense paragraph block to include sibling tags/author metadata', () => {
    const {tree} = pipeline(articleHtml);
    const candidates = findROICandidates(tree, 4);
    const original = candidates[0].node;
    expect(original.classes).toContain('prose'); // confirms the dense-block-wins-by-default premise

    const widened = widenSingleRecordROI(tree, original);
    expect(widened.classes).not.toEqual(original.classes);
    expect(widened.el.querySelector('.author-box')).not.toBeNull();
    expect(widened.el.querySelector('.tags')).not.toBeNull();
  });

  test('stops widening once an ancestor introduces a new heading (author bio boundary)', () => {
    const {tree} = pipeline(articleHtml);
    const original = findROICandidates(tree, 4)[0].node;
    const widened = widenSingleRecordROI(tree, original);
    // should stop at .wrap (which directly contains the h3), not climb further
    expect(widened.classes).toContain('wrap');
  });

  test('never widens past a 4x element-count multiplier', () => {
    const bloated = `
      <div class="outer">
        <div class="filler">${'<span>x</span>'.repeat(200)}</div>
        <div class="prose"><p>Only paragraph here with enough text to score.</p></div>
      </div>
    `;
    const {tree} = pipeline(bloated);
    const original = findROICandidates(tree, 4)[0].node;
    const widened = widenSingleRecordROI(tree, original);
    expect(widened.elementCount).toBeLessThanOrEqual(original.elementCount * 4);
  });

  test('a node with no parent (already root) returns itself unchanged', () => {
    const {tree} = pipeline('<div>just one div</div>');
    const widened = widenSingleRecordROI(tree, tree);
    expect(widened).toBe(tree);
  });
});

describe('end-to-end: widened ROI body includes the metadata serializeBody alone would miss', () => {
  test('serializing the widened node includes both the article text and the author/tags block', () => {
    // findROICandidates only considers nodes with >=3 children, hence 3 paragraphs
    const html = `
      <div class="wrap">
        <div class="prose">
          <p>Article paragraph one with real content here.</p>
          <p>Article paragraph two with real content here.</p>
          <p>Article paragraph three with real content here.</p>
        </div>
        <div class="meta">
          <div class="tags"><span>#football</span></div>
          <div class="author-box"><h3>Real Author</h3></div>
        </div>
      </div>
    `;
    const {tree} = pipeline(html);
    const original = findROICandidates(tree, 4)[0].node;
    const widened = widenSingleRecordROI(tree, original);
    const narrowBody = serializeBody(original, 4, false);
    const wideBody = serializeBody(widened, 4, false);
    expect(narrowBody).not.toContain('#football');
    expect(wideBody).toContain('#football');
    expect(wideBody).toContain('Real Author');
    expect(wideBody).toContain('Article paragraph one');
  });
});
