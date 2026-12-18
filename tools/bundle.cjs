// Run from the project root after installing the locked dependencies.
const fs = require('node:fs'),
  z = require('node:zlib'),
  build = require('esbuild');
const base = 'node_modules/@duckdb/duckdb-wasm/dist/';
const gzip = (name) => z.gzipSync(fs.readFileSync(base + name), { level: 7 }).toString('base64');
const bundle = build.buildSync({
  entryPoints: [base + 'duckdb-browser.mjs'],
  bundle: true,
  globalName: 'DuckLib',
  platform: 'browser',
  format: 'iife',
  write: false,
  minify: true,
  legalComments: 'inline',
});
fs.mkdirSync('dist/vendor', { recursive: true });
fs.writeFileSync(
  'dist/vendor/engine.js',
  bundle.outputFiles[0].text +
    '\nwindow.duckBytes=' +
    JSON.stringify([gzip('duckdb-browser-eh.worker.js'), gzip('duckdb-eh.wasm')]) +
    ';\n',
);
const notices = [
  'DuckDB and DuckDB-Wasm © DuckDB Foundation and contributors. MIT License.',
  'Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:',
  'The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.',
  'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.',
];
for (const folder of fs.readdirSync('node_modules')) {
  if (folder.startsWith('@') || folder.startsWith('.') || folder === 'esbuild') continue;
  for (const file of fs
    .readdirSync('node_modules/' + folder)
    .filter((s) => /^(licen[cs]e|notice)(\.md|\.txt)?$/i.test(s)))
    notices.push(folder, fs.readFileSync('node_modules/' + folder + '/' + file, 'utf8'));
}
fs.writeFileSync('dist/vendor/NOTICES.txt', notices.join('\n\n').replace(/[ \t]+$/gm, '').trimEnd() + '\n');
