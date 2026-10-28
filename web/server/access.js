// Worker previews fail closed unless open access is explicitly selected.
export function anonymousSession(env = {}) {
  const ssoEnabled = env.APP_SSO_ENABLED !== 'false';
  return {ssoEnabled, authenticated:false, premium:!ssoEnabled, user:null, providers:[]};
}
