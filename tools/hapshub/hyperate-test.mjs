// Tests heart rate against a stand-in HypeRate server on this computer: no HypeRate key, watch or VRChat needed.
// The Custom Chatbox stays off, so nothing is sent to a running VRChat.
//   node tools/hapshub/hyperate-test.mjs [--release]

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { checker, cleanUp, closeMain, freshData, openMain, sleep, waitFor } from './lib/harness.mjs';

const PORT = 9343;
const GOOD_KEY = 'test-key-good';
const { check, state } = checker();

// The stand-in: like HypeRate, it answers 401 without an Origin header or with a wrong key.
const handshakes = [];
const messages = [];
const sockets = new Set();
const frame = text => {
    const body = Buffer.from(text);
    return Buffer.concat([Buffer.from([0x81, body.length]), body]); // under 126 bytes
};
const server = createServer();
server.on('upgrade', (request, socket) => {
    const url = new URL(request.url, 'http://localhost');
    const accepted = !!request.headers.origin && url.searchParams.get('token') === GOOD_KEY;
    handshakes.push({ path: url.pathname, origin: request.headers.origin, accepted });
    socket.on('error', () => {});
    if (!accepted) return socket.end('HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
    const accept = createHash('sha1').update(request.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    sockets.add(socket);
    // Upgraded sockets stay half open in Node, so the app hanging up arrives as 'end'.
    socket.on('end', () => socket.end());
    socket.on('close', () => sockets.delete(socket));
    let data = Buffer.alloc(0);
    socket.on('data', chunk => {
        data = Buffer.concat([data, chunk]);
        while (data.length >= 6) {
            let length = data[1] & 0x7f, at = 2;
            if (length === 126) { length = data.readUInt16BE(2); at = 4; }
            if (data.length < at + 4 + length) return;
            const mask = data.subarray(at, at + 4);
            const body = Buffer.from(data.subarray(at + 4, at + 4 + length).map((byte, i) => byte ^ mask[i % 4]));
            if ((data[0] & 0x0f) === 1) messages.push(JSON.parse(body.toString()));
            data = data.subarray(at + 4 + length);
        }
    });
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const env = { HAPSHUB_HYPERATE_URL: `ws://127.0.0.1:${server.address().port}/ws/` };
const beat = hr => { for (const s of sockets) s.write(frame(JSON.stringify({ topic: 'hr:abc123', event: 'hr_update', payload: { hr }, ref: null }))); };

const dir = freshData('hapshub-hyperate-');
const statusText = page => page.eval(`document.getElementById('cbPulseStatus').textContent`);
const waitStatus = (page, text) => waitFor(`status "${text}"`, async () => (await statusText(page)) === text, 10000).then(() => true, () => false);
const setKey = (page, key) => page.eval(`(() => { const f = document.getElementById('cbHypeRateKey'); f.value = ${JSON.stringify(key)}; f.dispatchEvent(new Event('change')); })()`);

try {
    let page = await openMain(dir, PORT, env);
    await page.eval(`(() => {
        document.getElementById('cbHypeRateId').value = 'abc123';
        document.getElementById('cbAfHeartRate').checked = true;
        updateChatboxConfig();
    })()`);
    check('without a key the page asks for one', await waitStatus(page, 'Enter an API key to connect'), await statusText(page));
    check('without a key nothing connects', handshakes.length === 0);

    await setKey(page, 'wrong-key');
    check('a wrong key is named as the problem', await waitStatus(page, 'HypeRate did not accept this API key'), await statusText(page));
    await sleep(3500);
    check('a wrong key is not retried', handshakes.length === 1, `${handshakes.length} attempts`);

    await setKey(page, `  ${GOOD_KEY} `);
    check('a good key connects', await waitStatus(page, 'Connected, waiting for data'), JSON.stringify(handshakes));
    check('the handshake has an Origin and the ID', !!handshakes.at(-1).origin && handshakes.at(-1).path === '/ws/abc123');
    const joined = await waitFor('join', () => messages.find(m => m.event === 'phx_join'), 5000).catch(() => null);
    check('it joins the heart rate channel', joined?.topic === 'hr:abc123', JSON.stringify(messages));
    beat(83);
    check('the heart rate is shown', await waitStatus(page, '83 BPM'), await statusText(page));
    check('Action Flow gets the value', (await page.eval('hypeRateBpm')) === 83);

    check('the field is emptied and shows a key is saved', await page.eval(`(() => { const f = document.getElementById('cbHypeRateKey'); return f.value === '' && f.placeholder === 'Saved'; })()`));
    const saved = readFileSync(join(dir, 'settings.json'), 'utf8');
    check('the key is saved encrypted', !saved.includes(GOOD_KEY) && JSON.parse(saved).CbHypeRateApiKeyEnc?.length > 20);

    for (const s of sockets) s.destroy();
    check('it reconnects after a drop', await waitFor('reconnect', () => handshakes.length === 3 && sockets.size === 1, 25000).catch(() => false), `${handshakes.length} handshakes`);
    check('it keeps the connection alive with pings', await waitFor('ping', () => messages.some(m => m.event === 'ping'), 20000).catch(() => false));
    check('no page errors', page.errors.length === 0, page.errors.join(' | '));
    check('HapsHub closes cleanly', await closeMain(page));

    const before = handshakes.length;
    await sleep(1500);
    page = await openMain(dir, PORT, env);
    await page.eval(`sendToCS({ action: 'hypeRateGetState' })`);
    check('the saved key works after a restart', await waitFor('restart', () => handshakes.length > before && handshakes.at(-1).accepted, 10000).catch(() => false));

    check('only the restarted app is connected', await waitFor('one socket', () => sockets.size === 1, 5000).catch(() => false), `${sockets.size} sockets`);
    await page.eval(`document.getElementById('cbHypeRateKeyRemove').click()`);
    check('Remove forgets the key and disconnects', await waitStatus(page, 'Enter an API key to connect') && await waitFor('close', () => sockets.size === 0, 5000).catch(() => false), await statusText(page));
    check('the removed key is gone from disk', JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')).CbHypeRateApiKeyEnc === '');
    await closeMain(page);
} catch (error) {
    check('the run finished', false, error.message);
} finally {
    await cleanUp(dir);
    for (const s of sockets) s.destroy();
    server.close();
}
console.log(state.failures ? `${state.failures} check(s) failed` : `all ${state.passed} checks passed`);
process.exit(state.failures ? 1 : 0);
