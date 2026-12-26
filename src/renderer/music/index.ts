// Music Lab 的曲库调度：把「音源 → 搜索 → 取播放地址 → 取音频字节」串起来。
// 音源：
//   1. GD 音乐台（gdstudio，接入自 music-festival-react 的签名协议）：网易云 / TIDAL / JOOX / Apple Music / YouTube Music / Embeat
//   2. B 站音乐（bilibili wbi 搜索 + dash 音频流；接口用法参考 bilibili-API-collect / LX Music）
//   3. 酷我音乐（Listen1 / LX Music 长期使用的公开接口）
//   4. Audius（开源去中心化音乐平台公开 API，全曲，带 CORS）
//   5. iTunes 试听（Apple 官方 Search API，30 秒试听片段，最稳兜底）
//   6. 酷狗音乐（移植自开源项目 KugouMusic.NET 的搜索 / 取址 / 扫码登录协议；播放需扫码登录）
//   7. 千千音乐（协议提取自 mytv-android/myMusic 的 QianqianProvider：搜索 + tracklink 直链，无损起）
//   8. 咪咕音乐（协议提取自 mytv-android/myMusic 的 MiguProvider：搜索 + listen-url，免登录通常只有 PQ）
import { BILIBILI_AUDIO_HEADERS, bilibiliResolve, bilibiliSearch } from './bilibili'
import { gdCover, gdResolve, gdSearch } from './gd'
import { hasMusicProxy, musicFetch, MUSIC_UA } from './http'
export { hasMusicProxy }
import { kuwoResolve, kuwoSearch } from './kuwo'
import { audiusResolve, audiusSearch } from './audius'
import { itunesResolve, itunesSearch } from './itunes'
import { kugouResolve, kugouSearch } from './kugou'
import { qianqianResolve, qianqianSearch } from './qianqian'
import { miguResolve, miguSearch } from './migu'
import type { MusicQuality, MusicSourceOption, MusicTrack } from './types'

export type { MusicQuality, MusicSourceOption, MusicTrack }

export const MUSIC_SOURCES: MusicSourceOption[] = [
  { id: 'gd-netease', label: '网易云音乐', short: '网易', provider: 'gd', qualities: ['128', '192', '320', '740', '999'], needsProxy: true },
  { id: 'gd-tidal', label: 'TIDAL', short: 'TIDAL', provider: 'gd', qualities: ['128', '192', '320'], needsProxy: true },
  { id: 'gd-joox', label: 'JOOX', short: 'JOOX', provider: 'gd', qualities: ['128', '192', '320', '740', '999'], needsProxy: true },
  { id: 'gd-apple', label: 'Apple Music', short: 'Apple', provider: 'gd', qualities: ['128', '192', '320'], needsProxy: true },
  { id: 'gd-ytmusic', label: 'YouTube Music', short: 'YTM', provider: 'gd', qualities: ['128', '192'], needsProxy: true },
  { id: 'gd-embeat', label: 'Embeat', short: 'Embeat', provider: 'gd', qualities: ['128', '192', '320'], needsProxy: true },
  { id: 'bilibili', label: 'B 站音乐', short: 'B 站', provider: 'bilibili', needsProxy: true },
  { id: 'kuwo', label: '酷我音乐', short: '酷我', provider: 'kuwo', qualities: ['128', '192', '320'], needsProxy: true },
  { id: 'audius', label: 'Audius', short: 'Audius', provider: 'audius' },
  { id: 'itunes', label: 'iTunes 试听', short: 'iTunes', provider: 'itunes', needsProxy: true },
  { id: 'kugou', label: '酷狗音乐', short: '酷狗', provider: 'kugou', qualities: ['128', '320', '740', '999'], needsProxy: true },
  { id: 'qianqian', label: '千千音乐', short: '千千', provider: 'qianqian', qualities: ['128', '320', '740'] },
  { id: 'migu', label: '咪咕音乐', short: '咪咕', provider: 'migu', qualities: ['128', '320', '740'], needsProxy: true },
]

export function findSource(id: string): MusicSourceOption {
  return MUSIC_SOURCES.find(item => item.id === id) ?? MUSIC_SOURCES[0]!
}

/** 独立网页版没有本地代理时，B 站与酷我不可用（接口不带 CORS 头）。 */
export function sourceAvailable(source: MusicSourceOption): boolean {
  return !source.needsProxy || hasMusicProxy()
}

export async function searchMusic(sourceId: string, keyword: string, page = 1): Promise<MusicTrack[]> {
  const source = findSource(sourceId)
  const word = keyword.trim()
  if (!word) return []
  if (source.provider === 'gd') return gdSearch(source.id.replace(/^gd-/, ''), word, page)
  if (source.provider === 'bilibili') return bilibiliSearch(word, page)
  if (source.provider === 'audius') return audiusSearch(word, page)
  if (source.provider === 'itunes') return page > 1 ? [] : itunesSearch(word)
  if (source.provider === 'kugou') return kugouSearch(word, page)
  if (source.provider === 'qianqian') return qianqianSearch(word, page)
  if (source.provider === 'migu') return miguSearch(word, page)
  return kuwoSearch(word, page)
}

export async function resolveMusic(track: MusicTrack, quality: MusicQuality | string = '320'): Promise<{ url: string; quality: string }> {
  if (track.provider === 'gd') return gdResolve(track.source, track.id, quality)
  if (track.provider === 'bilibili') return bilibiliResolve(track.id)
  if (track.provider === 'audius') return audiusResolve(track.id)
  if (track.provider === 'itunes') return itunesResolve(track.id)
  if (track.provider === 'kugou') return kugouResolve(track, quality)
  if (track.provider === 'qianqian') return qianqianResolve(track.id, quality)
  if (track.provider === 'migu') return miguResolve(track.id, quality)
  return kuwoResolve(track.id, quality)
}

export async function coverUrl(track: MusicTrack): Promise<string> {
  if (track.pic?.startsWith('http')) return track.pic
  if (track.provider === 'gd' && track.pic) return gdCover(track.source, track.pic)
  return ''
}

export function audioHeaders(track: MusicTrack): Record<string, string> {
  if (track.provider === 'bilibili') return { ...BILIBILI_AUDIO_HEADERS }
  return { 'user-agent': MUSIC_UA }
}

/**
 * 取音频字节：统一走内置代理后再用 Blob URL 播放，
 * 这样 B 站 CDN 的 Referer 校验、Electron 渲染层的 CSP、以及不返回 CORS 头的 CDN 都不成问题。
 */
export async function fetchAudio(track: MusicTrack, url: string): Promise<Uint8Array> {
  const res = await musicFetch({ url, headers: audioHeaders(track), binary: true })
  if (res.status < 200 || res.status >= 300 || !res.bytes?.length) throw new Error(`音频下载失败（HTTP ${res.status}）`)
  return res.bytes
}