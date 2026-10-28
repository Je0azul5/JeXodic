import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createServer} from 'node:net';
import {once} from 'node:events';

assert.equal(process.versions.node.split('.')[0],'24','Verify the deployment package using Node.js 24.');
const zip=resolve('dist/jexodic-azure.zip');
const entries=execFileSync('unzip',['-Z1',zip],{encoding:'utf8'}).trim().split('\n').sort();
assert.deepEqual(entries,['package.json','server.mjs'],'Only the runtime manifest and self-contained server belong in the ZIP.');
const directory=await mkdtemp(join(tmpdir(),'jexodic-package-'));
let child;
try {
  for(const entry of entries)await writeFile(join(directory,entry),execFileSync('unzip',['-p',zip,entry],{maxBuffer:32*1024*1024}));
  const manifest=JSON.parse(execFileSync('unzip',['-p',zip,'package.json'],{encoding:'utf8'}));
  assert.equal(manifest.scripts.start,'node server.mjs');assert.equal(manifest.engines.node,'24.x');
  assert.equal(Object.keys(manifest.dependencies||{}).length,0,'The package must not require runtime npm install.');
  // Reserve a free port. The server under test runs from a clean directory,
  // receives no Azure credentials and does not use the development auth store.
  const listener=createServer();listener.listen(0,'127.0.0.1');await once(listener,'listening');
  const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
  let ready=false,stderr='';
  child=spawn(process.execPath,['server.mjs'],{
    cwd:directory,
    env:{PATH:process.env.PATH,NODE_ENV:'production',PUBLIC_ORIGIN:'https://jexodic.test',PORT:String(port),APP_SSO_ENABLED:'false'},
    stdio:['ignore','pipe','pipe'],
  });
  child.stdout.on('data',()=>{ready=true;});child.stderr.on('data',chunk=>{stderr+=chunk.toString();});
  for(let attempt=0;!ready;attempt++){
    assert.equal(child.exitCode,null,`Packaged server exited: ${stderr}`);assert.ok(attempt<100,'Packaged server startup timed out.');
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  const origin=`http://127.0.0.1:${port}`;
  const get=path=>fetch(origin+path,{signal:AbortSignal.timeout(5000),redirect:'manual'});
  assert.deepEqual(await(await get('/healthz')).json(),{status:'ok'});
  assert.equal((await get('/')).status,200);
  const session=await get('/api/session');assert.equal(session.status,200);assert.equal((await session.json()).authenticated,false);
  for(const path of ['/.env.local','/server/auth/entra.js'])assert.equal((await get(path)).status,404);
  console.log('Node '+process.versions.node+': ZIP contains only package.json/server.mjs; isolated startup, health, website and session endpoint OK.');
  console.log('This verifies packaging without credentials; it does not verify production SQL or a real Entra sign-in.');
} finally {
  if(child&&child.exitCode===null){const stopped=once(child,'exit');child.kill('SIGTERM');const timer=setTimeout(()=>child.kill('SIGKILL'),3000);timer.unref();await stopped;clearTimeout(timer);}
  await rm(directory,{recursive:true,force:true});
}
