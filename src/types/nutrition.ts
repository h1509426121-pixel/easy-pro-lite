export type DayType = 'training' | 'rest'
export type BreakfastOption = 'standard' | 'light_carb' | 'skipped' | null
export type LunchOption = 'balanced' | 'high_carb_low_protein' | 'heavy_oil_sodium' | null
export type DinnerOption = 'chicken' | 'beef' | 'shrimp' | 'fish_tofu' | 'eat_out' | null
export type LightStatus = 'green' | 'yellow' | 'red' | 'idle'
export interface NutritionEstimate {
  mealKey:string; wheyScoops:0|1|2; foodProteinG:number|null; wheyProteinG:number|null; calciumMg:number|null; sodiumMg:number|null;
}
export interface DailyNutritionLog {
  date:string; dayType:DayType; dayTypeManualOverride:boolean;
  meals:{breakfast:BreakfastOption;lunch:LunchOption;snackDone:boolean;preWorkoutBanana:boolean;dinner:DinnerOption;extraGreens:boolean;usedIodizedSalt:boolean};
  supplements:{probiotic:boolean;fishOilAndD3:boolean;creatine:boolean;wheyScoops:0|1|2;magnesium:boolean};
  waterMl:number;thawedNextMeat:boolean;note?:string;estimate?:NutritionEstimate|null;updatedAt:number;deletedAt?:number|null;
}
export interface PantryItem {
  id:string;name:string;channel:'jd_yhd'|'offline_walkby';category:'protein'|'dairy_egg'|'carb_veg'|'condiment_supp';status:'in_stock'|'low'|'out';specHint?:string;updatedAt:number;
}
export interface BiweeklyCheckIn {
  id:string;date:string;waistCm?:number;energyRating:'strong'|'normal'|'fatigued';avgWeight7d:number|null;prevAvgWeight7d:number|null;
  systemVerdict:'maintain'|'add_carb'|'trim_rest_carb'|'sodium_water_flag'|'insufficient_data';updatedAt:number;
}

// Phase 2 read-only contract, not a calibration implementation.
export type NutritionWeightReader = (profileId:string, startDate:string, endDate:string) => Promise<ReadonlyArray<{date:string;weightKg:number;device:string;condition:string}>>;
