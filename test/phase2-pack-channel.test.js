import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { proto } from 'protococktail';
import { MEDIA_HKDF_KEY_MAPPING, MEDIA_PATH_MAP } from '../lib/Defaults/index.js';
import { generateWAMessageContent, normalizeMessageContent } from '../lib/Utils/messages.js';
import { hkdfInfoKey } from '../lib/Utils/messages-media.js';
import { readStickerPack } from '../lib/Utils/read-sticker-pack.js';
import {
    buildScheduledMessageMetaNode,
    decodeScheduledMessageRevealKey,
    decryptConditionalRevealMessage,
    encryptScheduledMessage,
    getUnschedulableReason,
    parseScheduledMessageMeta
} from '../lib/Utils/scheduled-messages.js';
import { getStatusAudienceMetadata, normalizeStatusAudienceSetting, resolveStatusAudience } from '../lib/Utils/status-audience.js';
import { buildStoredZip, prepareStickerPackMessage, validateStickerPackOptions } from '../lib/Utils/sticker-pack.js';
import { addStickerPackSoundExif } from '../lib/Utils/sticker-sound.js';

const fakeWebp = (fill = 1) => {
    // RIFF/WEBP + VP8L chunk (0x2f signature + packed 512x512 dimensions)
    const vp8l = Buffer.alloc(5);
    vp8l[0] = 0x2f;
    vp8l.writeUInt32LE((511) | (511 << 14), 1);
    const chunk = Buffer.alloc(8 + vp8l.length + 1);
    chunk.write('VP8L', 0, 'latin1');
    chunk.writeUInt32LE(vp8l.length, 4);
    vp8l.copy(chunk, 8);
    chunk[8 + vp8l.length] = fill;
    const riff = Buffer.alloc(12);
    riff.write('RIFF', 0, 'latin1');
    riff.writeUInt32LE(4 + chunk.length, 4);
    riff.write('WEBP', 8, 'latin1');
    return Buffer.concat([riff, chunk]);
};
const fakePng = () => Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from('fake-tray-icon')
]);
const packOptions = () => ({
    name: 'Cats',
    publisher: 'Team Qadeer',
    cover: fakePng(),
    description: 'test pack',
    packId: 'cats_1',
    stickers: [
        { data: fakeWebp(1), emojis: ['😺'], accessibilityLabel: 'cat' },
        { data: fakeWebp(2), emojis: ['🐱'] }
    ]
});

test('sticker pack validation matrix rejects before upload', () => {
    assert.doesNotThrow(() => validateStickerPackOptions(packOptions(), '123@s.whatsapp.net'));
    assert.throws(() => validateStickerPackOptions(packOptions(), '123@newsletter'), /channels/);
    assert.throws(() => validateStickerPackOptions({ ...packOptions(), stickers: [] }), /at least one/);
    assert.throws(
        () => validateStickerPackOptions({ ...packOptions(), stickers: Array.from({ length: 61 }, () => ({ data: fakeWebp() })) }),
        /at most 60/
    );
    assert.throws(
        () => validateStickerPackOptions({ ...packOptions(), stickers: [{ data: fakeWebp(), emojis: Array(181).fill('x') }] }),
        /180 emojis/
    );
    assert.throws(() => validateStickerPackOptions({ ...packOptions(), packId: 'bad id!' }), /packId/);
    assert.throws(() => validateStickerPackOptions({ ...packOptions(), name: ' ' }), /name/);
    assert.throws(
        () => validateStickerPackOptions(
            { ...packOptions(), stickers: [{ data: fakeWebp(), audio: Buffer.from('x') }] },
            'status@broadcast'
        ),
        /audio cannot be sent/
    );
});

test('sticker pack media maps and HKDF info strings are exact', () => {
    assert.equal(MEDIA_PATH_MAP['sticker-pack'], '/mms/sticker-pack');
    assert.equal(MEDIA_PATH_MAP['thumbnail-sticker-pack'], '/mms/thumbnail-sticker-pack');
    assert.equal(MEDIA_HKDF_KEY_MAPPING['sticker-pack'], 'Sticker Pack');
    assert.equal(hkdfInfoKey('sticker-pack'), 'WhatsApp Sticker Pack Keys');
    assert.equal(hkdfInfoKey('thumbnail-sticker-pack'), 'WhatsApp Sticker Pack Thumbnail Keys');
});

