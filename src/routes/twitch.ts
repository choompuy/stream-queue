import express from 'express'
import { ok, sendConfigUpdate } from '../http.js'
import type { TwitchConnectionResponse, TwitchCreateCustomReward, TwitchUpdateCustomReward } from '../integrations/twitch/types.js'
import { AppError } from '../types.js'
import { parseRewardInput, toRewardDto } from '../integrations/twitch/rewards.js'
import { startDeviceAuthorization, disconnect, refreshConnection, isTwitchConnected, getTwitchHealth, describeAuthorization } from '../integrations/twitch/index.js'
import { getRuntime } from '../integrations/twitch/state.js'
import { deleteReward, getRewardSwitchedAt, setRewardEnabled } from '../integrations/twitch/reward-switch.js'
import { getTwitchConfig, updateTwitchConfig } from '../integrations/twitch/config.js'
import { isLocal, localOnly } from '../local-only.js'
import { getPublicSecretsView } from '../secrets.js'
import type { TwitchClient } from '../integrations/twitch/client.js'

function requireClient(): TwitchClient {
  const runtime = getRuntime()
  if (!runtime || !isTwitchConnected()) {
    throw new AppError('TWITCH_NOT_CONNECTED')
  }
  return runtime.client
}

export const router = express.Router()

// open on purpose (the panel on a phone or from a QR code reads it), so what only this computer may see is left out for the rest
router.get('/', (req, res) => {
  const twitch = getPublicSecretsView({ includeAuthorization: isLocal(req) }).twitch
  ok<TwitchConnectionResponse>(res, {
    ...twitch,
    // the state of the login (pending, or how the last one ended) is the server's to say: the panel used to guess it
    authorization: isLocal(req) ? describeAuthorization(twitch.authorization) : null,
    health: getTwitchHealth(),
    rewardSwitchedAt: getRewardSwitchedAt()
  })
})

router.get('/config', (_req, res) => {
  ok(res, getTwitchConfig())
})

// everything below is for this machine only
router.use(localOnly)

router.put('/config', async (req, res) => {
  const { config, rejected } = updateTwitchConfig(req.body)
  sendConfigUpdate(res, config, rejected)
})

router.post('/connect', async (_req, res) => {
  const device = await startDeviceAuthorization()

  ok(res, {
    userCode: device.user_code,
    verificationUri: device.verification_uri,
    expiresIn: device.expires_in,
    // the server's clock, so the panel does not count the deadline from the moment its own answer arrived
    expiresAt: device.expiresAt
  })
})

router.post('/disconnect', async (_req, res) => {
  const openRedemptions = await disconnect()
  ok(res, { openRedemptions })
})

router.post('/refresh', async (_req, res) => {
  const userInfo = await refreshConnection()
  ok(res, { user: { displayName: userInfo.displayName, login: userInfo.login } })
})

router.get('/rewards', async (_req, res) => {
  const client = requireClient()
  const rewards = await client.getCustomRewards()

  ok(res, {
    rewards: rewards.filter((reward) => reward.is_user_input_required).map(toRewardDto)
  })
})

// opens and closes the song requests: the selected reward, switched on or off
router.post('/reward/enabled', async (req, res) => {
  requireClient()
  const enabled: unknown = req.body?.enabled
  if (typeof enabled !== 'boolean') throw new AppError('INVALID_INPUT', undefined, { fields: 'enabled' })

  ok(res, toRewardDto(await setRewardEnabled(enabled)))
})

// A reward is saved like a config: the answer is { config: the stored reward, rejected: the names the panel has to mark }
router.post('/rewards', async (req, res) => {
  const client = requireClient()
  const { payload, rejected } = parseRewardInput(req.body, { requireTitleAndCost: true })
  if (rejected.length) return sendConfigUpdate(res, {}, rejected)

  // closed until the streamer opens the song requests
  const reward = await client.createCustomReward({ is_enabled: false, ...payload } as TwitchCreateCustomReward)
  sendConfigUpdate(res, toRewardDto(reward), [])
})

router.patch('/rewards/:id', async (req, res) => {
  const client = requireClient()
  const { payload, rejected } = parseRewardInput(req.body, { requireTitleAndCost: false })
  if (rejected.length) return sendConfigUpdate(res, {}, rejected)

  const rewardId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id
  const reward = await client.updateCustomReward(rewardId, payload as TwitchUpdateCustomReward)
  sendConfigUpdate(res, toRewardDto(reward), [])
})

// the answer carries the config: the deleted reward may have been the selected one
router.delete('/rewards/:id', async (req, res) => {
  requireClient()
  await deleteReward(req.params.id)
  ok(res, { config: getTwitchConfig() })
})
