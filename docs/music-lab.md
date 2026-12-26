# 音乐 Lab

影视区之外的一块独立音乐实验室，入口在 `#/lab/music`（桌面顶栏「音乐」、手机底部导航「音乐」、平板左侧导轨「音乐」）。风格沿用 Panda 的令牌与控件（`.chip`、`.field`、`.icon-btn`、底部毛玻璃播放条）。

## 音源

| 音源 | 来源/协议 | 依赖代理 |
| --- | --- | --- |
| 网易云音乐 / TIDAL / JOOX / Apple Music / YouTube Music / Embeat | GD 音乐台（`music.gdstudio.org`）签名接口：`s = crc32(rawurlencode(value))`，沿用音乐汇（music-festival-react）的 `vendor/gd-crc32.min.js` 与客户端版本 `2026.11.22`；限流 10 秒 4 次 / 5 分钟 45 次 | 否（渲染层/主进程直接请求） |
| B 站音乐 | bilibili wbi 签名搜索（`x/web-interface/wbi/search/type`）→ `x/web-interface/view` 取 cid → `x/player/playurl?fnval=16` 取 dash 音频流（30280/30232/30216），需要 `buvid3/buvid4` Cookie 与 Referer | 是 |
| 酷我音乐 | Listen1（MIT）与洛雪音乐（LX Music，Apache-2.0）长期使用的公开接口：`search.kuwo.cn/r.s` 搜索（单引号 JS 字面量，`parseKuwoAbslist` 容错解析）+ `antiserver.kuwo.cn/anti.s` 取直链 | 是 |
| Audius | 开源去中心化音乐平台公开 API（`api.audius.co/v1`，`app_name=PandaTV`，无需 key）：`tracks/search` 搜索 + `tracks/{id}/stream` 流地址（302 到内容节点，mp3 全曲）；搜索与音频链路都带 `Access-Control-Allow-Origin: *` | 否 |
| 酷狗音乐 | 移植自开源项目 [KugouMusic.NET](https://github.com/Linsxyx/KugouMusic.NET)（MIT，KA Music / KuGou.Net SDK）的协议：`complexsearch.kugou.com/v3/search/song` 搜索（免登录，签名 `MD5(salt + 按键名排序的 k=v + salt)`，appid 3116 / clientver 11440）；`trackercdn.kugou.com/v5/url` 取址（**必须扫码登录**，未登录返回 errcode 20028；按 128/HQ/SQ/Res 各档 hash 取地址）；`login-user.kugou.com/v2/qrcode` + `/v2/get_userinfo_qrcode` 扫码登录（data.status 4 成功返回 token/userid），登录态存本地 `panda-music-kugou-session` | 是 |
| 千千音乐 | 协议提取自开源项目 [mytv-android/myMusic](https://github.com/mytv-android/myMusic) 的 `QianqianProvider`：`music.91q.com/v1/search`（word/type/pageNo/pageSize/appid=16073360）+ `/v1/song/tracklink`（TSID + rate=3000/320/128/64，3000 为 FLAC 无损）；签名 `MD5(按键名排序的 k=v 用 & 拼接 + SECRET)`；`isVip != 0` 的曲目搜不到完整地址，搜索时跳过；接口与音频 CDN 都带 CORS，纯网页版可用 | 否 |
| 咪咕音乐 | 协议提取自 myMusic 的 `MiguProvider`：`pd.musicapp.migu.cn/MIGUM2.0/v1.0/content/search_all.do` 搜索 + `c.musicapp.migu.cn/MIGUM2.0/v2.1/content/listen-url` 取址（需请求头 `channel` / `version`，否则 299999）；免登录一般只有 PQ（128K）有直链，SQ/HQ 自动降级；CDN 无 CORS 头 | 是 |
| iTunes 试听 | Apple 官方 Search API（`itunes.apple.com/search?media=music&entity=song` + `lookup?id=`），返回 30 秒试听片段 `previewUrl`（AAC）；搜索带 CORS，但试听音频域名不带 CORS 头 | 是 |

说明：

- GD 音乐台 2026-12 起下线的上游（kugou / migu / deezer / spotify / ximalaya / tencent / kuwo / qobuz / bilibili）没有再接入；酷我与 B 站改由各自公开接口提供。
- 独立网页版没有本地代理，B 站、酷我与 iTunes 试听会自动禁用（接口不带 CORS 头）；GD 音乐台与 Audius 走浏览器直连可用。
- 音乐源选型原则：优先官方 / 公开且免 key 的接口。早期实测酷狗 playInfo 空 url、QQ 500、网易云 outer 404、Deezer 无响应；后来按开源项目（KugouMusic.NET、myMusic）的协议重新接入：酷狗（需扫码登录）、千千（免登录，含无损）、咪咕（免登录只有 PQ）。
- 其他已调研的开源项目：Antunes（Swift，汽水需签名服务 + 扫码、波点、酷狗）、NeriPlayer（网易云 eapi、QQ、YouTube Music、B 站）、MeiloX（.meisource 脚本 / MusicFree / LX 兼容运行时）、MeloX-Android、md3Music（Rust 酷狗概念版后端）、Samoyed-Music（酷狗双后端）、yezimusic（LX 音源）。它们的酷狗 / B 站 / 网易云 / 酷我与本 Lab 已有音源重复；汽水等需登录或自建签名服务的未接入。
- B 站 CDN 校验 Referer、桌面渲染层有 CSP、部分 CDN 不返回 CORS 头，所以音频统一「取字节 → Blob URL → `<audio>`」播放。

## 代码位置

- `src/renderer/music/`：`gd.ts`（签名与 GD 接口）、`bilibili.ts`（wbi + dash）、`kuwo.ts`、`audius.ts`、`itunes.ts`、`kugou.ts`、`qianqian.ts`、`migu.ts`、`http.ts`（代理/直连切换）、`index.ts`（音源注册与调度）、`MusicLabPage.tsx`（页面）、`styles/music.css`。
- `src/main/music-fetch.ts` + `ipc.ts` 的 `music.fetch`：桌面端受限 HTTP 通道（仅 https、屏蔽环回/内网、请求头白名单、48MB 上限；GD 域名走 `net.fetch` 以通过 Cloudflare 校验）。
- `src/mobile/bridge.ts` 的 `music.fetch`：移动端复用回环代理的 `proxyFetch`；无 token（纯网页）时回退浏览器直连。
- `tests/music-lab.test.ts`：音源注册、酷我解析、wbi 签名、GD 签名。