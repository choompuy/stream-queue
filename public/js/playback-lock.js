const LOCK_NAME = 'stream-queue-playback'

// a free lock is granted at once: a page that still waits after this long waits for another overlay
const WAITING_AFTER_MS = 2000

// Two overlays opened on this computer (a second OBS scene, a browser tab) would both play the music. The lock is held by
// exactly one page; the others wait for it and take over when the holder is closed (which also covers OBS refreshing a
// source: the new page gets the lock as soon as the old one is gone).
// `onWaiting` is told once when this page is not granted the lock right away, so the waiting page can say why it is silent
export function claimPlayback(onGranted, locks = globalThis.navigator?.locks, { onWaiting, waitingAfterMs = WAITING_AFTER_MS } = {}) {
  // a browser without Web Locks (or an insecure context): every page plays, as before
  if (!locks) {
    onGranted()
    return
  }

  let granted = false
  const waiting = onWaiting
    ? setTimeout(() => {
        if (!granted) onWaiting()
      }, waitingAfterMs)
    : null

  const grant = () => {
    granted = true
    clearTimeout(waiting)
    onGranted()
  }

  // never settles: the lock is held until the page is closed. A page that is not allowed to ask for it plays, as without locks
  Promise.resolve(
    locks.request(LOCK_NAME, () => {
      grant()
      return new Promise(() => {})
    })
  ).catch(() => grant())
}
