import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
    addPlaceholderRequest,
    getPlaceholderCacheKey,
    isSamePlaceholderMessage,
    MessageRetryManager,
    takePlaceholder
} from '../lib/Utils/message-retry-manager.js';

const makeLogger = () => {
    const lines = [];
    const logger = {};
    for (const level of ['trace', 'debug', 'info', 'warn', 'error']) {
        logger[level] = (fields, message) => lines.push({ level, fields, message });
    }
    return { logger, lines };
};
const makeCache = () => {
    const entries = new Map();
    return {
        entries,
        get: async key => entries.get(key),
        set: async (key, value) => entries.set(key, value),
        del: async key => entries.delete(key)
    };
};
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

test('retry counters are per sender, so a shared ID never spends another sender\'s retries', () => {
    const { logger } = makeLogger();
    const manager = new MessageRetryManager(logger, 2);
    const first = 'SAMEID:11111@s.whatsapp.net';
    const second = 'SAMEID:22222@s.whatsapp.net';
    assert.deepEqual(manager.tryIncrement(first), { proceed: true, count: 1 });
    assert.deepEqual(manager.tryIncrement(first), { proceed: true, count: 2 });
    assert.deepEqual(manager.tryIncrement(first), { proceed: false, count: 2 });
    // the other sender's message with the same ID still has its own retries
    assert.deepEqual(manager.tryIncrement(second), { proceed: true, count: 1 });
    assert.equal(manager.getRetryCount(first), 2);
    assert.equal(manager.getRetryCount(second), 1);
    // a restored durable count lands on its own sender only, and never lowers it
    manager.restoreRetryCount(second, 5);
    manager.restoreRetryCount(second, 1);
    assert.equal(manager.getRetryCount(second), 5);
    assert.equal(manager.getRetryCount(first), 2);
});

test('phone requests are per sender and survive a failed retry', async () => {
    const { logger, lines } = makeLogger();
    const manager = new MessageRetryManager(logger, 5);
    const fired = [];
    manager.schedulePhoneRequest('SAMEID:11111:3@s.whatsapp.net', () => fired.push('first'), 5);
    manager.schedulePhoneRequest('SAMEID:22222@s.whatsapp.net', () => fired.push('second'), 5);
    // cancelling one sender's request leaves the other's, and a failed retry
    // leaves the phone request in place: the phone may still have the message
    manager.cancelPendingPhoneRequest('SAMEID:11111:3@s.whatsapp.net');
    manager.markRetryFailed('SAMEID:22222@s.whatsapp.net');
    await delay(25);
    assert.deepEqual(fired, ['second']);
    // the scheduled/cancelled log lines name the message, server and device, never the sender
    const logged = JSON.stringify(lines);
    assert.ok(!logged.includes('11111'));
    assert.ok(!logged.includes('22222'));
    assert.ok(lines.some(line => line.fields?.msgId === 'SAMEID' && line.fields?.device === 3));
});

test('a failed received retry never drops a sent message with the same ID', () => {
    const { logger } = makeLogger();
    const manager = new MessageRetryManager(logger, 5, { maxMessages: 2 });
    manager.addRecentMessage('11111@s.whatsapp.net', 'SAMEID', { conversation: 'first chat' });
    manager.addRecentMessage('22222@s.whatsapp.net', 'SAMEID', { conversation: 'second chat' });
    // evicting the older same-ID entry must not drop the index entry of the newer one
    manager.addRecentMessage('33333@s.whatsapp.net', 'OTHERID', { conversation: 'other' });
    manager.markRetryFailed('SAMEID:99999@s.whatsapp.net');
    assert.equal(manager.getRecentMessage('22222@s.whatsapp.net', 'SAMEID')?.message.conversation, 'second chat');
    // a bare-ID success still finds it through the index
    manager.markRetrySuccess('SAMEID');
    assert.equal(manager.getRecentMessage('22222@s.whatsapp.net', 'SAMEID'), undefined);
});

test('markRetrySuccess keep leaves the message for the other devices', () => {
    const { logger } = makeLogger();
    const manager = new MessageRetryManager(logger, 5);
    manager.addRecentMessage('11111@s.whatsapp.net', 'DMID', { conversation: 'dm' });
    manager.markRetrySuccess('DMID', '11111@s.whatsapp.net', true);
    assert.ok(manager.getRecentMessage('11111@s.whatsapp.net', 'DMID'));
    manager.markRetrySuccess('DMID', '11111@s.whatsapp.net');
    assert.equal(manager.getRecentMessage('11111@s.whatsapp.net', 'DMID'), undefined);
    manager.addRecentMessage('120363000000000000@g.us', 'GROUPID', { conversation: 'group' });
    manager.markRetrySuccess('GROUPID', '120363000000000000@g.us');
    assert.ok(manager.getRecentMessage('120363000000000000@g.us', 'GROUPID'));
});

