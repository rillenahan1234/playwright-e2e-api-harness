const byId = id => document.getElementById(id);
const form = byId('ticketForm');
const editor = byId('editor');
const role = byId('role');
const query = byId('query');
const filter = byId('filter');
let items = [];
let editing;
let pendingCreate;
let loaded = false;

function visibleTickets() {
  const term = query.value.trim().toLowerCase();
  return items.filter(item =>
    (!filter.value || item.status === filter.value) &&
    [item.title, item.owner, '#' + item.id].some(value => value.toLowerCase().includes(term))
  );
}

function render() {
  const readOnly = role.value === 'Viewer';
  byId('add').hidden = readOnly;
  byId('add').disabled = !loaded;
  byId('export').disabled = !loaded;
  if (!loaded) return;
  for (const [id, state] of [['open', 'Open'], ['active', 'In progress'], ['closed', 'Resolved']]) {
    byId(id).textContent = items.filter(item => item.status === state).length;
  }
  const visible = visibleTickets();
  byId('tickets').replaceChildren(...visible.map(item => {
    const row = byId('row').content.firstElementChild.cloneNode(true);
    row.querySelector('small').textContent = '#' + item.id;
    row.querySelector('strong').textContent = item.title;
    const state = row.querySelector('.state');
    state.textContent = state.dataset.value = item.status;
    const priority = row.querySelector('.priority');
    priority.textContent = priority.dataset.value = item.priority;
    row.querySelector('b').textContent = item.owner.split(' ').map(word => word[0]).join('');
    row.querySelector('.owner span').textContent = item.owner;
    const edit = row.querySelector('button');
    edit.hidden = readOnly;
    edit.setAttribute('aria-label', 'Edit ' + item.title);
    edit.onclick = () => openEditor(item);
    return row;
  }));
  byId('count').textContent = visible.length ? visible.length + ' of ' + items.length + ' tickets' : 'No matching tickets';
}

async function load() {
  byId('error').hidden = true;
  byId('count').textContent = 'Loading tickets...';
  render();
  try {
    const response = await fetch('/api/items');
    if (!response.ok) throw new Error();
    items = await response.json();
    loaded = true;
    render();
  } catch {
    byId('count').textContent = 'Tickets unavailable';
    byId('error').hidden = false;
  }
}

function openEditor(item) {
  editing = item?.id;
  pendingCreate = undefined;
  form.reset();
  byId('editorTitle').textContent = editing ? 'Edit ticket' : 'New ticket';
  byId('delete').hidden = !editing;
  byId('formError').hidden = true;
  if (item) {
    for (const field of ['title', 'owner', 'priority', 'status']) {
      form.elements.namedItem(field).value = item[field];
    }
  }
  editor.showModal();
}

function showError(message) {
  byId('formError').textContent = message;
  byId('formError').hidden = false;
}

async function save(method, data) {
  const url = editing ? '/api/items/' + editing : '/api/items';
  for (const button of form.querySelectorAll('button')) button.disabled = true;
  try {
    const body = JSON.stringify(data);
    const headers = { 'Content-Type': 'application/json' };
    if (method === 'POST') {
      // A response can disappear after the server has already created the ticket.
      if (pendingCreate?.body !== body) pendingCreate = { body, key: crypto.randomUUID() };
      headers['Idempotency-Key'] = pendingCreate.key;
    }
    const response = await fetch(url, { method, headers, body });
    if (!response.ok) throw new Error();
    if (method === 'DELETE') items = items.filter(item => item.id !== editing);
    else {
      const saved = await response.json();
      if (editing) items = items.map(item => item.id === editing ? saved : item);
      else {
        items.unshift(saved);
        query.value = filter.value = '';
      }
    }
    editor.close();
    render();
  } catch {
    showError('Could not save changes. Try again.');
  } finally {
    for (const button of form.querySelectorAll('button')) button.disabled = false;
  }
}

form.onsubmit = event => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  if (!data.title.trim()) {
    showError('Enter a ticket title.');
    form.elements.namedItem('title').focus();
    return;
  }
  save(editing ? 'PATCH' : 'POST', data);
};
byId('delete').onclick = () => {
  if (confirm('Delete this ticket?')) save('DELETE');
};
byId('cancel').onclick = () => editor.close();
editor.oncancel = event => {
  if (byId('cancel').disabled) event.preventDefault();
};
byId('add').onclick = () => openEditor();
byId('retry').onclick = load;
query.oninput = filter.onchange = render;

function csvCell(value) {
  // Keep user-entered formula prefixes inert when opened in a spreadsheet.
  const text = String(value).replace(/^[=+@-]/, "'$&");
  return '"' + text.replaceAll('"', '""') + '"';
}

byId('export').onclick = () => {
  const columns = ['id', 'title', 'owner', 'status', 'priority'];
  const rows = visibleTickets().map(item => columns.map(key => csvCell(item[key])).join(','));
  const csv = [columns.join(','), ...rows].join('\r\n') + '\r\n';
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  link.download = 'tickets.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};

function signIn(account) {
  sessionStorage.setItem('account', account);
  byId('login').hidden = Boolean(account);
  byId('board').hidden = byId('account').hidden = !account;
  if (!account) return;
  role.value = account;
  query.value = filter.value = '';
  if (!loaded) load();
  else render();
}
role.onchange = () => {
  sessionStorage.setItem('account', role.value);
  render();
};
byId('logout').onclick = () => signIn('');
byId('login').onsubmit = event => {
  event.preventDefault();
  signIn(new FormData(event.target).get('account'));
};
signIn(sessionStorage.getItem('account') ?? 'Operator');
