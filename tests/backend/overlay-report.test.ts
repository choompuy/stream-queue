import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  describeApp,
  describeOverlayReport,
  isOverlayProblem,
  logOverlayReport,
  readOverlayRole,
  resetOverlayReports
} from '../../src/overlay-report.js'
import { AppError } from '../../src/types.js'

const OBS_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/127.0.6533.120 Safari/537.36 OBS/31.1.2'
const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const EDGE_UA = `${CHROME_UA} Edg/131.0.0.0`
const YANDEX_UA = `${CHROME_UA} YaBrowser/24.12.0.0`
const FIREFOX_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0'
const PHONE_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'

beforeEach(() => resetOverlayReports())

test('overlay report', async (t) => {
  await t.test('names the app that opened the overlay, without versions', () => {
    assert.equal(describeApp(OBS_UA), 'OBS')
    assert.equal(describeApp(CHROME_UA), 'Chrome')
    assert.equal(describeApp(EDGE_UA), 'Edge')
    assert.equal(describeApp(YANDEX_UA), 'Yandex Browser')
    assert.equal(describeApp(FIREFOX_UA), 'Firefox')
    assert.equal(describeApp(PHONE_UA), 'Chrome on a phone')
    assert.equal(describeApp(undefined), 'an unknown app')
  })

  await t.test('accepts only the known roles', () => {
    assert.equal(readOverlayRole({ role: 'waiting' }), 'waiting')
    assert.throws(() => readOverlayRole({ role: 'boss' }), (error) => error instanceof AppError && error.code === 'INVALID_INPUT')
    assert.throws(() => readOverlayRole(undefined), AppError)
  })

  await t.test('a waiting overlay is told which app holds the music', () => {
    logOverlayReport('playing', { host: 'localhost:4747', userAgent: CHROME_UA }, new Date(2026, 11, 12, 22, 44, 10))
    const line = describeOverlayReport('waiting', { host: 'localhost:4747', userAgent: OBS_UA })

    assert.match(line, /^The overlay in OBS at localhost:4747 /)
    assert.match(line, /the overlay in Chrome at localhost:4747 \(playing since 22:44:10\) already plays the music/)
  })

  await t.test('without a known holder the waiting overlay still says why it is silent', () => {
    assert.match(describeOverlayReport('waiting', { host: 'localhost:4747', userAgent: OBS_UA }), /another overlay already plays the music/)
  })

  await t.test('a read-only overlay names its address and the one to use', () => {
    const line = describeOverlayReport('read-only', { host: '192.168.0.5:4747', userAgent: OBS_UA, port: 4747 })
    assert.match(line, /OBS at 192\.168\.0\.5:4747/)
    assert.match(line, /http:\/\/localhost:4747\/overlay/)
  })

  await t.test('a read-only phone is normal, a read-only or waiting OBS source is the problem', () => {
    assert.equal(isOverlayProblem('read-only', PHONE_UA), false)
    assert.equal(isOverlayProblem('read-only', OBS_UA), true)
    assert.equal(isOverlayProblem('waiting', CHROME_UA), true)
    assert.equal(isOverlayProblem('playing', OBS_UA), false)
  })
})
