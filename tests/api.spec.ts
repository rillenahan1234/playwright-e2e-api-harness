import { test, expect } from '../fixtures/appFixture.js';

const ticket = {
  title: 'Trace missing parcel',
  owner: 'Alex Kim',
  priority: 'High',
  status: 'Open',
};

test('a separate workspace cannot read a new ticket or consume its injected failure', async ({ request, playwright, baseURL }) => {
  const created = await request.post('/api/items', { data: ticket });
  expect(created.status()).toBe(201);
  const path = '/api/items/' + (await created.json()).id;
  expect((await request.get(path)).status()).toBe(200);
  expect((await request.post('/api/test/fail-next')).status()).toBe(204);
  const other = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { 'x-workspace-id': crypto.randomUUID() } });
  try {
    expect((await other.get(path)).status()).toBe(404);
    expect((await other.get('/api/items')).status()).toBe(200);
    const failure = await request.get('/api/items');
    expect(failure.status()).toBe(500);
    expect(await failure.json()).toEqual({ error: 'Injected list failure' });
    expect((await request.get('/api/items')).status()).toBe(200);
  } finally {
    await other.post('/api/test/reset');
    await other.dispose();
  }
});

test('health and every seeded ticket match the public contract', async ({ request }) => {
  const health = await request.get('/api/health');
  expect(health.status()).toBe(200);
  expect(await health.json()).toEqual({ ok: true });

  const list = await request.get('/api/items');
  expect(list.status()).toBe(200);
  expect(list.headers()['content-type']).toMatch(/^application\/json/);
  const items = await list.json();
  expect(items).toHaveLength(6);
  const ids = new Set<number>();
  for (const item of items) {
    expect(item).toEqual({
      id: expect.any(Number),
      title: expect.any(String),
      owner: expect.stringMatching(/^(Maya Chen|Noah Patel|Alex Kim)$/),
      priority: expect.stringMatching(/^(Low|Normal|High)$/),
      status: expect.stringMatching(/^(Open|In progress|Resolved)$/),
    });
    expect(Number.isSafeInteger(item.id)).toBe(true);
    expect(item.id).toBeGreaterThan(0);
    expect(item.title.trim().length).toBeGreaterThan(0);
    expect(item.title.length).toBeLessThanOrEqual(100);
    ids.add(item.id);
  }
  expect(ids.size).toBe(items.length);
});

test('create, patch and delete preserve untouched fields and return the right status codes', async ({ request }) => {
  const created = await request.post('/api/items', { data: { ...ticket, title: '  ' + ticket.title + '  ' } });
  expect(created.status()).toBe(201);
  const expected = { ...ticket, id: 1049 };
  expect(await created.json()).toEqual(expected);
  const path = '/api/items/1049';
  const update = { status: 'In progress' };
  const patched = await request.patch(path, { data: update });
  expect(patched.status()).toBe(200);
  expect(await patched.json()).toEqual({ ...expected, ...update });
  const read = await request.get(path);
  expect(read.status()).toBe(200);
  expect(await read.json()).toEqual({ ...expected, ...update });
  expect(await (await request.get('/api/items')).json()).toContainEqual({ ...expected, ...update });

  const deleted = await request.delete(path);
  expect(deleted.status()).toBe(204);
  expect(await deleted.text()).toBe('');
  for (const method of ['GET', 'PATCH', 'DELETE']) {
    const missing = await request.fetch(path, { method });
    expect(missing.status()).toBe(404);
    expect(await missing.json()).toEqual({ error: 'Ticket not found' });
  }
  expect(await (await request.get('/api/items')).json()).toHaveLength(6);
});

test('concurrent identical creates commit once and conflicting key reuse returns 409', async ({ request }) => {
  const headers = { 'Idempotency-Key': 'order-420' };
  const responses = await Promise.all([
    request.post('/api/items', { headers, data: ticket }),
    request.post('/api/items', { headers, data: ticket }),
  ]);
  expect(responses.map(response => response.status()).sort()).toEqual([200, 201]);
  for (const response of responses) expect(await response.json()).toEqual({ ...ticket, id: 1049 });

  const conflict = await request.post('/api/items', { headers, data: { ...ticket, priority: 'Low' } });
  expect(conflict.status()).toBe(409);
  expect(await conflict.json()).toEqual({ error: 'Key already used' });
  expect(await (await request.get('/api/items')).json()).toHaveLength(7);
});

const badCreates = [
  ['missing owner', { title: 'Incomplete' }, 'Invalid owner'],
  ['blank title', { ...ticket, title: '  ' }, 'Invalid title'],
  ['overlong title', { ...ticket, title: 'x'.repeat(101) }, 'Invalid title'],
  ['wrong type', { ...ticket, title: 27 }, 'Invalid title'],
  ['unknown priority', { ...ticket, priority: 'Urgent' }, 'Invalid priority'],
  ['unknown status', { ...ticket, status: 'Closed' }, 'Invalid status'],
  ['client-supplied ID', { ...ticket, id: 1048 }, 'Unknown field'],
  ['array body', [ticket], 'Expected a non-empty object'],
] as const;

for (const [description, data, error] of badCreates) {
  test('POST rejects ' + description + ' without inserting a row', async ({ request }) => {
    const response = await request.post('/api/items', { data });
    expect(response.status()).toBe(400);
    expect(await response.json()).toEqual({ error });
    expect(await (await request.get('/api/items')).json()).toHaveLength(6);
  });
}

test('malformed JSON returns 400 and leaves the server usable', async ({ request }) => {
  const response = await request.post('/api/items', {
    // Send raw bytes so the request client cannot quote the invalid JSON as a string.
    headers: { 'Content-Type': 'application/json' }, data: Buffer.from('{"title":'),
  });
  expect(response.status()).toBe(400);
  expect(await response.json()).toEqual({ error: 'Malformed JSON' });
  expect((await request.get('/api/items')).status()).toBe(200);
});

test('empty and partially invalid patches leave the whole ticket unchanged', async ({ request }) => {
  const path = '/api/items/1048';
  const original = await (await request.get(path)).json();
  for (const data of [{}, { owner: 'Alex Kim', priority: null }, { id: 42 }]) {
    const response = await request.patch(path, { data });
    expect(response.status()).toBe(400);
    expect(await (await request.get(path)).json()).toEqual(original);
  }
});

test('reset drops items, failure flags and idempotency receipts for the current workspace', async ({ request }) => {
  const options = { headers: { 'Idempotency-Key': 'reused' }, data: ticket };
  expect((await request.post('/api/items', options)).status()).toBe(201);
  expect((await request.post('/api/test/fail-next')).status()).toBe(204);
  expect((await request.post('/api/test/reset')).status()).toBe(204);
  expect(await (await request.get('/api/items')).json()).toHaveLength(6);
  expect((await request.post('/api/items', options)).status()).toBe(201);
});
