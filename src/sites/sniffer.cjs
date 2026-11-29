// Opens a page in a hidden window that shares the sign-in session, and captures the JSON
// the page itself requests. The site computes its own request signatures, so nothing breaks
// when those algorithms change.
const { BrowserWindow } = require('electron');
const { SITE_PARTITION } = require('../platforms.cjs');

const DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

/**
 * @param {string} url page to open
 * @param {object} options
 *   match(url) -> boolean       response URLs whose JSON body to keep
 *   evaluate                     page script run after load and on every poll; returns data or null
 *   done(captures, evaluated, finalUrl, last, elapsed)  returns a result when enough was collected
 *   challenge(finalUrl, captures) returns a message when the site wants a login or captcha:
 *                                the window is then shown so the user can pass it, and parsing
 *                                continues once the page loads the data
 *   onChallenge(message)         tells the UI that the window is waiting for the user
 *   timeout                      ms
 */
const USER_TIMEOUT = 180000;
function sniff(url, { match, evaluate, done, challenge, onChallenge, timeout = 25000, userAgent = DESKTOP_UA, show = false }) {
  return new Promise((resolve, reject) => {
    const win = new BrowserWindow({
      show, width: 1200, height: 860, title: '小金下载器 · 解析中',
      webPreferences: { partition: SITE_PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, offscreen: false },
    });
    win.webContents.setAudioMuted(true);
    win.webContents.setUserAgent(userAgent);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    const captures = [];
    const pending = new Map();
    let finished = false, evaluated = null, finalUrl = url, waitingUser = false;
    const started = Date.now();
    const dbg = win.webContents.debugger;

    const finish = (error, value) => {
      if (finished) return;
      finished = true;
      clearInterval(poller); clearTimeout(timer);
      try { dbg.detach(); } catch {}
      if (!win.isDestroyed()) { win.removeAllListeners('close'); win.destroy(); }
      error ? reject(error) : resolve(value);
    };
    const check = () => {
      if (finished) return;
      if (!waitingUser && challenge) {
        const message = challenge(finalUrl, captures);
        if (message) {
          waitingUser = true;
          clearTimeout(timer);
          timer = setTimeout(expire, USER_TIMEOUT);
          win.setTitle('小金下载器 · ' + message);
          win.center(); win.show(); win.focus();
          onChallenge?.(message);
        }
      }
      try {
        const result = done(captures, evaluated, finalUrl, false, Date.now() - started, waitingUser);
        if (result) finish(null, result);
      } catch (error) { finish(error); }
    };

    try { dbg.attach('1.3'); } catch (error) { finish(error); return; }
    dbg.on('message', async (_event, method, params) => {
      if (method === 'Network.responseReceived' && match && match(params.response.url)) pending.set(params.requestId, params.response.url);
      if (method === 'Network.loadingFinished' && pending.has(params.requestId)) {
        const responseUrl = pending.get(params.requestId);
        pending.delete(params.requestId);
        try {
          const { body, base64Encoded } = await dbg.sendCommand('Network.getResponseBody', { requestId: params.requestId });
          const text = base64Encoded ? Buffer.from(body, 'base64').toString('utf8') : body;
          captures.push({ url: responseUrl, json: JSON.parse(text) });
          check();
        } catch {}
      }
    });
    dbg.sendCommand('Network.enable', { maxResourceBufferSize: 20 * 1024 * 1024, maxTotalBufferSize: 60 * 1024 * 1024 }).catch(() => {});

    const runEval = async () => {
      if (finished || !evaluate || win.isDestroyed()) return;
      try { evaluated = await win.webContents.executeJavaScript(evaluate, true); } catch {}
      check();
    };
    win.webContents.on('did-navigate', (_e, u) => { finalUrl = u; });
    win.webContents.on('did-finish-load', runEval);
    const poller = setInterval(runEval, 1200);
    const expire = () => {
      try {
        const result = done(captures, evaluated, finalUrl, true, Date.now() - started);
        if (result) return finish(null, result);
      } catch (error) { return finish(error); }
      finish(new Error(waitingUser ? '验证超时，请重新解析并在弹出的窗口中完成登录或验证。' : '解析超时：页面没有返回视频信息。可能需要在设置 → 账号登录中登录该平台，或稍后重试。'));
    };
    let timer = setTimeout(expire, timeout);
    // Closing the verification window means the user gave up.
    win.on('close', () => { if (!finished) finish(new Error('已取消解析。')); });
    win.loadURL(url, { userAgent }).catch(() => {});
  });
}

// Follows a short share link (v.douyin.com, xhslink.com, v.kuaishou.com) to its real address.
function resolveRedirect(url, userAgent = DESKTOP_UA) {
  return new Promise((resolve) => {
    const win = new BrowserWindow({ show: false, webPreferences: { partition: SITE_PARTITION, sandbox: true, contextIsolation: true } });
    let last = url, settled = false;
    const done = () => { if (settled) return; settled = true; clearTimeout(timer); if (!win.isDestroyed()) win.destroy(); resolve(last); };
    const timer = setTimeout(done, 12000);
    const onUrl = (u) => { last = u; };
    win.webContents.on('will-redirect', (_e, u) => onUrl(u));
    win.webContents.on('did-redirect-navigation', (_e, u) => onUrl(u));
    win.webContents.on('did-navigate', (_e, u) => { onUrl(u); done(); });
    win.webContents.on('did-fail-load', done);
    win.loadURL(url, { userAgent }).catch(done);
  });
}

module.exports = { sniff, resolveRedirect, DESKTOP_UA };
