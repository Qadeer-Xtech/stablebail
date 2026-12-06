import { jest } from '@jest/globals'
import * as protobuf from 'protobufjs'
import { proto } from '../../../WAProto/index.js'
import {
	buildChatThemeColorSetting,
	buildChatWallpaperSetting,
	parseArgbHex,
	resolveChatThemeSetting,
	setChatWallpaperFromImageImpl,
	setChatWallpaperImpl,
	type ChatWallpaperMedia
} from '../../Socket/messages-send'

const media: ChatWallpaperMedia = {
	directPath: '/v/t62.7118-24/123456789_987654321_n.enc',
	mediaKey: Buffer.from('media-key-bytes'),
	fileEncSha256: Buffer.from('enc-sha-bytes'),
	fileSha256: Buffer.from('sha-bytes')
}

/**
 * An INDEPENDENT copy of the current ChatThemeSetting schema, transcribed
 * from whatsmeow's WAWebProtobufsE2E.proto (the schema WhatsApp's current
 * clients are generated from). Encoding with our WAProto and decoding with
 * this schema — and vice versa — proves the wire shapes agree field by
 * field, including the animatedWallpaper branch (field 14) that older
 * WAProto builds did not know.
 */
const independentRoot = protobuf.parse(`
syntax = "proto3";
package proto;
message Message {
	message ChatDefaultWallpaper {
		optional bool isDoodleEnabled = 1;
	}
	message ChatSolidColorWallpaper {
		optional fixed32 backgroundLightArgb = 1;
		optional fixed32 backgroundDarkArgb = 2;
		optional bool isDoodleEnabled = 3;
		optional fixed32 doodleLightArgb = 4;
		optional fixed32 doodleDarkArgb = 5;
	}
	message ChatStockImageWallpaper {
		optional string stockImageID = 1;
		optional float dimLevel = 2;
	}
	message ChatCustomImageWallpaper {
		optional string directPath = 1;
		optional bytes mediaKey = 2;
		optional bytes fileEncSHA256 = 3;
		optional bytes fileSHA256 = 4;
		optional float dimLevel = 5;
	}
	message ChatAnimatedWallpaper {
		optional string animatedWallpaperID = 1;
		optional float dimLevel = 2;
	}
	message ChatThemeSetting {
		optional int64 settingTimestampMS = 1;
		optional bool clearTheme = 2;
		optional string colorSchemeID = 3;
		oneof wallpaper {
			ChatDefaultWallpaper defaultWallpaper = 10;
			ChatSolidColorWallpaper solidColor = 11;
			ChatStockImageWallpaper stockImage = 12;
			ChatCustomImageWallpaper customImage = 13;
			ChatAnimatedWallpaper animatedWallpaper = 14;
		}
	}
}
`).root
const IndependentChatThemeSetting = independentRoot.lookupType('proto.Message.ChatThemeSetting')

