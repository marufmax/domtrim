# DOMTrim

A desktop tool (Tauri + vanilla HTML/JS) that takes raw page HTML and trims it
down into a compact, AI-readable payload: the region of interest, detected
fields, form inputs, repeating structures, actions/navigation, and any
modal/offcanvas content — with stable CSS selectors for each, so an AI agent
can act on the page without choking on the full DOM.

## Prerequisites

- [Node.js](https://nodejs.org/) (LTS) and npm
- Rust via `rustup`:
  - Windows (PowerShell): download and run
    [rustup-init.exe](https://win.rustup.rs/), then `rustup default stable`
  - macOS/Linux: `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh`,
    then `rustup default stable`
  - Verify with `rustc --version` and `cargo --version`
- Platform build tools required by Tauri — see the
  [Tauri prerequisites guide](https://v2.tauri.app/start/prerequisites/)
  (e.g. MSVC Build Tools on Windows, Xcode Command Line Tools on macOS)

## Setup

```bash
git clone git@gitlab.com:MarufAlom1/domtrim.git
cd domtrim
npm ci
```

## Develop

```bash
npm run tauri dev
```

## Build

```bash
npm run tauri build
```

The frontend bundle (`src/app.bundle.js`, `src/vendor/prism.bundle.js`) is
rebuilt automatically before dev/build runs via Tauri's `beforeDevCommand`/
`beforeBuildCommand` hooks (see `src-tauri/tauri.conf.json`). Installers are
written to `src-tauri/target/release/bundle/`:

- Windows: `nsis/DOMTrim_<version>_x64-setup.exe`
- macOS: `dmg/DOMTrim_<version>_<arch>.dmg`

## Test

```bash
npm test
```

## Release

Pushing a `vX.Y.Z` tag triggers `.gitlab-ci.yml`, which builds the Windows and
macOS installers on self-hosted runners and publishes them as a GitLab
Release. See the comments at the top of `.gitlab-ci.yml` for one-time runner
setup.

## Recommended IDE Setup

- [VS Code](https://code.visualstudio.com/) + [Tauri](https://marketplace.visualstudio.com/items?itemName=tauri-apps.tauri-vscode) + [rust-analyzer](https://marketplace.visualstudio.com/items?itemName=rust-lang.rust-analyzer)
