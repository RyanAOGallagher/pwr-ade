const { ipcRenderer, clipboard, shell: electronShell, webFrame } = require('electron')
const { Terminal } = require('@xterm/xterm')
const { FitAddon } = require('@xterm/addon-fit')
const os = require('os')
const path = require('path')
const fs = require('fs')
const chats = require('./chats')

// main.js owns the config parsing (loadConfig there); filled before anything renders, refreshed on focus.
let HUB = '' // folder of the one PM session
let BRIEFS = [] // folders holding briefs, *timeline.md: the hub first, then the groups' `_hub`
let PINNED = [] // [{ name, dir }] config.json `pinned` folders, listed above every group
let CTXS = [] // [{ title, dir, group }] folders the sidebar switcher browses, one per group
// ponytail: a project name in two groups resolves to the first folder listed
const briefPath = name => BRIEFS.map(d => path.join(d, name + '.md')).find(f => fs.existsSync(f))

const BOOKMARKS_FILE = path.join(__dirname, 'bookmarks.json')
const loadBookmarks = () => { try { return JSON.parse(fs.readFileSync(BOOKMARKS_FILE, 'utf8')) } catch { return [] } }
const saveBookmarks = b => fs.writeFileSync(BOOKMARKS_FILE, JSON.stringify(b, null, 2) + '\n')

const lucide = (name, size = 13) => {
  try {
    return fs.readFileSync(path.join(__dirname, 'node_modules/lucide-static/icons', name + '.svg'), 'utf8')
      .replace('width="24"', `width="${size}"`).replace('height="24"', `height="${size}"`)
  } catch { return '' }
}

const tabbar = document.getElementById('tabbar')
const terms = document.getElementById('terms')
const projlist = document.getElementById('projlist')

const tabs = new Map() // id -> { kind, term, fit, holder, tabEl, dot, title, dead, pinned, status }
let nextId = 1
let hubId = null // tab id of the pinned hub tab
const hubBtn = document.getElementById('hubbtn') // big sidebar Hub button, same as clicking the tab
let harness = 'claude'
let harnessRow = null // sidebar footer pill: Claude/Crush/Antigravity picker
// language: English (default) or Korean, picked in the settings menu; applied at launch (switching restarts the app).
// Keys are the English text; {name} placeholders are filled from vars. A missing key falls back to English.
const LANG_KEY = 'hub.lang'
const LANGS = [['en', 'English'], ['ko', '한국어']]
const LANG = (() => { try { return localStorage.getItem(LANG_KEY) === 'ko' ? 'ko' : 'en' } catch { return 'en' } })()
document.documentElement.lang = LANG
const KO = {
  'Hub': '허브', 'New': '새로 만들기', 'Settings': '설정', 'Theme': '테마', 'Language': '언어', 'CLI': 'CLI',
  'Liquid glass': '리퀴드 글래스', 'Pocari': '포카리', 'Dark (original)': '다크 (기본)',
  'Search projects': '프로젝트 검색', 'Jump to a project or hub…': '프로젝트나 허브로 이동…', 'No match': '결과 없음',
  'New session': '새 세션', 'New terminal': '새 터미널', 'Browser': '브라우저', 'Resume last session': '마지막 세션 이어하기',
  'New terminal or browser tab': '새 터미널 또는 브라우저 탭', 'New session here': '여기서 새 세션', 'Open plain terminal here': '여기서 터미널 열기',
  'Open plain terminal in {dir}': '{dir}에서 터미널 열기', 'New project in {dir}': '{dir}에 새 프로젝트', 'New project name': '새 프로젝트 이름',
  'New and resumed sessions run {cli}. Click to switch CLI. Running tabs keep their own CLI.': '새 세션과 이어하는 세션은 {cli}로 실행됩니다. 클릭해서 CLI를 바꾸세요. 실행 중인 탭은 그대로 유지됩니다.',
  'Brief': '브리프', 'Files': '파일', 'No brief yet. Ask the Hub to create one.': '아직 브리프가 없습니다. 허브에게 만들어 달라고 하세요.',
  'Chats': '채팅', 'Done': '완료', 'Not grouped': '그룹 없음', 'New chat': '새 채팅', 'New group': '새 그룹', 'New group…': '새 그룹…', 'Group name': '그룹 이름',
  'New chat in this group': '이 그룹에 새 채팅', 'Mark as done': '완료로 표시', 'Mark as ongoing': '진행 중으로 표시', 'Reopen with its group': '그룹과 함께 다시 열기',
  'Mark group as done': '그룹을 완료로 표시', 'Mark group as ongoing': '그룹을 진행 중으로 표시', 'Mark all as done': '모두 완료로 표시',
  'Rename group': '그룹 이름 바꾸기', 'Remove group': '그룹 삭제', 'Move to group': '그룹으로 이동', 'Undo': '실행 취소',
  'Chat marked as done': '채팅을 완료로 표시했습니다', 'Chat moved to Done': '채팅을 완료로 옮겼습니다', 'Group moved to Done': '그룹을 완료로 옮겼습니다', 'Chats moved to Done': '채팅을 완료로 옮겼습니다', 'Group removed': '그룹을 삭제했습니다', 'Chat moved': '채팅을 옮겼습니다',
  'Show {n} more': '{n}개 더 보기', '{n} done': '완료 {n}개', '{n} chats': '채팅 {n}개', '1 chat': '채팅 1개', 'No chats yet': '아직 채팅이 없습니다',
  'now': '지금', '{n}m': '{n}분', '{n}h': '{n}시간', '{n}d': '{n}일', '{n}w': '{n}주',
  'Empty folder': '빈 폴더', 'No projects in {dir}': '{dir}에 프로젝트가 없습니다', 'Open in Finder': 'Finder에서 열기', 'Set a run command': '실행 명령 설정',
  'Run: {cmd}\nRight-click to change': '실행: {cmd}\n오른쪽 클릭으로 변경', 'Run command, e.g. npm run dev': '실행 명령 (예: npm run dev)',
  'Terminal name': '터미널 이름', 'Unsaved · ⌘S': '저장 안 됨 · ⌘S', 'Save failed: {err}': '저장 실패: {err}', 'Close {name} without saving?': '{name}을(를) 저장하지 않고 닫을까요?',
  'Bookmarks': '북마크', 'Bookmark current page': '현재 페이지 북마크', 'Running on localhost': 'localhost에서 실행 중', 'Nothing listening on localhost': 'localhost에서 실행 중인 서버 없음',
  'localhost:3000 or any url, Enter to go': 'localhost:3000 또는 URL 입력 후 Enter', 'link copied': '링크 복사됨', 'sharing stopped': '공유 중지됨',
  'Calendar': '캘린더', 'Close (Esc)': '닫기 (Esc)', 'Calendar: hub *timeline.md files + brief **Deadline:** lines': '캘린더: 허브의 *timeline.md 파일과 브리프의 **Deadline:** 줄',
  'Work mode: show only tabs and projects from the Work group': '업무 모드: Work 그룹의 탭과 프로젝트만 표시',
  'Single pane': '단일 화면', 'Side by side': '좌우 분할', 'Top / bottom': '상하 분할',
  '{mode}: click for {next}. Drag a tab onto a pane to add it next to that one.': '{mode}: 클릭하면 {next}. 탭을 화면 위로 끌어 놓으면 그 옆에 추가됩니다.',
  'Click here, then pick a tab': '여기를 클릭한 뒤 탭을 고르세요',
  'click the Hub tab to start a new one': '허브 탭을 클릭하면 새로 시작합니다', 'close the tab or open a new one': '탭을 닫거나 새로 여세요', 'session ended': '세션 종료',
  'Welcome to PWR-ADE': 'PWR-ADE에 오신 것을 환영합니다',
  'Pick the folders that hold your projects. Each folder inside them shows up as a project. Give each one a name for the sidebar.': '프로젝트가 들어 있는 폴더를 고르세요. 그 안의 각 폴더가 프로젝트로 표시됩니다. 사이드바에 보일 이름도 정하세요.',
  '+ Add another folder': '+ 폴더 추가', 'Agent CLI': '에이전트 CLI', 'Notifications': '알림',
  'Notify me when a Claude Code session needs me': 'Claude Code 세션이 나를 필요로 할 때 알림 받기',
  'Adds two hooks to ~/.claude/settings.json (a backup is kept). Needs jq:': '~/.claude/settings.json에 훅 두 개를 추가합니다 (백업 보관). jq 필요:',
  'Start': '시작', 'Name': '이름', 'No folder picked': '선택한 폴더 없음', 'Choose…': '선택…', 'Remove': '삭제',
  'The Hub keeps its briefs and logs in {dir}': '허브는 브리프와 로그를 {dir}에 보관합니다', 'Pick at least one folder': '폴더를 하나 이상 고르세요',
  'Switch language to {lang}? The app restarts and open sessions close (you can resume them).': '언어를 {lang}(으)로 바꿀까요? 앱이 다시 시작되고 열린 세션은 닫힙니다 (이어서 열 수 있습니다).'
}
const tr = (text, vars = {}) => ((LANG === 'ko' && KO[text]) || text).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m))
function setLang(next) {
  if (next === LANG) return
  if (!confirm(tr('Switch language to {lang}? The app restarts and open sessions close (you can resume them).', { lang: LANGS.find(l => l[0] === next)[1] }))) return
  try { localStorage.setItem(LANG_KEY, next) } catch {}
  ipcRenderer.send('relaunch')
}

// theme: 'glass' (default), 'pocari' or 'classic' (the original flat dark look), picked in the sidebar's settings menu
const THEME_KEY = 'hub.theme'
const THEMES = [['glass', 'Liquid glass'], ['pocari', 'Pocari'], ['classic', 'Dark (original)']]
let theme = (() => { try { return localStorage.getItem(THEME_KEY) } catch { return null } })()
if (!THEMES.some(([k]) => k === theme)) theme = 'glass'
document.documentElement.dataset.theme = theme
function setTheme(next) {
  theme = next
  document.documentElement.dataset.theme = next
  try { localStorage.setItem(THEME_KEY, next) } catch {}
  refreshUserMsg()
  placeLights()
  applyLayout()
  requestAnimationFrame(placeThumb) // segment widths can shift with the font
}

// product name: PWR-ADE — Projects / Work / Research Agentic Development Environment
const APP_NAME = 'PWR-ADE'
let appNameEl = null // app name next to the traffic lights
const HARNESSES = {
  claude: { name: 'Claude', icon: 'bot' },
  crush: { name: 'Crush', icon: 'zap' },
  antigravity: { name: 'Antigravity', icon: 'orbit' }
}
const harnessName = () => (HARNESSES[harness] || HARNESSES.claude).name
const accent = () => (getComputedStyle(document.documentElement).getPropertyValue('--accent') || '').trim() || '#e8b04b'

function paintHarnessRow() {
  document.documentElement.dataset.harness = harness
  if (appNameEl) appNameEl.innerHTML = 'PWR<span>-ADE</span>'
  if (!harnessRow) return
  harnessRow.innerHTML = lucide((HARNESSES[harness] || HARNESSES.claude).icon, 13) + harnessName()
  harnessRow.title = tr('New and resumed sessions run {cli}. Click to switch CLI. Running tabs keep their own CLI.', { cli: harnessName() })
}

async function setHarness(next) {
  harness = await ipcRenderer.invoke('set-harness', next)
  document.title = APP_NAME
  paintHarnessRow()
}

// ---------- pane layout ----------
// Tabs live as absolutely-positioned holders inside #terms; panes are pure
// geometry (never reparent holders — a moved <webview> reloads its page).

let dir = 'row' // 'row': panes side by side (columns) | 'col': stacked
let paneTab = [null] // tab id shown in each pane, 1-4 panes; null = empty pane waiting for a tab
let sizes = [1] // each pane's share of #terms, sums to 1
let focusedPane = 0
let mru = [] // most-recently-shown tab ids
const split = () => paneTab.length > 1
const equal = n => Array(n).fill(1 / n)

const pct = f => (f * 100).toFixed(2) + '%'

function rectFor(pane) {
  const start = pct(sizes.slice(0, pane).reduce((a, b) => a + b, 0)), size = pct(sizes[pane])
  return dir === 'row'
    ? { left: start, top: '0', width: size, height: '100%' }
    : { left: '0', top: start, width: '100%', height: size }
}

function visiblePaneOf(id) { return paneTab.indexOf(id) }

// dividers between panes and placeholders for empty panes are rebuilt on every layout
let paneDecor = []
function applyLayout() {
  for (const [id, t] of tabs) {
    const pane = visiblePaneOf(id)
    if (pane === -1) {
      t.holder.style.display = 'none'
      t.tabEl.classList.remove('active')
      continue
    }
    const r = rectFor(pane)
    Object.assign(t.holder.style, {
      display: t.kind === 'term' ? 'block' : 'flex',
      left: r.left, top: r.top, width: r.width, height: r.height
    })
    t.holder.classList.toggle('holder-focused', split() && pane === focusedPane)
    t.tabEl.classList.add('active')
    if (t.kind === 'term') requestAnimationFrame(() => t.fit.fit())
    if (t.cm) requestAnimationFrame(() => t.cm.refresh()) // CodeMirror measures wrong while hidden
  }
  document.body.classList.toggle('splitrow', split() && dir === 'row') // search box shrinks to its icon, to leave the last column room
  placeTabs()
  for (const el of paneDecor) el.remove()
  paneDecor = []
  paneTab.forEach((id, pane) => {
    if (id == null && split()) { // empty pane: click it, then pick a tab
      const el = Object.assign(document.createElement('div'), { className: 'emptypane' + (pane === focusedPane ? ' holder-focused' : ''), textContent: tr('Click here, then pick a tab') })
      Object.assign(el.style, rectFor(pane))
      el.onmousedown = () => { focusedPane = pane; applyLayout() }
      terms.appendChild(el); paneDecor.push(el)
    }
    if (pane === 0) return
    const d = Object.assign(document.createElement('div'), { className: 'divider ' + dir })
    const at = pct(sizes.slice(0, pane).reduce((a, b) => a + b, 0))
    if (dir === 'row') d.style.left = at; else d.style.top = at
    d.onmousedown = e => dragDivider(e, pane)
    terms.appendChild(d); paneDecor.push(d)
  })
  const mode = layoutMode()
  splitBtn.innerHTML = lucide(splitIcon(), 14)
  splitBtn.title = tr('{mode}: click for {next}. Drag a tab onto a pane to add it next to that one.', { mode: SPLIT_TIP[mode], next: SPLIT_TIP[SPLIT_NEXT[mode]].toLowerCase() })
  splitBtn.classList.toggle('on', split())
  syncSidebar()
}

