// Bundled via esbuild (see package.json "build:vendor") into src/vendor/prism.bundle.js,
// run automatically by Tauri's beforeDevCommand/beforeBuildCommand — no manual step needed.
const Prism = require('prismjs');
window.Prism = Prism;
Prism.manual = true;

require('prismjs/components/prism-markup');   // HTML tab
require('prismjs/components/prism-json');     // JSON tab
require('prismjs/components/prism-markdown'); // Markdown tab (depends on markup, loaded above)

// DOMTrim's own indented label/value DSL (the "AI payload" tab) has no
// off-the-shelf grammar — this is a deliberately small one, not a full parser.
Prism.languages.domtrimdsl = {
  'comment': /#.*/,
  'string': { pattern: /"(?:\\.|[^"\\])*"/, greedy: true },
  'multiplier': { pattern: /\[×\d+\]/, alias: 'number' },
  'key': { pattern: /^\s*[\w.]+(?=:)/m, alias: 'property' },
  'punctuation': /[{}[\]:,]/
};
