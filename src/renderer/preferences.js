const api = window.promeftp;
const isWindows = api.windows === true;
const byId = id => document.getElementById(id);
if (isWindows) byId('openssh-keychain').closest('label').hidden = true;
const terminalDialog = byId('preferences-window');
const terminalForm = byId('terminal-form');
let terminalPreferences = defaultTerminal;
function showError(error) {
  const message = byId('preferences-error');
  message.textContent = error.message;
  message.hidden = false;
}
// The default for the list renderers: a load is current unless refreshPamPreferences has started a newer one.
const isAuthenticationVisible = () => true;
// Rows in the authentication lists: text on the left, a ⋯ menu on the right. The menu is positioned with fixed
// coordinates when it opens, so the settings scroll area does not clip it.
let authUndoTimer = 0;
let otpSnapshot = { entries: [], globalOtpId: '' };
const authDescribe = entry => entry.prompt || '';
// Places an open menu under its ⋯ button, or above it when there is no room below. A menu whose button scrolled
// out of view closes.
function placeAuthMenu(more, menu) {
  const rect = more.getBoundingClientRect();
  if (rect.bottom < 0 || rect.top > innerHeight) { menu.hidden = true; more.setAttribute('aria-expanded', 'false'); return; }
  menu.style.position = 'fixed';
  menu.style.right = Math.max(8, innerWidth - rect.right) + 'px';
  menu.style.top = rect.bottom + 4 + 'px';
  const height = menu.offsetHeight;
  if (rect.bottom + 4 + height > innerHeight - 8) menu.style.top = Math.max(8, rect.top - height - 4) + 'px';
}
function openAuthMenu(more, menu) {
  more.scrollIntoView({ block: 'nearest' });
  menu.hidden = false;
  more.setAttribute('aria-expanded', 'true');
  placeAuthMenu(more, menu);
}
function closeAuthMenus(except) {
  for (const menu of document.querySelectorAll('.auth-menu:not([hidden])')) {
    if (menu === except) continue;
    menu.hidden = true;
    menu.parentElement.querySelector('.icon-button')?.setAttribute('aria-expanded', 'false');
  }
}
document.addEventListener('click', event => {
  for (const menu of document.querySelectorAll('.auth-menu:not([hidden])')) {
    if (!menu.parentElement.contains(event.target)) closeAuthMenus(menu);
  }
}, true);
byId('settings-content').addEventListener('scroll', () => {
  for (const menu of document.querySelectorAll('.auth-menu:not([hidden])')) placeAuthMenu(menu.parentElement.querySelector('.icon-button'), menu);
}, { passive: true });
// Edit (optional), then the ⋯ menu. Each menu item closes the menu before it runs.
function rowActions(items, edit) {
  const actions = document.createElement('div');
  actions.className = 'auth-row-actions';
  const menu = document.createElement('div');
  menu.className = 'auth-menu';
  menu.hidden = true;
  const more = iconButton('more', 'More actions', () => { if (menu.hidden) openAuthMenu(more, menu); else closeAuthMenus(menu); });
  more.setAttribute('aria-expanded', 'false');
  for (const [label, action] of items) menu.append(button(label, () => { menu.hidden = true; action(); }));
  if (edit) actions.append(button(edit[0], edit[1]));
  actions.append(more, menu);
  return actions;
}
function authRow(entry, kind) {
  const row = document.createElement('div');
  row.className = 'auth-row';
  const text = document.createElement('div');
  text.className = 'auth-row-text';
  if (kind === 'global') {
    const badge = document.createElement('span');
    badge.className = 'auth-badge';
    badge.textContent = t(entry.match === 'regex' ? 'Regular expression' : 'Exact match');
    text.append(badge);
  }
  const question = document.createElement('strong');
  question.textContent = authDescribe(entry);
  question.title = question.textContent;
  text.append(question);
  if (kind === 'host') {
    const host = document.createElement('small');
    host.textContent = entry.host;
    text.append(host);
  }
  const items = [];
  if (kind === 'host') items.push([t('Move to All Hosts'), () => moveAuthReply(entry)]);
  items.push([t('Delete'), () => deleteAuthEntry(kind, entry)]);
  row.append(text, rowActions(items, [t('Edit'), () => openAuthEditor(kind, entry)]));
  return row;
}
function authEmpty(message) {
  const empty = document.createElement('p');
  empty.className = 'auth-empty';
  empty.textContent = t(message);
  return empty;
}
async function refreshAuthLists() {
  await Promise.all([renderSavedAuthReplies(), renderGlobalAuthRules(), refreshOtpCommands()]);
}
// OTP commands: name, command and question. The badge marks the command used for all hosts.
async function refreshOtpCommands(isCurrent = isAuthenticationVisible) {
  const snapshot = await api['otp-list']();
  if (!isCurrent()) return;
  otpSnapshot = snapshot;
  byId('otp-list').replaceChildren(...(snapshot.entries.length
    ? snapshot.entries.map(entry => otpRow(entry))
    : [authEmpty('No OTP commands yet. Add one here, then choose it for a bookmark or for all hosts.')]));
}
function otpRow(entry) {
  const row = document.createElement('div');
  row.className = 'auth-row';
  const text = document.createElement('div');
  text.className = 'auth-row-text';
  const global = entry.id === otpSnapshot.globalOtpId;
  if (global) {
    const badge = document.createElement('span');
    badge.className = 'auth-badge';
    badge.textContent = t('All hosts');
    text.append(badge);
  }
  const name = document.createElement('strong');
  name.textContent = entry.name;
  const command = document.createElement('small');
  command.className = 'otp-command';
  command.textContent = entry.kind === 'totp' ? t('Built-in TOTP') : entry.convertible ? 'oathtool ••••' : entry.command || t('Set a command for this device.');
  const question = document.createElement('small');
  question.textContent = t(entry.match === 'regex' ? 'Regular expression' : 'Exact match') + ': ' + entry.prompt;
  text.append(name, command, question);
  row.append(text, rowActions([
    [t('Edit'), () => openOtpEditor(entry)],
    [t(global ? 'Stop Using for All Hosts' : 'Use for All Hosts'), () => setGlobalOtp(global ? '' : entry.id)],
    [t('Delete'), () => deleteOtp(entry)],
  ]));
  return row;
}
async function setGlobalOtp(id) {
  try {
    await api['set-global-otp'](id);
    await refreshOtpCommands();
  } catch (error) { byId('otp-message').textContent = error.message; }
}
async function deleteOtp(entry) {
  if (entry.kind === 'totp' && !confirm(t('Delete this TOTP key? This cannot be undone.'))) return;
  const wasGlobal = entry.id === otpSnapshot.globalOtpId;
  try { await api['remove-otp-command'](entry.id); }
  catch (error) { byId('otp-message').textContent = error.message; return; }
  await refreshOtpCommands();
  if (entry.kind === 'totp') return;
  // Bookmarks that used the entry fall back to the all-host command until the entry is restored.
  showAuthUndo(t('Deleted'), async () => {
    await api['save-otp-command']({ id: entry.id, name: entry.name, command: entry.command, otherCommand: entry.otherCommand, prompt: entry.prompt, match: entry.match, useForAll: wasGlobal });
    await refreshOtpCommands();
  });
}
// The regex helper in both auth editors (OTP commands and All-Host rules). It holds a sample question, a live result from
// the app's own matcher (check-auth-question), Make Pattern from Sample, and click-to-insert examples. The editor passes
// accessors for its matching mode and pattern field; setMatch and setPattern change the editor's fields.
const REGEX_EXAMPLES = [
  { label: 'Common OTP prompts', pattern: '^(OTP|Verification code|One-time password).*:\\s*$' },
  { label: 'Enter OTP or code', pattern: '^Enter (OTP|code).*:\\s*$' },
  { label: 'Any question with OTP or code', pattern: '^.*\\b(OTP|code)\\b.*:\\s*$' },
  { label: 'Prompt with a counter, such as [3/3]', pattern: '^(Verification|Security) code\\s*\\[\\d+/\\d+\\]:\\s*$' },
];
function createRegexHelper({ getMatch, getPattern, setPattern, setMatch }) {
  const element = document.createElement('div');
  element.className = 'regex-helper';
  const sample = document.createElement('input');
  sample.maxLength = 1000;
  sample.autocomplete = 'off';
  sample.spellcheck = false;
  sample.placeholder = t('Paste the question the server shows, e.g. "Verification code: "');
  sample.setAttribute('aria-label', t('Test question'));
  const sampleRow = document.createElement('label');
  sampleRow.className = 'regex-sample';
  sampleRow.textContent = t('Test question');
  sampleRow.append(sample);
  const result = document.createElement('small');
  result.className = 'regex-result';
  result.setAttribute('aria-live', 'polite');
  const make = button(t('Make Pattern from Sample'), async () => {
    try {
      const pattern = await api['build-auth-pattern'](sample.value);
      if (!pattern) return;
      setMatch('regex');
      setPattern(pattern);
      await update();
    } catch (error) { result.textContent = error.message; }
  });
  make.className = 'regex-make';
  const examples = document.createElement('details');
  examples.className = 'regex-examples';
  const summary = document.createElement('summary');
  summary.textContent = t('Regex examples');
  const list = document.createElement('div');
  list.className = 'regex-example-list';
  for (const example of REGEX_EXAMPLES) {
    const insert = button('', () => {
      setMatch('regex');
      setPattern(example.pattern);
      update();
    });
    insert.className = 'regex-example';
    const label = document.createElement('span');
    label.textContent = t(example.label);
    const code = document.createElement('code');
    code.textContent = example.pattern;
    insert.append(label, code);
    list.append(insert);
  }
  examples.append(summary, list);
  element.append(sampleRow, result, make, examples);
  // Each call gets a number; only the newest answer is shown, so a slow reply cannot overwrite a newer one.
  let latest = 0;
  async function update() {
    const current = ++latest;
    make.disabled = !sample.value.trim();
    if (!sample.value || !getPattern().trim()) { result.textContent = ''; result.dataset.state = ''; return; }
    let outcome;
    try { outcome = await api['check-auth-question']({ match: getMatch(), pattern: getPattern(), sample: sample.value }); }
    catch (error) { outcome = { valid: false, reason: error.message }; }
    if (current !== latest) return;
    if (!outcome.valid) {
      result.dataset.state = 'invalid';
      result.textContent = t('Invalid regular expression') + ': ' + outcome.reason;
    } else {
      result.dataset.state = outcome.matches ? 'match' : 'miss';
      result.textContent = outcome.matches ? '✓ ' + t('Matches') : '✗ ' + t('Does not match');
    }
  }
  sample.addEventListener('input', update);
  update();
  return { element, update, clear: () => { sample.value = ''; update(); } };
}

