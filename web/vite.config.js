import {defineConfig,loadEnv} from 'vite';
import {createNodeServer} from './server/node.js';

export default defineConfig(({mode})=>{
  const env={...process.env,...loadEnv(mode,process.cwd(),'')};
  let backend;
  return {
    server:{host:'localhost',port:5173,strictPort:true,proxy:{'/api':'http://127.0.0.1:5175','/auth':'http://127.0.0.1:5175'}},
    plugins:[{
      name:'jexodic-local-backend',
      async configureServer(server) {
        backend=createNodeServer({assets:{},env:{...env,PUBLIC_ORIGIN:env.PUBLIC_ORIGIN||'http://localhost:5173'}});
        await new Promise((resolve,reject)=>{backend.once('error',reject);backend.listen(0,'127.0.0.1',resolve);});
        const target=`http://127.0.0.1:${backend.address().port}`;
        for(const path of ['/api','/auth'])server.config.server.proxy[path]={target};
      },
      async closeBundle() {
        if(backend){const closing=backend;backend=undefined;closing.closeAllConnections();await new Promise(resolve=>closing.close(resolve));}
      },
    }],
  };
});