function showInPane(pane, id) {
  const t = tabs.get(id)
  if (!t) return
  pane = Math.min(pane, paneTab.length - 1)
  const shown = paneTab.indexOf(id)
  if (shown !== -1) focusedPane = shown // already visible: just focus it
  else { paneTab[pane] = id; focusedPane = pane; t.pane = pane }
  mru = [id, ...mru.filter(x => x !== id)]
  if (t.status === 'done') setStatus(id, null) // seen it
  applyLayout()
  if (t.kind === 'term') t.term.focus()
  if (t.cm) t.cm.focus()
}

// a tab opens in the pane it belongs to (the focused one if it has none yet)
function activate(id) {
  const p = tabs.get(id)?.pane
  showInPane(p != null && p < paneTab.length ? p : focusedPane, id)
}
// pane `k` was removed: its tabs join the pane before it, later panes shift down
function dropPaneOwners(k) {
  for (const t of tabs.values()) if (t.pane != null && t.pane >= k) t.pane = Math.max(0, t.pane - 1)
}

// n panes side by side ('row') or stacked ('col'); keeps the focused tab visible, fills new panes from recent tabs
function setLayout(d, n) {
  const keep = paneTab[focusedPane] ?? paneTab.find(x => x != null) ?? null
  const next = paneTab.slice(0, n)
  if (keep != null && !next.includes(keep)) next[n - 1] = keep
  while (next.length < n) next.push(mru.find(x => tabs.has(x) && !tabs.get(x).modeHidden && !next.includes(x)) ?? null)
  dir = d; paneTab = next; sizes = equal(n)
  for (const t of tabs.values()) if (t.pane != null && t.pane >= n) t.pane = n - 1
  paneTab.forEach((id, k) => { if (id != null) tabs.get(id).pane = k })
  focusedPane = Math.max(0, paneTab.indexOf(keep))
  applyLayout()
}

// after tabs close or hide: refill panes from recent tabs; panes left empty collapse
function refillPanes(ok = id => tabs.has(id)) {
  paneTab = paneTab.map(id => ok(id) ? id : null)
  const free = x => ok(x) && !paneTab.includes(x)
  for (let i = 0; i < paneTab.length; i++) paneTab[i] ??= mru.find(x => free(x) && tabs.get(x).pane === i) ?? null
  for (let i = paneTab.length - 1; i >= 0 && paneTab.length > 1; i--) {
    if (paneTab[i] == null) { paneTab.splice(i, 1); dropPaneOwners(i); sizes = equal(paneTab.length) }
  }
  if (paneTab[0] == null) paneTab[0] = mru.find(free) ?? null
  focusedPane = Math.min(focusedPane, paneTab.length - 1)
}

// drag the divider before `pane`: resizes it and the pane before it (pointer events off so a webview doesn't eat the drag)
function dragDivider(e, pane) {
  e.preventDefault()
  for (const t of tabs.values()) t.holder.style.pointerEvents = 'none'
  const start = sizes.slice(0, pane - 1).reduce((a, b) => a + b, 0), both = sizes[pane - 1] + sizes[pane], min = 0.08
  const move = ev => {
    const r = terms.getBoundingClientRect()
    const at = dir === 'row' ? (ev.clientX - r.left) / r.width : (ev.clientY - r.top) / r.height
    sizes[pane - 1] = Math.min(both - min, Math.max(min, at - start))
    sizes[pane] = both - sizes[pane - 1]
    applyLayout()
  }
  const up = () => {
    window.removeEventListener('mousemove', move)
    window.removeEventListener('mouseup', up)
    for (const t of tabs.values()) t.holder.style.pointerEvents = ''
  }
  window.addEventListener('mousemove', move)
  window.addEventListener('mouseup', up)
}

// split button (in the toolbar capsule): cycles single → side by side → top/bottom (dragging a tab adds more panes)
const layoutMode = () => split() ? dir : 'single'
const SPLIT_NEXT = { single: 'row', row: 'col', col: 'single' }
const SPLIT_TIP = { single: tr('Single pane'), row: tr('Side by side'), col: tr('Top / bottom') }
const splitIcon = () => split() ? (dir === 'row' ? 'columns-' : 'rows-') + paneTab.length : 'square'
const splitBtn = document.createElement('span')
splitBtn.className = 'sbtn'
splitBtn.onclick = () => {
  const next = SPLIT_NEXT[layoutMode()]
  if (next === 'single') return setLayout('row', 1)
  if (split()) { dir = next; return applyLayout() } // flip the direction, keep every pane
  setLayout(next, 2)
}

// ---------- drag a tab onto the content area: in side-by-side / top-bottom mode it opens as a new pane
// right after the pane it's dropped on (up to 4, equal sizes); in single mode, or when full, it shows in that
// pane. An overlay takes the drag so terminals/webviews don't.
const MAX_PANES = 4
let dragTabId = null
const dropEl = Object.assign(document.createElement('div'), { className: 'dropzone' })
const dropHint = Object.assign(document.createElement('div'), { className: 'drophint' })
dropEl.append(dropHint)
terms.appendChild(dropEl)
function startTabDrag(id) { dragTabId = id; dropEl.style.display = 'block' }
function endTabDrag() { dragTabId = null; dropEl.style.display = 'none'; dropHint.style.display = 'none' }
function paneAt(x, y) {
  if (!split()) return 0
  const r = terms.getBoundingClientRect()
  const at = dir === 'row' ? (x - r.left) / r.width : (y - r.top) / r.height
  let start = 0, pane = 0
  while (pane < paneTab.length - 1 && at > start + sizes[pane]) start += sizes[pane++]
  return pane
}
const addsPane = id => split() && paneTab.length < MAX_PANES && !paneTab.includes(id)
dropEl.addEventListener('dragover', e => {
  if (dragTabId == null) return
  e.preventDefault()
  const pane = paneAt(e.clientX, e.clientY)
  Object.assign(dropHint.style, rectFor(pane), { display: 'block' })
  dropHint.classList.toggle('adds', addsPane(dragTabId)) // a bar on the pane's far edge: "goes next to this"
  dropHint.classList.toggle('col', dir === 'col')
})
dropEl.addEventListener('drop', e => {
  e.preventDefault()
  const id = dragTabId
  endTabDrag()
  if (id == null || !tabs.has(id)) return
  const pane = paneAt(e.clientX, e.clientY)
  if (addsPane(id)) {
    for (const t of tabs.values()) if (t.pane != null && t.pane > pane) t.pane++
    paneTab.splice(pane + 1, 0, id)
    tabs.get(id).pane = pane + 1
    sizes = equal(paneTab.length)
    focusedPane = pane + 1
  } else {
    const from = paneTab.indexOf(id)
    if (from !== -1) { paneTab[from] = paneTab[pane]; if (paneTab[from] != null) tabs.get(paneTab[from]).pane = from } // swap
    paneTab[pane] = id
    tabs.get(id).pane = pane
    focusedPane = pane
  }
  mru = [id, ...mru.filter(x => x !== id)]
  applyLayout()
})
window.addEventListener('dragend', endTabDrag)

// ---------- status / notifications ----------

function updateBadge() {
  let n = 0
  for (const t of tabs.values()) if (t.status === 'attention') n++
  ipcRenderer.send('badge', n)
}

function setStatus(id, status) {
  const t = tabs.get(id)
  if (!t) return
  t.status = status
  t.dot.className = 'dot' + (status ? ' ' + status : '')
  updateBadge()
  chatView?.paint()
}

ipcRenderer.on('claude-event', (e, id, event, message, reply, session) => {
  const t = tabs.get(id)
  if (!t || t.dead) return
  if (t.project && session) t.session = session // loadChats checks it's a real chat first: a nested `claude -p` reports here too
  chatView?.load()
  if (call?.tab === id) callEvent(event, message, reply)
  if (event === 'notification') {
    setStatus(id, 'attention')
    ipcRenderer.send('notify', id, `${t.title} needs you`, message || `${harnessName()} is waiting for input`)
  } else if (event === 'stop') {
    // finishing a turn while that tab is on screen isn't news
    if (visiblePaneOf(id) !== -1 && document.hasFocus()) { setStatus(id, null); return }
    setStatus(id, 'done')
    ipcRenderer.send('notify', id, `${t.title} finished`, message || `${harnessName()} is done and idle`)
  }
})

// ---------- voice call: mic → Scribe → typed into the tab; Stop hook reply → Eleven v3 → speaker ----------
let call = null // { tab, stream, ctx, analyser, rec, audio }
let micEl = null
const VAD_LEVEL = 6       // mic RMS (0–128) that counts as speech; raise it if room noise keeps the turn open
const VAD_SILENCE = 1200  // ms of quiet that ends your turn

function setCallState(state) {
  micEl.classList.toggle('on', !!call)
  micEl.classList.toggle('pulse', state === 'listening')
  micEl.title = call ? tr('Voice call: {state} (click to hang up)', { state: tr(state) }) : tr('Start a voice call with the focused Claude tab')
}

async function startCall() {
  const tab = paneTab[focusedPane], t = tabs.get(tab)
  if (!t || t.kind !== 'term' || t.shell || t.dead) return ipcRenderer.send('notify', tab, tr('Voice call'), tr('Focus a Claude tab first'))
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
  const ctx = new AudioContext(), analyser = ctx.createAnalyser()
  ctx.createMediaStreamSource(stream).connect(analyser)
  call = { tab, stream, ctx, analyser }
  listen()
}

function hangUp() {
  if (!call) return
  const c = call
  call = null
  c.rec?.state === 'recording' && c.rec.stop()
  c.audio?.pause()
  c.stream.getTracks().forEach(tr => tr.stop())
  c.ctx.close()
  setCallState()
}

function callError(err) {
  const tab = call?.tab
  hangUp()
  ipcRenderer.send('notify', tab, tr('Voice call ended'), String(err.message || err))
}

// record until VAD_SILENCE of quiet after speech, then transcribe and type it into the tab
function listen() {
  if (!call) return
  const rec = new MediaRecorder(call.stream), chunks = [], buf = new Uint8Array(call.analyser.fftSize)
  let spoke = false, quietSince = performance.now()
  const started = quietSince
  call.rec = rec
  rec.ondataavailable = e => chunks.push(e.data)
  rec.onstop = async () => {
    if (!call || call.rec !== rec) return // hung up
    if (!spoke) return listen() // 30 s of nothing: start a fresh clip instead of growing this one
    setCallState('transcribing')
    try {
      const blob = new Blob(chunks, { type: rec.mimeType })
      const text = (await ipcRenderer.invoke('stt', new Uint8Array(await blob.arrayBuffer()), rec.mimeType)).trim()
      if (!call) return
      if (!text) return listen()
      ipcRenderer.send('pty-input', call.tab, text)
      setTimeout(() => call && ipcRenderer.send('pty-input', call.tab, '\r'), 150) // separate write, or Claude reads it as a pasted newline
      setCallState('thinking')
    } catch (err) { callError(err) }
  }
  rec.start()
  setCallState('listening')
  const tick = () => {
    if (call?.rec !== rec) return
    call.analyser.getByteTimeDomainData(buf)
    let sum = 0
    for (const v of buf) sum += (v - 128) ** 2
    const now = performance.now()
    if (Math.sqrt(sum / buf.length) > VAD_LEVEL) { spoke = true; quietSince = now }
    if ((spoke && now - quietSince > VAD_SILENCE) || (!spoke && now - started > 30000)) return rec.stop()
    setTimeout(tick, 50) // not rAF: that pauses when the window is hidden
  }
  tick()
}

