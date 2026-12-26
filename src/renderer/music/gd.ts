// GD 音乐台（music.gdstudio.org）适配层。
// 2026-12 起 GD 接口要求每个请求带签名 s = crc32(rawurlencode(value))，
// 官方 crc32 是一个混淆脚本（内部用改版 md5 拼时间戳 / 域名 / 客户端版本 / 参数值）。
// 这里沿用音乐汇（music-festival-react）已验证的做法：注入假 window 与假 console 后调用官方脚本，
// 再用假 XMLHttpRequest 提供时间戳。官方脚本更新时需同步 vendor/gd-crc32.min.js 与 GD_CLIENT_VERSION。
import gdCrcSource from './vendor/gd-crc32.min.js?raw'
import { gdRequest, gdTime, rawUrlEncode, sleep } from './http'
import type { MusicQuality, MusicTrack } from './types'

const GD_API_BASE = 'https://music.gdstudio.org/api.php'
const GD_CLIENT_VERSION = '2026.11.22'
const GD_OFFICIAL_HOST = 'music.gdstudio.org'

const RETRYABLE_STATUS = new Set([400, 408, 425, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524])

type Signer = { crc32(value: string): string }

let signer: Signer | null = null
let timeOffsetMs = 0
let lastTimeSyncAt = 0

const FAKE_CONSOLE = new Proxy({}, { get: () => () => {}, set: () => true })
const CONSOLE_METHODS = ['log', 'info', 'debug', 'warn', 'error', 'dir', 'time', 'timeEnd', 'timeLog', 'trace', 'assert', 'clear', 'count', 'countReset', 'group', 'groupEnd', 'table', 'dirxml', 'groupCollapsed', 'timeStamp']
const consoleBag = console as unknown as Record<string, unknown>
const savedConsole: Record<string, unknown> = {}
for (const method of CONSOLE_METHODS) if (typeof consoleBag[method] === 'function') savedConsole[method] = consoleBag[method]
function restoreConsole() {
  for (const method of CONSOLE_METHODS) {
    if (typeof savedConsole[method] === 'function' && consoleBag[method] !== savedConsole[method]) {
      try { consoleBag[method] = savedConsole[method] } catch { /* ignore */ }
    }
  }
}

function getSigner(): Signer {
  if (signer) return signer
  // new Function 内部是非严格模式：this 指向调用时传入的空对象，官方脚本会把 md5 挂到 this 上。
  const factory = new Function('window', 'console', `${gdCrcSource}\nvar md5 = this.md5;\nreturn { crc32: crc32 };`)
  try {
    signer = (factory as (this: object, w: object, c: object) => Signer).call({}, { location: { hostname: GD_OFFICIAL_HOST } }, FAKE_CONSOLE)
  } finally {
    restoreConsole()
  }
  return signer!
}

function gdNow(): number {
  return Date.now() + timeOffsetMs
}

/** 计算签名前的 value 必须已经过 rawurlencode。 */
export function computeGdSign(value: string): string {
  const impl = getSigner()
  const scope = globalThis as unknown as { mkPlayer?: object; XMLHttpRequest: unknown }
  if (!scope.mkPlayer || typeof scope.mkPlayer !== 'object') scope.mkPlayer = { version: GD_CLIENT_VERSION }
  class TimeStubXHR {
    status = 200
    responseText = String(Math.floor(gdNow() / 1000))
    open() {}
    send() { this.responseText = String(Math.floor(gdNow() / 1000)) }
    abort() {}
  }
  const NativeXHR = scope.XMLHttpRequest
  scope.XMLHttpRequest = TimeStubXHR
  try {
    return impl.crc32(String(value))
  } finally {
    scope.XMLHttpRequest = NativeXHR
  }
}

// GD 限流：官方前端同款（10 秒最多 4 次；5 分钟最多 45 次）。
const RATE_WINDOW_MS = 10_000
const RATE_MAX_IN_WINDOW = 4
const RATE_LONG_WINDOW_MS = 300_000
const RATE_MAX_IN_LONG_WINDOW = 45
const requestTimes: number[] = []

async function acquireSlot(): Promise<void> {
  for (;;) {
    const now = Date.now()
    while (requestTimes.length && now - requestTimes[0]! >= RATE_LONG_WINDOW_MS) requestTimes.shift()
    const inWindow = requestTimes.filter(t => now - t < RATE_WINDOW_MS)
    if (inWindow.length < RATE_MAX_IN_WINDOW && requestTimes.length < RATE_MAX_IN_LONG_WINDOW) {
      requestTimes.push(now)
      return
    }
    const wait = inWindow.length >= RATE_MAX_IN_WINDOW
      ? RATE_WINDOW_MS - (now - inWindow[0]!) + 100
      : RATE_LONG_WINDOW_MS - (now - requestTimes[0]!) + 100
    await sleep(Math.max(wait, 120))
  }
}

let timeSyncAt = 0
async function ensureTime(): Promise<void> {
  if (timeSyncAt && Date.now() - timeSyncAt < 5 * 60 * 1000) return
  timeSyncAt = Date.now()
  const seconds = await gdTime()
  if (seconds) { timeOffsetMs = seconds * 1000 - Date.now(); lastTimeSyncAt = Date.now() }
}
export function gdTimeSyncedAt(): number { return lastTimeSyncAt }

