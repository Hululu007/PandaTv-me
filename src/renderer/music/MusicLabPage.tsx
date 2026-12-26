import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { dataAttr, EmptyState, ErrorState, Icon } from '../components'
import { errorText, useRemote } from '../state'
import { MUSIC_SOURCES, findSource, searchMusic, hasMusicProxy, resolveMusic, fetchAudio, sourceAvailable } from './index'
import type { MusicSourceOption, MusicTrack } from './types'
import { kugouQrCode, kugouQrPoll, kugouSession, logoutKugou, type KugouQr } from './kugou'

const QUALITY_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '128', label: '标准 128K' },
  { value: '192', label: '较高 192K' },
  { value: '320', label: '高品质 320K' },
  { value: '740', label: '无损 FLAC' },
  { value: '999', label: 'Hi-Res' },
]

function durationText(value?: number): string {
  if (!value || !Number.isFinite(value)) return ''
  const total = Math.round(value)
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

function guessType(track: MusicTrack, url: string): string {
  if (track.provider === 'bilibili') return 'audio/mp4'
  if (/\.flac(\?|$)/i.test(url)) return 'audio/flac'
  if (/\.m4a(\?|$)/i.test(url)) return 'audio/mp4'
  return 'audio/mpeg'
}

const SOURCE_GROUPS: Array<{ label: string; hint: string; ids: string[] }> = [
  { label: 'GD 音乐台', hint: '签名接口 · 网易云 / TIDAL / JOOX / Apple Music / YouTube Music / Embeat', ids: ['gd-netease', 'gd-tidal', 'gd-joox', 'gd-apple', 'gd-ytmusic', 'gd-embeat'] },
  { label: '开源音源', hint: 'B 站音乐（wbi + dash）、酷我音乐（Listen1 / LX Music 同款公开接口）、Audius（开源去中心化曲库）、酷狗音乐（KugouMusic.NET 协议）', ids: ['bilibili', 'kuwo', 'audius', 'kugou'] },
  { label: '稳定兜底', hint: 'iTunes 试听（Apple 官方 Search API，30 秒试听片段）', ids: ['itunes'] },
  { label: '提取自开源项目', hint: '千千音乐（myMusic QianqianProvider）、咪咕音乐（myMusic MiguProvider）', ids: ['qianqian', 'migu'] },
]

export function MusicLabPage() {
  // 纯网页版（无本地代理）默认落到可直接跨域访问的千千音乐，避免一进来就报网络错误；
  // GD 音乐台的接口不带 CORS 头，只在桌面端 / 手机客户端里可用。
  const [sourceId, setSourceId] = useState(() => (hasMusicProxy() ? 'gd-netease' : 'qianqian'))
  const [input, setInput] = useState('')
  const [query, setQuery] = useState('')
  const [quality, setQuality] = useState('320')
  const source = findSource(sourceId)
  const proxyReady = hasMusicProxy()

  const search = useRemote<MusicTrack[]>(() => query ? searchMusic(sourceId, query) : Promise.resolve([]), [sourceId, query])
  const tracks = search.data ?? []

  const [current, setCurrent] = useState<MusicTrack | null>(null)
  const [status, setStatus] = useState<'idle' | 'loading' | 'playing' | 'paused' | 'error'>('idle')
  const [playerError, setPlayerError] = useState<string>('')
  const [nowQuality, setNowQuality] = useState('')
  const [progress, setProgress] = useState(0)
  const [duration, setDuration] = useState(0)
  const [volume, setVolume] = useState(0.9)
  const audioRef = useRef<HTMLAudioElement>(null)
  const blobRef = useRef<string>('')
  const [resumeAt, setResumeAt] = useState(0)

  // 切音源时把音质收敛到该音源支持的档位。
  useEffect(() => {
    const allowed = source.qualities ?? []
    if (allowed.length && !allowed.includes(quality)) setQuality(allowed.includes('320') ? '320' : allowed[0]!)
  }, [sourceId])

  useEffect(() => () => { if (blobRef.current) URL.revokeObjectURL(blobRef.current) }, [])
  useEffect(() => { if (audioRef.current) audioRef.current.volume = volume }, [volume])

  const stopAudio = useCallback(() => {
    const audio = audioRef.current
    if (audio) { audio.pause(); audio.removeAttribute('src'); audio.load() }
    if (blobRef.current) { URL.revokeObjectURL(blobRef.current); blobRef.current = '' }
  }, [])

  const play = useCallback(async (track: MusicTrack, startAt = 0) => {
    const audio = audioRef.current
    if (!audio) return
    setResumeAt(startAt)
    setCurrent(track)
    setStatus('loading')
    setPlayerError('')
    setProgress(0)
    setDuration(track.duration ?? 0)
    try {
      const resolved = await resolveMusic(track, quality)
      setNowQuality(resolved.quality)
      stopAudio()
      let src = resolved.url
      if (hasMusicProxy()) {
        const bytes = await fetchAudio(track, resolved.url)
        const blob = new Blob([bytes.buffer as ArrayBuffer], { type: guessType(track, resolved.url) })
        blobRef.current = URL.createObjectURL(blob)
        src = blobRef.current
      }
      if (!audioRef.current) return
      audio.src = src
      if (startAt > 0) {
        const seek = () => { try { audio.currentTime = startAt } catch { /* ignore */ } }
        audio.addEventListener('loadedmetadata', seek, { once: true })
      }
      await audio.play()
      setStatus('playing')
    } catch (error) {
      setStatus('error')
      setPlayerError(errorText(error) || (error instanceof Error ? error.message : '播放失败'))
    }
  }, [quality, stopAudio])

  const playFromList = useCallback((track: MusicTrack) => { void play(track) }, [play])

  const step = useCallback((delta: number) => {
    if (!tracks.length) return
    const index = current ? tracks.findIndex(item => item.key === current.key) : -1
    if (index < 0) { void play(tracks[0]!); return }
    const next = tracks[index + delta]
    if (next) void play(next)
  }, [current, play, tracks])

  const toggle = useCallback(() => {
    const audio = audioRef.current
    if (!audio || !current) return
    if (audio.paused) { void audio.play().then(() => setStatus('playing')).catch(() => setStatus('paused')) }
    else { audio.pause(); setStatus('paused') }
  }, [current])

  const submit = () => { const word = input.trim(); if (word) setQuery(word) }

  const available = useMemo(() => MUSIC_SOURCES.filter(sourceAvailable), [proxyReady])
  const hasResult = Boolean(query) && !search.loading && !search.error && tracks.length > 0

  return <main className="page music-lab">
    <header className="page__head">
      <h1 className="page__title">音乐 Lab</h1>
      <p className="music-lab__lead">独立音乐实验室：GD 音乐台、B 站音乐与开源社区音源（Listen1 / LX Music 同款接口），和影视区互不影响。</p>
    </header>

    <div className="music-lab__body">
      <section className="setgroup music-lab__search">
        <h2 className="setgroup__label"><Icon name="music" size="sm" />搜索歌曲</h2>
        <div className="music-lab__bar">
          <label className="field music-lab__field" data-filled={dataAttr(input)}>
            <Icon name="search" size="sm" className="field__icon" />
            <input className="field__input" type="search" enterKeyHint="search" value={input} maxLength={80}
              placeholder="歌名、歌手或 B 站视频标题" aria-label="搜索歌曲" autoComplete="off" spellCheck={false}
              onChange={event => setInput(event.target.value)}
              onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); submit() } }} />
          </label>
          <button className="btn btn--primary" onClick={submit} disabled={!input.trim()}>搜索</button>
        </div>
        {SOURCE_GROUPS.map(group => <div className="music-lab__group" key={group.label}>
          <div className="music-lab__group-label">{group.label}<span>{group.hint}</span></div>
          <div className="music-lab__chips">
            {group.ids.map(id => {
              const item = MUSIC_SOURCES.find(entry => entry.id === id) as MusicSourceOption
              const usable = sourceAvailable(item)
              return <button key={id} className="chip" data-unavailable={dataAttr(!usable)}
                aria-pressed={id === sourceId} title={usable ? item.label : '网页版无本地代理，请用桌面端或手机客户端'}
                onClick={() => { if (usable) setSourceId(id) }}>{item.label}</button>
            })}
          </div>
        </div>)}
        {source.qualities && source.qualities.length > 0 && <div className="music-lab__group">
          <div className="music-lab__group-label">音质<span>GD 音乐台与酷我支持多档音质，超出范围会自动回退</span></div>
          <div className="music-lab__chips">
            {QUALITY_OPTIONS.filter(option => source.qualities!.includes(option.value)).map(option =>
              <button key={option.value} className="chip" aria-pressed={option.value === quality}
                onClick={() => setQuality(option.value)}>{option.label}</button>)}
          </div>
        </div>}
        {sourceId === 'kugou' && proxyReady && <KugouLoginPanel />}
        {!proxyReady && <p className="music-lab__note">当前是纯静态网页版：B 站音乐、酷我、酷狗、咪咕、iTunes 试听与 GD 音乐台需要本地代理，网页版里会自动禁用；可直接使用千千音乐与 Audius。</p>}
      </section>

      <section className="music-lab__results" aria-live="polite">
        {!query ? <EmptyState icon="music" text="输入歌名或歌手开始搜索" /> : search.loading ? <div className="music-lab__loading"><span className="spinner" role="status" aria-label="搜索中" /></div>
          : search.error ? <ErrorState error={search.error} retry={search.reload} />
            : tracks.length === 0 ? <EmptyState icon="search-x" text="没有找到相关歌曲，换个关键词或音源试试" />
              : <ol className="music-list">
                {tracks.map((track, index) => {
                  const active = current?.key === track.key
                  return <li key={track.key} className="music-row" data-active={dataAttr(active)}>
                    <button className="music-row__main" onClick={() => playFromList(track)} aria-label={`播放 ${track.title}`}>
                      <span className="music-row__index">{active && status === 'playing' ? <Icon name="volume" size="sm" /> : index + 1}</span>
                      <span className="music-row__text">
                        <span className="music-row__title">{track.title}</span>
                        <span className="music-row__sub">{[track.artists.join(' / '), track.album].filter(Boolean).join(' · ')}</span>
                      </span>
                      <span className="music-row__dur">{durationText(track.duration)}</span>
                      <span className="music-row__play"><Icon name={active && status === 'playing' ? 'pause' : 'play'} size="sm" /></span>
                    </button>
                  </li>
                })}
              </ol>}
      </section>
    </div>

    <footer className="music-player" data-empty={dataAttr(!current)}>
      <audio ref={audioRef} preload="metadata"
        onTimeUpdate={event => setProgress(event.currentTarget.currentTime)}
        onDurationChange={event => { const value = event.currentTarget.duration; if (Number.isFinite(value)) setDuration(value) }}
        onEnded={() => step(1)}
        onPlay={() => setStatus('playing')}
        onPause={() => setStatus(current => current === 'playing' ? 'paused' : current)}
        onError={() => { if (current) { setStatus('error'); setPlayerError('音频解码或加载失败，换一首试试') } }} />
      <div className="music-player__info">
        <div className="music-player__cover"><Icon name="music" /></div>
        <div className="music-player__text">
          <span className="music-player__title">{current ? current.title : '未在播放'}</span>
          <span className="music-player__sub">{current ? [current.artists.join(' / '), nowQuality ? `${nowQuality}K` : ''].filter(Boolean).join(' · ') : '选中搜索结果即可试听'}</span>
        </div>
      </div>
      <div className="music-player__controls">
        <button className="icon-btn" aria-label="上一首" onClick={() => step(-1)} disabled={!tracks.length}><Icon name="prev" /></button>
        <button className="icon-btn icon-btn--play" aria-label={status === 'playing' ? '暂停' : '播放'} onClick={toggle} disabled={!current || status === 'loading'}>
          {status === 'loading' ? <span className="spinner" role="status" aria-label="加载中" /> : <Icon name={status === 'playing' ? 'pause' : 'play'} />}
        </button>
        <button className="icon-btn" aria-label="下一首" onClick={() => step(1)} disabled={!tracks.length}><Icon name="next" /></button>
      </div>
      <div className="music-player__progress">
        <span>{durationText(progress)}</span>
        <input type="range" min={0} max={duration || 0} step={1} value={Math.min(progress, duration || 0)} aria-label="播放进度"
          onChange={event => { const value = Number(event.target.value); if (audioRef.current) audioRef.current.currentTime = value; setProgress(value) }} />
        <span>{durationText(duration)}</span>
      </div>
      <div className="music-player__volume">
        <Icon name={volume === 0 ? 'volume-mute' : volume < 0.5 ? 'volume-low' : 'volume'} size="sm" />
        <input type="range" min={0} max={1} step={0.01} value={volume} aria-label="音量" onChange={event => setVolume(Number(event.target.value))} />
      </div>
      {playerError && <p className="music-player__error" role="alert">{playerError}</p>}
      {hasResult && <span className="music-player__count">{tracks.length} 首 · {source.short}</span>}
    </footer>
  </main>
}

