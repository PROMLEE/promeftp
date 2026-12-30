const {_electron}=require('playwright');
(async()=>{
 const client=await _electron.launch({executablePath:process.argv[2]});
 try {
 client.on('console',msg=>{if(msg.text().startsWith('probe ')) console.log(msg.text())});
 const page=await client.firstWindow();
 await page.waitForSelector('#tabs',{state:'attached'});
 console.log(await client.evaluate(({app,dialog})=>{
 global.messages=[];
 dialog.showMessageBox=async (...args)=>{ const {message,detail}=args.at(-1);messages.push({message,detail});return {response:0}};
 const original=global.fetch;
 global.fetch=async (...args)=>{try{const r=await original(...args);console.log('probe '+r.status+' '+new URL(r.url).hostname);return r}catch(e){console.log('probe '+e.name+' '+e.cause?.code);throw e}};
 return app.getVersion();
 }));
 const next=client.waitForEvent('window',{timeout:10000});
 await page.evaluate(()=>window.promeftp['open-preferences']('general'));
 const prefs=await next;
 await prefs.waitForFunction(()=>window.promeftp);
 await prefs.evaluate(()=>window.promeftp['check-for-updates']());
 console.log(await prefs.evaluate(()=>window.promeftp['update-status']()));
 const result=await client.evaluate(()=>global.messages);
 console.log(result);
 if(!result.some(x=>x.message.includes('1.3.4')))throw Error('No prompt');
 } finally {await client.close()}
})().catch(e=>{console.error(e);process.exit(1)});
