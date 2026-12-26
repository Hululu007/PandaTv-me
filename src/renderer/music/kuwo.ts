// 酷我音乐（kuwo）：搜索与取址用的是 Listen1（MIT，12k★）与洛雪音乐（LX Music，56k★）里长期在用的公开接口。
// 接口不返回 CORS 头，所以通过应用内置 HTTP 代理请求。
import { musicFetch, MUSIC_UA } from './http'
import type { MusicTrack } from './types'

const REFERER = 'https://www.kuwo.cn/'

/** 酷我搜索返回的是单引号 JS 对象字面量，这里把 abslist 片段转成合法 JSON。 */
export function parseKuwoAbslist(text: string): Array<Record<string, unknown>> {
  const marker = text.search(/['"]abslist['"]\s*:\s*\[/)
  if (marker < 0) return []
  const start = text.indexOf('[', marker)
  let depth = 0, quote = '', out = '', escaped = false
  const begin = start
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i]!
    if (quote) {
      if (escaped) {
        out += ch === "'" ? "'" : ch === '\\' ? '\\\\' : `\\${ch}`
        escaped = false
        continue
      }
      if (ch === '\\') { escaped = true; continue }
      if (ch === quote) { out += '"'; quote = ''; continue }
      out += ch === '"' ? '\\"' : (ch === '\n' ? '\\n' : ch)
      continue
    }
    if (ch === "'") { quote = "'"; out += '"'; continue }
    if (ch === '"') { quote = '"'; out += '"'; continue }
    if (ch === '{' || ch === '[') depth += 1
    if (ch === '}' || ch === ']') {
      depth -= 1
      if (depth === 0) { out += ch; break }
    }
    out += ch
  }
  void begin
  try {
    const parsed = JSON.parse(out) as unknown
    return Array.isArray(parsed) ? parsed as Array<Record<string, unknown>> : []
  } catch {
    return []
  }
}

function clean(value: unknown): string {
  return String(value ?? '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
}

export async function kuwoSearch(keyword: string, page = 1): Promise<MusicTrack[]> {
  const pn = Math.max(0, page - 1) * 24
  const url = `https://search.kuwo.cn/r.s?all=${encodeURIComponent(keyword)}&ft=music&itemset=web_2013&client=kt&pn=${pn}&rn=24&rformat=json&encoding=utf8`
  const res = await musicFetch({ url, headers: { 'user-agent': MUSIC_UA, referer: REFERER } })
  if (res.status < 200 || res.status >= 300) throw new Error(`酷我搜索失败（HTTP ${res.status}）`)
  const rows = parseKuwoAbslist(res.text)
  const tracks: MusicTrack[] = []
  for (const row of rows) {
    const rid = clean(row.MUSICRID).replace(/^MUSIC_/, '') || clean(row.DC_TARGETID)
    if (!rid) continue
    const picShort = clean(row.web_albumpic_short)
    const duration = Number(clean(row.DURATION))
    tracks.push({
      key: `kuwo:${rid}`,
      provider: 'kuwo',
      source: 'kuwo',
      id: rid,
      title: clean(row.SONGNAME) || clean(row.NAME) || '未知歌曲',
      artists: clean(row.ARTIST).split('&').map(s => s.trim()).filter(Boolean),
      album: clean(row.ALBUM),
      duration: Number.isFinite(duration) && duration > 0 ? duration : undefined,
      pic: picShort ? `https://img2.kuwo.cn/star/albumcover/${picShort}` : (clean(row.PICPATH) || undefined),
    })
  }
  return tracks
}

export async function kuwoResolve(rid: string, quality: string | number = '320'): Promise<{ url: string; quality: string }> {
  const br = Number(quality) >= 320 ? '320kmp3' : Number(quality) >= 192 ? '192kmp3' : '128kmp3'
  const attempt = async (bitrate: string): Promise<string> => {
    const url = `https://antiserver.kuwo.cn/anti.s?type=convert_url&format=mp3&response=url&rid=MUSIC_${encodeURIComponent(rid)}&br=${bitrate}`
    const res = await musicFetch({ url, headers: { 'user-agent': MUSIC_UA, referer: REFERER } })
    const text = res.text.trim()
    return res.status >= 200 && res.status < 300 && /^https?:\/\//i.test(text) ? text : ''
  }
  let resolved = await attempt(br)
  let picked = br
  if (!resolved && br !== '128kmp3') { picked = '128kmp3'; resolved = await attempt(picked) }
  if (!resolved) throw new Error('酷我暂无该歌曲的播放地址')
  return { url: resolved, quality: picked.replace('kmp3', '') }
}