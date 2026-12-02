# @qadeer-xtech/stablebail

A WebSocket library for interacting with WhatsApp Web, maintained by **Team Qadeer**.

## Install

Requires Node.js 18 or newer.

```bash
npm install @qadeer-xtech/stablebail
```

## Quick Start

```javascript
import makeWASocket, { useMultiFileAuthState, DisconnectReason } from '@qadeer-xtech/stablebail'

const { state, saveCreds } = await useMultiFileAuthState('auth_info')

const sock = makeWASocket({
    auth: state,
    printQRInTerminal: true
})

sock.ev.on('creds.update', saveCreds)

sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect } = update
    if (connection === 'close') {
        const shouldReconnect = lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut
        if (shouldReconnect) {
            // reconnect here
        }
    }
})

sock.ev.on('messages.upsert', async ({ messages }) => {
    const m = messages[0]
    if (!m.message) return
    await sock.sendMessage(m.key.remoteJid, { text: 'Hello from StableBail' })
})
```

## License

MIT — see [LICENSE](./LICENSE).
