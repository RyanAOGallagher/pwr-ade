const { app, BrowserWindow, ipcMain, Notification, nativeTheme, dialog } = require('electron')
const { execFile } = require('child_process')
const os = require('os')
const path = require('path')
const fs = require('fs')
const http = require('http')
const pty = require('node-pty')
const { listChats, UUID } = require('./chats')
const { scaffoldHub, scaffoldProject, addNotifyHooks } = require('./scaffold')

// Sidebar groups, user-editable via config.json in the repo root (auto-created on first launch):
//   { "harness": "claude",
//     "groups": [{ "title": "Projects", "path": "~/Desktop/projects" }, ...] }
// Each group's subfolders are listed as projects under its title; the sidebar switcher browses
// them. `hub` is the folder of the
// single PM session (briefs + log); default `<first group>/_hub`. `harness` picks the CLI new/resumed sessions run — "claude" (default), "crush",
// or "antigravity"; the sidebar picker writes it.
// Legacy shape `{ "roots": ["~/Desktop/projects"] }` still works (title = folder name).
const CONFIG_FILE = path.join(__dirname, 'config.json')
const DEFAULT_CONFIG = {
  harness: 'claude',
  groups: [
    { title: 'Projects', path: '~/Desktop/projects' },
    { title: 'Work', path: '~/Desktop/work' }
  ]
}
const HARNESSES = {
  claude: { cmd: 'claude', resume: 'claude --continue || claude' },
  crush: { cmd: 'crush', resume: 'crush --continue || crush' },
  antigravity: { cmd: 'agy', resume: 'agy --continue || agy' }
}
const resolveHarness = h => {
  const key = h === 'agy' ? 'antigravity' : h
  return Object.hasOwn(HARNESSES, key) ? key : null
}

const expandHome = p => (p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p)

function loadConfig() {
  let cfg = {}
  try { cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) } catch {}
  let groups = []
  if (Array.isArray(cfg.groups)) {
    groups = cfg.groups
      .filter(g => g && typeof g.path === 'string' && g.path.trim())
      .map(g => ({ title: g.title || path.basename(g.path), dir: expandHome(g.path) }))
  } else if (Array.isArray(cfg.roots)) {
    groups = cfg.roots.filter(r => typeof r === 'string').map(r => ({ title: path.basename(r), dir: expandHome(r) }))
  }
  if (!groups.length) groups = DEFAULT_CONFIG.groups.map(g => ({ title: g.title, dir: expandHome(g.path) }))
  // the one PM session's folder
  const hub = typeof cfg.hub === 'string' && cfg.hub.trim() ? expandHome(cfg.hub) : path.join(groups[0].dir, '_hub')
  // sidebar switcher: one folder to browse per group (`group` = its section)
  const contexts = groups.map(g => ({ title: g.title, group: g.title, dir: g.dir }))
  const rawHarness = cfg.harness === 'agy' ? 'antigravity' : cfg.harness
  const harness = ['claude', 'crush', 'antigravity'].includes(rawHarness) ? rawHarness : 'claude'
  // where briefs and *timeline.md are looked up (pinned folders last, so their own timelines show): the hub first, then the per-group
  // `_hub` folders left over from the one-hub-per-group period (their files stayed put)
  // `pinned` (optional): folders listed above every group as projects, e.g. a personal notes folder
  const pinned = (Array.isArray(cfg.pinned) ? cfg.pinned : []).filter(p => typeof p === 'string' && p.trim())
    .map(p => ({ name: path.basename(expandHome(p)), dir: expandHome(p) }))
  const briefDirs = [...new Set([hub, ...groups.map(g => path.join(g.dir, '_hub')), ...pinned.map(p => p.dir)])]
  const focus = Array.isArray(cfg.focus) ? cfg.focus.filter(f => typeof f === 'string') : []
  return { groups, hub, contexts, briefDirs, harness, focus, pinned }
}
const loadRoots = () => loadConfig().groups.map(g => g.dir)

const SKIP = new Set(['_hub', 'builds', 'deprecated', 'node_modules', 'untitled folder', '__pycache__'])

const ptys = new Map()
let win
let hubPort = 43917

// ptys keep emitting while the window tears down on quit — sending to a
// destroyed window throws, so every renderer send goes through this guard
const sendToWin = (...args) => { if (win && !win.isDestroyed()) win.webContents.send(...args) }

