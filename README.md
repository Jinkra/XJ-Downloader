<div align="center">

<img src="src/ui/brand/logo.png" width="112" height="112" alt="小金下载器">

# 小金下载器

全网视频原画下载 · YouTube / X / TikTok / B 站 / 抖音 / 快手 / 小红书

![平台](https://img.shields.io/badge/Windows-10%20%2F%2011%20x64-0078d4)

</div>

粘贴视频链接或 App 里复制的分享口令，小金下载器会解析出平台提供的所有画质，默认选中最高画质。分开传输的视频流和音频流会用 FFmpeg `-c copy` 无损合并，不重新编码，得到的就是平台存储的原始码流。小红书视频会优先提供作者上传的原始文件。

首次打开每个版本需要输入激活码，激活记录加密保存在本机。微信搜索公众号「都拓文化」获取激活码。

## 支持的平台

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

## 使用

在视频工作区的「全网搜索」页输入关键词，可搜索 B 站、YouTube 和网页索引中的受支持平台作品。搜索结果可以打开原页面，也可以直接按平台可用的最高画质下载。「视频下载」页可粘贴视频链接或分享口令。

1. 复制视频链接或分享文字，粘贴到输入框，会自动识别平台并开始解析。
2. 选择画质，默认是「原画」，点击下载。
3. 下载列表里可以打开文件、在文件夹中显示、取消、重试或继续。

「设置」按通用、视频下载、音乐下载和更新与诊断分组。视频和音乐可分别配置保存位置，网络代理和任务上限共用。「账号登录」页可以登录各平台账号，Cookie 只保存在本机，用于解析更高画质和受限视频。

海外平台需要代理。默认跟随 Windows 系统代理，也可以改为自定义地址，例如 `http://127.0.0.1:7890`。

### 音乐下载

音乐工作区的「全网搜索」页可同时搜索网易云音乐、QQ 音乐、酷狗、酷我和咪咕，也可选择单个平台。「音乐下载」页用于解析歌曲、歌单和专辑的分享链接。音质决定优先获取哪一档音源，输出格式默认是 WAV，也可选 MP3。可在设置的「音乐下载」中保存默认搜索范围、音质和格式。每个已入队的任务会保留自己选定的格式。

下载后由 FFmpeg 生成 PCM WAV 或 MP3。咪咕 Z3D 流在平台提供该流的文件密钥时，由音乐引擎先解码。其他格式由 FFmpeg 识别实际音频内容。设置中可开启歌词和歌曲信息，MP3 也可嵌入封面。

### 批量下载

在「批量下载」页一次粘贴多个链接、分享文字，或导入文本文件，可选画质上限，逐个解析后加入下载。以下链接会先展开成作品列表：

- 作者主页：抖音 `douyin.com/user/…`、快手 `kuaishou.com/profile/…`、小红书 `xiaohongshu.com/user/profile/…`。软件在内置浏览器中打开主页并自动滚动，收集已加载的作品。小红书、快手需先登录。
- 合集 / 播放列表 / 频道：YouTube 播放列表和频道、B 站空间和合集等，由 yt-dlp 展开。

### 后台下载与续传

- 关闭窗口默认最小化到系统托盘，下载在后台继续，完成后弹出 Windows 通知。托盘菜单可以打开主界面、打开下载文件夹或退出。
- 退出或意外关闭时，未完成的任务会标记为「已暂停」，下次启动自动继续。YouTube、B 站等由 yt-dlp 下载的任务从已下载的位置续传。抖音、快手、小红书的视频地址有时效，续传时会重新解析再下载。

### 封面、字幕、弹幕与转码

设置 →「视频下载」中可以打开：

- 保存封面图：与视频同名的 `.jpg`。
- 下载字幕：YouTube 等平台的中英文字幕，转换为 `.srt`。
- 下载弹幕：B 站弹幕，保存为 `.xml`。
- 转码为 H.264：把 AV1 / VP9 / H.265 视频重新编码成通用 MP4，所有播放器都能直接播放。转码比较慢，画质会有轻微损失，默认关闭。

## 更新

- **解析引擎**：每次启动在后台检查 yt-dlp 新版本，有更新就静默下载替换。也可以在设置里点「立即更新」。
- **软件本身**：启动时检查 GitHub Releases，发现新版本时弹窗提示，由你决定是否下载。下载完成后自动安装并重启。可在设置中关闭启动检查。
- **线路**：GitHub 直连、GHFast、GH-Proxy、GH-Proxy CDN、Dpik 加速。先并行测速，选最快的一条，失败自动切换到下一条。下载后做 SHA-256 校验。软件更新清单用 ed25519 签名，加速线路无法伪造更新包。

### 发布新版本

1. 修改 `package.json` 的版本号，提交后推送同名标签，例如 `v1.1.0`。
2. GitHub Actions（`.github/workflows/windows-release.yml`）会自动构建安装包，签名更新清单，然后发布到 Releases。
3. 首次发布前，需要在仓库 Settings → Secrets and variables → Actions 中添加 `XJ_UPDATE_SIGNING_KEY`。它的值是 `scripts/create-signing-key.cjs` 生成的私钥文件内容。私钥不要提交到仓库。

## 实现

参考了以下开源项目和 SnapAny 的下载流程：

- [yt-dlp](https://github.com/yt-dlp/yt-dlp)（Unlicense）：随软件分发，负责 YouTube、X、TikTok、B 站等平台。YouTube 签名脚本用 Electron 自带的 Node.js 执行，不需要额外安装 deno。
- 抖音、快手、小红书的解析思路参考了 [Douyin_TikTok_Download_API](https://github.com/Evil0ctal/Douyin_TikTok_Download_API)、[XHS-Downloader](https://github.com/JoeanAmier/XHS-Downloader)、[KS-Downloader](https://github.com/JoeanAmier/KS-Downloader)。本项目没有复制它们的代码，而是在隐藏的内置浏览器窗口中打开作品页，截获页面自己请求的数据。请求签名由页面计算，平台更换签名算法后通常仍能使用。
- 下载：海外平台由 yt-dlp 多线程分片下载。国内平台按 8 段并行 Range 请求下载，每段失败会重试并切换备用线路。
- [FFmpeg](https://ffmpeg.org/)：无损合并音视频，许可证见安装目录 `resources/tools/LICENSES`。
- 音乐引擎通过本地进程调用 [go-music-dl v1.1.8](https://github.com/guohuiyuan/go-music-dl/tree/v1.1.8)。网易云及 QQ 的备选搜索使用 [XMusicDownloader](https://github.com/jadepeng/XMusicDownloader) 和 [MusicHelper](https://github.com/cwuom/MusicHelper) 使用过的平台接口。链接入口参考 [FindMusic](https://github.com/ddaodan/FindMusic) 的平台覆盖，其公开发布物为 Android APK。引擎源码和许可证见 `engines/music`。

| 文件 | 作用 |
| --- | --- |
| `src/main.cjs` | 激活、窗口、IPC 与下载队列 |
| `src/activation.cjs` | 激活码校验（scrypt，与小金同学相同的方案） |
| `src/ytdlp.cjs` | yt-dlp 解析、画质选项、下载进度 |
| `src/sites/*.cjs` | 抖音 / 快手 / 小红书解析器与页面抓包 |
| `src/downloader.cjs` | 并行分段下载与 FFmpeg 合并 |
| `src/platforms.cjs` | 平台识别、内置登录、Cookie 导出 |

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

## 声明

仅用于下载你有权保存的内容，例如自己发布的作品或已获授权的素材。请遵守各平台的用户协议，尊重作者版权。
