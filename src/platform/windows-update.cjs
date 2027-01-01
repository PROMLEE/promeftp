// Only the manifest signed by the bundled update key may select a newer installer.
// URLs and command line switches are local constants, never supplied by the feed.
const { verify, createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { spawn } = require('node:child_process');
const feed = 'https://raw.githubusercontent.com/PROMLEE/promeftp/main/updates/windows-x64.json';
const releaseFeed = 'https://github.com/PROMLEE/promeftp/releases/latest/download/windows-x64.json';
async function fetchFeed(request, timeout, signal) {
  let response;
  try {
    response = await request(feed,{signal:timeout(20000),redirect:'error',cache:'no-store'});
  } catch (error) {
    if (signal.aborted) throw error;
  }
  if (response?.ok) return response;
  if (signal.aborted) throw signal.reason;
  await response?.body?.cancel().catch(()=>{});
  // The same signed envelope is published with the release. Never retry a
  // malformed or untrusted envelope, and never change the installer URL.
  return request(releaseFeed,{signal:timeout(20000),redirect:'follow',cache:'no-store'});
}
const versionPattern = /^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){2}$/;
function newer(version, current) {
  if (![version,current].every(v => typeof v === 'string' && versionPattern.test(v))) throw Error('version');
  const a = version.split('.').map(Number), b = current.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}