// what the voice reads: prose only, no code or markdown punctuation
function speakable(md) {
  const text = md
    .replace(/```[\s\S]*?```/g, ' (code omitted) ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*[#>|-]+\s*/gm, '')
    .replace(/[*_~]/g, '')
    .replace(/\s+/g, ' ').trim()
  if (text.length <= 3000) return text // Eleven v3's per-request cap is higher; long answers are no fun to listen to anyway
  return text.slice(0, 3000).replace(/[^.!?]*$/, '') + ' The rest is on screen.'
}

async function speak(text) {
  setCallState('speaking')
  try {
    const mp3 = await ipcRenderer.invoke('tts', text)
    if (!call) return
    const url = URL.createObjectURL(new Blob([mp3], { type: 'audio/mpeg' }))
    call.audio = new Audio(url)
    await call.audio.play()
    await new Promise(r => { call.audio.onended = call.audio.onpause = r })
    URL.revokeObjectURL(url)
  } catch (err) { return callError(err) }
  listen()
}

function callEvent(event, message, reply) {
  if (event === 'notification' && !/permission/i.test(message)) return // the 60 s "waiting for your input" nag: you're already on the call
  const rec = call.rec
  call.rec = null // stops the VAD loop; drop the clip so Claude's own voice isn't transcribed
  if (rec?.state === 'recording') rec.stop()
  speak(event === 'stop' ? speakable(reply) || tr('Done.') : message)
}

ipcRenderer.on('activate-tab', (e, id) => activate(id))

// Open request from a hub session (hub-open.sh → main /open endpoint).
// Reuses a live tab for the same project instead of stacking duplicates.
ipcRenderer.on('open-project', (e, name, dir, resume) => {
  for (const [id, t] of tabs) {
    if (t.kind === 'term' && !t.shell && !t.dead && t.title === name) return activate(id)
  }
  openTab(name, dir, { resume, group: name })
})

// ---------- tab bar order & groups ----------
// Tab bar children are draggable "units": hub tabs, standalone tabs, and .tabgroup containers — one per
// project, holding that project's claude tab plus any terminals opened for it.
// Tabs inside a group are glued together: the whole group drags as one unit.

let dragUnit = null

function makeDraggable(el) {
  el.draggable = true
  el.addEventListener('dragstart', e => {
    dragUnit = el
    el.classList.add('dragging')
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', ' ')
  })
  el.addEventListener('dragend', () => { el.classList.remove('dragging'); dragUnit = null })
}

// Reorder live while dragging: place the dragged unit before the first unit
// whose midpoint is right of the cursor.
tabbar.addEventListener('dragover', e => {
  if (!dragUnit) return
  e.preventDefault()
  const seg = dragUnit.parentElement
  if (!seg?.classList.contains('tabseg')) return
  const units = [...seg.children].filter(el => el !== dragUnit && !el.classList.contains('pintab')) // nothing drops left of the hub
  const next = units.find(u => {
    const r = u.getBoundingClientRect()
    return e.clientX < r.left + r.width / 2
  })
  seg.insertBefore(dragUnit, next ?? null)
})
tabbar.addEventListener('drop', e => e.preventDefault())

// The tab bar has one section (.tabseg) per column, each as wide as its pane, holding the tabs that
// belong to that pane; stacked (top/bottom) or single layouts use one section. Tabs are moved, never
// rebuilt, so a section keeps its order and new tabs land at its end.
function tabSegs() {
  const n = split() && dir === 'row' ? paneTab.length : 1
  const segs = [...tabbar.children].filter(el => el.classList.contains('tabseg'))
  while (segs.length < n) { const s = Object.assign(document.createElement('div'), { className: 'tabseg' }); tabbar.appendChild(s); segs.push(s) }
  for (const s of segs.splice(n)) { segs[n - 1].append(...s.children); s.remove() } // fold removed sections into the last one
  return segs
}
function groupContainerFor(name, seg) {
  for (const g of seg.querySelectorAll('.tabgroup')) if (g.dataset.group === name) return g
  const g = document.createElement('div')
  g.className = 'tabgroup'
  g.dataset.group = name
  makeDraggable(g)
  seg.appendChild(g)
  return g
}
function placeTabs() {
  const segs = tabSegs()
  for (const [id, t] of tabs) {
    const seg = segs[Math.min(segs.length - 1, t.pane ?? 0)]
    if (t.pinned) { if (seg.firstChild !== t.tabEl) seg.prepend(t.tabEl); continue }
    const box = t.tabEl.dataset.group ? groupContainerFor(t.tabEl.dataset.group, seg) : seg
    if (t.tabEl.parentElement !== box) box.appendChild(t.tabEl)
  }
  for (const g of tabbar.querySelectorAll('.tabgroup')) if (!g.childElementCount) g.remove()
  // widths: each section spans its pane's columns of #terms (the last one takes what's left)
  const tr = terms.getBoundingClientRect()
  let start = 0
  segs.forEach((seg, k) => {
    const end = tr.left + tr.width * (start += sizes[k] ?? 1)
    seg.style.flex = k === segs.length - 1 ? '1' : `0 0 ${Math.max(40, end - seg.getBoundingClientRect().left)}px`
  })
}

// ---------- tab creation ----------

function makeTabEl(id, initialLabel, { pinned = false, group = null } = {}) {
  const tabEl = document.createElement('div')
  tabEl.className = 'tab'
  const dot = document.createElement('span')
  dot.className = 'dot'
  const label = document.createElement('span')
  label.textContent = initialLabel
  tabEl.append(dot, label)
  const x = document.createElement('span')
  x.className = 'x'
  x.textContent = '✕'
  tabEl.append(x)
  x.onclick = e => { e.stopPropagation(); closeTab(id) }
  tabEl.onclick = () => pinned ? openHub() : activate(id) // hub: restarts if its session ended
  if (pinned) {
    // the hub: first in its section, never closable
    tabEl.classList.add('pintab')
    x.remove()
  } else if (group) {
    tabEl.dataset.group = group // placeTabs puts it in that project's group, in its pane's section
  } else {
    makeDraggable(tabEl)
  }
  tabSegs()[0].appendChild(tabEl) // until placeTabs moves it to its pane's section
  tabEl.draggable = true
  tabEl.addEventListener('dragstart', e => {
    if (group || pinned) { e.stopPropagation(); e.dataTransfer.setData('text/plain', ' ') } // its group (or nothing) reorders, not this
    startTabDrag(id)
  })
  return { tabEl, dot, label }
}

function renameTerminal(id, label) {
  const tab = tabs.get(id)
  if (!tab?.shell || tab.tabEl.querySelector('input')) return
  const input = document.createElement('input')
  input.className = 'tabrename'
  input.value = label.textContent
  input.placeholder = tr('Terminal name')
  input.setAttribute('aria-label', 'Terminal name')
  input.spellcheck = false
  const dragTarget = tab.tabEl.closest('[draggable="true"]')
  if (dragTarget) dragTarget.draggable = false
  label.hidden = true
  label.after(input)
  let finished = false
  const finish = (save, focus) => {
    if (finished) return
    finished = true
    const name = input.value.trim()
    if (save && name) {
      tab.title = name
      label.textContent = name
      tab.tabEl.title = `${name}\nDouble-click to rename`
    }
    input.remove()
    label.hidden = false
    if (dragTarget) dragTarget.draggable = true
    if (focus && tabs.has(id)) activate(id)
  }
  input.onclick = event => event.stopPropagation()
  input.ondblclick = event => event.stopPropagation()
  input.onkeydown = event => {
    event.stopPropagation()
    if (event.isComposing) return
    if (event.key === 'Enter' || event.key === 'Escape') {
      event.preventDefault()
      finish(event.key === 'Enter', true)
    }
  }
  input.onblur = () => finish(true, false)
  input.focus()
  input.select()
}

function openTab(title, cwd, opts = {}) {
  const id = nextId++

  const holder = document.createElement('div')
  holder.className = 'term-holder'
  holder.addEventListener('mousedown', () => {
    const p = visiblePaneOf(id)
    if (p !== -1) { focusedPane = p; applyLayout() }
  }, true)
  terms.appendChild(holder)

  const term = new Terminal({
    fontSize: 13,
    fontFamily: 'Menlo, Monaco, monospace',
    theme: { background: 'rgba(0,0,0,0)', foreground: '#e2e2e6', cursor: getComputedStyle(document.documentElement).getPropertyValue('--cursor').trim() || accent(), ...userMsgTheme() },
    allowTransparency: true, // the glass card behind it shows through
    cursorBlink: true,
    macOptionIsMeta: true,
    scrollback: 20000
  })
  // Shift+Enter → newline in Claude Code: terminals send plain \r for both
  // Enter and Shift+Enter, so send ESC+\r instead (same mapping Claude Code's
  // /terminal-setup installs in iTerm/VS Code). Bypasses onData on purpose —
  // a newline isn't a submit, so it shouldn't flip the status dot to "working".
  // must swallow keypress too, not just keydown — xterm otherwise still emits
  // its own \r for the keypress event and submits right after our newline
  term.attachCustomKeyEventHandler(ev => {
    if (ev.key === 'Enter' && ev.shiftKey && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
      if (ev.type === 'keydown') ipcRenderer.send('pty-input', id, '\x1b\r')
      return false
    }
    return true
  })
  const fit = new FitAddon()
  term.loadAddon(fit)
  term.open(holder)
  const bar = document.createElement('div')
  bar.className = 'termbar'
  bar.append(Object.assign(document.createElement('b'), { textContent: opts.group ? opts.group + (opts.shell ? ' · terminal' : '') : title }),
    Object.assign(document.createElement('span'), { textContent: (cwd || '').replace(/^\/Users\/[^/]+/, '~') }))
  holder.append(bar)

  const shortLabel = opts.shell ? (opts.group ? '' : title.replace(/^❯\s*|\s*❯$/g, '')) : title
  const { tabEl, dot, label } = makeTabEl(id, shortLabel, { pinned: opts.pinned, group: opts.group })
  // hub tabs: icon only, centred; the status dot becomes a badge on the icon's corner
  if (opts.icon) {
    label.before(Object.assign(document.createElement('span'), { className: 'tabic', innerHTML: lucide(opts.icon, 14) }))
    label.hidden = true
    tabEl.classList.add('hubtab')
    tabEl.title = title
  }
  // project sessions know which saved chat they're on: a picked one, the latest, or a new id
  const cli = opts.chat ? 'claude' : harness // saved chats are Claude's, whatever CLI is picked
  const chat = opts.shell || !opts.group || cli !== 'claude' ? null : opts.chat || (opts.resume ? 'last' : crypto.randomUUID())
  tabs.set(id, { kind: 'term', term, fit, holder, tabEl, dot, title, dead: false, pinned: !!opts.pinned, status: null,
    cwd, project: opts.group || null, shell: !!opts.shell, run: opts.run || null, chat: UUID.test(chat || '') ? chat : null })
  tabEl.oncontextmenu = e => { e.preventDefault(); toggleShare(id, label) }
  if (opts.shell) {
    const icon = document.createElement('span')
    icon.className = 'tabic'
    icon.innerHTML = lucide(opts.run ? 'play' : 'terminal', 12)
    dot.replaceWith(icon)
    label.className = 'terminal-label'
    tabEl.title = `${title}\nDouble-click to rename`
    tabEl.ondblclick = event => {
      if (event.target.closest('.x')) return
      event.preventDefault()
      event.stopPropagation()
      renameTerminal(id, label)
    }
  }

  showInPane(focusedPane, id)
  fit.fit()

  ipcRenderer.invoke('spawn', id, cwd, term.cols, term.rows, opts.shell ? 'shell' : opts.resume ? 'resume' : 'agent', cli, chat)
    .then(got => {
      const t = tabs.get(id)
      if (t && got) { t.chat = got; chatView?.paint() }
      if (opts.run) ipcRenderer.send('pty-input', id, opts.run + '\r') // typed into the shell, so it stays open after Ctrl-C
    })
  term.onData(d => {
    // Enter submits a prompt; any keypress while "attention" answers the prompt
    // (permission dialogs take a single key, no Enter) — either way Claude is working again.
    // Plain shell tabs get no status: nothing ever clears it (no Stop hook without claude).
    if (!opts.shell && (d.includes('\r') || tabs.get(id)?.status === 'attention')) setStatus(id, 'working')
    if (chat && d.includes('\r')) for (const ms of [1500, 10000]) setTimeout(() => chatView?.load(), ms) // the message, then Claude's title for it
    ipcRenderer.send('pty-input', id, d)
  })
  term.onResize(({ cols, rows }) => ipcRenderer.send('pty-resize', id, cols, rows))
  return id
}

// Right-click a terminal tab: share it over LAN/Tailscale (link → clipboard), right-click again to stop.
// The label flashes the outcome since the tab is the only UI this has.
async function toggleShare(id, label) {
  const t = tabs.get(id)
  if (!t) return
  const flash = msg => {
    const prev = label.textContent
    label.textContent = msg
    setTimeout(() => { if (label.textContent === msg) label.textContent = prev }, 2000)
  }
  if (t.shareUrl) {
    await ipcRenderer.invoke('unshare', id)
    t.shareUrl = null
    t.tabEl.classList.remove('shared')
    return flash(tr('sharing stopped'))
  }
  const { url, error } = await ipcRenderer.invoke('share', id, t.title)
  if (error) return flash(error)
  t.shareUrl = url
  t.tabEl.classList.add('shared')
  clipboard.writeText(url)
  flash(tr('link copied'))
}

// ---------- file tab: CodeMirror 5 editor, ⌘S saves ----------
// CM5 rather than 6: one package that loads with require(), no bundler needed
const CodeMirror = require('codemirror')
require('codemirror/mode/meta')
const EDIT_MAX = 2 * 1024 * 1024
// syntax mode for a file name; the mode's script is loaded on first use (plain text if none)
function cmMode(file) {
  const info = CodeMirror.findModeByFileName(path.basename(file))
  if (!info || info.mode === 'null') return null
  try { require(`codemirror/mode/${info.mode}/${info.mode}`) } catch { return null }
  return info.mime || info.mode
}
function openFileTab(file) {
  for (const [id, t] of tabs) if (t.kind === 'file' && t.file === file) return activate(id)
  let text
  try {
    if (fs.statSync(file).size > EDIT_MAX) throw 0
    text = fs.readFileSync(file, 'utf8')
    if (text.includes('\0')) throw 0
  } catch { return electronShell.openPath(file) } // binary, huge or unreadable: the system's default app
  const id = nextId++
  const name = path.basename(file)
  const holder = document.createElement('div')
  holder.className = 'editor-holder'
  holder.addEventListener('mousedown', () => {
    const p = visiblePaneOf(id)
    if (p !== -1) { focusedPane = p; applyLayout() }
  }, true)
  const bar = document.createElement('div')
  bar.className = 'edbar'
  const where = Object.assign(document.createElement('span'), { textContent: file.replace(/^\/Users\/[^/]+/, '~') })
  const state = document.createElement('b')
  bar.append(where, state)
  holder.append(bar)
  terms.appendChild(holder)
  const save = cm => {
    try { fs.writeFileSync(file, cm.getValue()); clean = cm.changeGeneration(); paint() } catch (err) { state.textContent = tr('Save failed: {err}', { err: err.message }) }
  }
  const cm = CodeMirror(holder, {
    value: text, mode: cmMode(file), theme: 'material-darker', lineNumbers: true, tabSize: 2, indentUnit: 2,
    extraKeys: { 'Cmd-S': save, 'Ctrl-S': save, Tab: c => c.somethingSelected() ? c.indentSelection('add') : c.replaceSelection('  ') }
  })
  let clean = cm.changeGeneration()
  const dirty = () => !cm.isClean(clean)
  const { tabEl, dot, label } = makeTabEl(id, name)
  const icon = Object.assign(document.createElement('span'), { className: 'tabic', innerHTML: lucide('file-text') })
  dot.replaceWith(icon)
  tabEl.title = file
  const paint = () => { state.textContent = dirty() ? tr('Unsaved · ⌘S') : ''; label.textContent = (dirty() ? '● ' : '') + name }
  cm.on('change', paint)
  tabs.set(id, { kind: 'file', holder, tabEl, dot, title: name, file, dirty, cm, dead: false, pinned: false, status: null })
  activate(id)
  cm.focus()
  return id
}

function openBrowserTab(startUrl) {
  const id = nextId++

  const holder = document.createElement('div')
  holder.className = 'browser-holder'
  holder.addEventListener('mousedown', () => {
    const p = visiblePaneOf(id)
    if (p !== -1) { focusedPane = p; applyLayout() }
  }, true)
  terms.appendChild(holder)

  const bar = document.createElement('div')
  bar.className = 'btoolbar'
  const mkBtn = (txt, fn) => {
    const b = document.createElement('button')
    b.className = 'bbtn'
    b.textContent = txt
    b.onclick = fn
    return b
  }
  const urlInput = document.createElement('input')
  urlInput.className = 'urlbar'
  urlInput.placeholder = tr('localhost:3000 or any url, Enter to go')
  urlInput.spellcheck = false

  const wv = document.createElement('webview')
  wv.setAttribute('allowpopups', 'true')
  wv.style.display = 'none'

  const startPanel = document.createElement('div')
  startPanel.className = 'startpanel'
  const portsWrap = document.createElement('div')
  portsWrap.className = 'spsec'
  const bmWrap = document.createElement('div')
  bmWrap.className = 'spsec'
  startPanel.append(portsWrap, bmWrap)

  const navigate = u => {
    startPanel.style.display = 'none'
    wv.style.display = 'flex'
    wv.src = u
    urlInput.value = u
  }

  const renderBookmarks = () => {
    bmWrap.innerHTML = ''
    const bms = loadBookmarks()
    if (!bms.length) return
    const head = document.createElement('div')
    head.className = 'sp-head'
    head.textContent = tr('Bookmarks')
    bmWrap.appendChild(head)
    for (const bm of bms) {
      const b = document.createElement('button')
      b.className = 'portbtn bmbtn'
      b.textContent = bm.name
      b.title = `${bm.url}\n(right-click to remove)`
      b.onclick = () => navigate(bm.url)
      b.oncontextmenu = e => {
        e.preventDefault()
        saveBookmarks(loadBookmarks().filter(x => x.url !== bm.url))
        renderBookmarks()
      }
      bmWrap.appendChild(b)
    }
  }

  const starBtn = mkBtn('☆', () => {
    const u = wv.getURL && wv.getURL()
    if (!u || u === 'about:blank') return
    const bms = loadBookmarks()
    if (!bms.some(b => b.url === u)) {
      let name
      try { name = tabs.get(id)?.title || new URL(u).hostname } catch { name = u }
      bms.push({ name: String(name).slice(0, 30), url: u })
      saveBookmarks(bms)
    }
    starBtn.textContent = '★'
    setTimeout(() => { starBtn.textContent = '☆' }, 900)
  })
  starBtn.title = tr('Bookmark current page')

  bar.append(mkBtn('‹', () => wv.goBack()), mkBtn('›', () => wv.goForward()), mkBtn('⟳', () => wv.reload()), starBtn, urlInput)
  holder.append(bar, startPanel, wv)

  if (startUrl) {
    navigate(startUrl)
  } else {
    renderBookmarks()
    ipcRenderer.invoke('list-ports').then(ports => {
      if (!tabs.has(id)) return
      const head = document.createElement('div')
      head.className = 'sp-head'
      head.textContent = tr(ports.length ? 'Running on localhost' : 'Nothing listening on localhost')
      portsWrap.appendChild(head)
      for (const port of ports) {
        const b = document.createElement('button')
        b.className = 'portbtn'
        b.textContent = `localhost:${port}`
        b.onclick = () => navigate(`http://localhost:${port}`)
        portsWrap.appendChild(b)
      }
      if (!ports.length) {
        const hint = document.createElement('div')
        hint.className = 'sp-hint'
        hint.textContent = 'start a dev server, or type a url above'
        portsWrap.appendChild(hint)
      }
    })
  }

  const { tabEl, dot, label } = makeTabEl(id, 'Browser')
  // browser tabs never get a status dot, so its slot holds the page icon:
  // Lucide globe until the site's real favicon loads
  const icon = document.createElement('span')
  icon.className = 'tabic'
  icon.innerHTML = lucide('globe-2')
  dot.replaceWith(icon)
  wv.addEventListener('page-favicon-updated', ev => {
    const u = ev.favicons && ev.favicons[0]
    if (!u) return
    const img = new Image()
    img.onload = () => icon.replaceChildren(img)
    img.src = u // on error the globe (or previous favicon) just stays
  })
  tabs.set(id, { kind: 'web', holder, tabEl, dot, title: 'Browser', dead: false, pinned: false, status: null })

  urlInput.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return
    let u = urlInput.value.trim()
    if (!u) return
    if (/^\d{2,5}$/.test(u)) u = 'localhost:' + u // just a port number
    if (!/^[a-z]+:\/\//i.test(u)) {
      u = (/^(localhost|127\.|0\.0\.0\.0|192\.168\.|\[::1\])/.test(u) ? 'http://' : 'https://') + u
    }
    navigate(u)
  })
  wv.addEventListener('page-title-updated', ev => {
    const t = tabs.get(id)
    if (!t) return
    t.title = ev.title
    label.textContent = ev.title.length > 24 ? ev.title.slice(0, 24) + '…' : ev.title
  })
  wv.addEventListener('focus', () => {
    const p = visiblePaneOf(id)
    if (p !== -1 && p !== focusedPane) { focusedPane = p; applyLayout() }
  })
  const syncUrl = ev => { if (ev.url && ev.url !== 'about:blank') urlInput.value = ev.url }
  // leaving a site: drop its favicon back to the globe (a favicon-less next site
  // would otherwise keep showing the previous one's icon)
  let iconHost = null
  wv.addEventListener('did-navigate', ev => {
    syncUrl(ev)
    let host = null
    try { host = new URL(ev.url).host } catch {}
    if (host !== iconHost) { iconHost = host; icon.innerHTML = lucide('globe-2') }
  })
  wv.addEventListener('did-navigate-in-page', syncUrl)

  showInPane(focusedPane, id)
  requestAnimationFrame(() => urlInput.focus())
  return id
}