test('placeholder entries for one ID are told apart by chat and sender', async () => {
    const cache = makeCache();
    const firstKey = { remoteJid: '11111@s.whatsapp.net', fromMe: false, id: 'SAMEID' };
    const secondKey = { remoteJid: '22222@s.whatsapp.net', fromMe: false, id: 'SAMEID' };
    const first = addPlaceholderRequest(cache, firstKey);
    const second = addPlaceholderRequest(cache, secondKey);
    // the first request keeps the plain ID, the second gets a distinct key
    assert.equal(first.cacheKey, 'SAMEID');
    assert.notEqual(second.cacheKey, 'SAMEID');
    assert.equal(getPlaceholderCacheKey(cache, firstKey), first.cacheKey);
    assert.equal(getPlaceholderCacheKey(cache, secondKey), second.cacheKey);
    await cache.set(first.cacheKey, { key: firstKey, marker: 'first' });
    await cache.set(second.cacheKey, { key: secondKey, marker: 'second' });
    // an answer for the second message takes only its own entry
    assert.equal((await takePlaceholder(cache, secondKey, undefined))?.marker, 'second');
    assert.equal(cache.entries.get(first.cacheKey)?.marker, 'first');
    // an answer from a third chat with the same ID takes nothing
    assert.equal(await takePlaceholder(cache, { remoteJid: '33333@s.whatsapp.net', fromMe: false, id: 'SAMEID' }, undefined), undefined);
    assert.equal(cache.entries.get(first.cacheKey)?.marker, 'first');
    assert.equal((await takePlaceholder(cache, firstKey, undefined))?.marker, 'first');
});

test('placeholder group senders are told apart, devices of one sender are not', async () => {
    const cache = makeCache();
    const group = '120363000000000000@g.us';
    const firstKey = { remoteJid: group, fromMe: false, id: 'GROUPID', participant: '11111@s.whatsapp.net' };
    const secondKey = { remoteJid: group, fromMe: false, id: 'GROUPID', participant: '22222@s.whatsapp.net' };
    const first = addPlaceholderRequest(cache, firstKey);
    const second = addPlaceholderRequest(cache, secondKey);
    assert.notEqual(first.cacheKey, second.cacheKey);
    // the same sender on another device is the same message
    assert.equal(getPlaceholderCacheKey(cache, { ...firstKey, participant: '11111:4@s.whatsapp.net' }), first.cacheKey);
    await cache.set(first.cacheKey, { key: firstKey, marker: 'first' });
    await cache.set(second.cacheKey, { key: secondKey, marker: 'second' });
    assert.equal((await takePlaceholder(cache, { ...secondKey, participant: '22222:2@s.whatsapp.net' }, undefined))?.marker, 'second');
    assert.equal(cache.entries.get(first.cacheKey)?.marker, 'first');
    // our own message with that ID in the group is a different message again
    assert.equal(isSamePlaceholderMessage(firstKey, { remoteJid: group, fromMe: true, id: 'GROUPID' }), false);
});

test('a placeholder answer is matched by its request ID before its addresses', async () => {
    const cache = makeCache();
    // one side names the chat by phone number, the other only by LID: the
    // addresses can't be compared, so these are remembered as two requests
    const pnKey = { remoteJid: '11111@s.whatsapp.net', fromMe: false, id: 'SAMEID' };
    const lidKey = { remoteJid: '987654321@lid', fromMe: false, id: 'SAMEID' };
    assert.equal(isSamePlaceholderMessage(pnKey, lidKey), undefined);
    const pn = addPlaceholderRequest(cache, pnKey);
    const lid = addPlaceholderRequest(cache, lidKey);
    assert.notEqual(pn.cacheKey, lid.cacheKey);
    pn.requestId = 'REQUEST-PN';
    lid.requestId = 'REQUEST-LID';
    await cache.set(pn.cacheKey, { key: pnKey, marker: 'pn' });
    await cache.set(lid.cacheKey, { key: lidKey, marker: 'lid' });
    // the answer names the LID request, even though its key carries the phone number
    assert.equal((await takePlaceholder(cache, pnKey, 'REQUEST-LID'))?.marker, 'lid');
    assert.equal(cache.entries.get(pn.cacheKey)?.marker, 'pn');
    // with no request ID to go by, the chat and sender decide
    assert.equal((await takePlaceholder(cache, pnKey, undefined))?.marker, 'pn');
});

