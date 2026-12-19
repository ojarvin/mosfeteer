/**
 * Files out of the browser: the share sheet on a tablet or a phone, where the
 * reader picks Files, AirDrop, or Mail, and a download elsewhere.
 */

/** Save `contents` (text or a Blob) as a download. */
export function downloadFile(contents, name, type) {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof Blob === 'undefined') {
    throw new Error('browser downloads are unavailable in this environment');
  }
  const url = URL.createObjectURL(contents instanceof Blob ? contents : new Blob([contents], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.style.display = 'none';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** Whether this browser gives files to other apps through its share sheet: a
 *  touch device that has no file picker for saving. */
function usesShareSheet(files, { navigator: nav, window: win }) {
  return nav?.maxTouchPoints > 0 && typeof win?.showSaveFilePicker !== 'function' && typeof nav.share === 'function' && !!nav.canShare?.({ files });
}

/**
 * Give `items` ([{ name, contents, type }]) to the reader. `download(contents,
 * name, type)` is the way without a share sheet. Resolves 'shared' or
 * 'downloaded'; a share sheet that is closed fails with code `canceled`.
 */
export async function giveFiles(items, { download = downloadFile, navigator: nav = globalThis.navigator, window: win = globalThis.window } = {}) {
  const files = typeof File === 'function' ? items.map(({ name, contents, type }) => new File([contents], name, { type })) : [];
  if (files.length && usesShareSheet(files, { navigator: nav, window: win })) {
    try {
      await nav.share({ files });
      return 'shared';
    } catch (error) {
      if (error?.name === 'AbortError') throw Object.assign(new Error('save canceled'), { code: 'canceled' });
      // The tap is too long ago for the share sheet: download instead.
    }
  }
  for (const { name, contents, type } of items) download(contents, name, type);
  return 'downloaded';
}
