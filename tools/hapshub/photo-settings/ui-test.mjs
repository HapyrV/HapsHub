// The avatar settings in the real app: the card in the photo window, its toggle, and a new photo that gets its settings.
// Throwaway data folder, no login. The "VRChat" here only sends to the ports of the app this test started.
//   node tools/hapshub/photo-settings/ui-test.mjs      (HAPSHUB_SHOTS=<folder> keeps pictures of the card)
import dgram from 'node:dgram';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checker, cleanUp, closeMain, crashes, freshData, openMain, sleep, waitFor, waitSeen } from '../lib/harness.mjs';
import { details, entry, photo, portrait } from './sample.mjs';

const { check, state } = checker();
const dir = freshData('hapshub-photoset-'), pictures = join(dir, 'pictures'), shots = process.env.HAPSHUB_SHOTS;
mkdirSync(pictures);
const settingsFile = join(dir, 'settings.json');
writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(readFileSync(settingsFile, 'utf8')), WatchFolders: [pictures], Webhooks: [{ Name: 'nowhere', Url: 'http://127.0.0.1:9/', Enabled: true }] }));
const avatar = 'avtr_00000000-0000-4000-8000-000000000001';
writeFileSync(join(dir, 'photo-settings-avatars.json'), JSON.stringify({ [avatar]: { name: 'Test Avatar', expect: ['VRCLZoomRadial', 'ShF_Shadow'] } }));

const osc = (address, value) => {
    const pad = s => { const b = Buffer.from(s + '\0'); return Buffer.concat([b, Buffer.alloc((4 - b.length % 4) % 4)]); };
    if (typeof value === 'boolean') return Buffer.concat([pad(address), pad(value ? ',T' : ',F')]);
    if (typeof value === 'string') return Buffer.concat([pad(address), pad(',s'), pad(value)]);
    const n = Buffer.alloc(4); n.writeFloatBE(value);
    return Buffer.concat([pad(address), pad(',f'), n]);
};
const readBack = file => { // Only the settings entry: this reads the file itself, not through the app.
    const r = spawnSync(process.execPath, ['-e', `const fs=require('fs'),z=require('zlib'),b=fs.readFileSync(process.argv[1]);let p=8;while(p<b.length){const n=b.readUInt32BE(p),t=b.toString('latin1',p+4,p+8),d=b.subarray(p+8,p+8+n);if(t==='iTXt'&&d.toString('latin1',0,22)==='HapsHub.AvatarSettings')process.stdout.write(d[23]?z.inflateSync(d.subarray(27)):d.subarray(27));p+=n+12}`, file], { encoding: 'utf8' });
    return r.stdout ? JSON.parse(r.stdout) : null;
};

