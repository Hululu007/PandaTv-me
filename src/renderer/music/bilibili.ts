// B 站音乐（bilibili）：wbi 签名搜索 + dash 音频直链。
// 参考公开文档与开源实现（SocialSisterYi/bilibili-API-collect、lx-music 的 B 站接口），
// 所有请求都需要 Referer: https://www.bilibili.com/ 与浏览器 UA，因此走应用内置 HTTP 代理。
import { md5Hex } from '../../shared/hash'
import { musicFetch, MUSIC_UA } from './http'
import type { MusicTrack } from './types'

const API = 'https://api.bilibili.com'
const REFERER = 'https://www.bilibili.com/'
const MIXIN = [46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52]

const baseHeaders = () => ({ 'user-agent': MUSIC_UA, referer: REFERER, origin: 'https://www.bilibili.com' })

let cookie = ''
let wbiKey: { img: string; sub: string } | null = null
let wbiAt = 0

async function biliJson<T>(url: string, headers: Record<string, string> = {}): Promise<T> {
  const res = await musicFetch({ url, headers: { ...baseHeaders(), ...(cookie ? { cookie } : {}), ...headers } })
  if (res.status < 200 || res.status >= 300) throw new Error(`B 站接口异常（HTTP ${res.status}）`)
  try { return JSON.parse(res.text) as T } catch { throw new Error('B 站接口返回异常') }
}

async function ensureCookie(): Promise<void> {
  if (cookie) return
  try {
    const spi = await biliJson<{ code: number; data?: { b_3?: string; b_4?: string } }>(`${API}/x/frontend/finger/spi`)
    if (spi.code === 0 && spi.data?.b_3) cookie = `buvid3=${spi.data.b_3}${spi.data.b_4 ? `; buvid4=${spi.data.b_4}` : ''}`
  } catch { /* 没有指纹 cookie 时搜索仍可能成功 */ }
}

async function ensureWbi(): Promise<{ img: string; sub: string }> {
  if (wbiKey && Date.now() - wbiAt < 6 * 60 * 60 * 1000) return wbiKey
  const nav = await biliJson<{ data?: { wbi_img?: { img_url?: string; sub_url?: string } } }>(`${API}/x/web-interface/nav`)
  const img = nav.data?.wbi_img?.img_url?.split('/').pop()?.split('.')[0] ?? ''
  const sub = nav.data?.wbi_img?.sub_url?.split('/').pop()?.split('.')[0] ?? ''
  if (!img || !sub) throw new Error('B 站 wbi 密钥获取失败')
  wbiKey = { img, sub }
  wbiAt = Date.now()
  return wbiKey
}

export function wbiSign(params: Record<string, string>, keys: { img: string; sub: string }, wts = Math.floor(Date.now() / 1000)): string {
  const raw = keys.img + keys.sub
  const mixin = MIXIN.map(index => raw[index] ?? '').join('').slice(0, 32)
  const query = new URLSearchParams({ ...params, wts: String(wts) })
  const items = [...query.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value.replace(/[!'()*]/g, ch => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`))}`)
    .join('&')
  return `${items}&w_rid=${md5Hex(mixin + items)}`
}

function parseDuration(value: unknown): number | undefined {
  if (typeof value === 'number') return value > 0 ? value : undefined
  if (typeof value !== 'string') return undefined
  const parts = value.split(':').map(Number)
  if (!parts.length || parts.some(n => !Number.isFinite(n))) return undefined
  return parts.reduce((total, part) => total * 60 + part, 0)
}

export async function bilibiliSearch(keyword: string, page = 1): Promise<MusicTrack[]> {
  await ensureCookie()
  const keys = await ensureWbi()
  const query = wbiSign({ search_type: 'video', keyword, page: String(page), page_size: '24' }, keys)
  const data = await biliJson<{ code: number; message?: string; data?: { result?: Array<Record<string, unknown>> } }>(
    `${API}/x/web-interface/wbi/search/type?${query}`)
  if (data.code !== 0) throw new Error(data.message ? `B 站搜索失败：${data.message}` : 'B 站搜索失败')
  const tracks: MusicTrack[] = []
  for (const item of data.data?.result ?? []) {
    const bvid = typeof item.bvid === 'string' ? item.bvid : ''
    if (!bvid) continue
    const title = String(item.title ?? '未知视频').replace(/<[^>]+>/g, '').trim()
    const pic = typeof item.pic === 'string' ? (item.pic.startsWith('//') ? `https:${item.pic}` : item.pic) : ''
    tracks.push({
      key: `bilibili:${bvid}`,
      provider: 'bilibili',
      source: bvid,
      id: bvid,
      title,
      artists: [String(item.author ?? '未知 UP 主')],
      album: 'B 站',
      duration: parseDuration(item.duration),
      pic,
    })
  }
  return tracks
}

type BiliAudio = { id?: number; bandwidth?: number; baseUrl?: string; base_url?: string }

export async function bilibiliResolve(bvid: string): Promise<{ url: string; quality: string }> {
  await ensureCookie()
  const view = await biliJson<{ code: number; message?: string; data?: { cid?: number; pages?: Array<{ cid?: number }> } }>(
    `${API}/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`)
  if (view.code !== 0) throw new Error(view.message ? `B 站视频不可用：${view.message}` : 'B 站视频不可用')
  const cid = view.data?.cid ?? view.data?.pages?.[0]?.cid
  if (!cid) throw new Error('B 站视频缺少 cid')
  const play = await biliJson<{ code: number; message?: string; data?: { dash?: { audio?: BiliAudio[] }; durl?: Array<{ url?: string }> } }>(
    `${API}/x/player/playurl?bvid=${encodeURIComponent(bvid)}&cid=${cid}&fnval=16&fnver=0&fourk=1`)
  if (play.code !== 0) throw new Error(play.message ? `B 站音频不可用：${play.message}` : 'B 站音频不可用')
  const audios = (play.data?.dash?.audio ?? []).filter(item => item.baseUrl || item.base_url)
  if (!audios.length) {
    const durl = play.data?.durl?.[0]?.url
    if (durl) return { url: durl, quality: 'durl' }
    throw new Error('该视频没有可用的音频流')
  }
  audios.sort((a, b) => (b.bandwidth ?? 0) - (a.bandwidth ?? 0))
  const picked = audios[0]!
  const id = picked.id ?? 0
  const quality = id === 30280 ? '192' : id === 30232 ? '132' : id === 30216 ? '64' : String(Math.round((picked.bandwidth ?? 0) / 1000))
  return { url: (picked.baseUrl || picked.base_url)!, quality }
}

/** B 站 CDN 校验 Referer，取字节时要带上。 */
export const BILIBILI_AUDIO_HEADERS = { referer: REFERER, 'user-agent': MUSIC_UA, origin: 'https://www.bilibili.com' }