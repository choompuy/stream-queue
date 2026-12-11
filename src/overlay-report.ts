import { AppError } from './types.js'
import { createLogger } from './logger.js'

const log = createLogger('OVERLAY')

/**
 * What an overlay page says about itself when it opens, so the app log shows which overlays are open and which one plays:
 *   'playing'   it holds the playback lock and plays the music
 *   'waiting'   another overlay plays; this one shows the track without the player
 *   'read-only' it is not opened at localhost and never plays (a phone, or an OBS source with a LAN address)
 */
export const OVERLAY_ROLES = ['playing', 'waiting', 'read-only'] as const
export type OverlayRole = (typeof OVERLAY_ROLES)[number]

export type OverlayClient = { host?: string; userAgent?: string; port?: number }

export function readOverlayRole(body: unknown): OverlayRole {
  const role = (body as { role?: unknown } | undefined)?.role
  if (!OVERLAY_ROLES.includes(role as OverlayRole)) throw new AppError('INVALID_INPUT', undefined, { fields: 'role' })
  return role as OverlayRole
}

// Most specific first: OBS, Streamlabs and the other browsers all carry "Chrome/" in their agent as well
const APPS: [RegExp, string][] = [
  [/\bOBS\//, 'OBS'],
  [/streamlabs/i, 'Streamlabs'],
  [/XSplit/i, 'XSplit'],
  [/\bvMix/i, 'vMix'],
  [/\bElectron\//, 'an Electron app'],
  [/\bYaBrowser\//, 'Yandex Browser'],
  [/\bEdg(A|iOS)?\//, 'Edge'],
  [/\bOPR\//, 'Opera'],
  [/\bFirefox\//, 'Firefox'],
  [/\b(Chrome|CriOS)\//, 'Chrome'],
  [/\bSafari\//, 'Safari']
]

// The app that opened the overlay: what the streamer needs to find the page that holds the music, not its version
export function describeApp(userAgent: string | undefined): string {
  if (!userAgent) return 'an unknown app'
  const app = APPS.find(([pattern]) => pattern.test(userAgent))?.[1] ?? 'an unknown app'
  return /Android|iPhone|iPad/.test(userAgent) ? `${app} on a phone` : app
}

const isObs = (userAgent: string | undefined) => describeApp(userAgent) === 'OBS'

const where = ({ host, userAgent }: OverlayClient) => `${describeApp(userAgent)} at ${host || 'an unknown address'}`

// The overlay that last said it plays: a waiting one is told who holds the music. Forgotten with the app, as the pages are
let playing: { client: OverlayClient; at: Date } | null = null

const clock = (at: Date) => at.toTimeString().slice(0, 8)

export function describeOverlayReport(role: OverlayRole, client: OverlayClient): string {
  switch (role) {
    case 'playing':
      return `The overlay in ${where(client)} plays the music`
    case 'waiting': {
      const holder = playing ? `the overlay in ${where(playing.client)} (playing since ${clock(playing.at)})` : 'another overlay'
      return `The overlay in ${where(client)} shows the track without the player: ${holder} already plays the music. Close it or remove it to play here`
    }
    case 'read-only': {
      const port = client.port ? `:${client.port}` : ''
      return `The overlay in ${where(client)} shows the track without the player: it is not opened at localhost. For music use http://localhost${port}/overlay`
    }
  }
}

// a phone showing the track is what read-only is for; in OBS it is the reason the music is silent
export function isOverlayProblem(role: OverlayRole, userAgent: string | undefined): boolean {
  if (role === 'playing') return false
  if (role === 'waiting') return true
  return isObs(userAgent)
}

export function logOverlayReport(role: OverlayRole, client: OverlayClient, at = new Date()): void {
  const line = describeOverlayReport(role, client)
  if (role === 'playing') playing = { client, at }

  if (isOverlayProblem(role, client.userAgent)) log.warn(line)
  else log.info(line)
}

// for the tests: every one starts with no overlay playing
export function resetOverlayReports(): void {
  playing = null
}
