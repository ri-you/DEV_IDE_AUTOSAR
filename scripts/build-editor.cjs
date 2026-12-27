/**
 * Local Code Studio
 *
 * Copyright (c) 2026 RI-YOU
 * SPDX-License-Identifier: MIT
 */

const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const outdir = 'src/ui/editor-dist';
const extensions = Object.keys(require('../package.json').devDependencies)
  .filter(name => name.endsWith('-default-extension'));

// Package extension resources with the bundle. file:// renderers cannot fetch
// arbitrary files, and the editor must work offline and inside app.asar.
const resources = {
  name: 'editor-resources',
  setup(build) {
    // Studio owns project switching. Exclude the full workbench's working-set UI.
    build.onLoad({ filter: /folderLocationWorkingSets\.contribution\.js$/ }, () => ({ contents: '' }));
    build.onResolve({ filter: /^studio:extensions$/ }, () => ({ path: 'extensions', namespace: 'studio' }));
    build.onLoad({ filter: /.*/, namespace: 'studio' }, () => ({
      contents: extensions.map(name => `import '${name}';`).join('\n'), resolveDir: process.cwd()
    }));
    build.onLoad({ filter: /(?:default-extension[/\\]index|textMateTokenizationFeatureImpl|threadedBackgroundTokenizerFactory)\.js$/ }, ({ path: file }) => ({
      contents: fs.readFileSync(file, 'utf8').replace(/new URL\('([^']+)', import.meta.url\)/g, (_, relative) => {
        const data = fs.readFileSync(path.resolve(path.dirname(file), relative));
        const mime = relative.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream';
        return `new URL("data:${mime};base64,${data.toString('base64')}")`;
      })
    }));
  }
};
esbuild.build({
  entryPoints: { textmate: 'node_modules/@codingame/monaco-vscode-textmate-service-override/worker.js', editor: 'src/editor/editor.mjs', worker: 'node_modules/@codingame/monaco-vscode-api/workers/editor.worker.js' },
  outdir, bundle: true, format: 'esm', target: 'chrome130', minify: true,
  legalComments: 'eof', loader: { '.png': 'dataurl', '.ttf': 'file', '.svg': 'dataurl' }, plugins: [resources]
}).catch(() => { process.exitCode = 1; });
