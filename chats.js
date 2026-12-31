// Claude Code's saved chats for a project folder, and the groups and done marks the sidebar keeps
// on top of them in chats.json:
//   { "<project dir>": { since, groups: [{ name, done }], chats: { "<session id>": { group, done, pos } } } }
// `done` is the time it was marked, false when reopened; `pos` the place it was dragged to in its group. Plain node (no electron) so test-chats.js can run it.
const fs = require('fs')
const os = require('os')
const path = require('path')

const STALE = 14 * 864e5 // chats this much older than the first look at a project start out done
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const TAIL = 64 * 1024
const TAIL_MAX = 1024 * 1024 // a long reply can push the last prompt this far from the end

// ---------- saved chats ----------
// ~/.claude/projects/<dir, non-alphanumerics as dashes>/<session id>.jsonl
const claudeDir = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')
function chatDir(dir) {
  try { dir = fs.realpathSync(dir) } catch {}
  return path.join(claudeDir(), 'projects', dir.replace(/[^a-zA-Z0-9]/g, '-'))
}

function readLines(file, start, length) {
  const buf = Buffer.alloc(length)
  const fd = fs.openSync(file, 'r')
  try { fs.readSync(fd, buf, 0, length, start) } finally { fs.closeSync(fd) }
  return buf.toString('utf8').split('\n')
}
const parse = line => { try { return JSON.parse(line) } catch { return null } } // cut or half-written line

