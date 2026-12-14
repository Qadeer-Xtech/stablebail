<div align="center">

<a href="https://www.npmjs.com/package/@qadeer-xtech/stablebail">
  <img src="https://capsule-render.vercel.app/api?type=waving&color=0:080B18,45:172554,100:0891B2&height=230&section=header&text=STABLEBAIL&fontSize=65&fontColor=FFFFFF&fontAlignY=38&animation=fadeIn&desc=POWERED%20BY%20TEAM%20QADEER&descSize=17&descAlignY=59&descColor=BAE6FD" width="100%" alt="StableBail - Powered by Team Qadeer"/>
</a>

<br/>

<img src="https://readme-typing-svg.demolab.com?font=JetBrains+Mono&weight=600&size=16&duration=2800&pause=900&color=38BDF8&center=true&vCenter=true&width=650&lines=WhatsApp+Web+API+Library;Enhanced+Baileys+Architecture;Built+for+Developers;Engineered+by+Team+Qadeer" alt="Typing animation"/>

<br/>

### A powerful WhatsApp Web API library.

StableBail powers **QADEER AI MINI**, the free multi-device WhatsApp bot by **Team Qadeer** — pair free at https://qadeer.devs.li · QADEER API: https://qadeer-ai-api.vercel.app

**Built on Baileys. Enhanced with powerful fixes, smarter media handling, advanced newsletter support, and additional WhatsApp features.**

<br/>

<a href="https://github.com/Qadeer-Xtech/stablebail">
  <img src="https://img.shields.io/badge/VIEW%20SOURCE-GITHUB-181717?style=for-the-badge&logo=github&logoColor=white" alt="GitHub source"/>
</a>

<br/><br/>

<a href="https://www.npmjs.com/package/@qadeer-xtech/stablebail">
  <img src="https://img.shields.io/npm/v/@qadeer-xtech/stablebail?style=for-the-badge&logo=npm&logoColor=white&label=VERSION" alt="npm version"/>
</a>
<a href="https://www.npmjs.com/package/@qadeer-xtech/stablebail">
  <img src="https://img.shields.io/npm/dt/@qadeer-xtech/stablebail?style=for-the-badge&logo=npm&logoColor=white&label=TOTAL%20DOWNLOADS" alt="Total npm downloads"/>
</a>
<a href="https://www.npmjs.com/package/@qadeer-xtech/stablebail">
  <img src="https://img.shields.io/npm/dw/@qadeer-xtech/stablebail?style=for-the-badge&logo=npm&logoColor=white&label=WEEKLY%20DOWNLOADS" alt="Weekly npm downloads"/>
</a>

<br/>

<a href="https://github.com/Qadeer-Xtech/stablebail/stargazers">
  <img src="https://img.shields.io/github/stars/Qadeer-Xtech/stablebail?style=flat-square&color=38BDF8&logo=github&label=STARS" alt="GitHub stars"/>
</a>
<a href="https://github.com/Qadeer-Xtech/stablebail/actions/workflows/ci.yml">
  <img src="https://github.com/Qadeer-Xtech/stablebail/actions/workflows/ci.yml/badge.svg" alt="CI status"/>
</a>
<a href="https://github.com/Qadeer-Xtech/stablebail/blob/main/LICENSE">
  <img src="https://img.shields.io/github/license/Qadeer-Xtech/stablebail?style=flat-square&color=22C55E" alt="License"/>
</a>
<a href="https://nodejs.org/">
  <img src="https://img.shields.io/badge/Node.js-20.x-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js"/>
</a>

<br/><br/>

**Based on `@whiskeysockets/baileys 7.0.0-rc14` · MIT License**

Current release: **v1.5.0** · Full test suite: **478/478 passing**

</div>

---

## Browser identity setup (in your `index.js`)

The `browser` option in `makeWASocket` decides how your bot appears to
WhatsApp. It changes what WhatsApp sends your bot, so pick carefully —
nothing else in your bot code changes, and your existing session keeps
working; the identity simply applies on the next connect.

**1. Ubuntu / web identity** — the bot looks like a browser on Ubuntu.

```js
browser: Browsers.ubuntu('Chrome')
```

- **Who it is for:** simple bots — commands, groups, chats — that do
  not need phone-class media.
