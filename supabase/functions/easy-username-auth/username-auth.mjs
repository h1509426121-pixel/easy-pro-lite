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

export function createUsernameAuthHandler({deriveEmail,lookupEmail=async()=>null,allowRegistration,createUser,verifyPassword,finalize,claimReset,changePassword,finishReset}){
  if([deriveEmail,lookupEmail,allowRegistration,createUser,verifyPassword,finalize].some(fn=>typeof fn!=='function'))throw Error('INVALID_ADAPTERS')
  return async function handle(body){
    if(!body||typeof body!=='object'||Array.isArray(body)||typeof body.action!=='string')return fail('INVALID_INPUT')
    if(body.action==='reset'){
      const username=normalizeAccountName(body.username)
      if(!username)return fail('INVALID_INPUT')
      if(typeof body.token!=='string'||!/^r4\.[0-9a-f]{64}$/.test(body.token))return fail('INVALID_RESET_CODE')
      if(!validUsernamePassword(body.password))return fail('WEAK_PASSWORD')
      if([claimReset,changePassword,finishReset].some(fn=>typeof fn!=='function'))return fail('SERVICE_UNAVAILABLE',503)
      let claim
      try{claim=await claimReset(username,body.token)}catch{return fail('SERVICE_UNAVAILABLE',503)}
      if(!claim||!uuid(claim.user_id)||!uuid(claim.reset_id))return fail('INVALID_RESET_CODE')
      // From here on the account is suspended. Never re-enable on any failed
      // or unconfirmed password operation; the operator must review a retry.
      try{
        if(await changePassword(claim.user_id,body.password)!==true)return fail('RESET_PENDING',503)
        if(await finishReset(claim.user_id,claim.reset_id)!==true)return fail('RESET_PENDING',503)
        return ok()
      }catch{return fail('RESET_PENDING',503)}
    }
    const username=normalizeAccountName(body.username)
    if(!username)return fail('INVALID_INPUT')
    if(!['resolve','register'].includes(body.action))return fail('INVALID_INPUT')
    if(body.action==='register'){
      if(!validUsernamePassword(body.password))return fail('WEAK_PASSWORD')
      try{if(await allowRegistration()!==true)return fail('RATE_LIMITED',429)}catch{return fail('SERVICE_UNAVAILABLE',503)}
    }
    let email
    try{
      const existing=await lookupEmail(username)
      if(existing!==null){
        if(typeof existing!=='string'||!(/^[0-9a-f]{64}@username[.]easypro[.]local$/).test(existing))return fail('SERVICE_UNAVAILABLE',503)
        if(body.action==='register')return fail('ACCOUNT_NAME_TAKEN',409)
        return ok({email:existing})
      }
      email=await deriveEmail(username)
    }catch{return fail('SERVICE_UNAVAILABLE',503)}
    // Unknown names receive a deterministic synthetic address, not an
    // existence flag. A finalized account always uses its stored address.
    if(body.action==='resolve')return ok({email})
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
