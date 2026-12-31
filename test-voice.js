// node test-voice.js — checks speakable() (renderer.js) and the Stop-hook reply relay (hub-notify.sh)
const assert = require('assert')
const fs = require('fs'), http = require('http'), { execFile } = require('child_process')
const src = fs.readFileSync(__dirname + '/renderer.js', 'utf8').match(/function speakable[\s\S]*?\n}\n/)[0]
const speakable = new Function(src + 'return speakable')()
assert.equal(speakable('## Done\n- fixed **the** `main.js` bug, see [docs](http://x)\n```js\nx()\n```'), 'Done fixed the main.js bug, see docs (code omitted)')
const long = speakable('Hi there. '.repeat(400))
assert(long.length < 3100 && long.endsWith('The rest is on screen.'), long.slice(-60))

const server = http.createServer((req, res) => {
  let b = ''; req.on('data', c => b += c); req.on('end', () => {
    assert.deepEqual(JSON.parse(b), { tab: '7', event: 'stop', message: '', reply: 'All done.', session: 'abc' })
    res.end(); server.close(); console.log('ok')
  })
}).listen(0, '127.0.0.1', () => {
  execFile(__dirname + '/hub-notify.sh', ['stop'], {
    env: { ...process.env, CLAUDE_HUB_TAB: '7', CLAUDE_HUB_PORT: String(server.address().port) },
  }).stdin.end(JSON.stringify({ hook_event_name: 'Stop', last_assistant_message: 'All done.', session_id: 'abc' }))
})
