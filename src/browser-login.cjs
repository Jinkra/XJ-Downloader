// 用电脑上真正的浏览器（Edge / Chrome / Tabbit）登录 YouTube：Google 不允许在内嵌窗口登录，但普通浏览器可以。
// 使用软件自己新建的独立资料目录，不接触用户平时的书签、密码和其他网站登录。
//   第一步：以普通方式打开登录页，检测到登录成功后自动关闭窗口（用户自己关闭也可以）；
//   第二步：在后台无界面地打开同一份资料，通过浏览器自带的调试管道读取 Cookie，随即退出。
const { execFile, spawn } = require('node:child_process');
const { existsSync } = require('node:fs');
const { mkdir, rm, stat } = require('node:fs/promises');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { pathToFileURL } = require('node:url');

// 与 YouTube 网页上「登录」按钮相同的地址；登录成功后 Google 会跳到 YOUTUBE_DONE 里的网站
const YOUTUBE_LOGIN = 'https://accounts.google.com/ServiceLogin?service=youtube&passive=true&continue='
  + encodeURIComponent('https://www.youtube.com/signin?action_handle_signin=true&app=desktop&next=' + encodeURIComponent('/'));
const YOUTUBE_DONE = ['https://www.youtube.com/', 'https://m.youtube.com/', 'https://consent.youtube.com/'];

// progId 是设为默认浏览器时系统记录的标识前缀
const BROWSERS = [
  { id: 'edge', name: 'Edge', exeName: 'msedge.exe', progId: 'MSEdge', file: 'Microsoft\\Edge\\Application\\msedge.exe' },
  { id: 'chrome', name: 'Chrome', exeName: 'chrome.exe', progId: 'Chrome', file: 'Google\\Chrome\\Application\\chrome.exe' },
  { id: 'tabbit', name: 'Tabbit', exeName: 'Tabbit Browser.exe', progId: 'TbBr', file: 'Tabbit Browser\\Application\\Tabbit Browser.exe' },
];

const powershell = (script) => ['-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8;' + script];

// 从注册表读取默认浏览器和各浏览器的安装位置（Tabbit 常装在自定义目录）；读不到时用常见目录兜底
function registryInfo() {
  const names = BROWSERS.map((b) => `'${b.exeName}'`).join(',');
  return new Promise((resolve) => {
    execFile('powershell.exe', powershell(`$r=@{progId=[string](Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice' -EA SilentlyContinue).ProgId;paths=@{}};
foreach($n in ${names}){foreach($h in 'HKCU:','HKLM:'){$v=(Get-ItemProperty "$h\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\$n" -EA SilentlyContinue).'(default)';if($v -and !$r.paths[$n]){$r.paths[$n]=$v.Trim('"')}}};$r|ConvertTo-Json -Compress`),
    { windowsHide: true, timeout: 15000 }, (error, stdout) => {
      try { resolve(JSON.parse(stdout)); } catch { resolve({}); }
    });
  });
}

// 已安装的浏览器，系统默认的排最前，其余按 Edge、Chrome、Tabbit 的顺序
function findBrowsers({ progId = '', paths = {} } = {}, env = process.env, exists = existsSync) {
  const found = [];
  for (const browser of BROWSERS) {
    const candidates = [paths[browser.exeName], ...[env['ProgramFiles(x86)'], env.ProgramFiles, env.LOCALAPPDATA].map((base) => base && path.win32.join(base, browser.file))];
    const exe = candidates.find((candidate) => candidate && exists(candidate));
    if (exe) found.push({ ...browser, exe });
  }
  return found.sort((a, b) => progId.startsWith(b.progId) - progId.startsWith(a.progId));
}
const installed = async () => findBrowsers(await registryInfo());

// 与软件的代理设置保持一致；“跟随系统”时浏览器默认就用系统代理
function proxyArgs({ proxyMode, proxyUrl } = {}) {
  if (proxyMode === 'none') return ['--no-proxy-server'];
  if (proxyMode === 'custom' && proxyUrl) return ['--proxy-server=' + proxyUrl.replace(/^socks5h:/i, 'socks5:')];
  return [];
}

const baseArgs = (profile) => ['--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check', '--disable-sync',
  '--disable-background-mode', '--disable-features=msStartupBoost,msImplicitSignin'];

const run = (file, args) => new Promise((resolve) => { execFile(file, args, { windowsHide: true, timeout: 20000 }, () => resolve()); });
const killTree = (pid) => run('taskkill', ['/PID', String(pid), '/T', '/F']);
const quote = (text) => `'${text.replaceAll("'", "''")}'`;

