// Starter instruction files from templates/: AGENTS.md holds the text (Crush, Antigravity and others
// read it), CLAUDE.md just imports it for Claude Code. Never overwrites: a folder that already has
// either file is left alone. Plain node (no electron) so test-scaffold.js can run it.
const fs = require('fs')
const path = require('path')

const tpl = name => fs.readFileSync(path.join(__dirname, 'templates', name), 'utf8')
const fill = (text, vars) => text.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in vars ? vars[k] : m))
const projectSection = (hub, project) => fill(tpl('project.md'), { HUB: hub, PROJECT: project }).trim()

// writes AGENTS.md (+ CLAUDE.md importing it) into dir unless either exists; true if it wrote them
function writeAgents(dir, text) {
  if (['AGENTS.md', 'CLAUDE.md'].some(f => fs.existsSync(path.join(dir, f)))) return false
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), text)
  fs.writeFileSync(path.join(dir, 'CLAUDE.md'), '@AGENTS.md\n')
  return true
}

// the hub folder: created (with log/) if missing, and given the PM instructions
function scaffoldHub(hub, groups) {
  fs.mkdirSync(path.join(hub, 'log'), { recursive: true })
  return writeAgents(hub, fill(tpl('hub.md'), {
    GROUPS: groups.map(g => `- **${g.title}**: \`${g.dir}\``).join('\n'),
    PROJECT_SECTION: projectSection(hub, '<project>')
  }))
}

// a new project folder: points its sessions at their brief and the daily log
function scaffoldProject(dir, hub) {
  const name = path.basename(dir)
  return writeAgents(dir, `# ${name}\n\n${projectSection(hub, name)}\n`)
}

// Claude Code notification hooks (Notification / Stop -> hub-notify.sh) merged into a settings.json.
// Keeps every existing key and hook, adds each of ours once, backs the old file up to .bak.
// Throws if the file exists but isn't JSON, so a hand-written file is never clobbered.
function addNotifyHooks(settingsFile, script) {
  let cfg = {}
  const had = fs.existsSync(settingsFile)
  if (had) {
    try { cfg = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) } catch { throw new Error(`${settingsFile} isn't valid JSON`) }
  }
  cfg.hooks = cfg.hooks || {}
  let changed = false
  for (const [event, arg] of [['Notification', 'notification'], ['Stop', 'stop']]) {
    const list = cfg.hooks[event] = cfg.hooks[event] || []
    if (list.some(e => (e.hooks || []).some(h => String(h.command).includes(script)))) continue
    list.push({ hooks: [{ type: 'command', command: `"${script}" ${arg}`, timeout: 5, async: true }] })
    changed = true
  }
  if (!changed) return false
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true })
  if (had) fs.copyFileSync(settingsFile, settingsFile + '.bak')
  fs.writeFileSync(settingsFile, JSON.stringify(cfg, null, 2) + '\n')
  return true
}

module.exports = { scaffoldHub, scaffoldProject, addNotifyHooks }