function closeTab(id, force = false) {
  const t = tabs.get(id)
  if (!t || (t.pinned && !force)) return
  if (t.kind === 'file' && t.dirty() && !confirm(tr('Close {name} without saving?', { name: t.title }))) return
  if (t.kind === 'term') {
    ipcRenderer.send('pty-kill', id)
    t.term.dispose()
  }
  const groupEl = t.tabEl.parentElement
  t.holder.remove()
  t.tabEl.remove()
  if (groupEl?.classList.contains('tabgroup') && !groupEl.childElementCount) groupEl.remove()
  tabs.delete(id)
  mru = mru.filter(x => x !== id)
  if (sidebarKey === 'list') renderProjects(lastSections) // its row loses the open mark
  chatView?.paint()
  refillPanes()
  updateBadge()
  applyLayout()
}

// Claude Code paints sent messages with a fixed grey, rgb(55,55,55) (or 256-colour 237 without
// truecolor), which looks black on the glass/blue cards. Route it through palette slot 236 instead,
// and point that slot at the theme's --usermsg — a theme switch then recolours old messages too.
// ponytail: a sequence split across two pty chunks slips through unswapped — rare, and harmless
const USERMSG_BG = /48;(?:2;55;55;55|5;237)(?=[;m])/g
const USERMSG_SLOT = 236
function userMsgTheme() {
  const c = getComputedStyle(document.documentElement).getPropertyValue('--usermsg').trim()
  const extendedAnsi = []
  extendedAnsi[USERMSG_SLOT - 16] = c && c !== 'none' ? c : 'rgb(55, 55, 55)' // classic: Claude's own grey
  return { extendedAnsi }
}
function refreshUserMsg() {
  for (const t of tabs.values()) if (t.term) t.term.options.theme = { ...t.term.options.theme, ...userMsgTheme() }
}
ipcRenderer.on('pty-data', (e, id, data) => {
  tabs.get(id)?.term?.write(data.replace(USERMSG_BG, '48;5;' + USERMSG_SLOT))
})
ipcRenderer.on('pty-exit', (e, id, code) => {
  const t = tabs.get(id)
  if (!t) return
  t.dead = true
  t.tabEl.classList.add('dead')
  setStatus(id, null)
  t.term.write(`\r\n\x1b[90m[${tr('session ended')} (${code})] - ${tr(t.pinned ? 'click the Hub tab to start a new one' : 'close the tab or open a new one')}\x1b[0m\r\n`)
})

// Page zoom scales the page but not the native traffic lights: centre them on the
// top row, and give the CSS their right edge in zoomed px.
const LIGHTS = { x: 24, width: 54, height: 16 }
let lightsY = null
function placeLights() {
  const zoom = webFrame.getZoomFactor()
  document.documentElement.style.setProperty('--lights', (LIGHTS.x + LIGHTS.width) / zoom + 'px')
  const row = document.getElementById('tabrow').getBoundingClientRect()
  const y = Math.max(0, Math.round((row.top + row.height / 2) * zoom - LIGHTS.height / 2))
  if (y !== lightsY) ipcRenderer.send('lights', { x: LIGHTS.x, y: lightsY = y })
}
placeLights()
window.addEventListener('resize', () => { placeLights(); applyLayout() }) // zooming fires resize too

// ---------- sidebar ----------

function toggleSidebar() {
  closeMenu()
  document.body.classList.toggle('nosidebar')
  applyLayout()
  placeThumb() // can't be measured while hidden
}

// Clicking a project asks resume-vs-new via a tiny popover anchored to the row
let menuEl = null
function closeMenu() { menuEl?.remove(); menuEl = null }

function newMenu(anchorEl) {
  closeMenu()
  menuEl = document.createElement('div')
  menuEl.className = 'sessmenu'
  menuEl.anchor = anchorEl
  const item = (icon, txt, fn) => {
    const b = document.createElement('div')
    b.className = 'smitem'
    b.innerHTML = lucide(icon, 13) + `<span>${esc(txt)}</span>`
    b.onclick = e => { e.stopPropagation(); closeMenu(); fn() }
    menuEl.appendChild(b)
  }
  if (focusedProject) item('message-square-plus', tr('New session'), () => openTab(focusedProject.name, focusedProject.dir, { group: focusedProject.name }))
  item('terminal', tr('New terminal'), () => focusedProject
    ? openTab(focusedProject.name + ' ❯', focusedProject.dir, { shell: true, group: focusedProject.name })
    : openTab('❯ Terminal', os.homedir(), { shell: true }))
  item('globe-2', tr('Browser'), () => openBrowserTab())
  document.body.appendChild(menuEl)
  const r = anchorEl.getBoundingClientRect()
  menuEl.style.left = r.left + 'px'
  menuEl.style.top = (r.top - menuEl.offsetHeight - 6) + 'px'
}

// footer menu of checkable rows: [[label, checked, onclick, icon?]] under a heading
function checkMenu(anchorEl, ...groups) {
  closeMenu()
  menuEl = document.createElement('div')
  menuEl.className = 'sessmenu'
  menuEl.anchor = anchorEl
  for (const [head, rows] of groups) {
    menuEl.insertAdjacentHTML('beforeend', `<div class="smhead">${head}</div>`)
    for (const [label, checked, fn, icon] of rows) {
      const b = document.createElement('div')
      b.className = 'smitem'
      b.innerHTML = `<span class="check">${checked ? lucide('check', 13) : ''}</span>${icon ? lucide(icon, 13) : ''}<span>${label}</span>`
      b.onclick = e => { e.stopPropagation(); closeMenu(); fn() }
      menuEl.appendChild(b)
    }
  }
  document.body.appendChild(menuEl)
  const r = anchorEl.getBoundingClientRect()
  menuEl.style.left = Math.min(r.left, window.innerWidth - menuEl.offsetWidth - 8) + 'px'
  menuEl.style.top = (r.top - menuEl.offsetHeight - 6) + 'px'
}
const settingsMenu = anchorEl => checkMenu(anchorEl,
  [tr('Theme'), THEMES.map(([key, label]) => [tr(label), key === theme, () => setTheme(key)])],
  [tr('Language'), LANGS.map(([key, label]) => [label, key === LANG, () => setLang(key)])])
const harnessMenu = anchorEl => checkMenu(anchorEl,
  ['CLI', Object.entries(HARNESSES).map(([key, h]) => [h.name, key === harness, () => setHarness(key), h.icon])])

// ---------- ⌘K palette ----------
// Empty query: hubs + the config.json focus ranking. Typing: substring match over
// every hub and project. Enter resumes the last session, ⇧Enter starts a new one.
function openPalette() {
  if (document.getElementById('palette')) return
  const ov = document.createElement('div')
  ov.id = 'palette'
  ov.innerHTML = `<div class="palbox"><div class="palin">${lucide('search', 15)}<input placeholder="${tr('Jump to a project or hub…')}" spellcheck="false"></div><div class="pallist"></div><div class="palhint"><kbd>↵</kbd> resume <kbd>⇧↵</kbd> new session <kbd>esc</kbd> close</div></div>`
  document.body.appendChild(ov)
  const input = ov.querySelector('input'), list = ov.querySelector('.pallist')
  const all = lastSections.flatMap(sec => sec.projects.map(p => ({ ...p, group: sec.root })))
  let items = [], sel = 0
  const close = () => { ov.remove(); removeEventListener('keydown', onKey, true) }
  const run = (it, fresh) => {
    close()
    if (it.hub) return openHub()
    openTab(it.name, it.dir, { group: it.name, resume: !fresh })
  }
  const draw = () => {
    const q = input.value.trim().toLowerCase()
    const hubs = 'hub'.includes(q) ? [{ hub: true, name: 'Hub' }] : []
    const byName = new Map(all.map(p => [p.name, p]))
    const projs = q
      ? all.filter(p => p.name.toLowerCase().includes(q))
          .sort((a, b) => a.name.toLowerCase().indexOf(q) - b.name.toLowerCase().indexOf(q) || (b.mtime || 0) - (a.mtime || 0))
      : focusList.map(n => byName.get(n)).filter(Boolean)
    items = [...hubs, ...projs.slice(0, 40)]
    sel = Math.min(sel, Math.max(items.length - 1, 0))
    list.innerHTML = ''
    items.forEach((it, i) => {
      const el = document.createElement('div')
      el.className = 'palitem' + (i === sel ? ' on' : '')
      const rank = !q && !it.hub ? `<span class="rank">${focusList.indexOf(it.name) + 1}</span>` : ''
      el.innerHTML = it.hub
        ? `${lucide(HUB_ICON, 13)}<span class="nm">${esc(it.name)}</span>`
        : `${rank}<span class="nm">${esc(it.name)}</span><span class="grp">${esc(it.group)}</span>`
      el.onmousemove = () => { if (sel !== i) { sel = i; draw() } }
      el.onclick = e => run(it, e.shiftKey)
      list.appendChild(el)
    })
    if (!items.length) list.innerHTML = `<div class="palempty">${tr('No match')}</div>`
    list.querySelector('.on')?.scrollIntoView({ block: 'nearest' })
  }
  const onKey = e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % Math.max(items.length, 1)
      draw()
    } else if (e.key === 'Enter' && items[sel]) { e.preventDefault(); run(items[sel], e.shiftKey) }
  }
  addEventListener('keydown', onKey, true)
  ov.onmousedown = e => { if (e.target === ov) close() }
  input.oninput = () => { sel = 0; draw() }
  draw()
  input.focus()
}
// ⌘K from anywhere, even with a terminal focused (capture phase runs before xterm)
addEventListener('keydown', e => {
  if (e.metaKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); e.stopPropagation(); openPalette() }
}, true)
// ⌘B shows/hides the sidebar; e.code because e.key is a Hangul letter with a Korean input source
addEventListener('keydown', e => {
  if (e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.code === 'KeyB') {
    e.preventDefault(); e.stopPropagation()
    if (!e.repeat) toggleSidebar()
  }
}, true)
window.addEventListener('mousedown', e => { if (menuEl && !menuEl.contains(e.target) && !menuEl.anchor?.contains(e.target)) closeMenu() }, true)
window.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu() })

