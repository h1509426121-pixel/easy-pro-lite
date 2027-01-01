import {it,expect} from 'vitest'
import {strengthBestText} from '../src/components/recordPresentation.js'
it('migrated strength detail shows original Chinese weight unit',()=>{
 expect(strengthBestText({mode:'plates',unit:'jin',allTimeBest:{weight:30,reps:12}})).toBe('30 斤/侧 × 12 次')
 expect(strengthBestText({mode:'total',unit:'lb',allTimeBest:{weight:45,reps:10}})).toBe('45 lb × 10 次')
})