function readRelease(bytes, publicKey, current) {
  const { manifest, signature } = JSON.parse(bytes);
  const payload = Buffer.from(manifest, 'base64');
  const key = Buffer.concat([Buffer.from('302a300506032b6570032100','hex'), Buffer.from(publicKey,'base64')]);
  if (!verify(null, payload, { key, format:'der', type:'spki' }, Buffer.from(signature,'base64'))) throw Error('signature');
  const { product, version, size, sha256 } = JSON.parse(payload);
  if (product !== 'PromeFTP-windows-x64-setup-v1' || typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)
      || !Number.isSafeInteger(size) || size < 1 || size > 512 * 1024 * 1024) throw Error('manifest');
  if (!newer(version,current)) return null;
  const name = 'PromeFTP-' + version + '-windows-x64-setup.exe';
  return { version, size, sha256, name, url: 'https://github.com/PROMLEE/promeftp/releases/download/v' + version + '/' + name };
}
async function* limited(response, limit) {
  if (!response.ok) throw Error('HTTP ' + response.status);
  if (!response.body || Number(response.headers.get('content-length')) > limit) throw Error('response');
  let count = 0;
  for await (const chunk of response.body) {
    if ((count += chunk.length) > limit) throw Error('size');
    yield chunk;
  }
}
async function matches(file, release) {
  const info = await fs.lstat(file);
  if (!info.isFile() || info.size !== release.size) return false;
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex') === release.sha256;
}
async function download(release, cache, request, signal, progress) {
  await fs.mkdir(cache, {recursive:true});
  const file = path.join(cache,release.name);
  if (await matches(file,release).catch(()=>false)) return file;
  const temp = file + '.part';
  await fs.rm(temp,{force:true});
  try {
    const response = await request(release.url, {signal, redirect:'follow'});
    let total = 0;
    async function* body() {
      for await (const bytes of limited(response,release.size)) {
        progress(Math.floor(100 * (total += bytes.length) / release.size));
        yield bytes;
      }
    }
    const output = await fs.open(temp,'wx');
    try { await pipeline(body(), output.createWriteStream(), {signal}); }
    finally { await output.close(); }
    if (!await matches(temp,release)) throw Error('digest');
    await fs.rename(temp,file);
    return file;
  } finally { await fs.rm(temp,{force:true}).catch(()=>{}); }
}
function launch(file) {
  const child = spawn(file, ['/S','/PROMEUPDATE=' + process.pid], {
    detached:true, stdio:'ignore', windowsHide:true, cwd:path.dirname(file),
  });
  return new Promise((resolve,reject) => {
    child.once('error',reject);
    child.once('spawn',()=>{ child.unref(); resolve(); });
  });
}
// Use Chromium's system proxy and certificate handling without sending browser cookies.
function requestUpdate(url, options) {
  return require('electron').net.fetch(url, { ...options, credentials:'omit' });
}
function failureCode(error) {
  if (/^HTTP [1-5]\d\d$/.test(error?.message)) return error.message;
  const network = /^net::(ERR_[A-Z0-9_]{1,60})\b/.exec(error?.message);
  if (network) return network[1];
  if (error?.name === 'TimeoutError') return 'TIMEOUT';
  if (['EPERM','EACCES','EBUSY','ENOSPC','ENOENT'].includes(error?.code)) return error.code;
  return '';
}
function createUpdater({ current, publicKey, cache, installed, enabled, persist, prompt, notify, quit,
                         request = requestUpdate, run = launch }) {
  let busy = false, last = null, checking = false, pending, timer, stopped = false, controller;
  let phase = '', percent = 0, lastFailure = null, manual = false;
  function schedule() {
    clearTimeout(timer);
    if (!stopped && !busy && pending && !checking) {
      timer = setTimeout(()=>check(false),1000);
      timer.unref();
    }
  }
  async function check(requested = true) {
    if (stopped || (!requested && !enabled)) return;
    // A menu click can arrive while the scheduled check is still downloading.
    if (checking) {
      if (requested) manual = true;
      return;
    }
    manual = requested;
    lastFailure = null;
    checking = true; pending = false;
    controller = new AbortController();
    const signal = controller.signal;
    const timeout = ms => AbortSignal.any([signal,AbortSignal.timeout(ms)]);
    let failure = 'Cannot reach the update feed. Check network and proxy settings.';
    try {
      phase = 'checking';
      const chunks = [];
      const response = await fetchFeed(request,timeout,signal);
      for await (const bytes of limited(response,16384)) chunks.push(bytes);
      failure = 'The update feed could not be verified.';
      const release = readRelease(Buffer.concat(chunks),publicKey,current);
      last = Date.now();
      pending = false;
      if (!release) {
        if (manual) await notify('PromeFTP is up to date.');
        return;
      }
      if (!installed) {
        if (manual) await prompt(release.version,true);
        return;
      }
      phase = 'downloading'; percent = 0;
      failure = 'Could not download or save the installer.';
      const file = await download(release,cache,request,timeout(900000),n=>{percent=n;});
      failure = 'Could not start the installer.';
      phase = 'ready';
      if (signal.aborted) return;
      if (busy) {
        pending = enabled;
        if (manual) await notify('Update ready. Finish sessions, transfers and pending saves first.');
        return;
      }
      if (!await prompt(release.version,false) || signal.aborted) return;
      phase = 'verifying';
      if (!await matches(file,release)) throw Error('digest');
      if (signal.aborted) return;
      if (busy) {
        pending = enabled;
        await notify('Update ready. Finish sessions, transfers and pending saves first.');
        return;
      }
      // NSIS waits for this PID before writing files. Quit uses normal state and sync flushing.
      phase = 'launching';
      await run(file);
      stopped = true;
      quit();
    } catch (error) {
      if (!signal.aborted) {
        if (phase === 'verifying' || (phase === 'downloading' && ['size','digest','response'].includes(error.message)))
          failure = 'Installer verification failed. Installation cancelled.';
        lastFailure = {message:failure, code:failureCode(error)};
        if (manual) await notify(failure, lastFailure.code);
      }
    } finally {
      phase = ''; controller = undefined; checking = false;
      schedule();
    }
  }
  return {
    check, automatic:()=>enabled, lastUpdateCheck:()=>last, status:()=>({phase,percent,installed,failure:lastFailure}),
    setBusy(value) { busy = value; schedule(); },
    async setAutomatic(value) {
      await persist(value);
      enabled = value;
      if (!enabled) { controller?.abort(); pending = false; clearTimeout(timer); }
      else if (installed) void check(false);
      return enabled;
    },
    start() {
      if (!installed) return;
      fs.readdir(cache).then(names=>Promise.all(names.filter(n=>/^PromeFTP-\d+\.\d+\.\d+-windows-x64-setup\.exe(?:\.part)?$/.test(n)
        && !newer(n.split('-')[1],current)).map(n=>fs.rm(path.join(cache,n),{force:true})))).catch(()=>{});
      setTimeout(()=>check(false),15000).unref();
      setInterval(()=>check(false),6*60*60*1000).unref();
    },
    stop() { stopped = true; controller?.abort(); clearTimeout(timer); },
  };
}
module.exports = { newer, readRelease, createUpdater, feed };