describe('resolveChatThemeSetting', () => {
	it('turns a preset id string into a scheme-only setting — no wallpaper branch is attached', () => {
		// WhatsApp's picker applies a catalog theme by colorSchemeId alone;
		// clients resolve the scheme (bubbles + its background) locally.
		const setting = resolveChatThemeSetting('Emerald@Minimal')
		expect(setting).toEqual({ colorSchemeId: 'Emerald@Minimal' })
		expect(setting).not.toHaveProperty('solidColor')
		expect(setting).not.toHaveProperty('customImage')
		expect(setting).not.toHaveProperty('stockImage')
	})

	it('sends an unknown (non-preset) id as a scheme-only setting too', () => {
		expect(resolveChatThemeSetting('Some-Future-Theme@Minimal')).toEqual({
			colorSchemeId: 'Some-Future-Theme@Minimal'
		})
	})

	it('passes a colorSchemeId object through untouched', () => {
		const setting = { colorSchemeId: 'Pink@Minimal' }
		expect(resolveChatThemeSetting(setting)).toBe(setting)
	})

	it('passes a solidColor object through untouched', () => {
		const setting = {
			solidColor: { backgroundLightArgb: 0xffff0000, backgroundDarkArgb: 0xff880000, isDoodleEnabled: false }
		}
		expect(resolveChatThemeSetting(setting)).toBe(setting)
	})

	it('passes a customImage (wallpaper) object through instead of replacing it with a default theme', () => {
		const setting = { customImage: { ...media } }
		expect(resolveChatThemeSetting(setting)).toBe(setting)
	})

	it('passes stockImage and animatedWallpaper objects through untouched', () => {
		const stock = { stockImage: { stockImageId: 'catalog-id', dimLevel: 0 } }
		expect(resolveChatThemeSetting(stock)).toBe(stock)
		const animated = { animatedWallpaper: { animatedWallpaperId: 'live-id', dimLevel: 0.5 } }
		expect(resolveChatThemeSetting(animated)).toBe(animated)
	})

	it('passes a clearTheme object through untouched', () => {
		const setting = { clearTheme: true }
		expect(resolveChatThemeSetting(setting)).toBe(setting)
	})

	it('passes a scheme + wallpaper override object through untouched', () => {
		const setting = {
			colorSchemeId: 'Red@Minimal',
			stockImage: { stockImageId: 'catalog-id', dimLevel: 0.25 }
		}
		expect(resolveChatThemeSetting(setting)).toBe(setting)
	})

	it('throws for an empty object instead of silently substituting a default theme', () => {
		expect(() => resolveChatThemeSetting({})).toThrow(TypeError)
	})

	it('throws for an empty scheme id', () => {
		expect(() => resolveChatThemeSetting('')).toThrow(TypeError)
		expect(() => resolveChatThemeSetting('   ')).toThrow(TypeError)
	})
})

describe('parseArgbHex', () => {
	it('parses 8-digit ARGB hex strings', () => {
		expect(parseArgbHex('FFFF0000')).toBe(0xffff0000)
		expect(parseArgbHex('#ff00ff00')).toBe(0xff00ff00)
	})

	it('parses 6-digit RGB hex strings with an opaque alpha', () => {
		expect(parseArgbHex('FF0000')).toBe(0xffff0000)
		expect(parseArgbHex('#2196F3')).toBe(0xff2196f3)
	})

	it('passes numbers through as unsigned ARGB', () => {
		expect(parseArgbHex(0xffff0000)).toBe(0xffff0000)
		expect(parseArgbHex(0xff202020)).toBe(0xff202020)
	})

	it('returns undefined for unparsable values', () => {
		expect(parseArgbHex('not-a-color')).toBeUndefined()
		expect(parseArgbHex('')).toBeUndefined()
		expect(parseArgbHex(undefined)).toBeUndefined()
		expect(parseArgbHex(null)).toBeUndefined()
	})
})

