// Prints how settings look in the view, to check names and units by eye.
//   node show.mjs <name regex> [dial position | "def"]
import path from 'node:path';
import { createRequire } from 'node:module';
const root = path.resolve(import.meta.dirname, '../../..'), load = createRequire(import.meta.url);
load(path.join(root, 'frontend/core/photo-settings/catalog.js'));
const PS = load(path.join(root, 'frontend/core/photo-settings/photo-settings.js')), P = globalThis.PHOTO_SETTINGS_CATALOG.params;
const [re = '.', at = 'def'] = process.argv.slice(2), get = n => P[n]?.def;
let place = '';
for (const [n, i] of Object.entries(P)) {
    if (!new RegExp(re).test(n)) continue;
    const now = PS.groupOf(n) + ' / ' + (i.section || ''), v = at === 'def' || i.kind ? i.def : +at, x = PS.format(n, i.kind === 'switch' ? v > 0.5 : v, get, {});
    if (now !== place) process.stdout.write(`\n[${place = now}] `);
    process.stdout.write(`${i.label || PS.tidy(n)}=${x.text}${x.note ? ` (${x.note})` : ''}; `);
}
console.log();
