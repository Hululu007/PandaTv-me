import { net } from 'electron'

/**
 * Music Lab 的受限 HTTP 通道。
 * 渲染层只允许访问音乐音源域名；请求头与返回头都走白名单，避免把 IPC 变成任意代理。
 */
export type MusicFetchInput = { url: string; method?: 'GET' | 'POST'; headers?: Record<string, string>; body?: string; binary?: boolean }
export type MusicFetchResult = { status: number; headers: Record<string, string>; text: string; bytes?: Uint8Array }

// 音乐平台的音频 CDN 域名各不相同（GD 的音频可能落在各家上游 CDN 上），
// 因此只限制协议（https）并屏蔽环回 / 内网地址，防止这个 IPC 被当成访问本机服务的代理。
const PRIVATE_HOST = /^(localhost|0\.0\.0\.0|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?$)|(\.local|\.internal|\.localhost)$/i
const REQUEST_HEADERS = new Set(['accept', 'accept-language', 'content-type', 'cookie', 'origin', 'range', 'referer', 'user-agent', 'channel', 'version'])
const RESPONSE_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'location']
const MAX_BYTES = 48 * 1024 * 1024

export function musicHostAllowed(hostname: string): boolean {
  const host = hostname.toLowerCase()
  return Boolean(host) && !PRIVATE_HOST.test(host) && !host.endsWith('.local')
}

export async function musicFetch(input: unknown): Promise<MusicFetchResult> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('INVALID_INPUT')
  const raw = input as Record<string, unknown>
  if (typeof raw.url !== 'string' || raw.url.length > 4096) throw new Error('INVALID_INPUT')
  let url: URL
  try { url = new URL(raw.url) } catch { throw new Error('INVALID_INPUT') }
  if (url.protocol !== 'https:' || !musicHostAllowed(url.hostname)) throw new Error('INVALID_INPUT')

  const method = raw.method === 'POST' ? 'POST' : 'GET'
  const headers: Record<string, string> = {}
  if (raw.headers && typeof raw.headers === 'object' && !Array.isArray(raw.headers)) {
    for (const [key, value] of Object.entries(raw.headers as Record<string, unknown>).slice(0, 16)) {
      const name = key.toLowerCase()
      if (!REQUEST_HEADERS.has(name) || typeof value !== 'string' || value.length > 2048) continue
      headers[name] = value
    }
  }
  const body = method === 'POST' && typeof raw.body === 'string' ? raw.body.slice(0, 20000) : undefined
  const init: RequestInit = { method, headers, redirect: 'follow', signal: AbortSignal.timeout(20000), ...(body !== undefined ? { body } : {}) }
  // GD 音乐台在 Cloudflare 后面：走 Chromium 网络栈（net.fetch）比 Node 的 TLS 指纹更容易通过校验。
  const response = url.hostname.endsWith('gdstudio.org') ? await net.fetch(url.toString(), init) : await fetch(url.toString(), init)
  const buffer = await response.arrayBuffer()
  if (buffer.byteLength > MAX_BYTES) throw new Error('INVALID_INPUT')
  const binary = raw.binary === true
  const picked: Record<string, string> = {}
  for (const name of RESPONSE_HEADERS) {
    const value = response.headers.get(name)
    if (value !== null) picked[name] = value
  }
  return {
    status: response.status,
    headers: picked,
    text: binary ? '' : new TextDecoder('utf-8').decode(buffer),
    ...(binary ? { bytes: new Uint8Array(buffer) } : {}),
  }
}