describe('buildChatThemeColorSetting', () => {
	it('converts hex strings into the numeric fixed32 schema fields', () => {
		expect(buildChatThemeColorSetting({ colorLight: 'FFFF0000', colorDark: 'FF880000', isDoodleEnabled: false })).toEqual({
			solidColor: { backgroundLightArgb: 0xffff0000, backgroundDarkArgb: 0xff880000, isDoodleEnabled: false }
		})
	})

	it('mirrors a single supplied colour into the other mode', () => {
		expect(buildChatThemeColorSetting({ colorLight: 'FF00FF00' }).solidColor).toEqual({
			backgroundLightArgb: 0xff00ff00,
			backgroundDarkArgb: 0xff00ff00,
			isDoodleEnabled: false
		})
		expect(buildChatThemeColorSetting({ colorDark: 'FF0000FF' }).solidColor).toEqual({
			backgroundLightArgb: 0xff0000ff,
			backgroundDarkArgb: 0xff0000ff,
			isDoodleEnabled: false
		})
	})

	it('throws when no usable colour is supplied instead of inventing one', () => {
		expect(() => buildChatThemeColorSetting()).toThrow(TypeError)
		expect(() => buildChatThemeColorSetting({ colorLight: 'junk' })).toThrow(TypeError)
	})

	it('includes doodle colours only when provided', () => {
		const setting = buildChatThemeColorSetting({
			colorLight: 'FFFFFFFF',
			colorDark: 'FF101010',
			doodleColorLight: '#FFCCE8FF',
			doodleColorDark: 0xff202020,
			isDoodleEnabled: true
		})
		expect(setting.solidColor).toEqual({
			backgroundLightArgb: 0xffffffff,
			backgroundDarkArgb: 0xff101010,
			isDoodleEnabled: true,
			doodleLightArgb: 0xffcce8ff,
			doodleDarkArgb: 0xff202020
		})
		expect(buildChatThemeColorSetting({ colorLight: 'FFFFFFFF' }).solidColor).not.toHaveProperty('doodleLightArgb')
	})

	it('encodes onto the wire as fixed32 fields, not strings', () => {
		const setting = {
			settingTimestampMs: 1700000000000,
			...buildChatThemeColorSetting({ colorLight: 'FFFF0000', colorDark: 'FFFF0000', isDoodleEnabled: false })
		}
		const bytes = Buffer.from(proto.Message.ChatThemeSetting.encode(proto.Message.ChatThemeSetting.fromObject(setting)).finish())
		// the old string schema put the ASCII hex text on the wire — it must be gone
		expect(bytes.includes(Buffer.from('FFFF0000', 'ascii'))).toBe(false)
		const decoded = proto.Message.ChatThemeSetting.toObject(proto.Message.ChatThemeSetting.decode(bytes))
		expect(decoded.solidColor).toEqual({
			backgroundLightArgb: 0xffff0000,
			backgroundDarkArgb: 0xffff0000,
			isDoodleEnabled: false
		})
	})
})

