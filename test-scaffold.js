// Self-check for scaffold.js: node test-scaffold.js
const assert = require('assert')
const fs = require('fs')
const path = require('path')
const os = require('os')
const { scaffoldHub, scaffoldProject, addNotifyHooks } = require('./scaffold')

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwr-ade-'))
const hub = path.join(tmp, 'projects', '_hub')
const groups = [{ title: 'Projects', dir: path.join(tmp, 'projects') }]

// fresh hub: folder + log/ created, AGENTS.md filled in, CLAUDE.md imports it
assert.strictEqual(scaffoldHub(hub, groups), true)
const agents = fs.readFileSync(path.join(hub, 'AGENTS.md'), 'utf8')
assert.ok(fs.statSync(path.join(hub, 'log')).isDirectory())
assert.ok(agents.includes(groups[0].dir) && agents.includes(`${hub}/<project>.md`) && !agents.includes('{{'))
assert.strictEqual(fs.readFileSync(path.join(hub, 'CLAUDE.md'), 'utf8'), '@AGENTS.md\n')

// never overwrites: a second run, or a folder with only a CLAUDE.md, is left alone
assert.strictEqual(scaffoldHub(hub, groups), false)
const own = path.join(tmp, 'own'); fs.mkdirSync(own); fs.writeFileSync(path.join(own, 'CLAUDE.md'), 'mine')
assert.strictEqual(scaffoldProject(own, hub), false)
assert.ok(!fs.existsSync(path.join(own, 'AGENTS.md')))

// new project: points at its own brief and the hub log
const proj = path.join(tmp, 'projects', 'demo'); fs.mkdirSync(proj)
assert.strictEqual(scaffoldProject(proj, hub), true)
const pa = fs.readFileSync(path.join(proj, 'AGENTS.md'), 'utf8')
assert.ok(pa.startsWith('# demo') && pa.includes(`${hub}/demo.md`) && pa.includes('[demo]') && !pa.includes('{{'))

// notification hooks: merged into existing settings once, old file backed up, bad JSON refused
const settings = path.join(tmp, '.claude', 'settings.json')
assert.strictEqual(addNotifyHooks(settings, '/app/hub-notify.sh'), true) // no file yet: created
fs.writeFileSync(settings, JSON.stringify({ model: 'x', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'other' }] }] } }))
assert.strictEqual(addNotifyHooks(settings, '/app/hub-notify.sh'), true)
const merged = JSON.parse(fs.readFileSync(settings, 'utf8'))
assert.strictEqual(merged.model, 'x')
assert.strictEqual(merged.hooks.Stop.length, 2) // theirs kept, ours added
assert.ok(merged.hooks.Notification[0].hooks[0].command.includes('/app/hub-notify.sh'))
assert.ok(fs.existsSync(settings + '.bak'))
assert.strictEqual(addNotifyHooks(settings, '/app/hub-notify.sh'), false) // already there
fs.writeFileSync(settings, '{ not json')
assert.throws(() => addNotifyHooks(settings, '/app/hub-notify.sh'))
assert.strictEqual(fs.readFileSync(settings, 'utf8'), '{ not json')

fs.rmSync(tmp, { recursive: true })
console.log('ok: scaffold')
