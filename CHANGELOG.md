# Changelog — @qadeer-xtech/stablebail

All notable changes to Stablebail, version by version.

## 1.6.0
- Latest engine update: security fixes, Rust core (baileys-core),
  protococktail protocol bindings, libsignal 7, calls, channel post
  edit/delete/react/reply fixes, status reaction fix, group history,
  sound stickers, SQLite auth state, username fields, media
  host/directPath validation and MAC verification, keep-alive
  dead-connection detection, offline catch-up, stream-error handling,
  interactive/list/template message builders, and current WhatsApp
  Web version/protocol.
- LID-to-PN mapping poisoning protection included.
- Team Qadeer features included: native-flow buttons,
  carousel, legacyButtons (headerType 6 location header), chat
  themes + custom colours + photo wallpaper (dedicated
  chat-wallpaper media route), sendStatusMention, newsletter extras
  (fromUrl, subscribed, fetchAllSubscribe, decoded fetchMessages,
  fetchUpdates, reactionMode, binary metadata decoder), LID tools
  (onWhatsApp with LID, getLIDForPN, getPNForLID, findUserId,
  NCT/cstoken), custom pairing code with connection-ready wait,
  Android view-once identity + fanout retry, stealth device
  targeting (participant/isSecret/protected/me), resumable media
  downloads with MAC verification, expired-link reupload recovery,
  in-memory store, encrypted message-edit decrypt, checkStatusWA,
  banner (opt out with `banner: false`), tez defaults.
- Dependencies updated (baileys-core,
  protococktail, libsignal 7, long); music-metadata, p-queue,
  protobufjs and the scoped libsignal/rust-bridge packages are no
  longer needed. Optional peers add better-sqlite3 for SQLite auth.

## 1.5.0
- Association option for linked messages (HD copies, image polls, albums):
  `association: { type: 'HD' | AssociationType, parent }`.
- Group status sending: `groupStatus: true` wraps content in
  groupStatusMessageV2.
- Message secrets: new `message-secret` signal key type for poll
  votes / retry robustness.
- Retry cache bounded to 256 entries.
- View-once meta node on send.
- Already present, verified: newsletter media endpoints, biz
  native_flow node for buttons/carousel/legacy buttons, placeholder
  resend, custom pairing code.

## 1.4.0
- Fleet memory fix: one shared AsyncLocalStorage for all sockets'
  transaction contexts — lower memory on
  multi-session fleets, no behavior change.
- Verified already present from earlier lines: pre-key batch 812,
  media host fallback for `a.whatsapp.net` urls, placeholder resend.

## 1.3.3
- Documentation release: complete README (full code set — browser identity,
  view-once + fanout, pairing, connection, all 24 newsletter methods, chat
  themes, stealth targeting) with live npm badges. No code changes from 1.3.2.

## 1.3.2
- Offline catch-up fixed: after reconnect, queued messages now drain
  properly instead of stalling past ~100 messages (10s safety
  timer; runs only during catch-up).
  Tests 478/478, 37 suites.

## 1.3.1
- Chat wallpaper from an image or link, with the theme/wallpaper
  helpers exported. Chat-theme test coverage added.

## 1.3.0
- Resumable media downloads (Range resume, even multi-GB files);
  native streaming, lighter memory.
- New button kinds (Flow, Catalog, Review & Pay, Review Order,
  Order Details, Payment Status, Transaction Details) plus button
  icons and merchant URL.
- Custom pairing codes.
- WhatsApp Web pin `[2, 3000, 1056491763]`.

## 1.2.0
- New: chat themes — set a chat's theme (preset themes and custom colors).
- New: stealth device targeting for 1-to-1 sends (recipient-only,
  primary-device-only, and companion-excluding delivery).
- Includes the full 1.1.x line (interactive carousel, channel fixes).

## 1.1.3
- Native buttons and lists inside `sendMessage` — no `relayMessage`,
  no helper library.

