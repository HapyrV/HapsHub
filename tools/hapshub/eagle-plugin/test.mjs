// Checks the Eagle plugin without Eagle: what it reads from sample photos, and that a build is complete.
//   node test.mjs             checks
//   node test.mjs --serve     also shows the panel at http://127.0.0.1:8764/?path=<sample>, with the reading done here
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { build } from './build.mjs';
import { details, entry, photo, portrait } from '../photo-settings/sample.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hapshub-eagle-')), out = build(path.join(dir, 'plugin')), load = createRequire(import.meta.url);
const { readPhoto } = load(path.join(out, 'read-photo.js'));
const nasty = '<img src=x onerror="document.title=\'broken\'">';
const samples = {
    'portrait.png': photo({ settings: portrait(), details }), 'nothing-on.png': photo({ settings: entry(), details }), 'no-osc.png': photo({ settings: entry({}, { read: 'none', values: {} }) }),
    'old.png': photo({ details }), 'plain.png': photo(), 'not-a-png.png': Buffer.from('hello'), 'empty.png': Buffer.alloc(0), 'cut-off.png': photo({ settings: portrait(), details }).subarray(0, 1500),
    'nasty.png': photo({ settings: entry({ [nasty]: 1 }, { avatar: { name: nasty } }), details: { world: { name: nasty }, players: [{ displayName: nasty }] } }),
};
const spoilt = Buffer.from(samples['portrait.png']), packed = spoilt.indexOf('HapsHub.AvatarSettings') + 40;
spoilt.fill(0, packed, packed + 200); samples['spoilt.png'] = spoilt;
for (const [name, bytes] of Object.entries(samples)) fs.writeFileSync(path.join(dir, name), bytes);
const got = name => readPhoto(path.join(dir, name));

assert.deepEqual(got('portrait.png'), { settings: portrait(), details });
assert.deepEqual(got('old.png'), { settings: null, details });
for (const name of ['plain.png', 'not-a-png.png', 'empty.png']) assert.deepEqual(got(name), { settings: null, details: null }, name);
assert.deepEqual([got('cut-off.png').settings, got('spoilt.png').settings], [null, null]);
assert.deepEqual(got('spoilt.png').details, details);
assert.deepEqual(fs.readFileSync(path.join(dir, 'portrait.png')), samples['portrait.png']);

const manifest = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8')), page = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
for (const name of [manifest.logo, manifest.preview.png.inspector.path, ...[...page.matchAll(/(?:src|href)="([^"]+)"/g)].map(m => m[1])]) assert.ok(fs.existsSync(path.join(out, name)), `${name} is in the build`);
globalThis.window = {}; load(path.join(out, 'strings.js'));
const languages = Object.values(window.PHOTO_STRINGS).map(s => Object.keys(s).sort().join());
assert.equal(languages.length, 10); assert.equal(new Set(languages).size, 1, 'every language has every text');
console.log('Eagle plugin test passed.');

if (process.argv.includes('--serve')) {
    http.createServer((request, response) => {
        const url = new URL(request.url, 'http://127.0.0.1'), name = path.basename(url.pathname) || 'index.html', type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' }[path.extname(name)];
        const sample = path.basename(url.searchParams.get('path') || '');
        try {
            if (name === 'read-photo.js') { response.setHeader('content-type', type); return response.end(`window.readPhoto = path => { const r = new XMLHttpRequest(); r.open('GET', '/read?path=' + encodeURIComponent(path), false); r.send(); if (r.status !== 200) throw new Error(r.responseText); return JSON.parse(r.responseText); };`); }
            if (name === 'read') return response.end(JSON.stringify(got(sample)));
            const file = fs.readFileSync(path.join(out, name));
            response.setHeader('content-type', type || 'text/plain'); response.end(file);
        } catch (error) { response.statusCode = 404; response.end(error.message); }
    }).listen(8764, '127.0.0.1', () => console.log('http://127.0.0.1:8764/?path=portrait.png'));
} else fs.rmSync(dir, { recursive: true, force: true });
