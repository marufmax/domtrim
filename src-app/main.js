// Entry point — bundled by esbuild into src/app.bundle.js (see package.json
// "build:app", wired into Tauri's beforeDevCommand/beforeBuildCommand).
// Every imported module wires its own DOM listeners on import, mirroring
// the original inline <script> which ran top-to-bottom at the bottom of
// <body> (so all markup already exists by the time these run).
import './debug-log.js';
import './sidebar.js';
import './features/settings.js';
import './features/resize.js';
import './features/command-palette.js';
import './features/keyboard.js';
import './features/ai-prompt.js';
import './render/payload.js';
import './render/overview.js';
import './render/fields.js';
import './features/input.js';
import './features/window-controls.js';