// 上次没有正常结束的登录浏览器会占用资料目录，先结束它。只针对使用本软件独立资料的进程，不影响用户平时的浏览器
const killStale = (exe, profile) => run('powershell.exe', powershell(`$dir=${quote('--user-data-dir=' + profile)};
Get-CimInstance Win32_Process -Filter ${quote(`Name='${path.win32.basename(exe)}'`)}|Where-Object{$_.CommandLine -and $_.CommandLine.Contains($dir)}|ForEach-Object{Stop-Process -Id $_.ProcessId -Force -EA SilentlyContinue}`));

// 监视登录窗口：窗口都没了就返回
function watchWindow(pid) {
  const script = `$seen=$false;$gone=0;while($true){Start-Sleep -Milliseconds 700;$p=Get-Process -Id ${pid} -EA SilentlyContinue;if(!$p){break};
if($p.MainWindowHandle -ne 0){$seen=$true;$gone=0}elseif($seen){$gone++;if($gone -ge 4){break}}}`;
  return spawn('powershell.exe', powershell(script), { windowsHide: true, stdio: 'ignore' });
}

// 像用户点关闭那样关掉所有窗口
const closeWindows = (pid) => run('powershell.exe', powershell(`for($i=0;$i -lt 10;$i++){$p=Get-Process -Id ${pid} -EA SilentlyContinue;if(!$p -or $p.MainWindowHandle -eq 0){break};[void]$p.CloseMainWindow();Start-Sleep -Milliseconds 500}`));

// 登录开始后是否到过指定网址。Google 只有在登录成功后才会跳到那里，即使那个页面本身报错也说明已经登录
function visited(profile, prefixes, since) {
  let db;
  try {
    const url = pathToFileURL(path.join(profile, 'Default', 'History'));
    url.search = '?immutable=1'; // 浏览器正在使用这个文件，只读且不加锁
    db = new DatabaseSync(url.href, { readOnly: true });
    const chromeTime = (since + 11644473600000) * 1000;
    return prefixes.some((prefix) => db.prepare('SELECT 1 FROM urls WHERE substr(url, 1, ?) = ? AND last_visit_time >= ? LIMIT 1').get(prefix.length, prefix, chromeTime));
  } catch { return false; } finally { db?.close(); } // 正在写入时可能读不出来，下一轮再试
}

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// 有的浏览器（如 Tabbit）关窗后仍驻留后台。Cookie 最迟 30 秒写入磁盘，等写完再结束，否则会丢失刚完成的登录
async function endLingering(child, profile) {
  const file = path.join(profile, 'Default', 'Network', 'Cookies');
  const closedAt = Date.now();
  while (child.exitCode === null && Date.now() - closedAt < 33000) {
    await wait(500);
    const written = await stat(file).then((s) => s.mtimeMs, () => 0);
    if (written > closedAt) { await wait(500); break; }
  }
  if (child.exitCode === null) await killTree(child.pid);
}

// 打开登录页，登录完成（到达 done 开头的网址）或窗口全部关闭、浏览器完全退出后返回。
// onOpen 收到 { finish, cancel }：finish 立即关窗并继续，cancel 直接放弃；onClosing 在开始收尾时调用
function openWindow(exe, profile, url, { done, extra = [], timeout = 15 * 60000, onOpen = () => {}, onClosing = () => {} }) {
  return new Promise((resolve, reject) => {
    const since = Date.now();
    const child = spawn(exe, [...baseArgs(profile), ...extra, '--new-window', url], { stdio: 'ignore' });
    child.on('error', reject);
    child.on('spawn', () => {
      let closing = false, failure = null;
      const cancel = (message = '已取消登录。') => { if (child.exitCode !== null) return undefined; failure ||= new Error(message); return killTree(child.pid); };
      const finish = async ({ close = true } = {}) => {
        if (closing) return;
        closing = true;
        clearInterval(poll);
        onClosing();
        if (close) await closeWindows(child.pid);
        await endLingering(child, profile);
      };
      const poll = setInterval(() => { if (visited(profile, done, since)) finish(); }, 1000);
      const timer = setTimeout(() => cancel('等待登录超时，请重试。'), timeout);
      const watcher = watchWindow(child.pid);
      watcher.on('error', () => {}); // 监视不可用时，仍可由用户点「我已登录」继续
      watcher.on('close', (code) => { if (code === 0) finish({ close: false }); });
      child.on('exit', () => {
        clearInterval(poll); clearTimeout(timer); watcher.kill();
        if (failure) reject(failure); else resolve();
      });
      onOpen({ finish: () => finish(), cancel: () => cancel() });
    });
  });
}

