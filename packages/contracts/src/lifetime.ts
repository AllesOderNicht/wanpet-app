export type PetLifeStage = 'infant' | 'young' | 'mature' | 'mating' | 'middle' | 'elder';
export type PetDeathReason = 'old_age' | 'hunger' | 'illness';
export interface LifetimeMonth {
  month: number;
  stage: PetLifeStage;
  startedAt: string;
}
export interface PetLifetimeView {
  petId: string;
  origin: 'birth' | 'legacy';
  bornAt: string;
  birthTimezone: string;
  birthPillars: string[] | null;
  anniversaryAt: string;
  serverNow: string;
  month: number;
  stage: PetLifeStage;
  diedAt: string | null;
  deathReason: PetDeathReason | null;
  health: number;
  fullness: number;
  portions: number;
  inventoryFood: number;
  nextForageAt: string | null;
  nextTendAt: string | null;
  months: LifetimeMonth[];
}
export type LifetimeCareRequest =
  | { action: 'stock'; portions: number }
  | { action: 'tend' | 'forage' };
