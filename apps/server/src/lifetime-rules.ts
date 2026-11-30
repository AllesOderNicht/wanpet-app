import { createHash } from 'node:crypto';
import { Temporal } from '@js-temporal/polyfill';
import { Solar } from 'lunar-typescript';
import type { PetDeathReason, PetLifeStage } from '@wanpet/contracts' with { 'resolution-mode': 'import' };

export const HOUR = 3600000;
const stageByMonth: PetLifeStage[] = ['infant','infant','young','young','mature','mature','mating','middle','middle','middle','elder','elder'];

export function lifeStage(month: number): PetLifeStage {
  if (!Number.isInteger(month) || month < 1 || month > 12) throw new RangeError('Invalid lifetime month');
  return stageByMonth[month - 1]!;
}

export function monthBoundary(bornAt: Date, zone: string, elapsedMonths: number): Date {
  const birth = Temporal.Instant.fromEpochMilliseconds(bornAt.getTime()).toZonedDateTimeISO(zone);
  return new Date(birth.add({ months: elapsedMonths }).epochMilliseconds);
}

export function birthPillars(at: Date, zone: string): string[] {
  const local = Temporal.Instant.fromEpochMilliseconds(at.getTime()).toZonedDateTimeISO(zone);
  const pillars = Solar.fromYmdHms(local.year, local.month, local.day, local.hour, local.minute, local.second).getLunar().getEightChar();
  return [pillars.getYear(), pillars.getMonth(), pillars.getDay(), pillars.getTime()];
}

interface BodyClock {
  bornAt: Date; anniversaryAt: Date; healthSeed: string; settledHours: number;
  health: number; fullnessUnits: number; portions: number; diedAt: Date | null; deathReason: string | null;
}
export interface CareChange { source: 'meal' | 'found_food' | 'illness'; quantity: number; at: Date }

function roll(seed: string, hour: number, purpose: string) {
  return createHash('sha256').update([seed, purpose, hour].join(':')).digest().readUInt32BE(0) / 0x100000000;
}

/** Each anchored hour is evaluated exactly once, including across restarts. One life bounds the loop. */
export function advanceBody(previous: BodyClock, until: Date) {
  let { health, fullnessUnits, portions, settledHours, diedAt } = previous;
  let deathReason = previous.deathReason as PetDeathReason | null;
  const changes: CareChange[] = [];
  const last = Math.floor((Math.min(+until, +previous.anniversaryAt) - +previous.bornAt) / HOUR);
  while (!diedAt && settledHours < last) {
    const hour = ++settledHours;
    const at = new Date(+previous.bornAt + hour * HOUR);
    if (+at >= +previous.anniversaryAt) break;
    fullnessUnits = Math.max(0, fullnessUnits - 125);
    if (fullnessUnits <= 2500 && portions === 0 && hour % 24 === 0 && roll(previous.healthSeed, hour, 'forage') < .2) {
      portions++;
      changes.push({ source: 'found_food', quantity: 1, at });
    }
    if (fullnessUnits <= 2500 && portions > 0) {
      portions--; fullnessUnits += 2500;
      changes.push({ source: 'meal', quantity: -1, at });
    }
    if (roll(previous.healthSeed, hour, 'health') < .02) {
      health = Math.max(0, health - 10);
      changes.push({ source: 'illness', quantity: -10, at });
    }
    if (!fullnessUnits || !health) {
      diedAt = at;
      deathReason = !fullnessUnits ? 'hunger' : 'illness';
    }
  }
  if (!diedAt && +until >= +previous.anniversaryAt) {
    diedAt = previous.anniversaryAt;
    deathReason = 'old_age';
  }
  return { health, fullnessUnits, portions, settledHours, diedAt, deathReason, changes };
}
