// Regression coverage for a real-world report: a long-form article page's
// AI payload showed only the dense paragraph block, missing the title,
// author, tags, and date — even though most of that was already extracted
// (JSON-LD) or sat just outside the chosen ROI (sibling metadata block).
import {
  extractStructuredData, cleanDocument, buildTree, scoreTree,
  findROICandidates, detectPageType, widenSingleRecordROI, assembleSummary, serializeBody,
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

  // Regression: a real article page had an 8-item hashtag chip list right
  // below the article body. Each chip is a single bare <span> with no
  // children — a repeated group, but not "content rows" the way listing
  // cards are. The old flat 3x repeat-bonus let it out-score the real
  // article container, misclassifying the whole page as repeated_list and
  // landing the ROI on a tiny button cluster instead of the article.
  test('a repeated group of bare childless chips does not out-score the real article body', () => {
    const html = `<div class="wrap"><div class="article-shell">
      <div class="prose"><p>${'Real article paragraph content with enough words to be substantial. '.repeat(10)}</p></div>
      <div class="tags">
        ${Array.from({length:8}, (_,i)=>`<span class="chip">#tag${i}</span>`).join('')}
      </div>
      <div class="bio"><h3>Author Name</h3><p>Author bio text describing who they are.</p></div>
    </div></div>`;
    const {tree} = pipeline(html);
    const candidates = findROICandidates(tree, 4);
    expect(candidates[0].node.classes).toContain('article-shell');
    expect(detectPageType(tree, 4, candidates, null)).toBe('single_record');
  });

  // Contrast case: a repeated group of real cards (each with internal
  // structure — title + price, not just bare text) should still win and
  // still classify as repeated_list. The fix must not flatten this signal.
  test('a repeated group of substantial cards still wins and is still repeated_list', () => {
    const html = `<div>${
      Array.from({length:6}, (_,i)=>`<div class="card"><h2>Listing ${i}</h2><span class="price">$${100+i}</span></div>`).join('')
    }</div>`;
    const {tree} = pipeline(html);
    const candidates = findROICandidates(tree, 4);
    expect(candidates[0].maxGroup).toBe(6);
    expect(detectPageType(tree, 4, candidates, null)).toBe('repeated_list');
  });

  // Regression: a real article page's own <header><h1>Title</h1>...</header>
  // (the textbook HTML5 pattern for a section's own title block) was being
  // deleted outright by cleanDocument, which blindly stripped every <header>
  // in the document as "site chrome" — losing the actual page title before
  // any scoring/ROI logic ever ran.
  test('a <header> nested inside <main>/<article> is local content, not chrome — kept', () => {
    const html = `<main><header><h1>The Real Title</h1></header><article><p>${'Body text padding for density here. '.repeat(10)}</p></article></main>`;
    const doc = parse(html);
    const root = cleanDocument(doc, {strip:true, hidden:true});
    expect(root.querySelector('h1')?.textContent).toBe('The Real Title');
  });

  test('a <header> outside any main/article/section is page chrome — stripped', () => {
    const html = `<header><nav>site nav</nav></header><main><article><p>${'Body text padding for density here. '.repeat(10)}</p></article></main>`;
    const doc = parse(html);
    const root = cleanDocument(doc, {strip:true, hidden:true});
    expect(root.querySelector('header')).toBeNull();
  });

  // Regression: a single comment-box <textarea>, nested deep inside a big
  // wrapper that also contains the real article, inflated that *entire*
  // wrapper's ROI score via a flat per-input bonus — letting it beat the
  // actual, far more focused <article> container.
  test('one unrelated input deep inside a huge wrapper does not inflate the whole wrapper past a focused article', () => {
    const html = `<div class="page-wrap">
      <article class="post">
        <div class="prose"><p>${'Real article content padding for density. '.repeat(20)}</p></div>
        <div class="meta"><span>tag</span></div>
        <div class="bio"><h3>Author</h3></div>
      </article>
      <section class="comments"><h2>Comments</h2><form><textarea class="box"></textarea></form></section>
    </div>`;
    const {tree} = pipeline(html);
    const candidates = findROICandidates(tree, 4);
    expect(candidates[0].node.classes).toContain('post');
  });

  // Regression: hasText was a flat per-element bonus regardless of text
  // length, so a long article paragraph scored the same as a two-letter
  // label, letting a small cluster of short labeled links (share buttons)
  // compete unfairly against real prose on a per-element basis. Verified
  // directly against a full real-world article page (not reproduced here —
  // a few short links vs. one capped paragraph is a genuinely close call
  // at small/synthetic scale; the real page's actual margin comes from
  // richer surrounding content that isn't worth fabricating in a unit test).
  test('a long paragraph scores above the flat per-element baseline a short label gets', () => {
    const {tree: longTree} = pipeline(`<p>${'Real article content with enough substance to be the main thing on this page, repeated for length. '.repeat(8)}</p>`);
    const {tree: shortTree} = pipeline(`<p>hi</p>`);
    expect(longTree.children[0].score).toBeGreaterThan(shortTree.children[0].score);
  });
});
