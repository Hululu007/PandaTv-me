// 从 KVideo 片源清单生成 Panda 的 play-sources.json。
// 用法：node scripts/sync-kvideo-sources.mjs [--source <清单地址>] [--out <输出文件>] [--check]
// 只收录 group 为 normal 的常规影视源，🔞 分组一律跳过；--check 只校验现有清单是否与上游一致。
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const KVIDEO_SOURCES_URL = 'https://kvideo.ssure.net/?format=1&source=full'
const PROBE_TIMEOUT_MS = 12_000
const KEY = /^[a-z0-9-]{1,32}$/
const MAX_SOURCES = 30
const args = process.argv.slice(2)
const value = name => {
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : undefined
}
const sourceUrl = value('--source') ?? KVIDEO_SOURCES_URL
const outputPath = value('--out') ?? fileURLToPath(new URL('../resources/play-sources.json', import.meta.url))
const checking = args.includes('--check')

const existing = await readFile(outputPath, 'utf8').catch(() => '')
const previous = existing.trim() ? JSON.parse(existing) : undefined
const previousByHost = new Map((previous?.sources ?? []).map(source => [upstreamOf(source.api), source]))

const manifest = await fetchJson(sourceUrl)
if (!Array.isArray(manifest)) throw new Error('KVideo 清单不是数组')
const entries = manifest.filter(row => row && typeof row.id === 'string' && typeof row.baseUrl === 'string' &&
  row.group === 'normal' && row.enabled !== false)
if (!entries.length) throw new Error('KVideo 清单没有可用的常规源')
if (entries.length > MAX_SOURCES) throw new Error(`源数量 ${entries.length} 超过上限 ${MAX_SOURCES}`)

const usedKeys = new Set()
const rows = entries.map((row, index) => {
  const upstream = upstreamOf(row.baseUrl)
  const old = previousByHost.get(upstream)
  const key = old?.key ?? 'kv-' + row.id.replace(/[^a-z0-9-]/gi, '').toLowerCase().slice(0, 29)
  if (!KEY.test(key) || usedKeys.has(key)) throw new Error('无效或重复的源标识 ' + row.id)
  usedKeys.add(key)
  const name = old?.name ?? cleanName(row.name ?? row.id)
  if (!name || name.length > 40) throw new Error('无效的源名称 ' + row.name)
  return {
    key,
    name,
    api: row.baseUrl,
    enabled: true,
    priority: old?.priority ?? 84 - Math.min(index, 18) * 2,
    adPaths: old?.adPaths ?? [],
    fingerprints: old?.fingerprints ?? [],
    ...(old?.excludedRecordIds ? { excludedRecordIds: old.excludedRecordIds } : {}),
  }
})

const probed = await mapPool(rows, 6, async row => [row.key, await probe(row.api) || await probe(row.api)])
for (const [key, ok] of probed) if (!ok) rows.find(row => row.key === key).enabled = false

rows.sort((a, b) => b.priority - a.priority || a.key.localeCompare(b.key))
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date())
const output = {
  version: Math.max((previous?.version ?? 0) + (checking ? 0 : 1), 1),
  verifiedAt: checking ? previous?.verifiedAt ?? today : today,
  maxDropRatio: previous?.maxDropRatio ?? 0.15,
  foreignBlockMaxSeconds: previous?.foreignBlockMaxSeconds ?? 60,
  sources: rows,
}
const text = JSON.stringify(output, null, 2) + '\n'
if (checking) {
  if (existing.replace(/\r\n/g, '\n') !== text) throw new Error(outputPath + ' 已过期，请运行 node scripts/sync-kvideo-sources.mjs')
  console.log(`清单与 KVideo 上游一致，共 ${rows.length} 个源`)
} else {
  await writeFile(outputPath, text)
  console.log(`已写入 ${outputPath}：v${output.version}，${rows.length} 个源，其中 ${rows.filter(row => row.enabled).length} 个探测可用`)
}

async function fetchJson(url) {
  const response = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) })
  if (!response.ok) throw new Error('KVideo 清单 HTTP ' + response.status)
  return response.json()
}

function upstreamOf(baseUrl) {
  try { return hostOf(new URL(baseUrl).searchParams.get('url') ?? baseUrl) }
  catch { return hostOf(baseUrl) }
}

function hostOf(url) {
  try { return new URL(url).hostname }
  catch { return '' }
}

function cleanName(raw) {
  return String(raw).replace(/[\u{1F000}-\u{1FAFF}\u{2190}-\u{2BFF}\u{FE0F}]/gu, '').trim().replace(/^[-_·\s]+|[-_·\s]+$/g, '').slice(0, 40)
}

async function probe(api) {
  const url = new URL(api)
  url.searchParams.set('ac', 'list')
  url.searchParams.set('pg', '1')
  try {
    const response = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) })
    if (!response.ok) return false
    const data = await response.json()
    return Array.isArray(data?.list) && data.list.length > 0
  } catch { return false }
}
async function mapPool(items, limit, task) {
  const results = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await task(items[index])
    }
  }))
  return results
}
