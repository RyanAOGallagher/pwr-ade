// Self-check for chats.js: reading Claude Code's saved chats, and the groups/done rules: node test-chats.js
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'chats-')))
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude')
const C = require('./chats')
const DAY = 864e5, now = Date.now()
const uid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const user = (text, at, extra) => ({ type: 'user', message: { content: text }, timestamp: new Date(at).toISOString(), entrypoint: 'cli', ...extra })
const reply = at => ({ type: 'assistant', message: { content: [] }, timestamp: new Date(at).toISOString() })

const dir = path.join(tmp, 'my_app')
fs.mkdirSync(dir)
const saved = C.chatDir(dir)
assert.ok(saved.endsWith('-my-app'))
assert.deepStrictEqual(C.listChats(dir), []) // no chats yet
fs.mkdirSync(saved, { recursive: true })
const write = (n, rows) => fs.writeFileSync(path.join(saved, uid(n) + '.jsonl'), rows.map(r => JSON.stringify(r)).join('\n') + '\n')

// titles: the user's own name, else Claude's, else the first prompt
write(1, [user('hi', now - 5000), { type: 'custom-title', customTitle: 'Mine' }, { type: 'ai-title', aiTitle: 'Theirs' }, reply(now - 4000)])
write(2, [user('hi', now - 3 * DAY), { type: 'ai-title', aiTitle: 'Theirs' }, reply(now - 3 * DAY + 9)])
write(3, [user('<command-name>/clear</command-name>', now - 41 * DAY), user('fix\n the bug', now - 40 * DAY)])
// not chats: nothing asked, a headless run, a stray file
write(4, [{ type: 'mode' }])
write(5, [user('run', now, { entrypoint: 'sdk-cli' })])
fs.writeFileSync(path.join(saved, 'notes.jsonl'), '{}')
// a long tool run after the last prompt
write(6, [user('go', now - 2 * DAY), { type: 'user', message: { content: [{ type: 'tool_result', content: 'x'.repeat(300000) }] }, timestamp: new Date(now - DAY).toISOString() }, { type: 'ai-title', aiTitle: 'Long' }])
let list = C.listChats(dir)
assert.deepStrictEqual(list.map(c => c.title), ['Mine', 'Long', 'Theirs', 'fix the bug'])
assert.strictEqual(list[1].prompted, now - 2 * DAY)
assert.strictEqual(list[1].when, now - DAY)

// first look: chats untouched for two weeks start out done
const file = path.join(tmp, 'chats.json')
let p = C.loadProject(file, dir)
const titles = cs => cs.map(c => c.title)
let v = C.arrange(p, list)
assert.deepStrictEqual([titles(v.loose), titles(v.looseDone)], [['Mine', 'Long', 'Theirs'], ['fix the bug']])

// groups: unique names, chats ticked inside an open group stay in it
assert.ok(C.nameGroup(p, ' Bugs '))
assert.ok(!C.nameGroup(p, 'Bugs') && !C.nameGroup(p, ' '))
for (const n of [1, 2, 3]) C.moveChat(p, uid(n), 'Bugs')
C.setChatDone(p, uid(2), true)
v = C.arrange(p, list)
assert.deepStrictEqual([titles(v.open[0].chats), titles(v.open[0].ticked), titles(v.loose)], [['Mine'], ['Theirs', 'fix the bug'], ['Long']])

// ticking every chat doesn't finish the group
C.setChatDone(p, uid(1), true)
assert.strictEqual(C.arrange(p, list).open[0].name, 'Bugs')

// a done group keeps its chats; reopening one of them reopens the group, the others keep their ticks
C.setGroupDone(p, 'Bugs', true)
assert.strictEqual(C.arrange(p, list).done[0].chats.length, 3)
C.setChatDone(p, uid(1), false)
v = C.arrange(p, list)
assert.deepStrictEqual([v.done.length, titles(v.open[0].chats), v.open[0].ticked.length], [0, ['Mine'], 2])

// a new message reopens the chat and its group; anything older doesn't
C.setGroupDone(p, 'Bugs', true)
assert.ok(!C.reopenActive(p, list))
const later = list.map(c => c.id === uid(2) ? { ...c, prompted: Date.now() + 1000 } : c)
assert.ok(C.reopenActive(p, later))
assert.deepStrictEqual(titles(C.arrange(p, later).open[0].chats), ['Mine', 'Theirs'])
assert.ok(!C.reopenActive(p, later)) // settled

// rename keeps members; removing a done group leaves its chats done
assert.ok(C.nameGroup(p, 'Fixes', 'Bugs'))
assert.strictEqual(C.arrange(p, list).open[0].chats.length, 2)
C.setGroupDone(p, 'Fixes', true)
C.removeGroup(p, 'Fixes')
v = C.arrange(p, list)
assert.deepStrictEqual([titles(v.loose), v.looseDone.length], [['Long'], 3])

// order by hand: groups, and chats within one; a chat not placed yet goes on top
p = C.loadProject(file, '/order')
for (const n of ['A', 'B', 'C']) C.nameGroup(p, n)
const names = () => C.arrange(p, list).open.map(g => g.name).join('')
C.moveGroup(p, 'C', 'A')
assert.strictEqual(names(), 'CAB')
C.moveGroup(p, 'C')
assert.strictEqual(names(), 'ABC')
const inA = () => titles(C.arrange(p, list).open[0].chats)
C.moveChat(p, uid(1), 'A')
C.placeChat(p, uid(2), 'A', [uid(2), uid(1)])
assert.deepStrictEqual(inA(), ['Theirs', 'Mine'])
C.moveChat(p, uid(6), 'A')
assert.deepStrictEqual(inA(), ['Long', 'Theirs', 'Mine'])
C.placeChat(p, uid(6), null, [uid(6)])
C.removeGroup(p, 'A') // back to latest first
C.moveChat(p, uid(6), 'B')
C.moveChat(p, uid(6), null)
assert.deepStrictEqual(titles(C.arrange(p, list).loose), ['Mine', 'Long', 'Theirs'])
p = C.loadProject(file, dir)

// store: other projects survive a save, a broken file is kept aside
C.saveProject(file, '/other', { since: 1, groups: [], chats: {} })
C.saveProject(file, dir, p)
assert.strictEqual(C.loadProject(file, '/other').since, 1)
assert.deepStrictEqual(C.loadProject(file, dir), JSON.parse(JSON.stringify(p)))
fs.writeFileSync(file, '{ nope')
assert.deepStrictEqual(C.loadProject(file, dir).groups, [])
assert.strictEqual(fs.readFileSync(file + '.bad', 'utf8'), '{ nope')

fs.rmSync(tmp, { recursive: true })
console.log('ok: chats')
