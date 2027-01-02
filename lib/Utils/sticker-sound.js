import { Boom } from '@hapi/boom';
import { isJidBot, isJidMetaAI, isJidNewsletter, isJidStatusBroadcast } from '../WABinary/index.js';
import { getAudioDuration, getStream } from './messages-media.js';
/** WAWebSoundStickerUtils.MAX_STICKER_AUDIO_BYTES */
const MAX_STICKER_SOUND_BYTES = 1000000;
/** default of WA Web's `sound_sticker_max_sound_duration_ms` */
const MAX_STICKER_SOUND_SECONDS = 30;
/** WA Web never attaches a sound in channels, statuses or bot chats (WAWebSoundStickerUtils.canCarryStickerAudio) */
export const canCarryStickerSound = (jid) => !jid || !(isJidNewsletter(jid) || isJidStatusBroadcast(jid) || isJidBot(jid) || isJidMetaAI(jid));
/** WA Web plays Opus in Ogg and MP4/M4A only; it drops every other format */
const detectSoundMimetype = (sound) => {
    if (sound.toString('latin1', 0, 4) === 'OggS' && sound.subarray(0, 512).includes('OpusHead')) {
        return 'audio/ogg; codecs=opus';
    }
    if (sound.toString('latin1', 4, 8) === 'ftyp') {
        return 'audio/mp4';
    }
};
/** Reads a sticker's sound and checks the limits past which WhatsApp Web would drop it */
export const readStickerSound = async (sound, opts, limits = { maxBytes: MAX_STICKER_SOUND_BYTES, maxSeconds: MAX_STICKER_SOUND_SECONDS, maxSizeLabel: '1 MB' }) => {
    const { stream } = await getStream(sound, opts);
    const chunks = [];
    let length = 0;
    for await (const chunk of stream) {
        length += chunk.length;
        if (length > limits.maxBytes) {
            // leaving the loop early destroys the stream
            throw new Boom(`Sticker sound must not be larger than ${limits.maxSizeLabel}`, { statusCode: 400 });
        }
        chunks.push(Buffer.from(chunk));
    }
    const audio = Buffer.concat(chunks);
    const mimetype = detectSoundMimetype(audio);
    if (!mimetype) {
        throw new Boom('Sticker sound must be Ogg Opus or MP4/M4A audio', { statusCode: 400 });
    }
    const duration = await getAudioDuration(audio);
    if (!duration || duration > limits.maxSeconds) {
        throw new Boom(`Sticker sound must be readable and at most ${limits.maxSeconds} seconds long`, {
            statusCode: 400,
            data: { duration }
        });
    }
    return { audio, mimetype, seconds: Math.ceil(duration) };
};
/** Wraps a sticker that has a sound in `audioStickerMessage`, as WAWebE2EProtoGenerator does */
export const wrapSoundSticker = (content) => {
    const { stickerMessage, ...rest } = content;
    return stickerMessage?.audioMessage ? { ...rest, audioStickerMessage: { message: { stickerMessage } } } : content;
};

/** A pack sticker's sound is at most 256 KB */
export const MAX_STICKER_PACK_SOUND_BYTES = 256 * 1024;
/** A pack sticker's sound is at most 10 seconds */
export const MAX_STICKER_PACK_SOUND_SECONDS = 10;
/**
 * Reads a pack sticker's sound, with the tighter pack limits.
 * Only Ogg Opus or MP4/M4A (same formats as a single sound sticker);
 * other formats are not converted here.
 */
export const readStickerPackSound = async (sound, opts) => readStickerSound(sound, opts, {
    maxBytes: MAX_STICKER_PACK_SOUND_BYTES,
    maxSeconds: MAX_STICKER_PACK_SOUND_SECONDS,
    maxSizeLabel: '256 KB'
});
const webpChunk = (fourcc, data) => {
    const out = Buffer.alloc(8 + data.length + (data.length & 1));
    out.write(fourcc, 0, 4, 'latin1');
    out.writeUInt32LE(data.length, 4);
    data.copy(out, 8);
    return out;
};
/**
 * Writes the sticker metadata WhatsApp reads from a pack sticker's WebP EXIF (tag 0x5741).
 * The `sound-sha256` entry links the sticker to its sound file in the pack ZIP;
 * without it the apps show the pack without any sound.
 */
export const addStickerPackSoundExif = (webp, meta) => {
    const chunks = [];
    for (let offset = 12; offset + 8 <= webp.length;) {
        const fourcc = webp.toString('latin1', offset, offset + 4);
        const size = webp.readUInt32LE(offset + 4);
        if (offset + 8 + size > webp.length) {
            throw new Boom('sticker is a truncated WebP', { statusCode: 400 });
        }
        chunks.push({ fourcc, data: webp.subarray(offset + 8, offset + 8 + size) });
        offset += 8 + size + (size & 1);
    }
    const json = Buffer.from(JSON.stringify(meta), 'utf8');
    const header = Buffer.alloc(26);
    header.write('MM', 0, 'latin1');
    header.writeUInt16BE(0x002a, 2);
    header.writeUInt32BE(8, 4);
    header.writeUInt16BE(1, 8);
    header.writeUInt16BE(0x5741, 10);
    header.writeUInt16BE(7, 12);
    header.writeUInt32BE(json.length, 14);
    header.writeUInt32BE(26, 18);
    const exif = webpChunk('EXIF', Buffer.concat([header, json]));
    const kept = chunks.filter(chunk => chunk.fourcc !== 'EXIF');
    const vp8x = kept.find(chunk => chunk.fourcc === 'VP8X');
    let body;
    if (vp8x) {
        const flags = Buffer.from(vp8x.data);
        flags[0] = flags[0] | 0x08;
        body = Buffer.concat([
            ...kept.map(chunk => webpChunk(chunk.fourcc, chunk.fourcc === 'VP8X' ? flags : chunk.data)),
            exif
        ]);
    }
    else {
        let width = 512;
        let height = 512;
        const vp8l = kept.find(chunk => chunk.fourcc === 'VP8L');
        const vp8 = kept.find(chunk => chunk.fourcc === 'VP8 ');
        if (vp8l?.data[0] === 0x2f) {
            const bits = vp8l.data.readUInt32LE(1);
            width = (bits & 0x3fff) + 1;
            height = ((bits >> 14) & 0x3fff) + 1;
        }
        else if (vp8 && vp8.data.length >= 10) {
            width = vp8.data.readUInt16LE(6) & 0x3fff;
            height = vp8.data.readUInt16LE(8) & 0x3fff;
        }
        const extended = Buffer.alloc(10);
        extended[0] = 0x08 | (vp8l ? 0x10 : 0);
        extended.writeUIntLE(width - 1, 4, 3);
        extended.writeUIntLE(height - 1, 7, 3);
        body = Buffer.concat([webpChunk('VP8X', extended), ...kept.map(chunk => webpChunk(chunk.fourcc, chunk.data)), exif]);
    }
    const riff = Buffer.alloc(12);
    riff.write('RIFF', 0, 4, 'latin1');
    riff.writeUInt32LE(4 + body.length, 4);
    riff.write('WEBP', 8, 4, 'latin1');
    return Buffer.concat([riff, body]);
};
