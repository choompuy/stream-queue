import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// settings.json is written to process.cwd()/data: keep the test away from the real one
process.chdir(mkdtempSync(join(tmpdir(), 'streamqueue-test-')))

const { getSettings, updateSettings, validateSettingsUpdates } = await import('../../src/settings.js')
const { on } = await import('../../src/state-events.js')
const { flushAllStores } = await import('../../src/persist.js')

test('a settings file of an older version', async (t) => {
  const load = async (name: string, stored: object) => {
    mkdirSync(join(process.cwd(), 'data'), { recursive: true })
    writeFileSync(join(process.cwd(), 'data', 'settings.json'), JSON.stringify(stored))
    const settings = (await import(`../../src/settings.js?${name}`)).getSettings()
    rmSync(join(process.cwd(), 'data', 'settings.json'))
    return settings
  }

  await t.test('keeps the look that its two switches chose', async () => {
    assert.equal((await load('video', { showVideo: true, hideOverlayInfo: false, opacity: 30 })).style, 'video')
    assert.equal((await load('only', { showVideo: true, hideOverlayInfo: true })).style, 'video-only')
    assert.equal((await load('badge', { showVideo: false, hideOverlayInfo: true })).style, 'badge')
  })

  await t.test('does not touch a style that is already chosen', async () => {
    assert.equal((await load('blur', { style: 'blur' })).style, 'blur')
  })
})

test('validateSettingsUpdates()', async (t) => {
  await t.test('accepts every valid field', () => {
    const { clean, rejected } = validateSettingsUpdates({ style: 'blur', position: 'top-left', locale: 'ru' })

    assert.deepEqual(rejected, [])
    assert.deepEqual(clean, { style: 'blur', position: 'top-left', locale: 'ru' })
  })

  await t.test('names invalid values and unknown fields, keeps the valid ones', () => {
    const { clean, rejected } = validateSettingsUpdates({ style: 'abc', position: 'nowhere', locale: 'xx', extra: 1, showVideo: true })

    assert.deepEqual(rejected.sort(), ['extra', 'locale', 'position', 'showVideo', 'style'])
    assert.deepEqual(clean, {})
  })

  await t.test('refuses prototype keys', () => {
    const { rejected } = validateSettingsUpdates(JSON.parse('{"__proto__":{"x":1},"constructor":1}'))
    assert.deepEqual(rejected.sort(), ['__proto__', 'constructor'])
  })

  await t.test('refuses a body that is not an object', () => {
    for (const body of [null, 'x', 5, [1]]) assert.deepEqual(validateSettingsUpdates(body).rejected, ['body'])
  })
})

test('updateSettings()', async (t) => {
  await t.test('applies the valid part only', () => {
    updateSettings({ style: 'badge', opacity: 100, volume: 100, position: 'bottom-right', locale: 'en' })
    const { config, rejected } = updateSettings({ position: 'top-right', style: 'yes' as never, locale: 'xx' as never })

    assert.deepEqual(config, { style: 'badge', opacity: 100, volume: 100, position: 'top-right', locale: 'en' })
    assert.deepEqual(rejected.sort(), ['locale', 'style'])
    assert.deepEqual(getSettings(), config)
  })
})

test('an update that changes nothing', async (t) => {
  await t.test('rewrites no file and wakes no tab', async () => {
    updateSettings({ opacity: 42 })
    await flushAllStores()
    const file = join(process.cwd(), 'data', 'settings.json')
    assert.ok(existsSync(file))
    rmSync(file)

    const events: string[] = []
    const stop = on('state', () => events.push('state'))

    try {
      assert.equal(updateSettings({ opacity: 42 }).changed, false, 'the same value')
      assert.equal(updateSettings({}).changed, false, 'an empty update')
      assert.equal(updateSettings({ opacity: 'nope' as never }).changed, false, 'a fully rejected update')
      await flushAllStores()

      assert.equal(existsSync(file), false, 'settings.json was not rewritten')
      assert.deepEqual(events, [], 'no state event was emitted')
    } finally {
      stop()
    }
  })

  await t.test('a real change still saves and emits', async () => {
    const events: string[] = []
    const stop = on('state', () => events.push('state'))

    try {
      assert.equal(updateSettings({ opacity: 43 }).changed, true)
      await flushAllStores()

      assert.deepEqual(events, ['state'])
      assert.ok(existsSync(join(process.cwd(), 'data', 'settings.json')))
    } finally {
      stop()
    }
  })
})
