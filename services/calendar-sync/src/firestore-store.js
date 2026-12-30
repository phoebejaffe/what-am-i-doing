export function createFirestoreStore(db) {
  const stateRef = db.collection('calendarSync').doc('state')
  const channelsRef = stateRef.collection('channels')
  const syncTokensRef = stateRef.collection('syncTokens')

  function tokenDocId(calendarId) {
    return Buffer.from(calendarId).toString('base64url')
  }

  async function getState() {
    const snapshot = await stateRef.get()
    return (
      snapshot.data() ?? {
        refreshGeneration: 0,
        appliedGeneration: -1,
        events: [],
        calendars: [],
        refreshedAt: 0,
      }
    )
  }

  async function bumpGeneration() {
    return db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(stateRef)
      const current = snapshot.data()?.refreshGeneration ?? 0
      const next = current + 1
      transaction.set(
        stateRef,
        { refreshGeneration: next, updatedAt: Date.now() },
        { merge: true },
      )
      return next
    })
  }

  async function getSyncToken(calendarId) {
    const snapshot = await syncTokensRef.doc(tokenDocId(calendarId)).get()
    return snapshot.data()?.syncToken ?? null
  }

  async function saveSnapshot(generation, snapshot, syncTokens = {}) {
    return db.runTransaction(async (transaction) => {
      const current = await transaction.get(stateRef)
      const latestGeneration = current.data()?.refreshGeneration ?? 0
      if (latestGeneration !== generation) return false

      for (const [calendarId, syncToken] of Object.entries(syncTokens)) {
        transaction.set(
          syncTokensRef.doc(tokenDocId(calendarId)),
          { calendarId, syncToken, updatedAt: Date.now() },
          { merge: true },
        )
      }
      transaction.set(
        stateRef,
        {
          events: snapshot.events,
          calendars: snapshot.calendars,
          snapshotNow: snapshot.now,
          refreshedAt: Date.now(),
          appliedGeneration: generation,
          updatedAt: Date.now(),
        },
        { merge: true },
      )
      return true
    })
  }

  async function saveChannel(channel) {
    await channelsRef.doc(channel.id).set(channel)
  }

  async function deleteChannel(channelId) {
    await channelsRef.doc(channelId).delete()
  }

  async function getChannel(channelId) {
    const snapshot = await channelsRef.doc(channelId).get()
    return snapshot.exists ? snapshot.data() : null
  }

  async function listChannels() {
    const snapshot = await channelsRef.get()
    return snapshot.docs.map((doc) => doc.data())
  }

  return {
    bumpGeneration,
    deleteChannel,
    getChannel,
    getState,
    getSyncToken,
    listChannels,
    saveChannel,
    saveSnapshot,
  }
}
