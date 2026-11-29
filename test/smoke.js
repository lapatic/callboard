// Smoke test: starts Callboard as an MCP server in a temp folder and exercises every tool.
// Run with `npm test` or `node test/smoke.js`. Works on macOS, Linux, ChromeOS and Windows.
'use strict';
const { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'callboard-test-')), PORT = String(20000 + Math.floor(Math.random() * 20000));
const env = { ...process.env, HUB_DIR: path.join(DIR, 'hub'), HUB_PORT: PORT, HUB_NAME: 'Smoke test' };
const BIN = path.join(__dirname, '..', 'callboard.js');
let failed = 0;
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) failed++; };

function session() {
  const p = spawn(process.execPath, [BIN], { env }); let buf = '', n = 0; const wait = {};
  p.stdout.on('data', c => { buf += c; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); if (wait[m.id]) wait[m.id](m); } });
  p.stderr.on('data', () => {});
  const call = (method, params) => new Promise(r => { const id = ++n; wait[id] = r; p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
  const tool = async (name, args) => { const r = (await call('tools/call', { name, arguments: args })).result; return { err: !!r.isError, text: r.content[0].text }; };
  return { p, call, tool };
}
const U = `http://127.0.0.1:${PORT}/api/`;
const post = (p, b) => fetch(U + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });

(async () => {
  console.log(`node ${process.version} on ${process.platform}/${process.arch}`);
  const png = path.join(DIR, 'pixel.png');
  fs.writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
  const a = session(), b = session();
  const init = await a.call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } });
  check(init.result.serverInfo.name === 'callboard' && init.result.instructions.length > 500, 'initialize returns server info and instructions');
  const tools = (await a.call('tools/list')).result.tools.map(t => t.name);
  check(['hub_status', 'hub_access', 'hub_milestone', 'hub_decision', 'hub_request', 'hub_pending', 'hub_applied', 'hub_retire', 'hub_read', 'hub_reference', 'hub_wait'].every(t => tools.includes(t)), 'all tools listed');
  const st = (await a.tool('hub_status', { text: 'Testing' })).text;
  check(st.includes('CALLBOARD ACCESS') && st.includes(`http://localhost:${PORT}`), 'first hub_status starts the board and returns the access details');
  check((await a.tool('hub_access', {})).text.match(new RegExp(`Port: +${PORT} `)), 'hub_access returns the access details');
  check((await a.tool('hub_milestone', { kind: 'task', title: 'First result', image: png })).text.startsWith('TASK COMPLETED'), 'task completed with a local image');
  check((await a.tool('hub_milestone', { kind: 'milestone', title: 'File URL image', image: require('url').pathToFileURL(png).href })).text.startsWith('MILESTONE'), 'milestone with a file:// image');
  check((await a.tool('hub_milestone', { kind: 'update', title: 'Five-minute update' })).text.startsWith('UPDATE'), 'update');
  check(!(await a.tool('hub_decision', { title: 'Pick one', type: 'choice', options: [{ id: 'a', label: 'A', image: png }, { id: 'b', label: 'B' }], default: 'a' })).err, 'choice decision');
  check(!(await a.tool('hub_decision', { title: 'Allow it?', type: 'approve' })).err, 'approve decision');
  check((await a.tool('hub_decision', { title: 'Bad', type: 'choice', options: [{ id: 'a', label: 'A' }] })).err, 'one-option choice is rejected');
  check(!(await a.tool('hub_request', { title: 'Send a file', input: 'file' })).err, 'file request');
  check(!(await a.tool('hub_request', { title: 'Tell me something', input: 'text' })).err, 'text request');
  check(!(await a.tool('hub_reference', { tabs: { Parts: [{ name: 'Thing', tags: ['done'], text: 'Text', image: png }] } })).err, 'reference drawer');

  const s = await (await fetch(U + 'state')).json();
  const [fileReq, textReq] = ['Send a file', 'Tell me something'].map(t => s.decisions.find(d => d.title === t).id);
  const choice = s.decisions.find(d => d.title === 'Pick one').id;
  check((await fetch(`http://127.0.0.1:${PORT}${s.milestones[1].image}`)).status === 200, 'uploaded image is served');
  check((await fetch(`http://127.0.0.1:${PORT}/`)).status === 200, 'page is served');

  await b.call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke2', version: '1' } });
  const waited = b.tool('hub_wait', { seconds: 15 });
  setTimeout(() => post(`decision/${choice}/answer`, { answer: 'b', note: 'but bigger' }), 500);
  check((await waited).text.includes('but bigger'), 'second session shares the board; hub_wait sees the answer');

  check((await post(`decision/${textReq}/submit`, { text: '' })).status === 400, 'empty text submission is rejected');
  await post(`decision/${textReq}/submit`, { text: 'hello there' });
  await post(`decision/${fileReq}/submit`, { text: '', file: { name: 'pic.png', type: 'image/png', data: fs.readFileSync(png).toString('base64') } });
  await post('message', { text: 'a message' });
  const pend = (await a.tool('hub_pending', {})).text;
  const fileLine = (pend.match(/file: (.+) \(image\/png\)/) || [])[1];
  check(pend.includes('hello there') && fileLine && fs.existsSync(fileLine), 'pending shows the text response and a real local path for the upload');
  check(pend.includes('MESSAGE #'), 'pending shows unread messages');
  check(!(await a.tool('hub_applied', { ids: [choice, textReq, fileReq] })).err, 'mark applied');
  const msg = (await (await fetch(U + 'state')).json()).messages[0].id;
  check(!(await a.tool('hub_read', { id: msg, reply: 'ok' })).err, 'read a message');

  a.p.stdin.end(); await new Promise(r => setTimeout(r, 400));
  check((await b.tool('hub_pending', { show: 'all' })).text.includes('Pick one'), 'another session takes over when the host leaves');
  b.p.stdin.end();
  setTimeout(() => { try { fs.rmSync(DIR, { recursive: true, force: true }); } catch {} console.log(failed ? `${failed} FAILED` : 'all passed'); process.exit(failed ? 1 : 0); }, 400);
})().catch(e => { console.error(e); process.exit(1); });