function sessionMenu(anchorEl, name, dir) {
  closeMenu()
  menuEl = document.createElement('div')
  menuEl.className = 'sessmenu'
  const mk = (txt, resume) => {
    const b = document.createElement('div')
    b.className = 'smitem'
    b.textContent = txt
    b.onclick = e => { e.stopPropagation(); closeMenu(); openTab(name, dir, { group: name, resume }) }
    menuEl.appendChild(b)
  }
  mk(tr('Resume last session'), true)
  mk(tr('New session'), false)
  const r = anchorEl.getBoundingClientRect()
  menuEl.style.left = (r.left + 14) + 'px'
  menuEl.style.top = Math.min(r.bottom + 2, window.innerHeight - 72) + 'px'
  document.body.appendChild(menuEl)
}

// config.json `focus`: ranked project names → numbered dropdown from the tab bar

const HUB_ICON = 'house'
// the one PM session: a pinned first tab. Fresh session if the old one exited, else just focus it.
function openHub(resume = false) {
  const t = tabs.get(hubId)
  if (t && !t.dead) return activate(hubId)
  if (t) closeTab(hubId, true)
  hubId = openTab('Hub', HUB, { pinned: true, resume, icon: HUB_ICON })
  hubBtn.classList.add('on') // openTab focused it before hubId was known
}

// ---------- rail: one button per group; only changes what the list shows ----------
// Persisted by dir.
const CTX_KEY = 'hub.context'
let ctxDir = (() => { try { return localStorage.getItem(CTX_KEY) } catch { return null } })()
const RAIL_ICONS = { projects: 'folder', research: 'flask-conical', work: 'briefcase' }
const ctxIcon = c => RAIL_ICONS[c.title.toLowerCase()] || 'folder'
const currentCtx = () => CTXS.find(c => c.dir === ctxDir) || CTXS.find(c => c.group) || CTXS[0]

function selectCtx(hub) {
  ctxDir = hub.dir
  try { localStorage.setItem(CTX_KEY, hub.dir) } catch {}
  for (const r of railBtns) r.el.classList.toggle('on', r.hub.dir === hub.dir) // by dir: config refresh replaces the objects
  placeThumb()
}

// the switcher's highlight is one element that slides to the selected segment
let railThumb = null
function placeThumb() {
  const on = railBtns.find(r => r.el.classList.contains('on'))?.el
  if (!railThumb || !on || !on.offsetWidth) return
  railThumb.style.width = on.offsetWidth + 'px'
  railThumb.style.transform = `translateX(${on.offsetLeft}px)`
}

// rail click: switch context and show its list, even over a project view
function showCtx(hub) {
  const changed = hub.dir !== currentCtx()?.dir
  selectCtx(hub)
  sidebarKey = 'list'
  pvRefresh = null
  renderProjects(lastSections)
  if (changed) { projlist.classList.remove('swap'); void projlist.offsetWidth; projlist.classList.add('swap') }
}

// ---------- work mode ----------
// Hides tabs (and sidebar sections) from every group except the one titled "Work".
// The hub tab and dir-less tabs (browser) always stay.
const WORK_KEY = 'hub.workMode'
let workMode = (() => { try { return localStorage.getItem(WORK_KEY) === '1' } catch { return false } })()
let workEl = null
let railBtns = [] // [{ hub, el }] rail context buttons, so work mode can hide the others
let focusList = [] // config.json `focus`, refreshed with the project list
const workSection = () => lastSections.find(s => /work/i.test(s.root))
const under = (p, dir) => (p + path.sep).startsWith(dir + path.sep)

function applyWorkMode() {
  workEl?.classList.toggle('on', workMode)
  const work = workSection()
  const on = workMode && !!work
  const others = lastSections.filter(s => s !== work).map(s => s.dir)
  for (const t of tabs.values()) {
    // a project in another group (the hub and a home shell stay)
    t.modeHidden = on && !t.pinned && !!t.cwd && !under(t.cwd, work.dir) && others.some(d => under(t.cwd, d))
    t.tabEl.classList.toggle('modehidden', t.modeHidden)
  }
  for (const { hub, el } of railBtns) el.classList.toggle('modehidden', on && !under(hub.dir, work.dir))
  placeThumb()
  const workCtx = CTXS.find(c => c.group === work?.root)
  if (on && workCtx && currentCtx()?.dir !== workCtx.dir) selectCtx(workCtx)
  for (const g of tabbar.querySelectorAll('.tabgroup')) {
    g.classList.toggle('modehidden', [...g.children].every(c => c.classList.contains('modehidden')))
  }
  if (sidebarKey === 'list') renderProjects(lastSections)
  // swap hidden tabs out of the panes, same fallback closeTab uses
  const ok = id => tabs.has(id) && !tabs.get(id).modeHidden
  refillPanes(ok)
  applyLayout()
}

// brief line `**Run:** npm start` → the project's run command (agents set it by editing the brief); null if none
const RUN_RE = /^\*\*Run:\*\*[ \t]*`?([^`\n]*?)`?[ \t]*$/m
function briefRun(name) {
  try { return fs.readFileSync(briefPath(name), 'utf8').match(RUN_RE)?.[1] || null } catch { return null }
}
// set (or with '' remove) the brief's Run line; a project with no brief gets a stub in its group's _hub
function setBriefRun(name, dir, cmd) {
  const file = briefPath(name) || path.join(path.dirname(dir), '_hub', name + '.md')
  let md = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : `# ${name}\n\n`
  const line = cmd ? `**Run:** \`${cmd}\`` : ''
  if (RUN_RE.test(md)) md = md.replace(cmd ? RUN_RE : new RegExp(RUN_RE.source + '\\n?', 'm'), line)
  else if (cmd) md = /^\*\*Status:\*\*/m.test(md) ? md.replace(/^\*\*Status:\*\*/m, line + '\n$&') : md.replace(/^(# .*\n\n?)?/, `$&${line}\n`)
  fs.writeFileSync(file, md)
}
function runProject(name, dir, cmd) {
  for (const [id, t] of tabs) if (t.run === cmd && t.cwd === dir && !t.dead) return activate(id) // don't start a second dev server
  openTab(name + ' ▶', dir, { shell: true, group: name, run: cmd })
}

// brief line `**Deadline:** YYYY-MM-DD what` → { date, what, days }; null if none or already past
function briefDeadline(name) {
  let md
  try { md = fs.readFileSync(briefPath(name), 'utf8') } catch { return null }
  const m = md.match(/^\*\*Deadline:\*\*\s*(\d{4}-\d{2}-\d{2})\s*(.*)$/m)
  if (!m) return null
  const [y, mo, d] = m[1].split('-').map(Number)
  const now = new Date()
  const days = Math.round((new Date(y, mo - 1, d) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 864e5)
  return days < 0 ? null : { date: m[1], what: m[2].replace(/^[—–-]\s*/, ''), days }
}

// every `*timeline.md` in the hub (lines `- YYYY-MM-DD project: what`) + every brief `**Deadline:**` → sorted [{ date, project, what, days }]
function allTimeline() {
  const now = new Date(), today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const item = (y, mo, d, project, what) => {
    const date = new Date(+y, mo - 1, +d)
    return { date, project: project.trim(), what: what.trim(), days: Math.round((date - today) / 864e5) }
  }
  const files = BRIEFS.flatMap(d => {
    try { return fs.readdirSync(d).filter(f => f.endsWith('timeline.md')).map(f => path.join(d, f)) } catch { return [] }
  })
  const items = files.flatMap(f => {
    let md = ''
    try { md = fs.readFileSync(f, 'utf8') } catch {}
    return md.split('\n').map(l => l.match(/^\s*[-*]\s*(\d{4})-(\d{2})-(\d{2})\s+([^:]+):\s*(.*)$/)).filter(Boolean)
      .map(([, y, mo, d, project, what]) => item(y, mo, d, project, what))
  })
  for (const p of lastSections.flatMap(s => s.projects)) {
    const dl = briefDeadline(p.name)
    if (dl && !items.some(i => i.project === p.name && +i.date === +new Date(dl.date + 'T00:00'))) items.push(item(...dl.date.split('-'), p.name, dl.what || 'Deadline'))
  }
  return items.sort((a, b) => a.date - b.date)
}

// overlay: full table + one month grid per month from now to the last entry; Esc / click outside closes
function showTimeline() {
  const items = allTimeline()
  const ov = document.createElement('div')
  ov.id = 'tlov'
  const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); close() } }
  const close = () => { ov.remove(); removeEventListener('keydown', onKey, true) }
  addEventListener('keydown', onKey, true)
  ov.onclick = e => { if (e.target === ov) close() }
  const fmt = d => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  const dd = n => n === 0 ? 'D-day' : n > 0 ? `D-${n}` : `D+${-n}`
  let html = `<div class="tlhead"><span>${tr('Calendar')}</span><span class="tlx" title="${tr('Close (Esc)')}">✕</span></div><table class="tltable">`
  for (const it of items)
    html += `<tr class="${it.days < 0 ? 'past' : it.days <= 14 ? 'soon' : ''}"><td>${fmt(it.date)}</td><td class="dd">${dd(it.days)}</td><td class="pj">${esc(it.project)}</td><td>${esc(it.what)}</td></tr>`
  html += '</table><div class="tlcal">'
  const now = new Date(), last = items.length ? items[items.length - 1].date : now
  for (let m = new Date(now.getFullYear(), now.getMonth(), 1); m <= last; m = new Date(m.getFullYear(), m.getMonth() + 1, 1)) {
    html += `<div class="tlmonth"><div class="mt">${m.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</div><div class="grid">`
    for (const w of 'MTWTFSS') html += `<div class="wd">${w}</div>`
    const lead = (m.getDay() + 6) % 7, dim = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate()
    html += '<div></div>'.repeat(lead)
    for (let d = 1; d <= dim; d++) {
      const evs = items.filter(it => it.date.getFullYear() === m.getFullYear() && it.date.getMonth() === m.getMonth() && it.date.getDate() === d)
      const isToday = now.getFullYear() === m.getFullYear() && now.getMonth() === m.getMonth() && now.getDate() === d
      html += `<div class="day${evs.length ? ' ev' : ''}${isToday ? ' today' : ''}" title="${esc(evs.map(e => `${e.project}: ${e.what}`).join('\n')).replace(/"/g, '&quot;')}"><b>${d}</b>${evs.map(e => `<span>${esc(e.project)}</span>`).join('')}</div>`
    }
    html += '</div></div>'
  }
  const panel = document.createElement('div')
  panel.className = 'tlpanel'
  panel.innerHTML = html + '</div>'
  panel.querySelector('.tlx').onclick = close
  ov.append(panel)
  document.body.append(ov)
}

