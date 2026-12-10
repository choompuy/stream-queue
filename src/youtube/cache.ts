import { createLogger } from '../logger.js'
import { createFileStore, dataPath, isPlain } from '../persist.js'
import { getYoutubeApiKey } from '../secrets.js'
import { notify } from '../state-events.js'
import type { VideoItem } from './types.js'

export const CACHE_LIMITS = {
  VIDEO_CACHE_TTL: 10 * 60 * 1000,
  SEARCH_CACHE_TTL: 24 * 3600 * 1000 // 24 hours
}

const MAX_SEARCHES = 200
// 20 videos per search, so a remembered search finds its videos in memory too
const MAX_VIDEOS = MAX_SEARCHES * 20

type Entry<T> = { value: T; storedAt: number }
type SearchFile = Record<string, Entry<string[]>>

// Neither cache knows the filters: a search is the ids YouTube found for it, a video is its raw details, and the
// filters run every time they are read. So a change of the filters takes effect at once and costs no new search.
// The searches (100 units of quota each) are kept on disk as well; the details (1 unit for 50) only in memory
let searches: Map<string, Entry<string[]>> | null = null
const videos = new Map<string, Entry<VideoItem | null>>()
const searchFile = createFileStore<SearchFile>(() => dataPath('search-cache.json'))

function isSearchEntry(value: unknown): value is Entry<string[]> {
  return isPlain(value) && typeof value.storedAt === 'number' && Array.isArray(value.value) && value.value.every((id) => typeof id === 'string')
}

// read from disk on first use, not when the module is imported
function searchMap(): Map<string, Entry<string[]>> {
  return (searches ??= new Map(Object.entries(searchFile.load({})).filter(([, entry]) => isSearchEntry(entry) && isFresh(entry, CACHE_LIMITS.SEARCH_CACHE_TTL))))
}

const log = createLogger('YOUTUBE QUOTA')

// YouTube resets daily API quota at midnight Pacific Time - do not change this timezone.
// One formatter for the whole run: building it per call is measurable work on every request while the quota is exhausted
const quotaDayFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
})

function getQuotaDate(): string {
  return quotaDayFormat.format(new Date())
}

let quotaExhaustedDate: string | null = null
// the key the quota ran out for: another key may belong to another project, with a quota of its own
let quotaExhaustedKey = ''

export function markQuotaExhausted(): void {
  const today = getQuotaDate()
  const key = getYoutubeApiKey()
  if (quotaExhaustedDate === today && quotaExhaustedKey === key) return

  quotaExhaustedDate = today
  quotaExhaustedKey = key
  // the one line about it, at the moment it becomes true: every request the flag blocks afterwards stays silent
  log.warn('YouTube quota exhausted: requests are paused until midnight Pacific Time')
  notify({ type: 'desktop', level: 'warn', code: 'YOUTUBE_QUOTA_EXHAUSTED' })
}

export function isQuotaExhausted(): boolean {
  const today = getQuotaDate()
  if (quotaExhaustedDate !== today || quotaExhaustedKey !== getYoutubeApiKey()) {
    quotaExhaustedDate = null
    return false
  }
  return true
}

function isFresh(entry: Entry<unknown>, ttl: number): boolean {
  return entry.storedAt + ttl > Date.now()
}

function read<T>(map: Map<string, Entry<T>>, key: string, ttl: number): T | undefined {
  const entry = map.get(key)
  return entry && isFresh(entry, ttl) ? entry.value : undefined
}

function write<T>(map: Map<string, Entry<T>>, key: string, value: T, max: number): void {
  map.delete(key) // re-inserted, so the oldest entry is always the first one
  map.set(key, { value, storedAt: Date.now() })
  if (map.size > max) map.delete(map.keys().next().value as string)
}

/** The ids YouTube found for a search. */
export function getSearchCache(key: string): string[] | undefined {
  return read(searchMap(), key, CACHE_LIMITS.SEARCH_CACHE_TTL)
}

export function setSearchCache(key: string, ids: string[]): void {
  write(searchMap(), key, ids, MAX_SEARCHES)
  searchFile.scheduleSave(() => Object.fromEntries(searchMap()))
}

/** `ttl`: how old an answer may be. A search takes its videos as old as itself, a link only recent ones. */
export function getVideoCache(key: string, ttl = CACHE_LIMITS.VIDEO_CACHE_TTL): VideoItem | null | undefined {
  return read(videos, key, ttl)
}

export function setVideoCache(key: string, video: VideoItem | null): void {
  write(videos, key, video, MAX_VIDEOS)
}
