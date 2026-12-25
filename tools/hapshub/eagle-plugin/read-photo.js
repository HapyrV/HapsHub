// Reads what HapsHub wrote into a VRChat photo. Only looks at the front of the file and never changes it.
(function (root) {
    'use strict';
    const fs = require('fs'), zlib = require('zlib');
    const MOST = 16 * 1024 * 1024; // Of text in one entry, packed or not. The real ones are well under 100 KB.

    /** { keyword: text } of the texts in front of the picture data. Empty for a file that isn't a PNG. */
    function texts(path) {
        const found = {}, file = fs.openSync(path, 'r');
        try {
            const read = (at, length) => { const b = Buffer.alloc(length), n = fs.readSync(file, b, 0, length, at); return n === length ? b : null; };
            if (read(0, 8)?.toString('latin1') !== '\x89PNG\r\n\x1a\n') return found;
            for (let at = 8, head; (head = read(at, 8)); at += 12 + head.readUInt32BE(0)) {
                const length = head.readUInt32BE(0), type = head.toString('latin1', 4, 8);
                if (type === 'IDAT' || type === 'IEND') break;
                if (type !== 'iTXt' || length > MOST) continue;
                const data = read(at + 8, length);
                if (!data) break;
                const key = data.indexOf(0), language = data.indexOf(0, key + 3), translated = data.indexOf(0, language + 1);
                if (key < 1 || language < 0 || translated < 0) continue;
                const keyword = data.toString('latin1', 0, key), body = data.subarray(translated + 1);
                if (keyword in found) continue;
                try { found[keyword] = (data[key + 1] ? zlib.inflateSync(body, { maxOutputLength: MOST }) : body).toString('utf8'); }
                catch { /* A damaged entry: the others may still be fine. */ }
            }
        } finally { fs.closeSync(file); }
        return found;
    }

    const parse = text => { try { const v = JSON.parse(text); return v && typeof v === 'object' ? v : null; } catch { return null; } };

    /** { settings, details }, each null when the photo doesn't have it. */
    function readPhoto(path) {
        const all = texts(path);
        return { settings: parse(all['HapsHub.AvatarSettings']), details: parse(all.Description) };
    }

    if (typeof module !== 'undefined' && module.exports) module.exports = { readPhoto };
    root.readPhoto = readPhoto;
})(typeof window !== 'undefined' ? window : globalThis);
