// Checks the photo settings view: units against values measured in Unity, and that both avatars at rest show nothing as changed.
//   node test.mjs [export.json ...]     (without exports only the units are checked)
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const root = path.resolve(import.meta.dirname, '../../..'), load = createRequire(import.meta.url);
load(path.join(root, 'frontend/core/photo-settings/catalog.js'));
const PS = load(path.join(root, 'frontend/core/photo-settings/photo-settings.js')), params = globalThis.PHOTO_SETTINGS_CATALOG.params;
let checks = 0;
const eq = (got, want, what) => { assert.deepEqual(got, want, what); checks++; };
const near = (got, want, what) => { assert.ok(Math.abs(got - want) <= Math.abs(want) * 0.001 + 0.0005, `${what}: ${got}, Unity has ${want}`); checks++; };
const text = (name, v, others = {}, known = {}) => PS.format(name, v, n => others[n], known).text;

// Dial curves, against what Unity's own animator gave.
const measured = {
    zoom: { 0.1: 16.082, 0.4: 37.115, 0.6: 70, 0.9: 400 }, aperture: { 0.1: 1.8672, 0.4: 4.2816, 0.6: 7.4688, 0.9: 17.136 }, focus: { 0.1: 1.0975, 0.4: 6.119, 0.6: 12.63, 0.9: 59.234 },
    'focus-9m': { 0.1: 0.65484, 0.4: 1.81906, 0.6: 3.47674, 0.9: 7.77412 }, fisheye: { 0.1: 0.8248, 0.4: 14.736, 0.6: 34.394 }, blur: { 0.1: 23.625, 0.4: 134, 0.6: 178 },
};
for (const [name, points] of Object.entries(measured)) for (const [x, want] of Object.entries(points)) near(PS.curve(PS.CURVES[name], +x), want, `${name} at ${x}`);

eq(text('VRCLZoomRadial', 0.25), '24 mm'); eq(text('VRCLZoomRadial', 0.6, { VRCLS_SensorSize: 4 }), '35 mm'); eq(text('VRCLApertureRadial', 0.25), 'f/2.8');
eq(text('VRCLFocusRadial', 0), 'Auto'); eq(text('VRCLFocusRadial', 0.5), '9 m'); eq(text('VRCLFocusRadial', 0.5, {}, { curves: { VRCLFocusRadial: 'focus-9m' } }), '2.58 m');
eq(text('VRCLExposureRadial', 0.75), '+2 EV'); eq(text('ShF_WxTypeSel', 4), 'Sakura'); eq(text('VirtualLens2 Zoom', 0.44339), '50 mm'); eq(text('Integral_Exposure', 0.5), '0 EV');
eq(text('VRCLT_Thirds', true), 'On'); eq(text('TETE_SoftFocus_Aspect', 11), '2.39:1');

// VRChat turns the spaces of a name into underscores.
eq(PS.canon('VirtualLens2_Zoom_Min'), 'VirtualLens2 Zoom Min'); eq(PS.canon('VRCL_Custom/CGEnable'), 'VRCL_Custom/CGEnable');
const lens = PS.view({ read: 'full', values: { VirtualLens2_Enable: 1, VirtualLens2_Zoom: 0.8 } }).groups.find(g => g.id === 'virtuallens2');
eq(lens.on, true); eq(lens.changed.map(r => r.label), ['Enabled', 'Zoom']);

// An effect that is off is not listed as part of the picture, and a gimmick that is off is "not used".
const shf = on => PS.view({ read: 'full', values: { ShF_EnableLocal: on, ShF_Shadow: 0.9, ShF_FxGrainSize: 0.9, ShF_FxGrainAmount: 0 } });
eq(shf(true).used.map(g => g.id), ['shadowfield']); eq(shf(true).groups[0].changed.map(r => r.name), ['ShF_EnableLocal', 'ShF_Shadow']); eq(shf(true).groups[0].idle.map(r => r.name), ['ShF_FxGrainSize']);
eq(shf(false).used, []); eq(PS.view({ read: 'full', values: {}, states: { 'vrclens.camera': ['on', 'paused'] } }).groups[0].changed[0].text, 'Unknown (On or Paused)');
eq(PS.render({ read: 'full', values: { '<img>': 1 } }).includes('<img>'), false);
eq(PS.view({ read: 'full', values: { VirtualLens2_Zoom: 0 }, known: { missing: ['VirtualLens2 Zoom', 'ShF_Shadow'] } }).missing.length, 1);
for (const name of Object.keys(params)) for (const v of [0, 0.5, 1]) { const x = PS.format(name, v, n => params[n]?.def, {}); assert.ok(typeof x.text === 'string' && !/NaN|undefined|null/.test(x.text + (x.note || '')), `${name} at ${v}: ${x.text}`); checks++; }

for (const file of process.argv.slice(2)) {
    const a = JSON.parse(fs.readFileSync(file, 'utf8')), types = Object.fromEntries(a.parameters.map(p => [p.n, p.t]));
    const values = Object.fromEntries(a.parameters.map(p => [p.n.replace(/ /g, '_'), a.log.startVals[p.n] ?? p.d]).map(([n, v]) => [n, types[n] === 'Bool' ? v > 0.5 : v]));
    const v = PS.view({ read: 'full', values, known: { expect: [] } });
    const changed = v.groups.flatMap(g => g.changed.concat(g.idle)).filter(r => !r.name.startsWith('__MA/') && !/^VRCLInt_(DroneSpeed|TrackSmooth)$/.test(r.name)); // VRCLens fills those two in when its camera first runs; the export has them before that.
    eq(changed.map(r => `${r.name}: ${r.text}, default ${r.def}`), [], `${a.avatar} at rest`);
    const listed = v.groups.reduce((n, g) => n + g.changed.length + g.same.length + g.idle.length, 0), hidden = Object.values(v.hidden).reduce((x, y) => x + y, 0);
    eq(listed + hidden, a.parameters.length, `${a.avatar}: every value is listed or counted`);
    eq(v.groups.find(g => g.id === 'other')?.same.map(r => r.name) ?? [], [], `${a.avatar}: nothing in Other`);
    console.log(`${a.avatar}: ${listed} listed, ${hidden} counted as technical`, JSON.stringify(v.hidden));
}
console.log(`${checks} checks passed`);