describe('wire cross-check against the independent current schema', () => {
	it('a scheme-only setting round-trips through the independent schema', () => {
		const setting = { settingTimestampMs: 1700000000000, ...resolveChatThemeSetting('Red@Minimal') }
		const bytes = proto.Message.ChatThemeSetting.encode(proto.Message.ChatThemeSetting.fromObject(setting)).finish()
		const decoded = IndependentChatThemeSetting.toObject(IndependentChatThemeSetting.decode(bytes), {
			oneofs: true
		}) as any
		expect(decoded.colorSchemeID).toBe('Red@Minimal')
		expect(decoded.wallpaper).toBeUndefined()
	})

	it('a solidColor setting cross-decodes with identical numeric fields', () => {
		const setting = {
			settingTimestampMs: 1700000000000,
			...buildChatThemeColorSetting({
				colorLight: 'FFFF0000',
				colorDark: 'FF330000',
				doodleColorLight: 'FFCCE8FF',
				isDoodleEnabled: true
			})
		}
		const bytes = proto.Message.ChatThemeSetting.encode(proto.Message.ChatThemeSetting.fromObject(setting)).finish()
		const decoded = IndependentChatThemeSetting.toObject(IndependentChatThemeSetting.decode(bytes), {
			oneofs: true
		}) as any
		expect(decoded.wallpaper).toBe('solidColor')
		// (the independent schema's toObject also emits "_" oneof markers for
		// its proto3-optional fields — compare the real fields one by one)
		expect(decoded.solidColor.backgroundLightArgb).toBe(0xffff0000)
		expect(decoded.solidColor.backgroundDarkArgb).toBe(0xff330000)
		expect(decoded.solidColor.isDoodleEnabled).toBe(true)
		expect(decoded.solidColor.doodleLightArgb).toBe(0xffcce8ff)
		expect(decoded.solidColor.doodleDarkArgb).toBeUndefined()
	})

	it('a customImage setting cross-decodes with dimLevel on field 13/5', () => {
		const setting = { settingTimestampMs: 1700000000000, ...buildChatWallpaperSetting(media) }
		const bytes = proto.Message.ChatThemeSetting.encode(proto.Message.ChatThemeSetting.fromObject(setting)).finish()
		const decoded = IndependentChatThemeSetting.toObject(IndependentChatThemeSetting.decode(bytes), {
			oneofs: true
		}) as any
		expect(decoded.wallpaper).toBe('customImage')
		expect(decoded.customImage.directPath).toBe(media.directPath)
		expect(Buffer.from(decoded.customImage.mediaKey)).toEqual(media.mediaKey)
		expect(decoded.customImage.dimLevel).toBe(0)
	})

	it('an animatedWallpaper setting (field 14) encodes with WAProto and decodes with the independent schema', () => {
		const setting = {
			settingTimestampMs: 1700000000000,
			animatedWallpaper: { animatedWallpaperId: 'live-catalog-id', dimLevel: 0.25 }
		}
		const bytes = proto.Message.ChatThemeSetting.encode(proto.Message.ChatThemeSetting.fromObject(setting)).finish()
		const decoded = IndependentChatThemeSetting.toObject(IndependentChatThemeSetting.decode(bytes), {
			oneofs: true
		}) as any
		expect(decoded.wallpaper).toBe('animatedWallpaper')
		expect(decoded.animatedWallpaper.animatedWallpaperID).toBe('live-catalog-id')
		expect(decoded.animatedWallpaper.dimLevel).toBeCloseTo(0.25)
	})

	it('an animatedWallpaper setting encoded by the independent schema decodes with WAProto', () => {
		const bytes = IndependentChatThemeSetting.encode(
			IndependentChatThemeSetting.fromObject({
				settingTimestampMS: 1700000000000,
				animatedWallpaper: { animatedWallpaperID: 'live-catalog-id', dimLevel: 0.5 }
			})
		).finish()
		const decoded = proto.Message.ChatThemeSetting.toObject(proto.Message.ChatThemeSetting.decode(bytes), {
			oneofs: true
		}) as any
		expect(decoded.wallpaper).toBe('animatedWallpaper')
		expect(decoded.animatedWallpaper.animatedWallpaperId).toBe('live-catalog-id')
		expect(decoded.animatedWallpaper.dimLevel).toBeCloseTo(0.5)
	})

	it('a stockImage setting (field 12) cross-decodes', () => {
		const setting = { settingTimestampMs: 1700000000000, stockImage: { stockImageId: 'catalog-id', dimLevel: 0 } }
		const bytes = proto.Message.ChatThemeSetting.encode(proto.Message.ChatThemeSetting.fromObject(setting)).finish()
		const decoded = IndependentChatThemeSetting.toObject(IndependentChatThemeSetting.decode(bytes), {
			oneofs: true
		}) as any
		expect(decoded.wallpaper).toBe('stockImage')
		expect(decoded.stockImage.stockImageID).toBe('catalog-id')
	})
})

describe('buildChatWallpaperSetting', () => {
	it('builds the customImage branch with the exact media fields and dimLevel 0', () => {
		expect(buildChatWallpaperSetting(media)).toEqual({
			customImage: {
				directPath: media.directPath,
				mediaKey: media.mediaKey,
				fileEncSha256: media.fileEncSha256,
				fileSha256: media.fileSha256,
				dimLevel: 0
			}
		})
	})

	it('keeps an explicitly provided dimLevel', () => {
		expect(buildChatWallpaperSetting({ ...media, dimLevel: 0.4 }).customImage!.dimLevel).toBe(0.4)
	})
})