// Case-insensitive lookup of a project folder by name across all configured roots
function findProject(name) {
  const want = name.toLowerCase()
  for (const root of loadRoots()) {
    if (!fs.existsSync(root)) continue
    for (const d of fs.readdirSync(root, { withFileTypes: true })) {
      if (!d.isDirectory() || d.name.startsWith('.') || SKIP.has(d.name)) continue
      if (d.name.toLowerCase() === want) return { name: d.name, dir: path.join(root, d.name) }
    }
  }
  return null
}

// Receives events from Claude Code hooks (hub-notify.sh) and open requests
// from hub sessions (hub-open.sh); forwards both to the renderer
function startEventServer() {
  const server = http.createServer((req, res) => {
    if (req.method !== 'POST') { res.writeHead(404); return res.end() }
    let body = ''
    req.on('data', c => { body += c; if (body.length > 65536) req.destroy() })
    req.on('end', () => {
      if (req.url === '/event') {
        try {
          const { tab, event, message, reply, session } = JSON.parse(body)
          sendToWin('claude-event', Number(tab), String(event), String(message || ''), String(reply || ''), String(session || ''))
        } catch {}
        res.writeHead(200); return res.end('ok')
      }
      if (req.url === '/open') {
        try {
          const { project, resume } = JSON.parse(body)
          const match = findProject(String(project || ''))
          if (!match) { res.writeHead(404); return res.end(`no project named "${project}"`) }
          sendToWin('open-project', match.name, match.dir, !!resume)
          res.writeHead(200); return res.end(`opening ${match.name}`)
        } catch {
          res.writeHead(400); return res.end('bad request')
        }
      }
      res.writeHead(404); res.end()
    })
  })
  server.on('error', err => {
    if (err.code === 'EADDRINUSE') { hubPort++; server.listen(hubPort, '127.0.0.1') }
  })
  server.listen(hubPort, '127.0.0.1')
}

function createWindow() {
  nativeTheme.themeSource = 'dark' // dark glass even when macOS is in light mode
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 700,
    minHeight: 400,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 24, y: 24 }, // inside the floating glass sidebar; placeLights() refines it
    backgroundColor: '#14121c', // matches the painted wallpaper in index.html, so no flash on load
    webPreferences: { nodeIntegration: true, contextIsolation: false, webviewTag: true }
  })
  win.loadFile('index.html')
  win.on('closed', () => { win = null })
}

function detectType(dir) {
  const has = f => fs.existsSync(path.join(dir, f))
  if (has('project.godot')) return 'godot'
  if (has('ProjectSettings') && has('Assets')) return 'unity'
  if (has('pubspec.yaml')) return 'flutter'
  if (has('package.json')) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
      const deps = { ...pkg.dependencies, ...pkg.devDependencies }
      if (deps.expo || deps['react-native']) return 'expo'
      if (deps.next) return 'next'
      if (deps.electron) return 'electron'
      if (deps.react) return 'react'
      return 'node'
    } catch { return 'node' }
  }
  if (has('main.lua')) return 'love'
  if (has('pyproject.toml') || has('requirements.txt')) return 'python'
  try {
    const files = fs.readdirSync(dir)
    if (files.some(f => f.endsWith('.py'))) return 'python'
    if (files.some(f => f.endsWith('.tex'))) return 'latex'
    if (files.some(f => f.endsWith('.html'))) return 'web'
  } catch {}
  return 'other'
}

// Newest mtime among the folder and its immediate children — folder mtime alone
// only moves when a direct child is added/removed, but children (incl. .git,
// which moves on every commit) catch normal work
function lastTouched(dir) {
  let t = 0
  try { t = fs.statSync(dir).mtimeMs } catch {}
  try {
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      if (d.name === 'node_modules' || (d.name.startsWith('.') && d.name !== '.git')) continue
      try { t = Math.max(t, fs.statSync(path.join(dir, d.name)).mtimeMs) } catch {}
    }
  } catch {}
  return t
}

