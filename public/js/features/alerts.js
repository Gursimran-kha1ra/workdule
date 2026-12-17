// Time clock alerts on office screens: badge on the Time clock tab (and the Menu button), and an
// on-screen alert once per missed clock-in. Polls about every minute while the page is open.
// Phone push is separate (server side, src/adapters/push) and is off for now.
import { toast } from '../core/toast.js';

const URL_ = '/timeclock/attention.json';
const KEY = 'wd.alerts.seen';
const EVERY = 60000;
const baseTitle = document.title;

const load = () => { try { return new Set(JSON.parse(localStorage.getItem(KEY) || '[]')); } catch { return new Set(); } };
const save = (set) => { try { localStorage.setItem(KEY, JSON.stringify([...set].slice(-200))); } catch { /* private mode: alerts repeat per page, acceptable */ } };

function badge(sel, count, what) {
  document.querySelectorAll(sel).forEach((b) => {
    b.textContent = count > 99 ? '99+' : String(count);
    b.hidden = count === 0;
    b.setAttribute('aria-label', `${count} ${what}`);
  });
}
function setBadges(timeclock, requests) {
  badge('[data-nav-badge="timeclock"]', timeclock, 'time clock items need attention');
  badge('[data-nav-badge="requests"]', requests, 'open-shift items to check');
  badge('[data-nav-badge-total]', timeclock + requests, 'items need attention');
  document.title = timeclock + requests ? `(${timeclock + requests}) ${baseTitle}` : baseTitle;
}

function announce(item) {
  const text = `Missed clock-in: ${item.guard} at ${item.site}, shift started ${item.start} (${item.minutes} min ago).`;
  toast(text, 'danger', { autohide: false, urgent: true, href: '/timeclock', linkText: 'Open Time clock' });
  if ('Notification' in window && Notification.permission === 'granted' && document.hidden) {
    try { new Notification('Missed clock-in', { body: `${item.guard} at ${item.site} (started ${item.start})`, tag: item.id }); } catch { /* some browsers need a service worker */ }
  }
}

let busy = false;
async function poll() {
  if (busy) return;
  busy = true;
  try {
    const res = await fetch(URL_, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!res.ok) return;
    const data = await res.json();
    setBadges(data.count, data.requests || 0);
    const seen = load();
    const fresh = data.items.filter((i) => i.kind === 'missed' && !seen.has(i.id));
    fresh.slice(0, 3).forEach(announce);
    if (fresh.length > 3) toast(`${fresh.length - 3} more missed clock-ins.`, 'danger', { autohide: false, href: '/timeclock', linkText: 'Open Time clock' });
    fresh.forEach((i) => seen.add(i.id));
    for (const p of (data.pickups || []).filter((x) => !seen.has(`p:${x.id}`))) {
      toast(`Shift picked up: ${p.guard}, ${p.when}, ${p.site}.${p.check ? ' Needs a check.' : ''}`, p.check ? 'warning' : 'success',
        { delay: 15000, href: '/requests', linkText: 'Open shifts' });
      seen.add(`p:${p.id}`);
    }
    save(seen);
  } catch { /* offline: try again next minute */ } finally { busy = false; }
}

// Optional desktop notifications (only when this tab is in the background).
document.querySelectorAll('[data-enable-desktop-alerts]').forEach((btn) => {
  if (!('Notification' in window) || Notification.permission !== 'default') return;
  btn.hidden = false;
  btn.addEventListener('click', async () => { await Notification.requestPermission(); btn.hidden = true; });
});

poll();
setInterval(poll, EVERY);
document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
