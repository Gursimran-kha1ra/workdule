// Site location picker: map pin + radius circle, address lookup, device location.
// Map: Google satellite (companies with the google_maps module and a browser key) or Leaflet with
// OpenStreetMap tiles. The form fields are the source of truth; the map only edits them.
/* global L, google */
const box = document.querySelector('[data-location-picker]');
if (box) init(box);

function init(box) {
  const form = box.closest('form');
  const lat = box.querySelector('[name=latitude]'); const lng = box.querySelector('[name=longitude]');
  const radius = box.querySelector('[name=geofence_radius_m]'); const source = box.querySelector('[name=location_source]');
  const out = box.querySelector('[data-radius-out]'); const status = box.querySelector('[data-geo-status]');
  const csrf = form.querySelector('[name=_csrf]').value;
  const mapEl = box.querySelector('[data-map]');
  const has = () => lat.value !== '' && lng.value !== '';
  const DEFAULT = { lat: 49.2827, lng: -123.1207 }; // Vancouver, until a pin is set
  let map = null; // { draw(p|null, radius, zoom) }

  function set(a, b, src, zoom) {
    lat.value = (+a).toFixed(6); lng.value = (+b).toFixed(6); source.value = src; draw(zoom);
  }
  const draw = (zoom) => map?.draw(has() ? { lat: +lat.value, lng: +lng.value } : null, +radius.value, zoom);
  const onPick = (p) => set(p.lat, p.lng, 'map');

  // --- the two map back-ends, same small interface
  function leafletMap() {
    if (!window.L) return null;
    const start = has() ? [+lat.value, +lng.value] : [DEFAULT.lat, DEFAULT.lng];
    const m = L.map(mapEl, { scrollWheelZoom: false }).setView(start, has() ? 18 : 11);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(m);
    let marker = null; let circle = null;
    m.on('click', (e) => onPick({ lat: e.latlng.lat, lng: e.latlng.lng }));
    return {
      draw(p, r, zoom) {
        if (!p) { marker?.remove(); circle?.remove(); marker = circle = null; return; }
        if (!marker) {
          marker = L.marker([p.lat, p.lng], { draggable: true, keyboard: true, title: 'Site pin' }).addTo(m);
          marker.on('dragend', () => { const q = marker.getLatLng(); onPick({ lat: q.lat, lng: q.lng }); });
          circle = L.circle([p.lat, p.lng], { radius: r, color: '#2d5aa0', weight: 2, fillOpacity: 0.15 }).addTo(m);
        }
        marker.setLatLng([p.lat, p.lng]); circle.setLatLng([p.lat, p.lng]); circle.setRadius(r);
        if (zoom) m.setView([p.lat, p.lng], 18);
      },
    };
  }

  function loadGoogle(key) {
    return new Promise((resolve, reject) => {
      if (window.google?.maps?.Map) { resolve(); return; }
      window.__wdMapsReady = () => resolve();
      const s = document.createElement('script');
      s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly&loading=async&callback=__wdMapsReady`;
      s.async = true; s.onerror = () => reject(new Error('Google Maps did not load'));
      // Google calls this if the key is wrong or not allowed for this address.
      window.gm_authFailure = () => reject(new Error('Google Maps key was refused'));
      document.head.append(s);
    });
  }
  function googleMap() {
    const start = has() ? { lat: +lat.value, lng: +lng.value } : DEFAULT;
    const m = new google.maps.Map(mapEl, {
      center: start, zoom: has() ? 19 : 11, mapTypeId: 'hybrid', tilt: 0, // satellite photo + street names, flat
      streetViewControl: false, fullscreenControl: true, gestureHandling: 'cooperative', clickableIcons: false,
    });
    let marker = null; let circle = null;
    m.addListener('click', (e) => onPick({ lat: e.latLng.lat(), lng: e.latLng.lng() }));
    return {
      draw(p, r, zoom) {
        if (!p) { marker?.setMap(null); circle?.setMap(null); marker = circle = null; return; }
        if (!marker) {
          marker = new google.maps.Marker({ map: m, position: p, draggable: true, title: 'Site pin (drag to the guard post)' });
          marker.addListener('dragend', (e) => onPick({ lat: e.latLng.lat(), lng: e.latLng.lng() }));
          circle = new google.maps.Circle({ map: m, center: p, radius: r, strokeColor: '#ffffff', strokeWeight: 2, fillColor: '#2d5aa0', fillOpacity: 0.25, clickable: false });
        }
        marker.setPosition(p); circle.setCenter(p); circle.setRadius(r);
        if (zoom) { m.setCenter(p); m.setZoom(19); }
      },
    };
  }

  const gkey = box.dataset.gkey;
  if (gkey) {
    box.dataset.mapKind = 'google';
    loadGoogle(gkey).then(() => { map = googleMap(); draw(); }).catch((e) => {
      // Fall back to the free map so the form still works.
      console.warn(e.message);
      box.dataset.mapKind = 'osm';
      mapEl.replaceChildren();
      map = leafletMap(); draw();
      status.textContent = 'Satellite map not available right now; showing the street map.';
    });
  } else {
    box.dataset.mapKind = 'osm';
    map = leafletMap();
  }

  radius.addEventListener('input', () => { out.textContent = radius.value; draw(); });
  [lat, lng].forEach((i) => i.addEventListener('change', () => { source.value = 'manual'; draw(true); }));
  box.querySelector('[data-geo-clear]').addEventListener('click', () => { lat.value = ''; lng.value = ''; source.value = ''; draw(); status.textContent = 'Location cleared: clock-in will not check where guards are.'; });

  box.querySelector('[data-geo-device]').addEventListener('click', () => {
    if (!navigator.geolocation) { status.textContent = 'This browser cannot share its location.'; return; }
    status.textContent = 'Getting your location…';
    navigator.geolocation.getCurrentPosition((p) => {
      set(p.coords.latitude, p.coords.longitude, 'device', true);
      status.textContent = `Pin set to where you are (± ${Math.round(p.coords.accuracy)} m). Drag it to the exact post if needed.`;
    }, () => { status.textContent = 'Could not get your location. Allow location for this site, or use the map.'; }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  });

  const post = async (url, body) => {
    const res = await fetch(url, { method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf, Accept: 'application/json' }, body: JSON.stringify(body) });
    return { ok: res.ok, data: await res.json().catch(() => ({})) };
  };

  box.querySelector('[data-geo-address]').addEventListener('click', async () => {
    const address = form.querySelector('[name=address]')?.value?.trim();
    if (!address) { status.textContent = 'Type the site address first.'; form.querySelector('[name=address]')?.focus(); return; }
    status.textContent = 'Looking up the address…';
    try {
      const { ok, data } = await post('/sites/geocode', { address });
      if (!ok) { status.textContent = data.error || 'Address not found.'; return; }
      const pick = (r) => { set(r.lat, r.lng, 'geocoded', true); status.textContent = `Pin set: ${r.label}. Check it on the map and drag it to the guard post.`; };
      if (data.results.length === 1) { pick(data.results[0]); return; }
      // Several matches: let the person choose; never jump to one silently.
      status.textContent = '';
      const p = document.createElement('p'); p.className = 'mb-1'; p.textContent = `${data.results.length} matches. Pick the right one:`;
      const list = document.createElement('div'); list.className = 'list-group list-group-sm geo-results';
      data.results.forEach((r) => {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'list-group-item list-group-item-action small';
        b.textContent = r.label; b.addEventListener('click', () => pick(r)); list.append(b);
      });
      status.append(p, list);
      list.querySelector('button')?.focus();
    } catch { status.textContent = 'Address lookup failed. Use your current location or the map.'; }
  });

  if (box.dataset.suggest) suggestions({ form, post, status, onChoose: (r) => { set(r.lat, r.lng, 'geocoded', true); status.textContent = `Pin set: ${r.label}. Check it on the map and drag it to the exact guard post.`; } });
  draw();
}

// Google address suggestions under the Address field (combobox pattern; keyboard: ↑ ↓ Enter Esc).
function suggestions({ form, post, status, onChoose }) {
  const input = form.querySelector('[name=address]');
  if (!input) return;
  const list = document.createElement('div');
  list.className = 'list-group place-suggest shadow-sm'; list.id = 'placeSuggest'; list.setAttribute('role', 'listbox'); list.hidden = true;
  input.after(list);
  input.setAttribute('role', 'combobox'); input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', list.id); input.setAttribute('aria-expanded', 'false'); input.setAttribute('autocomplete', 'off');
  input.parentElement.classList.add('position-relative');
  let session = crypto.randomUUID(); let timer = null; let seq = 0; let items = []; let active = -1;

  const close = () => { list.hidden = true; list.replaceChildren(); input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); items = []; active = -1; };
  const highlight = (i) => {
    active = i;
    [...list.children].forEach((el, j) => { el.classList.toggle('active', j === i); el.setAttribute('aria-selected', String(j === i)); });
    if (i >= 0) input.setAttribute('aria-activedescendant', list.children[i].id);
  };
  async function choose(s) {
    close();
    input.value = s.text;
    status.textContent = 'Getting the exact location…';
    const { ok, data } = await post('/sites/places/details', { placeId: s.placeId, session });
    session = crypto.randomUUID(); // a pick ends the billing session
    if (!ok) { status.textContent = data.error || 'Could not get that address.'; return; }
    if (data.result.label) input.value = data.result.label;
    onChoose(data.result);
  }
  async function ask() {
    const q = input.value.trim();
    if (q.length < 3) { close(); return; }
    const mine = ++seq;
    const { ok, data } = await post('/sites/places/suggest', { input: q, session });
    if (mine !== seq) return; // an older answer arriving late
    if (!ok) { close(); status.textContent = data.error || ''; return; }
    items = data.suggestions || [];
    list.replaceChildren(...items.map((s, i) => {
      const b = document.createElement('button');
      b.type = 'button'; b.id = `ps_${i}`; b.className = 'list-group-item list-group-item-action small text-start';
      b.setAttribute('role', 'option'); b.setAttribute('aria-selected', 'false'); b.tabIndex = -1;
      const main = document.createElement('strong'); main.textContent = s.main;
      const sec = document.createElement('span'); sec.className = 'text-muted'; sec.textContent = s.secondary ? ` ${s.secondary}` : '';
      b.append(main, sec);
      b.addEventListener('mousedown', (e) => e.preventDefault()); // keep focus in the field
      b.addEventListener('click', () => choose(s));
      return b;
    }));
    list.hidden = !items.length; input.setAttribute('aria-expanded', String(Boolean(items.length))); active = -1;
  }
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(ask, 300); });
  input.addEventListener('keydown', (e) => {
    if (list.hidden) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); highlight(Math.min(active + 1, items.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); highlight(Math.max(active - 1, 0)); }
    else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); choose(items[active]); }
    else if (e.key === 'Escape') close();
  });
  input.addEventListener('blur', () => setTimeout(close, 150));
  const hint = document.createElement('div'); hint.className = 'form-text'; hint.textContent = 'Start typing: pick the address from the list to place the pin.';
  list.after(hint);
}