test('a non-person chat is its whole address, and remembered requests cap at 64 per ID', async () => {
    const groupKey = { remoteJid: '120363000000000000@g.us', fromMe: false, id: 'SAMEID', participant: '11111@s.whatsapp.net' };
    const newsletterKey = { remoteJid: '120363000000000000@newsletter', fromMe: false, id: 'SAMEID' };
    assert.equal(isSamePlaceholderMessage(groupKey, newsletterKey), false);

    const cache = makeCache();
    const group = '120363000000000000@g.us';
    const requests = [];
    for (let i = 0; i < 70; i++) {
        requests.push(addPlaceholderRequest(cache, {
            remoteJid: group,
            fromMe: false,
            id: 'CAPPEDID',
            participant: `${10000 + i}@s.whatsapp.net`
        }));
    }
    // the newest 64 are remembered, the oldest are dropped
    const newestKey = { remoteJid: group, fromMe: false, id: 'CAPPEDID', participant: '10069@s.whatsapp.net' };
    assert.equal(getPlaceholderCacheKey(cache, newestKey), requests[69].cacheKey);
    const oldestKey = { remoteJid: group, fromMe: false, id: 'CAPPEDID', participant: '10000@s.whatsapp.net' };
    assert.notEqual(getPlaceholderCacheKey(cache, oldestKey), requests[0].cacheKey);
});

test('an entry older than the requests is only taken for its own message', async () => {
    const cache = makeCache();
    // written before a restart, with no remembered request behind it
    await cache.set('OLDID', { key: { remoteJid: '11111@s.whatsapp.net', fromMe: false, id: 'OLDID' }, marker: 'old' });
    assert.equal(await takePlaceholder(cache, { remoteJid: '22222@s.whatsapp.net', fromMe: false, id: 'OLDID' }, undefined), undefined);
    assert.equal(cache.entries.get('OLDID')?.marker, 'old');
    assert.equal((await takePlaceholder(cache, { remoteJid: '11111@s.whatsapp.net', fromMe: false, id: 'OLDID' }, undefined))?.marker, 'old');
});

test('MAC recreation logs name the server and device, never the user', () => {
    const { logger, lines } = makeLogger();
    const manager = new MessageRetryManager(logger, 5);
    manager.shouldRecreateSession('11111:4@s.whatsapp.net', true, 7);
    const warn = lines.find(line => line.level === 'warn');
    assert.deepEqual(
        { server: warn.fields.server, device: warn.fields.device },
        { server: 's.whatsapp.net', device: 4 }
    );
    assert.ok(!JSON.stringify(lines).includes('11111'));
});

test('default-level logs in the retry and placeholder files carry no whole address, key, node or error', () => {
    const rawField = /\{\s*(err|error|e|key|jid|from|participant|sender|author|attrs|node|lid|pn|chatId|contactId|myPN|myLID|groupNode|helloMsg|handshake|frame|content|trace|messageKey|payload|data|updates|protocolMsg|deviceJids)\s*[,}]/;
    const offenders = [];
    for (const file of ['lib/Socket/messages-recv.js', 'lib/Utils/message-retry-manager.js', 'lib/Utils/process-message.js']) {
        const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
        for (const line of source.split('\n')) {
            if (!/logger\??\.(info|warn|error)\b/.test(line) && !line.includes("'debug' : 'warn'")) {
                continue;
            }
            if (line.trim().startsWith('//')) {
                continue;
            }
            if (rawField.test(line)) {
                offenders.push(`${file}: ${line.trim()}`);
            }
        }
    }
    assert.deepEqual(offenders, []);
});

test('messages-recv wires the per-sender key, the placeholder key and offline decrypt', () => {
    const recv = readFileSync(new URL('../lib/Socket/messages-recv.js', import.meta.url), 'utf8');
    assert.ok(recv.includes('messageRetryManager.tryIncrement(key)'));
    assert.ok(recv.includes('messageRetryManager.restoreRetryCount(key,'));
    assert.ok(recv.includes('messageRetryManager.markRetryFailed(key)'));
    assert.ok(recv.includes('messageRetryManager.schedulePhoneRequest(key,'));
    assert.ok(!recv.includes('schedulePhoneRequest(msgId'));
    assert.ok(!recv.includes('tryIncrement(msgId)'));
    assert.ok(recv.includes('addPlaceholderRequest(placeholderResendCache'));
    assert.ok(recv.includes('getPlaceholderCacheKey(placeholderResendCache, msg.key)'));
    assert.ok(recv.includes('cancelPendingPhoneRequest(`${msg.key.id}:${sender}`)'));
    assert.ok(recv.includes('isOffline: !!node.attrs.offline'));
    const process = readFileSync(new URL('../lib/Utils/process-message.js', import.meta.url), 'utf8');
    assert.ok(process.includes('takePlaceholder(placeholderResendCache, webMessageInfo.key, response.stanzaId)'));
    assert.ok(!process.includes('placeholderResendCache?.del(msgId)'));
});
