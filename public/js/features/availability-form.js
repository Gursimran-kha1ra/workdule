// Unavailability form: show the date or the weekday field, and the times unless "All day".
document.querySelectorAll('[data-availability-form]').forEach((form) => {
  const sync = () => {
    const kind = form.querySelector('[name=kind]:checked')?.value || 'date';
    form.querySelectorAll('[data-kind]').forEach((el) => { el.hidden = el.dataset.kind !== kind; });
    form.querySelector('[data-times]').hidden = form.querySelector('[name=all_day]').checked;
  };
  form.addEventListener('change', sync);
  sync();
});
