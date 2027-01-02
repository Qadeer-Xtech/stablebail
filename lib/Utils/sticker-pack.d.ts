import type { proto } from 'protococktail';
import type { MessageContentGenerationOptions, StickerPackOptions } from '../Types/index.js';
/** WA Web: WAWebStickerPackLimits.MAX_STICKERS_PER_PACK */
export declare const MAX_STICKERS_PER_PACK = 60;
/** WA Web drops a pack with more emojis than this (3 per sticker) */
export declare const MAX_STICKER_PACK_EMOJIS: number;
/** largest file WA Web unpacks from the pack's ZIP */
export declare const MAX_STICKER_PACK_ENTRY_BYTES: number;
export declare const MAX_STICKER_PACK_ARCHIVE_BYTES: number;
export declare const MAX_STICKER_PACK_UNPACKED_BYTES: number;
/** largest non-WebP image read to convert into a sticker or the tray icon */
export declare const MAX_STICKER_PACK_SOURCE_BYTES: number;
export declare const isWebp: (buffer: Buffer) => boolean;
/**
 * Builds a ZIP with every entry stored (not deflated): WebP and PNG are already compressed.
 * No ZIP64, no data descriptors, no encryption flag, unique entry names.
 */
export declare const buildStoredZip: (entries: {
    name: string;
    data: Buffer;
}[]) => Buffer;
/** Validates pack options before any read or upload. Throws Boom 400. */
export declare const validateStickerPackOptions: (pack: StickerPackOptions, jid?: string) => void;
/** Zips, encrypts and uploads a sticker pack, and returns the `stickerPackMessage` that points at it. */
export declare const prepareStickerPackMessage: (pack: StickerPackOptions, options: MessageContentGenerationOptions) => Promise<proto.Message.IStickerPackMessage>;