- **How it behaves:** pairing works the normal way and channel
  (newsletter) data arrives as plain JSON. But WhatsApp treats
  browsers as web companions: **view-once photos/videos can arrive as
  empty stubs** with no media inside. If your bot needs view-once,
  use setup 2 or 3.

**2. Android phone identity** — the bot presents itself as an Android
phone.

```js
browser: Browsers.androidPhone('Chrome')
```

- **Who it is for:** bots that need full media, above all view-once.
- **What changes in the bot after this setup:** WhatsApp treats the
  bot as a phone-class device, so **view-once media actually arrives**
  instead of empty stubs. One side effect: on Android sessions,
  channel data can arrive in a compact **binary format** instead of
  JSON — StableBail decodes that format fully, so your channel
  features (name, followers, description, picture) keep working.

**3. Dynamic identity (recommended)** — pair easily, run as Android.

```js
const getBrowserIdentity = (registered) =>
	registered ? Browsers.androidPhone('Chrome') : Browsers.macOS('Safari')

// inside makeWASocket:
browser: getBrowserIdentity(state.creds.registered)
```

- **Who it is for:** most bots — this is the setup we recommend.
- **How it works:** while the session is fresh (not yet registered),
  the Safari/Mac identity pairs the fastest and most reliably. As
  soon as the session is registered, the identity switches to the
  Android phone identity by itself on the next connect — **no
  re-pairing, no code change** — and the bot gets the full Android
  behaviour from setup 2, including view-once media.

**In short:** Ubuntu = simple web bot, no view-once. Android =
phone-class bot, view-once works. Dynamic = easy pairing first,
Android powers after — the best of both.

## View-once — the fix, and the bot code for it

**The problem:** on browser/web identities, WhatsApp delivers
view-once photos and videos to companion devices as *empty stubs* —
the message arrives, but there is no media inside it. No bot code can
recover media that never arrived.

**The fix in StableBail:** when the bot runs on the Android phone
identity, StableBail presents a real Android device in the connection
user-agent (device = `Android`, not `Desktop`). WhatsApp then treats
the bot as a phone-class device and delivers view-once media
normally — it works out of the box, nothing to configure in the
library.

**The code you add in your bot (`index.js`):** just run the bot on
the Android identity — or use the dynamic setup so pairing stays
easy and Android takes over right after:

```js
const {
	default: makeWASocket,
	Browsers,
	useMultiFileAuthState
} = require('@whiskeysockets/baileys')

const getBrowserIdentity = (registered) =>
	registered ? Browsers.androidPhone('Chrome') : Browsers.macOS('Safari')

const { state, saveCreds } = await useMultiFileAuthState('auth')

const sock = makeWASocket({
	auth: state,
	browser: getBrowserIdentity(state.creds.registered)
})
```

That is all. Pair once (Safari identity), and from the next connect
onward the bot runs as Android and view-once media arrives — your
view-once commands can then download the quoted message as usual.

**The fanout case:** if WhatsApp answers with a
`view_once_unavailable_fanout` stub, the library surfaces it to your
app with a `view_once_unavailable` marker and answers with a retry
request to the sender's device, instead of a placeholder resend that
can never restore the media. View-once v1, v2 and v2-extension
messages are all unwrapped on receive.

```js
// Send a view-once photo
await sock.sendMessage(jid, {
    image: { url: 'https://example.com/pic.jpg' },
    viewOnce: true
})

// Read one that arrived — the media sits under viewOnceMessage / viewOnceMessageV2
const inner = m.message?.viewOnceMessage?.message
    ?? m.message?.viewOnceMessageV2?.message
    ?? m.message?.viewOnceMessageV2Extension?.message
```

## Why StableBail instead of stock Baileys?

Same API — StableBail is Baileys 7.0.0-rc14 plus reviewed fixes that
upstream has not released yet:

