(() => {
  const panel = byId('settings-backup');
  const el = name => byId('backup-' + name);
  const groups = [...el('groups').querySelectorAll('input')];
  const selected = name => [...el(name).querySelectorAll('input:checked')].map(input => input.value);
  const request = (action, input) => api['settings-backup'](action, input);
  let token, busy = false, generation = 0;

  function clearPasswords() {
    el('export').reset();
    el('preview').reset();
  }
  function updateButtons() {
    for (const control of panel.querySelectorAll('button, input')) control.disabled = busy;
    el('restore').disabled = busy || !selected('items').length;
    el('export').querySelector('button').disabled = busy || !selected('groups').length;
  }
  function reset() {
    generation++;
    clearPasswords();
    if (token) request('cancel', { token }).catch(() => {});
    token = null;
    el('items').replaceChildren();
    el('review').hidden = true;
    el('setup').hidden = false;
    el('status').textContent = el('error').textContent = '';
    for (const group of groups) group.checked = group.defaultChecked;
    updateButtons();
  }
  function review(info) {
    token = info.token;
    el('date').textContent = new Date(info.createdAt).toLocaleString(locale);
    for (const group of groups) {
      const counts = info.counts[group.value];
      if (!counts || !(counts.add + counts.update)) continue;
      const row = group.parentElement.cloneNode(true);
      row.querySelector('input').checked = group.defaultChecked;
      const totals = document.createElement('span');
      totals.textContent = t('Add {add} · Replace {update}').replace('{add}', counts.add).replace('{update}', counts.update);
      row.append(totals);
      el('items').append(row);
    }
    if (!el('items').childElementCount) el('items').textContent = t('No changes to restore.');
    el('setup').hidden = true;
    el('review').hidden = false;
    el('review').querySelector('h3').focus();
  }
  async function run(action, input) {
    if (busy) return;
    const current = generation;
    busy = true;
    clearPasswords();
    updateButtons();
    el('error').textContent = '';
    el('status').textContent = t('Working…');
    try {
      const result = await request(action, input);
      if (action === 'restore') await initializePreferences({ keepPage: true });
      if (current !== generation) {
        if (result.token) await request('cancel', { token: result.token });
        return;
      }
      el('status').textContent = '';
      if (result.canceled) return;
      if (action === 'preview') return review(result);
      if (action === 'restore') {
        token = null;
        reset();
      }
      el('status').textContent = t(action === 'export' ? 'Items backed up: {count}' : 'Items restored: {count}').replace('{count}', result.count);
      el('status').scrollIntoView({ block: 'nearest' });
    } catch (error) {
      if (current !== generation) return;
      if (action === 'restore') reset();
      el('status').textContent = '';
      el('error').textContent = t(error.message.split('Error: ').at(-1));
      el('error').scrollIntoView({ block: 'nearest' });
    } finally {
      busy = false;
      updateButtons();
    }
  }
  for (const action of ['export', 'preview']) {
    el(action).onsubmit = event => {
      event.preventDefault();
      const [password, confirm] = event.target.querySelectorAll('input');
      const invalid = password.value.length < 12 || password.value.length > 512;
      if (invalid || (confirm && password.value !== confirm.value)) {
        el('status').textContent = '';
        el('error').textContent = t(invalid ? 'Use a password of 12–512 characters.' : 'Passwords do not match.');
        (invalid ? password : confirm).select();
        el('error').scrollIntoView({ block: 'nearest' });
        return;
      }
      const input = { password: password.value };
      if (confirm) input.selected = selected('groups');
      run(action, input);
    };
  }
  el('restore').onclick = () => run('restore', { token, selected: selected('items') });
  el('cancel').onclick = () => {
    reset();
    el('preview').querySelector('input').focus();
  };
  panel.addEventListener('change', updateButtons);
  new MutationObserver(() => { if (panel.hidden) reset(); }).observe(panel, { attributes: true, attributeFilter: ['hidden'] });
  window.addEventListener('pagehide', reset);
})();
