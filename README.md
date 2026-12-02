<div align="center">

# @qadeer-xtech/stablebail

**A stable, fixed WhatsApp Web API for Node.js — with interactive buttons, lists and carousels built right into `sendMessage`.**

[![npm](https://img.shields.io/npm/v/@qadeer-xtech/stablebail?style=flat-square&color=black&label=npm)](https://npmjs.com/package/@qadeer-xtech/stablebail)
[![version](https://img.shields.io/badge/version-v1.1.3-black?style=flat-square)](https://npmjs.com/package/@qadeer-xtech/stablebail)
[![downloads](https://img.shields.io/npm/dm/@qadeer-xtech/stablebail?style=flat-square&color=black)](https://npmjs.com/package/@qadeer-xtech/stablebail)
[![node](https://img.shields.io/badge/node-%E2%89%A518-black?style=flat-square&logo=node.js)](https://nodejs.org)
[![license](https://img.shields.io/badge/license-MIT-black?style=flat-square)](https://opensource.org/licenses/MIT)

[Install](#-install) · [Quick Start](#-quick-start) · [Messages](#-messages) · [Interactive](#-interactive-messages) · [Themes](#-chat-themes) · [Newsletter](#-newsletter--channels) · [Disconnect reasons](#-disconnect-reasons) · [Credits](#-credits)

</div>

---

## ✨ Highlights

| | |
|---|---|
| 🛡️ **Stable base** | Faithful Baileys **7.0.0-rc14** core — same API you already know, plus reviewed fixes upstream has not released yet |
| 🎛️ **Interactive built-in** | Buttons, lists and carousels with plain `sendMessage` — **no** `relayMessage` hacks, no extra helper library |
| 🔧 **Real fixes** | Media re-upload on 403/404/410, pairing-code 515 failures, stream drops, retry double-encryption — all fixed |
| 💾 **Safe sessions** | Atomic `creds.json` writes — a crash mid-write can no longer corrupt your login |
| 📢 **Newsletters** | Channel media paths fixed — posts and media show up the way they should |
| 👁️ **View once** | Works out of the box, including on Android companion devices |
| 🔢 **Custom pairing codes** | Link with your own 8-character code (e.g. `TEAMQD11`) |

Made by **Team Qadeer** · Package: [npmjs.com/package/@qadeer-xtech/stablebail](https://npmjs.com/package/@qadeer-xtech/stablebail) · Source: [github.com/Qadeer-Xtech/stablebail](https://github.com/Qadeer-Xtech/stablebail)

> **Why StableBail instead of stock Baileys?** Stock rc14 breaks in places every serious bot hits: media re-uploads fail, pairing dies on 515, streams drop, creds corrupt on crash. StableBail keeps the exact same API and fixes those — verified by a full test suite (**437/437 passing**) and by production bots running on it every day.

---

## 📥 Install

Requires **Node.js 18+**.

```bash
npm install @qadeer-xtech/stablebail
```

```json
{
  "dependencies": {
    "@qadeer-xtech/stablebail": "^1.1.3"
  }
}
```

---

## 🚀 Quick Start

A complete bot that links by QR or pairing code and answers `!ping`.

```javascript
import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason
} from '@qadeer-xtech/stablebail'

const PHONE_NUMBER = '' // e.g. '923001234567' to use a pairing code
const PAIR_CODE = ''    // optional custom 8-character code

const start = async () => {
  const { state, saveCreds } = await useMultiFileAuthState('./session')

  const sock = makeWASocket({
    auth: state,
    printQRInTerminal: !PHONE_NUMBER,
    syncFullHistory: false
  })

  sock.ev.on('creds.update', saveCreds)

  let pairingRequested = false
  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (qr && PHONE_NUMBER && !pairingRequested) {
      pairingRequested = true
      try {
        console.log('Pairing code:', await sock.requestPairingCode(PHONE_NUMBER, PAIR_CODE || undefined))
      } catch (err) {
        console.error('Could not request a pairing code:', err.message)
      }
    }

    if (connection === 'open') console.log('Connected as', sock.user?.id)

    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode
      if (code === DisconnectReason.loggedOut) {
        return console.log('Logged out. Delete ./session and run again to link a new device.')
      }
      console.log(`Connection closed (${code}), reconnecting...`)
      setTimeout(start, 1000)
    }
  })

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return
    for (const m of messages) {
      if (m.key.fromMe || !m.message) continue
      const text = m.message.conversation || m.message.extendedTextMessage?.text
      if (text === '!ping') {
        await sock.sendMessage(m.key.remoteJid, { text: 'pong' }, { quoted: m }).catch(console.error)
      }
    }
  })
}

start()
```

**How to link**

| Method | Steps |
|---|---|
| QR code | Leave `PHONE_NUMBER` empty, then scan from *Linked devices → Link a device* |
| Pairing code | Set `PHONE_NUMBER`, choose *Link with phone number instead*, enter the code |
| Custom code | Set `PAIR_CODE` to any 8 characters (empty = random) |

> Your login is stored in `./session`. Keep it private and out of git.

### ⚙️ Socket options

| Option | Default | What it does |
|---|---|---|
| `auth` | – | **Required.** The `state` from an auth helper |
| `browser` | — | Device name shown in *Linked devices* |
| `printQRInTerminal` | `false` | Print each QR in the terminal (`qr` is always emitted on `connection.update`) |
| `syncFullHistory` | `true` | Set `false` for lighter bots |
| `markOnlineOnConnect` | `true` | Set `false` to keep notifications on your phone |
| `connectTimeoutMs` | `60000` | Opening handshake timeout |
| `keepAliveIntervalMs` | `25000` | Ping interval |
| `defaultQueryTimeoutMs` | `60000` | Server request timeout |
| `getMessage` | `undefined` | Return a stored message by key so retries and poll votes can be decrypted |
| `logger` | built-in | Any pino-style logger |

---

## 💬 Messages

Everything from Baileys works as documented upstream — text, mentions, reactions, media, stickers, locations, polls and more:

```javascript
// Text with mention
await sock.sendMessage(jid, { text: 'Hello @923001234567', mentions: ['923001234567@s.whatsapp.net'] })

// Image with caption
await sock.sendMessage(jid, { image: { url: 'https://example.com/pic.jpg' }, caption: 'Look at this' })

// Reaction
await sock.sendMessage(jid, { react: { text: '🔥', key: msg.key } })

// Poll
await sock.sendMessage(jid, {
  poll: { name: 'Best language?', values: ['JavaScript', 'Python', 'Go'], selectableCount: 1 }
})
```

### Status & stories

```javascript
// Status with mentions — sendStatusMention
await sock.sendStatusMention({ text: 'New post!' }, [jid1, jid2])
```

### Check a number

```javascript
// Is this number banned / on WhatsApp?
const status = await sock.checkStatusWA('923001234567')
```

---

## 🎛️ Interactive Messages

This is where StableBail goes beyond stock Baileys: **buttons, lists and carousels are part of `sendMessage` itself.** No manual proto building, no `relayMessage`, no external button library.

### Buttons

Add a `buttons` array to any message. The message can also carry a `title`, `subtitle`, `footer` and an image/video/document header.

```javascript
await sock.sendMessage(jid, {
  title: 'QADEER AI',
  text: 'Choose an option:',
  footer: 'Powered by My Bot',
  buttons: [
    { type: 'reply', displayText: '📋 Menu', id: '.menu' },
    { type: 'url', displayText: '🌐 Website', url: 'https://example.com' },
    { type: 'copy', displayText: '📑 Copy JID', copyCode: jid }
  ]
})
```

**Button types**

| Type | Fields | What it does |
|---|---|---|
| `reply` | `displayText`, `id` | Quick-reply button — tapping sends `id` back as a message |
| `url` | `displayText`, `url` | Opens a link |
| `call` | `displayText`, `phoneNumber` | Starts a call to the number |
| `copy` | `displayText`, `copyCode` | Copies the code/text to the clipboard |
| `list` | `title`, `sections` | Opens a selection list (see below) |
| `reminder` | `displayText`, `id` | Creates a reminder |
| `cancelReminder` | `displayText`, `id` | Cancels a reminder |
| `address` | `displayText`, `id` | Address message button |
| `location` | — | Asks for / sends location |

### Lists

```javascript
await sock.sendMessage(jid, {
  text: 'Pick a category',
  footer: 'Tap below',
  buttons: [
    {
      type: 'list',
      title: 'Open menu',
      sections: [
        {
          title: 'Main',
          rows: [
            { title: 'Downloads', description: 'Songs, videos, apps', id: '.menu download' },
            { title: 'Games', description: 'Play in chat', id: '.menu games' }
          ]
        }
      ]
    }
  ]
})
```

### Carousel

Swipeable cards, each with its own media, text and buttons:

```javascript
await sock.sendMessage(jid, {
  text: 'Featured',
  footer: 'Swipe →',
  carousel: {
    cards: [
      {
        title: 'Card One',
        text: 'First card body',
        footer: 'My Bot',
        image: { url: 'https://example.com/one.jpg' },
        buttons: [{ type: 'reply', displayText: 'Open', id: '.open 1' }]
      },
      {
        title: 'Card Two',
        text: 'Second card body',
        footer: 'My Bot',
        image: { url: 'https://example.com/two.jpg' },
        buttons: [{ type: 'url', displayText: 'Visit', url: 'https://example.com' }]
      }
    ]
  }
})
```

### Legacy buttons

Old-style template buttons are still available as `legacyButtons` if you need them.


---

## 🎨 Chat Themes

Set the official WhatsApp chat theme for any chat or group — preset colour schemes or your own solid colour. This uses WhatsApp's own `CHAT_THEME_SETTING` protocol message.

```javascript
import { CHAT_THEMES } from '@qadeer-xtech/stablebail'

// Preset themes: 'Default-Blue@Minimal', 'Emerald@Minimal', 'Pink@Minimal',
// 'Red@Minimal', 'Royal-Blue@Minimal', 'Tyrian-Purple@Minimal', 'WhatsApp-Green@Minimal', ...
await sock.setChatTheme(jid, 'Emerald@Minimal')

// ...or through sendMessage
await sock.sendMessage(jid, { chatTheme: 'Pink@Minimal' })

// Custom solid colour (ARGB hex strings), with optional doodle background
await sock.setChatThemeColor(jid, { colorLight: 'FFFF0000', colorDark: 'FF7A0000', isDoodleEnabled: true })
```

---

## 🥷 Stealth Device Targeting

Control exactly **which devices** a direct message is delivered to. Pass these options to `relayMessage` (they apply to 1-to-1 chats only — not groups or status):

```javascript
// participant (no count): recipient-only — skips your own linked devices
await sock.relayMessage(jid, message, { participant: { jid } })

// isSecret: only the recipient's primary phone — no web/desktop companions
await sock.relayMessage(jid, message, { isSecret: true })

// protected: everywhere EXCEPT the recipient's linked/companion devices
await sock.relayMessage(jid, message, { protected: true })

// me: only your own devices
await sock.relayMessage(jid, message, { me: true })
```

---

## 📢 Newsletter / Channels

- Channel (newsletter) media paths are fixed — media posts render correctly for followers.
- Follow, unfollow, react and manage newsletters with the standard socket methods.

---

## 🔌 Disconnect reasons

| Code | Meaning | What to do |
|---|---|---|
| `401` | Logged out | Session is dead — delete it and pair again |
| `403` | Forbidden | Number/account restricted by WhatsApp |
| `408` | Timed out | Reconnect |
| `428` | Connection closed | Reconnect |
| `440` | Connection replaced | The same session opened somewhere else — do not fight it, find the other instance |
| `500` | Bad session | Reconnect; if it repeats, re-pair |
| `515` | Restart required | Normal right after pairing — just reconnect |

---

## 🗄️ Session storage

`useMultiFileAuthState('./session')` stores credentials and keys as files in a folder. Back the folder up if the session matters — on hosts with ephemeral disks (Heroku, containers), persist it to a database or external storage on `creds.update` and on a timer, and restore it before starting the socket.

---

## 🙏 Credits

Built on [**@whiskeysockets/baileys**](https://github.com/WhiskeySockets/Baileys) 7.0.0-rc14 (MIT). Full upstream attribution is kept in [NOTICE](https://github.com/Qadeer-Xtech/stablebail/blob/main/NOTICE).

## 📄 License

MIT — see [LICENSE](https://github.com/Qadeer-Xtech/stablebail/blob/main/LICENSE).
