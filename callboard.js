#!/usr/bin/env node
/*
==========================================================================================
 CALLBOARD: a live decision hub where one person directs Claude agents
 One file, an MCP server plus the web page. No dependencies. Needs Node 18 or newer.
==========================================================================================

 WHAT IT IS
   A small local web page the person keeps open while Claude agents work. Agents post to it
   through MCP tools, and the person steers from it:
     - a one-line live STATUS at the top (what the agent is doing right now)
     - MILESTONES on the left (what got finished, with a picture when there is one)
     - DECISIONS on the right (every choice the agent would otherwise make on its own)
     - a MESSAGE bar (the person tells the agents anything, at any time)
     - a REFERENCE drawer at the top left (☰). This is the project's living material: the
       facts, lists and parts built so far, in tabs the agent keeps up to date.
   Everything updates live (server-sent events). There is no reloading and no login.

 PHILOSOPHY
   1. The person is the director and the agent is the crew. Every specific choice of style,
      content or behaviour becomes a decision on the hub. The agent never settles one
      silently. The agent keeps working while it waits, using its own default, and changes
      course when the answer arrives.
   2. Make deciding cheap. Each decision is either multiple choice or approve/deny. The
      agent's suggested option is preselected, so one click accepts it. Show, don't
      describe: attach real screenshots or renders of each option, never mock-ups. Titles
      are short and options are a few words. An optional note lets the person answer
      "something else" or adjust a choice.
   3. Keep the person in the loop without making them ask. Update the status about once a
      minute and post a milestone every few minutes. Post decisions in a steady trickle,
      not in one large batch.
   4. Close every loop. Answered decisions sit in a "queued" state until the agent applies
      them and marks them "applied". Messages show "sent" until the agent reads them and
      replies. Decisions that no longer matter are retired with a reason, never left open.
   5. A note outranks its option. If the same thing is answered twice, the later answer wins.
   6. Learn the taste. When the person picks something other than the default, the agent
      shifts its future defaults that way.
   7. The reference drawer is the single source of truth. When the project changes, the
      agent rewrites the drawer, so the person never reads stale facts.

 STYLE (of the page)
   Quiet, dark, warm and dense, like a control room at night.
     - Colours: near-black background #0e0f11, panels #16181b and #1d2024, hairlines
       #2a2e33, warm off-white text #e6e3dc, grey secondary text #8b8f96, and one amber
       accent #d9a441. Green #5fa36a means approved or applied. Red #c4473a means denied
       or offline.
     - Type: system sans at 14px. Section labels are small, uppercase and letter-spaced
       (.14em). Titles are 15px and semibold.
     - Cards have 10px corners and 1px borders. Open decisions get a faint amber edge.
       Answered decisions fade to 72% and fold to a single line that shows the answer, the
       note and a queued/applied chip, with a "change" link to reopen them.
     - Motion is kept to a minimum: a pulsing amber dot next to the status, and an amber
       flash on anything new. Click an image to zoom it full screen. On a phone, the two
       columns become tabs.

 SET UP
   Add it to a project for Claude Code, in .mcp.json at the project root:
     { "mcpServers": { "callboard": { "command": "npx", "args": ["-y", "github:lapatic/callboard"] } } }
   or, with a downloaded copy:
     { "mcpServers": { "callboard": { "command": "node", "args": ["/path/to/callboard.js"] } } }
   Then open the URL that the hub_status tool prints (by default http://localhost:9562).
   See README.md for more.

 SETTINGS (environment variables, all optional)
   HUB_DIR   where data.json and images/ are kept   (default: <project>/.callboard)
   HUB_NAME  the name shown in the header           (default: the project folder's name)
   HUB_PORT  the first port to try                  (default: 9562; it moves up if another
                                                     project's hub already has that port)
   HUB_HOST  the address to listen on               (default: 127.0.0.1. Set 0.0.0.0 to
                                                     open it from a phone on your network.
                                                     There is no login, so only do this on
                                                     a network you trust.)
   Run  node callboard.js --serve  to keep the page up when no agent is running. Agent
   sessions find a hub that is already running and share it.

 HTTP API (the page uses it, and so can scripts)
   GET  /api/state, GET /api/events (SSE), GET /api/whoami
   POST /api/status {text}         POST /api/milestone {title, body, image}
   POST /api/decision {...}        POST /api/decision/:id/answer {answer, note}
   POST /api/decision/:id/applied  POST /api/decision/:id/retire {reason}
   POST /api/message {text}        POST /api/message/:id/read {reply}
   POST /api/reference {tabs, replace}
==========================================================================================
*/
'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');

const DIR = path.resolve(process.env.HUB_DIR || path.join(process.cwd(), '.callboard'));
const NAME = process.env.HUB_NAME || path.basename(process.cwd()) || 'Hub';
const PORT0 = +process.env.HUB_PORT || 9562;
const HOST = process.env.HUB_HOST || '127.0.0.1';
const DATA = path.join(DIR, 'data.json'), IMG = path.join(DIR, 'images');
const MAX_TITLE = 40, MAX_OPT = 64;          // words
const VERSION = '1.0.0';
const log = (...a) => process.stderr.write('[callboard] ' + a.join(' ') + '\n');   // stdout belongs to MCP
const words = s => String(s || '').trim().split(/\s+/).filter(Boolean).length;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// The page lives at the bottom of this file, between the PAGE markers.
const PAGE = (() => { const s = fs.readFileSync(__filename, 'utf8'); return s.slice(s.lastIndexOf('/*@@PAGE\n') + 9, s.lastIndexOf('PAGE@@*/')); })();

// ------------------------------------------------------------------ hub server
let db = null;
const clients = new Set();
function load() {
  try { return JSON.parse(fs.readFileSync(DATA, 'utf8')); }
  catch { return { status: { text: 'Starting up', at: Date.now() }, milestones: [], decisions: [], messages: [], reference: null, nextId: 1 }; }
}
function view() { return { ...db, name: NAME }; }
function broadcast() { const m = 'data: ' + JSON.stringify(view()) + '\n\n'; for (const c of clients) c.write(m); }
function save() { fs.writeFileSync(DATA + '.tmp', JSON.stringify(db, null, 1)); fs.renameSync(DATA + '.tmp', DATA); broadcast(); }
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.mp4': 'video/mp4', '.webm': 'video/webm' };
function send(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); }
function body(req) { return new Promise(r => { let b = ''; req.on('data', c => { b += c; if (b.length > 4e6) req.destroy(); }); req.on('end', () => { try { r(JSON.parse(b || '{}')); } catch { r(null); } }); }); }

