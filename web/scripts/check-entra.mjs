// Never print raw App Service settings or exception objects from Azure CLI.
import {execFileSync} from 'node:child_process';
const expected={APP_SSO_ENABLED:'true',PUBLIC_ORIGIN:'https://jexodic.azurewebsites.net',ENTRA_TENANT_ID:'cab93418-13af-4320-98fd-cfeb1fcdcc4c',ENTRA_CLIENT_ID:'11836551-efee-4532-93e4-c66845a9cd24',ENTRA_AUTHORITY:'https://je0azul5.ciamlogin.com/cab93418-13af-4320-98fd-cfeb1fcdcc4c',SQL_SERVER:'cementory.database.windows.net',SQL_DATABASE:'miniapps',NODE_ENV:'production'};
let settings;
try {
  const rows=JSON.parse(execFileSync('az',['webapp','config','appsettings','list','--resource-group','gomun','--name','jexodic','-o','json'],{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:60000,maxBuffer:1024*1024}));
  settings=Object.fromEntries(rows.map(row=>[row.name,row.value]));
}catch {console.error('No se pudo leer la configuración de Azure. Comprueba la sesión y los permisos de Azure CLI.');process.exit(1);}
for(const [name,value] of Object.entries(expected))console.log(name+': '+(!settings[name]?'FALTA':settings[name]===value?'OK':'DIFIERE del valor esperado'));
const secret=settings.ENTRA_CLIENT_SECRET;
const reference=secret?.startsWith('@Microsoft.KeyVault(');
console.log('ENTRA_CLIENT_SECRET: '+(!secret?'FALTA':reference?'REFERENCIA KEY VAULT (resolución pendiente)':'CONFIGURADO (valor oculto; validez pendiente del intercambio)'));
if(process.argv.includes('--dev')) {
  if(!secret||reference){console.error('Para desarrollo configura ENTRA_CLIENT_SECRET localmente o proporciona acceso autorizado a la referencia de Key Vault.');process.exit(1);}
  // A local process receives the credential in memory; nothing is written to .env.
  // Production settings are only read. Production SQL is never used by this mode.
  Object.assign(process.env,{
    ...Object.fromEntries(Object.entries(expected).filter(([name])=>name.startsWith('ENTRA_'))),
    ENTRA_CLIENT_SECRET:secret,APP_SSO_ENABLED:'true',NODE_ENV:'development',PUBLIC_ORIGIN:'http://localhost:5173',
    SQL_SERVER:'',SQL_DATABASE:'',AUTH_DEV_STORE:'.local/auth.json',
  });
  const {createServer}=await import('vite');
  const server=await createServer();await server.listen();
  console.log('Prueba local: http://localhost:5173/#cuenta (credencial solo en memoria; SQL de producción desconectado).');
  for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>server.close().finally(()=>process.exit(0)));
}else {
  for(const path of ['/healthz','/api/session','/auth/login']) {
    try {
      const response=await fetch(expected.PUBLIC_ORIGIN+path,{redirect:'manual',signal:AbortSignal.timeout(15000)});
      console.log('PRODUCCIÓN '+path+': HTTP '+response.status);
      if(path==='/api/session'&&response.ok){const session=await response.json();console.log('SSO desplegado: '+(session.ssoEnabled===true?'ACTIVO':session.ssoEnabled===false?'DESACTIVADO':'sin indicador'));}
    }catch {console.log('PRODUCCIÓN '+path+': no se pudo comprobar');}
  }
}