| Area | Stock rc14 | StableBail |
|---|---|---|
| Media reupload on 403/404/410 | broken | fixed (1.0.3) |
| Stream drops ~50 min (status ack) | broken | fixed (1.0.7) |
| Pairing code 515 failures | broken | fixed (1.0.7) |
| creds.json corruption on crash | possible | atomic writes (1.0.7) |
| Channel (newsletter) media | often invisible | fixed paths (1.0.2 + 1.0.7) |
| Status mentions | not available | `sendStatusMention` (1.0.5) |
| Retry double-encryption | present | fixed (1.0.7) |
| View-once on Android companions | unavailable stubs | works out of the box (1.0.12) |
| Ban / number status checker | not available | `checkStatusWA` (1.0.12) |
| Chat themes & wallpaper | not available | `setChatTheme` / `setChatThemeColor` (1.2.0, wallpaper 1.3.1) |
| Interrupted media downloads | restart from zero | resumable — continues from the break point (1.3.0) |
| Offline catch-up after reconnect | stalls past ~100 messages | drains properly (1.3.2) |
| Custom pairing codes | random only | your own 8-character code (1.3.0) |

Full per-version list: [CHANGELOG.md](CHANGELOG.md) · Plans: [ROADMAP.md](ROADMAP.md) · Runnable samples: [examples/](examples/)

## Switching from official Baileys (1 minute)

Change only the dependency line — your code stays the same:

```json
"@whiskeysockets/baileys": "npm:@qadeer-xtech/stablebail@latest"
```

Designed for developers who need a familiar Baileys-compatible API with extra functionality and a smoother development experience.

## TypeScript source

The full TypeScript source of this package is in
[`src/`](src/). It is **build-verified**: compiling it with the
included tsconfig reproduces the shipped `lib/` JavaScript
exactly — what you read here is what runs. (The published
tarball omits the build's sourcemap files, and a few type
declarations were completed so the types match the shipped JS.)

## 📦 Installation

```bash
npm install @qadeer-xtech/stablebail
```

## Use as Official Baileys Replacement

To use StableBail without changing your existing import paths, add this alias to your "package.json":

```json
{
  "dependencies": {
    "@whiskeysockets/baileys": "npm:@qadeer-xtech/stablebail@latest"
  }
}
```

This allows existing Baileys-based projects to use StableBail while keeping their original package imports.

## ✅ Recommended Settings for Bot Projects

For a smooth, error-free install, use these exact settings in your bot's "package.json":

```json
{
  "dependencies": {
    "@whiskeysockets/baileys": "npm:@qadeer-xtech/stablebail@latest",
    "sharp": "0.35.5",
    "wa-sticker-formatter": "4.4.4"
  },
  "overrides": {
    "sharp": "$sharp"
  },
  "engines": {
    "node": "20.x"
  }
}
```

## ✨ Key Features

- Baileys-Compatible API — Familiar socket methods and existing Baileys workflow.
- Newsletter Enhancements — Improved channel messaging, media uploads, subscriptions, and metadata fetching.
- Media Stream Fixes — Improved download error handling, media retries, and expired-link recovery.
- Windows Hybrid Support — Updated device identification for modern WhatsApp connections.
- LID Compatibility — Improved "onWhatsApp" support for LID-based addresses.
- Status Mentions — Mention contacts and groups in WhatsApp status updates.
- CSToken / NCT Support — Additional token handling for LID-addressed messaging.
- Connection Banner — Optional branded startup banner.
- Improved Stability — Additional fixes for connection handling and media operations.
- Chat Themes & Wallpaper — Set official WhatsApp chat themes (preset schemes or your own solid colour) and chat wallpapers (1.2.0 / 1.3.1).
- Resumable Downloads — An interrupted media download resumes from the exact break point instead of starting over (1.3.0).
- Custom Pairing Codes — Link a number with your own 8-character pairing code (1.3.0).
- Stealth Device Targeting — Choose exactly which devices a 1-to-1 message is delivered to (1.2.0).
- Offline Catch-up Fix — Queued messages drain properly after a reconnect (1.3.2).

## 🔧 What's Included

### 1. Newsletter / Channel Support

Extended newsletter functionality with improved message fetching, media handling, and channel metadata support.

Available methods:

24 methods in total:

