'use strict';

const $ = id => document.getElementById(id);
const main = $('main'), dialog = $('dialog');
const STATUSES = ['PENDING', 'OVERDUE', 'SUCCESSFUL', 'FAILED'];

// Build DOM nodes. Server data only ever becomes text nodes, never HTML.
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el) el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...children.flat().filter(c => c !== null && c !== undefined && c !== false));
  return el;
}

let toastTimer;
function toast(message, isError = false) {
  const t = $('toast');
  // A modal dialog sits above everything else, so the toast has to live inside it.
  (dialog.open ? dialog : document.body).append(t);
  t.textContent = message;
  t.className = isError ? 'error' : '';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.textContent = ''), isError ? 7000 : 4000);
}

// ---------------------------------------------------------------- API

const token = () => sessionStorage.getItem('token');

async function api(path, { method = 'GET', json, form, blob } = {}) {
  const headers = {};
  if (token()) headers.Authorization = 'Bearer ' + token();
  if (json) headers['Content-Type'] = 'application/json';
  const res = await fetch(path, { method, headers, body: json ? JSON.stringify(json) : form });

  if (!res.ok) {
    if (res.status === 401 && path !== '/api/auth/login') {
      logout();
      throw new Error('Your session expired. Please log in again.');
    }
    // The API returns RFC 9457 problem+json.
    const p = await res.json().catch(() => ({}));
    const fields = Object.entries(p.errors || {}).map(([f, m]) => `${f}: ${m}`);
    throw new Error([p.detail || p.title || `Request failed (${res.status})`, ...fields].join('\n'));
  }
  if (blob) return res.blob();
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

// Downloads need the bearer header, so a plain link will not work.
async function download(path, filename) {
  const url = URL.createObjectURL(await api(path, { blob: true }));
  h('a', { href: url, download: filename }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Run an action, disabling its button and reporting any failure.
async function run(button, action) {
  if (button) button.disabled = true;
  try { await action(); }
  catch (e) { toast(e.message, true); }
  finally { if (button) button.disabled = false; }
}

const btn = (label, action, cls = 'secondary') =>
  h('button', { type: 'button', className: cls, onclick: e => run(e.currentTarget, action) }, label);

function onSubmit(action) {
  return e => {
    e.preventDefault();
    run(e.submitter, () => action(e.target));
  };
}

const field = (label, input) => h('label', {}, label, input);
const input = (name, type = 'text', extra = {}) => h('input', { name, type, ...extra });
const select = (name, options) =>
  h('select', { name }, options.map(([value, text]) => h('option', { value }, text)));
const money = n => Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function table(columns, rows) {
  if (!rows.length) return h('p', { className: 'muted' }, 'Nothing to show.');
  return h('div', { className: 'scroll' }, h('table', {},
    h('thead', {}, h('tr', {}, columns.map(c => h('th', { className: c.num ? 'num' : '' }, c.title)))),
    h('tbody', {}, rows.map(r => h('tr', {}, columns.map(c => h('td', { className: c.num ? 'num' : '' }, c.get(r))))))));
}

// A filterable, paged table. Returns a reload function.
function pagedList(container, path, filters, columns) {
  let page = 0, latest = 0;
  const out = h('div', {}, 'Loading…');

  async function load() {
    const mine = ++latest;
    const query = new URLSearchParams({ page, size: 10 });
    if (filters) for (const [k, v] of new FormData(filters)) if (v) query.set(k, v);
    const data = await api(`${path}?${query}`);
    if (mine !== latest) return; // a newer request has superseded this one
    // Spring serialises Page either flat or nested under "page".
    const meta = data.page || data;
    if (page > 0 && page >= meta.totalPages) { page--; return load(); }
    const move = step => () => { page += step; return load(); };
    const prev = btn('Previous', move(-1)), next = btn('Next', move(1));
    prev.disabled = page === 0;
    next.disabled = page + 1 >= meta.totalPages;
    out.replaceChildren(table(columns(load), data.content),
      h('div', { className: 'pager' },
        h('span', { className: 'muted' }, `${meta.totalElements} total · page ${page + 1} of ${Math.max(meta.totalPages, 1)}`),
        prev, next));
  }

  if (filters) {
    filters.addEventListener('submit', onSubmit(() => { page = 0; return load(); }));
    container.append(filters);
  }
  container.append(out);
  run(null, load);
  return load;
}

function openDialog(title, ...content) {
  dialog.replaceChildren(h('h2', {}, title), ...content);
  if (!dialog.open) dialog.showModal();
}
const closeDialog = () => dialog.close();

function itemsTable(items) {
  return table([
    { title: 'Description', get: i => i.description },
    { title: 'Qty', num: true, get: i => i.quantity },
    { title: 'Unit price', num: true, get: i => money(i.unitPrice) },
    { title: 'Line total', num: true, get: i => money(i.totalPrice ?? i.quantity * i.unitPrice) },
  ], items || []);
}

// ---------------------------------------------------------------- Views

function loginView() {
  const note = h('p', { className: 'muted' });
  main.replaceChildren(h('form', {
    className: 'card login',
    onsubmit: onSubmit(async form => {
      const slow = setTimeout(() => (note.textContent = 'The server may be waking up. This can take two minutes.'), 4000);
      try {
        const res = await api('/api/auth/login', { method: 'POST', json: Object.fromEntries(new FormData(form)) });
        sessionStorage.setItem('token', res.accessToken);
        render();
      } finally {
        clearTimeout(slow);
        note.textContent = '';
      }
    }),
  },
    h('h1', {}, 'Log in'),
    field('Username', input('username', 'text', { required: true, autocomplete: 'username' })),
    field('Password', input('password', 'password', { required: true, autocomplete: 'current-password' })),
    h('button', {}, 'Log in'),
    note));
}

// ---- Customers

function customersView(card) {
  const form = h('form', { className: 'row' });
  const idle = () => {
    form.dataset.id = '';
    form.reset();
    save.textContent = 'Add customer';
    cancel.hidden = true;
  };
  const save = h('button', {}, 'Add customer');
  const cancel = btn('Cancel', async () => idle());
  cancel.hidden = true;
  form.append(
    field('Name', input('name', 'text', { required: true })),
    field('Email', input('email', 'email', { required: true })),
    save, cancel);

  const filters = h('form', { className: 'row' },
    field('Search', input('search', 'search')), h('button', { className: 'secondary' }, 'Filter'));

  const list = h('div', { className: 'card' });
  card.append(h('div', { className: 'card' }, h('h2', {}, 'Customer details'), form), list);

  const reload = pagedList(list, '/api/customers', filters, reload => [
    { title: 'ID', get: c => c.customerId },
    { title: 'Name', get: c => c.name },
    { title: 'Email', get: c => c.email },
    { title: '', get: c => h('div', { className: 'row' },
      btn('Edit', async () => {
        form.dataset.id = c.customerId;
        form.elements.name.value = c.name;
        form.elements.email.value = c.email;
        save.textContent = `Save customer ${c.customerId}`;
        cancel.hidden = false;
        form.elements.name.focus();
      }),
      btn('Delete', async () => {
        if (!confirm(`Delete customer ${c.name}?`)) return;
        await api(`/api/customers/${c.customerId}`, { method: 'DELETE' });
        toast('Customer deleted.');
        if (form.dataset.id === String(c.customerId)) idle();
        await reload();
      }, 'danger')) },
  ]);

  form.addEventListener('submit', onSubmit(async () => {
    const id = form.dataset.id;
    await api('/api/customers' + (id ? '/' + id : ''), {
      method: id ? 'PUT' : 'POST', json: Object.fromEntries(new FormData(form)),
    });
    toast(id ? 'Customer updated.' : 'Customer added.');
    idle();
    await reload();
  }));
}

// ---- Invoices

async function newInvoiceDialog(reload) {
  const data = await api('/api/customers?size=200&sort=name,asc');
  if (!data.content.length) throw new Error('Add a customer first.');

  const lines = h('div');
  const total = h('strong');
  const recalc = () => {
    total.textContent = 'Total: ' + money([...lines.children].reduce((sum, row) =>
      sum + (row.querySelector('[name=quantity]').value * row.querySelector('[name=unitPrice]').value || 0), 0));
  };
  const addLine = () => {
    const row = h('div', { className: 'row' },
      field('Description', input('description', 'text', { required: true })),
      field('Qty', input('quantity', 'number', { required: true, min: 1, step: 1, value: 1 })),
      field('Unit price', input('unitPrice', 'number', { required: true, min: '0.01', step: '0.01' })));
    row.append(btn('Remove', async () => {
      if (lines.children.length > 1) { row.remove(); recalc(); }
    }, 'danger'));
    lines.append(row);
    recalc();
  };

  const today = new Date().toLocaleDateString('en-CA'); // yyyy-MM-dd in local time
  const form = h('form', {
    oninput: recalc,
    onsubmit: onSubmit(async f => {
      const created = await api('/api/invoices', { method: 'POST', json: {
        customerId: Number(f.elements.customerId.value),
        invoiceDate: f.elements.invoiceDate.value,
        paymentStatus: f.elements.paymentStatus.value,
        items: [...lines.children].map(row => ({
          description: row.querySelector('[name=description]').value,
          quantity: Number(row.querySelector('[name=quantity]').value),
          unitPrice: Number(row.querySelector('[name=unitPrice]').value),
        })),
      } });
      closeDialog();
      toast(`Saved as invoice ${created.invoiceId}.`);
      await reload();
    }),
  },
    h('div', { className: 'row' },
      field('Customer', select('customerId', data.content.map(c => [c.customerId, `${c.name} (#${c.customerId})`]))),
      field('Date', input('invoiceDate', 'date', { required: true, value: today })),
      field('Payment status', select('paymentStatus', STATUSES.map(s => [s, s])))),
    h('p', { className: 'muted' }, 'A customer added seconds ago may not be known to invoicing yet. An identical invoice returns the existing one.'),
    lines,
    h('p', {}, btn('Add line', async () => addLine())),
    h('p', {}, total),
    h('div', { className: 'row' }, h('button', {}, 'Create invoice'), btn('Cancel', async () => closeDialog())));

  addLine();
  openDialog('New invoice', form);
}

async function showInvoice(path) {
  const inv = await api(path);
  openDialog(`Invoice ${inv.invoiceId}`,
    h('p', {}, `Customer ${inv.name || '#' + inv.customerId} · ${inv.invoiceDate} · ${inv.paymentStatus} · ${money(inv.totalAmount)}`),
    itemsTable(inv.items),
    h('p', {}, btn('Close', async () => closeDialog())));
}

// POST returns 202; poll until READY, then fetch. The document can be downloaded once.
async function asyncPdf(invoiceId) {
  let req = await api(`/api/invoices/${invoiceId}/pdf`, { method: 'POST' });
  toast(`PDF requested for invoice ${invoiceId}. Generating…`);
  for (let i = 0; i < 30 && req.status === 'PENDING'; i++) {
    await new Promise(r => setTimeout(r, 2000));
    req = await api(`/api/invoices/pdf-requests/${req.requestId}`);
  }
  if (req.status === 'FAILED') throw new Error('PDF generation failed.');
  if (req.status === 'PENDING') throw new Error(`Still generating after a minute. Request id: ${req.requestId}`);
  await download(req.downloadUrl || `/api/exports/pdf/${req.requestId}`, `invoice_${invoiceId}.pdf`);
  toast(`PDF for invoice ${invoiceId} downloaded.`);
}

function invoicesView(card) {
  const filters = h('form', { className: 'row' },
    field('Customer ID', input('customerId', 'number', { min: 1 })),
    field('Status', select('paymentStatus', [['', 'Any'], ...STATUSES.map(s => [s, s])])),
    field('Archived', select('archived', [['', 'Any'], ['false', 'No'], ['true', 'Yes']])),
    field('From', input('fromDate', 'date')),
    field('To', input('toDate', 'date')),
    h('button', { className: 'secondary' }, 'Filter'));

  const list = h('div', { className: 'card' });
  let reload;
  card.append(h('p', {}, btn('New invoice', () => newInvoiceDialog(reload), '')), list);

  reload = pagedList(list, '/api/invoices', filters, reload => [
    { title: 'ID', get: i => i.invoiceId },
    { title: 'Customer', get: i => '#' + i.customerId },
    { title: 'Date', get: i => i.invoiceDate },
    { title: 'Total', num: true, get: i => money(i.totalAmount) },
    { title: 'Status', get: i => i.paymentStatus + (i.archived ? ' (archived)' : '') },
    { title: '', get: i => h('div', { className: 'row' },
      btn('View', () => showInvoice(`/api/invoices/${i.invoiceId}`)),
      btn('PDF', () => asyncPdf(i.invoiceId)),
      !i.archived && btn('Archive', async () => {
        if (!confirm(`Archive invoice ${i.invoiceId}?`)) return;
        await api(`/api/invoices/${i.invoiceId}/archive`, { method: 'PATCH' });
        toast('Invoice archived. It appears under Archive in a few seconds.');
        await reload();
      }),
      btn('Delete', async () => {
        if (!confirm(`Delete invoice ${i.invoiceId}? This cannot be undone.`)) return;
        await api(`/api/invoices/${i.invoiceId}`, { method: 'DELETE' });
        toast('Invoice deleted.');
        await reload();
      }, 'danger')) },
  ]);
}

// ---- Archive

function archiveView(card) {
  const filters = h('form', { className: 'row' },
    field('Customer ID', input('customerId', 'number', { min: 1 })),
    field('From', input('fromDate', 'date')),
    field('To', input('toDate', 'date')),
    h('button', { className: 'secondary' }, 'Filter'));
  const list = h('div', { className: 'card' });
  card.append(list);

  pagedList(list, '/api/archives', filters, reload => [
    { title: 'Invoice', get: a => a.invoiceId },
    { title: 'Customer', get: a => a.name },
    { title: 'Date', get: a => a.invoiceDate },
    { title: 'Total', num: true, get: a => money(a.totalAmount) },
    { title: 'Status', get: a => a.paymentStatus },
    { title: '', get: a => h('div', { className: 'row' },
      btn('View', () => showInvoice(`/api/archives/${a.invoiceId}`)),
      btn('Unarchive', async () => {
        await api('/api/archives/unarchive', { method: 'POST', json: { invoiceId: a.invoiceId } });
        toast('Unarchive requested. Refresh in a few seconds.');
        await reload();
      })) },
  ]);
}

// ---- Import & export

function toolsView(card) {
  const result = h('div');
  const outbox = h('p', { className: 'muted' });
  const loadOutbox = async () => {
    const s = await api('/api/invoices/admin/outbox/status');
    outbox.textContent = `Pending events: ${s.pending} · Abandoned: ${s.abandoned}`;
  };

  card.append(
    h('div', { className: 'card' }, h('h2', {}, 'Import invoices from CSV'),
      h('p', { className: 'muted' }, 'Columns: invoiceId, customerId, name, email, invoiceDate (yyyy-MM-dd), paymentStatus, totalAmount, description, quantity, unitPrice, totalPrice. Imported records are stored by the import module and do not appear in the Invoices list.'),
      h('form', { className: 'row', onsubmit: onSubmit(async form => {
        result.replaceChildren();
        const r = await api('/api/imports/invoices', { method: 'POST', form: new FormData(form) });
        result.replaceChildren(
          h('p', {}, `${r.message}. Invoices imported: ${r.successCount}, failed: ${r.failureCount}, rows read: ${r.totalRows}.`),
          h('ul', {}, (r.errors || []).map(e => h('li', {}, e))));
      }) },
        field('CSV file', input('file', 'file', { accept: '.csv', required: true })),
        h('button', {}, 'Import')),
      result),

    h('div', { className: 'card' }, h('h2', {}, 'Monthly export (PDFs and CSV, zipped)'),
      h('form', { className: 'row', onsubmit: onSubmit(form => {
        const month = form.elements.month.value;
        return download(`/api/exports/monthly-zip?month=${encodeURIComponent(month)}`, `invoice_export_${month}.zip`);
      }) },
        field('Month (yyyy-MM)', input('month', 'month', { required: true, pattern: '\\d{4}-\\d{2}', placeholder: '2026-12' })),
        h('button', {}, 'Download'))),

    h('div', { className: 'card' }, h('h2', {}, 'Event delivery'), outbox,
      h('div', { className: 'row' },
        btn('Refresh', loadOutbox),
        btn('Requeue abandoned', async () => {
          const r = await api('/api/invoices/admin/outbox/requeue', { method: 'POST' });
          toast(`Requeued ${r.requeued} event(s).`);
          await loadOutbox();
        }))));
  run(null, loadOutbox);
}

// ---------------------------------------------------------------- Routing

const VIEWS = {
  invoices: ['Invoices', invoicesView],
  customers: ['Customers', customersView],
  archive: ['Archive', archiveView],
  tools: ['Import & export', toolsView],
};

function render() {
  if (dialog.open) dialog.close();
  const loggedIn = Boolean(token());
  $('nav').hidden = $('logout').hidden = !loggedIn;
  if (!loggedIn) return loginView();

  const key = VIEWS[location.hash.slice(1)] ? location.hash.slice(1) : 'invoices';
  for (const a of $('nav').children) a.toggleAttribute('aria-current', a.hash === '#' + key);
  const [title, view] = VIEWS[key];
  const section = h('section', {}, h('h1', {}, title));
  main.replaceChildren(section);
  view(section);
}

function logout() {
  sessionStorage.removeItem('token');
  render();
}

dialog.addEventListener('close', () => document.body.append($('toast')));
$('logout').addEventListener('click', logout);
window.addEventListener('hashchange', render);
render();
