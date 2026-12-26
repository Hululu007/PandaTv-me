import { describe, expect, it } from 'vitest'
import { parseKuwoAbslist } from '../src/renderer/music/kuwo'
import { wbiSign } from '../src/renderer/music/bilibili'
import { MUSIC_SOURCES, findSource, sourceAvailable } from '../src/renderer/music/index'
import { computeGdSign, gdTimeSyncedAt } from '../src/renderer/music/gd'
import { md5Hex } from '../src/shared/hash'
import { parseAudiusTracks } from '../src/renderer/music/audius'
import { parseItunesTracks } from '../src/renderer/music/itunes'
import { kugouSign, parseKugouQrPoll, parseKugouSearch } from '../src/renderer/music/kugou'
import { parseQianqianSearch, qianqianSign } from '../src/renderer/music/qianqian'
import { parseMiguSearch } from '../src/renderer/music/migu'

describe('Music Lab 音源', () => {
  it('注册了 GD 音乐台、B 站音乐、酷我（开源音源）以及 Audius / iTunes 稳定源', () => {
    const ids = MUSIC_SOURCES.map(source => source.id)
    expect(ids).toEqual(expect.arrayContaining(['gd-netease', 'gd-tidal', 'gd-joox', 'gd-apple', 'gd-ytmusic', 'gd-embeat', 'bilibili', 'kuwo', 'audius', 'itunes', 'kugou', 'qianqian', 'migu']))
    expect(findSource('bilibili').provider).toBe('bilibili')
    expect(findSource('audius').provider).toBe('audius')
    expect(findSource('itunes').provider).toBe('itunes')
    expect(findSource('missing').id).toBe(MUSIC_SOURCES[0]!.id)
  })

  it('没有本地代理时禁用依赖代理的音源，千千 / Audius 网页版仍可用', () => {
    expect(sourceAvailable(findSource('gd-netease'))).toBe(false)
    expect(sourceAvailable(findSource('bilibili'))).toBe(false)
    expect(sourceAvailable(findSource('kuwo'))).toBe(false)
    expect(sourceAvailable(findSource('itunes'))).toBe(false)
    expect(sourceAvailable(findSource('migu'))).toBe(false)
    expect(sourceAvailable(findSource('qianqian'))).toBe(true)
    expect(sourceAvailable(findSource('audius'))).toBe(true)
  })
})

describe('Audius / iTunes 结果解析', () => {
  it('Audius：取艺名、封面、时长并生成 audius: 键', () => {
    const text = JSON.stringify({ data: [
      { id: 'yd39P', title: '斷了的弦', duration: 298, genre: 'Pop', artwork: { '480x480': 'https://cdn.example/a.jpg' }, user: { name: 'Jay' } },
      { id: '', title: '无 id 跳过' },
    ] })
    expect(parseAudiusTracks(text)).toEqual([
      { key: 'audius:yd39P', provider: 'audius', source: 'audius', id: 'yd39P', title: '斷了的弦', artists: ['Jay'], album: 'Pop', duration: 298, pic: 'https://cdn.example/a.jpg' },
    ])
    expect(parseAudiusTracks('{"data":null}')).toEqual([])
    expect(() => parseAudiusTracks('<html>')).toThrow()
  })

  it('iTunes：只保留带试听片段的单曲，封面升到 300', () => {
    const text = JSON.stringify({ results: [
      { kind: 'song', trackId: 1, trackName: '屋頂', artistName: '温岚 & 周杰伦', collectionName: '爱回温', trackTimeMillis: 319040,
        previewUrl: 'https://audio-ssl.itunes.apple.com/x.m4a', artworkUrl100: 'https://is1.mzstatic.com/a/100x100bb.jpg' },
      { kind: 'music-video', trackId: 2, trackName: '没有试听的 MV', previewUrl: '' },
    ] })
    expect(parseItunesTracks(text)).toEqual([
      { key: 'itunes:1', provider: 'itunes', source: 'itunes', id: '1', title: '屋頂', artists: ['温岚 & 周杰伦'], album: '爱回温', duration: 319,
        pic: 'https://is1.mzstatic.com/a/300x300bb.jpg' },
    ])
    expect(parseItunesTracks('{"results":[]}')).toEqual([])
  })
})

describe('酷我搜索响应解析', () => {
  it('把单引号 JS 字面量转成对象列表', () => {
    const text = `{'HIT':'3','abslist':[{'MUSICRID':'MUSIC_51685512','SONGNAME':'晴天&nbsp;(KTV版)','ARTIST':'周杰伦','ALBUM':'叶惠美','DURATION':'269','SUBLIST':[{'a':1}]},{'MUSICRID':'MUSIC_2','SONGNAME':'Don\\'t stop','ARTIST':'A&B','ALBUM':'','DURATION':'0'}],'TOTAL':'3'}`
    const rows = parseKuwoAbslist(text)
    expect(rows).toHaveLength(2)
    expect(rows[0]!.MUSICRID).toBe('MUSIC_51685512')
    expect(rows[0]!.SUBLIST).toEqual([{ a: 1 }])
    expect(rows[1]!.SONGNAME).toBe("Don't stop")
  })

  it('没有 abslist 时返回空数组', () => {
    expect(parseKuwoAbslist('')).toEqual([])
    expect(parseKuwoAbslist('{"code":-1}')).toEqual([])
  })
})

