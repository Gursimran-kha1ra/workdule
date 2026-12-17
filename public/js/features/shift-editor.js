// Shift editor. Opens in the grid's modal (fragment from the server) or runs on the full page.
// Live: hours, "next day" badge, client caption, post orders, position colour, pay-rate box.
// Saving posts the form with fetch; the server answers JSON (saved) or the editor again (errors / checks).
import { toast } from '../core/toast.js';

const FETCH = { 'X-Requested-With': 'fetch' };
const modalEl = document.getElementById('shiftModal');
const host = modalEl?.querySelector('[data-editor-host]');
const modal = modalEl ? bootstrap.Modal.getOrCreateInstance(modalEl) : null;
let opener = null;
let dirty = false;

const toMin = (t) => { const [h, m] = String(t || '').split(':').map(Number); return h * 60 + m; };
const money = (n) => (n == null || Number.isNaN(n) ? '—' : `$${Number(n).toFixed(2)}`);

function wire(root) {
  const form = root.querySelector('[data-editor-form]');
  if (!form) return;
  const $ = (sel) => form.querySelector(sel);
  const start = $('[name=start_time]'); const end = $('[name=end_time]'); const brk = $('[name=break_min]');
  const site = $('[name=site_id]'); const pos = $('[name=position_id]'); const guard = $('[name=guard_id]');
  const rateDataEl = form.querySelector('[data-rate-data]');
  const rateData = rateDataEl ? JSON.parse(rateDataEl.textContent || 'null') : null;

  function update() {
    if (start.value && end.value) {
      const s = toMin(start.value); const e = toMin(end.value);
      const mins = (e <= s ? e + 1440 : e) - s - Number(brk.value || 0);
      $('[data-hours]').textContent = mins > 0 ? `${Math.round((mins / 60) * 100) / 100} h` : '–';
      $('[data-next-day]').hidden = !(e <= s);
    }
    const tpl = root.querySelector(`[data-post-orders-for="${site.value}"]`);
    root.querySelector('[data-post-orders]').textContent = tpl ? tpl.content.textContent : 'Choose a site.';
    root.querySelector('[data-client-caption]').textContent = `Client: ${tpl?.dataset.client || '—'}`;
    const opt = pos.selectedOptions[0];
    $('[data-position-dot]').style.background = opt?.dataset.color || '#ccc';
    if (rateData) {
      const sr = rateData.sites[site.value] || {};
      const gr = guard.value ? rateData.guards[guard.value] : null;
      const ov = $('[name=rate_override]').value;
      const site$ = sr.pay ?? null; const bill = sr.bill ?? null;
      let win; let src;
      if (ov !== '') { win = Number(ov); src = 'override'; } else if (gr != null && (site$ == null || gr > site$)) { win = gr; src = 'guard'; } else { win = site$; src = site$ != null ? 'site' : ''; }
      const box = form.querySelector('[data-rate-box]');
      box.querySelector('[data-r=site]').textContent = money(site$);
      box.querySelector('[data-r=guard]').textContent = guard.value ? money(gr) : 'open shift';
      box.querySelector('[data-r=winner]').textContent = win == null ? '—' : `${money(win)} (${src})`;
      box.querySelector('[data-r=bill]').textContent = money(bill);
      box.querySelector('[data-r=margin]').textContent = win != null && bill != null ? money(bill - win) : '—';
    }
  }
  form.addEventListener('input', () => { dirty = true; update(); });
  form.addEventListener('change', update);
  update();

  if (!modal) return; // full page: normal form posts
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    await post(form.action, new FormData(form), { reloadOnSuccess: true });
  });
  root.querySelectorAll('form[data-editor-action]').forEach((f) => f.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (f.dataset.confirm && !window.confirm(f.dataset.confirm)) return;
    const removing = f.action.endsWith('/remove');
    await post(f.action, new FormData(f), { reloadOnSuccess: removing, refresh: !removing });
  }));
}

async function post(url, body, { reloadOnSuccess = false, refresh = false } = {}) {
  const res = await fetch(url, { method: 'POST', body: new URLSearchParams(body), headers: FETCH, credentials: 'same-origin' });
  const type = res.headers.get('content-type') || '';
  if (type.includes('json') && res.ok) {
    const data = await res.json();
    if (reloadOnSuccess) {
      sessionStorageSafe('wd.toast', data.message || 'Saved.');
      dirty = false;
      window.location.reload();
      return;
    }
    if (refresh) await load(currentUrl);
    return;
  }
  if (type.includes('html')) {
    host.innerHTML = await res.text();
    wire(host);
    host.querySelector('[data-issues], .is-invalid')?.focus?.();
    const first = host.querySelector('[aria-invalid="true"]') || host.querySelector('[data-issues]');
    if (first) { first.setAttribute('tabindex', '-1'); first.focus(); }
    return;
  }
  toast(`Could not save (${res.status}). Reload the page and try again.`, 'danger');
}

function sessionStorageSafe(k, v) { try { sessionStorage.setItem(k, v); } catch { /* private mode */ } }

let currentUrl = null;
async function load(url) {
  currentUrl = url;
  host.innerHTML = '<div class="text-center text-muted py-5">Loading…</div>';
  const res = await fetch(url, { headers: FETCH, credentials: 'same-origin' });
  if (!res.ok) { host.innerHTML = `<div class="alert alert-danger">Could not open the shift (${res.status}).</div>`; return; }
  host.innerHTML = await res.text();
  modalEl.querySelector('.modal-title').textContent = url.includes('/new') ? 'Add shift' : 'Edit shift';
  wire(host);
  dirty = false;
  host.querySelector('input, select')?.focus();
}

if (modal) {
  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-editor-open]');
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return; // let new-tab clicks through
    e.preventDefault();
    opener = a;
    load(a.dataset.editorOpen);
    modal.show();
  });
  modalEl.addEventListener('hide.bs.modal', (e) => {
    if (dirty && !window.confirm('Close without saving your changes?')) e.preventDefault();
  });
  modalEl.addEventListener('hidden.bs.modal', () => { dirty = false; opener?.focus(); });
  try {
    const msg = sessionStorage.getItem('wd.toast');
    if (msg) { sessionStorage.removeItem('wd.toast'); toast(msg); }
  } catch { /* ignore */ }
} else {
  document.querySelectorAll('[data-editor]').forEach(wire);
}
