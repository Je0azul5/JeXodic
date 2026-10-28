import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {generateKeyPair,SignJWT} from 'jose';
import {FileAuthStore,createAuthStore} from '../server/auth/store.js';
import {createAuthService} from '../server/auth/service.js';
import {authConfig,validateIdentity} from '../server/auth/entra.js';
const env={APP_SSO_ENABLED:'true',PUBLIC_ORIGIN:'https://jexodic.test',ENTRA_TENANT_ID:'cab93418-13af-4320-98fd-cfeb1fcdcc4c',ENTRA_CLIENT_ID:'11836551-efee-4532-93e4-c66845a9cd24',ENTRA_CLIENT_SECRET:'unit-test-only',ENTRA_AUTHORITY:'https://je0azul5.ciamlogin.com/cab93418-13af-4320-98fd-cfeb1fcdcc4c'};
const identity={tenantId:env.ENTRA_TENANT_ID,objectId:'00000000-0000-0000-0000-000000000001',name:'Luz'};
const req=(cookie='',headers={},method='GET')=>({headers:{cookie,...headers},method});
async function setup(t){
 const dir=await mkdtemp(join(tmpdir(),'jexodic-auth-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const store=new FileAuthStore(join(dir,'auth.json'));let params,calls=0;
 const provider={authorize:async p=>{params=p;return 'https://je0azul5.ciamlogin.com/authorize?'+new URLSearchParams(p);},redeem:async(code,verifier,nonce)=>{calls++;assert.equal(code,'valid-code');assert.equal(nonce,params.nonce);assert.ok(verifier);return identity;},logout:()=>env.ENTRA_AUTHORITY+'/oauth2/v2.0/logout'};
 const auth=createAuthService(env,{store,provider});const start=await auth.handle(req(),new URL(env.PUBLIC_ORIGIN+'/auth/login'));
 const transaction=start.headers.get('set-cookie').split(';')[0];
 const callback=(state=params.state,code='valid-code')=>new URL(env.PUBLIC_ORIGIN+'/auth/callback?'+new URLSearchParams({state,code}));
 return {auth,store,provider,transaction,callback,params,start,calls:()=>calls};
}
test('PKCE, persistent session, secure cookies and logout revocation',async t=>{
 const s=await setup(t);assert.equal(s.params.codeChallengeMethod,'S256');assert.equal(s.params.codeChallenge.length,43);
 assert.match(s.start.headers.get('set-cookie'),/HttpOnly; SameSite=Lax; Max-Age=600; Secure/);
 const result=await s.auth.handle(req(s.transaction),s.callback());assert.equal(result.headers.get('location'),'/#cuenta');
 const cookie=result.headers.get('set-cookie').split(';')[0];const session=await s.auth.session(req(cookie));assert.equal(session.authenticated,true);assert.equal(session.premium,false);assert.notEqual(session.user.id,identity.objectId);
 const restored=createAuthService(env,{store:new FileAuthStore(s.store.path),provider:s.provider});assert.equal((await restored.session(req(cookie))).user.id,session.user.id);
 assert.equal((await s.auth.session(req(cookie+'tampered'))).authenticated,false);
 const url=new URL(env.PUBLIC_ORIGIN+'/auth/logout');
 assert.equal((await s.auth.handle(req(cookie,{origin:'https://evil.test','x-csrf-token':session.csrfToken},'POST'),url)).status,403);
 assert.equal((await s.auth.handle(req(cookie,{origin:env.PUBLIC_ORIGIN},'POST'),url)).status,403);
 assert.equal((await s.auth.handle(req(cookie,{origin:env.PUBLIC_ORIGIN,'x-csrf-token':session.csrfToken},'POST'),url)).status,200);
 assert.equal((await restored.session(req(cookie))).authenticated,false);
 assert.match((await s.auth.handle(req(s.transaction),s.callback())).headers.get('location'),/invalid_state/);assert.equal(s.calls(),1);
});
test('callback binding, state mismatch and cancellation prevent code redemption',async t=>{
 const s=await setup(t);assert.match((await s.auth.handle(req(),s.callback())).headers.get('location'),/invalid_state/);
 assert.match((await s.auth.handle(req(s.transaction),s.callback('wrong'))).headers.get('location'),/invalid_state/);assert.equal(s.calls(),0);
 const c=await setup(t),url=c.callback();url.searchParams.delete('code');url.searchParams.set('error','access_denied');url.searchParams.set('error_description','untrusted markup');
 assert.equal((await c.auth.handle(req(c.transaction),url)).headers.get('location'),'/?auth_error=cancelled#cuenta');assert.equal(c.calls(),0);
});
test('internal users are stable and isolated by Entra object and tenant; expired sessions are rejected',async t=>{
 const s=await setup(t),a=await s.store.user(identity),b=await s.store.user({...identity,name:'Nuevo nombre'});assert.equal(a.id,b.id);
 const c=await s.store.user({...identity,objectId:'00000000-0000-0000-0000-000000000002'});assert.notEqual(a.id,c.id);
 await s.store.put('sessions','expired',{userId:a.id,expires:Date.now()-1});assert.equal(await s.store.get('sessions','expired'),undefined);
});
test('production fails closed without credentials/SQL; unsafe authority is rejected',()=>{
 assert.throws(()=>authConfig({...env,ENTRA_CLIENT_SECRET:''}));assert.throws(()=>authConfig({...env,ENTRA_AUTHORITY:'https://evil.test/'+env.ENTRA_TENANT_ID}));assert.throws(()=>authConfig({...env,PUBLIC_ORIGIN:'https://jexodic.test/path'}));assert.throws(()=>createAuthStore({NODE_ENV:'production'}));
});
test('ID tokens reject wrong signature, issuer, audience, expiration, nonce and tenant',async()=>{
 const config=authConfig(env),{privateKey,publicKey}=await generateKeyPair('RS256');
 const claims={sub:'subject',tid:env.ENTRA_TENANT_ID,oid:identity.objectId,nonce:'nonce',name:'Luz'};
 const token=(overrides={},key=privateKey)=>new SignJWT({...claims,iss:config.issuer,aud:config.clientId,iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+600,...overrides}).setProtectedHeader({alg:'RS256'}).sign(key);
 assert.deepEqual(await validateIdentity(await token(),config,'nonce',publicKey),identity);
 for(const overrides of [{iss:'https://evil.test'},{aud:'other-app'},{exp:1},{nonce:'wrong'},{tid:'other-tenant'},{oid:undefined},{sub:undefined}])await assert.rejects(()=>token(overrides).then(t=>validateIdentity(t,config,'nonce',publicKey)));
 const other=await generateKeyPair('RS256');await assert.rejects(()=>token({},other.privateKey).then(t=>validateIdentity(t,config,'nonce',publicKey)));
});

test('HTTP callback sets distinct cookies and server denies private API to a signed-in free user',async t=>{
 const {createNodeServer}=await import('../server/node.js');
 const {once}=await import('node:events');
 const s=await setup(t);let azureCalls=0;
 const server=createNodeServer({assets:{},authService:s.auth,env:{...env,AZURE_OPENAI_API_KEY:'test-only',AZURE_OPENAI_ENDPOINT:'https://example.openai.azure.com/openai/v1/responses',AZURE_OPENAI_DEPLOYMENT:'test'},fetcher:async()=>{azureCalls++;throw Error('Unexpected Azure call');}});
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();return new Promise(resolve=>server.close(resolve));});
 const origin=`http://127.0.0.1:${server.address().port}`;
 const callback=await fetch(origin+s.callback().pathname+s.callback().search,{headers:{cookie:s.transaction},redirect:'manual'});
 assert.equal(callback.status,303);const cookies=callback.headers.getSetCookie();assert.equal(cookies.length,2);assert.match(cookies[1],/Max-Age=0/);
 const cookie=cookies[0].split(';')[0];
 const response=await fetch(origin+'/api/session',{headers:{cookie}});const session=await response.json();assert.equal(response.headers.get('cache-control'),'no-store');assert.equal(session.authenticated,true);
 const privateResponse=await fetch(origin+'/api/ai/generate',{method:'POST',headers:{cookie,origin:env.PUBLIC_ORIGIN,'content-type':'application/json'},body:JSON.stringify({kind:'numerology',number:3,day:new Date().toISOString().slice(0,10)})});
 assert.equal(privateResponse.status,403);assert.equal(azureCalls,0);
 const logout=await fetch(origin+'/auth/logout',{method:'POST',headers:{cookie,origin:env.PUBLIC_ORIGIN,'x-csrf-token':session.csrfToken}});assert.equal(logout.status,200);
 assert.equal((await(await fetch(origin+'/api/session',{headers:{cookie}})).json()).authenticated,false);
});

test('MSAL code redemption receives the expected nonce required by MSAL 7',async t=>{
 const {ConfidentialClientApplication}=await import('@azure/msal-node');
 const {createEntraClient}=await import('../server/auth/entra.js');
 const stop=new Error('No real token request in regression test');
 t.mock.method(ConfidentialClientApplication.prototype,'acquireTokenByCode',async request=>{
   assert.equal(request.nonce,'transaction-nonce');assert.equal(request.codeVerifier,'transaction-verifier');assert.equal(request.redirectUri,'https://jexodic.test/auth/callback');throw stop;
 });
 await assert.rejects(()=>createEntraClient(authConfig(env)).redeem('code','transaction-verifier','transaction-nonce'),error=>error===stop);
});