// The OTP setup guide: the one place the guide's address lives.
const OTP_GUIDE_URL = 'https://www.promleeblog.com/blog/post/514-oathtool-totp-macos';
byId('otp-guide-link').addEventListener('click', () => api['open-link'](OTP_GUIDE_URL).catch(showError));

// The regex helper in the OTP editor, built for each open so its labels use the current language.
let otpRegex = null;
function mountOtpRegexHelper() {
  const form = byId('otp-editor-form');
  otpRegex = createRegexHelper({
    getMatch: () => form.elements.namedItem('match').value,
    getPattern: () => form.elements.namedItem('prompt').value,
    setPattern: value => { form.elements.namedItem('prompt').value = value; },
    setMatch: value => { form.elements.namedItem('match').value = value; },
  });
  byId('otp-regex-slot').replaceChildren(otpRegex.element);
}
function updateOtpSource() {
  const form = byId('otp-editor-form');
  const builtin = byId('otp-source').value === 'totp';
  for (const field of ['command', 'otherCommand']) form.elements.namedItem(field).closest('label').hidden = builtin;
  form.elements.namedItem('command').required = !builtin;
  const converting = builtin && form.dataset.original === 'shell' && !!form.dataset.id;
  const linked = converting && Boolean(form.dataset.macLabel);
  const importing = linked && !isWindows && byId('otp-keychain').checked;
  byId('otp-keychain').closest('label').hidden = !linked || isWindows;
  byId('otp-import-help').hidden = !linked || (!importing && !isWindows);
  byId('otp-import-help').textContent = isWindows ? t('Import this entry on the original Mac.') :
    t('Use the service and account shown in Keychain Access. Run the original command for a current code. Saving verifies it before replacing both commands.');
  for (const id of ['otp-service','otp-account']) {
    byId(id).closest('label').hidden = !importing;
    byId(id).required = importing;
  }
  byId('otp-test').closest('.otp-test').hidden = importing;
  form.querySelector('button.primary').textContent = importing ? t('Import TOTP') : t('Save');
  const auto = !importing && converting && form.dataset.convertible === 'true';
  byId('otp-seed').closest('label').hidden = !builtin || importing;
  if (importing) byId('otp-seed').value = '';
  byId('otp-seed').required = !importing && builtin && (!form.dataset.id || (converting && !auto));
  byId('otp-preserve').hidden = !builtin || !form.dataset.id || converting;
  byId('otp-convert').hidden = !converting || importing;
  byId('otp-convert').textContent = auto ? t('Leave the key empty to convert the saved oathtool command. Saving removes both shell commands.') : t('Enter the original TOTP key or URI and a current code.');
  byId('otp-current').closest('label').hidden = !converting || auto;
  byId('otp-current').required = converting && !auto;
  byId('otp-current').value = '';
  byId('otp-test-code').textContent = '';
  if (!builtin) byId('otp-seed').value = '';
}
byId('otp-keychain').addEventListener('change', updateOtpSource);
byId('otp-source').addEventListener('change', updateOtpSource);
function openOtpEditor(entry) {
  closeAuthMenus();
  const dialog = byId('otp-editor-dialog');
  const form = byId('otp-editor-form');
  byId('otp-editor-title').textContent = t(entry ? 'Edit OTP Command' : 'Add OTP Command');
  form.elements.namedItem('name').value = entry?.name || '';
  form.elements.namedItem('command').value = entry?.command || '';
  form.elements.namedItem('otherCommand').value = entry?.otherCommand || '';
  byId('otp-other-os').textContent = isWindows ? 'macOS' : 'Windows';
  form.elements.namedItem('match').value = entry?.match === 'regex' ? 'regex' : 'exact';
  form.elements.namedItem('prompt').value = entry?.prompt || '';
  form.elements.namedItem('useForAll').checked = Boolean(entry && entry.id === otpSnapshot.globalOtpId);
  form.dataset.id = entry?.id || '';
  byId('otp-source').value = entry?.kind === 'totp' ? 'totp' : 'shell';
  form.dataset.macLabel = entry?.macLabel || '';
  byId('otp-keychain').checked = !isWindows && !!entry?.macLabel;
  byId('otp-account').value = form.dataset.macLabel;
  byId('otp-service').value = '';
  form.dataset.original = byId('otp-source').value;
  form.dataset.convertible = String(entry?.convertible === true);
  byId('otp-source').disabled = entry?.kind === 'totp';
  byId('otp-seed').value = '';
  updateOtpSource();
  mountOtpRegexHelper();
  byId('otp-test-code').textContent = '';
  byId('otp-editor-message').textContent = '';
  otpRegex.update();
  dialog.showModal();
  form.elements.namedItem('name').focus();
}
byId('add-otp').addEventListener('click', () => openOtpEditor(null));
byId('otp-editor-cancel').addEventListener('click', () => byId('otp-editor-dialog').close());
byId('otp-editor-dialog').addEventListener('close', () => { byId('otp-current').value = ''; byId('otp-seed').value = ''; byId('otp-test-code').textContent = ''; });
byId('otp-editor-form').elements.namedItem('match').addEventListener('change', () => otpRegex?.update());
byId('otp-editor-form').elements.namedItem('prompt').addEventListener('input', () => otpRegex?.update());
byId('otp-test').addEventListener('click', async () => {
  const form = byId('otp-editor-form');
  byId('otp-test-code').textContent = '';
  byId('otp-editor-message').textContent = '';
  try {
    const { code } = await api['test-otp-command'](byId('otp-source').value === 'totp'
      ? { kind: 'totp', id: form.dataset.id, seed: byId('otp-seed').value, currentCode: byId('otp-current').value, convert: Boolean(form.dataset.id && form.dataset.original === 'shell') } : form.elements.namedItem('command').value);
    byId('otp-test-code').textContent = t('Code') + ': ' + code.slice(0, Math.ceil(code.length / 2)) + ' ' + code.slice(Math.ceil(code.length / 2));
  } catch (error) { byId('otp-editor-message').textContent = error.message; }
});
byId('otp-editor-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = byId('otp-editor-form');
  const message = byId('otp-editor-message');
  const save = form.querySelector('button.primary');
  save.disabled = true;
  try {
    await api['save-otp-command']({
      id: form.dataset.id || undefined,
      name: form.elements.namedItem('name').value,
      ...(byId('otp-source').value === 'totp' && { kind: 'totp', seed: byId('otp-seed').value, currentCode: byId('otp-current').value, convert: Boolean(form.dataset.id && form.dataset.original === 'shell') }),
      ...(byId('otp-source').value === 'totp' && byId('otp-keychain').checked && {
        keychainImport: { service: byId('otp-service').value, account: byId('otp-account').value, code: byId('otp-current').value },
      }),
      command: form.elements.namedItem('command').value,
      ...((form.dataset.id || form.elements.namedItem('otherCommand').value) && { otherCommand: form.elements.namedItem('otherCommand').value }),
      prompt: form.elements.namedItem('prompt').value,
      match: form.elements.namedItem('match').value,
      useForAll: form.elements.namedItem('useForAll').checked,
    });
    byId('otp-editor-dialog').close();
    await refreshOtpCommands();
    byId('otp-message').textContent = t('Saved');
  } catch (error) { message.textContent = error.message; }
  finally { save.disabled = false; }
});
async function renderSavedAuthReplies(isCurrent = isAuthenticationVisible) {
  const entries = await api['saved-auth-replies']();
  if (!isCurrent()) return;
  byId('saved-auth-list').replaceChildren(...(entries.length
    ? entries.map(entry => authRow(entry, 'host'))
    : [authEmpty('No saved answers. After a successful sign-in, choose Save Answer to add one here.')]));
}
async function renderGlobalAuthRules(isCurrent = isAuthenticationVisible) {
  const rules = await api['global-auth-rules']();
  if (!isCurrent()) return;
  byId('global-auth-list').replaceChildren(...(rules.length
    ? rules.map(rule => authRow(rule, 'global'))
    : [authEmpty('No rules yet. Add a rule to answer a question on every connection.')]));
}
async function moveAuthReply(entry) {
  try {
    if (await api['move-auth-reply-to-global'](entry.id)) await refreshAuthLists();
  } catch (error) { byId('saved-auth-message').textContent = error.message; }
}
async function deleteAuthEntry(kind, entry) {
  const message = byId('saved-auth-message');
  // Keep the answer only long enough to restore a deleted global rule.
  const answer = kind === 'global' ? await api['reveal-auth-answer']('global', entry.id).catch(() => null) : null;
  try {
    if (kind === 'global') await api['remove-global-auth-rule'](entry.id);
    else await api['remove-auth-reply'](entry.id);
  } catch (error) { message.textContent = error.message; return; }
  await refreshAuthLists();
  const undo = answer === null ? null : async () => {
    await api['save-global-auth-rule'](entry.prompt, answer, undefined, entry.match || 'exact');
    await refreshAuthLists();
  };
  showAuthUndo(t('Deleted'), undo);
}
function showAuthUndo(text, undo) {
  const box = byId('auth-undo');
  clearTimeout(authUndoTimer);
  box.replaceChildren();
  const label = document.createElement('span');
  label.textContent = text;
  box.append(label);
  if (undo) box.append(button(t('Undo'), async () => { box.hidden = true; await undo(); }));
  box.hidden = false;
  authUndoTimer = setTimeout(() => { box.hidden = true; }, 5000);
}
function openAuthEditor(kind, entry) {
  closeAuthMenus();
  const dialog = byId('auth-editor-dialog');
  const form = byId('auth-editor-form');
  const isNew = !entry;
  byId('auth-editor-title').textContent = kind === 'global'
    ? t(isNew ? 'New Rule' : 'Edit Rule') : t('Edit Saved Answer');
  form.replaceChildren();
  const message = document.createElement('p');
  message.className = 'error';
  message.setAttribute('role', 'status');
  const match = document.createElement('select');
  match.setAttribute('aria-label', t('Question matching'));
  match.append(new Option(t('Exact match'), 'exact'), new Option(t('Regular expression'), 'regex'));
  match.value = entry?.match === 'regex' ? 'regex' : 'exact';
  match.disabled = kind !== 'global';
  const question = document.createElement('input');
  question.value = entry?.prompt || '';
  question.maxLength = 1000;
  question.required = kind === 'global';
  question.setAttribute('aria-label', t('PAM question or pattern'));
  question.placeholder = match.value === 'regex' ? t('Question pattern, e.g. ^OTP code.*:$') : t('Exact PAM question');
  const answer = document.createElement('input');
  answer.type = 'password';
  answer.autocomplete = 'off';
  answer.required = isNew;
  answer.placeholder = isNew ? t('Answer') : t('New answer (optional)');
  answer.setAttribute('aria-label', t('Global PAM answer'));
  const helper = createRegexHelper({
    getMatch: () => match.value,
    getPattern: () => question.value,
    setPattern: value => { question.value = value; },
    setMatch: value => { match.value = value; updateTest(); },
  });
  const updateTest = () => {
    question.placeholder = match.value === 'regex' ? t('Question pattern, e.g. ^OTP code.*:$') : t('Exact PAM question');
    helper.update();
  };
  match.addEventListener('change', updateTest);
  question.addEventListener('input', updateTest);
  const cancel = button(t('Cancel'), () => dialog.close());
  const save = document.createElement('button');
  save.type = 'submit';
  save.className = 'primary';
  save.textContent = t('Save');
  const actions = document.createElement('div');
  actions.className = 'actions';
  actions.append(cancel, save);
  if (kind === 'global') {
    for (const [label, control] of [['Question matching', match], ['PAM question or pattern', question]]) {
      const row = document.createElement('label');
      row.textContent = t(label);
      row.append(control);
      form.append(row);
    }
    form.append(helper.element);
  } else {
    // A saved answer is tied to its question; the question is shown, not edited.
    const row = document.createElement('div');
    row.className = 'auth-static-field';
    const label = document.createElement('span');
    label.textContent = t('Question');
    const text = document.createElement('p');
    text.className = 'auth-static-question';
    text.textContent = entry.prompt || '';
    row.append(label, text);
    form.append(row);
  }
  form.append(passwordField(answer));
  form.append(message, actions);
  form.onsubmit = async event => {
    event.preventDefault();
    save.disabled = true;
    try {
      if (kind === 'global') {
        await api['save-global-auth-rule'](question.value, answer.value, entry?.id, match.value);
      } else if (answer.value) {
        await api['update-auth-reply'](entry.id, answer.value);
      } else {
        dialog.close();
        return;
      }
      dialog.close();
      await refreshAuthLists();
      byId('saved-auth-message').textContent = t('Saved');
    } catch (error) { message.textContent = error.message; }
    finally { save.disabled = false; }
  };
  dialog.showModal();
  (kind === 'global' ? question : answer).focus();
}
byId('add-global-auth').addEventListener('click', () => openAuthEditor('global'));
// The close event runs as a later task, so a dialog opened again in the meantime keeps its form.
byId('auth-editor-dialog').addEventListener('close', () => { if (!byId('auth-editor-dialog').open) byId('auth-editor-form').replaceChildren(); });