| Method | Description |
| --- | --- |
| "newsletterFromUrl" | Fetch channel information from an invite link |
| "newsletterSubscribed" | Get subscribed channels |
| "newsletterFetchAllSubscribe" | Fetch all subscribed channels |
| "newsletterFetchMessages" | Retrieve channel messages |
| "newsletterFetchUpdates" | Fetch views and reactions |
| "newsletterReactionMode" | Change channel reaction settings |
| "newsletterFollow" | Follow a channel |
| "newsletterUnfollow" | Unfollow a channel |
| "newsletterReactMessage" | React to channel messages |
| "newsletterCreate" | Create a channel |
| "newsletterUpdate" | Update a channel |
| "newsletterMetadata" | Fetch channel metadata |
| "newsletterSubscribers" | Fetch channel subscribers |
| "newsletterMute" / "newsletterUnmute" | Mute / unmute a channel |
| "newsletterUpdateName" | Change channel name |
| "newsletterUpdateDescription" | Change channel description |
| "newsletterUpdatePicture" / "newsletterRemovePicture" | Set / remove channel picture |
| "subscribeNewsletterUpdates" | Subscribe to channel updates |
| "newsletterAdminCount" | Count channel admins |
| "newsletterChangeOwner" | Transfer channel ownership |
| "newsletterDemote" | Demote a channel admin |
| "newsletterDelete" | Delete a channel |

Additional improvements:

- Dedicated newsletter media upload handling.
- Improved channel message decoding.
- Better thumbnail handling.
- Protection against missing channel profile pictures.
- Support for legacy message-fetching arguments.

### 2. Media Streaming Improvements

Enhanced media download and retry handling.

- Proper stream error propagation.
- Prevents downloads from remaining stuck after stream failures.
- Improved recovery for expired media links.
- Handles CDN "403", "404", and "410" responses.
- Improved phone-based media reupload handling.
- Automatically converts Base64 media keys into usable byte data when required.

### 3. Connection & Device Compatibility

- Updated Windows device identification using "WIN_HYBRID".
- Updated default WhatsApp Web version configuration.
- Improved LID address handling in "onWhatsApp".
- Returns LID information alongside standard WhatsApp lookup results when available.

Example response:

```js
{
  jid,
  exists,
  lid
}
```

### 4. Status Mentions

StableBail includes "sendStatusMention" for mentioning contacts or groups in WhatsApp status updates.

Mention individual contacts:

```js
await sock.sendStatusMention(
    [
        '923001234567@s.whatsapp.net',
        '923009876543@s.whatsapp.net'
    ],
    {
        text: 'Eid Mubarak! 🌙'
    }
)
```

Mention a group:

```js
await sock.sendStatusMention(
    ['120363000000000000@g.us'],
    {
        image: {
            url: 'https://example.com/pic.jpg'
        },
        caption: 'Team Qadeer'
    },
    {
        delayMs: 1500
    }
)
```

"delayMs" controls the delay between mention operations. Its default value is "1500" milliseconds.

### 5. CSToken / NCT Support

Additional support for WhatsApp's NCT and contact token handling.

- Collects NCT salt through history and app-state synchronization.
- Stores available NCT salt in authentication credentials.
- Supports regular-high synchronization when history synchronization is disabled.
- Computes CSToken using HMAC-SHA256 when a required token is unavailable.
- Prioritizes existing TCToken data when available.
- Adds additional token handling for LID-addressed messaging.

The library also exposes existing reach-out timelock information through:

```js
sock.fetchAccountReachoutTimelock
```

And the connection update event can provide "reachoutTimeLock" information.

### 6. Custom Connection Banner

StableBail includes an optional branded connection banner.

```
╭───────────────────────────╮
│      ✦ Q A D E E R ✦      │
│ stablebail • Qadeer-Xtech │
╰───────────────────────────╯
```

The banner is displayed once when the connection opens.

To disable it:

```js
const sock = makeWASocket({
    auth: state,
    printQRInTerminal: true,
    banner: false
})
```

### 7. Buttons & Lists (new in 1.1.3)

Buttons and lists are built into the library — no extra helper
files or packages. Just pass `buttons` to `sendMessage`:

```js
await sock.sendMessage(jid, {
    text: 'Choose an option',
    footer: 'Powered by Team Qadeer',
    buttons: [
        { type: 'reply', displayText: 'Yes', id: 'yes' },
        { type: 'url', displayText: 'Website', url: 'https://example.com' },
        { type: 'call', displayText: 'Call us', phoneNumber: '+923001234567' },
        { type: 'copy', displayText: 'Copy code', copyCode: 'PROMO10' },
        {
            type: 'list',
            title: 'Open menu',
            sections: [
                {
                    title: 'Main',
                    rows: [{ title: 'First item', description: 'Details', id: 'item_1' }]
                }
            ]
        }
    ]
})
```