ipcMain.handle('list-projects', () => {
  return loadConfig().groups.filter(g => fs.existsSync(g.dir)).map(({ title, dir: root }) => ({
    root: title,
    dir: root,
    projects: fs
      .readdirSync(root, { withFileTypes: true })
      .filter(d => d.isDirectory() && !d.name.startsWith('.') && !SKIP.has(d.name))
      .map(d => ({
        name: d.name,
        type: detectType(path.join(root, d.name)),
        dir: path.join(root, d.name),
        mtime: lastTouched(path.join(root, d.name))
      }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
  }))
})

// New project = a new folder directly inside a configured group. Returns { dir } or { error }.
ipcMain.handle('create-project', (e, root, name) => {
  name = String(name).trim()
  if (!loadRoots().includes(root)) return { error: 'Unknown group' }
  if (!name || name.startsWith('.') || /[\/\\:\0]/.test(name) || SKIP.has(name)) return { error: 'Invalid name' }
  const dir = path.join(root, name)
  try { fs.mkdirSync(dir) } catch (err) { return { error: err.code === 'EEXIST' ? 'Already exists' : err.message } }
  try { scaffoldProject(dir, loadConfig().hub) } catch {} // starter AGENTS.md/CLAUDE.md; the folder still counts without them
  return { dir }
})

ipcMain.handle('app-config', () => loadConfig())
ipcMain.handle('list-chats', (e, dir) => listChats(dir))

// ---------- voice calls: ElevenLabs Scribe (speech → text) + Eleven v3 (text → speech) ----------
// key + voice from config.json `elevenlabs: { apiKey, voiceId }` or ELEVENLABS_API_KEY
function elevenlabs() {
  let el = {}
  try { el = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')).elevenlabs || {} } catch {}
  const key = el.apiKey || process.env.ELEVENLABS_API_KEY
  if (!key) throw new Error('No ElevenLabs key: add "elevenlabs": { "apiKey": "..." } to config.json')
  return { key, voice: el.voiceId || 'JBFqnCBsd6RMkjVDRZzb' } // George
}
async function elFetch(url, opts) {
  const res = await fetch('https://api.elevenlabs.io' + url, opts)
  if (!res.ok) throw new Error(`ElevenLabs ${res.status}: ${(await res.text()).slice(0, 300)}`)
  return res
}
ipcMain.handle('stt', async (e, audio, type) => {
  const { key } = elevenlabs()
  const form = new FormData()
  form.append('model_id', 'scribe_v2')
  form.append('tag_audio_events', 'false')
  form.append('file', new Blob([audio], { type }), 'speech.webm')
  const res = await elFetch('/v1/speech-to-text', { method: 'POST', headers: { 'xi-api-key': key }, body: form })
  return (await res.json()).text || ''
})
ipcMain.handle('tts', async (e, text) => {
  const { key, voice } = elevenlabs()
  const res = await elFetch(`/v1/text-to-speech/${voice}?output_format=mp3_44100_128`, {
    method: 'POST',
    headers: { 'xi-api-key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, model_id: 'eleven_v3' }),
  })
  return Buffer.from(await res.arrayBuffer())
})
ipcMain.on('relaunch', () => { app.relaunch(); app.quit() }) // language switch; will-quit kills the ptys

// ---------- first-run setup: no config.json yet → the renderer shows the setup screen ----------
ipcMain.handle('needs-setup', () => !fs.existsSync(CONFIG_FILE))
ipcMain.handle('pick-folder', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'], defaultPath: os.homedir() })
  return r.canceled ? null : r.filePaths[0]
})
// writes config.json, creates the hub, optionally adds the notification hooks → { ok } or { error }
ipcMain.handle('finish-setup', (e, { groups, harness, hooks }) => {
  groups = (Array.isArray(groups) ? groups : [])
    .filter(g => g && typeof g.path === 'string' && path.isAbsolute(g.path))
    .map(g => ({ title: String(g.title || '').trim() || path.basename(g.path), path: g.path.startsWith(os.homedir() + path.sep) ? '~' + g.path.slice(os.homedir().length) : g.path }))
  if (!groups.length) return { error: 'Pick at least one folder' }
  try {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify({ harness: resolveHarness(harness) || 'claude', groups }, null, 2) + '\n')
    const c = loadConfig()
    scaffoldHub(c.hub, c.groups)
  } catch (err) { return { error: err.message } }
  if (!hooks) return { ok: true }
  try { addNotifyHooks(path.join(os.homedir(), '.claude', 'settings.json'), path.join(__dirname, 'hub-notify.sh')) }
  catch (err) { return { ok: true, warning: `Notifications not set up: ${err.message}. See the README to add them by hand.` } }
  return { ok: true }
})

// Read-modify-write so hand-edited config.json keys (groups, focus) survive the toggle
ipcMain.handle('set-harness', (e, h) => {
  const harness = resolveHarness(h) || 'claude'
  let cfg = {}
  try { cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) } catch {}
  cfg.harness = harness
  try { fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2) + '\n') } catch {}
  return harness
})

