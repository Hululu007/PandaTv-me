// 酷狗音乐（kugou）：接口协议移植自开源项目 KugouMusic.NET（Linsxyx，MIT，即 KA Music / KuGou.Net SDK）。
//   · 搜索 https://complexsearch.kugou.com/v3/search/song （免登录；签名 = MD5(salt + 按键名排序的 k=v + salt)）
//   · 取播放地址 https://trackercdn.kugou.com/v5/url （必须登录：token + userid；未登录返回 errcode 20028 本次请求需要验证）
//   · 登录 https://login-user.kugou.com/v2/qrcode 取二维码 → /v2/get_userinfo_qrcode 轮询（data.status 4 即成功，返回 token / userid）
// 登录态（token + userid + 昵称）保存在本地，退出或失效后需要重新扫码。
import { md5Hex } from '../../shared/hash'
import { musicFetch } from './http'
import type { MusicTrack } from './types'

const APPID = '3116'
const CLIENTVER = '11440'
const SIGN_SALT = 'LnT6xpN3khm36zse0QzvmgTZ3waWdRSA'
const V5_KEY_SALT = '185672dd44712f60bb1736df5a377e82'
const WEB_SALT = 'NVPh5oo715z5DIWAeQlhMDsWXXQV4hwt'
const KUGOU_UA = 'Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi'
const SESSION_KEY = 'panda-music-kugou-session'

export type KugouSession = { token: string; userid: string; nickname?: string; pic?: string }

const headers = () => ({ 'user-agent': KUGOU_UA })
const nowSec = () => String(Math.floor(Date.now() / 1000))
const query = (params: Record<string, string>) => Object.entries(params).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&')

/** 设备指纹：mid = 十进制化的 MD5(dfid)，uuid = MD5(dfid + mid)。未登录统一用 "-"。 */
function device(dfid = '-') {
  const mid = BigInt('0x' + md5Hex(dfid)).toString(10)
  return { dfid, mid, uuid: md5Hex(dfid + mid) }
}

/** 通用签名：salt + 按键名（UTF-16 序）排序的 k=v 拼接 + salt 的 MD5。 */
export function kugouSign(params: Record<string, string>, salt = SIGN_SALT): string {
  const raw = salt + Object.keys(params).sort().map(key => `${key}=${params[key]}`).join('') + salt
  return md5Hex(raw)
}

export function kugouSession(): KugouSession | null {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(SESSION_KEY) : null
    if (!raw) return null
    const value = JSON.parse(raw) as Partial<KugouSession>
    return value.token && value.userid ? { token: value.token, userid: String(value.userid), nickname: value.nickname, pic: value.pic } : null
  } catch { return null }
}

function saveSession(session: KugouSession | null) {
  try {
    if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session))
    else localStorage.removeItem(SESSION_KEY)
  } catch { /* 隐私模式下存不了登录态时仍然可以本次使用 */ }
}

export function logoutKugou() { saveSession(null) }

type KugouJson = Record<string, unknown>

async function kugouJson(url: string): Promise<KugouJson> {
  const res = await musicFetch({ url, headers: headers() })
  if (res.status < 200 || res.status >= 300) throw new Error(`酷狗接口异常（HTTP ${res.status}）`)
  try { return JSON.parse(res.text) as KugouJson } catch { throw new Error('酷狗接口返回异常') }
}

// ---------------------------------------------------------------- 搜索

export interface KugouRow { FileName?: string; SingerName?: string; AlbumName?: string; FileHash?: string; Duration?: number; Image?: string
  HQ?: { Hash?: string }; SQ?: { Hash?: string }; Res?: { Hash?: string } }

export function parseKugouSearch(text: string): MusicTrack[] {
  let json: { data?: { lists?: unknown } }
  try { json = JSON.parse(text) as typeof json } catch { throw new Error('酷狗搜索返回异常') }
  const rows = Array.isArray(json.data?.lists) ? json.data.lists as KugouRow[] : []
  const tracks: MusicTrack[] = []
  for (const row of rows) {
    const hash = (row.FileHash ?? '').trim().toLowerCase()
    if (!hash) continue
    const image = (row.Image ?? '').replace('{size}', '400')
    const duration = Number(row.Duration)
    // 高品 / 无损 / Hi-Res 的 hash 另存在 hashes 里，播放时按所选音质挑对应文件。
    const hashes: Record<string, string> = {}
    if (row.HQ?.Hash) hashes['320'] = row.HQ.Hash.toLowerCase()
    if (row.SQ?.Hash) hashes['740'] = row.SQ.Hash.toLowerCase()
    if (row.Res?.Hash) hashes['999'] = row.Res.Hash.toLowerCase()
    tracks.push({
      key: `kugou:${hash}`,
      provider: 'kugou',
      source: 'kugou',
      id: hash,
      title: (row.FileName ?? '').trim() || '未知歌曲',
      artists: (row.SingerName ?? '').split(/[、&]/).map(name => name.trim()).filter(Boolean),
      album: (row.AlbumName ?? '').trim(),
      duration: Number.isFinite(duration) && duration > 0 ? duration : undefined,
      pic: /^https?:\/\//i.test(image) ? image : undefined,
      hashes: Object.keys(hashes).length ? hashes : undefined,
    })
  }
  return tracks
}