describe('B 站 wbi 签名', () => {
  it('按 mixin 重排密钥并拼上 w_rid', () => {
    const keys = { img: '7cd084941338484aae1ad9425b84077c', sub: '4932caff0ff746eab6f01bf08b70ac45' }
    const signed = wbiSign({ search_type: 'video', keyword: '晴天', page: '1' }, keys, 1700000000)
    const [query, rid] = signed.split('&w_rid=')
    expect(query).toBe('keyword=%E6%99%B4%E5%A4%A9&page=1&search_type=video&wts=1700000000')
    const raw = keys.img + keys.sub
    const MIXIN = [46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52]
    const mixin = MIXIN.map(index => raw[index] ?? '').join('').slice(0, 32)
    expect(rid).toBe(md5Hex(mixin + query))
  })
})

describe('GD 音乐台签名', () => {
  it('用官方 crc32 脚本产出 8 位十六进制签名', () => {
    const sign = computeGdSign(encodeURIComponent('晴天'))
    expect(sign).toMatch(/^[0-9A-F]{8}$/)
    expect(gdTimeSyncedAt()).toBeGreaterThanOrEqual(0)
  })
})


describe('酷狗（KugouMusic.NET 协议移植）', () => {
  it('请求签名 = MD5(salt + 按键名排序的 k=v + salt)', () => {
    const salt = 'LnT6xpN3khm36zse0QzvmgTZ3waWdRSA'
    expect(kugouSign({ b: '2', a: '1' })).toBe(md5Hex(salt + 'a=1b=2' + salt))
    expect(kugouSign({ qrcode: 'k', plat: '4' }, 'NVPh5oo715z5DIWAeQlhMDsWXXQV4hwt')).toBe(md5Hex('NVPh5oo715z5DIWAeQlhMDsWXXQV4hwt' + 'plat=4qrcode=k' + 'NVPh5oo715z5DIWAeQlhMDsWXXQV4hwt'))
  })

  it('搜索结果：保留各音质 hash，封面占位符换成 400', () => {
    const text = JSON.stringify({ data: { lists: [{
      FileName: '周杰伦 - 晴天', SingerName: '周杰伦', AlbumName: '叶惠美', FileHash: 'B3A52A7A958BF0AED0EBFBA2E9A818B7', Duration: 269,
      Image: 'http://imge.kugou.com/stdmusic/{size}/a.jpg', HQ: { Hash: '1B56' }, SQ: { Hash: '0A69' }, Res: { Hash: 'D667' },
    }, { FileName: '没有 hash' }] } })
    expect(parseKugouSearch(text)).toEqual([{
      key: 'kugou:b3a52a7a958bf0aed0ebfba2e9a818b7', provider: 'kugou', source: 'kugou', id: 'b3a52a7a958bf0aed0ebfba2e9a818b7',
      title: '周杰伦 - 晴天', artists: ['周杰伦'], album: '叶惠美', duration: 269, pic: 'http://imge.kugou.com/stdmusic/400/a.jpg',
      hashes: { '320': '1b56', '740': '0a69', '999': 'd667' },
    }])
  })

  it('扫码轮询：20010 等待、20011 已扫码、data.status=4 成功', () => {
    expect(parseKugouQrPoll({ status: 0, error_code: 20010 })).toEqual({ state: 'waiting' })
    expect(parseKugouQrPoll({ status: 0, error_code: 20011 })).toEqual({ state: 'scanned' })
    expect(parseKugouQrPoll({ status: 0, error_code: 20012 })).toEqual({ state: 'expired' })
    expect(parseKugouQrPoll({ status: 1, data: { status: 4, token: 'tk', userid: 12345, nickname: '听友' } }))
      .toEqual({ state: 'success', session: { token: 'tk', userid: '12345', nickname: '听友', pic: undefined } })
    expect(parseKugouQrPoll({ status: 1, data: { status: 2 } })).toEqual({ state: 'scanned' })
  })
})


describe('千千 / 咪咕（提取自 myTV myMusic）', () => {
  it('千千签名：参数按键名排序拼接 + SECRET 取 MD5', () => {
    expect(qianqianSign({ appid: '16073360', word: '晴天' }, 1700000000))
      .toBe(md5Hex('appid=16073360&timestamp=1700000000&word=晴天' + '0b50b02fd0d73a9c4c8c3a781c30845f'))
  })

  it('千千搜索：跳过 VIP 曲目，保留 TSID 与歌手', () => {
    const text = JSON.stringify({ data: { typeTrack: [
      { TSID: 'T10065639572', title: '笑眼晴天', duration: 240, pic: 'https://img.example/a.jpg', albumTitle: '专辑', isVip: 0, artist: [{ name: '老康' }] },
      { TSID: 'T10065400429', title: '等晴天', isVip: 1, artist: [{ name: '周深' }] },
    ] } })
    expect(parseQianqianSearch(text)).toEqual([
      { key: 'qianqian:T10065639572', provider: 'qianqian', source: 'qianqian', id: 'T10065639572', title: '笑眼晴天', artists: ['老康'], album: '专辑', duration: 240, pic: 'https://img.example/a.jpg' },
    ])
  })

  it('咪咕搜索：从 songResultData.result 取 contentId / 歌手 / 封面', () => {
    const text = JSON.stringify({ songResultData: { result: [{
      name: '圣诞星（feat. 杨瑞代）', contentId: '600902000006889366', duration: '200',
      singers: [{ id: '112', name: '周杰伦' }], albums: [{ id: '1', name: '圣诞星', img: '' }],
      imgItems: [{ img: 'https://d.musicapp.migu.cn/x.webp' }],
    }] } })
    expect(parseMiguSearch(text)).toEqual([{
      key: 'migu:600902000006889366', provider: 'migu', source: 'migu', id: '600902000006889366', title: '圣诞星（feat. 杨瑞代）',
      artists: ['周杰伦'], album: '圣诞星', duration: 200, pic: 'https://d.musicapp.migu.cn/x.webp',
    }])
    expect(parseMiguSearch('{"songResultData":{"result":[]}}')).toEqual([])
  })
})
