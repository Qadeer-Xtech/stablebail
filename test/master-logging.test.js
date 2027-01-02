import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { describeError, jidLogFields, messageLogFields, safeLogContext } from '../lib/Utils/log-fields.js';

test('describeError keeps the real error and drops what was hung off it', () => {
    const err = new Error('connection closed');
    err.code = 'ECONNRESET';
    err.output = { statusCode: 515, payload: { jid: '12345@s.whatsapp.net' } };
    err.data = { node: { attrs: { from: '12345@s.whatsapp.net' } }, secret: 'do-not-log' };
    const described = describeError(err);
    assert.equal(described.name, 'Error');
    assert.equal(described.message, 'connection closed');
    assert.equal(described.code, 'ECONNRESET');
    assert.equal(described.statusCode, 515);
    assert.match(described.stack, /connection closed/);
    const logged = JSON.stringify(described);
    assert.ok(!logged.includes('12345@s.whatsapp.net'));
    assert.ok(!logged.includes('do-not-log'));
});

test('describeError survives anything that can be thrown', () => {
    assert.equal(describeError('plain string').message, 'plain string');
    assert.equal(describeError(undefined).message, 'an error without a text');
    assert.equal(describeError(null).message, 'an error without a text');
    assert.equal(describeError({}).message, 'an error without a text');
    const hostile = {};
    Object.defineProperty(hostile, 'message', {
        get() {
            throw new Error('nope');
        }
    });
    assert.equal(describeError(hostile).message, 'an error without a text');
    assert.equal(describeError({ message: 'x', status: 401 }).statusCode, 401);
    assert.equal(describeError({ message: 'x', code: 463 }).code, 463);
});

test('jidLogFields names the server and device, never the user', () => {
    assert.deepEqual(jidLogFields('12345:4@s.whatsapp.net'), { server: 's.whatsapp.net', device: 4 });
    assert.deepEqual(jidLogFields('12345@s.whatsapp.net'), { server: 's.whatsapp.net', device: 0 });
    assert.deepEqual(jidLogFields('120363000000000000@g.us'), { server: 'g.us', device: 0 });
    assert.deepEqual(jidLogFields('98765:2@lid'), { server: 'lid', device: 2 });
    assert.deepEqual(jidLogFields('status@broadcast'), { server: 'broadcast', device: 0 });
    assert.deepEqual(jidLogFields('not-a-jid'), { server: undefined, device: 0 });
    assert.deepEqual(jidLogFields(undefined), { server: undefined, device: 0 });
    assert.deepEqual(jidLogFields(12345), { server: undefined, device: 0 });
    assert.ok(!JSON.stringify(jidLogFields('12345:4@s.whatsapp.net')).includes('12345'));
});

test('messageLogFields names only the message', () => {
    const key = { remoteJid: '12345@s.whatsapp.net', fromMe: false, id: 'ABC123', participant: '67890@s.whatsapp.net' };
    assert.deepEqual(messageLogFields(key), { msgId: 'ABC123' });
    assert.deepEqual(messageLogFields('ABC123'), { msgId: 'ABC123' });
    assert.deepEqual(messageLogFields(undefined), { msgId: undefined });
    assert.ok(!JSON.stringify(messageLogFields(key)).includes('s.whatsapp.net'));
});

test('safeLogContext reduces a caller context to default-level fields', () => {
    const safe = safeLogContext({
        op: 'autoImportGroupHistory',
        msgId: 'ABC123',
        attempt: 2,
        jid: '12345:4@s.whatsapp.net',
        key: { remoteJid: '12345@s.whatsapp.net', id: 'DEF456' },
        err: Object.assign(new Error('boom'), { data: { jid: '12345@s.whatsapp.net' } }),
        node: { tag: 'message', attrs: { from: '12345@s.whatsapp.net' } },
        recipients: ['12345@s.whatsapp.net', '67890@s.whatsapp.net'],
        target: '99999@g.us'
    });
    assert.equal(safe.op, 'autoImportGroupHistory');
    assert.equal(safe.msgId, 'DEF456');
    assert.equal(safe.attempt, 2);
    assert.equal(safe.server, 's.whatsapp.net');
    assert.equal(safe.device, 4);
    assert.equal(safe.err.message, 'boom');
    assert.equal(safe.recipientsCount, 2);
    assert.equal(safe.node, undefined);
    assert.ok(!JSON.stringify(safe).includes('12345'));
    assert.ok(!JSON.stringify(safe).includes('99999'));
    assert.deepEqual(safeLogContext(undefined), {});
    assert.deepEqual(safeLogContext('nope'), {});
});

// Files this logging pass owns. The parallel-owned files (messages-recv,
// message-retry-manager, process-message, signal, libsignal, messages-send)
// are covered by their own agents and are not scanned here.
const OWNED = [
    'lib/Signal/lid-mapping.js',
    'lib/Socket/chats.js',
    'lib/Socket/communities.js',
    'lib/Socket/newsletter.js',
    'lib/Socket/socket.js',
    'lib/Utils/auth-utils.js',
    'lib/Utils/business.js',
    'lib/Utils/chat-utils.js',
    'lib/Utils/decode-wa-message.js',
    'lib/Utils/event-buffer.js',
    'lib/Utils/generics.js',
    'lib/Utils/identity-change-handler.js',
    'lib/Utils/link-preview.js',
    'lib/Utils/message-addon.js',
    'lib/Utils/message-secret-store.js',
    'lib/Utils/messages-media.js',
    'lib/Utils/messages.js',
    'lib/Utils/sticker-pack.js',
    'lib/Utils/tc-token-utils.js'
];
// Pairing and stream handling were left untouched by this pass, so their two
// pre-existing log lines are the only default-level lines still carrying a
// whole object.
const UNTOUCHED_LINES = ['pairing configured successfully', 'error in pairing', 'stream errored out'];

test('default-level logs in owned files carry no whole address, key, node or error', () => {
    const rawField = /\{\s*(err|error|e|key|jid|from|participant|sender|author|attrs|node|lid|pn|chatId|contactId|myPN|myLID|groupNode|helloMsg|handshake|frame|content|trace)\s*[,}]/;
    const offenders = [];
    for (const file of OWNED) {
        const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
        for (const line of source.split('\n')) {
            if (!/logger\??\.(info|warn|error)\b/.test(line)) {
                continue;
            }
            if (UNTOUCHED_LINES.some(marker => line.includes(marker))) {
                continue;
            }
            if (rawField.test(line) || /logger\??\.(info|warn|error)\([^)]*\$\{(lid|pn|jid|from|participant|sender|author)\}/.test(line)) {
                offenders.push(`${file}: ${line.trim()}`);
            }
        }
    }
    assert.deepEqual(offenders, []);
});

test('hot-path debug and trace logs name counts, servers and devices instead of addresses', () => {
    const lidMapping = readFileSync(new URL('../lib/Signal/lid-mapping.js', import.meta.url), 'utf8');
    assert.ok(!lidMapping.includes('${pn}'));
    assert.ok(!lidMapping.includes('${lid}'));
    assert.ok(!lidMapping.includes('pairMap }'));
    const eventBuffer = readFileSync(new URL('../lib/Utils/event-buffer.js', import.meta.url), 'utf8');
    assert.ok(!eventBuffer.includes('chatId:'));
    assert.ok(!eventBuffer.includes('contactId:'));
    assert.ok(!eventBuffer.includes('messageId: key'));
    const decode = readFileSync(new URL('../lib/Utils/decode-wa-message.js', import.meta.url), 'utf8');
    assert.ok(!decode.includes('key: fullMessage.key'));
});