export async function kugouSearch(keyword: string, page = 1): Promise<MusicTrack[]> {
  const session = kugouSession()
  const params: Record<string, string> = {
    keyword, page: String(page), pagesize: '24', platform: 'AndroidFilter', iscorrection: '1',
    appid: APPID, clientver: CLIENTVER, ...device(), userid: session?.userid ?? '0', clienttime: nowSec(),
  }
  params.signature = kugouSign(params)
  const json = await kugouJson(`https://complexsearch.kugou.com/v3/search/song?${query(params)}`)
  return parseKugouSearch(JSON.stringify(json))
}

// ---------------------------------------------------------------- 播放地址

/** 酷狗按音质对应不同 hash：128 → 默认文件，320 → HQ，740(flac) → SQ，999(hi-res) → Res；缺档时自动降级。 */
export async function kugouResolve(track: Pick<MusicTrack, 'id' | 'hashes'>, quality = '320'): Promise<{ url: string; quality: string }> {
  const session = kugouSession()
  if (!session) throw new Error('酷狗播放需要先扫码登录')
  const hashes = track.hashes ?? {}
  const level: 'high' | 'flac' | '320' | '128' = quality === '999' && hashes['999'] ? 'high'
    : Number(quality) >= 740 && hashes['740'] ? 'flac'
      : Number(quality) >= 320 && hashes['320'] ? '320' : '128'
  const fileHash = (level === 'high' ? hashes['999'] : level === 'flac' ? hashes['740'] : level === '320' ? hashes['320'] : track.id)!.toLowerCase()
  const dev = device(md5Hex(session.token).slice(0, 24))
  const params: Record<string, string> = {
    album_id: '0', area_code: '1', hash: fileHash, ssa_flag: 'is_fromtrack', version: CLIENTVER,
    page_id: '967177915', quality: level, album_audio_id: '0', behavior: 'play', pid: '411', cmd: '26', pidversion: '3001',
    IsFreePart: '0', ppage_id: '356753938,823673182,967485191', cdnBackup: '1', kcard: '0', module: '',
    appid: APPID, clientver: CLIENTVER, dfid: dev.dfid, mid: dev.mid, uuid: dev.uuid, userid: session.userid, clienttime: nowSec(),
  }
  params.key = md5Hex(`${fileHash}${V5_KEY_SALT}${APPID}${dev.mid}${session.userid}`)
  params.signature = kugouSign(params)
  const json = await kugouJson(`https://trackercdn.kugou.com/v5/url?${query(params)}`)
  const url = Array.isArray(json.url) ? String(json.url[0] ?? '') : ''
  const backup = Array.isArray(json.backup_url) ? String(json.backup_url[0] ?? '') : ''
  if (!url && !backup) {
    if (Number(json.errcode ?? 0) === 20028) { logoutKugou(); throw new Error('酷狗登录已失效，请重新扫码登录') }
    throw new Error('酷狗暂无该歌曲的播放地址（可能需要 VIP）')
  }
  return { url: url || backup, quality: level === 'high' ? '999' : level === 'flac' ? '740' : level }
}

// ---------------------------------------------------------------- 扫码登录

export interface KugouQr { key: string; image: string }

export async function kugouQrCode(): Promise<KugouQr> {
  const params: Record<string, string> = {
    appid: '1001', clientver: '11040', type: '1', plat: '4', srcappid: '2919',
    qrcode_txt: 'https://h5.kugou.com/apps/loginQRCode/html/index.html?appid=3116&',
    ...device(), userid: '0', clienttime: nowSec(),
  }
  params.signature = kugouSign(params, WEB_SALT)
  const json = await kugouJson(`https://login-user.kugou.com/v2/qrcode?${query(params)}`)
  const data = (json.data ?? {}) as { qrcode?: string; qrcode_img?: string }
  if (!data.qrcode || !data.qrcode_img) throw new Error('酷狗登录二维码获取失败')
  return { key: data.qrcode, image: data.qrcode_img }
}

export type KugouQrState = { state: 'waiting' | 'scanned' | 'expired' | 'success' | 'unknown'; session?: KugouSession }

export function parseKugouQrPoll(json: KugouJson): KugouQrState {
  const errorCode = Number(json.error_code ?? 0)
  if (Number(json.status) !== 1) {
    if (errorCode === 20010) return { state: 'waiting' }
    if (errorCode === 20011) return { state: 'scanned' }
    if (errorCode === 20012) return { state: 'expired' }
    return { state: 'unknown' }
  }
  const data = (json.data ?? {}) as { status?: number; token?: string; userid?: number | string; nickname?: string; pic?: string }
  const status = Number(data.status ?? 0)
  if (status === 4 && data.token && data.userid !== undefined) {
    return { state: 'success', session: { token: data.token, userid: String(data.userid), nickname: data.nickname, pic: data.pic } }
  }
  if (status === 2) return { state: 'scanned' }
  if (status === 1) return { state: 'waiting' }
  if (status === 0) return { state: 'expired' }
  return { state: 'unknown' }
}

export async function kugouQrPoll(key: string): Promise<KugouQrState> {
  const params: Record<string, string> = { plat: '4', appid: APPID, srcappid: '2919', qrcode: key }
  params.signature = kugouSign(params, WEB_SALT)
  const result = parseKugouQrPoll(await kugouJson(`https://login-user.kugou.com/v2/get_userinfo_qrcode?${query(params)}`))
  if (result.state === 'success' && result.session) saveSession(result.session)
  return result
}