test('prepareStickerPackMessage uploads a ZIP and builds a proto-valid pack', async () => {
    const uploads = [];
    const upload = async (encFilePath, opts) => {
        uploads.push(opts);
        return { mediaUrl: 'https://mmg.whatsapp.net/x', directPath: '/v/t62/sticker-pack.enc' };
    };
    const pack = await prepareStickerPackMessage(packOptions(), { upload, jid: '123@s.whatsapp.net' });
    assert.equal(uploads.length, 1);
    assert.equal(uploads[0].mediaType, 'sticker-pack');
    assert.equal(pack.stickerPackId, 'cats_1');
    assert.equal(pack.name, 'Cats');
    assert.equal(pack.packDescription, 'test pack');
    assert.equal(pack.directPath, '/v/t62/sticker-pack.enc');
    assert.equal(pack.mediaKey.length, 32);
    assert.equal(pack.stickers.length, 2);
    assert.equal(pack.trayIconFileName, 'cats_1.png');
    // proto roundtrip: Message field 86
    const encoded = proto.Message.encode({ stickerPackMessage: pack }).finish();
    const decoded = proto.Message.decode(encoded);
    assert.equal(decoded.stickerPackMessage.name, 'Cats');
    assert.equal(decoded.stickerPackMessage.stickers[0].accessibilityLabel, 'cat');
    assert.deepEqual(decoded.stickerPackMessage.stickers[0].emojis, ['😺']);
    // the uploaded plaintext ZIP (rebuilt the same way) unpacks with readStickerPack
    const zip = buildStoredZip([
        ...pack.stickers.map((sticker, i) => ({ name: sticker.fileName, data: fakeWebp(i + 1) })),
        { name: pack.trayIconFileName, data: fakePng() }
    ]);
    const read = await readStickerPack(zip, pack);
    assert.equal(read.packId, 'cats_1');
    assert.equal(read.name, 'Cats');
    assert.equal(read.stickers.length, 2);
    assert.ok(read.cover);
    assert.equal(read.stickers[0].isLottie, false);
});

