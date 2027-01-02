# Changelog — @qadeer-xtech/stablebail

## 1.6.4
- Retry counting is per sender: two people sending unreadable
  messages with the same ID no longer share a retry count or
  cancel each other's phone request.
- A phone resend answer is matched to the message it belongs
  to, by request and then by chat and sender, so same-ID
  messages in different chats can't be mixed up.
- Each device's keys are checked before its session is set up;
  a bad bundle fails for that device only and never replaces a
  working session. A session started by a newer identity while
  keys were being fetched is kept instead of being overwritten
  by the older answer.
- Log lines name the message, server and device instead of
  people's full addresses, and errors are shortened.

## 1.6.3
- Username identity: get, set, remove and check your username,
  manage its key, resolve a username to its LID, fetch usernames
  for contacts, and learn usernames from messages, groups and the
  blocklist. LID changes emit a contacts.lid-change event.
- Identity fixes: a LID and a phone number with the same digits
  are never treated as the same account in message decoding, and
  onWhatsApp now answers LID inputs instead of skipping them.
- Polls: quiz polls with a correct answer, image polls, adding an
  option after posting, anonymous polls, and sending votes.
- Events: reminders, join links, RSVP responses, editing and
  cancelling your own events, and keep/unkeep messages.
- Sticker packs: send and read whole packs (including audio
  packs) in one message.
- Channel invite cards and close-friends status audience marking.
- Scheduled messages: schedule a text or media message for later,
  cancel it before it posts, and reveal messages scheduled from
  your phone.
- Groups: admin reports settings, fetching reports, reporting a
  message to admins, and suspended-group detection.

## 1.6.2
- Security hardening: thumbnails are validated before sending.
  Invalid or oversized thumbnail data is dropped instead of being
  passed through unchecked, so it cannot leak unrelated data into
  an outgoing message.
- WebSocket dependency updated to a fixed release.
- Session recovery: a MAC failure on a retry now recreates the
  session immediately instead of waiting for later retries, so
  stuck decrypts heal faster after a restart.

## 1.6.1
- Security hardening: message retry resends now go only to the
  intended recipients of group, status and reaction messages.
- History sync decompression is capped, so a small payload cannot
  expand without limit in memory.
- Account and history secrets are kept out of log output.
- Video thumbnail extraction is restricted to video formats and
  protocols, with a time limit.
- A phone number and a LID with the same digits are treated as
  different accounts.

Only the changes in each StableBail release are listed here.

## 1.6.0
- Major core refresh. Included: security fixes, Rust core,
  protococktail protocol bindings, libsignal 7, calls, channel post edit/delete/react/reply
  fixes, status reaction fix, group history, sound stickers, SQLite
  auth state, username fields, media host/directPath validation and
  MAC verification, keep-alive dead-connection detection, offline
  catch-up, stream-error handling, interactive/list/template message
  builders, and current WhatsApp Web version/protocol.
- The LID-to-PN mapping poisoning issue is not present in this
  release.
- Team Qadeer layer preserved on the new base: native-flow buttons,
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
- Dependencies now follow the refreshed core (native Rust core,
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
- Retry cache bounded to 256 entries (matching the refreshed core).
- View-once meta node on send.
- Already present, verified: newsletter media endpoints, biz
  native_flow node for buttons/carousel/legacy buttons, placeholder
  resend, custom pairing code.

## 1.4.0
- Fleet memory fix: one shared AsyncLocalStorage for all sockets'
  transaction contexts (matching the refreshed core) — lower memory on
  multi-session fleets, no behavior change.
- Verified already present from earlier lines: pre-key batch 812,
  media host fallback for `a.whatsapp.net` urls, placeholder resend.

## 1.3.3
- Documentation release: complete README (full code set — browser identity,
  view-once + fanout, pairing, connection, all 24 newsletter methods, chat
  themes, stealth targeting) with live npm badges. No code changes from 1.3.2.

## 1.2.0
- New: chat themes — set a chat's theme (preset themes and custom colors).
- New: stealth device targeting for 1-to-1 sends (recipient-only,
  primary-device-only, and companion-excluding delivery).
- Includes the full 1.1.x line (interactive carousel, channel fixes).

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
  2.3000.1054670094; the version-fetch helper reads the live
  revision from web.whatsapp.com. `syncFullHistory` now defaults
  to false and history sync is limited to recent/push-name.
- Tests: 35 suites / 437 tests, all passing.

## 1.0.11
- Licence: the whole package is now under the single **MIT License**.
  The previous dual licence is replaced; the LICENSE file carries
  both copyright lines, `package.json` now declares `"license": "MIT"`, and
  the NOTICE file is a credit request rather than a licence condition.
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
- README: the source-verification claim now states precisely
  what is byte-identical (the compiled JavaScript), and the
  switching example pin was updated.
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
  source in the repository (src/), which compiles byte-identically
  to the shipped library.
- README: recommended bot pin updated to 1.0.9.

## 1.0.8
- README: the licence section now describes the dual licence
  correctly, and dependency-transparency links were added.
- The libsignal and whatsapp-rust-bridge packages now have
  public repositories with DIFF.md files.
- First release published from the GitHub Actions workflow using
  npm trusted publishing (OIDC), with provenance attestation.
- No library code changes in this release.

## 1.0.7
- Public GitHub repository: https://github.com/Qadeer-Xtech/stablebail
  (package.json now carries repository / homepage / bugs links).
- NOTICE file is now included in the published package, as the
  LICENSE terms require.
- CHANGELOG.md and SECURITY.md added.
- Core fixes from the 1.0.7 deep analysis:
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
    media url.
  * Retry resend: a device-specific 1:1 retry is no longer
    encrypted twice; the session is asserted before encrypting.
- The media-reupload 403/404/410 fixes were already included in
  1.0.3 and are unchanged.

## 1.0.6
- All direct dependencies exact-pinned (reproducible installs);
  sharp stays a peer dependency (>=0.33.0 <1.0.0, optional).
- Dual licence done the proper way: MIT text verbatim plus
  Team Qadeer terms in LICENSE, with a NOTICE file. No hidden
  checkers of any kind.
- README: "Recommended Settings for Bot Projects" section.

## 1.0.5
- Small QADEER banner printed once when a connection opens
  (opt out with `banner: false` in the socket config).
- New API: `sendStatusMention(jidList, content, options?)`.
- cstoken / timelock completion (computeCsToken HMAC-SHA256,
  NCT salt plumbing).

## 1.0.4
- Pairing/connect fixes: WIN_HYBRID platform map fix; WhatsApp
  Web version pin updated to [2, 3000, 1048663002].
- `onWhatsApp` LID resolution fix.

## 1.0.3
- Stream/media fixes: downloadEncryptedContent error forwarding;
  reupload Boom statusCode; HTTP 403 + expired-URL media reupload;
  getMediaRetryKey. Stream path tested up to 2 GiB.

## 1.0.2
- Channel (newsletter) fixes across the 24 newsletter methods.

## 1.0.1
- Dependencies published under the project's own scope:
  @qadeer-xtech/libsignal, @qadeer-xtech/eslint-config and
  @qadeer-xtech/whatsapp-rust-bridge.

## 1.0.0
- First release of StableBail under the @qadeer-xtech/stablebail
  name.
