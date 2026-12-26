import { normalizeAccountName } from './accountName.js'

export async function deriveUsernameEmail(secret, name) {
  const canonical=normalizeAccountName(name)
  if(typeof secret!=='string'||new TextEncoder().encode(secret).length<32||!canonical)throw new Error('NOT_CONFIGURED')
  const enc=new TextEncoder()
  const key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign'])
  // Independent domain + HMAC label; never collide with any numeric V2 account.
  const hash=new Uint8Array(await crypto.subtle.sign('HMAC',key,enc.encode('easy-pro:username-auth:v4:'+canonical)))
  return Array.from(hash,b=>b.toString(16).padStart(2,'0')).join('')+'@username.easypro.local'
}

const ok=extra=>({ok:true,status:200,...extra})
const fail=(code,status=400)=>({ok:false,status,code})
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
const taken=e=>['email_exists','user_already_exists'].includes(e?.code)||/already (been )?registered|already exists/i.test(String(e?.message??''))
export const validUsernamePassword=p=>typeof p==='string'&&Array.from(p).length>=8&&new TextEncoder().encode(p).length<=72&&!p.includes('\0')

export function createUsernameAuthHandler({deriveEmail,allowRegistration,createUser,verifyPassword,finalize}){
  if([deriveEmail,allowRegistration,createUser,verifyPassword,finalize].some(fn=>typeof fn!=='function'))throw Error('INVALID_ADAPTERS')
  return async function handle(body){
    if(!body||typeof body!=='object'||Array.isArray(body)||typeof body.action!=='string')return fail('INVALID_INPUT')
    const username=normalizeAccountName(body.username)
    if(!username)return fail('INVALID_INPUT')
    if(!['resolve','register'].includes(body.action))return fail('INVALID_INPUT')
    let email
    try{email=await deriveEmail(username)}catch{return fail('SERVICE_UNAVAILABLE',503)}
    // Resolve intentionally reveals no information about whether the name exists.
    if(body.action==='resolve')return ok({email})
    if(!validUsernamePassword(body.password))return fail('WEAK_PASSWORD')
    try{if(await allowRegistration()!==true)return fail('RATE_LIMITED',429)}catch{return fail('SERVICE_UNAVAILABLE',503)}
    let id
    try{
      id=await createUser({email,password:body.password,username})
    } catch(error) {
      if(!taken(error))return fail('SERVICE_UNAVAILABLE',503)
      // A partial registration can leave a GoTrue user without the private
      // account mapping. Prove the same password before attempting finalize.
      try{id=await verifyPassword({email,password:body.password})}
      catch{return fail('ACCOUNT_NAME_TAKEN',409)}
      if(!uuid(id))return fail('ACCOUNT_NAME_TAKEN',409)
    }
    if(!uuid(id))return fail('SERVICE_UNAVAILABLE',503)
    try{
      const result=await finalize({id,email,username})
      if(result?.created===false)return fail('ACCOUNT_NAME_TAKEN',409)
      if(result?.created!==true||result?.user_id!==id)return fail('SERVICE_UNAVAILABLE',503)
      return ok()
    }catch{return fail('SERVICE_UNAVAILABLE',503)}
  }
}
