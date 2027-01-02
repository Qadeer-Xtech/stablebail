import type { proto } from 'protococktail';
/** One sticker of a pack you received. */
export type ReceivedStickerPackSticker = {
    /** The image. WebP, unless `isLottie` is set. */
    data: Buffer;
    /** What kind of file `data` is, for example `'image/webp'`. */
    mimetype: string;
    /** The emojis the sticker stands for. */
    emojis: string[];
    /** What the sticker shows, for screen readers. */
    accessibilityLabel?: string;
    /** Whether the sticker moves. */
    isAnimated: boolean;
    /** Whether the sticker is a Lottie animation. Such a sticker can't be sent in a pack of your own. */
    isLottie: boolean;
};
/** A sticker pack you received, unpacked. */
export type ReceivedStickerPack = {
    /** The ID of the pack. */
    packId?: string;
    /** The pack's name. */
    name: string;
    /** Who made the pack. */
    publisher: string;
    /** The pack's description. */
    description?: string;
    /** The pack's tray icon, if the archive has it. */
    cover?: Buffer;
    /** The stickers, in the order of the pack. */
    stickers: ReceivedStickerPackSticker[];
};
/**
 * Unpacks a sticker pack you received. Everything stays in memory, and the limits are those of WhatsApp Web:
 * 60 stickers of at most 1 MB each.
 *
 * @param archive - the file of the message, from `downloadMediaMessage()`
 * @param message - the `stickerPackMessage`
 * @returns the pack. To send it as `stickerPack`, it has to meet the rules for a pack of your own
 * @throws `Boom` 400 if the archive can't be unpacked, holds no stickers or is over a limit
 * @example
 * ```ts
 * const content = normalizeMessageContent(msg.message)
 * if (content?.stickerPackMessage) {
 * 	const archive = await sock.downloadMediaMessage(msg, 'buffer', {})
 * 	const pack = await readStickerPack(archive, content.stickerPackMessage)
 * 	console.log(pack.name, pack.stickers.length)
 * }
 * ```
 */
export declare const readStickerPack: (archive: Buffer, message: proto.Message.IStickerPackMessage) => Promise<ReceivedStickerPack>;
