/** Music Lab 的统一曲目模型：搜索结果是它，播放与队列也都是它。 */
export type MusicProviderKind = 'gd' | 'bilibili' | 'kuwo' | 'audius' | 'itunes' | 'kugou' | 'qianqian' | 'migu'

export type MusicTrack = {
  /** 全局唯一的曲目键：`${provider}:${source}:${id}` */
  key: string
  provider: MusicProviderKind
  /** GD 为上游音源名（netease / tidal …）；B 站为 bvid；酷我为 rid */
  source: string
  /** 取播放地址用的 id：GD 是 url_id；B 站是 bvid；酷我是 rid */
  id: string
  title: string
  artists: string[]
  album: string
  duration?: number
  pic?: string
  lyricId?: string
  /** 同一首歌的其他音质文件哈希（酷狗：320 / 740 / 999 档） */
  hashes?: Record<string, string>
}

export type MusicSourceOption = {
  id: string
  label: string
  short: string
  provider: MusicProviderKind
  /** 该音源支持的音质档位（128 / 192 / 320 / 740 / 999） */
  qualities?: string[]
  /** 是否依赖应用内置的 HTTP 代理（独立网页版不可用） */
  needsProxy?: boolean
}

export type MusicQuality = '128' | '192' | '320' | '740' | '999'

export type ResolvedMusic = { url: string; quality: MusicQuality | string }