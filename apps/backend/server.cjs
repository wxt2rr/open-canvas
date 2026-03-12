const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');

const PORT = 8000;
const DATA_DIR = path.join(__dirname, 'data');
const WEB_DIR = path.join(__dirname, '..', 'web');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const assets = new Map();

function sendJSON(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => { data += chunk; });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

function docPath(id) { return path.join(DATA_DIR, `${id}.json`); }
function opsPath(id) { return path.join(DATA_DIR, `${id}.ops.jsonl`); }

function ensureDoc(id) {
  const p = docPath(id);
  if (!fs.existsSync(p)) {
    fs.writeFileSync(p, JSON.stringify({ id, revision: 0, pages: [{ id: 'page-1' }], nodes: {}, styles: {}, assets: {} }, null, 2));
  }
  if (!fs.existsSync(opsPath(id))) fs.writeFileSync(opsPath(id), '');
}

const AGENT_PORT = parseInt(process.env.AGENT_PORT || '8010', 10)
async function callAgentPy(payload) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const req = http.request({ hostname: 'localhost', port: AGENT_PORT, path: '/run', method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, (res) => {
      let data = '';
      res.on('data', d => data += d);
      res.on('end', () => {
        if (res.statusCode !== 200) {
          return reject(new Error('Agent HTTP ' + res.statusCode));
        }
        if (!data) return reject(new Error('Empty agent response'));
        try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

const server = http.createServer(async (req, res) => {
  const parsed = url.parse(req.url, true);
  const pathname = parsed.pathname || '/';
  const start = Date.now();

  if (req.method === 'GET' && (pathname === '/' || pathname.startsWith('/apps/web') || pathname.startsWith('/packages/'))) {
    const filePath = pathname === '/' ? path.join(WEB_DIR, 'index.html') : path.resolve(__dirname, '..', '.' + pathname);
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) { res.writeHead(404); res.end('Not found'); return; }
    const content = fs.readFileSync(filePath);
    const ext = path.extname(filePath);
    const type = ext === '.html' ? 'text/html' : ext === '.js' ? 'text/javascript' : ext === '.json' ? 'application/json' : 'text/plain';
    res.writeHead(200, { 'Content-Type': type });
    res.end(content);
    return;
  }
  if (req.method === 'GET') {
    const maybeWeb = path.join(WEB_DIR, pathname.replace(/^\//, ''));
    if (fs.existsSync(maybeWeb) && fs.statSync(maybeWeb).isFile()) {
      const ext = path.extname(maybeWeb);
      const type = ext === '.html' ? 'text/html' : ext === '.js' ? 'text/javascript' : ext === '.css' ? 'text/css' : 'text/plain';
      const content = fs.readFileSync(maybeWeb);
      res.writeHead(200, { 'Content-Type': type });
      res.end(content);
      return;
    }
  }

  if (req.method === 'POST' && pathname === '/assets/upload') {
    try {
      const body = await readBody(req);
      const assetId = 'asset-' + Math.random().toString(36).slice(2, 8);
      assets.set(assetId, { dataUrl: body.dataUrl, mime: body.mime || 'image/png' });
      sendJSON(res, 200, { assetId });
    } catch (e) { sendJSON(res, 400, { error: e.message }); }
    return;
  }
  if (req.method === 'GET' && pathname === '/assets/list') {
    sendJSON(res, 200, { assets: Array.from(assets.keys()) });
    return;
  }
  if (req.method === 'GET' && pathname.startsWith('/assets/')) {
    const assetId = pathname.split('/').pop();
    const a = assets.get(assetId);
    if (!a) { res.writeHead(404); res.end('Not found'); return; }
    const data = a.dataUrl;
    if (typeof data === 'string' && data.startsWith('data:')) {
      const comma = data.indexOf(',');
      const base64 = data.slice(comma + 1);
      const buf = Buffer.from(base64, 'base64');
      res.writeHead(200, { 'Content-Type': a.mime, 'Cache-Control': 'no-cache' });
      res.end(buf);
      return;
    }
    res.writeHead(200, { 'Content-Type': a.mime });
    res.end(a.buffer || Buffer.from(''));
    return;
  }

  if (pathname.startsWith('/documents/')) {
    const id = pathname.split('/')[2];
    ensureDoc(id);
    if (req.method === 'GET' && pathname === `/documents/${id}`) {
      const doc = JSON.parse(fs.readFileSync(docPath(id), 'utf-8'));
      sendJSON(res, 200, doc);
      return;
    }
    if (req.method === 'GET' && pathname === `/documents/${id}/ops`) {
      const since = parseInt(parsed.query.since || '0', 10);
      const lines = fs.readFileSync(opsPath(id), 'utf-8').split('\n').filter(Boolean);
      const ops = lines.map(l => JSON.parse(l)).filter(o => (o.revision || 0) > since);
      sendJSON(res, 200, { operations: ops });
      return;
    }
    if (req.method === 'POST' && pathname === `/documents/${id}/ops`) {
      try {
        const body = await readBody(req);
        const doc = JSON.parse(fs.readFileSync(docPath(id), 'utf-8'));
        const rev = doc.revision + 1;
        const op = { ...body, revision: rev, author: body.author || 'user', ts: new Date().toISOString(), op_id: body.op_id || ('op-' + Math.random().toString(36).slice(2, 8)) };
        fs.appendFileSync(opsPath(id), JSON.stringify(op) + '\n');
        doc.revision = rev;
        fs.writeFileSync(docPath(id), JSON.stringify(doc, null, 2));
        sendJSON(res, 200, { ok: true, revision: rev, operation: op });
      } catch (e) { sendJSON(res, 400, { error: e.message }); }
      return;
    }
  }

  if (req.method === 'POST' && pathname === '/agents/run') {
    try {
      const body = await readBody(req);
      let agentResp = null;
      try {
        agentResp = await callAgentPy(body);
      } catch (e) {
        const prompt = (body.prompt || '').toLowerCase();
        const ops = [];
        const assetsList = [];
        if (prompt.includes('图') || prompt.includes('image')) {
          const dataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHCQLxX2eJ6QAAAABJRU5ErkJggg==';
          const aid = 'asset-' + Math.random().toString(36).slice(2, 8);
          assetsList.push({ id: aid, dataUrl, mime: 'image/png' });
          ops.push({ type: 'place_asset', payload: { id: aid, x: 300, y: 240, width: 256, height: 256, nodeId: 'node-' + Math.random().toString(36).slice(2, 8) }, author: 'agent' });
        }
        if (prompt.includes('布局') || prompt.includes('layout')) {
          ops.push({ type: 'add_node', payload: { node: { id: 'node-' + Math.random().toString(36).slice(2, 8), type: 'Rect', transform: { x: 200, y: 150 }, size: { width: 360, height: 200 }, style: { fill: '#cce5ff' } } }, author: 'agent' });
          ops.push({ type: 'add_node', payload: { node: { id: 'node-' + Math.random().toString(36).slice(2, 8), type: 'Rect', transform: { x: 600, y: 150 }, size: { width: 360, height: 200 }, style: { fill: '#ffe5cc' } } }, author: 'agent' });
        }
        if (!ops.length) {
          ops.push({ type: 'add_node', payload: { node: { id: 'node-' + Math.random().toString(36).slice(2, 8), type: 'Text', transform: { x: 400, y: 120 }, text: 'AI 已理解你的意图', style: { fontSize: 28, fill: '#222' } } }, author: 'agent' });
        }
        agentResp = { operations: ops, assets: assetsList, explanation: 'Python Agent 不可用，使用后端占位逻辑' };
      }
      const assetMap = {};
      (agentResp.assets || []).forEach(a => {
        const id = 'asset-' + Math.random().toString(36).slice(2, 8);
        assets.set(id, { dataUrl: a.dataUrl, mime: a.mime || 'image/png' });
        assetMap[a.id || id] = id;
      });
      const operations = (agentResp.operations || []).map(op => {
        if (op.type === 'place_asset') {
          const mapped = assetMap[op.payload.id] || op.payload.id;
          return { ...op, author: 'agent', payload: { ...op.payload, id: mapped } };
        }
        if (op.type === 'replace_asset') {
          const mapped = assetMap[op.payload.id] || op.payload.id;
          return { ...op, author: 'agent', payload: { ...op.payload, id: mapped } };
        }
        return { ...op, author: 'agent' };
      });
      sendJSON(res, 200, { operations, explanation: agentResp.explanation || '' });
      metrics.agent_calls++;
      metrics.agent_last_ms = Date.now() - start;
    } catch (e) { sendJSON(res, 500, { error: e.message }); }
    return;
  }

  if (req.method === 'GET' && pathname === '/health') {
    sendJSON(res, 200, { ok: true, metrics });
    return;
  }

  res.writeHead(404); res.end('Not Found');
});

server.listen(PORT, () => {
  console.log('Backend listening on http://localhost:' + PORT);
});

const metrics = { agent_calls: 0, agent_last_ms: 0 };