// ---------- API keys ----------
// One manager for the whole app over ~/.secrets/keys.env (same file the `keys` CLI and scripts read).
// Format: header comments, blank line, then per key: its note as comment lines, then KEY=value.
// The file lives outside this (public) repo on purpose; values stay in this window, never sent anywhere.
const KEYS_FILE = path.join(os.homedir(), '.secrets', 'keys.env')
function readKeys() {
  let lines = []
  try { lines = fs.readFileSync(KEYS_FILE, 'utf8').split('\n') } catch {}
  const head = [], keys = []
  let note = [], i = 0
  if (lines[0]?.startsWith('#') && lines.includes('')) while (lines[i] !== '') head.push(lines[i++]) // header block
  for (; i < lines.length; i++) {
    const l = lines[i]
    if (l.startsWith('#')) note.push(l.replace(/^# ?/, ''))
    else if (l.includes('=')) { const k = l.indexOf('='); keys.push({ name: l.slice(0, k), value: l.slice(k + 1), note: note.join(' · ') }); note = [] }
    else note = []
  }
  return { head, keys }
}
function writeKeys({ head, keys }) {
  const out = [...head, ...(head.length ? [''] : [])]
  for (const k of keys) { if (k.note) out.push('# ' + k.note); out.push(`${k.name}=${k.value}`, '') }
  fs.mkdirSync(path.dirname(KEYS_FILE), { recursive: true, mode: 0o700 })
  fs.writeFileSync(KEYS_FILE, out.join('\n'), { mode: 0o600 })
  fs.chmodSync(KEYS_FILE, 0o600)
}
const maskKey = v => v.length > 8 ? v.slice(0, 4) + '…' + v.slice(-2) : '••••'

function showKeys() {
  if (document.getElementById('tlov')) return
  const ov = document.createElement('div')
  ov.id = 'tlov'
  const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); close() } }
  const close = () => { ov.remove(); removeEventListener('keydown', onKey, true) }
  addEventListener('keydown', onKey, true)
  ov.onclick = e => { if (e.target === ov) close() }
  const panel = Object.assign(document.createElement('div'), { className: 'tlpanel keyspanel' })
  ov.append(panel)
  document.body.append(ov)
  const shown = new Set()
  let editing = null, msg = ''
  const btn = (icon, title, act, i) => `<span class="kbtn" data-act="${act}" data-i="${i}" title="${title}">${lucide(icon, 13)}</span>`
  const field = (cls, ph, val = '') => `<input class="kin ${cls}" placeholder="${ph}" spellcheck="false" value="${esc(val).replace(/"/g, '&quot;')}">`
  const paint = () => {
    const data = readKeys()
    let html = `<div class="tlhead"><span>${tr('API keys')}</span><span class="tlx" title="${tr('Close (Esc)')}">✕</span></div>`
    html += `<div class="kpath">${esc(KEYS_FILE.replace(os.homedir(), '~'))} · ${tr('one file for every project; scripts and the keys command read it')}</div><table class="tltable keystable">`
    data.keys.forEach((k, i) => {
      if (editing === i) html += `<tr><td class="pj">${esc(k.name)}</td><td>${field('kval', tr('value'), k.value)}</td><td>${field('knote', tr('note: where it is from / used'), k.note)}</td><td class="kacts">${btn('check', tr('Save'), 'save', i)}${btn('x', tr('Cancel'), 'cancel', i)}</td></tr>`
      else html += `<tr><td class="pj">${esc(k.name)}</td><td class="kv">${esc(shown.has(i) ? k.value : maskKey(k.value))}</td><td class="kn">${esc(k.note)}</td><td class="kacts">${btn(shown.has(i) ? 'eye-off' : 'eye', tr('Show / hide'), 'eye', i)}${btn('copy', tr('Copy'), 'copy', i)}${btn('pencil', tr('Edit'), 'edit', i)}${btn('trash-2', tr('Delete'), 'del', i)}</td></tr>`
    })
    html += `<tr class="kadd"><td>${field('kname', 'NAME_API_KEY')}</td><td>${field('kval', tr('value'))}</td><td>${field('knote', tr('note: where it is from / used'))}</td><td class="kacts">${btn('plus', tr('Add'), 'add', -1)}</td></tr></table><div class="kmsg">${esc(msg)}</div>`
    panel.innerHTML = html
    panel.querySelector('.tlx').onclick = close
    panel.querySelectorAll('.kbtn').forEach(b => b.onclick = () => act(b.dataset.act, +b.dataset.i, b.closest('tr'), data))
  }
  const act = (what, i, row, data) => {
    const val = c => row.querySelector('.' + c)?.value.trim() ?? ''
    msg = ''
    if (what === 'eye') shown.has(i) ? shown.delete(i) : shown.add(i)
    if (what === 'copy') { clipboard.writeText(data.keys[i].value); msg = tr('{name} copied', { name: data.keys[i].name }) }
    if (what === 'edit') editing = i
    if (what === 'cancel') editing = null
    if (what === 'save') { Object.assign(data.keys[i], { value: val('kval'), note: val('knote') }); writeKeys(data); editing = null; msg = tr('saved') }
    if (what === 'del' && confirm(tr('Delete {name}?', { name: data.keys[i].name }))) { data.keys.splice(i, 1); writeKeys(data); shown.clear(); msg = tr('deleted') }
    if (what === 'add') {
      const name = val('kname').toUpperCase().replace(/[^A-Z0-9_]/g, '_')
      if (!name || !val('kval')) msg = tr('name and value needed')
      else if (data.keys.some(k => k.name === name)) msg = tr('{name} already exists: edit it instead', { name })
      else { data.keys.push({ name, value: val('kval'), note: val('knote') }); writeKeys(data); msg = tr('{name} added', { name }) }
    }
    paint()
  }
  paint()
}

// tab id of a project's open chat, most recently shown first; undefined if none
const openChat = dir => [...mru, ...tabs.keys()].find(id => {
  const t = tabs.get(id)
  return t && t.kind === 'term' && t.project && !t.shell && !t.modeHidden && t.cwd === dir
})

// Inline name field under the group header: Enter creates the folder and opens a session in it, Esc/blur cancels
function newProjectInput(head, root) {
  if (head.nextSibling?.classList?.contains('newproj')) return head.nextSibling.focus()
  const inp = Object.assign(document.createElement('input'), { className: 'newproj', placeholder: tr('New project name'), spellcheck: false })
  inp.onblur = () => inp.remove()
  inp.onkeydown = async e => {
    e.stopPropagation()
    if (e.key === 'Escape') return inp.blur()
    if (e.key !== 'Enter' || !inp.value.trim()) return
    const name = inp.value.trim()
    const res = await ipcRenderer.invoke('create-project', root, name)
    if (res.error) { inp.title = res.error; inp.classList.add('bad'); return }
    await refreshProjects() // re-renders the list, dropping the input
    openTab(name, res.dir, { group: name })
  }
  inp.oninput = () => inp.classList.remove('bad')
  head.after(inp)
  inp.focus()
}

// one project row: click goes to its open chat or asks resume vs new; hover for new session / terminal
function projRow(p, pinned = false) {
  const chat = openChat(p.dir)
  const el = document.createElement('div')
  el.className = 'proj' + (chat != null ? ' open' : '')
  el.title = p.name
  const lbl = document.createElement('span')
  lbl.className = 'name'
  lbl.textContent = p.name
  el.append(lbl)
  const dl = briefDeadline(p.name)
  if (dl) {
    const d = document.createElement('span')
    d.className = 'dday' + (dl.days <= 14 ? ' soon' : '')
    d.textContent = dl.days ? `D-${dl.days}` : 'D-day'
    d.title = `${dl.date} ${dl.what}`.trim()
    el.append(d)
  }
  const sh = document.createElement('span')
  sh.className = 'sh'
  sh.innerHTML = lucide('terminal', 12)
  sh.title = tr('Open plain terminal here')
  sh.onclick = e => { e.stopPropagation(); openTab(p.name + ' ❯', p.dir, { shell: true, group: p.name }) }
  // another session in the same project, even if one is already open (tabs share the project's group)
  const ns = document.createElement('span')
  ns.className = 'sh'
  ns.innerHTML = lucide('message-square-plus', 12)
  ns.title = tr('New session here')
  ns.onclick = e => { e.stopPropagation(); openTab(p.name, p.dir, { group: p.name }) }
  el.append(ns, sh)
  // open chat: go to it; otherwise ask resume vs new
  el.onclick = () => chat != null ? activate(chat) : sessionMenu(el, p.name, p.dir)
  if (pinned) { el.classList.add('pinned'); lbl.insertAdjacentHTML('beforebegin', `<span class="pin">${lucide('pin', 11)}</span>`) }
  return el
}

function renderProjects(sections) {
  projlist.innerHTML = ''
  const hub = currentCtx()
  if (!hub) return
  const sec = sections.find(x => x.root === hub.group)

  const head = document.createElement('div')
  head.className = 'ctxhead'
  const name = document.createElement('span')
  name.className = 'name'
  name.textContent = hub.title
  head.append(name)
  if (sec) {
    const sh = document.createElement('span')
    sh.className = 'sh'
    sh.innerHTML = lucide('terminal', 12)
    sh.title = tr('Open plain terminal in {dir}', { dir: sec.dir })
    sh.onclick = () => openTab(sec.root + ' ❯', sec.dir, { shell: true })
    const add = document.createElement('span')
    add.className = 'sh'
    add.innerHTML = lucide('folder-plus', 12)
    add.title = tr('New project in {dir}', { dir: sec.dir })
    add.onclick = () => newProjectInput(head, sec.dir)
    head.append(sh, add)
  }
  // config.json `pinned`: folders kept at the top of every group's list, outside any group
  for (const p of PINNED) projlist.appendChild(projRow(p, true))
  if (PINNED.length) projlist.appendChild(Object.assign(document.createElement('div'), { className: 'pinsep' }))
  projlist.appendChild(head)

  if (!sec) return // group folder missing or empty
  // projects with an open chat first, then most recently opened/edited (mtime of folder + immediate children, incl. .git)
  for (const p of [...sec.projects].sort((a, b) => (openChat(b.dir) != null) - (openChat(a.dir) != null) || (b.mtime || 0) - (a.mtime || 0))) projlist.appendChild(projRow(p))
  if (!sec.projects.length) projlist.insertAdjacentHTML('beforeend', `<div class="bnone">${esc(tr('No projects in {dir}', { dir: sec.dir }))}</div>`)
}


// ---------- sidebar: a project's chats ----------
// Claude's saved chats for the project in view, in the user's groups. A circle marks a chat or a whole
// group as done; the dot inside it is the live state of the chat's open tab. Rules and storage: chats.js.
const { UUID } = chats
const CHATS_FILE = path.join(__dirname, 'chats.json')
const CHATS_MAX = 3 // ongoing chats shown per group before "Show more"
const RING = lucide('circle', 15), TICK = lucide('circle-check', 15), CHEV = lucide('chevron-down', 12), MORE = lucide('ellipsis', 13), INBOX = lucide('inbox', 15)
let chatView = null // { load, paint, nameGroup, shown } while a project is in the sidebar
const focusedChat = () => tabs.get(paneTab[focusedPane])?.chat ?? null

// rows folded or unfolded against their default, remembered across restarts
const FOLD_KEY = 'hub.chatFolds'
const folds = (() => { try { return new Set(JSON.parse(localStorage.getItem(FOLD_KEY)) || []) } catch { return new Set() } })()
function flipFold(key) {
  folds.delete(key) || folds.add(key)
  try { localStorage.setItem(FOLD_KEY, JSON.stringify([...folds])) } catch {}
}

function ago(when) {
  const m = Math.max(0, (Date.now() - when) / 6e4)
  if (m < 1) return tr('now')
  if (m < 60) return tr('{n}m', { n: Math.floor(m) })
  if (m < 1440) return tr('{n}h', { n: Math.floor(m / 60) })
  if (m < 1440 * 60) return tr('{n}d', { n: Math.floor(m / 1440) })
  return tr('{n}w', { n: Math.floor(m / 10080) })
}

function chatAction(icon, title, fn) {
  const b = Object.assign(document.createElement('span'), { className: 'act', innerHTML: lucide(icon, 13), title })
  b.onclick = e => { e.stopPropagation(); fn() }
  return b
}

// menu under a row's ⋯ button: '-' is a line, a plain string a heading, else [icon, label, onclick, checked?]
function rowMenu(anchorEl, items) {
  if (menuEl?.anchor === anchorEl) return closeMenu()
  closeMenu()
  menuEl = Object.assign(document.createElement('div'), { className: 'sessmenu rowmenu', anchor: anchorEl })
  for (const it of items) {
    if (it === '-') { menuEl.insertAdjacentHTML('beforeend', '<div class="smsep"></div>'); continue }
    if (typeof it === 'string') { menuEl.append(Object.assign(document.createElement('div'), { className: 'smhead', textContent: it })); continue }
    const [icon, label, fn, checked] = it
    const b = document.createElement('div')
    b.className = 'smitem'
    b.innerHTML = `${icon ? lucide(icon, 13) : ''}<span class="lbl">${esc(label)}</span>${checked ? lucide('check', 13) : ''}`
    b.onclick = e => { e.stopPropagation(); closeMenu(); fn() }
    menuEl.appendChild(b)
  }
  const r = anchorEl.getBoundingClientRect()
  document.body.appendChild(menuEl)
  menuEl.style.left = Math.max(8, r.right - menuEl.offsetWidth) + 'px'
  menuEl.style.top = Math.max(8, Math.min(r.bottom + 4, window.innerHeight - menuEl.offsetHeight - 8)) + 'px'
}

let undoEl = null
function hideUndo() { clearTimeout(undoEl?.timer); undoEl?.remove(); undoEl = null }
function showUndo(text, fn) {
  hideUndo()
  undoEl = Object.assign(document.createElement('div'), { className: 'undobar' })
  undoEl.innerHTML = `<span>${esc(text)}</span><b>${tr('Undo')}</b>`
  undoEl.lastChild.onclick = () => { hideUndo(); fn() }
  undoEl.timer = setTimeout(hideUndo, 8000)
  document.getElementById('sidefoot').before(undoEl)
}