describe('setChatWallpaperImpl', () => {
	it('relays a CHAT_THEME_SETTING protocol message with the customImage branch populated', async () => {
		const relayMessage = jest.fn(async (_jid: string, _message: any, _options: any) => 'MSGID123')
		const before = Date.now()

		const result = await setChatWallpaperImpl({ relayMessage }, '12345@g.us', media)

		expect(result).toBe('MSGID123')
		expect(relayMessage).toHaveBeenCalledTimes(1)

		const [jid, message, options] = relayMessage.mock.calls[0]!
		expect(jid).toBe('12345@g.us')
		expect(message.protocolMessage!.type).toBe(proto.Message.ProtocolMessage.Type.CHAT_THEME_SETTING)

		const setting = message.protocolMessage!.chatThemeSetting!
		expect(setting.customImage).toEqual({
			directPath: media.directPath,
			mediaKey: media.mediaKey,
			fileEncSha256: media.fileEncSha256,
			fileSha256: media.fileSha256,
			dimLevel: 0
		})
		expect(setting.colorSchemeId).toBeUndefined()
		expect(setting.solidColor).toBeUndefined()
		expect(Number(setting.settingTimestampMs)).toBeGreaterThanOrEqual(before)
		expect(Number(setting.settingTimestampMs)).toBeLessThanOrEqual(Date.now())

		expect(options.additionalAttributes).toEqual({ type: 'media' })
	})

	it('merges caller relay options without dropping the media attribute', async () => {
		const relayMessage = jest.fn(async (_jid: string, _message: any, _options: any) => 'MSGID124')

		await setChatWallpaperImpl({ relayMessage }, '12345@s.whatsapp.net', media, {
			messageId: 'FIXEDID',
			additionalAttributes: { custom: 'x' }
		} as any)

		const [, , options] = relayMessage.mock.calls[0]!
		expect(options.messageId).toBe('FIXEDID')
		expect(options.additionalAttributes).toEqual({ type: 'media', custom: 'x' })
	})
})

describe('setChatWallpaperFromImageImpl', () => {
	it('uploads the image as chat-wallpaper media first, then relays the returned reference', async () => {
		const image = Buffer.from('fake-jpeg-bytes')
		const uploaded: ChatWallpaperMedia = {
			directPath: '/mms/chat-wallpaper-image/123_456_n.enc',
			mediaKey: Buffer.from('wallpaper-media-key'),
			fileEncSha256: Buffer.from('wallpaper-enc-sha'),
			fileSha256: Buffer.from('wallpaper-sha')
		}
		const uploadWallpaperImage = jest.fn(async (_image: any) => uploaded)
		const relayMessage = jest.fn(async (_jid: string, _message: any, _options: any) => 'MSGID125')

		const result = await setChatWallpaperFromImageImpl({ relayMessage, uploadWallpaperImage }, '12345@g.us', image)

		expect(result).toBe('MSGID125')
		expect(uploadWallpaperImage).toHaveBeenCalledTimes(1)
		expect(uploadWallpaperImage).toHaveBeenCalledWith(image)

		const [jid, message] = relayMessage.mock.calls[0]!
		expect(jid).toBe('12345@g.us')
		expect(message.protocolMessage!.type).toBe(proto.Message.ProtocolMessage.Type.CHAT_THEME_SETTING)
		expect(message.protocolMessage!.chatThemeSetting!.customImage).toEqual({
			directPath: uploaded.directPath,
			mediaKey: uploaded.mediaKey,
			fileEncSha256: uploaded.fileEncSha256,
			fileSha256: uploaded.fileSha256,
			dimLevel: 0
		})
	})

	it('passes an explicit dimLevel through to the customImage branch', async () => {
		const uploaded: ChatWallpaperMedia = {
			directPath: '/mms/chat-wallpaper-image/123_456_n.enc',
			mediaKey: Buffer.from('k'),
			fileEncSha256: Buffer.from('e'),
			fileSha256: Buffer.from('s')
		}
		const relayMessage = jest.fn(async (_jid: string, _message: any, _options: any) => 'MSGID126')

		await setChatWallpaperFromImageImpl(
			{ relayMessage, uploadWallpaperImage: async () => uploaded },
			'12345@g.us',
			Buffer.from('x'),
			{ dimLevel: 0.25 }
		)

		const [, message] = relayMessage.mock.calls[0]!
		expect(message.protocolMessage!.chatThemeSetting!.customImage!.dimLevel).toBe(0.25)
	})
})
