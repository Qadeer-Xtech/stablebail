import makeWASocket from './Socket/index'

export * from '../WAProto/index.js'
export * from './Utils/index'
export * from './Types/index'
export * from './Defaults/index'
export * from './WABinary/index'
export * from './WAM/index'
export * from './WAUSync/index'

export type WASocket = ReturnType<typeof makeWASocket>
export { makeWASocket }
export {
	CHAT_THEMES,
	resolveChatThemeSetting,
	parseArgbHex,
	buildChatThemeColorSetting,
	buildChatWallpaperSetting,
	setChatWallpaperImpl,
	setChatWallpaperFromImageImpl,
	type ChatThemeColorOptions,
	type ChatWallpaperMedia,
	type ChatWallpaperDeps,
	type ChatWallpaperUploadDeps
} from './Socket/messages-send'
export default makeWASocket

export * from './Store/make-in-memory-store'