let page;
try {
    page = await openMain(dir, 9351);
    const open = async (name, bytes) => {
        const file = join(pictures, name);
        writeFileSync(file, bytes);
        await page.eval(`window.__seen['hubPhotoSettings'] = null; openPhotoDetail({ path: ${JSON.stringify(file)}, name: ${JSON.stringify(name)}, type: 'image', url: '', players: [] })`);
        const answer = await waitSeen(page, 'hubPhotoSettings', a => a.path === file);
        await sleep(300);
        return answer;
    };
    const card = '.photo-detail-settings-card';

    const full = await open('sample-portrait.png', photo({ settings: portrait(), details }));
    check('the settings are read from the file', full.found === true && full.data.avatar.name === 'Sample Avatar', JSON.stringify(full).slice(0, 200));
    const seen = await page.json(`(() => { const c = document.querySelector('${card}'); return c && { used: [...c.querySelectorAll('.ps-used span')].map(e => e.textContent), rows: [...c.querySelectorAll('.ps-panel > .ps-group > .ps-row')].map(e => e.innerText.replace(/\\n+/g, ' | ')), warn: c.querySelector('.ps-warn')?.textContent, unsure: c.querySelector('.ps-unsure')?.textContent, title: c.querySelector('.fd-group-rep-label').innerText }; })()`).catch(() => null);
    check('the card is in the photo window', !!seen);
    console.log('     ', JSON.stringify(seen));
    check('gimmicks in use are named', ['VRCLens', 'ShadowField', 'Ochikage'].every(n => seen.used.includes(n)), seen.used.join());
    check('zoom is in millimetres with its default', seen.rows.some(r => /Zoom.*35 mm.*default/i.test(r)), seen.rows.join(' / '));
    check('a setting VRChat left out is said', /1/.test(seen.warn || ''), seen.warn);
    check('nothing is wider than the card', await page.eval(`(() => { const c = document.querySelector('${card}'); return c.scrollWidth <= c.clientWidth + 1 && [...c.querySelectorAll('.ps-row')].every(r => r.scrollWidth <= r.clientWidth + 1); })()`));

    // Readable in every built-in theme: the text against whatever is really behind it.
    const pale = JSON.parse(await page.eval(`(async () => {
        const rgb = c => { const x = document.createElement('canvas').getContext('2d', { willReadFrequently: true }); x.fillStyle = c; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data]; };
        const over = (top, under) => under.map((v, i) => i === 3 ? 255 : v + (top[i] - v) * top[3] / 255);
        const lum = c => { const v = c.slice(0, 3).map(n => { n /= 255; return n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4; }); return v[0] * .2126 + v[1] * .7152 + v[2] * .0722; };
        const back = e => { const stack = []; for (let n = e; n; n = n.parentElement) stack.push(rgb(getComputedStyle(n).backgroundColor)); return stack.reverse().reduce((u, t) => over(t, u), [0, 0, 0, 255]); };
        const keep = typeof currentTheme === 'string' ? currentTheme : 'vrcn', bad = [];
        for (const name of Object.keys(THEMES)) {
            selectTheme(name); await new Promise(r => setTimeout(r, 60));
            for (const [what, need] of [['.ps-label', 4], ['.ps-value', 4.5], ['.ps-value small', 3], ['.ps-used span', 3], ['.ps-group header b', 3], ['.ps-warn', 3], ['.ps-unsure', 3], ['.ps-section', 3]]) {
                const e = document.querySelector('${card} ' + what); if (!e) continue;
                const a = lum(rgb(getComputedStyle(e).color)), b = lum(back(e)), ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
                if (ratio < need) bad.push(name + ' ' + what + ' ' + ratio.toFixed(1));
            }
        }
        selectTheme(keep);
        return JSON.stringify(bad);
    })()`));
    check('the card is readable in every built-in theme', pale.length === 0, pale.join('; '));
    if (shots) {
        mkdirSync(shots, { recursive: true });
        for (const theme of ['vrcn', 'fluffy']) {
            await page.eval(`selectTheme('${theme}'); document.querySelector('${card}').scrollIntoView({ block: 'start' })`);
            await sleep(600);
            await page.screenshot(join(shots, `card-${theme}.png`));
        }
        await page.eval(`selectTheme('vrcn')`);
    }

    const none = await open('sample-no-osc.png', photo({ settings: entry({}, { read: 'none', values: {} }) }));
    check('a photo without OSC says so', none.found && await page.eval(`/OSC/.test(document.querySelector('${card}').textContent)`));
    const old = await open('sample-old.png', photo({ details }));
    check('an older photo has no card', old.found === false && await page.eval(`!document.querySelector('${card}')`));

    // A "VRChat" that sends to this app only, then a photo that turns up.
    await page.eval(`sendToCS({ action: 'hubSetSetting', module: 'hub.photo-metadata', key: 'write', value: 'true' })`);
    await sleep(5000); // It starts to listen within one round.
    const ports = await waitFor('the app\'s own port', () => {
        const out = spawnSync('netstat', ['-ano', '-p', 'UDP'], { encoding: 'utf8' }).stdout;
        const own = [...out.matchAll(/UDP\s+(?:127\.0\.0\.1|0\.0\.0\.0):(\d+)\s+\S+\s+(\d+)/g)].filter(m => +m[2] === page.app.pid && +m[1] > 10000).map(m => +m[1]);
        return own.length ? own : null;
    }, 20000);
    const socket = dgram.createSocket('udp4');
    const send = async (address, value) => { for (const port of ports) await new Promise(r => socket.send(osc(address, value), port, '127.0.0.1', r)); await sleep(20); };
    await send('/avatar/change', avatar);
    await sleep(500);
    for (const [name, value] of [['VRCLZoomRadial', 0.6], ['ShF_EnableLocal', true], ['ShF_Shadow', 0.85]]) await send('/avatar/parameters/' + name, value);
    await page.eval(`sendToCS({ action: 'startRelay' })`);
    await waitSeen(page, 'relayState', s => s.running === true);
    const stamp = (at = new Date()) => { const p = (n, l = 2) => String(n).padStart(l, '0'); return `${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())}_${p(at.getHours())}-${p(at.getMinutes())}-${p(at.getSeconds())}.${p(at.getMilliseconds(), 3)}`; };
    const shoot = (at) => { const file = join(pictures, `VRChat_${stamp(at)}_640x360.png`); writeFileSync(file, photo()); return file; };
    await sleep(300);
    const before = shoot(new Date(Date.now() - 3600e3)), fresh = shoot();
    await sleep(100);
    await send('/avatar/parameters/VRCLZoomRadial', 0.1); // Changed after the photo: must not show up in it.
    // Opened before its settings are written: the card has to come by itself, without opening the photo again.
    await page.eval(`openPhotoDetail({ path: ${JSON.stringify(fresh)}, name: 'fresh.png', type: 'image', url: '', players: [] })`);
    const early = await page.eval(`!document.querySelector('${card}')`);
    const got = await waitFor('the settings in the new photo', () => readBack(fresh), 25000).catch(() => null);
    check('a new photo gets its settings', got?.avatar.id === avatar && got?.avatar.name === 'Test Avatar', JSON.stringify(got));
    const late = await waitFor('the card in the open photo', () => page.eval(`/Test Avatar/.test(document.querySelector('${card}')?.textContent || '')`), 5000).catch(() => false);
    check('a photo opened right away gets its card once the settings are in', early && late, `without at first: ${early}, card later: ${late}`);
    check('with the values from when it was taken', got?.values.VRCLZoomRadial === 0.6 && got?.values.ShF_Shadow === 0.85 && got?.values.ShF_EnableLocal === true, JSON.stringify(got?.values));
    check('an hour-old photo that turns up gets none', readBack(before) === null);

    // Turned off, a new photo stays without them.
    await page.eval(`sendToCS({ action: 'hubSetSetting', module: 'hub.photo-metadata', key: 'settings', value: 'false' })`);
    await sleep(800);
    const off = shoot();
    await sleep(6000);
    check('with the setting off a new photo gets none', readBack(off) === null);
    socket.close();

    check('no page errors', page.errors.length === 0, page.errors.join(' | '));
    check('the app exits cleanly', await closeMain(page));
    check('no crash report', crashes(dir) === 0);
} catch (error) {
    check('the run finished', false, error.stack);
} finally {
    await cleanUp(dir);
}
console.log(state.failures ? `${state.failures} check(s) failed.` : `Photo settings UI test passed (${state.passed}).`);
process.exit(state.failures ? 1 : 0);
