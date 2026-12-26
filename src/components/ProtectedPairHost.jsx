import { useState } from 'react'
import App from '../App.jsx'
import { StoreProvider } from '../state/StoreContext.jsx'
import { createAccountPartnerV2 } from '../core/accountPartnerV2.js'
import {enrollProtectedPair,protectedPairEnrollmentAvailable} from '../core/protectedPairEnrollment.js'
import { createProtectedPairTransport, blockedProtectedPairTransport } from '../core/protectedPairConfig.js'

// No identity/account UI gates the established two-profile local archive.
// The original screen and direct profile switch are preserved, while every
// cloud request goes through the protected, server-authenticated adapter.
// Invalid identity/membership/config can produce a sync error only; it must
// never clear local data, infer a user from a nickname or use public RPCs.
export default function ProtectedPairHost({storage,api:injected}) {
  const [transport]=useState(()=>{
    try {
      const api=injected||createAccountPartnerV2({storage,enabled:true})
      return createProtectedPairTransport({storage,api})
    } catch {
      return blockedProtectedPairTransport()
    }
  })
  const service={
    enabled:true,blocked:true,protectedPair:true,
    legacyUnknown:transport.status==='blocked',
    protectedPairStatus:transport.status,
    onEnrollPair:protectedPairEnrollmentAvailable(storage)?args=>enrollProtectedPair({storage,...args}):undefined,
  }
  return <StoreProvider storage={storage} syncFetch={transport.fetch} syncRouteActive={transport.isCurrent}><App buddyService={service}/></StoreProvider>
}
