/**
 * Key names as this computer writes them. The guides and the keymap write
 * Ctrl/Cmd for both platforms. The key chips and the tooltips show the one
 * key that this computer has: Ctrl, or Cmd on a Mac.
 */

const MAC = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform || globalThis.navigator?.userAgent || '');

/** `Ctrl/Cmd+S` reads `Ctrl+S`, or `Cmd+S` on a Mac. */
export function platformKeys(text, mac = MAC) {
  return String(text ?? '').replace(/Ctrl\/Cmd/g, mac ? 'Cmd' : 'Ctrl');
}

/** Write the key chips and the tooltips under `root` for this computer. */
export function localizeKeys(root = globalThis.document) {
  if (!root?.querySelectorAll) return;
  for (const el of root.querySelectorAll('[title*="Ctrl/Cmd"]')) el.title = platformKeys(el.title);
  for (const el of root.querySelectorAll('kbd')) if (el.textContent.includes('Ctrl/Cmd')) el.textContent = platformKeys(el.textContent);
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const KEYS_IN = 'Ctrl/Cmd';

function localizeElement(el) {
  if (el.namespaceURI === SVG_NS) return;
  if (el.title?.includes(KEYS_IN)) el.title = platformKeys(el.title);
  if (el.tagName === 'KBD' && el.textContent.includes(KEYS_IN)) el.textContent = platformKeys(el.textContent);
  localizeKeys(el);
}

/** Localize the page now, and each tooltip or key chip added later. The
 *  drawing (SVG) is not read. */
export function installKeyText(doc = globalThis.document) {
  if (!doc?.documentElement || typeof MutationObserver !== 'function') return;
  localizeKeys(doc);
  new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'attributes') {
        if (record.target.title?.includes(KEYS_IN)) record.target.title = platformKeys(record.target.title);
        continue;
      }
      for (const node of record.addedNodes) if (node.nodeType === 1) localizeElement(node);
    }
  }).observe(doc.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['title'] });
}

/** Keys as key caps, as the keymap shows them: `Shift+Delete / [` reads as
 *  caps joined by + and /. Named gestures and commands (text with spaces)
 *  read as code. */
export function helpKeyNodes(keys) {
  const container = document.createElement('span');
  container.className = 'help-keys';
  keys.split(' / ').forEach((alternative, index) => {
    if (index) container.append(document.createTextNode(' / '));
    const note = alternative.match(/^(.*?)\s+(\([^)]*\))$/);
    const combo = note ? note[1] : alternative;
    // Named gestures and console commands read as text; key combinations get caps.
    if (/\s/.test(combo) && !/^(Arrow keys)$/.test(combo)) {
      const code = document.createElement('code');
      code.textContent = combo;
      container.append(code);
    } else {
      combo.split(/\+(?=.)/).forEach((part, partIndex) => {
        if (partIndex) container.append(document.createTextNode('+'));
        const kbd = document.createElement('kbd');
        kbd.textContent = part;
        container.append(kbd);
      });
    }
    if (note) container.append(document.createTextNode(` ${note[2]}`));
  });
  return container;
}