function checkDecision(b) {
  if (!b.title || !String(b.title).trim()) return 'title is required';
  if (words(b.title) > MAX_TITLE) return `title is over ${MAX_TITLE} words; put the rest in detail`;
  if (b.type !== 'approve') {
    const o = b.options || [];
    if (o.length < 2) return 'a choice needs at least 2 options (use type "approve" for yes/no)';
    const ids = new Set();
    for (const x of o) {
      if (!x.id || !x.label) return 'every option needs an id and a label';
      if (ids.has(x.id)) return `duplicate option id "${x.id}"`; ids.add(x.id);
      if (x.id === 'other') return 'option id "other" is reserved';
      if (words(x.label) + words(x.desc) > MAX_OPT) return `option "${x.label}" is over ${MAX_OPT} words`;
    }
    if (b.default && !ids.has(b.default)) return `default "${b.default}" is not an option id`;
  }
  return null;
}

async function handle(req, res) {
  const p = new URL(req.url, 'http://x').pathname;
  if (req.method === 'GET') {
    if (p === '/api/whoami') return send(res, 200, { hub: 'callboard', dir: DIR, name: NAME, version: VERSION });
    if (p === '/api/state') return send(res, 200, view());
    if (p === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write('data: ' + JSON.stringify(view()) + '\n\n'); clients.add(res); req.on('close', () => clients.delete(res)); return;
    }
    if (p === '/' || p === '/index.html') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }); return res.end(PAGE); }
    if (p.startsWith('/images/')) {
      const f = path.normalize(path.join(IMG, decodeURIComponent(p.slice(8))));
      if (!f.startsWith(IMG + path.sep)) { res.writeHead(403); return res.end(); }
      return fs.readFile(f, (e, d) => {
        if (e) { res.writeHead(404); return res.end('not found'); }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'max-age=3600' }); res.end(d);
      });
    }
    res.writeHead(404); return res.end('not found');
  }
  if (req.method !== 'POST' || !p.startsWith('/api/')) { res.writeHead(405); return res.end(); }
  const b = await body(req); if (!b) return send(res, 400, { error: 'bad json' });
  const now = Date.now();
  if (p === '/api/status') { if (!b.text) return send(res, 400, { error: 'text is required' }); db.status = { text: String(b.text), at: now }; save(); return send(res, 200, db.status); }
  if (p === '/api/milestone') {
    if (!b.title) return send(res, 400, { error: 'title is required' });
    const m = { id: db.nextId++, title: String(b.title), body: b.body || '', image: b.image || null, at: now };
    db.milestones.unshift(m); save(); return send(res, 200, m);
  }
  if (p === '/api/message') {
    if (!b.text || !String(b.text).trim()) return send(res, 400, { error: 'empty' });
    const m = { id: db.nextId++, text: String(b.text).slice(0, 4000), at: now, read: false, reply: '' };
    db.messages.push(m); save(); return send(res, 200, m);
  }
  let mm = p.match(/^\/api\/message\/(\d+)\/read$/);
  if (mm) {
    const m = db.messages.find(x => x.id === +mm[1]); if (!m) return send(res, 404, { error: 'no such message' });
    m.read = true; if (b.reply) m.reply = String(b.reply); save(); return send(res, 200, m);
  }
  if (p === '/api/decision') {
    const err = checkDecision(b); if (err) return send(res, 400, { error: err });
    const type = b.type === 'approve' ? 'approve' : 'choice';
    const options = type === 'approve'
      ? [{ id: 'approve', label: 'Approve', desc: b.approveDesc || '' }, { id: 'deny', label: 'Deny', desc: b.denyDesc || '' }]
      : b.options.map(o => ({ id: String(o.id), label: String(o.label), desc: o.desc || '', image: o.image || null, audio: o.audio || null }));
    const d = { id: db.nextId++, title: String(b.title), detail: b.detail || '', image: b.image || null, audio: b.audio || null,
      category: b.category || 'general', type, options, default: type === 'approve' ? null : (b.default || options[0].id),
      answer: null, note: '', at: now, answeredAt: null, applied: false };
    db.decisions.unshift(d); save(); return send(res, 200, d);
  }
  let m = p.match(/^\/api\/decision\/(\d+)\/(answer|applied|retire)$/);
  if (m) {
    const d = db.decisions.find(x => x.id === +m[1]); if (!d) return send(res, 404, { error: 'no such decision' });
    if (m[2] === 'answer') {
      if (!d.options.some(o => o.id === b.answer) && b.answer !== 'other') return send(res, 400, { error: 'bad option' });
      d.answer = b.answer; d.note = String(b.note || ''); d.answeredAt = now; d.applied = false; d.superseded = false;
    } else if (m[2] === 'applied') {
      if (!d.answer) return send(res, 400, { error: 'not answered yet' });
      d.applied = true;
    } else { d.answer = 'superseded'; d.note = String(b.reason || ''); d.answeredAt = now; d.applied = true; d.superseded = true; }
    save(); return send(res, 200, d);
  }
  if (p === '/api/reference') {
    const tabs = b.tabs; if (!tabs || typeof tabs !== 'object' || Array.isArray(tabs)) return send(res, 400, { error: 'tabs must be an object of tab name -> list of items' });
    for (const [k, v] of Object.entries(tabs)) if (v !== null && !Array.isArray(v)) return send(res, 400, { error: `tab "${k}" must be a list (or null to remove it)` });
    const cur = b.replace || !db.reference ? {} : { ...db.reference.tabs };
    for (const [k, v] of Object.entries(tabs)) { if (v === null) delete cur[k]; else cur[k] = v; }
    db.reference = { tabs: cur, at: now }; save(); return send(res, 200, { tabs: Object.keys(cur) });
  }
  return send(res, 404, { error: 'not found' });
}

