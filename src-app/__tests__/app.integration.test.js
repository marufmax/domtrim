// Mounts the real index.html markup + the built bundles into jsdom and
// drives the app like a user would. Guards the exact regression this
// codebase spent a long debugging session on: the HTML payload tab
// silently showing the same content as the AI-payload (DSL) tab.
import fs from 'fs';
import path from 'path';

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve('src/index.html'), 'utf8');
  const body = html.match(/<body>([\s\S]*)<\/body>/)[1].replace(/<script[^>]*><\/script>/g, '');
  document.documentElement.innerHTML = `<head></head><body>${body}</body>`;
  await import('../../src/vendor/prism.bundle.js');
  await import('../../src/app.bundle.js');
});

test('sidebar tool switching activates the matching panel', () => {
  document.querySelector('[data-tool="fields"]').click();
  expect(document.getElementById('panel-fields').classList.contains('active')).toBe(true);
  document.querySelector('[data-tool="overview"]').click();
  expect(document.getElementById('panel-overview').classList.contains('active')).toBe(true);
});

test('pasting HTML runs the pipeline and the HTML tab differs from the AI-payload tab', () => {
  const testHtml = `<html><body>${
    Array.from({length:5}, (_,i)=>`<div class="card"><h1 class="title">Listing ${i}</h1><span class="price">$${100+i}</span></div>`).join('')
  }</body></html>`;

  const pasteEvent = new window.Event('paste', {bubbles: true, cancelable: true});
  pasteEvent.clipboardData = {getData: (type) => type === 'text/html' ? testHtml : ''};
  document.dispatchEvent(pasteEvent);

  expect(document.getElementById('workspace').classList.contains('visible')).toBe(true);

  document.querySelector('.ph-tab[data-view="html"]').click();
  const htmlTabText = document.getElementById('payloadContent').textContent;
  expect(htmlTabText).toContain('</');

  document.querySelector('.ph-tab[data-view="dsl"]').click();
  const dslTabText = document.getElementById('payloadContent').textContent;
  expect(dslTabText).not.toContain('<');
  expect(dslTabText).not.toBe(htmlTabText);
});

test('payload search finds, navigates, and clears matches without corrupting content', () => {
  document.querySelector('.ph-tab[data-view="dsl"]').click();
  const original = document.getElementById('payloadContent').textContent;

  const input = document.getElementById('payloadSearchInput');
  input.value = 'Listing';
  input.dispatchEvent(new window.Event('input', {bubbles:true}));
  // 5 cards collapse into one DSL repeat group (member[0] shown in full,
  // the rest summarized) — "Listing" appears 4 times: once in the shown
  // member's title, three more in the sampled text lines.
  expect(document.querySelectorAll('mark.search-hit').length).toBe(4);
  expect(document.getElementById('payloadSearchCount').textContent).toBe('1/4');

  document.getElementById('payloadSearchNext').click();
  expect(document.getElementById('payloadSearchCount').textContent).toBe('2/4');
  document.getElementById('payloadSearchPrev').click();
  document.getElementById('payloadSearchPrev').click();
  expect(document.getElementById('payloadSearchCount').textContent).toBe('4/4'); // wraps backward past the first match

  input.value = '';
  input.dispatchEvent(new window.Event('input', {bubbles:true}));
  expect(document.querySelectorAll('mark.search-hit').length).toBe(0);
  expect(document.getElementById('payloadContent').textContent).toBe(original);
});

test('JSON-LD structured data reaches the live AI payload through the real pipeline', () => {
  const testHtml = `<html><head><script type="application/ld+json">{
    "@context":"https://schema.org","@type":"BlogPosting","headline":"Live Pipeline Test Headline",
    "author":{"@type":"Person","name":"Pipeline Author"},"datePublished":"2026-01-01"
  }</script></head><body><div class="wrap"><div class="prose">
    <p>Article paragraph one with real content here for density.</p>
    <p>Article paragraph two with real content here for density.</p>
    <p>Article paragraph three with real content here for density.</p>
  </div></div></body></html>`;
  const pasteEvent = new window.Event('paste', {bubbles:true, cancelable:true});
  pasteEvent.clipboardData = {getData: t => t==='text/html' ? testHtml : ''};
  document.dispatchEvent(pasteEvent);

  document.querySelector('.ph-tab[data-view="dsl"]').click();
  const text = document.getElementById('payloadContent').textContent;
  expect(text).toContain('structured_data:');
  expect(text).toContain('Live Pipeline Test Headline');
  expect(text).toContain('Pipeline Author');
});