function makeChatView(body, name, dir) {
  let list = null // saved chats, null until first read
  const full = new Set() // groups showing all their chats
  let naming = null // inline name field, kept across repaints
  let drag = null // { group } or { chat } being dragged
  let spot = null // where it would land: { el, mark, drop }

  const view = { shown: null, load, paint, nameGroup }

  async function load() {
    const got = await ipcRenderer.invoke('list-chats', dir)
    if (chatView !== view) return
    list = got
    for (const t of tabs.values()) if (t.session && t.cwd === dir && list.some(c => c.id === t.session)) { t.chat = t.session; t.session = null }
    const isNew = !chats.isStored(CHATS_FILE, dir)
    const p = chats.loadProject(CHATS_FILE, dir)
    const reopened = chats.reopenActive(p, list)
    if (reopened) hideUndo() // it would put the old marks back
    if (reopened || isNew) chats.saveProject(CHATS_FILE, dir, p)
    paint()
  }

  // changes the project's groups or marks; with `undoText`, offers to put them back
  function edit(fn, undoText) {
    const p = chats.loadProject(CHATS_FILE, dir), before = structuredClone(p)
    fn(p)
    chats.saveProject(CHATS_FILE, dir, p)
    hideUndo()
    if (undoText) showUndo(tr(undoText), () => { chats.saveProject(CHATS_FILE, dir, before); chatView?.paint() })
    paint()
  }

  const liveTabs = () => [...tabs].filter(([, t]) => t.chat && !t.dead && t.cwd === dir)
  function openChatRow(c) {
    const open = liveTabs().find(([, t]) => t.chat === c.id)
    if (open) activate(open[0])
    else openTab(name, dir, { group: name, chat: c.id, resume: true })
  }

  // name field for a new group (`then` gets its name) or, with `old`, a rename
  function nameGroup(old = null, then = null) {
    if (naming) return naming.focus()
    const inp = Object.assign(document.createElement('input'), { className: 'newproj', placeholder: tr('Group name'), spellcheck: false, value: old || '' })
    const close = () => { if (naming !== inp) return; naming = null; inp.remove(); paint() }
    inp.onblur = close
    inp.oninput = () => inp.classList.remove('bad')
    inp.onkeydown = e => {
      e.stopPropagation()
      if (e.isComposing) return
      if (e.key === 'Escape') return close()
      if (e.key !== 'Enter') return
      const to = inp.value.trim()
      if (!to) return close()
      const p = chats.loadProject(CHATS_FILE, dir)
      if (!chats.nameGroup(p, to, old)) return inp.classList.add('bad') // taken
      then?.(p, to)
      chats.saveProject(CHATS_FILE, dir, p)
      hideUndo() // it would bring the old name back
      close()
    }
    naming = inp
    const row = old != null && [...body.querySelectorAll('.chat.group')].find(el => el.dataset.group === old)
    row ? row.replaceWith(inp) : body.prepend(inp)
    inp.focus()
    inp.select()
  }

  // ---------- drag groups into order, and chats within or between groups
  function setSpot(to) {
    spot?.el.classList.remove(spot.mark)
    spot = to
    spot?.el.classList.add(spot.mark)
  }
  function endDrag() { drag = null; setSpot(null); paint() }
  function draggable(el, what, dim = el) {
    el.draggable = true
    el.ondragstart = e => {
      drag = what
      closeMenu()
      dim.classList.add('dragging')
      e.dataTransfer.effectAllowed = 'move'
      e.dataTransfer.setData('application/x-chat', '') // not text: an editor tab would insert that
    }
    el.ondragend = () => { if (drag) endDrag() }
  }
  // the first of `els` whose middle is below the cursor
  const below = (els, y) => els.find(el => { const r = el.getBoundingClientRect(); return y < r.top + r.height / 2 })
  function groupSpot(e) {
    const boxes = [...body.querySelectorAll('.chatgroup.open')].filter(el => el.dataset.group && el.dataset.group !== drag.group)
    if (!boxes.length) return null
    const next = below(boxes, e.clientY)
    return { el: next || boxes.at(-1), mark: next ? 'dropabove' : 'dropbelow', drop: () => edit(p => chats.moveGroup(p, drag.group, next?.dataset.group)) }
  }
  function chatSpot(e) {
    const box = e.target.closest('.chatgroup.open'), id = drag.chat
    if (!box) return null
    const to = box.dataset.group || null, head = box.querySelector('.chat.group')
    const rows = [...box.querySelectorAll('.chat[data-chat]')].filter(el => el.dataset.chat !== id)
    if (!rows.length || head?.contains(e.target)) {
      return box.ids.includes(id) ? null : { el: head || box, mark: 'dropinto', drop: () => edit(p => chats.moveChat(p, id, to), 'Chat moved') }
    }
    const next = below(rows, e.clientY), el = next || rows.at(-1)
    const ids = box.ids.filter(x => x !== id)
    ids.splice(ids.indexOf(el.dataset.chat) + (next ? 0 : 1), 0, id)
    if (ids.join() === box.ids.join()) return null
    return { el, mark: next ? 'dropabove' : 'dropbelow', drop: () => edit(p => chats.placeChat(p, id, to, ids), 'Chat moved') }
  }
  body.addEventListener('dragover', e => {
    if (!drag) return
    setSpot(drag.group ? groupSpot(e) : chatSpot(e))
    if (spot) { e.preventDefault(); e.dataTransfer.dropEffect = 'move' }
  })
  body.addEventListener('dragleave', e => { if (!body.contains(e.relatedTarget)) setSpot(null) })
  body.addEventListener('drop', e => {
    if (!drag || !spot) return
    e.preventDefault()
    const { drop } = spot
    drop()
    endDrag()
  })

  // circle + label + right-hand note + ⋯, shared by chats and groups
  function row(cls, { icon, done, status, tip, onTick, label, chev, note, onClick, menu }) {
    const el = document.createElement('div')
    el.className = 'chat ' + cls + (done ? ' done' : '')
    const ck = document.createElement('span')
    ck.className = 'ck' + (onTick ? '' : ' fixed')
    ck.innerHTML = icon || (done ? TICK : RING + TICK + `<i class="dot ${status || ''}"></i>`)
    if (onTick) { ck.title = tip; ck.onclick = e => { e.stopPropagation(); onTick() } }
    const nm = Object.assign(document.createElement('span'), { className: 'name', textContent: label, title: label })
    const more = Object.assign(document.createElement('span'), { className: 'more', innerHTML: MORE })
    more.onclick = e => { e.stopPropagation(); rowMenu(more, menu()) }
    el.append(ck, nm)
    if (chev != null) el.append(Object.assign(document.createElement('span'), { className: 'chev' + (chev ? '' : ' shut'), innerHTML: CHEV }))
    el.append(Object.assign(document.createElement('span'), { className: 'when', textContent: note }), more)
    el.onclick = onClick
    el.oncontextmenu = e => { e.preventDefault(); rowMenu(more, menu()) }
    return el
  }
  const quiet = (text, onClick, open = null) => {
    const el = Object.assign(document.createElement('div'), { className: 'cquiet', textContent: text, onclick: onClick })
    if (open != null) el.append(Object.assign(document.createElement('span'), { className: 'chev' + (open ? '' : ' shut'), innerHTML: CHEV }))
    return el
  }

  function paint() {
    if (!list || naming || drag) return // the field's blur and the end of the drag repaint
    view.shown = focusedChat()
    const p = chats.loadProject(CHATS_FILE, dir)
    const live = new Map(liveTabs().map(([, t]) => [t.chat, t]))
    // a new chat isn't saved until its first message
    const fresh = [...live.keys()].filter(id => !list.some(c => c.id === id)).map(id => ({ id, title: tr('New chat'), when: Date.now(), prompted: 0 }))
    const all = [...fresh, ...list]
    const v = chats.arrange(p, all)
    body.replaceChildren()

    const chatRow = (c, done, lone = false) => {
      const g = chats.groupOf(p, c.id)
      const tick = () => edit(q => chats.setChatDone(q, c.id, !done), done ? null : g ? 'Chat marked as done' : 'Chat moved to Done')
      const tip = tr(g?.done ? 'Reopen with its group' : done ? 'Mark as ongoing' : 'Mark as done')
      const el = row((lone ? 'lone' : '') + (c.id === view.shown ? ' on' : ''), {
        done, status: live.get(c.id)?.status, tip, onTick: tick, label: c.title, note: ago(c.when), onClick: () => openChatRow(c),
        menu: () => [
          ['circle-check', tip, tick], '-', tr('Move to group'),
          ...v.open.map(o => [null, o.name, () => edit(q => chats.moveChat(q, c.id, o.name)), o.name === g?.name]),
          [null, tr('Not grouped'), () => edit(q => chats.moveChat(q, c.id, null)), !g], '-',
          ['folder-plus', tr('New group…'), () => nameGroup(null, (q, to) => chats.moveChat(q, c.id, to))]
        ]
      })
      if (!done) { el.dataset.chat = c.id; draggable(el, { chat: c.id }) }
      return el
    }
    const group = g => { // g.name null: chats in no group
      const key = dir + '\n' + (g.name ?? '') + (g.done ? '\ndone' : ''), open = folds.has(key) === !!g.done
      const states = open || g.done ? [] : g.chats.map(c => live.get(c.id)?.status)
      const fold = () => { flipFold(key); paint() }
      const finish = () => {
        if (g.name == null) edit(q => { for (const c of g.chats) chats.setChatDone(q, c.id, true) }, 'Chats moved to Done')
        else edit(q => chats.setGroupDone(q, g.name, !g.done), g.done ? null : 'Group moved to Done')
      }
      const tip = tr(g.name == null ? 'Mark all as done' : g.done ? 'Mark group as ongoing' : 'Mark group as done')
      const newChat = () => {
        const id = openTab(name, dir, { group: name }), chat = tabs.get(id).chat
        if (chat && g.name != null) edit(q => chats.moveChat(q, chat, g.name))
      }
      const el = row('group', {
        icon: g.name == null ? INBOX : null, done: g.done, status: ['attention', 'working'].find(s => states.includes(s)), tip,
        onTick: g.name == null ? null : finish, label: g.name ?? tr('Not grouped'), chev: open, onClick: fold,
        note: !g.done ? g.chats.length || '' : g.chats.length === 1 ? tr('1 chat') : tr('{n} chats', { n: g.chats.length }),
        menu: () => [
          ...(g.done ? [] : [['message-square-plus', tr(g.name == null ? 'New chat' : 'New chat in this group'), newChat]]),
          ['circle-check', tip, finish],
          ...(g.name == null ? [] : [
            ['pencil', tr('Rename group'), () => nameGroup(g.name)],
            ['folder-minus', tr('Remove group'), () => edit(q => chats.removeGroup(q, g.name), 'Group removed')]])
        ]
      })
      el.dataset.group = g.name ?? ''
      const box = document.createElement('div')
      box.className = 'chatgroup' + (g.done ? '' : ' open')
      box.dataset.group = g.name ?? ''
      box.ids = g.chats.map(c => c.id)
      if (!g.done && g.name != null) draggable(el, { group: g.name }, box)
      box.append(el)
      body.append(box)
      if (!open) return
      const cut = full.has(key) || g.chats.length <= CHATS_MAX + 1 ? g.chats : g.chats.slice(0, CHATS_MAX)
      box.append(...cut.map(c => chatRow(c, !!g.done)))
      if (cut.length < g.chats.length) box.append(quiet(tr('Show {n} more', { n: g.chats.length - cut.length }), () => { full.add(key); paint() }))
      if (!g.ticked?.length) return
      const tkey = key + '\nticked'
      box.append(quiet(tr('{n} done', { n: g.ticked.length }), () => { flipFold(tkey); paint() }, folds.has(tkey)))
      if (folds.has(tkey)) box.append(...g.ticked.map(c => chatRow(c, true)))
    }

    v.open.forEach(group)
    if (v.loose.length) group({ name: null, chats: v.loose })
    const finished = v.done.length + v.looseDone.length
    if (!finished) {
      if (!v.open.length && !v.loose.length) body.innerHTML = `<div class="bnone">${tr('No chats yet')}</div>`
      return
    }
    const key = dir + '\n\ndone', open = folds.has(key)
    if (body.childElementCount) body.append(Object.assign(document.createElement('div'), { className: 'chatsep' }))
    const head = quiet(tr('Done'), () => { flipFold(key); paint() }, open)
    head.classList.add('head')
    head.append(Object.assign(document.createElement('span'), { className: 'when', textContent: finished }))
    body.append(head)
    if (!open) return
    v.done.forEach(group)
    const cut = full.has(key) ? v.looseDone : v.looseDone.slice(0, 10)
    body.append(...cut.map(c => chatRow(c, true, true)))
    if (cut.length < v.looseDone.length) body.append(quiet(tr('Show {n} more', { n: v.looseDone.length - cut.length }), () => { full.add(key); paint() }))
  }

  return view
}


// ---------- sidebar: project view ----------
// While a project tab (claude or its ❯_ shell) is in the focused pane, the
// sidebar swaps the project list for that project's hub brief + a file tree.
// Hub / root shells / home terminal bring the list back; browser tabs leave it alone.
const TREE_SKIP = new Set(['.git', '.DS_Store', 'node_modules', '__pycache__'])
const TREE_MAX = 200 // entries shown per folder
const PV_KEY = 'hub.pvCollapsed'
const loadPv = () => { try { return new Set(JSON.parse(localStorage.getItem(PV_KEY)) || []) } catch { return new Set() } }
const savePv = set => { try { localStorage.setItem(PV_KEY, JSON.stringify([...set])) } catch {} }
const expandedDirs = new Map() // project dir -> Set of expanded relative paths (survives re-renders)
let sidebarKey = null // 'list' | 'proj:<dir>' — what #projlist currently shows
let lastSections = [] // last list-projects result, so we can redraw the list without another IPC
let pvRefresh = null // re-reads brief + tree of the current project view in place
let termEl = null // fixed Terminal row; its target follows the focused project
let focusedProject = null // { name, dir } of the project whose tab is in the focused pane

function syncSidebar() {
  const t = tabs.get(paneTab[focusedPane])
  hubBtn.classList.toggle('on', paneTab[focusedPane] === hubId)
  if (t && t.kind !== 'term') return // browser and file tabs leave the sidebar as it is
  const key = t?.project ? 'proj:' + t.cwd : 'list'
  focusedProject = t?.project ? { name: t.project, dir: t.cwd } : null
  // the switcher follows the focused tab's folder (project, its shells, a group shell); the hub leaves it alone
  const ctx = t && !t.pinned && t.cwd && CTXS.find(c => under(t.cwd, c.dir))
  const moved = !!ctx && ctx.dir !== currentCtx()?.dir
  if (moved) selectCtx(ctx)
  if (key === sidebarKey && !moved) {
    if (chatView && chatView.shown !== focusedChat()) chatView.paint()
    return
  }
  sidebarKey = key
  chatView = null
  hideUndo()
  if (termEl) termEl.title = focusedProject
    ? 'Open a plain terminal in ' + focusedProject.name
    : 'Open a plain terminal in your home directory'
  if (t?.project) {
    renderProjectView(t.project, t.cwd)
  } else { pvRefresh = null; renderProjects(lastSections) }
}

const esc = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))
const inlineMd = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>')

