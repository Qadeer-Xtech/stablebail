/**
 * Offline-sync drain tracker.
 *
 * WhatsApp announces pending offline stanzas with an `ib > offline_preview`
 * node. The client then pulls them down in `offline_batch` requests of 100;
 * the server sends ONE batch per request and holds everything after it —
 * live stanzas included — until it is asked again. The `ib > offline` node
 * only arrives once, at the very end of the catch-up; it is NOT sent per
 * batch.
 *
 * The historical behaviour requested exactly ONE batch of 100 — anything
 * beyond the first 100 pending stanzas was never requested, the session
 * looked connected but received nothing further, and each reconnect only
 * read one more batch (upstream Baileys issue #2954).
 *
 * This tracker implements the standard fix (upstream Baileys PR #2926,
 * the same approach whatsmeow uses): while a catch-up is in progress,
 * count the incoming stanzas that carry the `offline` attribute — every
 * full batch of them means another batch must be requested — and let a
 * 10-second timer re-request while the end node has not arrived, so a
 * miscount costs seconds instead of the time until the next reconnect.
 * The drain ends when the server sends the `ib > offline` end node.
 *
 * Cost: the tracker is inert unless a catch-up is in progress. The only
 * per-stanza work is one counter increment for stanzas that carry the
 * `offline` attribute while a drain is active.
 */
export const OFFLINE_BATCH_SIZE = 100
export const OFFLINE_TIMER_MS = 10_000

export type OfflineSyncTracker = {
	/**
	 * Register a new `offline_preview`. Starts a drain and returns the
	 * size of the first batch to request.
	 */
	onPreview: () => number
	/**
	 * Register one received stanza carrying the `offline` attribute.
	 * Returns the size of the next batch to request once a full batch
	 * has arrived, or null when no request is due (or no drain is
	 * in progress).
	 */
	onOfflineStanza: () => number | null
	/**
	 * Register one drain-timer tick. Returns the size of the batch to
	 * re-request while the catch-up has not ended, or null when no
	 * drain is in progress.
	 */
	onTimerTick: () => number | null
	/**
	 * Register the end of the catch-up (the `ib > offline` node, or the
	 * socket closing). No further batches are requested until the next
	 * preview.
	 */
	onComplete: () => void
	/** Whether a catch-up is currently in progress. */
	isActive: () => boolean
}

export function makeOfflineSyncTracker(batchSize = OFFLINE_BATCH_SIZE): OfflineSyncTracker {
	let active = false
	let stanzasSinceRequest = 0

	return {
		onPreview() {
			active = true
			stanzasSinceRequest = 0
			return batchSize
		},
		onOfflineStanza() {
			if (!active) {
				return null
			}

			stanzasSinceRequest++
			if (stanzasSinceRequest < batchSize) {
				return null
			}

			stanzasSinceRequest = 0
			return batchSize
		},
		onTimerTick() {
			if (!active) {
				return null
			}

			stanzasSinceRequest = 0
			return batchSize
		},
		onComplete() {
			active = false
			stanzasSinceRequest = 0
		},
		isActive() {
			return active
		}
	}
}
