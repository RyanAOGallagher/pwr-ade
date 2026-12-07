// Self-check for scaffold.js: node test-scaffold.js
const assert = require('assert')
const fs = require('fs')
const path = require('path')
const os = require('os')
const { scaffoldHub, scaffoldProject } = require('./scaffold')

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

fs.rmSync(tmp, { recursive: true })
console.log('ok: scaffold')
