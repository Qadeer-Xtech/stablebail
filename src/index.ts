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
import makeWASocket from './Socket/index'

export { proto } from 'protococktail'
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
	sendStatusMentionImpl
} from './Socket/messages-send'
export type {
	ChatThemeColorOptions,
	ChatWallpaperDeps,
	ChatWallpaperMedia,
	ChatWallpaperUploadDeps,
	StatusMentionDeps
} from './Socket/messages-send'
export * from './Store/make-in-memory-store'
export default makeWASocket
