const { _electron } = require('playwright');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
assert.equal(process.env.GITHUB_ACTIONS, 'true');
async function run() {
  const client = await _electron.launch({ executablePath: process.argv[2] });
  try {
    const main = await client.firstWindow();
    await main.waitForSelector('#tabs',{state:'attached'});
    const owner = await client.browserWindow(main);
    for (const action of ['escape','save','close','ctrl-w','update']) {
      const next = client.waitForEvent('window',{timeout:10000});
      await main.evaluate(()=>window.promeftp['open-preferences']('general'));
      const prefs = await next;
      prefs.setDefaultTimeout(7000);
      const panel = await client.browserWindow(prefs);
      await prefs.waitForFunction(()=>!!document.documentElement.lang);
      await panel.evaluate(w=>w.focus());
      if (action === 'update') {
        await client.evaluate(({dialog,session})=>{
          global.messages=[];
          global.requests=[];
          dialog.showMessageBox=async (...args)=>{messages.push(args.at(-1).message);return {response:0}};
          session.defaultSession.webRequest.onBeforeRequest((info,cb)=>{
            const host=new URL(info.url).hostname;
            requests.push(host);
            cb({cancel:host==='raw.githubusercontent.com'});
          });
        });
        await prefs.locator('#settings-tab-about').click();
        await prefs.locator('#preferences-check').click();
        for(let i=0;i<100 && !await client.evaluate(()=>global.messages.length);i++) await delay(200);
        const result=await client.evaluate(()=>[global.messages, global.requests]);
        console.log(result);
        assert.ok(result[1].includes('github.com'));
        assert.ok(result[0].includes('PromeFTP is up to date.'));
        break;
      }
      const closed=prefs.waitForEvent('close',{timeout:8000});
      try {
        if(action==='save') await prefs.locator('#settings-actions [value=save]').click();
        if(action==='escape') await prefs.keyboard.press('Escape');
        if(action==='close') await panel.evaluate(w=>w.close());
        if(action==='ctrl-w') await prefs.keyboard.press('Control+w');
      } catch (error) {
        // The keydown handler can destroy the window before Playwright sends keyup.
        if (!/Target page, context or browser has been closed/.test(error.message)) throw error;
      }
      await closed;
      await delay(350);
      const state = await owner.evaluate(w=>[w.isVisible(),w.isMinimized(),w.isFocused()]);
      console.log(action,state);
      assert.deepEqual(state,[true,false,true]);
    }
  } finally {await client.close();}
}
run().catch(e=>{console.error(e);process.exit(1)});
