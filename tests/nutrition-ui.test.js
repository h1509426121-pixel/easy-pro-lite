import {it,expect} from 'vitest'
import {readFileSync} from 'node:fs'
const src=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8')
it('exposes one nutrition entrance in existing data area and uses independent layer',()=>{
 const data=src('src/pages/DataPage.jsx'),app=src('src/App.jsx')
 expect(data).toMatch(/肌群与恢复[\s\S]*今日营养[\s\S]*健康数据与导入/)
 expect(app).toContain("open('nutrition')")
 expect(app).toContain('<NutritionSheet')
 expect(src('src/core/navigation.js')).not.toContain('nutrition')
})
it('does not alter isolated health DB or training schema',()=>{
 expect(src('src/core/healthStore.js')).toContain('const DB_VERSION = 2')
 expect(src('src/core/schema.js')).not.toContain('nutrition')
})
it('nutrition uses verified owner scope and a separately gated sync transport',()=>{
 expect(src('src/components/AccountCloudBridge.jsx')).toContain('createNutritionSync')
 expect(src('src/core/accountPartnerV2.js')).toContain("easy_lite_nutrition_push")
 expect(src('src/components/FormalBuddyHost.jsx')).toContain('nutritionAccount=')
 expect(src('src/core/nutritionSync.js')).toContain('VITE_EASY_NUTRITION_SYNC_V1')
})
