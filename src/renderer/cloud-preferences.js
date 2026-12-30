(() => {
  const el = id => byId('cloud-' + id);
  const panel = byId('settings-sync');
  const categories = [...panel.querySelectorAll('.cloud-grid input')];
  let snapshot, inFlight = false, lastReview, backupList = '';
  const date = time => new Date(time).toLocaleString();
  function node(tag, text) {
    const n = document.createElement(tag);
    n.textContent = text;
    return n;
  }
  function control(text, fn) {
    const button = node('button', t(text));
    button.type = 'button';
    button.onclick = fn;
    return button;
  }
  function render(info) {
    if (!info) return;
    snapshot = info;
    el('indicator').textContent = t(info.busy ? 'Syncing…' : info.locked ? 'Locked' : info.error ? 'Check sync' :
      info.token ? 'Review required' : info.enabled ? 'Automatic sync on' : 'Not connected');
    el('setup').hidden = info.enabled && !info.locked;
    el('unlock').hidden = !info.locked;
    el('options').hidden = info.enabled;
    el('active').hidden = !info.enabled;
    el('note').hidden = info.enabled;
    el('now').hidden = info.locked;
    el('error').textContent = t(info.error || '');
    el('path').textContent = info.folder || '';
    el('last').textContent = info.last ? t('Last folder check') + ' · ' + date(info.last) : '';
    el('devices').replaceChildren(...info.devices.map(d => node('p', d.name + (d.own ? ' · ' + t('This device') : '') + ' · ' + date(d.date))));
    el('selected').textContent = categories.filter(c => info.selected?.includes(c.value)).map(c => c.parentNode.textContent.trim()).join(' · ');
    el('review').hidden = !info.token;
    if (lastReview !== info.token) {
      lastReview = info.token;
      el('changes').replaceChildren(...info.review.map(item => node('pre', item)));
      for (const conflict of info.conflicts) {
        const box = node('fieldset', '');
        box.append(node('legend', t('Choose a version')));
        conflict.values.forEach((value, i) => {
          const label = node('label', '');
          const radio = node('input', '');
          radio.type = 'radio'; radio.name = conflict.token; radio.value = String(i);
          label.append(radio, node('span', (conflict.local && !i ? t('This device') : t('Other device') + ' ' + (i + 1)) + ' · ' + value));
          box.append(label);
        });
        el('changes').append(box);
      }
    }
    el('keys').hidden = !info.selected?.includes('keys') || info.locked;
    el('key-list').replaceChildren(...info.keys.map(({ id, name }) => {
      const row = node('div', name);
      row.className = 'cloud-actions';
      row.append(control('Save as…', () => act('save-key', { id })), control('Remove', () => {
        if (confirm(t('Remove this key from sync? Local key files will remain.'))) act('remove-key', { id });
      }));
      return row;
    }));
    if (backupList !== info.backups.join()) {
      backupList = info.backups.join();
      el('backups').replaceChildren(...info.backups.map(file => new Option(date(Number(file.slice(37,-4))), file)));
    }
    el('restore').disabled = !info.backups.length || !!info.token;
  }
  async function act(action, data) {
    if (inFlight) return;
    inFlight = true;
    if (action !== 'status') el('indicator').textContent = t('Syncing…');
    try {
      render(await api['cloud-sync'](action, data));
    } catch (e) {
      render(await api['cloud-sync']('status').catch(() => null));
      el('error').textContent = t(e.message.split('Error: ').at(-1));
    } finally {
      inFlight = false;
      if (action === 'unlock' || action === 'connect') el('password').value = '';
    }
  }
  function connect(create) {
    const password = el('password').value;
    if (password.length < 12) { el('error').textContent = t('Use a sync password of 12–512 characters.'); return; }
    act('connect', { create, password, remember: el('remember').checked, selected: categories.filter(c => c.checked).map(c => c.value) });
  }
  el('create').onclick = () => connect(true);
  el('link').onclick = () => connect(false);
  el('now').onclick = () => act('sync');
  el('unlock').onclick = () => act('unlock', { password: el('password').value });
  el('key-add').onclick = () => act('add-key');
  el('disconnect').onclick = () => {
    if (confirm(t('Disconnect this device? Local settings and encrypted cloud files will remain.'))) act('disconnect');
  };
  el('restore').onclick = () => {
    if (confirm(t('Restore selected settings and sync them to other devices?'))) act('restore', { file: el('backups').value });
  };
  el('approve').onclick = () => {
    const choices = Object.fromEntries([...el('changes').querySelectorAll('input:checked')].map(r => [r.name, Number(r.value)]));
    if (snapshot.conflicts.length !== Object.keys(choices).length) { el('error').textContent = t('Choose a version for every conflict.'); return; }
    act('approve', { token: snapshot.token, choices });
  };
  panel.addEventListener('sync-visible', () => act('status'));
  setInterval(() => { if (!panel.hidden && snapshot?.enabled && !snapshot.locked && !inFlight) act('status'); }, 3000);
})();