// Claude tabs of a project are tied to one saved chat: `chat` is the id to start or resume, or 'last'
// for the latest one. Returns the id the tab got, null if there's none to know.
ipcMain.handle('spawn', (e, id, cwd, cols, rows, mode = 'agent', requestedHarness, chat = null) => {
  const shell = process.env.SHELL || '/bin/zsh'
  const harness = resolveHarness(requestedHarness) || loadConfig().harness
  const spec = HARNESSES[harness] || HARNESSES.claude
  let command = mode === 'resume' ? spec.resume : spec.cmd
  const last = chat === 'last'
  if (last) chat = listChats(cwd)[0]?.id
  if (harness !== 'claude' || mode === 'shell' || !UUID.test(chat || '')) chat = null
  if (chat) command = mode === 'resume' ? `claude --resume ${chat}` + (last ? ' || claude' : '') : `claude --session-id ${chat}`
  // login+interactive shell so PATH and aliases resolve even when launched from Finder
  const args = mode === 'shell' ? ['-l'] : ['-l', '-i', '-c', command]
  const p = pty.spawn(shell, args, {
    name: 'xterm-256color',
    cols,
    rows,
    cwd,
    env: {
      ...process.env,
      CLAUDE_HUB_TAB: String(id),
      CLAUDE_HUB_PORT: String(hubPort),
      CRUSH_HUB_TAB: String(id),
      CRUSH_HUB_PORT: String(hubPort),
      AGY_HUB_TAB: String(id),
      AGY_HUB_PORT: String(hubPort)
    }
  })
  p.onData(data => {
    sendToWin('pty-data', id, data)
    // ponytail: byte-sliced tail can cut an escape sequence mid-way; a viewer's first frame may glitch until the next redraw
    scrollback.set(id, ((scrollback.get(id) || '') + data).slice(-262144))
    for (const res of viewers.get(id) || []) sse(res, 'message', data)
  })
  p.onExit(({ exitCode }) => sendToWin('pty-exit', id, exitCode))
  ptys.set(id, p)
  return chat
})

ipcMain.on('pty-input', (e, id, data) => ptys.get(id)?.write(data))
ipcMain.on('pty-resize', (e, id, cols, rows) => {
  try { ptys.get(id)?.resize(cols, rows) } catch {}
  for (const res of viewers.get(id) || []) sse(res, 'size', [cols, rows])
})
ipcMain.on('pty-kill', (e, id) => {
  try { ptys.get(id)?.kill() } catch {}
  ptys.delete(id)
  scrollback.delete(id)
  unshare(id)
})

// ---------- session sharing ----------
// Right-click a terminal tab → a secret link on this Mac's Tailscale/LAN IP streams
// that pty to a browser xterm (SSE out, POST in). Whoever has the link can type
// into the session, so: random token per share, Tailscale/private LAN only, and
// the server only runs while at least one tab is shared.
const SHARE_PORT = 43999
const shares = new Map() // token -> tab id
const shareTitles = new Map() // tab id -> tab name shown on the viewer page
const viewers = new Map() // tab id -> Set of open SSE responses
const scrollback = new Map() // tab id -> recent output, replayed when a viewer connects
let shareServers = [] // one per bound address
let shareIP = null // address the copied link uses (first that bound, LAN preferred)

const sse = (res, event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
// Listens on the private LAN address and the Tailscale one (100.64.0.0/10), never a public
// interface. The copied link is the LAN one when there is one (same Wi-Fi needs no Tailscale on
// the viewer's side); it's plain HTTP, so anyone on that Wi-Fi can sniff it: trusted networks only.
const shareIPs = () => {
  const v4 = Object.values(os.networkInterfaces()).flat().filter(a => a.family === 'IPv4' && !a.internal).map(a => a.address)
  return [
    v4.find(a => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a)),
    v4.find(a => /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(a))
  ].filter(Boolean)
}