function serve(port) {
  return new Promise(ok => {
    if (!db) { fs.mkdirSync(IMG, { recursive: true }); db = load(); for (const k of ['milestones', 'decisions', 'messages']) db[k] = db[k] || []; }
    const srv = http.createServer((q, r) => handle(q, r).catch(e => { log(e.stack); try { send(r, 500, { error: String(e.message) }); } catch {} }));
    srv.once('error', () => ok(false));
    srv.listen(port, HOST, () => {
      log(`${NAME} hub on http://${HOST === '0.0.0.0' || HOST === '127.0.0.1' ? 'localhost' : HOST}:${port}  (data in ${DIR})`);
      setInterval(() => { for (const c of clients) c.write(': ping\n\n'); }, 20000).unref();
      ok(true);
    });
  });
}

// ------------------------------------------------------------------ finding or starting the hub
let BASE = null, OWN = false;
async function probe(port) {
  try { const r = await fetch(`http://127.0.0.1:${port}/api/whoami`, { signal: AbortSignal.timeout(800) }); const j = await r.json(); return j && j.hub === 'callboard' ? j : null; }
  catch { return null; }
}
async function ensureHub() {
  if (BASE) return BASE;
  for (let port = PORT0; port < PORT0 + 20; port++) {
    let who = await probe(port);
    if (!who && !OWN && await serve(port)) { OWN = true; return BASE = `http://localhost:${port}`; }
    if (!who) { await sleep(400); who = await probe(port); }          // another session may be starting it right now
    if (who && who.dir === DIR) return BASE = `http://localhost:${port}`;
  }
  throw new Error(`no free port between ${PORT0} and ${PORT0 + 19}`);
}
class HubError extends Error {}
async function api(p, b) {
  for (let i = 0; i < 2; i++) {
    const base = await ensureHub();
    let r;
    try { r = await fetch(base + '/api/' + p, b === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); }
    catch { BASE = null; continue; }                                 // the session that hosted it went away: take over
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new HubError(j.error || 'HTTP ' + r.status);
    return j;
  }
  throw new Error('hub unreachable');
}