/** 向 GD 音乐台发一次带签名的 GET（自动限流、重试、错误翻译）。 */
async function gdGet(params: Record<string, string>, signKey: string): Promise<unknown> {
  let lastError: Error | null = null
  for (let attempt = 0; attempt <= 2; attempt += 1) {
    if (attempt > 0) await sleep(Math.min(800 * 2 ** (attempt - 1), 3000))
    await acquireSlot()
    await ensureTime()
    const encoded = rawUrlEncode(params[signKey] ?? '')
    const query = Object.entries(params).map(([key, value]) => `${key}=${key === signKey ? encoded : encodeURIComponent(value)}`).join('&')
    const url = `${GD_API_BASE}?${query}&s=${computeGdSign(encoded)}`
    const { status, text } = await gdRequest(url)
    let data: unknown = null
    try { data = text ? JSON.parse(text) : null } catch { lastError = new Error('GD 音乐台返回异常'); continue }
    if (data && !Array.isArray(data) && typeof data === 'object' && typeof (data as { detail?: unknown }).detail === 'string') {
      const detail = (data as { detail: string }).detail
      if (/source.*not supported/i.test(detail)) throw new Error('该音源暂未开放，请切换其他音源')
      if (/rate|limit|too many|频繁/i.test(detail)) { lastError = new Error('GD 音乐台请求过于频繁，请稍后再试'); continue }
      if (status === 401 || /invalid request/i.test(detail)) { lastError = new Error('GD 音乐台校验失败（签名或时间偏差），请稍后重试'); continue }
      throw new Error('GD 音乐台：' + detail)
    }
    if (status === 403 || status === 0 || status === 429 || RETRYABLE_STATUS.has(status)) {
      lastError = new Error(status === 403 ? 'GD 音乐台暂时拒绝了请求（可能触发 Cloudflare 校验）' : status === 0 ? '无法连接 GD 音乐台' : 'GD 音乐台繁忙，请稍后重试')
      continue
    }
    if (status < 200 || status >= 300) throw new Error(`GD 音乐台异常（HTTP ${status}）`)
    return data
  }
  throw lastError ?? new Error('GD 音乐台暂时不可用')
}

function artistsOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(item => typeof item === 'string' ? item : String((item as { name?: string })?.name ?? '')).map(s => s.trim()).filter(Boolean)
  if (typeof value === 'string') return value.split(/\s*[/、,&]\s*/).map(s => s.trim()).filter(Boolean)
  return []
}

function pickUrl(value: unknown): string {
  if (typeof value !== 'string') return ''
  const url = value.trim()
  if (!url) return ''
  if (url.startsWith('//')) return `https:${url}`
  if (/^https?:\/\//i.test(url)) return url
  // apple 等音源返回相对路径，例如 cache/apple_1721464906.256.m4a
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return ''
  try { return new URL(url.replace(/^\/+/, ''), 'https://music.gdstudio.org/api.php').toString() } catch { return '' }
}

export async function gdSearch(source: string, keyword: string, page = 1, count = 24): Promise<MusicTrack[]> {
  const data = await gdGet({ types: 'search', source, name: keyword, count: String(count), pages: String(page) }, 'name')
  const rows = Array.isArray(data) ? data : []
  const tracks: MusicTrack[] = []
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const raw = row as Record<string, unknown>
    if (raw.id === undefined || raw.id === null) continue
    const id = String(raw.id)
    const urlId = raw.url_id !== undefined && raw.url_id !== null ? String(raw.url_id) : id
    tracks.push({
      key: `gd:${source}:${urlId}`,
      provider: 'gd',
      source,
      id: urlId,
      title: String(raw.name || '未知歌曲'),
      artists: artistsOf(raw.artist),
      album: typeof raw.album === 'string' ? raw.album : '',
      pic: typeof raw.pic_id === 'string' ? raw.pic_id : '',
      lyricId: raw.lyric_id !== undefined && raw.lyric_id !== null ? String(raw.lyric_id) : id,
    })
  }
  return tracks
}

export async function gdResolve(source: string, id: string, quality: MusicQuality | string = '320'): Promise<{ url: string; quality: string }> {
  let br = String(quality)
  let data = await gdGet({ types: 'url', source, id, br }, 'id') as { url?: string } | null
  if (!pickUrl(data?.url) && Number(br) > 320) {
    br = '320'
    data = await gdGet({ types: 'url', source, id, br }, 'id') as { url?: string } | null
  }
  const url = pickUrl(data?.url)
  if (!url) throw new Error('该歌曲暂无可用播放地址，换一个音源试试')
  return { url, quality: br }
}

export async function gdLyric(source: string, id: string): Promise<{ lyric?: string; tlyric?: string } | null> {
  try {
    const data = await gdGet({ types: 'lyric', source, id }, 'id') as { lyric?: string; tlyric?: string } | null
    return data && typeof data.lyric === 'string' ? { lyric: data.lyric, ...(typeof data.tlyric === 'string' ? { tlyric: data.tlyric } : {}) } : null
  } catch { return null }
}

export async function gdCover(source: string, picId: string): Promise<string> {
  const direct = pickUrl(picId)
  if (direct) return direct
  if (!picId) return ''
  try {
    const data = await gdGet({ types: 'pic', source, id: picId, size: '300' }, 'id') as { url?: string } | null
    return pickUrl(data?.url)
  } catch { return '' }
}