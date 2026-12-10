import { test, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const workDir = mkdtempSync(join(tmpdir(), 'streamqueue-test-'))
cpSync(resolve('public/locales'), join(workDir, 'public/locales'), { recursive: true })
process.chdir(workDir)

const { initializeTwitchIntegration, disconnect, stop } = await import('../../../../src/integrations/twitch/index.js')
const { openRewardOnStart, closeRewardOnExit, setRewardEnabled, deleteReward, getRewardSwitchedAt, resetRewardSwitch } = await import(
  '../../../../src/integrations/twitch/reward-switch.js'
)
const { getTwitchConfig, updateTwitchConfig } = await import('../../../../src/integrations/twitch/config.js')
const { chatConnection, getRuntime, setRuntime } = await import('../../../../src/integrations/twitch/state.js')
const { AppError } = await import('../../../../src/types.js')
const { buildRequestsOpenMessage } = await import('../../../../src/chat-replies.js')
import type { TwitchChat } from '../../../../src/integrations/twitch/chat.js'
import type { TwitchClient } from '../../../../src/integrations/twitch/client.js'
import type { TwitchOAuth } from '../../../../src/integrations/twitch/oauth.js'

let calls: [string, unknown][] = []
let sent: string[] = []
let answer: () => Promise<unknown> = async () => ({ title: 'Song' })

const client = {
  getCachedUserInfo: () => ({ id: '1' }),
  clearUserInfo: () => {},
  updateCustomReward: async (id: string, data: unknown) => {
    calls.push([id, data])
    return answer()
  },
  deleteCustomReward: async (id: string) => {
    calls.push([id, 'deleted'])
    await answer()
  }
} as unknown as TwitchClient
const oauth = {
  revokeTokens: async () => void calls.push(['revoke', null]),
  clearTokenData: () => {}
} as unknown as TwitchOAuth

beforeEach(async () => {
  await stop()
  resetRewardSwitch()
  setRuntime({ oauth, client })
  chatConnection.instance = { isConnected: () => true, disconnect: async () => {}, sendMessage: async (message: string) => void sent.push(message) } as unknown as TwitchChat
  calls = []
  sent = []
  answer = async () => ({ title: 'Song' })
  updateTwitchConfig({ channelPointsRewardId: 'r1', autoToggleReward: true })
})

after(() => stop())

const ON = ['r1', { is_enabled: true }]
const OFF = ['r1', { is_enabled: false }]

test('the start of the app', async (t) => {
  await t.test('switches the reward on and says so in the chat, once: a reconnect does not open it again', async () => {
    await openRewardOnStart()
    await openRewardOnStart()

    assert.deepEqual(calls, [ON])
    assert.deepEqual(sent, [buildRequestsOpenMessage('en')])
    assert.ok(getRewardSwitchedAt() > 0)
  })

  await t.test('does nothing when the streamer did not ask for it, or chose no reward', async () => {
    updateTwitchConfig({ autoToggleReward: false })
    await openRewardOnStart()
    resetRewardSwitch()
    updateTwitchConfig({ autoToggleReward: true, channelPointsRewardId: null })
    await openRewardOnStart()

    assert.deepEqual(calls, [])
    assert.deepEqual(sent, [])
  })

  await t.test('a failure is not announced, and the next connection tries again', async () => {
    answer = async () => Promise.reject(new Error('no network'))
    await openRewardOnStart()
    assert.deepEqual(sent, [])

    answer = async () => ({ title: 'Song' })
    await openRewardOnStart()
    assert.deepEqual(calls, [ON, ON])
    assert.equal(sent.length, 1)
  })
})

test('the exit of the app', async (t) => {
  await t.test('switches the reward off, without a word in the chat', async () => {
    await closeRewardOnExit()
    assert.deepEqual(calls, [OFF])
    assert.deepEqual(sent, [])
  })

  await t.test('leaves it alone when the streamer did not ask for it', async () => {
    updateTwitchConfig({ autoToggleReward: false })
    await closeRewardOnExit()
    assert.deepEqual(calls, [])
  })

  await t.test('is not held up by a Twitch that refuses', async () => {
    answer = async () => Promise.reject(new Error('refused'))
    await closeRewardOnExit()
  })

  await t.test('never overtakes a switch that is still on its way', async () => {
    let release!: () => void
    answer = () => new Promise((done) => (release = () => done({ title: 'Song' })))
    const opening = setRewardEnabled(true)
    await new Promise((done) => setImmediate(done))
    const closing = closeRewardOnExit()
    await new Promise((done) => setImmediate(done))
    assert.deepEqual(calls, [ON])

    answer = async () => ({ title: 'Song' })
    release()
    await Promise.all([opening, closing])
    assert.deepEqual(calls, [ON, OFF])
  })

  await t.test('is not held up by a Twitch that does not answer', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    let release!: () => void
    answer = () => new Promise((done) => (release = () => done({ title: 'Song' })))
    const closing = closeRewardOnExit()
    await new Promise((done) => setImmediate(done))
    t.mock.timers.tick(3000)
    await closing
    release()
  })
})

test('disconnecting the account switches the reward off while the tokens are still good', async () => {
  await disconnect()
  assert.deepEqual(calls, [OFF, ['revoke', null]])
})

test('deleting a reward', async (t) => {
  await t.test('the selected one is not selected any more', async () => {
    await deleteReward('r1')
    assert.deepEqual(calls, [['r1', 'deleted']])
    assert.equal(getTwitchConfig().channelPointsRewardId, null)
  })

  await t.test('another one leaves the selection alone', async () => {
    await deleteReward('r2')
    assert.equal(getTwitchConfig().channelPointsRewardId, 'r1')
  })

  await t.test('one that is gone from Twitch already is forgotten, any other refusal is not a deletion', async () => {
    answer = async () => Promise.reject(new AppError('TWITCH_API_ERROR', 'refused', { status: 403 }))
    await assert.rejects(deleteReward('r1'))
    assert.equal(getTwitchConfig().channelPointsRewardId, 'r1')

    answer = async () => Promise.reject(new AppError('TWITCH_API_ERROR', 'not found', { status: 404 }))
    await deleteReward('r1')
    assert.equal(getTwitchConfig().channelPointsRewardId, null)
  })
})

test('the button of the panel', async (t) => {
  await t.test('works without the automatic switch', async () => {
    updateTwitchConfig({ autoToggleReward: false })
    await setRewardEnabled(true)
    await setRewardEnabled(false)
    assert.deepEqual(calls, [ON, OFF])
    assert.equal(sent.length, 1)
  })

  await t.test('says what is missing', async () => {
    updateTwitchConfig({ channelPointsRewardId: null })
    await assert.rejects(setRewardEnabled(true), { code: 'INVALID_INPUT' })
    setRuntime(null)
    await assert.rejects(setRewardEnabled(true), { code: 'TWITCH_NOT_CONNECTED' })
  })
})

test('an integration without an account has nothing to switch off', async () => {
  setRuntime(null)
  initializeTwitchIntegration({ clientId: 'client-1' })
  assert.ok(getRuntime())
  await closeRewardOnExit()
  assert.deepEqual(calls, [])
})
