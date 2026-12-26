import type { MusicFetchResponse } from '../../shared/api'
import { isMobilePlatform } from '../device'

export const MUSIC_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'

/**
 * 是否真的有“本地代理”可用：
 *  · 桌面端：preload 注入了 `window.panda.music`（主进程 fetch，无 CORS 限制）；
 *  · 手机客户端：移动桥注入 `window.panda.music` 且带有原生宿主 token（走 127.0.0.1 回环代理）；
 *  · 纯静态网页版：`window.panda.music` 也存在，但没有 token，只是浏览器 fetch 的兜底，不算代理。
 */
export function hasMusicProxy(): boolean {
  if (typeof window === 'undefined' || !window.panda?.music) return false
  const native = (window as unknown as { __PANDA_NATIVE__?: { token?: string } }).__PANDA_NATIVE__
  return native ? Boolean(native.token) : true
}

function isDesktopShell(): boolean {
  const platform = typeof window !== 'undefined' ? window.panda?.app?.platform : undefined
  return Boolean(platform) && !isMobilePlatform(platform)
}

function decode(buffer: ArrayBuffer, binary: boolean, headers: Record<string, string>): MusicFetchResponse {
  return {
    status: 0,
    headers,
    text: binary ? '' : new TextDecoder('utf-8').decode(buffer),
    ...(binary ? { bytes: new Uint8Array(buffer) } : {}),
  }
}

/** 通过应用自己的 HTTP 通道请求（不受 CORS 限制；可在请求里带 UA / Referer / Cookie）。 */
export async function musicFetch(input: { url: string; method?: 'GET' | 'POST'; headers?: Record<string, string>; body?: string; binary?: boolean }): Promise<MusicFetchResponse> {
  if (window.panda?.music) return window.panda.music.fetch(input)
  // 独立网页版没有代理：退化为浏览器直连，是否可用取决于目标站是否允许跨域。
  const response = await fetch(input.url, {
    method: input.method ?? 'GET',
    headers: input.headers,
    body: input.body,
    cache: 'no-store',
    signal: AbortSignal.timeout(20000),
  })
  const headers: Record<string, string> = {}
  response.headers.forEach((value, key) => { headers[key.toLowerCase()] = value })
  const binary = input.binary === true
  const buffer = await response.arrayBuffer()
  return { ...decode(buffer, binary, headers), status: response.status }
}

/**
 * GD 音乐台在 Cloudflare 后面：桌面端交给主进程用 Chromium 网络栈（net.fetch）请求，
 * 移动端 WebView 与独立网页版直接走浏览器 fetch（同样带真实浏览器指纹）。
 */
export async function gdRequest(url: string): Promise<{ status: number; text: string }> {
  const headers = { accept: 'application/json' }
  if (isDesktopShell() && window.panda?.music) {
    const result = await window.panda.music.fetch({ url, headers })
    return { status: result.status, text: result.text }
  }
  try {
    const response = await fetch(url, { headers, cache: 'no-store', signal: AbortSignal.timeout(20000) })
    return { status: response.status, text: await response.text() }
  } catch {
    return { status: 0, text: '' }
  }
}

export async function gdTime(): Promise<number | null> {
  const { status, text } = await gdRequest('https://music.gdstudio.org/time')
  if (status !== 200) return null
  const seconds = Number(text.trim())
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null
}

export function sleep(ms: number): Promise<void> {
  return new Promise(resolve => { setTimeout(resolve, ms) })
}

/** 等价于 PHP 的 rawurlencode（GD 签名要求 ! ' ( ) * 也要编码）。 */
export function rawUrlEncode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, ch => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`)
}