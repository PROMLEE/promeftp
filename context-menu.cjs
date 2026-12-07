// Builds the Electron menu template for a context menu the renderer sends over IPC ('context-menu').
// Pure: no Electron import, so test/context-menu.test.cjs can check it. main.cjs supplies the accelerator and click callbacks.
//
// An entry is null (separator) or { id, label, enabled, checked, shortcutId }:
// - id: integer, the renderer's handler index; a click reports it through onClick.
// - checked: boolean; shows the native checkmark.
// - shortcutId: a catalog shortcut id; its current key is shown beside the label.
// Unknown fields are ignored.

const MAX_ITEMS = 64;
const MAX_LABEL = 120;

function invalid(reason) {
  return Object.assign(new Error(`Invalid context menu: ${reason}`), { code: 'EINVAL' });
}

function menuTemplate(entries, { accelerator = () => undefined, onClick = () => {} } = {}) {
  if (!Array.isArray(entries)) throw invalid('the entries must be a list');
  if (entries.length > MAX_ITEMS) throw invalid(`more than ${MAX_ITEMS} items`);
  return entries.map(entry => {
    if (entry === null) return { type: 'separator' };
    if (!entry || typeof entry !== 'object') throw invalid('an entry must be null or an object');
    if (typeof entry.label !== 'string' || entry.label.length > MAX_LABEL) throw invalid(`a label must be a string of at most ${MAX_LABEL} characters`);
    if (!Number.isInteger(entry.id)) throw invalid('an id must be an integer');
    const item = { label: entry.label, enabled: entry.enabled !== false, click: () => onClick(entry.id) };
    if (typeof entry.checked === 'boolean') Object.assign(item, { type: 'checkbox', checked: entry.checked });
    // Only shown when the caller knows the shortcut; an empty key shows nothing.
    const key = typeof entry.shortcutId === 'string' ? accelerator(entry.shortcutId) : undefined;
    if (key) item.accelerator = key;
    return item;
  });
}

module.exports = { menuTemplate, MAX_ITEMS, MAX_LABEL };