const settingsPages = [...terminalDialog.querySelectorAll('[data-settings-page]')];
function showSettingsPage(page) {
  for (const button of settingsPages) {
    const selected = button.dataset.settingsPage === page;
    button.setAttribute('aria-selected', String(selected));
    button.tabIndex = selected ? 0 : -1;
  }
  for (const panel of terminalDialog.querySelectorAll('[data-settings-panel]')) {
    panel.hidden = panel.dataset.settingsPanel !== page;
  }
  byId('settings-content').scrollTop = 0;
  byId('settings-actions').hidden = !['general', 'terminal'].includes(page);
  if (page === 'authentication') refreshPamPreferences();
  else clearPamPreferences();
  if (page === 'general') refreshConflictPolicy().catch(showError);
  if (page === 'about') refreshUpdateStatus().catch(showError);
  if (page === 'shortcuts') renderShortcutPreferences().catch(showError);
  if (page === 'sync') byId('settings-sync').dispatchEvent(new Event('sync-visible'));
  if (page === 'agent') byId('settings-agent').dispatchEvent(new Event('agent-visible'));
}
for (const [index, button] of settingsPages.entries()) {
  button.addEventListener('click', () => showSettingsPage(button.dataset.settingsPage));
  button.addEventListener('keydown', event => {
    const delta = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    if (!delta && !['Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? settingsPages.length - 1
      : (index + delta + settingsPages.length) % settingsPages.length;
    settingsPages[next].focus();
    showSettingsPage(settingsPages[next].dataset.settingsPage);
  });
}
for (const button of document.querySelectorAll('[data-about-link]')) {
  button.addEventListener('click', () => api['open-link'](
    'https://github.com/PROMLEE/promeftp/' + button.dataset.aboutLink
  ).catch(showError));
}
byId('preferences-sponsors').addEventListener('click', () => api['open-sponsors']().catch(showError));
byId('preferences-project-license').addEventListener('click', () => api['open-project-license']().then(error => {
  if (error) showError(error);
}).catch(showError));
byId('preferences-license-notices').addEventListener('click', () => api['open-license-notices']().then(error => {
  if (error) showError(error);
}).catch(showError));
let aboutCopyText = '';
function renderAbout(info) {
  const architecture = info.architecture === 'arm64' ? 'Apple Silicon' : info.architecture;
  byId('preferences-version').textContent = `${t('Version')} ${info.version} (${architecture})`;
  // Bug reports need the version, build, macOS release and CPU type in one paste.
  aboutCopyText = `PromeFTP ${info.version} (${info.build}) · macOS ${info.systemVersion} · ${info.architecture}`;
}
byId('preferences-copy-info').addEventListener('click', async event => {
  const button = event.currentTarget;
  try {
    await api['write-clipboard'](aboutCopyText);
    button.textContent = t('Copied');
    setTimeout(() => { button.textContent = t('Copy'); }, 1500);
  } catch (error) { showError(error); }
});
let aboutInfo;
async function refreshUpdateStatus() {
  if (!aboutInfo || aboutInfo.automatic === null) return;
  const { lastCheck, phase, percent, installed, failure } = await api['update-status']();
  if (isWindows) {
    byId('automatic-label').textContent = t('Download updates automatically');
    byId('preferences-automatic').closest('label').hidden = !installed;
    byId('update-note').textContent = installed ? t('Confirm before restarting. Updates wait for sessions, transfers and saves.') : t('Download the new ZIP and replace the extracted folder.');
    byId('preferences-check').disabled = Boolean(phase);
  }
  const label = byId('preferences-last-check');
  if (phase) {
    label.textContent = phase === 'downloading' ? t('Download') + ' · ' + percent + '%' :
      phase === 'ready' ? t('Update ready') : t('Checking for updates…');
    return;
  }
  if (isWindows && failure) {
    label.textContent = [t(failure.message), failure.code].filter(Boolean).join(' · ');
    return;
  }
  label.textContent = lastCheck
    ? t('Last update check') + ' · ' + new Date(lastCheck).toLocaleString(document.documentElement.lang)
    : t('No update checks yet');
}
window.addEventListener('focus', () => {
  if (!byId('settings-about').hidden) refreshUpdateStatus().catch(showError);
});
if (isWindows) setInterval(() => {
  if (!document.hidden && !byId('settings-about').hidden) refreshUpdateStatus().catch(showError);
}, 1000);
const updateAutomatic = byId('preferences-automatic');
updateAutomatic.addEventListener('change', async () => {
  updateAutomatic.disabled = true;
  try { updateAutomatic.checked = await api['set-automatic-updates'](updateAutomatic.checked); }
  catch (error) { updateAutomatic.checked = !updateAutomatic.checked; showError(error); }
  finally { updateAutomatic.disabled = false; }
});
byId('preferences-check').addEventListener('click', async () => {
  try {
    await api['check-for-updates']();
    await refreshUpdateStatus();
  } catch (error) { showError(error); }
});
byId('preferences-config').addEventListener('click', () => {
  api['open-config-from-preferences']().catch(showError);
});
const fontSelect = byId('terminal-fonts');
const customFont = terminalForm.elements.font;
function selectedFont() { return fontSelect.value || customFont.value.trim() || defaultTerminal.font; }
function renderFontChoices(fonts, preferred) {
  const system = new Option(t('System Monospace'), 'system-monospace');
  const custom = new Option(t('Custom font…'), '');
  fontSelect.replaceChildren(system, ...fonts.map(font => new Option(font, font)), custom);
  fontSelect.value = Array.from(fontSelect.options).some(option => option.value === preferred) ? preferred : '';
  customFont.value = preferred === 'system-monospace' ? '' : preferred;
  refreshTerminalControls();
}
function refreshTerminalControls() {
  byId('custom-font-row').hidden = fontSelect.value !== '';
  const unlimited = terminalForm.elements.scrollbackMode.value === 'unlimited';
  terminalForm.elements.scrollback.disabled = unlimited;
  byId('scrollback-limit-row').hidden = unlimited;
  byId('scrollback-help').textContent = t(unlimited
    ? 'Output stays in memory while the session is open and is never discarded. Closing the session clears it.'
    : 'Keeps the newest lines in memory. Older lines are discarded at the limit. Output is cleared when the session closes.');
  byId('opacity-value').value = terminalForm.elements.opacity.value + '%';
  byId('terminal-font-preview').style.fontFamily = terminalFont(selectedFont());
}
customFont.addEventListener('input', refreshTerminalControls);
fontSelect.addEventListener('change', refreshTerminalControls);
for (const radio of terminalForm.elements.scrollbackMode) radio.addEventListener('change', refreshTerminalControls);
terminalForm.elements.opacity.addEventListener('input', refreshTerminalControls);

async function initializePreferences({ keepPage = false } = {}) {
  const [appearance, info, settings] = await Promise.all([
    api.appearance(), api['application-info'](), api['preferences-data'](),
  ]);
  setLocale(settings.locale);
  terminalPreferences = { ...defaultTerminal, ...settings.terminal };
  terminalForm.elements.appearance.value = appearance;
  terminalForm.elements.language.value = settings.language;
  aboutInfo = info;
  renderAbout(info);
  renderFontChoices(info.fonts, terminalPreferences.font);
  byId('preferences-check').hidden = info.automatic === null;
  byId('preferences-updates').hidden = info.automatic === null;
  updateAutomatic.checked = info.automatic === true;
  for (const key of ['size', 'scrollback']) terminalForm.elements[key].value = terminalPreferences[key];
  terminalForm.elements.opacity.value = terminalPreferences.opacity;
  terminalForm.elements.optionMeta.checked = terminalPreferences.optionMeta;
  terminalForm.elements.scrollbackMode.value = terminalPreferences.unlimited ? 'unlimited' : 'limit';
  refreshTerminalControls();
  if (!keepPage) openPage(settings.page);
}
function openPage(page) {
  const tab = settingsPages.find(button => button.dataset.settingsPage === page) || settingsPages[0];
  showSettingsPage(tab.dataset.settingsPage);
}
api.onCommand(command => {
  if (command === 'preferences-authentication') openPage('authentication');
  if (command === 'preferences-about') openPage('about');
  if (command === 'preferences-agent') openPage('agent');
});
const keychainControls = { openssh: byId('openssh-keychain'), pam: byId('pam-keychain') };
// The master switch dims the rules and answers it governs.
function refreshAuthControls() { byId('pam-controls').classList.toggle('dimmed', !keychainControls.pam.checked); }
keychainControls.pam.addEventListener('change', refreshAuthControls);
attachInfoTips(document);
for (const [kind, control] of Object.entries(keychainControls)) {
  control.addEventListener('change', async () => {
    control.disabled = true;
    try { await api['set-keychain-preferences'](kind, control.checked); }
    catch (error) { control.checked = !control.checked; showError(error); }
    finally { control.disabled = false; }
  });
}
// Same-name conflicts: the choice is saved as soon as it changes, because transfers read it when they start.
const conflictPolicy = byId('preferences-conflict-policy');
const conflictNote = byId('preferences-conflict-note');
function showConflictPolicy(value) {
  conflictPolicy.value = value;
  conflictPolicy.dataset.saved = value;
  conflictNote.hidden = value === 'ask';
}
async function refreshConflictPolicy() {
  showConflictPolicy(await api['transfer-conflict-policy']());
}
conflictPolicy.addEventListener('change', async () => {
  conflictPolicy.disabled = true;
  try { showConflictPolicy(await api['set-transfer-conflict-policy'](conflictPolicy.value)); }
  catch (error) { showConflictPolicy(conflictPolicy.dataset.saved || 'ask'); showError(error); }
  finally { conflictPolicy.disabled = false; }
});
refreshConflictPolicy().catch(showError);
const savedAuto = byId('saved-auto');
let pamLoad = 0;
function clearPamPreferences() {
  pamLoad++;
  byId('saved-auth-list').replaceChildren();
  byId('global-auth-list').replaceChildren();
  byId('otp-list').replaceChildren();
}
async function refreshPamPreferences() {
  const load = ++pamLoad;
  const isCurrent = () => load === pamLoad;
  const message = byId('saved-auth-message');
  message.textContent = t('');
  const add = byId('add-global-auth');
  add.disabled = savedAuto.disabled = true;
  try {
    const [automatic, keychain] = await Promise.all([
      api['saved-auto-setting'](), api['keychain-preferences'](),
      renderSavedAuthReplies(isCurrent), renderGlobalAuthRules(isCurrent), refreshOtpCommands(isCurrent),
    ]);
    if (isCurrent()) {
      savedAuto.checked = automatic;
      for (const [kind, control] of Object.entries(keychainControls)) control.checked = keychain[kind];
      refreshAuthControls();
    }
  } catch (error) {
    if (isCurrent()) message.textContent = error.message;
  } finally {
    if (isCurrent()) add.disabled = savedAuto.disabled = false;
  }
}
savedAuto.addEventListener('change', async () => {
  savedAuto.disabled = true;
  try { await api['set-saved-auto-setting'](savedAuto.checked); }
  catch (error) {
    savedAuto.checked = !savedAuto.checked;
    byId('saved-auth-message').textContent = error.message;
  } finally { savedAuto.disabled = false; }
});
// Shortcut settings: change a key by pressing it, reset it, and read key diagnostics.
function formatAccelerator(accelerator) {
  if (!accelerator) return '';
  if (isWindows) return accelerator.replaceAll('CmdOrCtrl', 'Ctrl').replaceAll('Control', 'Ctrl');
  const parts = accelerator.split('+');
  const key = parts.pop();
  const symbols = { Control: '⌃', Alt: '⌥', Shift: '⇧', CmdOrCtrl: '⌘' };
  const keys = { Up: '↑', Down: '↓', Left: '←', Right: '→' };
  return parts.map(part => symbols[part] || part).sort((a, b) => ['⌃', '⌥', '⇧', '⌘'].indexOf(a) - ['⌃', '⌥', '⇧', '⌘'].indexOf(b)).join('') + (keys[key] || key);
}
// Builds the accelerator string for a key press, using the same rules as the main process.
function acceleratorFromEvent(event) {
  if (['Meta', 'Control', 'Alt', 'Shift'].includes(event.key)) return null;
  const parts = [];
  if (!isWindows && event.metaKey) parts.push('CmdOrCtrl');
  if (event.ctrlKey) parts.push(isWindows ? 'CmdOrCtrl' : 'Control');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  const names = { Equal: '=', Minus: '-', Comma: ',', Period: '.', Slash: '/', Backquote: '`', NumpadAdd: '=', NumpadSubtract: '-' };
  let key;
  if (/^[\x21-\x7e]$/.test(event.key) && !/^[+_]$/.test(event.key)) key = /^[a-z]$/i.test(event.key) ? event.key.toUpperCase() : event.key;
  else if (event.code.startsWith('Key')) key = event.code.slice(3);
  else if (event.code.startsWith('Digit')) key = event.code.slice(5);
  else if (event.key.startsWith('Arrow')) key = event.key.slice(5);
  else if (/^F\d+$/.test(event.code)) key = event.code;
  else key = names[event.code] ?? event.key;
  return [...parts, key].join('+');
}
const shortcutErrors = {
  'macOS reserves this shortcut.': 'macOS reserves this shortcut.',
  'A shortcut needs a modifier key.': 'A shortcut needs a modifier key.',
  'This key cannot be used.': 'This key cannot be used.',
};
async function renderShortcutPreferences() {
  const groups = await api['keyboard-shortcuts']();
  const list = byId('shortcuts-list');
  list.replaceChildren();
  const message = byId('shortcut-message');
  for (const { title, shortcuts } of groups) {
    const heading = document.createElement('h3');
    heading.textContent = t(title);
    const table = document.createElement('dl');
    for (const item of shortcuts) {
      const term = document.createElement('dt');
      term.textContent = t(item.label);
      const definition = document.createElement('dd');
      if (item.editable) {
        // Like promeCapt, the shortcut itself is the button: click it, then press the new keys.
        const recorder = button(item.accelerator ? formatAccelerator(item.accelerator) : t('No shortcut'), () => captureShortcut(item, recorder));
        recorder.className = 'shortcut-recorder';
        recorder.title = t('Change');
        definition.append(recorder);
        if (item.custom) definition.append(button(t('Reset'), async () => {
          await api['shortcut-reset'](item.id).catch(error => { message.textContent = error.message; });
          await renderShortcutPreferences();
        }));
      } else {
        const keys = document.createElement('kbd');
        keys.textContent = item.accelerator ? formatAccelerator(item.accelerator) : t('No shortcut');
        definition.append(keys);
        term.title = t('Fixed');
      }
      table.append(term, definition);
    }
    list.append(heading, table);
  }
  const reset = button(t('Reset All to Defaults'), async () => {
    await api['shortcut-reset']('*');
    await renderShortcutPreferences();
  });
  list.append(reset);
  const diagnostics = await api['shortcut-diagnostics']();
  byId('shortcut-diagnostics').checked = diagnostics.enabled;
}
// Pressing a key sets the shortcut. Escape cancels, Delete clears it. While capturing, the app's own shortcuts do not run.
// Only one capture runs at a time: starting another one cancels the previous, so a key cannot be saved twice.
let cancelShortcutCapture = null;
async function captureShortcut(item, recorder) {
  cancelShortcutCapture?.();
  const message = byId('shortcut-message');
  message.textContent = t('Press keys… (Esc cancels, Delete clears)');
  const idleText = recorder.textContent;
  recorder.classList.add('recording');
  recorder.textContent = t('Press keys…');
  const stop = () => {
    document.removeEventListener('keydown', onKey, true);
    recorder.classList.remove('recording');
    recorder.textContent = idleText;
    if (cancelShortcutCapture === stop) cancelShortcutCapture = null;
    api['shortcut-capture'](false).catch(() => {});
  };
  const onKey = event => {
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') { stop(); message.textContent = ''; return; }
    if (event.key === 'Backspace' || event.key === 'Delete') { stop(); save(''); return; }
    const value = acceleratorFromEvent(event);
    if (value) { stop(); save(value); }
  };
  cancelShortcutCapture = stop;
  document.addEventListener('keydown', onKey, true);
  await api['shortcut-capture'](true);
  async function save(value, options = {}) {
    try {
      await api['shortcut-set'](item.id, value, options);
      message.textContent = t('Shortcut saved');
      await renderShortcutPreferences();
    } catch (error) {
      const text = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
      const conflict = /^CONFLICT:([a-z-]+)$/.exec(text);
      if (conflict) {
        const other = (await api['keyboard-shortcuts']()).flatMap(group => group.shortcuts).find(entry => entry.id === conflict[1]);
        if (window.confirm(`${t('This key is already used by')} ${t(other?.label || '')}. ${t('Replace it?')}`)) return save(value, { ...options, replace: true });
        message.textContent = '';
        return;
      }
      if (text === 'EDITING') {
        if (window.confirm(t('This shortcut is used for editing. Use it anyway?'))) return save(value, { ...options, allowEditing: true });
        message.textContent = '';
        return;
      }
      if (text.startsWith('FIXED:')) {
        message.textContent = `${t('This key is fixed for')} ${t(text.slice(6))}.`;
        return;
      }
      message.textContent = t(shortcutErrors[text] || text);
    }
  }
}
const mouseHistory = byId('file-mouse-history');
try { mouseHistory.checked = localStorage.getItem('file-mouse-history') !== 'off'; } catch { mouseHistory.checked = true; }
mouseHistory.addEventListener('change', () => {
  try { localStorage.setItem('file-mouse-history', mouseHistory.checked ? 'on' : 'off'); } catch {}
});
byId('shortcut-diagnostics').addEventListener('change', event => {
  api['shortcut-diagnostics'](event.currentTarget.checked).catch(showError);
});
byId('shortcut-log').addEventListener('click', async () => {
  const { lines } = await api['shortcut-diagnostics']();
  const log = byId('shortcut-log-output');
  log.textContent = lines.length ? lines.join('\n') : t('No key events recorded yet.');
  log.hidden = false;
});
terminalForm.addEventListener('submit', async event => {
  event.preventDefault();
  const invalid = [...terminalForm.elements].find(control => control.willValidate && !control.validity.valid);
  if (invalid) {
    showSettingsPage(invalid.closest('[data-settings-panel]').dataset.settingsPanel);
    invalid.reportValidity();
    return;
  }
  const { size, scrollback, scrollbackMode, optionMeta, appearance, language } = terminalForm.elements;
  const unlimited = scrollbackMode.value === 'unlimited';
  const actions = [...byId('settings-actions').querySelectorAll('button')];
  for (const control of actions) control.disabled = true;
  try {
    const settings = await api['save-preferences']({
      appearance: appearance.value,
      language: language.value,
      terminal: {
        font: selectedFont(),
        size: Number(size.value),
        scrollback: unlimited ? terminalPreferences.scrollback : Number(scrollback.value),
        unlimited,
        optionMeta: optionMeta.checked,
        opacity: Number(terminalForm.elements.opacity.value),
      },
    });
    terminalPreferences = settings.terminal;
    setLocale(settings.locale);
    renderAbout(aboutInfo);
    renderFontChoices(aboutInfo.fonts, terminalPreferences.font);
    byId('preferences-error').hidden = true;
    if (event.submitter?.value === 'save') await api['close-preferences']();
  } catch (error) {
    showError(error);
  } finally {
    for (const control of actions) control.disabled = false;
  }
});
document.addEventListener('keydown', event => {
  const closeShortcut = isWindows && event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey &&
    (event.key.toLowerCase() === 'w' || (event.code === 'KeyW' && !/^[a-z]$/i.test(event.key)));
  if (event.defaultPrevented || (!closeShortcut && event.key !== 'Escape') || document.querySelector('dialog[open]')) return;
  event.preventDefault();
  api['close-preferences']().catch(showError);
});
const aboutIcon = document.querySelector('.about-identity img');
aboutIcon.addEventListener('error', () => { aboutIcon.src = '../../assets/app-icon.svg'; }, { once: true });
initializePreferences().catch(showError);
