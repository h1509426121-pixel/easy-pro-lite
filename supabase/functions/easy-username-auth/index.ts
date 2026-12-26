// New username namespace. No SMS or email delivery; the synthetic address is
// internal and never used to recover identity. Existing numeric accounts and
// easy-phone-auth remain untouched. The original HMAC secret is domain-separated.
// Deploy with verify_jwt=false: public registration/resolve use no JWT claims;
// all administrative actions stay server-side and are independently throttled.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1'
import { createUsernameAuthHandler, deriveUsernameEmail } from './username-auth.mjs'
const allowedOrigin=Deno.env.get('EASY_ALLOWED_ORIGIN')??'https://h1509426121-pixel.github.io'
const cors={'Access-Control-Allow-Origin':allowedOrigin,'Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type','Access-Control-Allow-Methods':'POST, OPTIONS','Vary':'Origin'}
const json=(body:unknown,status:number)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store',...cors}})
Deno.serve(async req=>{
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors})
  if(req.method!=='POST')return json({ok:false,code:'INVALID_INPUT'},405)
  const url=Deno.env.get('SUPABASE_URL')??'', service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')??'', anon=Deno.env.get('SUPABASE_ANON_KEY')??'', missingKey=Deno.env.get('PHONE_AUTH_HMAC_KEY')??''
  if(!url||!service||!anon)return json({ok:false,code:'NOT_CONFIGURED'},503)
  // Own API-key check, because the public bootstrap accepts publishable keys
  // and no user JWT yet. This does not establish user identity; password
  // verification and service-only mapping are independently mandatory.
  let keys:string[]=[anon]
  try{const parsed=JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS')??'{}');keys=keys.concat(Object.values(parsed).filter((v):v is string=>typeof v==='string'&&v.startsWith('sb_publishable_')))}catch{}
  if(!keys.includes(req.headers.get('apikey')??''))return json({ok:false,code:'INVALID_INPUT'},401)
  // Bound data before parsing; only two small fields may be sent.
  let body:unknown
  try{
    const reader=req.body?.getReader()
    if(!reader)return json({ok:false,code:'INVALID_INPUT'},400)
    const chunks:Uint8Array[]=[];let size=0
    while(true){const next=await reader.read();if(next.done)break;size+=next.value.byteLength
      if(size>4096){await reader.cancel();return json({ok:false,code:'INVALID_INPUT'},400)}
      chunks.push(next.value)}
    const bytes=new Uint8Array(size);let offset=0
    for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}
    body=JSON.parse(new TextDecoder().decode(bytes))
  }catch{return json({ok:false,code:'INVALID_INPUT'},400)}
  const authConfig={persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}
  const admin=createClient(url,service,{auth:authConfig})
  const handler=createUsernameAuthHandler({
    deriveEmail:(username:string)=>deriveUsernameEmail(missingKey,username),
    lookupEmail:async(username:string)=>{
      const {data,error}=await admin.rpc('easy_v4_username_lookup',{p_name:username})
      if(error)throw error
      return data??null
    },
    allowRegistration:async()=>{
      const {data,error}=await admin.rpc('easy_v4_username_allow_registration')
      if(error)throw error
      return data===true
    },
    createUser:async({email,password,username}:{email:string,password:string,username:string})=>{
      const {data,error}=await admin.auth.admin.createUser({
        email,password,email_confirm:true,app_metadata:{easy_username_v4:username}
      })
      if(error)throw error
      return data.user?.id
    },
    verifyPassword:async({email,password}:{email:string,password:string})=>{
      // No admin/role token used to pretend a password is correct.
      const verifier=createClient(url,anon,{auth:authConfig})
      const {data,error}=await verifier.auth.signInWithPassword({email,password})
      if(error||!data.user||data.user.is_anonymous)throw Error('INVALID_CREDENTIALS')
      const uid=data.user.id
      // This temporary retry-verification session is not returned or stored.
      await verifier.auth.signOut({scope:'local'}).catch(()=>{})
      return uid
    },
    finalize:async({id,email,username}:{id:string,email:string,username:string})=>{
      const {data,error}=await admin.rpc('easy_v4_username_signup_finalize',{p_user_id:id,p_email:email,p_name:username})
      if(error)throw error
      return data
    },
    claimReset:async(username:string,token:string)=>{
      const {data,error}=await admin.rpc('easy_v4_username_claim_reset',{p_name:username,p_token:token})
      if(error)throw error
      return data
    },
    changePassword:async(id:string,password:string)=>{
      const {data,error}=await admin.auth.admin.updateUserById(id,{password})
      if(error)throw error
      return data.user?.id===id
    },
    finishReset:async(id:string,resetId:string)=>{
      const {data,error}=await admin.rpc('easy_v4_username_finish_reset',{p_user_id:id,p_reset_id:resetId})
      if(error)throw error
      return data===true
    }
  })
  const result=await handler(body)
  return json(result,result.status)
})