// 通过 --remote-debugging-pipe 通信：只有本进程能访问，不会在本机开放端口。
// 给出 visit 时：如果 ready 不满足（或 refresh 要求重新获取），就在后台打开 visit，让网站补发登录信息，最多等 settle 毫秒
function readCookies(exe, profile, { extra = [], visit = '', ready = () => true, refresh = false, settle = 20000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, [...baseArgs(profile), ...extra, '--headless=new', '--disable-gpu', '--remote-debugging-pipe', 'about:blank'],
      { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
    let result = null, chunks = [], nextId = 0;
    const waiting = new Map();
    const timer = setTimeout(() => killTree(child.pid), 30000 + (visit ? settle : 0));
    const call = (method, params = {}) => new Promise((done) => { waiting.set(++nextId, done); child.stdio[3].write(JSON.stringify({ id: nextId, method, params }) + '\0'); });
    const getCookies = async () => (await call('Storage.getCookies'))?.cookies || null;
    child.stdio[3].on('error', () => {});
    child.stdio[4].on('error', () => {});
    child.stdio[4].on('data', (chunk) => {
      let start = 0;
      for (let end = chunk.indexOf(0); end >= 0; end = chunk.indexOf(0, start)) {
        chunks.push(chunk.subarray(start, end));
        const message = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        chunks = []; start = end + 1;
        waiting.get(message.id)?.(message.result); waiting.delete(message.id);
      }
      chunks.push(chunk.subarray(start));
    });
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    // 等浏览器完全退出再返回，避免资料目录仍被占用
    child.on('close', () => {
      clearTimeout(timer);
      if (result) resolve(result); else reject(new Error('读取登录信息失败，请确认登录窗口已全部关闭后重试。'));
    });
    (async () => {
      result = await getCookies();
      if (visit && result && (refresh || !ready(result))) {
        const started = Date.now();
        await call('Target.createTarget', { url: visit });
        // 刷新时旧的登录信息本来就在，至少等几秒让网站换发新的
        while (Date.now() - started < settle) {
          await wait(1000);
          result = await getCookies() || result;
          if (ready(result) && (!refresh || Date.now() - started > 8000)) break;
        }
      }
      call('Browser.close');
    })();
  });
}

const has = (cookies, name, site) => cookies.some((c) => c.name === name && ('.' + c.domain.replace(/^\./, '')).endsWith('.' + site));
// yt-dlp 两个都要有才算登录
const youtubeReady = (cookies) => has(cookies, 'SAPISID', 'youtube.com') && has(cookies, 'LOGIN_INFO', 'youtube.com');

async function loginYoutube(dir, proxy, { browserId, ...events } = {}) {
  const browsers = await installed();
  const browser = browsers.find((b) => b.id === browserId) || browsers[0];
  if (!browser) throw new Error('这台电脑上没有找到 Edge、Chrome 或 Tabbit，请使用下方的其他方式。');
  const profile = path.join(dir, browser.id);
  const extra = proxyArgs(proxy);
  await mkdir(profile, { recursive: true });
  await killStale(browser.exe, profile);
  await openWindow(browser.exe, profile, YOUTUBE_LOGIN, { done: YOUTUBE_DONE, extra, ...events });
  const cookies = await readCookies(browser.exe, profile);
  // Google 已登录但 YouTube 那一步出错：后台再走一次跳转，补上 YouTube 的登录信息
  if (youtubeReady(cookies) || !has(cookies, 'SAPISID', 'google.com')) return cookies;
  return readCookies(browser.exe, profile, { extra, visit: YOUTUBE_LOGIN, ready: youtubeReady });
}

// 登录信息过期时，用上次登录留下的独立资料在后台换一份新的；没有可用资料时返回 null
async function refreshYoutube(dir, proxy) {
  const used = [];
  for (const browser of await installed()) {
    const profile = path.join(dir, browser.id);
    const time = await stat(path.join(profile, 'Default', 'Network', 'Cookies')).then((s) => s.mtimeMs, () => 0);
    if (time) used.push({ exe: browser.exe, profile, time });
  }
  const last = used.sort((a, b) => b.time - a.time)[0];
  if (!last) return null;
  await killStale(last.exe, last.profile);
  const cookies = await readCookies(last.exe, last.profile, { extra: proxyArgs(proxy), visit: YOUTUBE_LOGIN, refresh: true, ready: youtubeReady });
  return youtubeReady(cookies) ? cookies : null;
}

// 退出登录时一并删除独立资料，否则下次打开仍是登录状态
const clear = (dir) => rm(dir, { recursive: true, force: true, maxRetries: 3 });

module.exports = { installed, findBrowsers, proxyArgs, killStale, visited, openWindow, readCookies, loginYoutube, refreshYoutube, clear };
