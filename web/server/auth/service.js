import {createHash,randomBytes} from 'node:crypto';
import {anonymousSession} from '../access.js';
import {authConfig,createEntraClient} from './entra.js';
import {createAuthStore} from './store.js';
const random=()=>randomBytes(32).toString('base64url');
const hash=value=>createHash('sha256').update(value).digest('hex');
const redirect=(location,cookies=[])=>{const headers=new Headers({Location:location,'Cache-Control':'no-store'});for(const cookie of [cookies].flat())headers.append('Set-Cookie',cookie);return new Response(null,{status:303,headers});};
const json=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});

export function createAuthService(env,{store,provider}={}) {
  const enabled=env.APP_SSO_ENABLED!=='false';
  const guest={...anonymousSession({APP_SSO_ENABLED:enabled?'true':'false'}),providers:enabled?['entra']:[]};
  if(!enabled)return {session:async()=>guest,handle:async()=>json({error:'Autenticación deshabilitada.'},503)};
  const config=authConfig(env);
  store ||= createAuthStore(env);provider ||= createEntraClient(config);
  const secure=config.origin.startsWith('https:');
  const sessionName=secure?'__Host-jexodic-session':'jexodic-session';
  const transactionName=secure?'__Host-jexodic-auth':'jexodic-auth';
  const cookie=(name,value,seconds)=>`${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure?'; Secure':''}`;
  const cookies=req=>Object.fromEntries(String(req.headers.cookie||'').split(';').map(v=>v.trim().split('=')));
  const record=async req=>{const id=cookies(req)[sessionName];return /^[\w-]{43}$/.test(id||'')?store.get('sessions',hash(id)):undefined;};
  return {
    async session(req) {
      const saved=await record(req);if(!saved)return guest;
      const user=await store.account(saved.userId);if(!user)return guest;
      return {...guest,authenticated:true,premium:!!user.premium,user:{id:user.id,name:user.name,provider:'entra'},csrfToken:saved.csrf};
    },
    async handle(req,url) {
      if(url.pathname==='/auth/login'&&req.method==='GET') {
        if(req.headers['sec-fetch-site']==='cross-site')return json({error:'Inicia sesión desde JeXodic.'},403);
        const verifier=random(),nonce=random(),state=random(),id=random();
        const location=await provider.authorize({state,nonce,codeChallenge:hashBase64(verifier),codeChallengeMethod:'S256'});
        await store.put('transactions',hash(id),{state,nonce,verifier,expires:Date.now()+600000});
        return redirect(location,cookie(transactionName,id,600));
      }
      if(url.pathname==='/auth/callback'&&req.method==='GET') {
        const id=cookies(req)[transactionName];
        const transaction=/^[\w-]{43}$/.test(id||'')?await store.take('transactions',hash(id)):undefined;
        const clear=cookie(transactionName,'',0);
        if(!transaction || url.searchParams.getAll('state').length!==1 || url.searchParams.get('state')!==transaction.state)return redirect('/?auth_error=invalid_state#cuenta',clear);
        if(url.searchParams.has('error'))return redirect('/?auth_error='+ (url.searchParams.get('error')==='access_denied'?'cancelled':'provider')+'#cuenta',clear);
        try {
          if(url.searchParams.getAll('code').length!==1)throw Error('Código ausente.');
          const identity=await provider.redeem(url.searchParams.get('code'),transaction.verifier,transaction.nonce);
          const user=await store.user(identity),sessionId=random();
          // Invalidate a prior session before replacing its cookie.
          const old=cookies(req)[sessionName];if(old)await store.take('sessions',hash(old));
          await store.put('sessions',hash(sessionId),{userId:user.id,csrf:random(),expires:Date.now()+7*86400000});
          return redirect('/#cuenta',[cookie(sessionName,sessionId,7*86400),clear]);
        }catch(error){const code=error.code||error.errorCode;console.warn('Entra callback failed:', /^[A-Z0-9_]+$/i.test(code||'')?code:'AUTH_CALLBACK_FAILED', ['Error','TypeError','ServerError','ClientAuthError','InteractionRequiredAuthError'].includes(error.name)?error.name:'', ['iss','aud','exp','iat','sub','tid','oid','nonce'].includes(error.claim)?'claim='+error.claim:'');return redirect('/?auth_error=signin#cuenta',clear);}
      }
      if(url.pathname==='/auth/logout'&&req.method==='POST') {
        if(req.headers.origin!==config.origin)return json({error:'Origen no permitido.'},403);
        const saved=await record(req);
        if(!saved || req.headers['x-csrf-token']!==saved.csrf)return json({error:'Sesión no válida. Recarga la página.'},403);
        await store.take('sessions',hash(cookies(req)[sessionName]));
        return new Response(JSON.stringify({logoutUrl:provider.logout()}),{headers:{'Content-Type':'application/json','Cache-Control':'no-store','Set-Cookie':cookie(sessionName,'',0)}});
      }
      if(url.pathname==='/auth/signed-out'&&req.method==='GET')return redirect('/#cuenta');
      return json({error:'Ruta de autenticación no encontrada.'},404);
    },
  };
}
const hashBase64=value=>createHash('sha256').update(value).digest('base64url');
