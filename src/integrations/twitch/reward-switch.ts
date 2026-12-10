import { getTwitchConfig, updateTwitchConfig } from './config.js'
import { getRuntime } from './state.js'
import { replyInChat } from './chat-reply.js'
import { buildRequestsOpenMessage } from '../../chat-replies.js'
import { getSettings } from '../../settings.js'
import { emit } from '../../state-events.js'
import { AppError } from '../../types.js'
import { createLogger, describeError } from '../../logger.js'
import type { TwitchCustomReward } from './types.js'

// Switches the song request reward on and off on Twitch: by the button of the panel, and, when the streamer asked for
// it (autoToggleReward), by itself - on when the app starts, off when it exits.

const log = createLogger('TWITCH REWARD')

// the exit of the app waits for the switch-off, but not for long
const CLOSE_TIMEOUT_MS = 3000

let switchedAt = 0
let openedAutomatically = false
// one switch at a time, so "off" at the exit cannot overtake an "on" that is still on its way
let lastSwitch: Promise<unknown> = Promise.resolve()

export function getRewardSwitchedAt(): number {
  return switchedAt
}

/** Switches the selected reward. Opening it is announced in the chat. */
export function setRewardEnabled(enabled: boolean): Promise<TwitchCustomReward> {
  return inTurn(() => switchReward(enabled))
}

/** Deletes a reward on Twitch. If it was the one for the song requests, none is selected any more. */
export function deleteReward(rewardId: string): Promise<void> {
  return inTurn(() => removeReward(rewardId))
}

function inTurn<T>(task: () => Promise<T>): Promise<T> {
  const result = lastSwitch.then(task)
  lastSwitch = result.catch(() => {})
  return result
}

async function removeReward(rewardId: string): Promise<void> {
  const runtime = getRuntime()
  if (!runtime?.client.getCachedUserInfo()) throw new AppError('TWITCH_NOT_CONNECTED')

  try {
    await runtime.client.deleteCustomReward(rewardId)
  } catch (error) {
    // deleted on twitch.tv already: what is left is to forget it here
    if (!(error instanceof AppError && error.params?.status === 404)) throw error
  }
  log.info(`Reward ${rewardId} deleted`)

  if (getTwitchConfig().channelPointsRewardId === rewardId) updateTwitchConfig({ channelPointsRewardId: null })

  switchedAt = Date.now()
  emit('twitch')
}

async function switchReward(enabled: boolean): Promise<TwitchCustomReward> {
  const runtime = getRuntime()
  if (!runtime?.client.getCachedUserInfo()) throw new AppError('TWITCH_NOT_CONNECTED')

  const rewardId = getTwitchConfig().channelPointsRewardId
  if (!rewardId) throw new AppError('INVALID_INPUT', undefined, { fields: 'channelPointsRewardId' })

  const reward = await runtime.client.updateCustomReward(rewardId, { is_enabled: enabled })
  log.info(`"${reward.title}" switched ${enabled ? 'on' : 'off'}`)

  switchedAt = Date.now()
  emit('twitch')
  // not awaited: the chat may still be connecting, and the switch itself is done
  if (enabled) void replyInChat(buildRequestsOpenMessage(getSettings().locale))

  return reward
}

/** The first connection of the run opens the requests; a reconnect does not, the streamer may have closed them since. */
export async function openRewardOnStart(): Promise<void> {
  if (openedAutomatically) return
  openedAutomatically = true

  const { autoToggleReward, channelPointsRewardId } = getTwitchConfig()
  if (!autoToggleReward) return
  if (!channelPointsRewardId) return log.warn('No reward is selected, nothing to switch on')

  try {
    await setRewardEnabled(true)
  } catch (error) {
    // the next connection tries again
    openedAutomatically = false
    log.error(`Could not switch the reward on: ${describeError(error)}`)
  }
}

/** The sockets are closed: an account that is connected later is a new start. */
export function resetRewardSwitch(): void {
  openedAutomatically = false
}

/** The app exits, or the account is being disconnected. Never throws and never takes longer than CLOSE_TIMEOUT_MS. */
export async function closeRewardOnExit(): Promise<void> {
  const { autoToggleReward, channelPointsRewardId } = getTwitchConfig()
  if (!autoToggleReward || !channelPointsRewardId || !getRuntime()?.client.getCachedUserInfo()) return

  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Twitch did not answer in ${CLOSE_TIMEOUT_MS / 1000}s`)), CLOSE_TIMEOUT_MS)
  })

  try {
    await Promise.race([setRewardEnabled(false), timeout])
  } catch (error) {
    log.error(`Could not switch the reward off: ${describeError(error)}`)
  } finally {
    clearTimeout(timer)
  }
}
