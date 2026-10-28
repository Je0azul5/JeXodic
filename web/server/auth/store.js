import {randomUUID} from 'node:crypto';
import {readFile,mkdir,writeFile,rename} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import sql from 'mssql';

// Development only. Serializes writes and atomically replaces a private file.
export class FileAuthStore {
  constructor(path) { this.path=resolve(path);this.queue=Promise.resolve(); }
  run(action) {
    const task=this.queue.then(async()=>{
      let data;try{data=JSON.parse(await readFile(this.path,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;data={users:{},sessions:{},transactions:{}};}
      for(const kind of ['sessions','transactions'])for(const [key,value]of Object.entries(data[kind]))if(value.expires<=Date.now())delete data[kind][key];
      const result=action(data);
      await mkdir(dirname(this.path),{recursive:true,mode:0o700});
      await writeFile(this.path+'.tmp',JSON.stringify(data),{mode:0o600});await rename(this.path+'.tmp',this.path);
      return result;
    });
    this.queue=task.catch(()=>{});return task;
  }
  put(kind,key,value) { return this.run(d=>{if(Object.keys(d[kind]).length>=10000)throw Error('Capacidad de sesiones agotada.');d[kind][key]=value;}); }
  get(kind,key) { return this.run(d=>d[kind][key]); }
  take(kind,key) { return this.run(d=>{const value=d[kind][key];delete d[kind][key];return value;}); }
  user(identity) { return this.run(d=>{const key=identity.tenantId+':'+identity.objectId;const user=d.users[key]||{id:randomUUID()};user.name=identity.name;d.users[key]=user;return {...user,premium:false};}); }
  account(id) { return this.run(d=>{const user=Object.values(d.users).find(u=>u.id===id);return user?{...user,premium:false}:undefined;}); }
}

export class SqlAuthStore {
  constructor(env) {
    if(!env.SQL_SERVER || !env.SQL_DATABASE)throw Error('Configura SQL_SERVER y SQL_DATABASE.');
    const azure=!!env.WEBSITE_INSTANCE_ID;
    this.config={server:env.SQL_SERVER,database:env.SQL_DATABASE,options:{encrypt:true,trustServerCertificate:false},authentication:azure?{type:'azure-active-directory-msi-app-service',options:{}}:{type:'azure-active-directory-default',options:{}},pool:{max:5,min:0,idleTimeoutMillis:30000},connectionTimeout:30000};
  }
  async request() {
    if(!this.pool)this.pool=new sql.ConnectionPool(this.config).connect().catch(e=>{this.pool=null;throw e;});
    return (await this.pool).request();
  }
  async put(kind,key,value) {
    const r=await this.request();
    await r.input('kind',sql.VarChar(16),kind).input('key',sql.VarChar(64),key).input('value',sql.NVarChar(sql.MAX),JSON.stringify(value)).input('expires',sql.DateTime2,new Date(value.expires)).query(`DELETE FROM miniapps_auth.State WHERE ExpiresAt <= SYSUTCDATETIME(); INSERT INTO miniapps_auth.State (Kind,StateHash,Payload,ExpiresAt) VALUES (@kind,@key,@value,@expires);`);
  }
  async get(kind,key) { return this.state(kind,key,false); }
  async take(kind,key) { return this.state(kind,key,true); }
  async state(kind,key,consume) {
    const r=await this.request();const result=await r.input('kind',sql.VarChar(16),kind).input('key',sql.VarChar(64),key).query(consume?`DELETE FROM miniapps_auth.State OUTPUT deleted.Payload WHERE Kind=@kind AND StateHash=@key AND ExpiresAt>SYSUTCDATETIME()`:`SELECT Payload FROM miniapps_auth.State WHERE Kind=@kind AND StateHash=@key AND ExpiresAt>SYSUTCDATETIME()`);
    return result.recordset[0]?JSON.parse(result.recordset[0].Payload):undefined;
  }
  async user(identity) {
    const r=await this.request();
    const result=await r.input('tenant',sql.UniqueIdentifier,identity.tenantId).input('object',sql.UniqueIdentifier,identity.objectId).input('name',sql.NVarChar(200),identity.name).execute('miniapps_auth.ResolveIdentity');
    return {id:result.recordset[0].UserId,name:result.recordset[0].DisplayName};
  }
  async account(id) {
    const r=await this.request();
    const result=await r.input('id',sql.UniqueIdentifier,id).query(`SELECT u.UserId,u.DisplayName,CAST(CASE WHEN EXISTS(SELECT 1 FROM miniapps_auth.AppPermissions p WHERE p.UserId=u.UserId AND p.AppId='jexodic' AND p.Permission='premium') OR EXISTS(SELECT 1 FROM miniapps_auth.AppSubscriptions s WHERE s.UserId=u.UserId AND s.AppId='jexodic' AND s.Status='active' AND s.ExpiresAt>SYSUTCDATETIME()) THEN 1 ELSE 0 END AS bit) AS Premium FROM miniapps_auth.Users u WHERE u.UserId=@id AND u.DisabledAt IS NULL`);
    const row=result.recordset[0];return row?{id:row.UserId,name:row.DisplayName,premium:row.Premium}:undefined;
  }
}

export function createAuthStore(env) {
  if(env.SQL_SERVER||env.SQL_DATABASE)return new SqlAuthStore(env);
  if(env.NODE_ENV==='production'||env.WEBSITE_INSTANCE_ID)throw Error('SSO en Azure requiere SQL configurado y la migración revisada.');
  return new FileAuthStore(env.AUTH_DEV_STORE||'.local/auth.json');
}
