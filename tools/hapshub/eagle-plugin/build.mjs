// Puts the Eagle plugin together: this folder plus the same catalog, formatter and styling HapsHub uses.
//   node tools/hapshub/eagle-plugin/build.mjs [folder]      (default bin/eagle-plugin/hapshub-photo-settings)
import fs from 'node:fs';
import path from 'node:path';
const here = import.meta.dirname, root = path.resolve(here, '../../..');

export function build(out = path.join(root, 'bin/eagle-plugin/hapshub-photo-settings')) {
    fs.mkdirSync(out, { recursive: true });
    for (const name of ['manifest.json', 'index.html', 'panel.css', 'panel.js', 'read-photo.js', 'logo.png']) fs.copyFileSync(path.join(here, name), path.join(out, name));
    for (const name of ['catalog.js', 'photo-settings.js', 'photo-settings.css']) fs.copyFileSync(path.join(root, 'frontend/core/photo-settings', name), path.join(out, name));
    const strings = {}, all = { ...JSON.parse(fs.readFileSync(path.join(root, 'tools/hapshub/i18n/photo-settings.json'), 'utf8')), ...JSON.parse(fs.readFileSync(path.join(here, 'strings.json'), 'utf8')) };
    for (const [key, texts] of Object.entries(all)) if (!key.startsWith('hub.set.')) for (const [language, text] of Object.entries(texts)) (strings[language] ??= {})[key] = text;
    fs.writeFileSync(path.join(out, 'strings.js'), `window.PHOTO_STRINGS = ${JSON.stringify(strings, null, 1)};\n`);
    return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) console.log('Built', build(process.argv[2] && path.resolve(process.argv[2])));