const escapeHtml = t => String(t).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
const TERMINAL_ICON = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#e8b04b" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19h8"/><path d="m4 17 6-6-6-6"/></svg>')}`
// Same dark chrome + amber accent as the hub window. The terminal keeps the host pty's exact
// cols/rows (resizing it would reflow the host's session), so the card scrolls if the window is smaller.
const sharePage = title => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · PWR-ADE</title><link rel="icon" href="${TERMINAL_ICON}"><link rel="stylesheet" href="/xterm.css">
<style>
  :root { color-scheme: dark; --bg: #0b0c0e; --card: #111214; --line: #24262b; --text: #d6d6d6; --muted: #7d8089; --accent: #e8b04b; --live: #4cc38a; --warn: #ff9f43; }
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; background: var(--bg); color: var(--text); font: 13px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; }
  body { display: flex; flex-direction: column; }
  header { display: flex; align-items: center; gap: 10px; padding: 0 16px; height: 48px; border-bottom: 1px solid var(--line); flex-shrink: 0; }
  .brand { display: flex; align-items: center; gap: 8px; color: var(--muted); }
  .brand img { width: 16px; height: 16px; }
  .sep { color: var(--line); }
  .title { color: var(--accent); font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  .status { margin-left: auto; display: flex; align-items: center; gap: 7px; padding: 4px 10px; border: 1px solid var(--line); border-radius: 999px; color: var(--muted); font-size: 12px; white-space: nowrap; }
  .status i { width: 7px; height: 7px; border-radius: 50%; background: var(--muted); }
  .status.live i { background: var(--live); box-shadow: 0 0 0 3px rgba(76, 195, 138, .18); }
  .status.live { color: var(--text); }
  .status.wait i { background: var(--warn); animation: pulse 1s ease-in-out infinite; }
  @keyframes pulse { 50% { opacity: .3; } }
  main { flex: 1; min-height: 0; overflow: auto; display: flex; padding: 16px; }
  .card { margin: auto; background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 12px; box-shadow: 0 12px 40px rgba(0, 0, 0, .45); }
  .card.ended { opacity: .55; }
  footer { flex-shrink: 0; padding: 8px 16px 12px; text-align: center; color: var(--muted); font-size: 12px; }
</style>
<header>
  <span class="brand"><img src="${TERMINAL_ICON}" alt="">PWR-ADE</span><span class="sep">/</span>
  <span class="title">${escapeHtml(title)}</span>
  <span class="status wait" id="status"><i></i><span>Connecting…</span></span>
</header>
<main><div class="card" id="card"><div id="t"></div></div></main>
<footer>You're typing into a live session on the host's computer.</footer>
<script src="/xterm.js"></script><script>
const base = location.pathname
const statusEl = document.getElementById('status')
const setStatus = (cls, text) => { statusEl.className = 'status ' + cls; statusEl.lastChild.textContent = text }
const term = new Terminal({ fontSize: 13, fontFamily: 'Menlo, Monaco, monospace', cursorBlink: true, macOptionIsMeta: true,
  theme: { background: '#111214', foreground: '#d6d6d6', cursor: '#e8b04b', selectionBackground: '#e8b04b44' } })
term.open(document.getElementById('t'))
term.focus()
let q = '', busy = false // one request at a time keeps keystrokes in order
const flush = async () => {
  if (busy || !q) return
  busy = true; const d = q; q = ''
  await fetch(base + '/in', { method: 'POST', body: d }).catch(() => {})
  busy = false; flush()
}
const send = d => { q += d; flush() }
term.attachCustomKeyEventHandler(ev => { // Shift+Enter → newline in Claude Code, same as the hub
  if (ev.key === 'Enter' && ev.shiftKey && !ev.metaKey && !ev.ctrlKey && !ev.altKey) { if (ev.type === 'keydown') send('\\x1b\\r'); return false }
  return true
})
term.onData(send)
const es = new EventSource(base + '/out')
es.onopen = () => { term.reset(); setStatus('live', 'Live') } // reconnects replay the scrollback, so start clean
es.onerror = () => { if (es.readyState === EventSource.CLOSED) setStatus('', 'Disconnected'); else setStatus('wait', 'Reconnecting…') }
// Scale the font so the host's fixed cols×rows fill the window (10–20px), instead of a small box in the middle
const main = document.querySelector('main')
const fitFont = () => {
  const screen = document.querySelector('.xterm-screen')
  if (!screen?.offsetWidth) return
  const ratio = Math.min((main.clientWidth - 58) / screen.offsetWidth, (main.clientHeight - 58) / screen.offsetHeight)
  const size = Math.max(10, Math.min(20, Math.floor(term.options.fontSize * ratio * 2) / 2))
  if (size !== term.options.fontSize) term.options.fontSize = size
}
addEventListener('resize', fitFont)
es.addEventListener('size', e => { const [c, r] = JSON.parse(e.data); term.resize(c, r); requestAnimationFrame(fitFont) })
es.onmessage = e => term.write(JSON.parse(e.data))
es.addEventListener('end', () => {
  es.close()
  setStatus('', 'Sharing stopped')
  document.getElementById('card').classList.add('ended')
  term.options.disableStdin = true
})
</script>`

function handleShare(req, res) {
  const xterm = { '/xterm.js': ['lib/xterm.js', 'text/javascript'], '/xterm.css': ['css/xterm.css', 'text/css'] }[req.url]
  if (xterm) {
    res.writeHead(200, { 'Content-Type': xterm[1] })
    return fs.createReadStream(path.join(__dirname, 'node_modules/@xterm/xterm', xterm[0])).pipe(res)
  }
  const [, token, action = ''] = req.url.match(/^\/s\/([0-9a-f]{32})(?:\/(out|in))?$/) || []
  const id = shares.get(token)
  const p = ptys.get(id)
  if (!p) { res.writeHead(404); return res.end() }
  if (!action && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    return res.end(sharePage(shareTitles.get(id) || 'Shared session'))
  }
  if (action === 'out' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
    sse(res, 'size', [p.cols, p.rows])
    sse(res, 'message', scrollback.get(id) || '')
    if (!viewers.has(id)) viewers.set(id, new Set())
    viewers.get(id).add(res)
    req.on('close', () => viewers.get(id)?.delete(res))
    return
  }
  if (action === 'in' && req.method === 'POST') {
    let body = ''
    req.on('data', c => { body += c; if (body.length > 65536) req.destroy() })
    req.on('end', () => { p.write(body); res.writeHead(204); res.end() })
    return
  }
  res.writeHead(404); res.end()
}

function unshare(id) {
  for (const [token, tab] of shares) if (tab === id) shares.delete(token)
  for (const res of viewers.get(id) || []) { sse(res, 'end', ''); res.end() }
  viewers.delete(id)
  shareTitles.delete(id)
  if (!shares.size) { for (const s of shareServers) s.close(); shareServers = []; shareIP = null }
}

ipcMain.handle('share', async (e, id, title) => {
  if (!ptys.has(id)) return { error: 'session is not running' }
  const ips = shareIPs()
  if (!ips.length) return { error: 'no local network or Tailscale' }
  if (!shareServers.length) {
    for (const ip of ips) {
      const server = http.createServer(handleShare)
      try {
        await new Promise((resolve, reject) => { server.once('error', reject); server.listen(SHARE_PORT, ip, resolve) })
        shareServers.push(server)
        shareIP ??= ip
      } catch {}
    }
    if (!shareServers.length) return { error: `port ${SHARE_PORT} unavailable` }
  }
  const token = require('crypto').randomBytes(16).toString('hex')
  shares.set(token, id)
  shareTitles.set(id, String(title || 'Shared session'))
  return { url: `http://${shareIP}:${SHARE_PORT}/s/${token}` }
})
ipcMain.handle('unshare', (e, id) => unshare(id))