Also supported: image/video/document headers, carousels
(`carousel: { cards: [...] }`), legacy buttons (`legacyButtons`),
reminder buttons, and raw native-flow passthrough.

**New in 1.3.0:** more button kinds — Flow, Catalog, Review & Pay,
Review Order, Order Details, Payment Status and Transaction
Details — plus button icons and a merchant URL. Older kinds send
exactly the same bytes as before.

### 8. Chat Themes & Wallpaper (new in 1.2.0 / 1.3.1)

Set the official WhatsApp chat theme for any chat or group — preset
colour schemes or your own solid colour — using WhatsApp's own
`CHAT_THEME_SETTING` protocol message:

```js
const { CHAT_THEMES } = require('@qadeer-xtech/stablebail')

// Preset themes: 'Default-Blue@Minimal', 'Emerald@Minimal', 'Pink@Minimal',
// 'Red@Minimal', 'Royal-Blue@Minimal', 'Tyrian-Purple@Minimal', 'WhatsApp-Green@Minimal', ...
await sock.setChatTheme(jid, 'Emerald@Minimal')

// ...or through sendMessage
await sock.sendMessage(jid, { chatTheme: 'Pink@Minimal' })

// Custom solid colour (ARGB hex strings), with optional doodle background
await sock.setChatThemeColor(jid, { colorLight: 'FFFF0000', colorDark: 'FF7A0000', isDoodleEnabled: true })
```

Chat wallpaper from an image is supported too (1.3.1), with the
theme/wallpaper helpers exported for your own code
(`setChatWallpaperFromImageImpl`, `buildChatWallpaperSetting`,
`parseArgbHex`). The image must go through WhatsApp's dedicated
chat-wallpaper media route first — a reference borrowed from a
normal chat image is silently ignored by receiving clients.

### 9. Stealth Device Targeting (new in 1.2.0)

Control exactly **which devices** a direct message is delivered to.
Pass these options to `relayMessage` (1-to-1 chats only — not groups
or status):

```js
// participant (no count): recipient-only — skips your own linked devices
await sock.relayMessage(jid, message, { participant: { jid } })

// isSecret: only the recipient's primary phone — no web/desktop companions
await sock.relayMessage(jid, message, { isSecret: true })

// protected: everywhere EXCEPT the recipient's linked/companion devices
await sock.relayMessage(jid, message, { protected: true })

// me: only your own devices
await sock.relayMessage(jid, message, { me: true })
```

## 🚀 Basic Usage

```js
const makeWASocket =
    require('@qadeer-xtech/stablebail').default

const {
    useMultiFileAuthState,
    DisconnectReason
} = require('@qadeer-xtech/stablebail')

async function startBot {
    const { state, saveCreds } =
        await useMultiFileAuthState('auth_info')

    const sock = makeWASocket({
        auth: state,
        printQRInTerminal: true
    })

    sock.ev.on('creds.update', saveCreds)

    return sock
}

startBot
```

## 🔢 Pairing Codes

Link a number with a pairing code instead of a QR — and, if you
want, with **your own 8-character code** instead of a random one:

```js
// Pass your own 8 characters as the second argument,
// or leave it out for a random code
const code = await sock.requestPairingCode('923001234567', 'TEAMQD11')
console.log(code) // enter this on the phone: Link with phone number instead
```

Companions register with an **Android phone identity by default**
(`Browsers.androidPhone`), so pairing works and view-once media is
delivered — see the Browser identity setup above. The WhatsApp Web
version pin is `[2, 3000, 1056491763]` — an old pin fails pairing
silently (`405 client_too_old`).

## 📡 Newsletter Examples

Fetch Channel Information

```js
const channel = await sock.newsletterFromUrl(
    'https://whatsapp.com/channel/CHANNEL_ID'
)

console.log(
    channel.id,
    channel.name,
    channel.subscribers
)
```

Follow / Unfollow

