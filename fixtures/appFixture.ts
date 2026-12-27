import { randomUUID } from 'node:crypto';
import { test as base } from '@playwright/test';
import { DashboardPage } from '../pages/DashboardPage.js';

export const test = base.extend<{ dashboard: DashboardPage }>({
  // The built-in request and browser context fixtures both inherit this header.
  extraHTTPHeaders: async ({}, use) => {
    await use({ 'x-workspace-id': randomUUID() });
  },
  dashboard: async ({ page }, use) => {
    await use(new DashboardPage(page));
  },
});

test.afterEach(async ({ request }) => {
  const reset = await request.post('/api/test/reset');
  if (reset.status() !== 204) throw new Error('Workspace cleanup failed: ' + reset.status());
});

export { expect } from '@playwright/test';
