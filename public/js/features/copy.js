// Copy-to-clipboard buttons: <button data-copy="#elementId">
import { toast } from '../core/toast.js';
document.querySelectorAll('[data-copy]').forEach((btn) => btn.addEventListener('click', async () => {
  const el = document.querySelector(btn.dataset.copy);
  try { await navigator.clipboard.writeText(el.textContent); toast('Copied.'); } catch { toast('Copy failed: select the text and copy it.', 'warning'); }
}));
