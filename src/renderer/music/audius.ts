// Audius（audius.co）：开源、去中心化的音乐平台，公开 API（api.audius.co）不需要 key，且全链路带 CORS 头，
// 所以桌面端、手机端和纯网页版都能直接用；曲目为平台上的独立音乐人上传，可完整播放。
import { musicFetch } from './http'
import type { MusicTrack } from './types'

const AUDIUS_API = 'https://api.audius.co/v1'
const APP_NAME = 'PandaTV'

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function artworkUrl(row: Record<string, unknown>): string | undefined {
  const art = (row.artwork ?? {}) as Record<string, unknown>
  for (const size of ['480x480', '150x150', '1000x1000']) {
    const value = text(art[size])
    if (value) return value
  }
  return undefined
}

export function parseAudiusTracks(body: string): MusicTrack[] {
  let rows: unknown
  try { rows = (JSON.parse(body) as { data?: unknown }).data } catch { throw new Error('Audius 返回了无法解析的内容') }
  if (!Array.isArray(rows)) return []
  const tracks: MusicTrack[] = []
  for (const value of rows) {
    if (!value || typeof value !== 'object') continue
    const row = value as Record<string, unknown>
    const id = text(row.id)
    if (!id) continue
    const user = (row.user ?? {}) as Record<string, unknown>
    const artist = text(user.name) || text(user.handle)
    const duration = Number(row.duration)
    tracks.push({
      key: `audius:${id}`,
      provider: 'audius',
      source: 'audius',
      id,
      title: text(row.title) || '未知歌曲',
      artists: artist ? [artist] : [],
      album: text(row.genre),
      duration: Number.isFinite(duration) && duration > 0 ? duration : undefined,
      pic: artworkUrl(row),
    })
  }
  return tracks
}

export async function audiusSearch(keyword: string, page = 1): Promise<MusicTrack[]> {
  const offset = Math.max(0, page - 1) * 24
  const url = `${AUDIUS_API}/tracks/search?query=${encodeURIComponent(keyword)}&app_name=${APP_NAME}&limit=24&offset=${offset}`
  const res = await musicFetch({ url, headers: { accept: 'application/json' } })
  if (res.status < 200 || res.status >= 300) throw new Error(`Audius 搜索失败（HTTP ${res.status}）`)
  return parseAudiusTracks(res.text)
}

/** Audius 的播放地址就是流接口本身（会 302 到内容节点），由内置通道跟随跳转取回 mp3。 */
export async function audiusResolve(id: string): Promise<{ url: string; quality: string }> {
  return { url: `${AUDIUS_API}/tracks/${encodeURIComponent(id)}/stream?app_name=${APP_NAME}`, quality: 'MP3' }
}