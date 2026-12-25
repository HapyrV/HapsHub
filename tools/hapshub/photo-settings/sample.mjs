// Made-up photos with avatar settings in them, for the tests of the photo window and of the Eagle plugin.
//   node sample.mjs <folder>     writes a few samples to look at
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
const root = path.resolve(import.meta.dirname, '../../..'), load = createRequire(import.meta.url);
load(path.join(root, 'frontend/core/photo-settings/catalog.js'));
const params = globalThis.PHOTO_SETTINGS_CATALOG.params;

const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(zlib.crc32(body), body.length + 4);
    return out;
};
const text = (keyword, value, compress) => {
    const bytes = Buffer.from(value, 'utf8');
    return chunk('iTXt', Buffer.concat([Buffer.from(keyword, 'latin1'), Buffer.from([0, compress ? 1 : 0, 0, 0, 0]), compress ? zlib.deflateSync(bytes) : bytes]));
};

/** A small evening-sky picture, with the given texts in it the way HapsHub writes them. */
export function photo({ settings, details, width = 640, height = 360 } = {}) {
    const rows = Buffer.alloc((width * 3 + 1) * height);
    for (let y = 0, at = 0; y < height; y++) {
        rows[at++] = 0;
        for (let x = 0; x < width; x++) {
            const k = y / height, glow = Math.max(0, 1 - Math.hypot(x / width - 0.7, k - 0.6) * 2.2);
            rows[at++] = 24 + 150 * k * glow + 40 * k; rows[at++] = 36 + 80 * glow; rows[at++] = 88 + 60 * (1 - k);
        }
    }
    const size = Buffer.alloc(13); size.writeUInt32BE(width); size.writeUInt32BE(height, 4); size.set([8, 2, 0, 0, 0], 8);
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', size),
        ...(details ? [text('Description', JSON.stringify(details), false)] : []),
        ...(settings ? [text('HapsHub.AvatarSettings', JSON.stringify(settings), true)] : []),
        chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

/** Every setting in the catalog at its default, with the given ones changed. Named the way VRChat names them. */
export function entry(changes = {}, more = {}) {
    const values = {};
    for (const [name, info] of Object.entries(params)) if (info.def !== undefined) values[name.replace(/ /g, '_')] = info.kind === 'switch' ? info.def > 0.5 : info.def;
    return { application: 'HapsHub', version: 1, avatar: { id: 'avtr_sample', name: 'Sample Avatar' }, taken: '2026-12-25T20:15:30.123', read: 'full', values: { ...values, ...changes }, states: {}, ...more };
}

export const details = { application: 'HapsHub', author: { id: 'usr_me', displayName: 'Me' }, world: { name: 'Lantern Bay', id: 'wrld_sample', instanceId: 'wrld_sample:1' }, players: [{ id: 'usr_me', displayName: 'Me' }, { id: 'usr_pat', displayName: 'Pat' }] };

/** A portrait shot: camera, two add-ons, light and shadows in use, one setting VRChat left out. */
export const portrait = () => {
    const made = entry({
        VRCLZoomRadial: 0.6, VRCLApertureRadial: 0.1, VRCLFocusRadial: 0.4, VRCLExposureRadial: 0.6, VRCLS_SensorSize: 4, VRCLT_Thirds: true,
        'VRCL_Custom/VignetteEnable': true, 'VRCL_Custom/FilmGrainEnable': true, 'VRCL_Custom/SwirlyBokehStrength': 0.8,
        ShF_EnableLocal: true, ShF_Shadow: 0.85, ShF_LightSize: 0.7, ShF_WxTypeSel: 4, 'Ochikage/Enable': true, 'Ochikage/ColorR': 0.9, TETE_SoftFocus_FlareAmount: 0.4,
    }, { states: { 'vrclens.camera': 'on', 'vrclens.mode': 'normal', 'vrclens.placement': ['dropped', 'drone'], 'vrclens.orientation': 'portrait' }, known: { missing: ['VRCLT_Zebra'] } });
    delete made.values.VRCLT_Zebra;
    return made;
};

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
    const out = process.argv[2];
    if (!out) throw new Error('usage: node sample.mjs <folder>');
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'with everything.png'), photo({ settings: portrait(), details }));
    fs.writeFileSync(path.join(out, 'nothing on.png'), photo({ settings: entry(), details }));
    fs.writeFileSync(path.join(out, 'no OSC.png'), photo({ settings: entry({}, { read: 'none', values: {} }) }));
    fs.writeFileSync(path.join(out, 'without settings.png'), photo({ details }));
    fs.writeFileSync(path.join(out, 'plain.png'), photo());
    console.log('wrote 5 samples to', out);
}
