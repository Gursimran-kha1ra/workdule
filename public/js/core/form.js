// Form helpers: confirm before destructive submits; focus the first invalid field.
export function confirmForms(root = document) {
  root.addEventListener('submit', (e) => {
    const msg = e.target.dataset?.confirm;
    if (msg && !window.confirm(msg)) e.preventDefault();
  });
}

export function focusFirstError(root = document) {
  const bad = root.querySelector('[aria-invalid="true"]');
  if (bad) bad.focus();
}
