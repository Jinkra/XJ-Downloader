<div align="center">

<img src="src/ui/brand/logo.png" width="112" height="112" alt="小金下载器">

# 小金下载器

全网视频原画下载 · 全网音乐整首下载 · 本地音视频剪辑

![平台](https://img.shields.io/badge/Windows-10%20%2F%2011%20x64-0078d4)

</div>

小金下载器是一款 Windows 桌面端的视频与音乐下载工具，分为**视频工作区**和**音乐工作区**两部分。粘贴链接或 App 里复制的分享口令即可解析，默认选中平台提供的最高画质 / 音质。分开传输的视频流和音频流用 FFmpeg `-c copy` 无损合并，不重新编码，得到的就是平台存储的原始码流。

首次打开每个版本需要输入激活码，激活记录加密保存在本机。微信搜索公众号「都拓文化」获取激活码。

## 支持的平台

### 视频

| 平台 | 解析方式 | 说明 |
| --- | --- | --- |
| YouTube | yt-dlp | 最高 4K/8K、HDR，AV1 / VP9 / H.264 可选。国内需要代理。部分视频需登录 |
| X (Twitter) | yt-dlp | 需要代理。敏感内容需登录 |
| TikTok | yt-dlp | 无水印原画。需要代理 |
| B 站 | yt-dlp | 未登录最高 1080P。登录后可下载高码率，4K/HDR 需要大会员 |
| 抖音 | 内置浏览器 | 无水印，自动选最高码率 |
| 快手 | 内置浏览器 | 读取多码率清单。触发风控时会弹出滑块验证 |
| 小红书 | 内置浏览器 | 原始上传文件优先。网页版要求登录，首次会弹出扫码登录窗口 |
| 其他网站 | yt-dlp | yt-dlp 支持的 1800+ 网站都可以尝试 |

图文作品（抖音图集、小红书图文）可以下载全部原图。

### 音乐

网易云音乐、QQ 音乐、酷狗、酷我、咪咕。支持歌曲、歌单、专辑链接，以及跨平台关键词搜索。

另有可选的 **MusicDL 扩展音源**（基于 [musicdl](https://github.com/CharlesPikachu/musicdl)），额外接入千千、波点、汽水、5SING 等来源，用于换源、批量匹配和单独搜索。

## 视频工作区

| 页面 | 功能 |
| --- | --- |
| 视频下载 | 粘贴链接或分享口令，自动识别平台并解析，选择画质后下载 |
| 全网搜索 | 按关键词搜索 B 站、YouTube 和网页索引中的受支持平台作品，可「试看」、打开原页面或直接按最高画质下载 |
| 批量下载 | 一次粘贴多个链接或导入文本文件，可选画质上限，逐个解析后加入下载 |
| 下载任务 | 查看进度，打开文件、在文件夹中显示、取消、重试或继续 |
| 视频剪辑 | 预览本地视频，裁剪出其中一段 |

### 批量下载

以下链接会先展开成作品列表：

- 作者主页：抖音 `douyin.com/user/…`、快手 `kuaishou.com/profile/…`、小红书 `xiaohongshu.com/user/profile/…`。软件在内置浏览器中打开主页并自动滚动，收集已加载的作品。小红书、快手需先登录。
- 合集 / 播放列表 / 频道：YouTube 播放列表和频道、B 站空间和合集等，由 yt-dlp 展开。

### 封面、字幕、弹幕与转码

视频下载页的「去设置 →」会直接跳到设置 →「视频下载」→「随视频保存」，并高亮提示。可以打开：

- 保存封面：与视频同名的 `.jpg`。
- 保存字幕：YouTube 等平台的中英文字幕。
- 保存 B 站弹幕：保存为 `.xml`。
- 下载后转码为 H.264：把 AV1 / VP9 / H.265 视频重新编码成通用 MP4。转码较慢，画质有轻微损失，默认关闭。
- 同画质优先 H.264：同一画质下优先选择兼容性最好的编码。

## 音乐工作区

| 页面 | 功能 |
| --- | --- |
| 音乐下载 | 解析歌曲、歌单、专辑的分享链接 |
| 全网搜索 | 同时搜索五个平台，也可只选一个平台或 MusicDL |
| 批量下载 | 每行一首：歌名、「歌手 - 歌名」或链接，自动匹配并加入下载，优先免费版本 |
| 下载任务 | 查看音乐下载进度与结果 |
| 音频剪辑 | 带音谱波形的本地音频裁剪 |

### 标签、自动换源与推荐

- 能直接下载的歌曲标为「已成功解析」，需要会员的标为「需会员」。
- 链接解析完成后，软件会自动为每首「需会员」的歌曲换源：逐首在其他平台查找同名同歌手的版本，结果直接展开在歌曲下方，无需手动点击「换源」。
- 换源结果中，会从可下载的版本里选出一个标为「推荐」：歌名、歌手与原曲最接近者优先，其次是时长最接近原曲。每首歌最多一个推荐。
- 换源结果默认显示前 6 个版本，更多时可点「查看全部 N 个版本」，在固定大小的弹窗中滚动查看。
- 列表和弹窗中滚动到的「需会员」版本会在后台检测是否有免费音源，检测到后自动改为「已成功解析」。

### 试听与试看

- 所有歌曲列表（链接解析、全网搜索、换源结果、查看全部弹窗）都有「试听」按钮，点击在线播放，再点暂停，点另一首直接切歌。会员歌曲没有权限时会给出提示。
- 视频全网搜索结果有「试看」按钮，在独立小窗口中播放：B 站使用官方外链播放器，其他平台打开作品页。

### MusicDL 扩展音源

- 在设置 →「音乐下载」中开启（默认开启）。首次启用会在后台自动准备独立的 Python 运行环境并安装 musicdl，约 300 MB，不影响电脑上已有的 Python。
- 每次启动自动从 PyPI 检查并升级 musicdl（先走清华、阿里镜像，失败再走官方）。
- 各来源并行搜索，单次最多约 25 秒，因此不参与「全网」搜索，只用于换源、批量匹配，或在全网搜索页单独选择「MusicDL」。
- musicdl 使用 PolyForm Noncommercial 1.0.0 许可证，仅限非商业用途。

### 音质、格式与歌曲信息

音质决定优先获取哪一档音源，输出格式默认 WAV，也可选 MP3。每个已入队的任务保留自己选定的格式。下载后由 FFmpeg 生成 PCM WAV 或 MP3。咪咕 Z3D 流在平台提供该流的文件密钥时，由音乐引擎先解码。

音乐下载页的「去设置 →」会跳到设置 →「音乐下载」→「搜索与歌曲信息」，可设置默认搜索范围、保存歌词（`.lrc`）和写入歌曲信息（MP3 还可嵌入封面）。

## 视频剪辑与音频剪辑

两个工作区各有一个剪辑页，用于裁剪本地文件（例如刚下载好的视频或歌曲）：

- **视频剪辑**：可预览画面；**音频剪辑**：显示音谱波形，选区内的波形高亮。
- 拖动时间轴上的入点、出点手柄，或填写开始 / 结束时间（支持 `1:23.5`、`01:02:03`、`83` 等写法），或用「当前位置设为入点 / 出点」。
- 快捷键（先点击时间轴）：← → 微调 0.1 秒，按住 Shift 为 1 秒；I 设入点，O 设出点，空格播放选区。
- **精确剪切**：开启时重新编码，起止点准确（视频默认开启）；关闭时直接复制码流，速度最快且无损，但视频开头会对齐到最近的关键帧。
- 导出文件保存在原文件旁，命名为 `原名_剪辑_00m05s-00m18s.扩展名`，导出中可取消。
- 预览使用内置 Chromium 播放器，MP4（H.264）、WebM 等格式可预览；部分 H.265 / FLV / AVI 文件可能无法预览，但仍可填写时间直接导出。

## 设置

设置按「通用」「视频下载」「音乐下载」「更新与诊断」分组，修改后自动保存。

- **网络代理**：海外平台需要代理。默认跟随 Windows 系统代理，也可改为直连或自定义地址，例如 `http://127.0.0.1:7890`。视频和音乐共用。
- **任务与后台**：同时下载数（视频和音乐共用）、关闭窗口后最小化到托盘、下载完成通知、重启后继续未完成的下载。
- **剪贴板自动识别**（默认关闭）：开启后，切回软件时若剪贴板中有受支持平台的视频或音乐链接，右下角会提示是否解析；点「解析」自动跳到对应页面开始解析。同一链接只提示一次。
- **保存位置**：视频和音乐分别设置，音乐默认保存在视频目录下的「音乐」文件夹。
- **账号登录**：在内置浏览器中登录各平台，Cookie 只保存在本机，用于解析更高画质、会员歌曲和受限内容。
- **YouTube 登录**：Google 禁止在内嵌窗口登录，因此点「登录」会打开电脑上的浏览器（支持 Edge、Chrome、Tabbit，优先用系统默认的），登录成功后窗口自动关闭并完成登录；窗口没有自动关闭或浏览器报错时，可在软件里点「我已登录，继续」，也可以换个浏览器或随时取消。登录信息过期时会先在后台自动刷新；如果登录后仍被 YouTube 拦截，通常是代理节点的问题，请切换节点。它使用软件单独的浏览器资料，不接触你平时的书签、密码和其他登录；退出登录时一并删除。备用方式：从 Firefox 导入、选择 Cookie 文件或直接粘贴，格式自动识别（cookies.txt、各种扩展和自动化工具导出的 JSON、CSV、HAR、请求头、cURL、Firefox 的 cookies.sqlite 等）。软件只保留 youtube.com 和 google.com 的 Cookie。

## 后台下载与续传

- 关闭窗口默认最小化到系统托盘，下载在后台继续，完成后弹出 Windows 通知。托盘菜单可以打开主界面、打开下载文件夹或退出。
- 退出或意外关闭时，未完成的任务会标记为「已暂停」，下次启动自动继续。YouTube、B 站等由 yt-dlp 下载的任务从已下载的位置续传。抖音、快手、小红书的视频地址有时效，续传时会重新解析再下载。

## 更新

- **视频引擎**：每次启动在后台检查 yt-dlp 新版本，有更新就静默下载替换。也可以在设置 →「更新与诊断」里点「更新 yt-dlp」。
- **音乐引擎**：单独发布，每次启动检查签名清单，有新版就下载、校验并替换；有音乐任务在下载时推迟到下次启动。修复平台接口时只需发布引擎，不用发新安装包。
- **MusicDL**：每次启动自动升级，见上文。
- **引擎导致的解析失败**：平台改版、旧引擎无法解析时，错误提示后会出现「去更新引擎 →」，点击跳到设置的引擎状态并高亮。
- **软件本身**：启动时检查 GitHub Releases，发现新版本时弹窗提示，由你决定是否下载。下载完成后自动安装并重启。可在设置中关闭启动检查。
- **线路**：GitHub 直连、GHFast、GH-Proxy、GH-Proxy CDN、Dpik 加速。先并行测速，选最快的一条，失败自动切换到下一条。下载后做 SHA-256 校验。软件更新清单用 ed25519 签名，加速线路无法伪造更新包。

## 从源码运行与打包

在 Windows x64 上使用 Node.js 22+ 和 Go 1.25.1 或更新版本。

```powershell
npm install
node node_modules/electron/install.js   # 如果 npm 关闭了 install 脚本
node scripts/prepare-tools.cjs           # 准备 yt-dlp.exe、ffmpeg.exe 并编译音乐引擎
npm start
npm run dist                             # 生成 release/XJ-Downloader-Setup-<版本>-x64.exe
```

`prepare-tools` 默认从小金工具箱的 `vendor/ffmpeg` 复制 FFmpeg，也可以用环境变量 `XJ_FFMPEG` 指定。解析调试脚本在 `tests/` 目录：`electron tests/probe.cjs --download <链接>`。

## 发布新版本

1. 修改 `package.json` 的版本号，提交后推送同名标签，例如 `v1.1.0`。
2. GitHub Actions（`.github/workflows/windows-release.yml`）会自动构建安装包，签名更新清单，然后发布到 Releases。
3. 首次发布前，需要在仓库 Settings → Secrets and variables → Actions 中添加 `XJ_UPDATE_SIGNING_KEY`。它的值是 `scripts/create-signing-key.cjs` 生成的私钥文件内容。私钥不要提交到仓库。

安装向导检测到已安装的版本时，会先自动卸载旧版再安装新版，设置、下载记录、登录和激活信息都会保留。

### 单独发布音乐引擎

1. 修改 `engines/music/VERSION`，提交后推送标签 `engine-v<版本>`，例如 `engine-v1.0.1`。
2. GitHub Actions（`.github/workflows/music-engine-release.yml`）会编译引擎、用同一把密钥签名，上传到固定的预发布版本 `music-engine`。它不会被标为最新版，不影响软件本身的更新检查。
3. 客户端下次启动时自动下载并启用新引擎。


## 实现

参考了以下开源项目和 SnapAny 的下载流程：

- [yt-dlp](https://github.com/yt-dlp/yt-dlp)（Unlicense）：随软件分发，负责 YouTube、X、TikTok、B 站等平台。YouTube 签名脚本用 Electron 自带的 Node.js 执行，不需要额外安装 deno。
- 抖音、快手、小红书的解析思路参考了 [Douyin_TikTok_Download_API](https://github.com/Evil0ctal/Douyin_TikTok_Download_API)、[XHS-Downloader](https://github.com/JoeanAmier/XHS-Downloader)、[KS-Downloader](https://github.com/JoeanAmier/KS-Downloader)。本项目没有复制它们的代码，而是在隐藏的内置浏览器窗口中打开作品页，截获页面自己请求的数据。请求签名由页面计算，平台更换签名算法后通常仍能使用。
- 下载：海外平台由 yt-dlp 多线程分片下载。国内平台按 8 段并行 Range 请求下载，每段失败会重试并切换备用线路。
- [FFmpeg](https://ffmpeg.org/)：无损合并音视频，许可证见安装目录 `resources/tools/LICENSES`。
- 音乐引擎通过本地进程调用 [go-music-dl v1.1.8](https://github.com/guohuiyuan/go-music-dl/tree/v1.1.8)。网易云及 QQ 的备选搜索使用 [XMusicDownloader](https://github.com/jadepeng/XMusicDownloader) 和 [MusicHelper](https://github.com/cwuom/MusicHelper) 使用过的平台接口。链接入口参考 [FindMusic](https://github.com/ddaodan/FindMusic) 的平台覆盖，其公开发布物为 Android APK。引擎源码和许可证见 `engines/music`。

| 文件 | 作用 |
| --- | --- |
| `src/main.cjs` | 激活、窗口、托盘、IPC 与下载队列 |
| `src/preload.cjs` | 渲染进程可调用的接口（`window.xj`） |
| `src/activation.cjs` | 激活码校验（scrypt，与小金同学相同的方案） |
| `src/settings.cjs` | 设置读写与校验 |
| `src/ytdlp.cjs` | yt-dlp 解析、画质选项、下载进度 |
| `src/quality.cjs` | 画质与编码选择 |
| `src/sites/*.cjs` | 抖音 / 快手 / 小红书解析器、页面抓包、作者主页批量收集 |
| `src/downloader.cjs` | 并行分段下载与 FFmpeg 合并 |
| `src/media.cjs` | H.264 转码、封面保存 |
| `src/music-engine-update.cjs` | 音乐引擎自动更新（签名清单校验、测速下载、空闲时替换） |
| `src/musicdl.cjs`、`src/musicdl-bridge.py` | MusicDL 扩展音源：准备 Python 环境、安装与升级 musicdl、搜索桥接 |
| `src/clip.cjs` | 视频 / 音频剪辑：本地预览协议 `xjclip://`、波形生成、FFmpeg 裁剪；试听音频转发 |
| `src/video-search.cjs` | 视频全网搜索 |
| `src/music.cjs`、`src/music-engine.cjs` | 音乐搜索、链接解析、换源与下载；调用 `engines/music` 音乐引擎 |
| `src/platforms.cjs` | 平台识别、内置登录、Cookie 导出 |
| `src/browser-login.cjs` | 打开 Edge / Chrome / Tabbit 登录 YouTube，并读取登录信息 |
| `src/cookie-import.cjs` | 筛选 YouTube 登录 Cookie，从 Firefox、文件或粘贴内容导入（备用） |
| `src/cookie-parse.cjs` | 自动识别各种格式的 Cookie 内容 |
| `src/app-update.cjs`、`src/engine-update.cjs`、`src/update-*.cjs` | 软件与引擎更新、线路测速、签名校验 |
| `src/ui/` | 界面（`index.html`、`app.js`、`app.css`）与品牌素材 |

## 声明

仅用于下载你有权保存的内容，例如自己发布的作品或已获授权的素材。请遵守各平台的用户协议，尊重作者版权。