// Detect dev servers listening on localhost (typical dev port range)
ipcMain.handle('list-ports', () => new Promise(resolve => {
  execFile('/bin/sh', ['-c', "lsof -nP -iTCP -sTCP:LISTEN 2>/dev/null | awk '{print $9}' | grep -oE '[0-9]+$' | sort -un"], (err, out) => {
    if (err || !out) return resolve([])
    const ports = [...new Set(out.trim().split('\n').map(Number).filter(p => p >= 3000 && p <= 9999))]
    resolve(ports)
  })
}))

ipcMain.on('lights', (e, pos) => {
  if (process.platform === 'darwin' && win && !win.isDestroyed()) win.setWindowButtonPosition(pos)
})

ipcMain.on('badge', (e, n) => {
  if (process.platform === 'darwin') app.dock.setBadge(n > 0 ? String(n) : '')
})

ipcMain.on('notify', (e, id, title, body) => {
  if (win && win.isFocused()) return // user is already looking at the app
  const n = new Notification({ title, body: body || '' })
  n.on('click', () => {
    if (!win || win.isDestroyed()) return
    win.show()
    win.focus()
    win.webContents.send('activate-tab', id)
  })
  n.show()
})

app.whenReady().then(() => {
  // first launch: make the hub folder and its PM instructions (existing files are never touched)
  if (fs.existsSync(CONFIG_FILE)) try { const c = loadConfig(); scaffoldHub(c.hub, c.groups) } catch (err) { console.error('hub setup failed:', err.message) }
  startEventServer(); createWindow()
})
app.on('window-all-closed', () => app.quit())
app.on('will-quit', () => { for (const p of ptys.values()) { try { p.kill() } catch {} } })
