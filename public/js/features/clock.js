// Clock in / out: read the phone's position, then send the form. The server decides; the phone
// only reports where it is and how sure it is (accuracy in metres).
const form = document.querySelector('[data-clock-form]');
if (form) {
  const status = form.querySelector('[data-clock-status]');
  const set = (name, v) => { form.querySelector(`[name=${name}]`).value = v ?? ''; };
  form.addEventListener('submit', (e) => {
    if (form.dataset.located === '1') return; // second pass: really send
    e.preventDefault();
    const submitter = e.submitter;
    const go = () => { form.dataset.located = '1'; form.querySelectorAll('button').forEach((b) => { b.disabled = false; }); form.requestSubmit(submitter); };
    const asking = submitter?.name === 'retry' ? false : form.querySelector('[name=reason]');
    if (asking && !asking.value.trim()) { asking.focus(); status.textContent = 'Write a short reason for the office first.'; return; }
    form.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    if (!('geolocation' in navigator)) { status.textContent = 'This browser cannot share your location.'; ['lat', 'lng', 'accuracy'].forEach((n) => set(n, '')); go(); return; }
    status.textContent = 'Getting your location…';
    navigator.geolocation.getCurrentPosition((p) => {
      set('lat', p.coords.latitude); set('lng', p.coords.longitude); set('accuracy', Math.round(p.coords.accuracy));
      status.textContent = `Location found (± ${Math.round(p.coords.accuracy)} m). Sending…`;
      go();
    }, (err) => {
      ['lat', 'lng', 'accuracy'].forEach((n) => set(n, ''));
      status.textContent = err.code === 1 ? 'Location is blocked for this site. Allow it in your browser settings.' : 'Could not get your location.';
      go();
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  });
}
