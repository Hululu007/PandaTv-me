// iTunes Search API（Apple 官方公开接口，无需 key）：作为最稳定的兜底音源，提供 30 秒试听片段（previewUrl，AAC）。
// 搜索接口带 CORS 头，但试听音频所在的 audio-ssl.itunes.apple.com 不返回 Access-Control-Allow-Origin，
// 所以纯静态网页版不可用（needsProxy），桌面端 / 手机端走内置通道取字节后以 Blob 播放。
import { musicFetch } from './http'
import type { MusicTrack } from './types'

const ITUNES_API = 'https://itunes.apple.com'

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** artworkUrl100 形如 .../100x100bb.jpg，换成 300x300bb.jpg 做列表封面更清晰。 */
function artwork(value: string): string | undefined {
  return value ? value.replace(/\/\d+x\d+bb\./, '/300x300bb.') : undefined
}

export function parseItunesTracks(body: string): MusicTrack[] {
  let rows: unknown
  try { rows = (JSON.parse(body) as { results?: unknown }).results } catch { throw new Error('iTunes 返回了无法解析的内容') }
  if (!Array.isArray(rows)) return []
  const tracks: MusicTrack[] = []
  for (const value of rows) {
    if (!value || typeof value !== 'object') continue
    const row = value as Record<string, unknown>
    const id = row.trackId === undefined || row.trackId === null ? '' : String(row.trackId)
    // 只要带试听的单曲；同一搜索里会混入没有 previewUrl 的音乐视频。
    if (!id || row.kind !== 'song' || !text(row.previewUrl)) continue
    const millis = Number(row.trackTimeMillis)
    tracks.push({
      key: `itunes:${id}`,
      provider: 'itunes',
      source: 'itunes',
      id,
      title: text(row.trackName) || '未知歌曲',
      artists: text(row.artistName) ? [text(row.artistName)] : [],
      album: text(row.collectionName),
      duration: Number.isFinite(millis) && millis > 0 ? Math.round(millis / 1000) : undefined,
      pic: artwork(text(row.artworkUrl100)),
    })
  }
  return tracks
}

export async function itunesSearch(keyword: string): Promise<MusicTrack[]> {
  const url = `${ITUNES_API}/search?term=${encodeURIComponent(keyword)}&media=music&entity=song&limit=25`
  const res = await musicFetch({ url, headers: { accept: 'application/json' } })
  if (res.status < 200 || res.status >= 300) throw new Error(`iTunes 搜索失败（HTTP ${res.status}）`)
  return parseItunesTracks(res.text)
}

export async function itunesResolve(id: string): Promise<{ url: string; quality: string }> {
  const url = `${ITUNES_API}/lookup?id=${encodeURIComponent(id)}&entity=song`
  const res = await musicFetch({ url, headers: { accept: 'application/json' } })
  if (res.status < 200 || res.status >= 300) throw new Error(`iTunes 取址失败（HTTP ${res.status}）`)
  let rows: unknown
  try { rows = (JSON.parse(res.text) as { results?: unknown }).results } catch { throw new Error('iTunes 返回了无法解析的内容') }
  const preview = Array.isArray(rows) ? text((rows[0] as Record<string, unknown> | undefined)?.previewUrl) : ''
  if (!preview) throw new Error('iTunes 暂无可试听片段')
  return { url: preview, quality: '30 秒试听' }
}