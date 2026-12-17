// Runs on every page.
import { showServerToasts } from './core/toast.js';
import { ripples } from './core/motion.js';
import { confirmForms, focusFirstError } from './core/form.js';

showServerToasts();
ripples();
confirmForms();
focusFirstError();

// Installable app (Add to Home Screen) + offline page. The service worker never caches data.
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname.endsWith('localhost'))) {
  navigator.serviceWorker.register('/sw.js').catch(() => { /* not critical */ });
}
