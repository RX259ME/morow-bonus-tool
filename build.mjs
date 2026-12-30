/**
 * 构建免费体验版单文件 index.html（零第三方依赖）
 * 用法：node build.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const read = p => fs.readFileSync(path.join(root, p), 'utf8');

const tpl = read('src/template.html');
const css = read('src/styles.css');
const core = read('src/core.js');
const app = read('src/app.js');
const bootTag = '<script>/*__BOOT_DATA__*/</script>';
const safeJs = s => s.replace(/<\/script/gi, '<\\/script');

const html = tpl
  .replace('/*__LITE_STYLE__*/', () => css)
  .replace(bootTag, () => '<script>window.__BONUS_NS__="morow_public_web";window.__BONUS_INITIAL_STATE__=null;</script>')
  .replace('/*__CORE_JS__*/', () => safeJs(core))
  .replace('/*__LITE_JS__*/', () => safeJs(app));

if (html.includes('/*__')) throw new Error('Unresolved template placeholder remains');
if (/<script>\s*<script>/i.test(html)) throw new Error('Nested script tag detected');
if (/<script[^>]+src=/i.test(html) || /<link[^>]+href=["']https?:/i.test(html)) {
  throw new Error('External script or stylesheet reference detected; Lite must stay self-contained');
}

const out = path.join(root, 'index.html');
fs.writeFileSync(out, html, 'utf8');
console.log(`Built index.html (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB)`);