// Local files given as image/audio are copied into the hub so the page can show them.
function asset(v) {
  if (!v) return null;
  v = String(v);
  if (/^(https?:|data:|\/images\/)/.test(v)) return v;
  const f = path.resolve(v.replace(/^file:\/\//, ''));
  if (!fs.existsSync(f)) throw new HubError(`file not found: ${v}`);
  const data = fs.readFileSync(f), ext = path.extname(f).toLowerCase();
  if (!MIME[ext]) throw new HubError(`unsupported file type: ${ext}`);
  const name = path.basename(f, ext).replace(/[^\w.-]+/g, '_').slice(0, 40) + '-' + crypto.createHash('sha1').update(data).digest('hex').slice(0, 8) + ext;
  fs.mkdirSync(IMG, { recursive: true }); fs.writeFileSync(path.join(IMG, name), data);
  return '/images/' + name;
}

// ------------------------------------------------------------------ MCP tools
const INSTRUCTIONS = `This server gives you a decision hub: a live web page where the person directs your work. They see your status, milestones and decisions, and they can message you. Work like a crew taking direction from a director.
- Call hub_status first. It starts the hub and returns the URL; give that URL to the person once.
- STATUS: about every minute while you work, hub_status with one plain sentence about what you are doing right now.
- MILESTONES: every few minutes, or whenever something is finished, hub_milestone with what changed and, when there is one, a real screenshot or render.
- DECISIONS: every specific choice of style, content or behaviour goes to the person as hub_decision. Do not settle it silently. Use type "choice" (2 to 5 options, your suggested pick as default, a real image per option when it is visual) or type "approve" (yes/no for a proposed feature or change). Keep titles short and options a few words. Post them in a steady trickle, not a large batch. Keep working on your default while you wait.
- Check hub_pending regularly, for example after each chunk of work. Apply each answered decision, then hub_applied it. A note on an answer outranks the option it came with; answer "other" means the note is the answer. If the same thing is answered twice, the later answer wins. Retire decisions that no longer matter with hub_retire.
- MESSAGES from the person are instructions. Act on them, then hub_read with a short reply.
- When the person picks something other than your default, lean that way in later defaults.
- Keep the reference drawer (hub_reference) current: the project's material, such as facts, parts, rules, lists and anything the person will want to look up. Rewrite it when things change.
- When you have nothing to do but wait for answers, call hub_wait.
- Write everything in plain, specific language.`;

const S = (props, req = []) => ({ type: 'object', properties: props, required: req, additionalProperties: false });
const media = { type: 'string', description: 'Image (or audio) as a local file path, an http(s) URL, or a /images/ path. Local files are copied into the hub.' };
const TOOLS = [
  { name: 'hub_status', description: 'Set the one-line live status at the top of the hub page (what you are doing right now). It also starts the hub if needed and returns its URL. Call it about once a minute while working.',
    inputSchema: S({ text: { type: 'string', description: 'One plain sentence.' } }, ['text']) },
  { name: 'hub_milestone', description: 'Post a milestone: something finished or a visible change, ideally with a real screenshot or render.',
    inputSchema: S({ title: { type: 'string' }, body: { type: 'string', description: 'What changed, briefly.' }, image: media }, ['title']) },
  { name: 'hub_decision', description: 'Ask the person to decide something. Use type "choice" (2 to 5 options, your pick as default) or type "approve" (yes/no). Returns the decision id. Do not block on it; keep working on your default and check hub_pending later.',
    inputSchema: S({
      title: { type: 'string', description: `The question, under ${MAX_TITLE} words.` },
      detail: { type: 'string', description: 'Optional context: what it affects and why you lean the way you do.' },
      category: { type: 'string', description: 'A short tag such as "visual", "audio", "copy", "feature", "behaviour".' },
      type: { type: 'string', enum: ['choice', 'approve'] },
      options: { type: 'array', description: 'For "choice". The label and desc together stay under 64 words.', items: S({ id: { type: 'string' }, label: { type: 'string' }, desc: { type: 'string' }, image: media, audio: media }, ['id', 'label']) },
      default: { type: 'string', description: 'For "choice": the option id you suggest. It is preselected.' },
      approveDesc: { type: 'string', description: 'For "approve": what approving does.' },
      denyDesc: { type: 'string', description: 'For "approve": what denying does.' },
      image: media, audio: media
    }, ['title', 'type']) },
  { name: 'hub_pending', description: 'What needs your attention: answered decisions not yet applied (oldest first, so later answers win), unread messages from the person, and the open count. Use show "open" or "all" to list other decisions.',
    inputSchema: S({ show: { type: 'string', enum: ['pending', 'open', 'all'] }, limit: { type: 'number' } }) },
  { name: 'hub_applied', description: 'Mark answered decisions as applied, once their answers are actually in the work.',
    inputSchema: S({ ids: { type: 'array', items: { type: 'number' } } }, ['ids']) },
  { name: 'hub_retire', description: 'Close a decision that no longer matters (it shows as "No longer needed" with your reason).',
    inputSchema: S({ id: { type: 'number' }, reason: { type: 'string' } }, ['id', 'reason']) },
  { name: 'hub_read', description: 'Mark a message from the person as read, with an optional short reply shown under it.',
    inputSchema: S({ id: { type: 'number' }, reply: { type: 'string' } }, ['id']) },
  { name: 'hub_reference', description: 'Update the reference drawer (the ☰ button at the top left), the project\'s living material, organised in tabs. Each tab is a list of items. Tabs you pass replace those tabs, a null tab removes it, and replace:true clears all others.',
    inputSchema: S({
      tabs: { type: 'object', description: 'Tab name -> list of items, or null to remove the tab.', additionalProperties: { type: ['array', 'null'], items: S({ name: { type: 'string' }, tags: { type: 'array', items: { type: 'string' }, description: 'The first tag is amber, the rest grey.' }, text: { type: 'string' }, facts: { type: 'array', items: { type: 'string' } }, image: media }, ['name']) } },
      replace: { type: 'boolean' }
    }, ['tabs']) },
  { name: 'hub_wait', description: 'Wait until the person answers a decision or sends a message (or the time runs out), then return what is pending. Use it when you are blocked or idle.',
    inputSchema: S({ seconds: { type: 'number', description: 'From 5 to 600. Default 120.' } }) }
];

const when = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
function pendingText(s, show = 'pending', limit = 50) {
  const out = [`Hub: ${BASE}`];
  const label = d => { if (d.superseded) return 'retired'; const o = d.options.find(o => o.id === d.answer); return d.answer ? (o ? o.label : 'other') : 'OPEN'; };
  let list;
  if (show === 'open') list = s.decisions.filter(d => !d.answer).sort((a, b) => a.id - b.id);
  else if (show === 'all') list = [...s.decisions].sort((a, b) => b.id - a.id);
  else list = s.decisions.filter(d => d.answer && !d.applied && !d.superseded).sort((a, b) => a.answeredAt - b.answeredAt);
  out.push(show === 'pending' ? `Answered, not yet applied: ${list.length}` : `${show} decisions: ${list.length}`);
  for (const d of list.slice(0, limit)) {
    out.push(`#${d.id} [${label(d)}${d.applied && !d.superseded ? ', applied' : ''}] ${d.title}`);
    if (show !== 'all' && d.answer && d.answer !== 'superseded') {
      if (d.type === 'choice') { const o = d.options.find(o => o.id === d.answer); if (o && o.desc) out.push(`    option: ${o.desc}`); }
      else { const o = d.options.find(o => o.id === d.answer); if (o && o.desc) out.push(`    meaning: ${o.desc}`); }
    }
    if (d.note) out.push(`    note: ${d.note}`);
    if (show === 'pending') out.push(`    answered ${when(d.answeredAt)}`);
  }
  if (list.length > limit) out.push(`...and ${list.length - limit} more`);
  out.push(`Open decisions: ${s.decisions.filter(d => !d.answer).length}`);
  const msgs = s.messages.filter(m => !m.read);
  for (const m of msgs) out.push(`MESSAGE #${m.id} (${when(m.at)}): ${m.text}`);
  if (!msgs.length) out.push('No unread messages.');
  return out.join('\n');
}

async function callTool(name, a) {
  a = a || {};
  switch (name) {
    case 'hub_status': await api('status', { text: a.text }); return `Status set. Hub page: ${BASE}`;
    case 'hub_milestone': { const m = await api('milestone', { title: a.title, body: a.body, image: asset(a.image) }); return `Milestone #${m.id} posted.`; }
    case 'hub_decision': {
      const b = { ...a, image: asset(a.image), audio: asset(a.audio) };
      if (Array.isArray(a.options)) b.options = a.options.map(o => ({ ...o, image: asset(o.image), audio: asset(o.audio) }));
      const d = await api('decision', b); const s = await api('state');
      return `Decision #${d.id} posted (${s.decisions.filter(x => !x.answer).length} open). Keep going with your default${d.default ? ` ("${d.default}")` : ''} until it is answered.`;
    }
    case 'hub_pending': return pendingText(await api('state'), a.show, a.limit || 50);
    case 'hub_applied': { const done = []; for (const id of a.ids || []) { await api(`decision/${id}/applied`, {}); done.push('#' + id); } return `Marked applied: ${done.join(', ') || 'none'}`; }
    case 'hub_retire': await api(`decision/${a.id}/retire`, { reason: a.reason }); return `Retired #${a.id}.`;
    case 'hub_read': await api(`message/${a.id}/read`, { reply: a.reply || '' }); return `Message #${a.id} marked read.`;
    case 'hub_reference': {
      const tabs = {};
      for (const [k, v] of Object.entries(a.tabs || {})) tabs[k] = v === null ? null : v.map(i => ({ ...i, image: asset(i.image) }));
      const r = await api('reference', { tabs, replace: !!a.replace }); return `Reference tabs now: ${r.tabs.join(', ') || '(none)'}`;
    }
    case 'hub_wait': {
      const secs = Math.min(600, Math.max(5, +a.seconds || 120)), start = Date.now();
      const seen = s => s.decisions.filter(d => d.answeredAt && !d.superseded).length + ':' + Math.max(0, ...s.decisions.map(d => d.answeredAt || 0)) + ':' + s.messages.filter(m => !m.read).map(m => m.id).join(',');
      const first = seen(await api('state'));
      while (Date.now() - start < secs * 1000) {
        await sleep(2000);
        const s = await api('state');
        if (seen(s) !== first) return 'Something new arrived.\n' + pendingText(s);
      }
      return `Nothing new in ${secs}s.\n` + pendingText(await api('state'));
    }
  }
  throw new HubError(`unknown tool ${name}`);
}

// ------------------------------------------------------------------ MCP over stdio (newline-delimited JSON-RPC)
function rpc(msg) { process.stdout.write(JSON.stringify(msg) + '\n'); }
async function onMessage(m) {
  if (m.id === undefined || m.id === null) return;                    // notifications need no reply
  const ok = result => rpc({ jsonrpc: '2.0', id: m.id, result }), fail = (code, message) => rpc({ jsonrpc: '2.0', id: m.id, error: { code, message } });
  switch (m.method) {
    case 'initialize': return ok({ protocolVersion: (m.params && m.params.protocolVersion) || '2025-06-18', capabilities: { tools: {} },
      serverInfo: { name: 'callboard', version: VERSION }, instructions: INSTRUCTIONS });
    case 'ping': return ok({});
    case 'tools/list': return ok({ tools: TOOLS });
    case 'tools/call': {
      const { name, arguments: args } = m.params || {};
      try { return ok({ content: [{ type: 'text', text: await callTool(name, args) }] }); }
      catch (e) { return ok({ content: [{ type: 'text', text: 'Error: ' + e.message }], isError: true }); }
    }
    case 'resources/list': return ok({ resources: [] });
    case 'prompts/list': return ok({ prompts: [] });
    default: return fail(-32601, 'method not found: ' + m.method);
  }
}

if (process.argv.includes('--serve')) {
  (async () => { if (!(await ensureHub()) || !OWN) log(`a hub for ${DIR} is already running at ${BASE}`); })();
} else {
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', c => {
    buf += c; let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      let m; try { m = JSON.parse(line); } catch { rpc({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }); continue; }
      onMessage(m).catch(e => log(e.stack));
    }
  });
  process.stdin.on('end', () => process.exit(0));
}

