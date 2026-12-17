// Motion helpers. Everything is skipped when the device asks for reduced motion.
export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Count numbers up from 0 on elements with data-count. */
export function countUp(root = document) {
  root.querySelectorAll('[data-count]').forEach((el) => {
    const target = parseFloat(el.dataset.count);
    const dec = Number(el.dataset.dec || 0);
    if (reducedMotion() || !Number.isFinite(target)) { el.textContent = target.toFixed(dec); return; }
    const t0 = performance.now();
    const dur = 700;
    const step = (t) => {
      const p = Math.min(1, (t - t0) / dur);
      el.textContent = (target * (1 - Math.pow(1 - p, 3))).toFixed(dec);
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

/** Ripple on .btn clicks (decorative only). */
export function ripples(root = document) {
  root.addEventListener('pointerdown', (e) => {
    const btn = e.target.closest('.btn');
    if (!btn || reducedMotion() || btn.disabled) return;
    const r = btn.getBoundingClientRect();
    const s = Math.max(r.width, r.height);
    const span = document.createElement('span');
    span.className = 'ripple';
    span.setAttribute('aria-hidden', 'true');
    span.style.width = span.style.height = `${s}px`;
    span.style.left = `${e.clientX - r.left - s / 2}px`;
    span.style.top = `${e.clientY - r.top - s / 2}px`;
    btn.appendChild(span);
    span.addEventListener('animationend', () => span.remove());
  });
}
