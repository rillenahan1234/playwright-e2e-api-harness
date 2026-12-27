import { expect, type Locator, type Page } from '@playwright/test';

export class DashboardPage {
  readonly search: Locator;
  readonly filter: Locator;
  readonly tickets: Locator;
  readonly editor: Locator;
  readonly title: Locator;
  readonly add: Locator;

  constructor(readonly page: Page) {
    this.search = page.getByRole('searchbox', { name: 'Search tickets' });
    this.filter = page.getByRole('combobox', { name: 'Filter by status' });
    this.tickets = page.getByRole('list', { name: 'Tickets' }).getByRole('listitem');
    this.editor = page.getByRole('dialog');
    this.title = this.editor.getByLabel('Ticket title');
    this.add = page.getByRole('button', { name: 'New ticket' });
  }

  async open() {
    await this.page.goto('/');
    await expect(this.add).toBeEnabled();
  }

  ticket(title: string) {
    return this.tickets.filter({ has: this.page.getByText(title, { exact: true }) });
  }

  async edit(title: string) {
    await this.ticket(title).getByRole('button', { name: 'Edit ' + title }).click();
  }

  async save() {
    await this.editor.getByRole('button', { name: 'Save' }).click();
    await expect(this.editor).toBeHidden();
  }

  async create(title: string) {
    await this.add.click();
    await this.title.fill(title);
    await this.save();
    await expect(this.ticket(title)).toBeVisible();
  }

  async remove(title: string) {
    await this.edit(title);
    this.page.once('dialog', dialog => dialog.accept());
    await this.editor.getByRole('button', { name: 'Delete' }).click();
    await expect(this.editor).toBeHidden();
  }
}