// text of a message the user typed; null for tool results, slash commands and Claude Code's own notes
function promptText(o) {
  if (o.type !== 'user' || o.isMeta || o.isSidechain || o.isCompactSummary) return null
  const c = o.message?.content
  if (Array.isArray(c) && c.some(b => b.type === 'tool_result')) return null
  const text = (typeof c === 'string' ? c : Array.isArray(c) ? c.filter(b => b.type === 'text').map(b => b.text).join(' ') : '').trim()
  if (/^(<(command|local-command|bash|task-notification|system-reminder)|\[Request interrupted)/.test(text)) return null
  return text || (Array.isArray(c) && c.length ? '…' : null)
}

function readChat(file, size) {
  let custom, ai, when = 0, prompted = 0, headless = false
  for (let n = Math.min(TAIL, size); ; n = Math.min(n * 4, size, TAIL_MAX)) {
    custom = ai = null
    for (const line of readLines(file, size - n, n)) {
      const o = parse(line)
      if (!o) continue
      if (o.type === 'custom-title') custom = o.customTitle
      if (o.type === 'ai-title') ai = o.aiTitle
      if (o.entrypoint?.startsWith('sdk')) headless = true
      const at = Date.parse(o.timestamp) || 0
      if (o.type === 'user' || o.type === 'assistant') when = Math.max(when, at)
      if (promptText(o)) prompted = Math.max(prompted, at)
    }
    if (prompted || n >= Math.min(size, TAIL_MAX)) break
  }
  let title = custom || ai
  if (!title) for (const line of readLines(file, 0, Math.min(TAIL, size))) {
    const text = promptText(parse(line) || {})
    if (text) { title = text.replace(/\s+/g, ' ').slice(0, 80); break }
  }
  return title && when && !headless ? { title, when, prompted } : null // nothing was ever asked: not a chat
}

const cache = new Map() // file -> { key, chat }
// [{ id, title, when, prompted }], latest first; `when` = last message, `prompted` = last one the user sent
function listChats(dir) {
  const from = chatDir(dir), out = []
  let names = []
  try { names = fs.readdirSync(from) } catch {}
  for (const name of names) {
    const id = name.slice(0, -6), file = path.join(from, name)
    if (!name.endsWith('.jsonl') || !UUID.test(id)) continue
    try {
      const st = fs.statSync(file), key = st.size + ':' + st.mtimeMs
      if (cache.get(file)?.key !== key) cache.set(file, { key, chat: readChat(file, st.size) })
      const chat = cache.get(file).chat
      if (chat) out.push({ id, ...chat })
    } catch {}
  }
  return out.sort((a, b) => b.when - a.when)
}

// ---------- groups and done marks ----------
function readStore(file) {
  let text
  try { text = fs.readFileSync(file, 'utf8') } catch { return {} }
  try { return JSON.parse(text) } catch {
    fs.renameSync(file, file + '.bad') // keep a broken hand edit instead of writing over it
    return {}
  }
}
const isStored = (file, dir) => dir in readStore(file)
const loadProject = (file, dir) => readStore(file)[dir] || { since: Date.now(), groups: [], chats: {} }
function saveProject(file, dir, project) {
  const all = { ...readStore(file), [dir]: project }
  fs.writeFileSync(file + '.tmp', JSON.stringify(all, null, 2) + '\n')
  fs.renameSync(file + '.tmp', file)
}

const groupOf = (p, id) => p.groups.find(g => g.name === p.chats[id]?.group) || null
const entry = (p, id) => (p.chats[id] ??= {})
function isTicked(p, chat) {
  const done = p.chats[chat.id]?.done
  return done == null ? chat.when < p.since - STALE : !!done
}

// a message sent after something was marked done reopens it, and its group; true if that changed anything
function reopenActive(p, chats) {
  let changed = false
  for (const c of chats) {
    const g = groupOf(p, c.id), e = p.chats[c.id]
    if (g?.done && c.prompted > g.done) { g.done = false; entry(p, c.id).done = false; changed = true }
    else if (e?.done && c.prompted > e.done) { e.done = false; changed = true }
  }
  return changed
}

// chats never placed by hand come first, so a new one shows up on top
const placed = (p, chats) => chats.toSorted((a, b) => (p.chats[a.id]?.pos ?? -1) - (p.chats[b.id]?.pos ?? -1))

// what the sidebar shows: { open: [group], done: [group], loose, looseDone }, group = { name, chats, ticked }.
// A done group lists all its chats in `chats`; an open one keeps its finished ones apart in `ticked`.
function arrange(p, chats) {
  const groups = p.groups.map(g => {
    const mine = chats.filter(c => groupOf(p, c.id) === g)
    return { name: g.name, done: !!g.done, chats: g.done ? mine : placed(p, mine.filter(c => !isTicked(p, c))), ticked: g.done ? [] : mine.filter(c => isTicked(p, c)) }
  })
  const loose = chats.filter(c => !groupOf(p, c.id))
  return {
    open: groups.filter(g => !g.done), done: groups.filter(g => g.done),
    loose: placed(p, loose.filter(c => !isTicked(p, c))), looseDone: loose.filter(c => isTicked(p, c))
  }
}

// edits: each changes the project entry in place
function setChatDone(p, id, done) {
  const g = groupOf(p, id)
  if (!done && g?.done) g.done = false
  entry(p, id).done = done ? Date.now() : false
}
const setGroupDone = (p, name, done) => { p.groups.find(g => g.name === name).done = done ? Date.now() : false }
function moveChat(p, id, name) {
  const e = entry(p, id)
  if (e.group !== (name || undefined)) delete e.pos
  e.group = name || undefined
}
// moves a chat to a group and fixes that group's order to `ids`
function placeChat(p, id, name, ids) {
  moveChat(p, id, name)
  ids.forEach((x, i) => { entry(p, x).pos = i })
}
// puts a group right before another one, or last
function moveGroup(p, name, before = null) {
  const g = p.groups.find(x => x.name === name), rest = p.groups.filter(x => x !== g)
  const i = rest.findIndex(x => x.name === before)
  rest.splice(i < 0 ? rest.length : i, 0, g)
  p.groups = rest
}
// adds a group, or renames `old`; false if the name is empty or taken
function nameGroup(p, name, old = null) {
  name = name.trim()
  if (!name || (name !== old && p.groups.some(g => g.name === name))) return false
  if (old == null) { p.groups.push({ name, done: false }); return true }
  p.groups.find(g => g.name === old).name = name
  for (const e of Object.values(p.chats)) if (e.group === old) e.group = name
  return true
}
// its chats stay, ungrouped; those of a done group stay done
function removeGroup(p, name) {
  const g = p.groups.find(x => x.name === name)
  p.groups = p.groups.filter(x => x !== g)
  for (const e of Object.values(p.chats)) if (e.group === name) { delete e.group; delete e.pos; if (g.done) e.done ||= g.done }
}

module.exports = { UUID, chatDir, listChats, isStored, loadProject, saveProject, reopenActive, arrange, isTicked, groupOf, setChatDone, setGroupDone, moveChat, placeChat, moveGroup, nameGroup, removeGroup }