/*@@PAGE
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Hub</title>
<style>
:root { --bg:#0e0f11; --panel:#16181b; --panel2:#1d2024; --line:#2a2e33; --text:#e6e3dc; --soft:#cfccc4; --dim:#8b8f96; --accent:#d9a441; --edge:#4a3d22; --red:#c4473a; --green:#5fa36a; }
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; }
body { background: var(--bg); color: var(--text); font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif; display: flex; flex-direction: column; }
header { padding: 18px 24px; border-bottom: 1px solid var(--line); display: flex; align-items: center; gap: 16px; background: var(--panel); }
.brand { font-weight: 700; letter-spacing: .14em; font-size: 12px; color: var(--dim); text-transform: uppercase; white-space: nowrap; }
.now { flex: 1; display: flex; align-items: center; gap: 12px; min-width: 0; }
.pulse { width: 9px; height: 9px; border-radius: 50%; background: var(--accent); flex: none; animation: pulse 1.6s infinite; }
@keyframes pulse { 50% { opacity: .25; } }
.now-text { font-size: 17px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; }
.now-age, .conn { color: var(--dim); font-size: 12px; white-space: nowrap; }
.conn.off { color: var(--red); }
main { flex: 1; display: grid; grid-template-columns: minmax(280px, 2fr) 3fr; min-height: 0; }
section { overflow-y: auto; padding: 20px 24px 60px; }
section + section { border-left: 1px solid var(--line); }
h2 { margin: 0 0 14px; font-size: 12px; letter-spacing: .14em; text-transform: uppercase; color: var(--dim); font-weight: 600; display: flex; gap: 8px; align-items: center; }
.count { background: var(--accent); color: #111; border-radius: 10px; padding: 0 7px; font-size: 11px; letter-spacing: 0; }
.empty { color: var(--dim); font-style: italic; padding: 8px 0; }
.ms { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 14px 16px; margin-bottom: 12px; }
.ms h3 { margin: 0 0 4px; font-size: 15px; }
.ms time { color: var(--dim); font-size: 12px; }
.ms p { margin: 8px 0 0; white-space: pre-wrap; color: var(--soft); }
.ms img { width: 100%; border-radius: 6px; margin-top: 10px; display: block; cursor: zoom-in; }
.dec { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 16px; margin-bottom: 14px; }
.dec.open { border-color: var(--edge); box-shadow: 0 0 0 1px #4a3d2255; }
.dec-head { display: flex; gap: 10px; align-items: baseline; margin-bottom: 4px; }
.tag { font-size: 10px; text-transform: uppercase; letter-spacing: .12em; color: var(--accent); border: 1px solid var(--edge); border-radius: 4px; padding: 1px 6px; white-space: nowrap; }
.num { color: var(--dim); font-size: 12px; }
.dec h3 { margin: 0; font-size: 15px; font-weight: 600; }
.dec .detail { color: var(--dim); margin: 6px 0 0; white-space: pre-wrap; }
.dec .hero { width: 100%; max-width: 520px; border-radius: 6px; margin-top: 10px; display: block; cursor: zoom-in; }
.dec audio.hero { cursor: auto; }
.opts { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 10px; margin-top: 14px; }
.opt { background: var(--panel2); border: 2px solid transparent; border-radius: 8px; padding: 10px; cursor: pointer; text-align: left; color: inherit; font: inherit; position: relative; transition: border-color .12s; }
.opt:hover { border-color: #444a52; }
.opt.sel { border-color: var(--accent); }
.opt img { width: 100%; aspect-ratio: 16/10; object-fit: cover; border-radius: 5px; display: block; margin-bottom: 8px; background: #000; cursor: zoom-in; }
.opt audio { width: 100%; margin-bottom: 6px; display: block; }
.opt b { display: block; font-size: 14px; }
.opt span { color: var(--dim); font-size: 13px; display: block; margin-top: 2px; }
.pick { position: absolute; top: 6px; right: 6px; background: #000c; color: var(--accent); font-size: 10px; letter-spacing: .08em; text-transform: uppercase; padding: 2px 6px; border-radius: 4px; }
.opt.noimg .pick { position: static; display: inline-block; margin-bottom: 4px; }
.row { display: flex; gap: 8px; margin-top: 12px; align-items: center; flex-wrap: wrap; }
.row input { flex: 1; min-width: 160px; background: var(--panel2); border: 1px solid var(--line); color: var(--text); border-radius: 6px; padding: 8px 10px; font: inherit; }
.row input:focus { outline: none; border-color: var(--accent); }
button.go { background: var(--accent); color: #111; border: 0; border-radius: 6px; padding: 8px 16px; font: inherit; font-weight: 600; cursor: pointer; }
button.go:disabled { opacity: .5; }
.ap { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 14px; }
.ap .opt { text-align: center; }
.ap .yes:hover { border-color: var(--green); } .ap .no:hover { border-color: var(--red); }
.done { display: flex; gap: 10px; align-items: center; margin-top: 10px; color: var(--dim); font-size: 13px; flex-wrap: wrap; }
.done strong { color: var(--text); }
.chip { font-size: 11px; padding: 1px 7px; border-radius: 10px; background: var(--panel2); }
.chip.applied { color: var(--green); }
.dec.answered { opacity: .72; padding: 12px 16px; }
.dec.answered .opts, .dec.answered .ap, .dec.answered .row, .dec.answered .hero { display: none; }
.redo { background: none; border: 0; color: var(--accent); cursor: pointer; font: inherit; font-size: 12px; padding: 0; }
.dec.answered.reopen { opacity: 1; }
.dec.answered.reopen .opts, .dec.answered.reopen .ap { display: grid; }
.dec.answered.reopen .row, .dec.answered.reopen .hero { display: flex; }
.dec.answered.reopen .hero { display: block; }
.sub { margin: 26px 0 12px; }
.flash { animation: flash 1.2s; } @keyframes flash { from { background: #3a301a; } }
#zoom { position: fixed; inset: 0; background: #000e; display: none; align-items: center; justify-content: center; z-index: 9; cursor: zoom-out; }
#zoom img { max-width: 92vw; max-height: 92vh; border-radius: 6px; }
#tabs { display: none; }
#msgbar { display: flex; gap: 8px; padding: 10px 24px; border-bottom: 1px solid var(--line); background: var(--panel); align-items: flex-start; }
#msgbar textarea { flex: 1; resize: none; height: 38px; max-height: 140px; background: var(--panel2); border: 1px solid var(--line); color: var(--text); border-radius: 6px; padding: 8px 10px; font: inherit; }
#msgbar textarea:focus { outline: none; border-color: var(--accent); height: 80px; }
#msglog { padding: 0 24px; background: var(--panel); border-bottom: 1px solid var(--line); max-height: 120px; overflow-y: auto; font-size: 13px; }
#msglog:empty { display: none; }
.msg { padding: 6px 0; display: flex; gap: 10px; border-top: 1px solid var(--line); }
.msg:first-child { border-top: 0; }
.msg .t { color: var(--dim); white-space: nowrap; font-size: 12px; }
.msg .s { font-size: 11px; white-space: nowrap; color: var(--dim); }
.msg .s.read { color: var(--green); }
.msg .r { color: var(--accent); }
#refBtn { background: var(--panel2); border: 1px solid var(--line); color: var(--text); border-radius: 6px; padding: 6px 12px; font: inherit; font-size: 13px; cursor: pointer; white-space: nowrap; }
#refBtn:hover { border-color: var(--accent); }
#ref { position: fixed; top: 0; left: 0; bottom: 0; width: min(440px, 92vw); background: var(--panel); border-right: 1px solid var(--line); z-index: 8; transform: translateX(-102%); transition: transform .2s; display: flex; flex-direction: column; box-shadow: 8px 0 30px #0008; }
#ref.open { transform: none; }
#ref .wh { display: flex; align-items: center; justify-content: space-between; padding: 16px 18px 8px; }
#ref .wh b { letter-spacing: .14em; font-size: 12px; text-transform: uppercase; color: var(--dim); }
#ref .wh button { background: none; border: 0; color: var(--dim); font-size: 20px; cursor: pointer; }
#rtabs { display: flex; gap: 4px; padding: 0 14px 10px; border-bottom: 1px solid var(--line); flex-wrap: wrap; }
#rtabs button { background: none; border: 1px solid transparent; color: var(--dim); border-radius: 14px; padding: 4px 11px; font: inherit; font-size: 13px; cursor: pointer; }
#rtabs button.on { color: var(--text); border-color: var(--accent); }
#rlist { overflow-y: auto; padding: 12px 16px 40px; flex: 1; }
#rcount { color: var(--dim); font-size: 12px; padding: 0 18px 6px; }
.wi { background: var(--panel2); border-radius: 8px; padding: 10px 12px; margin-bottom: 8px; }
.wi h4 { margin: 0; font-size: 14px; display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; }
.wi .k { font-size: 10px; letter-spacing: .1em; text-transform: uppercase; color: var(--accent); border: 1px solid var(--edge); border-radius: 4px; padding: 0 5px; }
.wi .k.grey { color: var(--dim); border-color: var(--line); }
.wi p { margin: 5px 0 0; color: var(--soft); font-size: 13px; white-space: pre-wrap; }
.wi .f { color: var(--dim); font-size: 12px; margin-top: 4px; }
.wi img { width: 100%; border-radius: 6px; margin-top: 8px; display: block; cursor: zoom-in; }
@media (max-width: 800px) {
  header { flex-wrap: wrap; padding: 12px 16px; gap: 8px; } .now-text { font-size: 15px; white-space: normal; }
  #msgbar, #msglog { padding-left: 16px; padding-right: 16px; }
  #tabs { display: flex; border-bottom: 1px solid var(--line); background: var(--panel); }
  #tabs button { flex: 1; background: none; border: 0; color: var(--dim); font: inherit; font-weight: 600; padding: 12px; border-bottom: 2px solid transparent; }
  #tabs button.on { color: var(--text); border-bottom-color: var(--accent); }
  main { grid-template-columns: 1fr; } section { padding: 16px 16px 60px; } section + section { border-left: 0; }
  section:not(.on) { display: none; }
  .opts { grid-template-columns: 1fr 1fr; }
}
</style>
</head>
<body>
<header>
  <button id="refBtn" title="Reference">☰ Reference</button>
  <div class="brand" id="brand">Hub</div>
  <div class="now"><div class="pulse"></div><div class="now-text" id="nowText">…</div></div>
  <div class="now-age" id="nowAge"></div>
  <div class="conn" id="conn">connecting…</div>
</header>
<div id="msgbar"><textarea id="msgIn" placeholder="Tell Claude anything: notes, ideas, changes (Enter to send, Shift+Enter for a new line)"></textarea><button class="go" id="msgSend">Send</button></div>
<div id="msglog"></div>
<aside id="ref"><div class="wh"><b>Reference</b><button id="refClose" aria-label="Close">×</button></div>
  <div id="rtabs"></div><div id="rcount"></div><div id="rlist"><div class="empty">Loading…</div></div></aside>
<nav id="tabs"><button data-tab="decCol" class="on">Decisions <span id="tabCount"></span></button><button data-tab="msCol">Milestones <span id="msCount"></span></button></nav>
<main>
  <section id="msCol"><h2>Milestones</h2><div id="ms"></div></section>
  <section id="decCol" class="on">
    <h2>Decisions <span class="count" id="openCount">0</span></h2>
    <div id="open"></div>
    <h2 class="sub">Answered</h2>
    <div id="answered"></div>
  </section>
</main>
<div id="zoom"><img alt=""></div>
<script>
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ago = t => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? s + 's ago' : s < 3600 ? Math.floor(s / 60) + 'm ago' : Math.floor(s / 3600) + 'h ago'; };
const clock = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

let state = null, first = true;
const sel = {}, rendered = {}, els = {}, msSeen = new Set();

function render(s) {
  state = s;
  $('#brand').textContent = s.name || 'Hub';
  if ($('#nowText').textContent !== s.status.text) {
    $('#nowText').textContent = s.status.text;
    if (!first) { $('#nowText').classList.add('flash'); setTimeout(() => $('#nowText').classList.remove('flash'), 1200); }
  }
  const nOpen = s.decisions.filter(d => !d.answer).length;
  document.title = (nOpen ? '(' + nOpen + ') ' : '') + (s.name || 'Hub');
  tick();

  const msBox = $('#ms');
  if (!s.milestones.length) msBox.innerHTML = '<div class="empty">Nothing yet.</div>';
  else {
    if (msBox.querySelector('.empty')) msBox.innerHTML = '';
    [...s.milestones].reverse().forEach(m => {
      if (msSeen.has(m.id)) return; msSeen.add(m.id);
      const el = document.createElement('div'); el.className = 'ms' + (first ? '' : ' flash');
      el.innerHTML = '<h3>' + esc(m.title) + '</h3><time>' + clock(m.at) + '</time>' + (m.body ? '<p>' + esc(m.body) + '</p>' : '') + (m.image ? '<img data-zoom src="' + esc(m.image) + '" alt="">' : '');
      msBox.prepend(el);
    });
  }

  const openBox = $('#open'), ansBox = $('#answered');
  const open = s.decisions.filter(d => !d.answer).sort((a, b) => a.id - b.id);
  const answered = s.decisions.filter(d => d.answer).sort((a, b) => b.answeredAt - a.answeredAt);
  $('#openCount').textContent = open.length;
  $('#tabCount').textContent = open.length ? '(' + open.length + ')' : '';
  $('#msCount').textContent = s.milestones.length ? '(' + s.milestones.length + ')' : '';
  for (const d of s.decisions) {
    const sig = [d.answer, d.applied, d.note, d.title, d.detail, JSON.stringify(d.options)].join('|');
    const el = els[d.id];
    if (!el || rendered[d.id] !== sig) {
      const fresh = card(d);
      if (el) el.replaceWith(fresh); else if (!first) fresh.classList.add('flash');
      els[d.id] = fresh; rendered[d.id] = sig;
    }
  }
  open.forEach(d => openBox.appendChild(els[d.id]));
  answered.forEach(d => ansBox.appendChild(els[d.id]));
  openBox.querySelectorAll('.empty').forEach(e => e.remove());
  if (!open.length) openBox.insertAdjacentHTML('afterbegin', '<div class="empty">No open decisions.</div>');
  renderMessages(s);
  renderRef(s);
  first = false;
}

function card(d) {
  const el = document.createElement('div');
  el.id = 'd' + d.id; el.className = 'dec ' + (d.answer ? 'answered' : 'open');
  if (sel[d.id] === undefined) sel[d.id] = d.answer && d.answer !== 'other' && d.answer !== 'superseded' ? d.answer : d.default;
  const chosen = d.options.find(o => o.id === d.answer);
  let h = '<div class="dec-head"><span class="tag">' + esc(d.category) + '</span><h3>' + esc(d.title) + '</h3><span class="num">#' + d.id + '</span></div>';
  if (d.detail) h += '<p class="detail">' + esc(d.detail) + '</p>';
  if (d.image) h += '<img class="hero" data-zoom src="' + esc(d.image) + '" alt="">';
  if (d.audio) h += '<audio class="hero" controls preload="none" src="' + esc(d.audio) + '"></audio>';
  if (d.type === 'approve') {
    h += '<div class="ap">' + d.options.map(o => '<button class="opt ' + (o.id === 'approve' ? 'yes' : 'no') + '" data-ans="' + esc(o.id) + '"><b>' + (o.id === 'approve' ? '✓ Approve' : '✕ Deny') + '</b>' + (o.desc ? '<span>' + esc(o.desc) + '</span>' : '') + '</button>').join('') + '</div>';
    h += '<div class="row"><input placeholder="Optional note (sent with Approve or Deny)" data-note></div>';
  } else {
    h += '<div class="opts">' + d.options.map(o => '<button class="opt' + (sel[d.id] === o.id ? ' sel' : '') + (o.image ? '' : ' noimg') + '" data-opt="' + esc(o.id) + '">'
      + (o.id === d.default ? '<span class="pick">suggested</span>' : '')
      + (o.image ? '<img data-zoom src="' + esc(o.image) + '" alt="">' : '')
      + (o.audio ? '<audio controls preload="none" src="' + esc(o.audio) + '"></audio>' : '')
      + '<b>' + esc(o.label) + '</b>' + (o.desc ? '<span>' + esc(o.desc) + '</span>' : '') + '</button>').join('') + '</div>';
    h += '<div class="row"><input placeholder="Optional note, or describe something else" data-note><button class="go" data-submit>Submit</button></div>';
  }
  if (d.answer) {
    if (d.superseded) h += '<div class="done">→ <strong>No longer needed</strong>' + (d.note ? '<em>' + esc(d.note) + '</em>' : '') + '</div>';
    else {
      const lab = chosen ? (d.type === 'approve' ? (d.answer === 'approve' ? 'Approved' : 'Denied') : chosen.label) : 'Other';
      h += '<div class="done">→ <strong>' + esc(lab) + '</strong>' + (d.note ? '<em>“' + esc(d.note) + '”</em>' : '') + '<span class="chip ' + (d.applied ? 'applied' : '') + '">' + (d.applied ? 'applied' : 'queued') + '</span><button class="redo">change</button></div>';
    }
  }
  el.innerHTML = h;
  return el;
}

async function post(url, b) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  if (!r.ok) { let e = 'Could not send'; try { e = (await r.json()).error || e; } catch (x) {} alert(e); }
  return r.ok;
}
const answer = (id, ans, note) => post('/api/decision/' + id + '/answer', { answer: ans, note });

document.addEventListener('click', e => {
  const z = e.target.closest('[data-zoom]');
  if (z) { e.stopPropagation(); e.preventDefault(); $('#zoom img').src = z.src; $('#zoom').style.display = 'flex'; return; }
  if (e.target.closest('#zoom')) { $('#zoom').style.display = 'none'; return; }
  const c = e.target.closest('.dec'); if (!c || !state) return;
  const id = +c.id.slice(1), d = state.decisions.find(x => x.id === id); if (!d) return;
  const note = () => ((c.querySelector('[data-note]') || {}).value || '').trim();
  if (e.target.closest('.redo')) { c.classList.toggle('reopen'); return; }
  if (e.target.closest('audio')) return;
  const o = e.target.closest('[data-opt]');
  if (o) { sel[id] = o.dataset.opt; c.querySelectorAll('[data-opt]').forEach(b => b.classList.toggle('sel', b === o)); return; }
  const a = e.target.closest('[data-ans]');
  if (a) return answer(id, a.dataset.ans, note());
  if (e.target.closest('[data-submit]')) {
    const n = note(), picked = sel[id];
    // a note with nothing picked means "something else"
    answer(id, picked || (n ? 'other' : d.default), n);
  }
});
document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => {
  document.querySelectorAll('#tabs button').forEach(x => x.classList.toggle('on', x === b));
  document.querySelectorAll('main section').forEach(s => s.classList.toggle('on', s.id === b.dataset.tab));
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { $('#zoom').style.display = 'none'; $('#ref').classList.remove('open'); }
  if (e.key === 'Enter' && e.target.matches('[data-note]')) { const b = e.target.closest('.dec').querySelector('[data-submit]'); if (b) b.click(); }
});

function renderMessages(s) {
  const ms = (s.messages || []).slice(-6).reverse();
  $('#msglog').innerHTML = ms.map(m => '<div class="msg"><span class="t">' + clock(m.at) + '</span><span style="flex:1">' + esc(m.text) + (m.reply ? '<div class="r">↳ ' + esc(m.reply) + '</div>' : '') + '</span><span class="s ' + (m.read ? 'read' : '') + '">' + (m.read ? 'seen ✓' : 'sent') + '</span></div>').join('');
}
async function sendMsg() {
  const t = $('#msgIn').value.trim(); if (!t) return;
  $('#msgSend').disabled = true;
  const ok = await post('/api/message', { text: t });
  $('#msgSend').disabled = false;
  if (ok) $('#msgIn').value = '';
}
$('#msgSend').onclick = sendMsg;
$('#msgIn').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMsg(); } });

let rtab = null, refSig = '';
try { rtab = localStorage.getItem('hub-rtab'); } catch (x) {}
$('#refBtn').onclick = () => $('#ref').classList.toggle('open');
$('#refClose').onclick = () => $('#ref').classList.remove('open');
$('#rtabs').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  rtab = b.dataset.t; try { localStorage.setItem('hub-rtab', rtab); } catch (x) {}
  refSig = ''; renderRef(state);
});
function renderRef(s) {
  const r = s && s.reference, tabs = r ? Object.keys(r.tabs) : [];
  if (!tabs.length) { $('#rtabs').innerHTML = ''; $('#rcount').textContent = ''; $('#rlist').innerHTML = '<div class="empty">Nothing here yet. Claude fills this in as the project takes shape.</div>'; refSig = ''; return; }
  if (!tabs.includes(rtab)) rtab = tabs[0];
  const sig = rtab + JSON.stringify(r); if (sig === refSig) return; refSig = sig;
  $('#rtabs').innerHTML = tabs.map(t => '<button data-t="' + esc(t) + '" class="' + (t === rtab ? 'on' : '') + '">' + esc(t) + '</button>').join('');
  const items = r.tabs[rtab] || [];
  $('#rcount').textContent = items.length + ' ' + rtab.toLowerCase() + ' · updated ' + clock(r.at);
  const tag = (t, grey) => '<span class="k' + (grey ? ' grey' : '') + '">' + esc(t) + '</span>';
  $('#rlist').innerHTML = items.map(i => '<div class="wi"><h4>' + esc(i.name) + ' ' + (i.tags || []).map((t, n) => tag(t, n > 0)).join(' ') + '</h4>'
    + (i.text ? '<p>' + esc(i.text) + '</p>' : '') + (i.facts || []).map(f => '<div class="f">' + esc(f) + '</div>').join('')
    + (i.image ? '<img data-zoom src="' + esc(i.image) + '" alt="">' : '') + '</div>').join('') || '<div class="empty">Nothing yet.</div>';
}

function tick() { if (state) $('#nowAge').textContent = 'updated ' + ago(state.status.at); }
setInterval(tick, 1000);

function connect() {
  const es = new EventSource('/api/events');
  es.onopen = () => { $('#conn').textContent = 'live'; $('#conn').classList.remove('off'); };
  es.onmessage = e => render(JSON.parse(e.data));
  es.onerror = () => { $('#conn').textContent = 'reconnecting…'; $('#conn').classList.add('off'); };
}
connect();
</script>
</body>
</html>
PAGE@@*/
