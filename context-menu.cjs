// Builds the Electron menu template for a context menu the renderer sends over IPC ('context-menu').
// Pure: no Electron import, so test/context-menu.test.cjs can check it. main.cjs supplies the accelerator, swatch
// image and click callbacks.
//
// An entry is null (separator) or { id, label, enabled, checked, shortcutId, swatch, submenu }:
// - id: integer, the renderer's handler index; a click reports it through onClick.
// - submenu: a list of entries, one level deep (a submenu inside a submenu is rejected).
// - swatch: '#rrggbb' only; a filled color dot is drawn as the item icon.
// - checked: boolean; shows the native checkmark.
// Unknown fields are ignored.

const MAX_DEPTH = 2;
const MAX_ITEMS = 64;
const MAX_LABEL = 120;
const HEX = /^#[\da-f]{6}$/i;

function invalid(reason) {
  return Object.assign(new Error(`Invalid context menu: ${reason}`), { code: 'EINVAL' });
}

function menuTemplate(entries, { accelerator = () => undefined, swatch = () => undefined, onClick = () => {} } = {}) {
  if (!Array.isArray(entries)) throw invalid('the entries must be a list');
  let count = 0;
  const build = (list, depth) => {
    if (!Array.isArray(list)) throw invalid('a submenu must be a list');
    return list.map(entry => {
      if (++count > MAX_ITEMS) throw invalid(`more than ${MAX_ITEMS} items`);
      if (entry === null) return { type: 'separator' };
      if (!entry || typeof entry !== 'object') throw invalid('an entry must be null or an object');
      if (typeof entry.label !== 'string' || entry.label.length > MAX_LABEL) throw invalid(`a label must be a string of at most ${MAX_LABEL} characters`);
      if (!Number.isInteger(entry.id)) throw invalid('an id must be an integer');
      const item = { label: entry.label, enabled: entry.enabled !== false };
      if (typeof entry.checked === 'boolean') Object.assign(item, { type: 'checkbox', checked: entry.checked });
      if (entry.swatch !== undefined && entry.swatch !== null) {
        if (typeof entry.swatch !== 'string' || !HEX.test(entry.swatch)) throw invalid('a swatch must be a #rrggbb color');
        const icon = swatch(entry.swatch);
        if (icon) item.icon = icon;
      }
      if (entry.submenu !== undefined) {
        if (depth >= MAX_DEPTH) throw invalid(`submenus nest at most ${MAX_DEPTH - 1} level`);
        item.submenu = build(entry.submenu, depth + 1);
      } else {
        item.click = () => onClick(entry.id);
      }
      // Only shown when the caller knows the shortcut; an empty key shows nothing.
      const key = typeof entry.shortcutId === 'string' ? accelerator(entry.shortcutId) : undefined;
      if (key) item.accelerator = key;
      return item;
    });
  };
  return build(entries, 1);
}

// A filled dot with an antialiased edge, as BGRA pixels for nativeImage.createFromBitmap (premultiplied, as Electron
// expects). The default is 32 pixels, shown as 16 points at scaleFactor 2.
function swatchBitmap(hex, size = 32) {
  if (typeof hex !== 'string' || !HEX.test(hex)) throw invalid('a swatch must be a #rrggbb color');
  const red = parseInt(hex.slice(1, 3), 16), green = parseInt(hex.slice(3, 5), 16), blue = parseInt(hex.slice(5, 7), 16);
  const buffer = Buffer.alloc(size * size * 4);
  const center = size / 2, radius = size / 2 - 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const distance = Math.hypot(x + 0.5 - center, y + 0.5 - center);
      const coverage = Math.min(1, Math.max(0, radius + 0.5 - distance));
      const offset = (y * size + x) * 4;
      buffer[offset] = Math.round(blue * coverage);
      buffer[offset + 1] = Math.round(green * coverage);
      buffer[offset + 2] = Math.round(red * coverage);
      buffer[offset + 3] = Math.round(255 * coverage);
    }
  }
  return buffer;
}

module.exports = { menuTemplate, swatchBitmap, MAX_DEPTH, MAX_ITEMS, MAX_LABEL };
