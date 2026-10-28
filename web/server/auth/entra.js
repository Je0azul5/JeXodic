import {ConfidentialClientApplication} from '@azure/msal-node';
import {createRemoteJWKSet, jwtVerify} from 'jose';

export function authConfig(env) {
  const origin = new URL(env.PUBLIC_ORIGIN || 'http://localhost:5173');
  if (origin.href !== origin.origin + '/' || (origin.protocol !== 'https:' && !(['localhost','127.0.0.1'].includes(origin.hostname) && env.NODE_ENV !== 'production'))) throw Error('PUBLIC_ORIGIN no válido para autenticación.');
  const tenantId = env.ENTRA_TENANT_ID;
  const clientId = env.ENTRA_CLIENT_ID;
  const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!guid.test(tenantId || '') || !guid.test(clientId || '') || !env.ENTRA_CLIENT_SECRET) throw Error('Configura ENTRA_TENANT_ID, ENTRA_CLIENT_ID y ENTRA_CLIENT_SECRET.');
  const authority = new URL(env.ENTRA_AUTHORITY);
  if (authority.protocol !== 'https:' || !/^[a-z0-9-]+\.ciamlogin\.com$/.test(authority.hostname) || authority.pathname !== `/${tenantId}` || authority.search || authority.hash || authority.username || authority.password) throw Error('ENTRA_AUTHORITY no válida.');
  return {origin:origin.origin, tenantId, clientId, clientSecret:env.ENTRA_CLIENT_SECRET, authority:authority.href, issuer:`https://${tenantId}.ciamlogin.com/${tenantId}/v2.0`, redirectUri:origin.origin+'/auth/callback'};
}

export async function validateIdentity(idToken, config, nonce, keys) {
  const {payload} = await jwtVerify(idToken, keys, {algorithms:['RS256'],issuer:config.issuer,audience:config.clientId,requiredClaims:['exp','iat','sub','tid','oid','nonce'],clockTolerance:5});
  if (payload.nonce !== nonce || payload.tid !== config.tenantId || !/^[0-9a-f-]{36}$/i.test(payload.oid)) throw Error('Identidad no válida.');
  return {tenantId:payload.tid, objectId:payload.oid, name:typeof payload.name==='string'?payload.name.slice(0,200):'Mi cuenta'};
}

export function createEntraClient(config) {
  // Each redemption gets its own MSAL cache; no user tokens are retained in a global cache.
  const client = () => new ConfidentialClientApplication({auth:{clientId:config.clientId,authority:config.authority,clientSecret:config.clientSecret,knownAuthorities:[new URL(config.authority).hostname]},system:{loggerOptions:{piiLoggingEnabled:false,loggerCallback:()=>{}}}});
  const keys = createRemoteJWKSet(new URL(config.authority+'/discovery/v2.0/keys'));
  return {
    authorize: parameters => client().getAuthCodeUrl({scopes:['openid','profile'],redirectUri:config.redirectUri,responseMode:'query',...parameters}),
    async redeem(code, verifier, nonce) {
      const result = await client().acquireTokenByCode({code,nonce,codeVerifier:verifier,redirectUri:config.redirectUri,scopes:['openid','profile']});
      if (!result?.idToken) throw Error('Token ausente.');
      return validateIdentity(result.idToken,config,nonce,keys);
    },
    logout: () => config.authority+'/oauth2/v2.0/logout?'+new URLSearchParams({client_id:config.clientId,post_logout_redirect_uri:config.origin+'/auth/signed-out'}),
  };
}
