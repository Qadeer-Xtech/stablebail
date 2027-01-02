import type { WAMediaUpload, WAMessageContent } from '../Types/index.js';
/** WA Web never attaches a sound in channels, statuses or bot chats (WAWebSoundStickerUtils.canCarryStickerAudio) */
export declare const canCarryStickerSound: (jid: string | undefined) => boolean;
/** Reads a sticker's sound and checks the limits past which WhatsApp Web would drop it */
export declare const readStickerSound: (sound: WAMediaUpload, opts?: RequestInit) => Promise<{
    audio: Buffer<ArrayBuffer>;
    mimetype: string;
    seconds: number;
}>;
/** Wraps a sticker that has a sound in `audioStickerMessage`, as WAWebE2EProtoGenerator does */
export declare const wrapSoundSticker: (content: WAMessageContent) => WAMessageContent;
/** A pack sticker's sound is at most 256 KB */
export declare const MAX_STICKER_PACK_SOUND_BYTES: number;
/** A pack sticker's sound is at most 10 seconds */
export declare const MAX_STICKER_PACK_SOUND_SECONDS: number;
/** Reads a pack sticker's sound (Ogg Opus or MP4/M4A only, tighter pack limits) */
export declare const readStickerPackSound: (sound: WAMediaUpload, opts?: RequestInit) => Promise<{
    audio: Buffer;
    mimetype: string;
    seconds: number;
}>;
/** Writes pack sticker metadata (incl. `sound-sha256`) into the WebP EXIF chunk */
export declare const addStickerPackSoundExif: (webp: Buffer, meta: Record<string, unknown>) => Buffer;
