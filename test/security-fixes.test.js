import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { processSyncAction } from '../lib/Utils/chat-utils.js';
import { isGroupHistoryReceiver } from '../lib/Utils/group-history.js';
import { downloadAndProcessHistorySyncNotification, HISTORY_MAX_INFLATED_BYTES } from '../lib/Utils/history.js';

test('history inline payload inflation is capped', async () => {
    assert.equal(HISTORY_MAX_INFLATED_BYTES, 256 * 1024 * 1024);
    const payload = deflateSync(Buffer.alloc(4096, 1));
    await assert.rejects(
        downloadAndProcessHistorySyncNotification(
            { initialHistBootstrapInlinePayload: payload },
            {},
            undefined,
            undefined,
            1024
        ),
        err => err?.output?.statusCode === 413
    );
});

test('phone number, LID and group with same digits are different accounts', () => {
    const metadata = { historyReceivers: ['12345@s.whatsapp.net'] };
    assert.equal(isGroupHistoryReceiver(metadata, ['12345@s.whatsapp.net']), true);
    assert.equal(isGroupHistoryReceiver(metadata, ['12345@lid']), false);
    assert.equal(isGroupHistoryReceiver(metadata, ['12345@g.us']), false);
    const lidMetadata = { historyReceivers: ['12345@lid'] };
    assert.equal(isGroupHistoryReceiver(lidMetadata, ['12345@lid']), true);
    assert.equal(isGroupHistoryReceiver(lidMetadata, ['12345@s.whatsapp.net']), false);
});

test('sync action secrets are redacted from logs', () => {
    const logged = [];
    const logger = {
        trace: obj => logged.push(JSON.stringify(obj)),
        debug: obj => logged.push(JSON.stringify(obj)),
        info: () => {},
        warn: () => {},
        error: () => {}
    };
    const ev = { emit: () => { throw new Error('secret action must not emit'); } };
    processSyncAction({
        syncAction: { value: { sharedDeviceSecretAction: { secret: Buffer.from('top-secret-value') } } },
        index: ['sharedDeviceSecret', 'id', 'msg', 'true']
    }, ev, { id: '1@s.whatsapp.net' }, undefined, logger);
    const all = logged.join('\n');
    assert.ok(!all.includes('top-secret-value'));
    assert.ok(all.includes('[redacted]'));
});

test('retry recipient guard and ffmpeg restrictions are present in lib', () => {
    const recv = readFileSync(new URL('../lib/Socket/messages-recv.js', import.meta.url), 'utf8');
    const send = readFileSync(new URL('../lib/Socket/messages-send.js', import.meta.url), 'utf8');
    const media = readFileSync(new URL('../lib/Utils/messages-media.js', import.meta.url), 'utf8');
    const processMessage = readFileSync(new URL('../lib/Utils/process-message.js', import.meta.url), 'utf8');
    assert.match(recv, /isAllowedRetryRequester/);
    assert.match(recv, /ignoring retry request from a non-recipient/);
    assert.match(send, /sentMessageRecipients\.set/);
    assert.match(media, /-protocol_whitelist/);
    assert.match(media, /-format_whitelist/);
    assert.match(media, /FFMPEG_THUMB_TIMEOUT_MS = 60000/);
    assert.ok(!processMessage.includes('histNotification,\n'));
});

import { decodeBase64Strict, sanitizeThumbnail, sanitizeMessageThumbnails, MAX_THUMBNAIL_BYTES } from '../lib/Utils/safe-thumbnail.js';
import { MessageRetryManager } from '../lib/Utils/message-retry-manager.js';

test('invalid or oversized thumbnail base64 is dropped, valid is kept', () => {
    const good = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    assert.deepEqual(sanitizeThumbnail(good.toString('base64')), good);
    assert.deepEqual(sanitizeThumbnail(good), good);
    assert.equal(sanitizeThumbnail('!!!not-base64!!!'), undefined);
    assert.equal(sanitizeThumbnail('a'), undefined);
    assert.equal(sanitizeThumbnail(''), undefined);
    assert.equal(sanitizeThumbnail(Buffer.alloc(MAX_THUMBNAIL_BYTES + 1)), undefined);
    assert.equal(sanitizeThumbnail(Buffer.alloc(MAX_THUMBNAIL_BYTES + 1).toString('base64')), undefined);
    assert.equal(decodeBase64Strict(Buffer.alloc(32, 7).toString('base64'), 32)?.length, 32);
    assert.equal(decodeBase64Strict('%%%', 32), undefined);
    const msg = { imageMessage: { jpegThumbnail: '%%%bad%%%' }, nested: { jpegThumbnail: good.toString('base64') } };
    sanitizeMessageThumbnails(msg);
    assert.equal('jpegThumbnail' in msg.imageMessage, false);
    assert.deepEqual(msg.nested.jpegThumbnail, good);
});

test('MAC error recreates session immediately, other codes do not', () => {
    const logger = { warn: () => {}, debug: () => {}, info: () => {}, error: () => {} };
    const mgr = new MessageRetryManager(logger);
    assert.equal(mgr.isMacError(7), true);
    assert.equal(mgr.isMacError(4), true);
    assert.equal(mgr.isMacError(1), false);
    assert.equal(mgr.parseRetryErrorCode('7'), 7);
    assert.equal(mgr.parseRetryErrorCode(''), undefined);
    assert.equal(mgr.parseRetryErrorCode('junk'), undefined);
    const mac = mgr.shouldRecreateSession('jid-mac', true, 7);
    assert.equal(mac.recreate, true);
    const recv = readFileSync(new URL('../lib/Socket/messages-recv.js', import.meta.url), 'utf8');
    assert.match(recv, /shouldRecreateSession\(retrySessionKey, hasSession\.exists, retryReason\)/);
    assert.match(recv, /shouldRecreateSession\(retrySessionKey, hasSession\.exists, retryErrorCode\)/);
    assert.match(recv, /parseRetryErrorCode\(retryNode\.attrs\.error\)/);
});
