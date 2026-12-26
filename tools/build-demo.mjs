// Собирает один HTML-файл с вымышленными данными для показа.
import { build } from 'esbuild'; import fs from 'node:fs'; import path from 'node:path';
const R = `${path.resolve(import.meta.dirname, '..')}/`;
const js = (await build({ entryPoints: [R + 'js/app.js'], bundle: true, minify: true, format: 'iife', target: 'safari16', charset: 'utf8', write: false })).outputFiles[0].text.replace(/<\/script/g, '<\\/script');
const css = fs.readFileSync(R + 'css/style.css', 'utf8');
const html = fs.readFileSync(R + 'index.html', 'utf8')
  .replace(/<meta http-equiv=[^\n]*\n/, '').replace(/<link [^\n]*\n/g, '')
  .replace('</head>', () => `<style>${css}</style>\n</head>`)
  .replace('<title>Прилив</title>', '<title>Прилив, пример</title>')
  .replace(/<script type="module"[^\n]*\n/, () => `<script>window.PRILIV_DEMO=true;</script>\n<script>${js}</script>\n`);
fs.mkdirSync(`${R}dist`, { recursive: true }); fs.writeFileSync(`${R}dist/priliv-demo.html`, html);