test('a malformed JSON-LD script surfaces in the visible error badge/panel, not just dropped silently', () => {
  const testHtml = `<html><head><script type="application/ld+json">{not valid json</script></head><body><div class="wrap"><div class="prose">
    <p>Article paragraph one with real content here for density.</p>
    <p>Article paragraph two with real content here for density.</p>
    <p>Article paragraph three with real content here for density.</p>
  </div></div></body></html>`;
  const pasteEvent = new window.Event('paste', {bubbles:true, cancelable:true});
  pasteEvent.clipboardData = {getData: t => t==='text/html' ? testHtml : ''};
  document.dispatchEvent(pasteEvent);

  expect(document.getElementById('errorBadge').style.display).toBe('flex');
  expect(Number(document.getElementById('errorBadgeCount').textContent)).toBeGreaterThan(0);

  document.getElementById('errorBadge').click();
  expect(document.getElementById('errorLogPanel').classList.contains('visible')).toBe(true);
  expect(document.getElementById('errorLogList').textContent).toContain('extractStructuredData');

  // the malformed entry must never leak into the actual AI payload
  document.querySelector('.ph-tab[data-view="dsl"]').click();
  expect(document.getElementById('payloadContent').textContent).not.toContain('structured_data:');

  document.getElementById('errorLogClear').click();
  expect(document.getElementById('errorBadge').style.display).toBe('none');
});

test('token strength control recomputes the payload and updates the savings banner', () => {
  // self-contained: pastes its own repeating-list content rather than
  // relying on whichever test ran before it leaving the right shape behind
  const testHtml = `<html><body>${
    Array.from({length:5}, (_,i)=>`<div class="card"><h1 class="title">Listing ${i}</h1><span class="price">$${100+i}</span></div>`).join('')
  }</body></html>`;
  const pasteEvent = new window.Event('paste', {bubbles:true, cancelable:true});
  pasteEvent.clipboardData = {getData: t => t==='text/html' ? testHtml : ''};
  document.dispatchEvent(pasteEvent);

  document.querySelector('.ph-tab[data-view="dsl"]').click();
  expect(document.querySelector('.ph-strength-btn[data-strength="high"]').classList.contains('active')).toBe(true);

  const before = document.getElementById('payloadContent').textContent;
  const bannerBefore = document.getElementById('payloadBanner').textContent;

  document.querySelector('.ph-strength-btn[data-strength="low"]').click();
  expect(document.querySelector('.ph-strength-btn[data-strength="low"]').classList.contains('active')).toBe(true);
  expect(document.querySelector('.ph-strength-btn[data-strength="high"]').classList.contains('active')).toBe(false);

  const after = document.getElementById('payloadContent').textContent;
  const bannerAfter = document.getElementById('payloadBanner').textContent;
  expect(after).not.toBe(before);
  expect(after.length).toBeGreaterThan(before.length); // low keeps more text, never less
  expect(bannerAfter).not.toBe(bannerBefore); // token count banner reflects the new size

  // restore default for later tests / persistence isn't carried across runs
  document.querySelector('.ph-strength-btn[data-strength="high"]').click();
});

test('token strength control disables while a manual edit override exists', () => {
  document.getElementById('editPayloadBtn').click(); // enter edit mode
  expect(document.querySelector('.ph-strength-btn[data-strength="low"]').disabled).toBe(true);

  document.getElementById('editPayloadBtn').click(); // Done — commits the (unchanged) edit as an override
  expect(document.querySelector('.ph-strength-btn[data-strength="low"]').disabled).toBe(true);

  // switching tabs and back clears nothing on its own; only re-running the
  // pipeline (re-paste) resets payloadEdits — confirm via a fresh paste
  const testHtml = '<html><body><div class="x">fresh page</div></body></html>';
  const pasteEvent = new window.Event('paste', {bubbles:true, cancelable:true});
  pasteEvent.clipboardData = {getData: t => t==='text/html' ? testHtml : ''};
  document.dispatchEvent(pasteEvent);
  expect(document.querySelector('.ph-strength-btn[data-strength="low"]').disabled).toBe(false);
});

test('New button in the payload tab returns to the empty/drop state', () => {
  expect(document.getElementById('workspace').classList.contains('visible')).toBe(true);
  document.getElementById('newPayloadBtn').click();
  expect(document.getElementById('workspace').classList.contains('visible')).toBe(false);
});

test('settings: light mode toggle flips the root class', () => {
  const checkbox = document.getElementById('optLightMode');
  checkbox.checked = true;
  checkbox.dispatchEvent(new window.Event('change'));
  expect(document.documentElement.classList.contains('light')).toBe(true);
});
