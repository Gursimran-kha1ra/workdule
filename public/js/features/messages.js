// After opening a message in WhatsApp, offer to mark it sent without leaving the page.
document.querySelectorAll('[data-message]').forEach((card) => {
  const form = card.querySelector('[data-mark-sent]');
  if (!form) return;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = await fetch(form.action, { method: 'POST', body: new URLSearchParams(new FormData(form)), headers: { 'X-Requested-With': 'fetch' }, credentials: 'same-origin' });
    if (res.ok) {
      form.remove();
      const badge = card.querySelector('[data-status]');
      badge.textContent = 'sent';
      badge.className = 'badge text-bg-success';
    }
  });
});
