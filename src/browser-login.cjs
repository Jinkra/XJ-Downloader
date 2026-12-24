// 用电脑上真正的浏览器（Edge / Chrome / Tabbit）登录 YouTube：Google 不允许在内嵌窗口登录，但普通浏览器可以。
// 使用软件自己新建的独立资料目录，不接触用户平时的书签、密码和其他网站登录。
//   第一步：以普通方式打开登录页，检测到登录成功后自动关闭窗口（用户自己关闭也可以）；
//   第二步：在后台无界面地打开同一份资料，通过浏览器自带的调试管道读取 Cookie，随即退出。
const { execFile, spawn } = require('node:child_process');
const { existsSync } = require('node:fs');
const { mkdir, rm, stat } = require('node:fs/promises');
const path = require('node:path');

// 登录成功后停在 robots.txt：窗口标题独一无二，可以据此判断已登录；页面也不会刷新掉刚拿到的登录信息
const YOUTUBE_LOGIN = 'https://accounts.google.com/ServiceLogin?service=youtube&passive=true&continue='
  + encodeURIComponent('https://www.youtube.com/signin?action_handle_signin=true&app=desktop&next=' + encodeURIComponent('/robots.txt'));
const YOUTUBE_DONE = 'youtube\\.com/robots\\.txt';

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

// 优先用系统默认浏览器，其次按 Edge、Chrome、Tabbit 的顺序
function findBrowser({ progId = '', paths = {} } = {}, env = process.env, exists = existsSync) {
  const found = [];
  for (const browser of BROWSERS) {
    const candidates = [paths[browser.exeName], ...[env['ProgramFiles(x86)'], env.ProgramFiles, env.LOCALAPPDATA].map((base) => base && path.win32.join(base, browser.file))];
    const exe = candidates.find((candidate) => candidate && exists(candidate));
    if (exe) found.push({ ...browser, exe });
  }
  return found.find((browser) => progId.startsWith(browser.progId)) || found[0] || null;
}

// 与软件的代理设置保持一致；“跟随系统”时浏览器默认就用系统代理
function proxyArgs({ proxyMode, proxyUrl } = {}) {
  if (proxyMode === 'none') return ['--no-proxy-server'];
  if (proxyMode === 'custom' && proxyUrl) return ['--proxy-server=' + proxyUrl.replace(/^socks5h:/i, 'socks5:')];
  return [];
}

const baseArgs = (profile) => ['--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check', '--disable-sync',
  '--disable-background-mode', '--disable-features=msStartupBoost,msImplicitSignin'];

// 监视登录窗口：标题匹配 done 时像用户点关闭那样关掉它；窗口都没了就返回
function watchWindow(pid, done) {
  const script = `$seen=$false;$gone=0;while($true){Start-Sleep -Milliseconds 700;$p=Get-Process -Id ${pid} -EA SilentlyContinue;if(!$p){break};
if($p.MainWindowHandle -ne 0){$seen=$true;$gone=0;if($p.MainWindowTitle -match '${done}'){[void]$p.CloseMainWindow()}}elseif($seen){$gone++;if($gone -ge 4){break}}}`;
  return spawn('powershell.exe', powershell(script), { windowsHide: true, stdio: 'ignore' });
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
  if (child.exitCode === null) await new Promise((resolve) => { execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, resolve); });
}

// 打开登录页，登录完成或窗口全部关闭、浏览器完全退出后返回
function openWindow(exe, profile, url, { done, extra = [] }) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, [...baseArgs(profile), ...extra, '--new-window', url], { stdio: 'ignore' });
    child.on('error', reject);
    child.on('spawn', () => {
      const watcher = watchWindow(child.pid, done);
      watcher.on('error', () => {}); // 监视不可用时，仍可由用户手动关闭窗口
      watcher.on('close', (code) => { if (code === 0) endLingering(child, profile).catch(reject); });
      child.on('close', () => { watcher.kill(); resolve(); });
    });
  });
}

// 通过 --remote-debugging-pipe 通信：只有本进程能访问，不会在本机开放端口
function readCookies(exe, profile, { timeout = 30000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, [...baseArgs(profile), '--headless=new', '--disable-gpu', '--remote-debugging-pipe', 'about:blank'],
      { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
    let result = null;
    const timer = setTimeout(() => child.kill(), timeout);
    const send = (message) => child.stdio[3].write(JSON.stringify(message) + '\0');
    child.stdio[3].on('error', () => {});
    child.stdio[4].on('error', () => {});
    let chunks = [];
    child.stdio[4].on('data', (chunk) => {
      let start = 0;
      for (let end = chunk.indexOf(0); end >= 0; end = chunk.indexOf(0, start)) {
        chunks.push(chunk.subarray(start, end));
        const message = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        chunks = []; start = end + 1;
        if (message.id === 1) { result = message.result?.cookies || null; send({ id: 2, method: 'Browser.close' }); }
      }
      chunks.push(chunk.subarray(start));
    });
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    // 等浏览器完全退出再返回，避免资料目录仍被占用
    child.on('close', () => {
      clearTimeout(timer);
      if (result) resolve(result); else reject(new Error('读取登录信息失败，请确认登录窗口已全部关闭后重试。'));
    });
    send({ id: 1, method: 'Storage.getCookies' });
  });
}

async function loginYoutube(dir, proxy) {
  const browser = findBrowser(await registryInfo());
  if (!browser) throw new Error('这台电脑上没有找到 Edge、Chrome 或 Tabbit，请使用下方的其他方式。');
  const profile = path.join(dir, browser.id);
  await mkdir(profile, { recursive: true });
  await openWindow(browser.exe, profile, YOUTUBE_LOGIN, { done: YOUTUBE_DONE, extra: proxyArgs(proxy) });
  return readCookies(browser.exe, profile);
}

// 退出登录时一并删除独立资料，否则下次打开仍是登录状态
const clear = (dir) => rm(dir, { recursive: true, force: true, maxRetries: 3 });

module.exports = { registryInfo, findBrowser, proxyArgs, openWindow, readCookies, loginYoutube, clear, YOUTUBE_DONE };