## 1.1.2
- Clean-up release: experimental channel helpers from 1.1.0/1.1.1
  removed again — only the proven set stays (channel metadata
  decoder + view-once fix).

## 1.1.1
- Channel followers/invites binary decoders fixed.

## 1.1.0
- Channel followers list, insights, pending invites and
  `resolveUsername`; view-once fix documented in the README.

## 1.0.16
- Channel binary decoder — channel data sent in binary is decoded
  (name, followers, description, picture) instead of crashing.

## 1.0.15
- Channel metadata (MEX) fixes — groundwork for the 1.0.16 binary
  decoder.

## 1.0.14
- Linked-device setup: non-Android identities present as macOS; the
  Android branch is unchanged — it is the proven view-once
  combination.

## 1.0.13
- Status fix: WhatsApp now delivers statuses as dedicated `<status>`
  stanzas instead of `<message>` stanzas from status@broadcast. The
  library previously only acknowledged these stanzas and silently
  dropped their content, so bots never received live statuses and
  auto status view/react features could not work. Status stanzas are
  now processed through the normal message pipeline (decrypted and
  emitted via `messages.upsert`), restoring live status delivery.

## 1.0.12
- New: `checkStatusWA(number)` — checks whether a WhatsApp number is
  active, banned (with appeal-token detection), blocked or rate
  limited, via the public registration endpoint.
- View-once: companions now register with an Android phone identity
  by default (`Browsers.androidPhone`), so view-once media is
  delivered instead of an empty stub. Includes the companion
  web-client-type resolution fix (Android tuples no longer report
  OTHER_WEB_CLIENT, which made WhatsApp reject pairing codes), the
  Android device payload (generic OS version kept on purpose — real
  versions fail the handshake), pairing display-name order, and a
  fix that sends the pairing IQ only after the Noise handshake
  completes.
- View-once receive path: `view_once_unavailable_fanout` stubs are
  recognised, surfaced to the app with a `view_once_unavailable`
  marker, and answered with a retry request to the sender's device
  instead of a placeholder resend that can never restore them.
- New: encrypted message edits (MESSAGE_EDIT add-ons) are decrypted
  using the original message's secret, and spoofed self-only
  protocol messages from other users are dropped.
- New: optional in-memory store (`makeInMemoryStore`) with chats,
  contacts and bounded per-chat message history, JSON snapshots,
  and `loadMessage` for retry/decryption flows.
- Media: placeholder-host fix — media whose URL sits on
  `a.whatsapp.net` now downloads via its directPath.
- LID: mapping writes return only new/changed pairs and session
  refresh runs only for newly mapped LIDs; new socket helpers
  `getLIDForPN` / `getPNForLID`.
- Performance: batched auth-cache reads/writes, offline node
  processor no longer wedges after an error, WebSocket deflate
  off + TCP no-delay, longer signal/user-device caches, shorter
  connect/query timeouts.
- Newsletter: full channel URLs accepted wherever an invite code
  is, hardened metadata parsing, corrected Mex query names.
- Defaults: WhatsApp Web version pin updated to
  2.3000.1054670094; `fetchLatestBaileysVersion` reads the live
  revision from web.whatsapp.com. `syncFullHistory` now defaults
  to false and history sync is limited to recent/push-name.
- Tests: 35 suites / 437 tests, all passing.

## 1.0.11
- Licence: the whole package is now under the single **MIT License**.
  The LICENSE file carries the copyright lines, `package.json` now
  declares `"license": "MIT"`, and the NOTICE file is a credit
  request rather than a licence condition.
- Build: the shipped library is a full build from the TypeScript
  source in `src/`, and the package now includes the source maps
  (`.js.map`) for the compiled files. The compiled JavaScript is
  unchanged from 1.0.10; the type declarations are refreshed from
  source (the newsletter declarations are now complete, matching
  the shipped methods).
- Dependencies: `@qadeer-xtech/libsignal` and
  `@qadeer-xtech/whatsapp-rust-bridge` updated to 1.0.1 (repository
  metadata only).
