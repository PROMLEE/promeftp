const {_electron}=require('playwright');
const assert=require('node:assert/strict');
assert.equal(process.env.GITHUB_ACTIONS,'true');
(async()=>{
 const latest=process.argv[3]==='latest';
 const client=await _electron.launch({executablePath:process.argv[2]});
 client.on('console',msg=>{if(msg.text().startsWith('check:'))console.log(msg.text())});
 const page=await client.firstWindow();
 await page.waitForSelector('#tabs',{state:'attached'});
 assert.equal(await client.evaluate(({app,dialog})=>{
   global.messages=[];
   dialog.showMessageBox=async (...args)=>{
     const {message,detail,buttons}=args.at(-1);
     messages.push(message);
     console.log('check: '+message+' '+detail);
     return {response:message.endsWith(' 1.3.5') && buttons?.includes('Install and restart')?1:0};
   };
   return app.getVersion();
 }), latest?'1.3.5':'1.3.4');
 const next=client.waitForEvent('window',{timeout:10000});
 await page.evaluate(()=>window.promeftp['open-preferences']('general'));
 const prefs=await next;
 await prefs.locator('#settings-tab-about').click();
 await prefs.locator('#preferences-check').click();
 if(latest){
   await prefs.waitForTimeout(4000);
   assert.ok((await client.evaluate(()=>global.messages)).includes('PromeFTP is up to date.'));
   await client.close();
 }else await client.waitForEvent('close',{timeout:90000});
})().catch(e=>{console.error(e);process.exit(1)});