test('readStickerPack inflates deflate entries and rejects bad archives', async () => {
    // hand-build a deflated ZIP entry
    const data = fakeWebp(7);
    const deflated = deflateRawSync(data);
    const name = Buffer.from('a.webp');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(deflated.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(deflated.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    const directory = Buffer.concat([central, name]);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(1, 8);
    end.writeUInt16LE(1, 10);
    end.writeUInt32LE(directory.length, 12);
    end.writeUInt32LE(local.length + name.length + deflated.length, 16);
    const zip = Buffer.concat([local, name, deflated, directory, end]);
    const read = await readStickerPack(zip, { name: 'x', publisher: 'y', stickers: [{ fileName: 'a.webp', emojis: [] }] });
    assert.deepEqual(read.stickers[0].data, data);
    await assert.rejects(readStickerPack(Buffer.from('not a zip at all........'), { stickers: [] }), /could not be read/);
    assert.throws(() => buildStoredZip([{ name: 'a', data: Buffer.alloc(1) }, { name: 'a', data: Buffer.alloc(1) }]), /duplicate/);
});

test('generateWAMessageContent builds stickerPack and rejects audioStickerPack without audio', async () => {
    const upload = async () => ({ mediaUrl: 'https://mmg.whatsapp.net/x', directPath: '/v/pack.enc' });
    const content = await generateWAMessageContent(
        { stickerPack: packOptions() },
        { upload, jid: '123@s.whatsapp.net' }
    );
    assert.equal(content.stickerPackMessage.name, 'Cats');
    await assert.rejects(
        generateWAMessageContent({ audioStickerPack: packOptions() }, { upload, jid: '123@s.whatsapp.net' }),
        /at least one sticker with audio/
    );
    await assert.rejects(
        generateWAMessageContent({ stickerPack: packOptions() }, { upload, jid: '123@newsletter' }),
        /channels/
    );
    // audio pack wrapper unwraps for normalize/download paths
    const wrapped = { audioStickerPackMessage: { message: { stickerPackMessage: content.stickerPackMessage } } };
    assert.equal(normalizeMessageContent(wrapped).stickerPackMessage.name, 'Cats');
});

test('pack sticker sound EXIF carries sound-sha256', () => {
    const out = addStickerPackSoundExif(fakeWebp(3), {
        'sticker-pack-id': 'cats_1',
        'sound-sha256': 'abc123'
    });
    assert.equal(out.toString('latin1', 0, 4), 'RIFF');
    assert.ok(out.includes(Buffer.from('EXIF')));
    assert.ok(out.includes(Buffer.from('sound-sha256')));
    assert.ok(out.includes(Buffer.from('VP8X')));
});

test('channel invite card: follower and admin proto roundtrip + validation', async () => {
    const follower = await generateWAMessageContent(
        { channelInvite: { jid: '120363@newsletter', name: 'QADEER AI', caption: 'Follow karo', jpegThumbnail: '!!!bad!!!' } },
        { jid: '123@s.whatsapp.net' }
    );
    assert.equal(follower.newsletterFollowerInviteMessageV2.newsletterJid, '120363@newsletter');
    assert.equal(follower.newsletterFollowerInviteMessageV2.jpegThumbnail, undefined);
    const decoded = proto.Message.decode(proto.Message.encode(follower).finish());
    assert.equal(decoded.newsletterFollowerInviteMessageV2.newsletterName, 'QADEER AI');
    const expiration = Math.floor(Date.now() / 1000) + 3600;
    const admin = await generateWAMessageContent(
        { newsletterInvite: { jid: '120363@newsletter', name: 'QADEER AI', admin: true, inviteExpiration: expiration } },
        { jid: '123@s.whatsapp.net' }
    );
    assert.equal(Number(admin.newsletterAdminInviteMessage.inviteExpiration), expiration);
    await assert.rejects(
        generateWAMessageContent({ channelInvite: { jid: '123@s.whatsapp.net', name: 'X' } }, {}),
        /channel JID/
    );
    await assert.rejects(
        generateWAMessageContent({ channelInvite: { jid: '120363@newsletter', name: '' } }, {}),
        /channel name/
    );
    await assert.rejects(
        generateWAMessageContent({ channelInvite: { jid: '120363@newsletter', name: 'X', admin: true, inviteExpiration: 1 } }, {}),
        /inviteExpiration/
    );
});

test('statusAudience mark: metadata, generation guard, resolve/normalize', async () => {
    const metadata = getStatusAudienceMetadata({ name: 'Close friends', emoji: '💚' });
    assert.equal(metadata.audienceType, proto.ContextInfo.StatusAudienceMetadata.AudienceType.CUSTOM_LIST);
    assert.equal(metadata.listName, 'Close friends');
    const content = await generateWAMessageContent(
        { text: 'status text', linkPreview: null },
        { jid: 'status@broadcast', statusAudience: { listId: 'close_friends', name: 'Close friends', emoji: '💚' } }
    );
    assert.equal(content.extendedTextMessage.contextInfo.statusAudienceMetadata.listEmoji, '💚');
    await assert.rejects(
        generateWAMessageContent(
            { text: 'hi', linkPreview: null },
            { jid: '123@s.whatsapp.net', statusAudience: { name: 'Close friends' } }
        ),
        /status@broadcast/
    );
    const setting = normalizeStatusAudienceSetting({
        mode: proto.SyncActionValue.StatusPrivacyAction.StatusDistributionMode.CLOSE_FRIENDS,
        customLists: [{ listId: 'close_friends', isSelected: true, userJid: ['111:2@s.whatsapp.net', '111@s.whatsapp.net'] }]
    });
    assert.deepEqual(setting.customLists[0].userJid, ['111@s.whatsapp.net']);
    const resolved = resolveStatusAudience(setting, {
        isCurrent: true,
        contactsComplete: true,
        contacts: ['111@s.whatsapp.net', '222@s.whatsapp.net'],
        mappings: [
            { pn: '111@s.whatsapp.net', lid: '9001@lid' },
            { pn: '222@s.whatsapp.net', lid: '9002@lid' }
        ]
    });
    assert.deepEqual(resolved, ['9001@lid']);
    assert.throws(() => resolveStatusAudience(setting, { isCurrent: false }), /Refresh/);
});

test('scheduled messages: encrypt/decrypt roundtrip, meta node, unschedulable matrix', () => {
    const { wrapped, revealKey, revealKeyId } = encryptScheduledMessage({ conversation: 'Happy birthday!' });
    assert.ok(wrapped.conditionalRevealMessage.encPayload.length > 0);
    assert.equal(wrapped.conditionalRevealMessage.revealKeyId, revealKeyId);
    // proto roundtrip (Message field 120 in the runtime proto)
    const decoded = proto.Message.decode(proto.Message.encode(wrapped).finish());
    assert.equal(decoded.conditionalRevealMessage.revealKeyId, revealKeyId);
    const inner = decryptConditionalRevealMessage(decoded.conditionalRevealMessage, revealKey, decoded.messageContextInfo.messageSecret);
    assert.equal(inner.conversation, 'Happy birthday!');
    assert.ok(inner.messageContextInfo.messageSecret.length === 32);
    assert.throws(() => decryptConditionalRevealMessage(decoded.conditionalRevealMessage, Buffer.alloc(32, 9)));
    const st = Math.floor(Date.now() / 1000) + 600;
    const node = buildScheduledMessageMetaNode(revealKeyId, { scheduledTimestamp: st, revealKey });
    const parsed = parseScheduledMessageMeta({ tag: 'message', attrs: {}, content: [node] });
    assert.equal(parsed.scheduledTimestamp, st);
    assert.equal(parsed.revealKeyId, revealKeyId);
    assert.deepEqual(Buffer.from(parsed.revealKey), Buffer.from(revealKey));
    const cancel = parseScheduledMessageMeta({
        tag: 'message',
        attrs: {},
        content: [buildScheduledMessageMetaNode(revealKeyId)]
    });
    assert.equal(cancel.scheduledTimestamp, 0);
    assert.equal(cancel.revealKey, undefined);
    const urlSafe = Buffer.from(revealKey).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
    assert.deepEqual(Buffer.from(decodeScheduledMessageRevealKey(urlSafe)), Buffer.from(revealKey));
    assert.equal(decodeScheduledMessageRevealKey('short'), undefined);
    assert.equal(getUnschedulableReason({ conversation: 'hi' }), undefined);
    assert.equal(getUnschedulableReason({ imageMessage: {} }), undefined);
    assert.match(getUnschedulableReason({ audioMessage: {} }), /only text/);
    assert.match(getUnschedulableReason({ viewOnceMessage: { message: { imageMessage: {} } } }), /view once/);
    assert.match(getUnschedulableReason({ conversation: '  ' }), /empty/);
    assert.match(getUnschedulableReason({ stickerPackMessage: {} }), /only text/);
});

test('send/recv wiring is present in lib (stanza type, meta, unschedule, reveal)', () => {
    const send = readFileSync(new URL('../lib/Socket/messages-send.js', import.meta.url), 'utf8');
    const recv = readFileSync(new URL('../lib/Socket/messages-recv.js', import.meta.url), 'utf8');
    const messages = readFileSync(new URL('../lib/Utils/messages.js', import.meta.url), 'utf8');
    assert.match(send, /stickerPackMessage \|\| message\.audioStickerPackMessage\) \{\s+return 'sticker_pack'/);
    assert.match(send, /status_setting: 'customlist'/);
    assert.match(send, /MESSAGE_UNSCHEDULE/);
    assert.match(send, /SCHEDULED_MESSAGE_LIMIT_NACK_CODE/);
    assert.match(recv, /NotificationScheduledMessageReveal/);
    assert.match(recv, /NotificationScheduledMessagePost/);
    assert.match(recv, /preProcessScheduledMessage\(node, msg\)/);
    assert.match(messages, /mediaType = 'sticker-pack'/);
});
