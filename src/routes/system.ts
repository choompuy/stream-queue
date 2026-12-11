import express from 'express'
import { StateResponse, OverlayStateResponse } from '../types.js'
import { ok } from '../http.js'
import { getState } from '../player.js'
import { getSettings } from '../settings.js'
import { isLocal, localOnly } from '../local-only.js'
import { lanAddresses } from '../network.js'
import { shutdown } from '../shutdown.js'
import { logOverlayReport, readOverlayRole } from '../overlay-report.js'

export function createSystemRouter({ exit = (code: number) => process.exit(code) }: { exit?: (code: number) => void } = {}): express.Router {
  const router = express.Router()

  router.get('/state', (_req, res) => {
    ok<StateResponse>(res, getState())
  })

  router.get('/overlay-state', (_req, res) => {
    ok<OverlayStateResponse>(res, { state: getState(), settings: getSettings() })
  })

  // an overlay page tells which part it plays, so the app log shows why an overlay in OBS stays silent
  router.post('/overlay-report', (req, res) => {
    const role = readOverlayRole(req.body)
    logOverlayReport(role, { host: req.headers.host, userAgent: req.headers['user-agent'], port: req.socket.localPort })
    ok(res, {})
  })

  router.get('/network-info', (req, res) => {
    ok(res, { port: req.socket.localPort, ips: lanAddresses(), isLocal: isLocal(req) })
  })

  router.post('/shutdown', localOnly, (_req, res) => {
    res.on('finish', () => void shutdown(0, exit))
    ok(res, {})
  })

  return router
}

export const router = createSystemRouter()
