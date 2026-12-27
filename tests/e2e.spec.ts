import { readFile } from 'node:fs/promises';
import { test, expect } from '../fixtures/appFixture.js';

test('create, edit and delete a ticket, including persistence across reloads', async ({ dashboard, page }) => {
  await dashboard.open();
  await dashboard.create('Confirm replacement');
  await dashboard.edit('Confirm replacement');
  await dashboard.title.fill('Replacement shipped');
  await dashboard.editor.getByLabel('Status').selectOption('Resolved');
  await dashboard.editor.getByLabel('Owner').selectOption('Alex Kim');
  await dashboard.save();

  await page.reload();
  const updated = dashboard.ticket('Replacement shipped');
  await expect(updated).toContainText('Resolved');
  await expect(updated).toContainText('Alex Kim');
  await expect(dashboard.ticket('Confirm replacement')).toHaveCount(0);

  await dashboard.remove('Replacement shipped');
  await expect(updated).toHaveCount(0);
  await page.reload();
  await expect(dashboard.tickets).toHaveCount(6);
  await expect(updated).toHaveCount(0);
});

test('search and status intersect, then clearing them restores all rows', async ({ dashboard, page }) => {
  await dashboard.open();
  await dashboard.search.fill('  DELIVERY  ');
  await expect(dashboard.tickets).toHaveCount(2);
  await dashboard.filter.selectOption('Open');
  await expect(dashboard.tickets).toHaveCount(1);
  await expect(dashboard.tickets).toContainText('Update delivery address');
  await dashboard.filter.selectOption('In progress');
  await expect(page.getByRole('status')).toHaveText('No matching tickets');
  await expect(dashboard.tickets).toHaveCount(0);
  await dashboard.search.clear();
  await dashboard.filter.selectOption('');
  await expect(dashboard.tickets).toHaveCount(6);
});

test('keyboard users can enter, navigate and dismiss the editor without saving', async ({ dashboard, page }) => {
  await dashboard.open();
  await dashboard.add.focus();
  await page.keyboard.press('Enter');
  await expect(dashboard.title).toBeFocused();
  await page.keyboard.type('Discard me');
  await page.keyboard.press('Tab');
  await expect(dashboard.editor.getByLabel('Owner')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dashboard.editor).toBeHidden();
  await expect(dashboard.add).toBeFocused();
  await expect(dashboard.tickets).toHaveCount(6);
});

test('whitespace fails validation and the same form accepts a correction', async ({ dashboard, page }) => {
  await dashboard.open();
  await dashboard.add.click();
  await dashboard.title.fill('    ');
  await dashboard.editor.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('alert')).toHaveText('Enter a ticket title.');
  await expect(dashboard.title).toBeFocused();
  await dashboard.title.fill('Corrected title');
  await dashboard.save();
  await expect(dashboard.ticket('Corrected title')).toBeVisible();
  await expect(dashboard.tickets).toHaveCount(7);
});

test('a single mocked 500 shows a banner and Retry reads from the real API', async ({ dashboard, page }) => {
  await page.route('**/api/items', route => route.fulfill({
    status: 500, json: { error: 'Unavailable' },
  }), { times: 1 });
  await page.goto('/');
  const banner = page.getByRole('alert');
  await expect(banner).toContainText('Could not load tickets');
  await expect(dashboard.add).toBeDisabled();
  await banner.getByRole('button', { name: 'Retry' }).click();
  await expect(dashboard.tickets).toHaveCount(6);
  await expect(banner).toBeHidden();
  await expect(dashboard.add).toBeEnabled();
});

test('a lost response after commit keeps the draft and retry creates no duplicate', async ({ dashboard, page }) => {
  await dashboard.open();
  await page.route('**/api/items', async route => {
    const committed = await route.fetch();
    expect(committed.status()).toBe(201);
    await route.abort('connectionreset');
  }, { times: 1 });
  await dashboard.add.click();
  await dashboard.title.fill('Keep this draft');
  await dashboard.editor.getByRole('button', { name: 'Save' }).click();
  await expect(dashboard.editor.getByRole('alert')).toHaveText('Could not save changes. Try again.');
  await expect(dashboard.title).toHaveValue('Keep this draft');
  await dashboard.save();
  await page.reload();
  await expect(dashboard.ticket('Keep this draft')).toHaveCount(1);
  await expect(dashboard.tickets).toHaveCount(7);
});

test('viewer loses edit controls across reload and can sign back in as operator', async ({ dashboard, page }) => {
  await dashboard.open();
  await page.getByLabel('Workspace role').selectOption('Viewer');
  await page.reload();
  await expect(dashboard.tickets).toHaveCount(6);
  await expect(dashboard.add).toBeHidden();
  await expect(page.getByRole('button', { name: /^Edit / })).toHaveCount(0);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in to Relay' })).toBeVisible();
  await expect(dashboard.tickets).toHaveCount(0);
  await page.getByLabel('Demo account').selectOption('Operator');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(dashboard.add).toBeEnabled();
  await expect(page.getByRole('button', { name: /^Edit / })).toHaveCount(6);
});

test('CSV contains only filtered tickets and escapes quotes, commas and formula prefixes', async ({ dashboard, page }) => {
  await dashboard.open();
  await dashboard.create('=Check "parcel", 42');
  await dashboard.search.fill('parcel');
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const csv = await downloaded;
  expect(csv.suggestedFilename()).toBe('tickets.csv');
  expect(await readFile(await csv.path(), 'utf8')).toBe(
    'id,title,owner,status,priority\r\n' +
    `"1049","'=Check ""parcel"", 42","Maya Chen","Open","Normal"\r\n`
  );
});

test('the queue, long titles and open editor fit the viewport without horizontal scroll', async ({ dashboard, page }, testInfo) => {
  const expected = testInfo.project.name === 'desktop' ? [1440, 900] : [390, 844];
  await dashboard.open();
  expect(await page.evaluate(() => [innerWidth, innerHeight])).toEqual(expected);
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(await overflow()).toBe(0);
  const title = 'X'.repeat(100);
  await dashboard.create(title);
  expect(await overflow()).toBe(0);
  await expect(dashboard.ticket(title).getByRole('button')).toBeInViewport();
  await dashboard.edit(title);
  expect(await overflow()).toBe(0);
  expect(await dashboard.editor.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  await expect(dashboard.editor.getByRole('button', { name: 'Save' })).toBeInViewport();
});

test('a ticket seeded through the API can be edited in the browser and read back via REST', async ({ dashboard, request }) => {
  const ticket = { title: 'Rebook pickup', status: 'Open', owner: 'Alex Kim', priority: 'Low' };
  const created = await request.post('/api/items', { data: ticket });
  expect(created.status()).toBe(201);
  const { id } = await created.json();
  await dashboard.open();
  await dashboard.edit(ticket.title);
  await dashboard.editor.getByLabel('Priority').selectOption('High');
  await dashboard.save();
  const read = await request.get('/api/items/' + id);
  expect(read.status()).toBe(200);
  expect(await read.json()).toEqual({ ...ticket, id, priority: 'High' });
});
