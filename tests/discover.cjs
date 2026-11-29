// Dev helper: finds a few public sample links on 快手 / 小红书 home feeds for probe testing.
const { app } = require('electron');
const path = require('node:path');
app.setPath('userData', path.join(app.getPath('temp'), 'xj-downloader-probe'));

app.on('window-all-closed', () => {}); // hidden parser windows must not end the probe
app.whenReady().then(async () => {
  const { sniff } = require('../src/sites/sniffer.cjs');
  const grab = (url, evaluate, pick) => sniff(url, { match: (u) => /graphql|homefeed|feed/.test(u), evaluate, timeout: 20000,
    done: (caps, ev, _f, last) => { const r = pick(JSON.stringify(caps.map((c) => c.json)) + JSON.stringify(ev || '')); return r.length >= 3 || last ? r : null; } }).catch((e) => [e.message]);
  const ks = await grab('https://www.kuaishou.com/new-reco', 'JSON.stringify(window.__APOLLO_STATE__||null)',
    (t) => [...new Set((t.match(/"(?:id|photoId)\\?"\s*:\s*\\?"(3x[a-z0-9]{10,})/g) || []).map((m) => m.match(/3x[a-z0-9]+/)[0]))].slice(0, 5).map((id) => 'https://www.kuaishou.com/short-video/' + id));
  console.log('KS', JSON.stringify(ks));
  const xhs = await grab('https://www.xiaohongshu.com/explore?channel_id=homefeed.video', `(() => { const f = window.__INITIAL_STATE__?.feed?.feeds; const v = f && (f._value || f.value || f); try { return JSON.stringify((Array.isArray(v) ? v : []).map(x => ({ id: x.id, t: x.xsecToken, type: x.noteCard?.type }))); } catch (e) { return null; } })()`,
    (t) => { const out = []; const re = /\\?"id\\?":\\?"([0-9a-f]{24})\\?",\\?"t\\?":\\?"([^"\\]+)\\?",\\?"type\\?":\\?"(\w+)/g; let m; while ((m = re.exec(t))) out.push(`${m[3]} https://www.xiaohongshu.com/explore/${m[1]}?xsec_token=${m[2]}&xsec_source=pc_feed`); return out.slice(0, 8); });
  console.log('XHS', JSON.stringify(xhs, null, 1));
  app.quit();
});
