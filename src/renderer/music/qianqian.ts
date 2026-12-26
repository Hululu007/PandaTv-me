// 千千音乐（qianqian，太合音乐 music.91q.com）：协议提取自开源项目 mytv-android/myMusic 的 QianqianProvider。
//   · 搜索 /v1/search?word=&type=1&pageNo=&pageSize=&appid=16073360
//   · 取流 /v1/song/tracklink?TSID=&appid=16073360&rate=3000|320|128|64（3000 = FLAC 无损）
//   · 签名：参数按 key 排序拼成 k=v&k=v + SECRET 后取 MD5 作为 sign；结果直接返回 CDN 直链（CDN 带 CORS *）
//   · isVip != 0 的歌曲拿不到完整地址（只有试听），搜索时直接跳过
import { md5Hex } from '../../shared/hash'
import { musicFetch, MUSIC_UA } from './http'
import type { MusicTrack } from './types'

const APP_ID = '16073360'
const SECRET = '0b50b02fd0d73a9c4c8c3a781c30845f'
const REFERER = 'https://music.91q.com/player'
const SEARCH_API = 'https://music.91q.com/v1/search'
const TRACK_LINK_API = 'https://music.91q.com/v1/song/tracklink'

const headers = () => ({ 'user-agent': MUSIC_UA, referer: REFERER })

function escape(value: string): string {
  return encodeURIComponent(value).replace(/%20/g, '+')
}

/** 千千签名：timestamp 也参与签名；密钥拼接在后、MD5 小写。 */
export function qianqianSign(params: Record<string, string>, nowSec = Math.floor(Date.now() / 1000)): string {
  const values: Record<string, string> = { ...params, timestamp: String(nowSec) }
  return md5Hex(Object.keys(values).sort().map(key => `${key}=${values[key]}`).join('&') + SECRET)
}

function signedUrl(base: string, params: Record<string, string>): string {
  const timestamp = Math.floor(Date.now() / 1000)
  const sign = qianqianSign(params, timestamp)
  const values: Record<string, string> = { ...params, timestamp: String(timestamp), sign }
  return `${base}?${Object.keys(values).sort().map(key => `${escape(key)}=${escape(values[key]!)}`).join('&')}`
}

interface QianqianArtist { name?: string }
interface QianqianTrack {
  TSID?: string; title?: string; duration?: number; pic?: string; albumTitle?: string; isVip?: number
  artist?: QianqianArtist[]
}

export function parseQianqianSearch(text: string): MusicTrack[] {
  let json: { data?: { typeTrack?: unknown } }
  try { json = JSON.parse(text) as typeof json } catch { throw new Error('千千音乐搜索返回异常') }
  const rows = Array.isArray(json.data?.typeTrack) ? json.data.typeTrack as QianqianTrack[] : []
  const tracks: MusicTrack[] = []
  for (const row of rows) {
    const id = (row.TSID ?? '').trim()
    if (!id || (row.isVip ?? 0) !== 0) continue
    const duration = Number(row.duration)
    tracks.push({
      key: `qianqian:${id}`,
      provider: 'qianqian',
      source: 'qianqian',
      id,
      title: (row.title ?? '').trim() || '未知歌曲',
      artists: (row.artist ?? []).map(item => (item.name ?? '').trim()).filter(Boolean),
      album: (row.albumTitle ?? '').trim(),
      duration: Number.isFinite(duration) && duration > 0 ? duration : undefined,
      pic: /^https?:\/\//i.test(row.pic ?? '') ? row.pic : undefined,
    })
  }
  return tracks
}

export async function qianqianSearch(keyword: string, page = 1): Promise<MusicTrack[]> {
  const url = signedUrl(SEARCH_API, { word: keyword, type: '1', pageNo: String(page), pageSize: '24', appid: APP_ID })
  const res = await musicFetch({ url, headers: headers() })
  if (res.status < 200 || res.status >= 300) throw new Error(`千千音乐搜索失败（HTTP ${res.status}）`)
  return parseQianqianSearch(res.text)
}

interface QianqianTrackLink { data?: { path?: string; format?: string; trailAudioInfo?: { path?: string } } }

/** 档位从高到低：999/740 → 无损 3000，320 → 320，192/128 → 128，其余 → 64；缺档依次降级。 */
export async function qianqianResolve(tsid: string, quality = '320'): Promise<{ url: string; quality: string }> {
  const ladder = Number(quality) >= 740 ? ['3000', '320', '128', '64']
    : Number(quality) >= 320 ? ['320', '128', '64']
      : Number(quality) >= 128 ? ['128', '64'] : ['64']
  for (const rate of ladder) {
    const url = signedUrl(TRACK_LINK_API, { TSID: tsid, appid: APP_ID, rate })
    const res = await musicFetch({ url, headers: headers() })
    if (res.status < 200 || res.status >= 300) continue
    let json: QianqianTrackLink
    try { json = JSON.parse(res.text) as QianqianTrackLink } catch { continue }
    const path = (json.data?.path ?? '').trim()
    if (!path) continue
    return { url: path, quality: rate === '3000' ? '740' : rate }
  }
  throw new Error('千千音乐暂无该歌曲的播放地址（可能需要 VIP）')
}