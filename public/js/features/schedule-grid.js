// Week grid filters (client-side, instant). Filtering never hides data the server didn't send;
// it only narrows what is on screen.
const root = document.getElementById('sched');
if (root) {
  const q = (sel) => [...root.querySelectorAll(sel)];
  const state = () => ({
    sites: new Set(q('[data-filter="site"]:checked').map((i) => i.value)),
    positions: new Set(q('[data-filter="position"]:checked').map((i) => i.value)),
    published: root.querySelector('[data-filter="published"]:checked')?.value || 'all',
    view: root.querySelector('[data-filter="view"]').value,
  });

  function apply() {
    const f = state();
    q('.chip').forEach((c) => {
      const ok = f.sites.has(c.dataset.site) && f.positions.has(c.dataset.position)
        && (f.published === 'all' || (f.published === 'draft') === (c.dataset.status === 'draft'))
        && (f.view !== 'nights' || c.dataset.overnight === '1');
      c.classList.toggle('is-hidden', !ok);
    });
    // Rows: header cell + 7 day cells follow each .who in the grid.
    q('.who[data-row]').forEach((who) => {
      const cells = [];
      let n = who.nextElementSibling;
      while (n && n.matches('[data-cell]')) { cells.push(n); n = n.nextElementSibling; }
      const visibleChips = cells.some((c) => c.querySelector('.chip:not(.is-hidden)'));
      const isOpen = who.dataset.openRow === '1';
      let show = true;
      if (f.view === 'open') show = isOpen;
      else if (f.view === 'working' || f.view === 'nights') show = isOpen || visibleChips;
      [who, ...cells].forEach((el) => el.classList.toggle('row-hidden', !show));
    });
  }
  root.addEventListener('change', (e) => { if (e.target.matches('[data-filter]')) apply(); });

  const collapse = root.querySelector('[data-collapse-side]');
  const expand = root.querySelector('[data-expand-side]');
  collapse?.addEventListener('click', () => {
    root.classList.add('collapsed'); expand.classList.remove('d-none'); collapse.setAttribute('aria-expanded', 'false'); expand.focus();
  });
  expand?.addEventListener('click', () => {
    root.classList.remove('collapsed'); expand.classList.add('d-none'); collapse.setAttribute('aria-expanded', 'true'); collapse.focus();
  });
}
