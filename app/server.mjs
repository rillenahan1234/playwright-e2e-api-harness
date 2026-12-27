import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

const files = new Map([
  ['/', 'index.html', 'text/html'],
  ['/dashboard.js', 'dashboard.js', 'text/javascript'],
  ['/style.css', 'style.css', 'text/css'],
].map(([path, file, type]) => [path, { type, body: readFileSync(new URL(file, import.meta.url)) }]));

const seed = [
  { id: 1048, title: 'Replace damaged shipment', owner: 'Maya Chen', status: 'Open', priority: 'High' },
  { id: 1047, title: 'Confirm warehouse pickup', owner: 'Noah Patel', status: 'In progress', priority: 'Normal' },
  { id: 1046, title: 'Update delivery address', owner: 'Maya Chen', status: 'Open', priority: 'Normal' },
  { id: 1045, title: 'Review duplicate charge', owner: 'Alex Kim', status: 'In progress', priority: 'High' },
  { id: 1044, title: 'Issue return label', owner: 'Alex Kim', status: 'Resolved', priority: 'Low' },
  { id: 1043, title: 'Confirm delivery window', owner: 'Noah Patel', status: 'Resolved', priority: 'Normal' },
];

const workspaces = new Map();
function freshWorkspace() {
  return { items: structuredClone(seed), nextId: seed[0].id + 1, failNext: false, receipts: new Map() };
}

const fields = {
  title: value => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 100,
  owner: value => ['Maya Chen', 'Noah Patel', 'Alex Kim'].includes(value),
  status: value => ['Open', 'In progress', 'Resolved'].includes(value),
  priority: value => ['Low', 'Normal', 'High'].includes(value),
};

async function readItem(req, partial) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw new Error('Expected application/json');
  }
  let raw = '';
  req.setEncoding('utf8');
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 8192) throw new Error('Body too large');
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error('Malformed JSON');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Object.keys(data).length) {
    throw new Error('Expected a non-empty object');
  }
  if (Object.keys(data).some(key => !Object.hasOwn(fields, key))) throw new Error('Unknown field');
  const item = {};
  for (const [key, validate] of Object.entries(fields)) {
    if (partial && !Object.hasOwn(data, key)) continue;
    if (!validate(data[key])) throw new Error('Invalid ' + key);
    item[key] = key === 'title' ? data[key].trim() : data[key];
  }
  return item;
}

async function handle(req, res) {
  const { pathname } = new URL(req.url, 'http://localhost');
  const { method } = req;
  res.setHeader('Cache-Control', 'no-store');
  function send(status, body) {
    if (body !== undefined) res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.writeHead(status);
    res.end(JSON.stringify(body));
  }

  if (method === 'GET' && files.has(pathname)) {
    const { type, body } = files.get(pathname);
    res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' });
    return res.end(body);
  }
  if (pathname === '/api/health' && method === 'GET') return send(200, { ok: true });

  const key = req.headers['x-workspace-id'] ?? 'demo';
  if (pathname === '/api/test/reset' && method === 'POST') {
    workspaces.delete(key);
    return send(204);
  }
  if (!workspaces.has(key)) workspaces.set(key, freshWorkspace());
  const state = workspaces.get(key);
  if (pathname === '/api/test/fail-next' && method === 'POST') {
    state.failNext = true;
    return send(204);
  }

  const match = /^\/api\/items(?:\/([1-9]\d*))?$/.exec(pathname);
  if (!match) return send(404, { error: 'Route not found' });
  const id = match[1] && Number(match[1]);
  const index = state.items.findIndex(item => item.id === id);
  if (id && index < 0) return send(404, { error: 'Ticket not found' });

  if (method === 'GET') {
    if (!id && state.failNext) {
      state.failNext = false;
      return send(500, { error: 'Injected list failure' });
    }
    return send(200, id ? state.items[index] : state.items);
  }
  if (method === 'DELETE' && id) {
    state.items.splice(index, 1);
    return send(204);
  }

  if ((method === 'POST' && !id) || (method === 'PATCH' && id)) {
    let data;
    try {
      data = await readItem(req, Boolean(id));
    } catch (error) {
      return send(400, { error: error.message });
    }
    if (id) {
      // A concurrent delete can change the index while the body is being read.
      const current = state.items.find(item => item.id === id);
      if (!current) return send(404, { error: 'Ticket not found' });
      Object.assign(current, data);
      return send(200, current);
    }

    const token = req.headers['idempotency-key'];
    const receipt = state.receipts.get(token);
    if (receipt) {
      if (receipt.payload !== JSON.stringify(data)) return send(409, { error: 'Key already used' });
      return send(200, receipt.created);
    }
    const created = { id: state.nextId++, ...data };
    state.items.unshift(created);
    if (token) state.receipts.set(token, { payload: JSON.stringify(data), created: { ...created } });
    return send(201, created);
  }
  return send(405, { error: 'Method not allowed' });
}

const port = Number(process.env.PORT ?? 4173);
createServer((req, res) => {
  handle(req, res).catch(error => {
    console.error(error);
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Unexpected server error' }));
  });
}).listen(port, '127.0.0.1', () => console.log('Relay listening on http://127.0.0.1:' + port));
