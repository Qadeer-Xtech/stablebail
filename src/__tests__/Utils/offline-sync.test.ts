import { makeOfflineSyncTracker, OFFLINE_BATCH_SIZE } from '../../Utils/offline-sync'

describe('Offline Sync Tracker', () => {
	it('starts a drain on preview and requests a full first batch', () => {
		const tracker = makeOfflineSyncTracker()
		expect(tracker.isActive()).toBe(false)
		expect(tracker.onPreview()).toBe(OFFLINE_BATCH_SIZE)
		expect(tracker.isActive()).toBe(true)
	})

	it('ignores offline stanzas when no drain is in progress', () => {
		const tracker = makeOfflineSyncTracker()
		for (let i = 0; i < OFFLINE_BATCH_SIZE * 2; i++) {
			expect(tracker.onOfflineStanza()).toBeNull()
		}
	})

	it('requests nothing before a full batch of stanzas has arrived', () => {
		const tracker = makeOfflineSyncTracker()
		tracker.onPreview()
		for (let i = 0; i < OFFLINE_BATCH_SIZE - 1; i++) {
			expect(tracker.onOfflineStanza()).toBeNull()
		}
	})

	it('requests the next batch after every full batch of stanzas', () => {
		const tracker = makeOfflineSyncTracker()
		tracker.onPreview()
		// first batch arrives -> next batch is due
		for (let i = 0; i < OFFLINE_BATCH_SIZE - 1; i++) {
			tracker.onOfflineStanza()
		}
		expect(tracker.onOfflineStanza()).toBe(OFFLINE_BATCH_SIZE)
		// counter was reset by the request: a second full batch is due again
		for (let i = 0; i < OFFLINE_BATCH_SIZE - 1; i++) {
			expect(tracker.onOfflineStanza()).toBeNull()
		}
		expect(tracker.onOfflineStanza()).toBe(OFFLINE_BATCH_SIZE)
		expect(tracker.isActive()).toBe(true)
	})

	it('re-requests on the drain timer while the catch-up has not ended', () => {
		const tracker = makeOfflineSyncTracker()
		tracker.onPreview()
		expect(tracker.onTimerTick()).toBe(OFFLINE_BATCH_SIZE)
		expect(tracker.onTimerTick()).toBe(OFFLINE_BATCH_SIZE)
	})

	it('timer tick resets the stanza counter (a miscount costs one tick, not a stall)', () => {
		const tracker = makeOfflineSyncTracker()
		tracker.onPreview()
		for (let i = 0; i < OFFLINE_BATCH_SIZE - 1; i++) {
			tracker.onOfflineStanza()
		}
		expect(tracker.onTimerTick()).toBe(OFFLINE_BATCH_SIZE)
		// counter restarted with the timer-driven request
		for (let i = 0; i < OFFLINE_BATCH_SIZE - 1; i++) {
			expect(tracker.onOfflineStanza()).toBeNull()
		}
		expect(tracker.onOfflineStanza()).toBe(OFFLINE_BATCH_SIZE)
	})

	it('requests nothing on the timer when no drain is in progress', () => {
		const tracker = makeOfflineSyncTracker()
		expect(tracker.onTimerTick()).toBeNull()
	})

	it('stops the drain when the catch-up completes', () => {
		const tracker = makeOfflineSyncTracker()
		tracker.onPreview()
		tracker.onComplete()
		expect(tracker.isActive()).toBe(false)
		expect(tracker.onTimerTick()).toBeNull()
		for (let i = 0; i < OFFLINE_BATCH_SIZE; i++) {
			expect(tracker.onOfflineStanza()).toBeNull()
		}
	})

	it('resets the stanza counter when a new preview arrives (reconnect)', () => {
		const tracker = makeOfflineSyncTracker()
		tracker.onPreview()
		for (let i = 0; i < OFFLINE_BATCH_SIZE - 1; i++) {
			tracker.onOfflineStanza()
		}
		// a fresh preview restarts the accounting from zero
		expect(tracker.onPreview()).toBe(OFFLINE_BATCH_SIZE)
		for (let i = 0; i < OFFLINE_BATCH_SIZE - 1; i++) {
			expect(tracker.onOfflineStanza()).toBeNull()
		}
		expect(tracker.onOfflineStanza()).toBe(OFFLINE_BATCH_SIZE)
	})

	it('honours a custom batch size', () => {
		const tracker = makeOfflineSyncTracker(3)
		expect(tracker.onPreview()).toBe(3)
		expect(tracker.onOfflineStanza()).toBeNull()
		expect(tracker.onOfflineStanza()).toBeNull()
		expect(tracker.onOfflineStanza()).toBe(3)
	})
})