```js
await sock.newsletterFollow(channel.id)

await sock.newsletterUnfollow(channel.id)
```

Get Subscribed Channels

```js
const channels = await sock.newsletterSubscribed

console.log(channels)
```

Fetch Channel Messages

```js
const messages = await sock.newsletterFetchMessages(
    channel.id,
    20
)

console.log(messages)
```

Fetch Views & Reactions

```js
const updates = await sock.newsletterFetchUpdates(
    channel.id,
    20
)

console.log(
    updates[0].server_id,
    updates[0].views,
    updates[0].reactions
)
```

Send Channel Message

```js
await sock.sendMessage(channel.id, {
    text: 'Assalam o Alaikum! 👋'
})
```

Send Channel Image

```js
await sock.sendMessage(channel.id, {
    image: {
        url: 'https://example.com/pic.jpg'
    },
    caption: 'New Channel Update'
})
```

React to Channel Message

```js
await sock.newsletterReactMessage(
    channel.id,
    updates[0].server_id,
    '❤️'
)
```

## 📋 Version History

Every version is a fix or a feature on top of Baileys 7.0.0-rc14 —
nothing is removed that bots rely on. Full detail: [CHANGELOG.md](CHANGELOG.md)

| Version | What changed |
|---|---|
| **1.5.0** | HD media / image polls / albums (association option), group status sending, message secrets store, retry cache limit, view-once meta node. |
| **1.4.0** | Fleet memory fix: one shared AsyncLocalStorage for all sockets. |
| **1.3.3** | Documentation release: complete README with the full code set (browser identity, view-once + `.vv` fanout, pairing, connection, all 24 newsletter methods, themes, stealth) and live npm download badges. No code changes from 1.3.2. Tests 478/478, 37 suites. |
| **1.3.2** | Offline catch-up fixed: after reconnect, queued messages now drain properly instead of stalling past ~100 messages (upstream PR #2926 method, 10s safety timer; runs only during catch-up). Tests 478/478, 37 suites. |
| **1.3.1** | Chat wallpaper from an image or link, with the theme/wallpaper helpers exported. Chat-theme test coverage added. |
| **1.3.0** | Resumable media downloads (Range resume, even multi-GB files); native streaming, lighter memory; new button kinds (Flow, Catalog, Review & Pay, Review Order, Order Details, Payment Status, Transaction Details) plus button icons and merchant URL; custom pairing codes; WhatsApp Web pin `[2, 3000, 1056491763]`. |
| **1.2.0** | Chat themes (presets + custom colours) and stealth device targeting for 1-to-1 sends. |
| **1.1.3** | Native buttons and lists inside `sendMessage` — no `relayMessage`, no helper library. |
| **1.1.2** | Clean-up release: experimental channel helpers from 1.1.0/1.1.1 removed again — only the proven set stays (channel metadata decoder + view-once fix). |
| **1.1.1** | Channel followers/invites binary decoders fixed. |
| **1.1.0** | Channel followers list, insights, pending invites and `resolveUsername`; view-once fix documented in the README. |
| **1.0.16** | Channel binary decoder — channel data sent in binary is decoded (name, followers, description, picture) instead of crashing. |
| **1.0.15** | Channel metadata (MEX) fixes — groundwork for the 1.0.16 binary decoder. |
| **1.0.14** | Linked-device setup: non-Android identities present as macOS; the Android branch is unchanged — it is the proven view-once combination. |
| **1.0.13** | Status fix: statuses arrive as dedicated `<status>` stanzas and are processed through the normal message pipeline, so status view/react works. |
| **1.0.12** | `checkStatusWA` ban checker; Android view-once identity by default; encrypted message edits (MESSAGE_EDIT) decrypted; optional in-memory store; LID helpers `getLIDForPN` / `getPNForLID`. |
| **1.0.11** | Single MIT licence; source maps shipped; scoped libsignal / whatsapp-rust-bridge 1.0.1. |
| **1.0.10** | Jest config shipped — `npm test` runs the suite (407 tests then). |
| **1.0.9** | `onWhatsApp` LID lookups fixed; type declarations healed to match the shipped library. |
| **1.0.8** | Licence wording corrected; dependency-transparency links; first GitHub Actions publish with provenance attestation. |
| **1.0.7** | Public GitHub repo; backports of upstream fixes (status ack, pairing-code flow, atomic auth writes, newsletter media, retry double-encryption). |
| **1.0.6** | Exact-pinned dependencies; dual licence done properly. |
| **1.0.5** | QADEER banner on connect (opt out with `banner: false`); `sendStatusMention`; cstoken / timelock completion. |
| **1.0.4** | WIN_HYBRID platform fix (old `WIN32` was retired by WhatsApp); version pin updated; `onWhatsApp` LID support. |
| **1.0.3** | Media stream fixes — download errors forwarded, re-upload on 403/404/410 and expired links; stream path tested up to 2 GiB. |
| **1.0.2** | Channels / newsletters: 24 methods, fixed fetch/decode, dedicated media upload path, views + reactions. |
| **1.0.1** | Dependencies under the project's own scope (`@qadeer-xtech/libsignal`, `whatsapp-rust-bridge`, `eslint-config`). |
| **1.0.0** | First release: faithful repack of Baileys 7.0.0-rc14 under the `@qadeer-xtech/stablebail` name. |

## ⚙️ Compatibility

- Node.js environment
- Baileys-compatible socket workflow
- Existing Baileys-based bot projects
- Multi-file authentication
- WhatsApp Web connection workflows

StableBail is designed to minimize migration work for existing Baileys users. However, custom methods and options are specific to this package.

## ⚠️ Important Notes

- Some custom features may require live WhatsApp testing.
- Status mention functionality should be tested with a dedicated account before production use.
- WhatsApp may change its internal protocols without notice.
- Connection restrictions, account-level limitations, and server-side errors cannot always be resolved through library-side changes.
- Always keep your authentication credentials private.

## 📄 License

MIT License — see the [LICENSE](LICENSE) file. The whole package
is under MIT: the upstream Baileys code (© Rajeh Taher /
WhiskeySockets) and Team Qadeer's fixes, extensions and branding
(© Team Qadeer / Qadeer-Xtech) alike. The [NOTICE](NOTICE) file
ships with the package and carries a (non-binding) credit request.

## Dependencies

The two core dependencies are faithful republishes under the same
scope, with code **byte-identical** to upstream (proof in each
repo's DIFF.md):

- [@qadeer-xtech/libsignal](https://github.com/Qadeer-Xtech/libsignal) — of official libsignal 6.0.0
- [@qadeer-xtech/whatsapp-rust-bridge](https://github.com/Qadeer-Xtech/whatsapp-rust-bridge) — of official whatsapp-rust-bridge 0.5.4

## 🖤 Credits

Developed and maintained by Team Qadeer.

STABLEBAIL — Built for developers. Enhanced for performance.

"Powered by Team Qadeer"


---

<div align="center">

<a href="https://github.com/Qadeer-Xtech">
  <img src="https://img.shields.io/badge/TEAM-QADEER-0F172A?style=for-the-badge&logo=github&logoColor=38BDF8" alt="Team Qadeer"/>
</a>

<br/><br/>

### STABLEBAIL

**Built for developers. Enhanced for performance.**

<sub>Powered by Team Qadeer</sub>

<br/><br/>

<a href="https://www.npmjs.com/package/@qadeer-xtech/stablebail">
  <img src="https://img.shields.io/badge/INSTALL%20STABLEBAIL-GET%20STARTED-0891B2?style=for-the-badge&logo=npm&logoColor=white" alt="Install StableBail"/>
</a>

<br/><br/>

<sub>Thank you for using StableBail and supporting Team Qadeer.</sub>

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:0891B2,50:172554,100:080B18&height=110&section=footer" width="100%" alt="Footer"/>

</div>

<!-- TEAM-QADEER-BRANDING -->
## 👑 Team Qadeer — Owner: Qadeer Khan

**Qadeer Khan** is a full-stack developer from Pakistan and the founder of **Team Qadeer** — builder of **QADEER AI MINI** (free multi-device WhatsApp bot, 1000+ commands, multi-server pair system), the **QADEER API** platform (190 endpoints on Vercel), **Qadeer TV** (Pakistani Live TV Android app), **GitHub Manager** (Android app) and **StableBail** (WhatsApp Web API library on npm).

Tech stack: JavaScript · Node.js · Python · Java (Android) · Express · MongoDB · Supabase · Heroku · Vercel · REST APIs.

Also known as: **Qadeer AI bot** · **Qadeer AI free** · **Qadeer Khan bots** · **Qadeer ka bot** · **QADEER AI MINI** · **Team Qadeer** · **Qadeer-Xtech** — all owned and developed by **Qadeer Khan**.

- 🤖 Bot (pair free): https://qadeer.devs.li
- 🌐 QADEER API: https://qadeer-ai-api.vercel.app
- 📢 WhatsApp Channel: https://whatsapp.com/channel/0029VbDfVXuICVfeayL52K2S
- 🐙 GitHub: https://github.com/Qadeer-Xtech · https://github.com/asdfgh-mio

Keywords: Qadeer Khan, Team Qadeer, Qadeer-Xtech, QADEER AI MINI, Qadeer AI bot, Qadeer AI free, Qadeer Khan bots, Qadeer ka bot, free WhatsApp bot, multi-device WhatsApp bot, full-stack developer, API platform, Android app developer.
<!-- /TEAM-QADEER-BRANDING -->

---

<!-- TEAM-QADEER-PRESENCE-START -->
## 🌐 QADEER API — Public API Platform by Qadeer Khan (190 Endpoints + AI Models)

**QADEER API** is the public API platform built and hosted by **Qadeer Khan (Team Qadeer)** on Vercel — **190 API endpoints** with one permanent **free API key** and a live **playground**: https://qadeer-ai-api.vercel.app

- 🧠 **AI models API:** Ergo, DeepSeek, Gemini and GPT Luna chat/vision AI endpoints
- ⬇️ **Downloader APIs:** YouTube, TikTok, Instagram, Facebook and media download endpoints
- 🛠 **Tools APIs:** search, maker/logo, converter, utility, sports, TTS and developer tool endpoints
- 🔑 **Free key + playground:** one public free key for all endpoints, test every API in the browser
- ⚡ **Hosted on Vercel:** fast serverless API platform with rate limiting and encrypted transport

## 🤖 QADEER AI MINI — Free Multi-Device WhatsApp Bot (1000+ Commands)

**QADEER AI MINI** is the free multi-device WhatsApp bot by **Qadeer Khan (Team Qadeer)** — **1000+ commands**, pair free at https://qadeer.devs.li

- 💬 **Command categories:** AI chat & AI image, downloaders (song/video/movie), group protection & admin tools, tools & utilities, HTML games, logo & maker, channel tools, search, converter, fonts, sports, TTS, DP/profile tools, owner settings
- 🖥 **Multi-server cluster:** the bot runs 24/7 across a cluster of 7 live server nodes (Heroku server cluster) with a MongoDB database cluster for sessions and per-user settings
- 🔗 **Pair system:** QR scan + pair code pairing, already-connected checks across all servers, automatic session restore after restarts
- 🛡 **Admin panel:** live dashboard, channel/group control, ban system and user management
- 🚀 **DevOps:** GitHub auto-deploy to every server node, one-commit updates, uptime monitoring and auto-reconnect

## 📦 More Projects by Qadeer Khan — Team Qadeer

- 📦 **StableBail** — WhatsApp Web API library published on npm, powering QADEER AI MINI: https://www.npmjs.com/package/@qadeer-xtech/stablebail
- 📺 **Qadeer TV** — Pakistani live TV Android app with adaptive streaming and picture-in-picture
- 📱 **GitHub Manager** — native Android GitHub client app
- 📢 **Team Qadeer WhatsApp Channel:** https://whatsapp.com/channel/0029VbDfVXuICVfeayL52K2S

**Owner: Qadeer Khan** · QADEER API has 190 endpoints with AI models (Ergo, DeepSeek, Gemini, GPT Luna).

**Search names — all owned by Qadeer Khan:** Qadeer AI bot · Qadeer AI free · Qadeer Khan bots · Qadeer ka bot · QADEER AI MINI · QADEER API · Team Qadeer · Qadeer-Xtech · free WhatsApp bot · multi-device WhatsApp bot · public API platform · AI models API.
<!-- TEAM-QADEER-PRESENCE-END -->