/** 酷狗播放必须登录：按 KugouMusic.NET 的协议展示扫码二维码并轮询扫码状态。 */
function KugouLoginPanel() {
  const [session, setSession] = useState(() => kugouSession())
  const [qr, setQr] = useState<KugouQr | null>(null)
  const [status, setStatus] = useState<'idle' | 'loading' | 'waiting' | 'scanned' | 'expired' | 'error'>('idle')
  const [error, setError] = useState('')
  const timer = useRef(0)
  const polling = useRef(false)
  const stop = () => { if (timer.current) { window.clearInterval(timer.current); timer.current = 0 } }
  useEffect(() => () => stop(), [])

  const start = async () => {
    stop()
    setStatus('loading')
    setError('')
    setQr(null)
    try {
      const next = await kugouQrCode()
      setQr(next)
      setStatus('waiting')
      timer.current = window.setInterval(async () => {
        if (polling.current) return
        polling.current = true
        try {
          const result = await kugouQrPoll(next.key)
          if (result.state === 'success' && result.session) { stop(); setSession(result.session); setQr(null); setStatus('idle') }
          else if (result.state === 'scanned') setStatus('scanned')
          else if (result.state === 'expired') { stop(); setStatus('expired') }
        } catch { /* 轮询偶发失败忽略，下一轮继续 */ } finally { polling.current = false }
      }, 2500)
    } catch (problem) {
      setStatus('error')
      setError(errorText(problem) || (problem instanceof Error ? problem.message : '获取酷狗登录二维码失败'))
    }
  }

  const logout = () => { logoutKugou(); stop(); setQr(null); setStatus('idle'); setSession(null) }

  if (session) return <div className="music-lab__group">
    <div className="music-lab__group-label">酷狗账号<span>已登录，可播放酷狗曲库（128 / 320 / 无损 / Hi-Res 按档回退）</span></div>
    <div className="music-lab__chips">
      <span className="chip" aria-pressed>{session.nickname || `UID ${session.userid}`}</span>
      <button type="button" className="chip" onClick={logout}>退出登录</button>
    </div>
  </div>

  return <div className="music-lab__group">
    <div className="music-lab__group-label">酷狗账号<span>酷狗在线播放需要登录：用酷狗 App 扫一扫下方二维码</span></div>
    {qr ? <div className="music-lab__qr">
      <img src={qr.image} alt="酷狗登录二维码" width={180} height={180} />
      <div className="music-lab__qr-side">
        <span>{status === 'scanned' ? '已扫码，请在手机上确认登录' : status === 'expired' ? '二维码已过期，请刷新' : '请用酷狗 App 扫码登录'}</span>
        <button type="button" className="chip" onClick={() => void start()}>刷新二维码</button>
      </div>
    </div> : <div className="music-lab__chips">
      <button type="button" className="chip" disabled={status === 'loading'} onClick={() => void start()}>{status === 'loading' ? '二维码加载中…' : '扫码登录酷狗'}</button>
    </div>}
    {error && <p className="music-lab__note">{error}</p>}
  </div>
}
