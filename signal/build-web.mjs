// Monta o player web (celular) num único módulo que o servidor entrega em /app/.
// Junta web/viewer.html com os efeitos do app de PC (fx.css/fx.js) e o ícone.
//   node build-web.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const appSrc = join(here, '..', 'app', 'src');
let html = readFileSync(join(here, 'web', 'viewer.html'), 'utf8');
html = html.replace('/*FX_CSS*/', () => readFileSync(join(appSrc, 'fx.css'), 'utf8'));
html = html.replace('/*FX_JS*/', () => readFileSync(join(appSrc, 'fx.js'), 'utf8'));
const icon = readFileSync(join(here, '..', 'app', 'src-tauri', 'icons', 'icon.png')).toString('base64');

writeFileSync(
  join(here, 'src', 'webapp.js'),
  `// GERADO por build-web.mjs — edite signal/web/viewer.html e rode "node build-web.mjs"\n` +
    `export const VIEWER_HTML = ${JSON.stringify(html)};\n` +
    `export const ICON_PNG_B64 = ${JSON.stringify(icon)};\n`,
);
console.log(`player web montado (${Math.round(html.length / 1024)} KB)`);
