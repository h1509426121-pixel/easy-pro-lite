import { useState,useRef,useCallback } from 'react'
import App from '../App.jsx'
import { StoreProvider } from '../state/StoreContext.jsx'
import { createAccountPartnerV2 } from '../core/accountPartnerV2.js'
import {enrollProtectedPair,protectedPairEnrollmentAvailable,enrollKeylessPair,keylessPairEnrollmentAvailable} from '../core/protectedPairEnrollment.js'
import { createProtectedPairTransport, blockedProtectedPairTransport, readProtectedPairConfig } from '../core/protectedPairConfig.js'

// No identity/account UI gates the established two-profile local archive.
// The original screen and direct profile switch are preserved, while every
// cloud request goes through the protected, server-authenticated adapter.
// Invalid identity/membership/config can produce a sync error only; it must
// never clear local data, infer a user from a nickname or use public RPCs.
export default function ProtectedPairHost({storage,api:injected}) {
  const [api]=useState(()=>injected||createAccountPartnerV2({storage,enabled:true}))
  const [transport]=useState(()=>{
    try {
      return createProtectedPairTransport({storage,api})
    } catch {
      return blockedProtectedPairTransport()
    }
  })
  const [config]=useState(()=>readProtectedPairConfig(storage).config)
  const readyCursor=useRef(-1),readyFlight=useRef(false)
  const markReady=useCallback(async cursor=>{
    if(cursor<=readyCursor.current||readyFlight.current||!config?.roomKey.startsWith('pair-v5:')||!transport.isCurrent())return
    readyFlight.current=true
    try{if(await api.keylessPairReady(config.roomKey.slice(8),cursor,config.ownerId)===true)readyCursor.current=Math.max(readyCursor.current,cursor)}
    finally{readyFlight.current=false}
  },[api,config,transport])
  const keylessPair=keylessPairEnrollmentAvailable(storage)
  const service={keylessPair,
    enabled:true,blocked:true,protectedPair:true,
    legacyUnknown:transport.status==='blocked',
    protectedPairStatus:transport.status,
    onEnrollPair:keylessPair?args=>enrollKeylessPair({storage,...args}):protectedPairEnrollmentAvailable(storage)?args=>enrollProtectedPair({storage,...args}):undefined,
  }
  return <StoreProvider storage={storage} syncFetch={transport.fetch} syncRouteActive={transport.isCurrent} onPairSyncReady={config?.roomKey.startsWith('pair-v5:')?markReady:undefined}><App buddyService={service}/></StoreProvider>
}
