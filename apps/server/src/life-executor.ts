import type { CatActivity, CatIntent, ContentManifest } from '@wanpet/contracts' with { 'resolution-mode': 'import' };
import type { CatState } from './cat-life';
import { activityUnavailable, interruptCatIntent, petMood, satisfy } from './cat-life';
import { ACTIVITIES } from './pet-activities';

const unit = (v: number) => Math.min(1, Math.max(0, Math.round(v * 1000000) / 1000000));
export function driftLife(previous: CatState, now: number): CatState {
  const state = structuredClone(previous), hours = Math.max(0, now - state.updatedAt) / 3600000;
  state.needs.hunger = unit(state.needs.hunger + hours * .14);
  state.needs.fatigue = unit(state.needs.fatigue + hours * .12);
  state.needs.stimulation = unit(state.needs.stimulation + hours * .1);
  state.needs.alertness = unit(state.needs.alertness - hours * .6);
  state.body.thirst = unit(state.body.thirst + hours * .1);
  state.body.bowel = unit(state.body.bowel + hours * .07);
  state.body.cleanliness = unit(state.body.cleanliness - hours * .025);
  state.mood = { ...petMood(state), label: previous.mood.label };
  state.updatedAt = now;
  return state;
}
export function legacyLife(previous: CatState, now: number): CatState {
  const state = structuredClone(previous);
  // Unused reservations are cancelled; an already consumed portion receives its earned share once.
  interruptCatIntent(state, now);
  state.facilities.food.reservedBy = null; state.facilities.water.reservedBy = null;
  state.invitation = null;
  return driftLife(state, now);
}
export function beginAction(previous: CatState, manifest: ContentManifest, id: string, now: number): CatState {
  const state = driftLife(previous, now);
  const activity: CatActivity = Object.hasOwn(ACTIVITIES, manifest.semanticKey) ? manifest.semanticKey as CatActivity : 'rest';
  const reason = activityUnavailable(state, activity);
  if (reason) throw new Error('CAPABILITY_NOT_READY');
  if (activity === 'eat') state.facilities.food.portions--;
  if (activity === 'drink') state.facilities.water.portions--;
  state.intent = { id, activity, spot: ACTIVITIES[activity].spot, surface: 'interior', protocolVersion: 3, stage: 'active', startedAt: new Date(now).toISOString(), usingAt: new Date(now).toISOString(), durationSeconds: Math.ceil(manifest.durationMs / 1000), contentVersionId: manifest.contentVersionId, semanticKey: manifest.semanticKey };
  state.decisionSource = 'jev';
  return state;
}
export function finishAction(previous: CatState, now: number, interrupted = false): CatState {
  const intent = previous.intent;
  if (!intent || intent.protocolVersion !== 3 || intent.stage !== 'active') return driftLife(previous, now);
  const end = Date.parse(intent.startedAt) + intent.durationSeconds * 1000;
  const effective = Math.max(previous.updatedAt, Math.min(now, end));
  let state = driftLife(previous, effective);
  const fraction = interrupted ? Math.min(1, Math.max(0, now - Date.parse(intent.startedAt)) / (intent.durationSeconds * 1000)) : 1;
  // Generated expressions have no implicit gameplay effects.
  if (Object.hasOwn(ACTIVITIES, intent.semanticKey ?? intent.activity)) {
    if (!interrupted || ['eat', 'drink'].includes(intent.activity)) satisfy(state, intent.activity, intent.spot, fraction);
  }
  state.intent = interrupted ? null : { ...intent, stage: 'completed' };
  return driftLife(state, now);
}

/** The account lock serializes a room action ending with travel or permanent departure. */
export async function stopRoomAction(tx: import('./database').Transaction, petId: string, now: number, reason: 'TRAVEL_STARTED' | 'PET_LIFE_ENDED') {
  const row = await tx.petState.findUnique({ where: { petId } });
  if (!row) return;
  const execution = row.executionId ? await tx.actionExecution.findUnique({ where: { id: row.executionId } }) : null;
  let state = row.state as unknown as CatState;
  if (execution?.status === 'active') {
    const ended = execution.endsAt.getTime();
    const phase = ended < now || (ended === now && reason === 'TRAVEL_STARTED') ? 'completed' : 'interrupted';
    state = finishAction(state, now, phase === 'interrupted');
    await tx.actionExecution.update({ where: { id: execution.id }, data: { status: phase, completedAt: phase === 'completed' ? execution.endsAt : new Date(now) } });
    await tx.actionEffectLedger.create({ data: { executionId: execution.id, phase, effect: { reason } } });
  }
  state = { ...driftLife(state, now), intent: null, invitation: null };
  const saved = await tx.petState.update({ where: { petId }, data: { state: state as any, executionId: null, ...(reason === 'PET_LIFE_ENDED' && { enabled: false, decisionOwner: null, decisionUntil: null }), revision: { increment: 1 }, updatedAt: new Date(now) } });
  await tx.petLife.update({ where: { petId }, data: { state: state as any, revision: saved.revision, updatedAt: new Date(now) } });
}
