import makeWASocket from './Socket/index.js';
export * from '../WAProto/index.js';
export * from './Utils/index.js';
export * from './Types/index.js';
export * from './Defaults/index.js';
export * from './WABinary/index.js';
export * from './WAM/index.js';
export * from './WAUSync/index.js';
export type WASocket = ReturnType<typeof makeWASocket>;
export { makeWASocket };
export { CHAT_THEMES, resolveChatThemeSetting, parseArgbHex, buildChatThemeColorSetting, buildChatWallpaperSetting, setChatWallpaperImpl, setChatWallpaperFromImageImpl, type ChatThemeColorOptions, type ChatWallpaperMedia, type ChatWallpaperDeps, type ChatWallpaperUploadDeps } from './Socket/messages-send.js';
export default makeWASocket;
export * from './Store/make-in-memory-store.js';
//# sourceMappingURL=index.d.ts.map