- No library code changes in this release.

## 1.0.10
- Test infrastructure: the repository now ships the jest
  configuration for the included unit test suite - `npm test`
  runs 28 suites / 407 tests, all passing, and CI runs the unit tests
  on every push.
- README: the source-verification section now states precisely
  what was verified (the compiled JavaScript), and the switching
  example pin was updated.
- No library code changes in this release.

## 1.0.9
- Fix: onWhatsApp LID lookups now return the `lid` field. The
  internal PN-to-LID map key was malformed (`user@@s.whatsapp.net`)
  since 1.0.4, so the lookup never matched and `lid` was silently
  never attached. Found during the src/ source audit; proven with
  a runtime check against the shipped code before fixing.
- Type declarations healed to match the shipped JS surface
  (newsletter and status-mention methods, `nctSalt`,
  `thumbnail_info`) - these come from the verified TypeScript
  source in the repository (src/), which compiles to the shipped
  library.
- README: recommended bot pin updated to 1.0.9.

## 1.0.8
- README: the licence section now describes the licence correctly,
  and dependency-transparency links were added.
- The libsignal and whatsapp-rust-bridge packages now have public
  repositories with DIFF.md documentation.
- First release published from the GitHub Actions workflow using
  npm trusted publishing (OIDC), with provenance attestation.
- No library code changes in this release.

## 1.0.7
- Public GitHub repository: https://github.com/Qadeer-Xtech/stablebail
  (package.json now carries repository / homepage / bugs links).
- NOTICE file is now included in the published package, as the
  LICENSE terms require.
- CHANGELOG.md and SECURITY.md added.
- Stability fixes:
  * Ack top-level <status> stanzas - stops the server ending the
    stream (~50 min in) over a missing status ack.
  * Pairing-code flow: only process the primary_hello
    companion-reg notification, correct pairing nonce, creds
    marked registered on pairing, registration re-entered while
    a pairing code is pending.
  * Atomic multi-file auth-state writes (temp file + rename) -
    a crash mid-write can no longer corrupt creds.json.
  * Newsletter media: server_transcode for video/gif/ptv uploads,
    mediaUrl falls back to direct_path, server thumbnail fields
    are kept, newsletter messages no longer carry a regular
    media url (completes 1.0.2).
  * Retry resend: a device-specific 1:1 retry is no longer
    encrypted twice; the session is asserted before encrypting.
- The media-reupload 403/404/410 fixes from 1.0.3 are unchanged.

## 1.0.6
- All direct dependencies exact-pinned (reproducible installs);
  sharp stays a peer dependency (>=0.33.0 <1.0.0, optional).
- Licence files completed: LICENSE plus a NOTICE file. No hidden
  checkers of any kind.
- README: "Recommended Settings for Bot Projects" section.

## 1.0.5
- Small QADEER banner printed once when a connection opens
  (opt out with `banner: false` in the socket config).
- New API: `sendStatusMention(jidList, content, options?)`.
- cstoken / timelock completion (computeCsToken HMAC-SHA256,
  NCT salt plumbing).

## 1.0.4
- Pairing/connect fixes: WIN_HYBRID platform map fix; WhatsApp Web
  version pin updated to [2, 3000, 1048663002].
- `onWhatsApp` LID resolution fix.

## 1.0.3
- Stream/media fixes: downloadEncryptedContent error forwarding;
  reupload Boom statusCode; HTTP 403 + expired-URL media reupload;
  getMediaRetryKey.
  Stream path tested up to 2 GiB.

## 1.0.2
- Channel (newsletter) fixes across the 24 newsletter methods.

## 1.0.1
- Dependencies published under the project's own scope:
  @qadeer-xtech/libsignal, @qadeer-xtech/eslint-config and
  @qadeer-xtech/whatsapp-rust-bridge.

## 1.0.0
- First release of @qadeer-xtech/stablebail.