// tiny markdown renderer — briefs only use headings, bold labels, bullets and code spans
function renderBrief(container, name) {
  container.innerHTML = ''
  let md
  try { md = fs.readFileSync(briefPath(name), 'utf8') } catch {
    container.innerHTML = `<div class="bnone">${tr('No brief yet. Ask the Hub to create one.')}</div>`
    return
  }
  for (const raw of md.split('\n')) {
    const line = raw.trimEnd()
    if (!line.trim() || /^# /.test(line)) continue // title is already the header
    const el = document.createElement('div')
    const indent = line.match(/^\s*/)[0].length
    const body = line.trim()
    if (/^#{2,} /.test(body)) { el.className = 'bh'; el.textContent = body.replace(/^#+ /, '') }
    else if (/^[-*] /.test(body)) { el.className = 'bli'; el.innerHTML = inlineMd(body.slice(2)); el.style.marginLeft = Math.floor(indent / 2) * 10 + 'px' }
    else { el.className = 'bp'; el.innerHTML = inlineMd(body) }
    container.appendChild(el)
  }
}

function listDir(abs) {
  try {
    return fs.readdirSync(abs, { withFileTypes: true })
      .filter(d => !TREE_SKIP.has(d.name))
      .sort((a, b) => (b.isDirectory() - a.isDirectory()) || a.name.localeCompare(b.name))
  } catch { return [] }
}

function renderDirInto(container, rootDir, abs, depth) {
  const exp = expandedDirs.get(rootDir)
  const entries = listDir(abs)
  for (const d of entries.slice(0, TREE_MAX)) {
    const full = path.join(abs, d.name)
    const rel = path.relative(rootDir, full)
    const row = document.createElement('div')
    row.className = 'tnode' + (d.isDirectory() ? ' dir' : '')
    row.style.paddingLeft = (14 + depth * 12) + 'px'
    row.title = d.isDirectory() ? rel : `${rel} — click to open`
    const ic = document.createElement('span')
    ic.className = 'tic'
    ic.innerHTML = d.isDirectory() ? lucide('chevron-right') : ''
    const nm = document.createElement('span')
    nm.className = 'name'
    nm.textContent = d.name
    row.append(ic, nm)
    if (d.isDirectory()) { // hover icon: open the folder in Finder
      const b = Object.assign(document.createElement('span'), { className: 'tact', innerHTML: lucide('folder-open', 12), title: tr('Open in Finder') })
      b.onclick = e => { e.stopPropagation(); electronShell.openPath(full) }
      row.append(b)
    }
    container.appendChild(row)
    row.oncontextmenu = e => { e.preventDefault(); electronShell.showItemInFolder(full) }
    if (d.isDirectory()) {
      let kids = null
      const setOpen = open => {
        row.classList.toggle('open', open)
        if (open && !kids) {
          kids = document.createElement('div')
          kids.className = 'tkids'
          row.after(kids)
          renderDirInto(kids, rootDir, full, depth + 1)
        } else if (!open && kids) { kids.remove(); kids = null }
      }
      if (exp.has(rel)) setOpen(true)
      row.onclick = () => { exp.has(rel) ? exp.delete(rel) : exp.add(rel); setOpen(exp.has(rel)) }
    } else {
      row.onclick = () => openFileTab(full)
    }
  }
  if (entries.length > TREE_MAX) {
    const more = document.createElement('div')
    more.className = 'tmore'
    more.style.paddingLeft = (14 + depth * 12) + 'px'
    more.textContent = `+${entries.length - TREE_MAX} more`
    container.appendChild(more)
  }
}

function renderTree(container, dir) {
  container.innerHTML = ''
  if (!expandedDirs.has(dir)) expandedDirs.set(dir, new Set())
  renderDirInto(container, dir, dir, 0)
  if (!container.childElementCount) container.innerHTML = `<div class="bnone">${tr('Empty folder')}</div>`
}

function renderProjectView(name, dir) {
  projlist.innerHTML = ''
  const collapsed = loadPv()
  const row = document.createElement('div')
  row.className = 'pvrow'
  const head = document.createElement('span')
  head.className = 'pvhead'
  head.textContent = name
  head.title = `${dir} — right-click to reveal in Finder`
  head.oncontextmenu = e => { e.preventDefault(); electronShell.showItemInFolder(dir) }
  // run button: click runs the brief's **Run:** command in a shell tab; unset or right-click → edit it inline
  let run
  const rb = document.createElement('span')
  rb.innerHTML = lucide('play', 13)
  const paintRun = () => { // re-read on refresh too, so an agent's edit to the brief shows up
    run = briefRun(name)
    rb.className = 'runbtn' + (run ? ' set' : '')
    rb.title = run ? tr('Run: {cmd}\nRight-click to change', { cmd: run }) : tr('Set a run command')
  }
  paintRun()
  const edit = () => {
    if (row.nextSibling?.classList?.contains('newproj')) return row.nextSibling.focus()
    const inp = Object.assign(document.createElement('input'), { className: 'newproj', placeholder: tr('Run command, e.g. npm run dev'), spellcheck: false, value: run || '' })
    inp.onblur = () => inp.remove()
    inp.onkeydown = e => {
      e.stopPropagation()
      if (e.key === 'Escape') return inp.blur()
      if (e.key !== 'Enter') return
      setBriefRun(name, dir, inp.value.trim())
      inp.blur()
      pvRefresh()
    }
    row.after(inp)
    inp.focus()
    inp.select()
  }
  rb.onclick = () => run ? runProject(name, dir, run) : edit()
  rb.oncontextmenu = e => { e.preventDefault(); edit() }
  row.append(head, rb)
  projlist.appendChild(row)

  const section = (key, label, fill) => {
    const h = document.createElement('div')
    h.className = 'roothead'
    const chev = document.createElement('span')
    chev.className = 'chev'
    chev.innerHTML = lucide('chevron-down')
    const lbl = document.createElement('span')
    lbl.className = 'name'
    lbl.textContent = label
    h.append(chev, lbl)
    const body = document.createElement('div')
    body.className = 'rootbody ' + key
    projlist.append(h, body)
    const setOpen = open => { h.classList.toggle('collapsed', !open); body.hidden = !open }
    setOpen(!collapsed.has(key))
    h.onclick = () => {
      const s = loadPv()
      const nowOpen = s.has(key)
      nowOpen ? s.delete(key) : s.add(key)
      savePv(s)
      setOpen(nowOpen)
    }
    fill(body)
    return body
  }
  const chatsBody = section('chats', tr('Chats'), () => {})
  chatView = makeChatView(chatsBody, name, dir)
  chatsBody.previousSibling.append(
    chatAction('folder-plus', tr('New group'), () => { chatsBody.hidden = false; chatsBody.previousSibling.classList.remove('collapsed'); chatView.nameGroup() }),
    chatAction('message-square-plus', tr('New chat'), () => openTab(name, dir, { group: name })))
  chatView.load()
  const briefBody = section('brief', tr('Brief'), b => renderBrief(b, name))
  const treeBody = section('files', tr('Files'), b => renderTree(b, dir))
  pvRefresh = () => { paintRun(); chatView?.load(); renderBrief(briefBody, name); renderTree(treeBody, dir) }
}

// ---------- first-run setup screen: folders, CLI, notifications → config.json, then a reload ----------
function showSetup() {
  const ov = document.createElement('div')
  ov.id = 'tlov'
  const panel = document.createElement('div')
  panel.className = 'tlpanel setup'
  panel.innerHTML = `<h1>${tr('Welcome to PWR-ADE')}</h1>
    <p>${tr('Pick the folders that hold your projects. Each folder inside them shows up as a project. Give each one a name for the sidebar.')}</p>
    <div class="sgroups"></div>
    <button class="sadd">${tr('+ Add another folder')}</button>
    <h2>${tr('Agent CLI')}</h2>
    <div class="sclis">${Object.entries(HARNESSES).map(([k, h], i) => `<label><input type="radio" name="cli" value="${k}" ${i ? '' : 'checked'}> ${h.name}</label>`).join('')}</div>
    <h2>${tr('Notifications')}</h2>
    <label class="schk"><input type="checkbox" class="shooks" checked> ${tr('Notify me when a Claude Code session needs me')}<br><small>${tr('Adds two hooks to ~/.claude/settings.json (a backup is kept). Needs jq:')} <code>brew install jq</code></small></label>
    <p class="snote"></p>
    <div class="serr"></div>
    <button class="sgo">${tr('Start')}</button>`
  const list = panel.querySelector('.sgroups')
  const hubNote = panel.querySelector('.snote')
  const paintHub = () => {
    const first = list.querySelector('.sgroup')?.dataset.path
    hubNote.textContent = first ? tr('The Hub keeps its briefs and logs in {dir}', { dir: first.replace(os.homedir(), '~') + '/_hub' }) : ''
  }
  const addRow = title => {
    const row = document.createElement('div')
    row.className = 'sgroup'
    row.innerHTML = `<input class="stitle" placeholder="${tr('Name')}" spellcheck="false"><span class="spath">${tr('No folder picked')}</span><button class="spick">${tr('Choose…')}</button><span class="sx" title="${tr('Remove')}">✕</span>`
    row.querySelector('.stitle').value = title
    row.querySelector('.spick').onclick = async () => {
      const dir = await ipcRenderer.invoke('pick-folder')
      if (!dir) return
      row.dataset.path = dir
      row.querySelector('.spath').textContent = dir.replace(os.homedir(), '~')
      if (!row.querySelector('.stitle').value.trim()) row.querySelector('.stitle').value = path.basename(dir)
      paintHub()
    }
    row.querySelector('.sx').onclick = () => { if (list.children.length > 1) { row.remove(); paintHub() } }
    list.appendChild(row)
  }
  addRow('Projects')
  panel.querySelector('.sadd').onclick = () => addRow('')
  panel.querySelector('.sgo').onclick = async () => {
    const groups = [...list.children].filter(r => r.dataset.path).map(r => ({ title: r.querySelector('.stitle').value, path: r.dataset.path }))
    const res = await ipcRenderer.invoke('finish-setup', {
      groups, harness: panel.querySelector('input[name=cli]:checked').value, hooks: panel.querySelector('.shooks').checked
    })
    if (res.error) return (panel.querySelector('.serr').textContent = tr(res.error))
    if (res.warning) alert(res.warning)
    location.reload()
  }
  ov.append(panel)
  document.body.append(ov)
}

async function init() {
  if (await ipcRenderer.invoke('needs-setup')) return showSetup()
  const cfg = await ipcRenderer.invoke('app-config')
  HUB = cfg.hub
  BRIEFS = cfg.briefDirs
  CTXS = cfg.contexts
  PINNED = cfg.pinned
  harness = cfg.harness
  document.title = APP_NAME
  hubBtn.innerHTML = lucide(HUB_ICON, 16) + `<span>${tr('Hub')}</span>`
  hubBtn.onclick = () => openHub()
  // folder switcher: one segment per group; only changes what the list shows
  const railEl = document.getElementById('rail')
  railThumb = Object.assign(document.createElement('div'), { className: 'railthumb' })
  railEl.appendChild(railThumb)
  for (const hub of CTXS) {
    const el = document.createElement('div')
    el.className = 'railbtn'
    el.innerHTML = lucide(ctxIcon(hub), 15)
    el.title = hub.title
    el.onclick = () => showCtx(hub)
    railEl.appendChild(el)
    railBtns.push({ hub, el })
  }
  selectCtx(currentCtx())

  // sidebar footer: "+ New" (terminal / browser) and the Claude/Crush pill
  const foot = document.getElementById('sidefoot')
  const newEl = document.createElement('span')
  newEl.className = 'footbtn new'
  newEl.innerHTML = lucide('plus', 13) + tr('New')
  newEl.title = tr('New terminal or browser tab')
  newEl.onclick = () => menuEl?.anchor === newEl ? closeMenu() : newMenu(newEl)
  appNameEl = Object.assign(document.createElement('div'), { className: 'appname' })
  document.getElementById('sidebar').appendChild(appNameEl)
  harnessRow = document.createElement('span')
  harnessRow.className = 'footbtn harness'
  harnessRow.onclick = () => menuEl?.anchor === harnessRow ? closeMenu() : harnessMenu(harnessRow)
  paintHarnessRow()
  const gearEl = document.createElement('span')
  gearEl.className = 'footbtn gear'
  gearEl.innerHTML = lucide('settings-2', 14)
  gearEl.title = tr('Settings')
  gearEl.onclick = () => menuEl?.anchor === gearEl ? closeMenu() : settingsMenu(gearEl)
  const keysEl = document.createElement('span')
  keysEl.className = 'footbtn gear'
  keysEl.innerHTML = lucide('key-round', 14)
  keysEl.title = tr('API keys')
  keysEl.onclick = showKeys
  foot.append(newEl, harnessRow, keysEl, gearEl)

  // toolbar: ⌘K search field + one capsule of tools
  const tabrow = document.getElementById('tabrow')
  const cmdEl = document.createElement('div')
  cmdEl.className = 'cmdfield'
  cmdEl.innerHTML = `${lucide('search', 13)}<span>${tr('Search projects')}</span><kbd>⌘K</kbd>`
  cmdEl.onclick = () => openPalette()
  const tools = document.createElement('div')
  tools.className = 'tools'
  const tool = (icon, title, onclick) => {
    const b = document.createElement('span')
    b.className = 'sbtn'
    b.innerHTML = lucide(icon, 14)
    b.title = title
    b.onclick = onclick
    tools.appendChild(b)
    return b
  }
  tool('calendar', tr('Calendar: hub *timeline.md files + brief **Deadline:** lines'), () => showTimeline())
  micEl = tool('mic', '', () => (call ? hangUp() : startCall().catch(callError)))
  setCallState()
  workEl = tool('briefcase', tr('Work mode: show only tabs and projects from the Work group'), () => {
    workMode = !workMode
    try { localStorage.setItem(WORK_KEY, workMode ? '1' : '0') } catch {}
    applyWorkMode()
  })
  tools.appendChild(splitBtn)
  tabrow.append(cmdEl, tools)
  applyLayout() // paints the split button

  await refreshProjects()

  openHub(true) // resumes the hub's latest conversation
  if (workMode) applyWorkMode()
}

async function refreshProjects() {
  lastSections = await ipcRenderer.invoke('list-projects')
  // pick up a harness changed outside the app (hand-edited config.json)
  const cfg = await ipcRenderer.invoke('app-config')
  focusList = cfg.focus
  HUB = cfg.hub
  BRIEFS = cfg.briefDirs
  CTXS = cfg.contexts // added/removed groups need a restart to get a switcher segment
  if (cfg.harness !== harness) { harness = cfg.harness; document.title = APP_NAME; paintHarnessRow() }
  // project view: re-read the brief + tree instead (the hub may have edited the brief)
  if (pvRefresh) pvRefresh()
  else { sidebarKey = 'list'; renderProjects(lastSections) }
}

// pick up config.json edits (and new/removed project folders) on refocus
window.addEventListener('focus', refreshProjects)

init()
