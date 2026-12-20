/**
 * The browser-only build as an app of the device: the service worker that
 * opens it without a network (service-worker.js), and the Home Screen of an
 * iPad or an iPhone. An app there has a storage of its own: it does not see
 * the designs that the browser's page saved.
 */

/** Whether this page runs as an app, not in a browser's tab. */
export const runsAsApp = () => globalThis.navigator?.standalone === true || !!globalThis.matchMedia?.('(display-mode: standalone)').matches;

/** An iPad or an iPhone: an iPad says that it is a Mac with a touch screen. */
export function appleTouchDevice({ platform = '', maxTouchPoints = 0 } = globalThis.navigator || {}) {
  return /^(iPad|iPhone|iPod)/.test(platform) || (platform === 'MacIntel' && maxTouchPoints > 1);
}

/** Whether the designs are safer in an app on the Home Screen. */
export const wantsHomeScreen = () => appleTouchDevice() && !runsAsApp();

/** Whether a PDF is made of pictures (picture-pdf.js): an app on the Home
 *  Screen opens no print dialog. */
export const writesPicturePdf = () => appleTouchDevice() && runsAsApp();

export const HOME_SCREEN_ADVICE = 'Safari can delete the data of a site that you do not open for 7 days. To keep your designs, tap Share, then Add to Home Screen, and use that app. The app does not see designs that you save here: copy them to Files first, then open them in the app.';

/** The color of the phone's status bar and of the browser's bars: the color
 *  of the top bar, in the light or the dark theme. */
export function syncThemeColor() {
  const bar = document.querySelector('.toolbar');
  if (!bar) return;
  let meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'theme-color';
    document.head.append(meta);
  }
  meta.content = getComputedStyle(bar).backgroundColor;
}

/** A page of a web host gets its app manifest and the service worker; a page
 *  opened from a file can have neither. */
export function installWebApp() {
  if (!globalThis.__MOSFETEER_BROWSER_ONLY || !/^https?:$/.test(window.location.protocol)) return;
  const manifest = document.createElement('link');
  manifest.rel = 'manifest';
  manifest.href = 'manifest.webmanifest';
  document.head.append(manifest);
  // Without it the app works, but only with a network.
  navigator.serviceWorker?.register('service-worker.js').catch(() => {});
  // Two fingers on a toolbar or a window zoom the page in Safari. An app has
  // no control that takes that zoom back.
  if (runsAsApp()) document.addEventListener('gesturestart', (ev) => ev.preventDefault());
}
