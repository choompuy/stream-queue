import { startOverlay, drawPreview } from './overlay.js'

if (new URLSearchParams(location.search).has('preview')) {
  // the settings page that holds this page in a frame says what to draw
  window.addEventListener('message', (event) => {
    if (event.origin === location.origin && event.source === window.parent && event.data?.overlayPreview) drawPreview(event.data.overlayPreview)
  })
} else {
  startOverlay()
}
