/**
 * Baileys is a TypeScript library for the WhatsApp Web API.
 *
 * - Documentation: https://baileys.wiki
 * - Self-hosting checklist: https://baileys.wiki/production
 * - Project status and maintainers: https://baileys.wiki/status
 * - WhatsApp Web protobuf and MEX browser: https://sentinel.polymorfa.com
 *
 * @packageDocumentation
 */
import makeWASocket from './Socket/index.js';
export { proto } from 'protococktail';
export * from './Utils/index.js';
export * from './Types/index.js';
export * from './Defaults/index.js';
export * from './WABinary/index.js';
export * from './WAM/index.js';
export * from './WAUSync/index.js';
export type WASocket = ReturnType<typeof makeWASocket>;
export { makeWASocket };
export { CHAT_THEMES, resolveChatThemeSetting, parseArgbHex, buildChatThemeColorSetting, buildChatWallpaperSetting, setChatWallpaperImpl, setChatWallpaperFromImageImpl, sendStatusMentionImpl } from './Socket/messages-send.js';
export type { ChatThemeColorOptions, ChatWallpaperDeps, ChatWallpaperMedia, ChatWallpaperUploadDeps, StatusMentionDeps } from './Socket/messages-send.js';
export * from './Store/make-in-memory-store.js';
export default makeWASocket;
