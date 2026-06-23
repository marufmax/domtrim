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
