// Self-check for main.js loadConfig() -> the one hub folder + the switcher's browse contexts.
// Runs the real function source with a stubbed config file: node test-hubs.js
const assert = require('assert')
const fs = require('fs')
const path = require('path')
const os = require('os')

const src = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8')
const from = src.indexOf('function loadConfig()')
const body = src.slice(from, src.indexOf('\n}', from) + 2)
assert.ok(from > 0 && body.includes('return { groups'), 'loadConfig not found in main.js')

const expandHome = p => (p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p)
const DEFAULT_CONFIG = { harness: 'claude', groups: [{ title: 'Projects', path: '~/Desktop/projects' }] }
const load = text => new Function('fs', 'path', 'os', 'CONFIG_FILE', 'DEFAULT_CONFIG', 'expandHome',
  body + '\nreturn loadConfig()')({ readFileSync: () => text }, path, os, 'config.json', DEFAULT_CONFIG, expandHome)
const H = p => path.join(os.homedir(), p)

// one hub: `hub` if set, else <first group>/_hub
let cfg = load(JSON.stringify({ groups: [
  { title: 'Projects', path: '~/Desktop/projects' },
  { title: 'Work', path: '~/Desktop/work' }] }))
assert.strictEqual(cfg.hub, H('Desktop/projects/_hub'))
assert.strictEqual(load(JSON.stringify({ hub: '~/old/_hub', groups: [{ title: 'P', path: '~/p' }] })).hub, H('old/_hub'))

// switcher contexts: one folder to browse per group
assert.deepStrictEqual(cfg.contexts, [
  { title: 'Projects', group: 'Projects', dir: H('Desktop/projects') },
  { title: 'Work', group: 'Work', dir: H('Desktop/work') }])

// briefs are looked up in the hub first, then each group's _hub
assert.deepStrictEqual(cfg.briefDirs, [H('Desktop/projects/_hub'), H('Desktop/work/_hub')])

// pinned folders: listed by folder name, and their own briefs/timelines are read last
const pin = load(JSON.stringify({ groups: [{ title: 'P', path: '~/p' }], pinned: ['~/Desktop/life', 3, ''] }))
assert.deepStrictEqual(pin.pinned, [{ name: 'life', dir: H('Desktop/life') }])
assert.strictEqual(pin.briefDirs[pin.briefDirs.length - 1], H('Desktop/life'))
assert.deepStrictEqual(cfg.pinned, [])

// unreadable config still yields a usable hub
assert.ok(load('not json').hub)

// harness selection: claude (default), crush, antigravity (with agy alias)
assert.strictEqual(load(JSON.stringify({ harness: 'antigravity' })).harness, 'antigravity')
assert.strictEqual(load(JSON.stringify({ harness: 'agy' })).harness, 'antigravity')
assert.strictEqual(load(JSON.stringify({ harness: 'crush' })).harness, 'crush')
assert.strictEqual(load(JSON.stringify({ harness: 'unknown' })).harness, 'claude')

// and the real config.json, if there is one yet: one hub with its CLAUDE.md in place
const file = path.join(__dirname, 'config.json')
if (!fs.existsSync(file)) return console.log('ok: hubs (no config.json yet)')
const real = load(fs.readFileSync(file, 'utf8'))
assert.ok(fs.existsSync(path.join(real.hub, 'CLAUDE.md')), `no CLAUDE.md in ${real.hub}`)
console.log('ok: hub ->', real.hub, '| browse:', real.contexts.map(c => c.title).join(', '))
