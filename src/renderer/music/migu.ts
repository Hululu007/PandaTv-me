// 咪咕音乐（migu）：协议提取自开源项目 mytv-android/myMusic 的 MiguProvider（免登录部分）。
//   · 搜索 https://pd.musicapp.migu.cn/MIGUM2.0/v1.0/content/search_all.do?ua=Android_migu&version=5.0.1&text=…
//   · 取址 https://c.musicapp.migu.cn/MIGUM2.0/v2.1/content/listen-url?netType=01&resourceType=2&contentId=…&toneFlag=…
//     （需要请求头 channel / version，否则返回 299999）
//   · 未登录时一般只有 PQ（128K 标准音质）能拿到直链，HQ/SQ 需要登录 / VIP → 按 SQ → HQ → PQ 逐档尝试并降级
//   · 咪咕 CDN 不带 CORS 头，纯静态网页版不可用（needsProxy）
import { musicFetch } from './http'
import type { MusicTrack } from './types'

const SEARCH_URL = 'https://pd.musicapp.migu.cn/MIGUM2.0/v1.0/content/search_all.do'
const LISTEN_URL = 'https://c.musicapp.migu.cn/MIGUM2.0/v2.1/content/listen-url'
const SEARCH_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 9_1 like Mac OS X) AppleWebKit/601.1.46 (KHTML, like Gecko) Version/9.0 Mobile/13B143 Safari/601.1'
const ANDROID_UA = 'Android_migu/7.41.13 okhttp/3.12.13'
const SEARCH_SWITCH = JSON.stringify({ song: 1, album: 0, singer: 0, tagSong: 0, mvSong: 0, songlist: 0, bestShow: 1 })

const query = (params: Record<string, string>) => Object.entries(params).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&')

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

interface MiguRow {
  name?: string; songName?: string; contentId?: string; duration?: number | string
  singers?: Array<{ name?: string }>
  albums?: Array<{ name?: string; img?: string }>
  imgItems?: Array<{ img?: string }>
}

export function parseMiguSearch(body: string): MusicTrack[] {
  let json: { songResultData?: { result?: unknown } }
  try { json = JSON.parse(body) as typeof json } catch { throw new Error('咪咕搜索返回异常') }
  const rows = Array.isArray(json.songResultData?.result) ? json.songResultData.result as MiguRow[] : []
  const tracks: MusicTrack[] = []
  for (const row of rows) {
    const id = text(row.contentId)
    if (!id) continue
    const duration = Number(row.duration)
    const pic = text(row.albums?.[0]?.img) || text(row.imgItems?.[0]?.img) || undefined
    tracks.push({
      key: `migu:${id}`,
      provider: 'migu',
      source: 'migu',
      id,
      title: text(row.name) || text(row.songName) || '未知歌曲',
      artists: (row.singers ?? []).map(item => text(item.name)).filter(Boolean),
      album: text(row.albums?.[0]?.name),
      duration: Number.isFinite(duration) && duration > 0 ? duration : undefined,
      pic: pic && /^https?:\/\//i.test(pic) ? pic : undefined,
    })
  }
  return tracks
}

export async function miguSearch(keyword: string, page = 1): Promise<MusicTrack[]> {
  const url = `${SEARCH_URL}?${query({ ua: 'Android_migu', version: '5.0.1', text: keyword, pageNo: String(page), pageSize: '24', searchSwitch: SEARCH_SWITCH })}`
  const res = await musicFetch({ url, headers: { 'user-agent': SEARCH_UA, referer: 'http://music.migu.cn/' } })
  if (res.status < 200 || res.status >= 300) throw new Error(`咪咕搜索失败（HTTP ${res.status}）`)
  return parseMiguSearch(res.text)
}

interface MiguListen { code?: string; data?: { url?: string; formatType?: string } }

/** 未登录一般只能拿到 PQ；SQ → HQ → PQ 逐档尝试（音质档 999/740 → SQ，320/192 → HQ，128 → PQ）。 */
export async function miguResolve(contentId: string, quality = '320'): Promise<{ url: string; quality: string }> {
  const tones = Number(quality) >= 740 ? ['SQ', 'HQ', 'PQ'] : Number(quality) >= 192 ? ['HQ', 'PQ'] : ['PQ']
  const headers = { 'user-agent': ANDROID_UA, referer: 'https://music.migu.cn/', channel: '0146832', version: '7.41.13' }
  for (const tone of tones) {
    const url = `${LISTEN_URL}?${query({ netType: '01', resourceType: '2', contentId, toneFlag: tone })}`
    const res = await musicFetch({ url, headers })
    if (res.status < 200 || res.status >= 300) continue
    let json: MiguListen
    try { json = JSON.parse(res.text) as MiguListen } catch { continue }
    const link = text(json.data?.url)
    if (!link || !/^https?:\/\//i.test(link)) continue
    return { url: link, quality: tone === 'SQ' ? '740' : tone === 'HQ' ? '320' : '128' }
  }
  throw new Error('咪咕暂无该歌曲的免费播放地址（HQ/SQ 需要登录或 VIP）')
}