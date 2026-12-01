import type {AuthResponse, PlayerSnapshot, RewardLine, CatLifeView, CatLifeRequest, PetProfileView, PetProfileRequest, PetCareRequest,CatSurface,ChatStreamState} from '../../../../packages/contracts/src/index';
import {CHAT_FACE_HEADER, CHAT_FACE_VERSION} from '../../../../packages/contracts/src/index';
import * as wire from './wire';
import * as companionWire from './companion-wire';
import * as lifeWire from './lifetime-wire';
import type {PetBirthInput, PetBirthView, PetAppearanceView, PetLifetimeView, LifetimeCareRequest, LifeEventCard, LifeEventAction} from '../../../../packages/contracts/src/index';
import type {CompanionSnapshot,EnvironmentRequest,EnvironmentView,ContentManifest,LatestUtterance} from '../../../../packages/contracts/src/index';
import {ChatTurnWatcher,ChatStreamRegistry,type ChatStreamTransport,type ChatWatchCallbacks,type ChatDiagnostic} from './chat-stream';
import * as chatWire from './chat-wire';
import {watchLifeEventStream, type LifeEventTransport} from './life-event-stream';
type UtteranceAck={accountId:string;petId:string;id:string;key:string};
export type Pending = {accountId: string; operation: 'initialize' | 'start' | 'claim'; path: string; body: Record<string, unknown>; key: string};
export type SessionState = {
  account: AuthResponse['account'] | null; snapshot: PlayerSnapshot | null; pending: Pending | 'invalid' | null;
  busy: boolean; online: boolean; error: string | null; rewards: RewardLine[]; life?: CatLifeView | null;
  restoring: boolean; restorePending: boolean;
  birth?: PetBirthView; lifetime?: PetLifetimeView; appearance?: PetAppearanceView | null; appearancePaths?: string[];
  monthArt?: lifeWire.MonthArt[]; eventCards?: LifeEventCard[]; eventsBefore?: string | null; worldError?: boolean;
  utteranceState?:LatestUtterance|null;
  companion?:CompanionSnapshot|null; contentPaths?:string[]; contentLoading?:boolean; contentError?:boolean; environmentPending?:boolean;
  chatPending?: boolean; lastClaimTripId?: string; petPending?: boolean; petBusy?: boolean; petError?: string | null; profile?: PetProfileView | null;
};
export interface Journal {read(key: string): Promise<string | null>; write(key: string, value: string): Promise<void>; remove(key: string): Promise<void>}
type Result = {status: number; body?: unknown; code?: string};
const compareEvents = (a: LifeEventCard, b: LifeEventCard) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id);
export class Session {
  state: SessionState = {account: null, snapshot: null, pending: null, busy: false, online: false, error: null, rewards: [], restoring: true, restorePending: false};
  private token = '';
  private generation = 0;
  private refreshing = false;
  private refreshQueued = false;
  private acceptedAt = 0;
  private listeners = new Set<() => void>();
  private lifeQueue: Promise<void> = Promise.resolve();
  private lifeQueued = 0;
  private chatWriting = false;
  private credentialQueue: Promise<void> = Promise.resolve();
  private restoration: Promise<void> | null = null;
  private utteranceQueue:Promise<void>=Promise.resolve();
  private utteranceRefreshing=false;
  private handledUtterances=new Set<string>();
  private queuedUtteranceAcks=new Set<string>();
  private stopEventStream?: () => void;
  private eventStreamReady = false;
  private eventSequence = 0;
  private readonly chatStreams:ChatStreamRegistry;
  constructor(private options: {baseURL: string; development: boolean; journal: Journal; credentials: Journal; key: () => string; now: () => number; fetch: typeof fetch; chatStream?:ChatStreamTransport; lifeEventStream?:LifeEventTransport; chatDiagnostic?:(value:ChatDiagnostic)=>void; saveImage?:(imageId:string,token:string)=>Promise<void>; cacheAsset?:(url:string,token:string,accountId:string,version:string,hash:string,bytes:number)=>Promise<string>}) {
    if (!wire.endpointAllowed(options.baseURL, options.development)) throw new Error('INVALID_ENDPOINT');
    this.chatStreams=new ChatStreamRegistry((id,callbacks,seed,minimumAttempt)=>{
      if(!this.state.account||!this.state.snapshot||!this.token)throw new Error('UNAUTHENTICATED');
      if(!this.options.chatStream)throw new Error('CHAT_STREAM_UNAVAILABLE');
      const epoch=this.generation,accountId=this.state.account.id,petId=this.state.snapshot.pet.id;
      const watcher=new ChatTurnWatcher({transport:this.options.chatStream,turnId:id,token:this.token,key:this.options.key,seed,minimumAttempt,
        current:()=>epoch===this.generation&&this.state.account?.id===accountId&&this.state.snapshot?.pet.id===petId,expire:()=>this.expire('UNAUTHENTICATED'),callbacks});return watcher.stop;
    },value=>{try{if(this.options.chatDiagnostic)this.options.chatDiagnostic(value);else console.info('[wanpet.chat.stream]',JSON.stringify(value));}catch{/* Diagnostics never control delivery. */}});
  }
  subscribe = (listener: () => void) => {this.listeners.add(listener); return () => {this.listeners.delete(listener);};};
  getSnapshot = () => this.state;
  get accountGeneration() { return this.generation; }
  clearError() {this.set({error: null});}
  private set(value: Partial<SessionState>) {this.state = {...this.state, ...value}; this.listeners.forEach(fn => fn());}
  private journalKey() {return JSON.stringify([this.options.baseURL, this.state.account?.id]);}
  private async request(path: string, method = 'GET', body?: unknown, key?: string, authenticated = true): Promise<Result> {
    const controller = new AbortController(); const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const headers: Record<string,string> = {Accept: 'application/json'};
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      if (authenticated && this.token) {
        headers.Authorization = `Bearer ${this.token}`;
        if (method === 'GET' && /^\/me\/pet\/chat(?:[/?]|$)/.test(path)) headers[CHAT_FACE_HEADER] = CHAT_FACE_VERSION;
      }
      if (key) headers['Idempotency-Key'] = key;
      // The native transport adapter must enforce this redirect policy; RN fetch alone does not guarantee it.
      const init: RequestInit & {redirect: 'error'} = {method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: controller.signal, redirect: 'error'};
      const response = await this.options.fetch(this.options.baseURL + path, init);
      if (response.status === 204) return {status: 204, body: {}};
      const raw = await response.text();
      if (raw.length > 2 * 1024 * 1024) return {status: response.status, code: 'INVALID_RESPONSE'};
      let parsed: unknown;
      try {parsed = JSON.parse(raw);} catch {return {status: response.status, code: 'INVALID_RESPONSE'};}
      if (!wire.record(parsed)) return {status: response.status, code: 'INVALID_RESPONSE'};
      return response.ok ? {status: response.status, body: parsed} : {status: response.status, code: typeof parsed.code === 'string' ? parsed.code : 'SERVER_ERROR'};
    } catch {return {status: 0, code: 'NETWORK'};} finally {clearTimeout(timeout);}
  }
  private ownedSnapshot(value: unknown): value is PlayerSnapshot {
    return wire.snapshot(value) && value.player.accountId === this.state.account?.id
      && (!this.state.snapshot || (value.player.id === this.state.snapshot.player.id && value.pet.id === this.state.snapshot.pet.id));
  }
  private accept(value: unknown) {
    if (!this.ownedSnapshot(value)) return false;
    if (!wire.accepts(this.state.snapshot, value)) return false;
    this.acceptedAt = this.options.now(); this.set({snapshot: value}); return true;
  }
  secondsRemaining() {
    const s = this.state.snapshot;
    return s?.activeTrip ? Math.max(0, Math.ceil((Date.parse(s.activeTrip.returnAt) - Date.parse(s.serverNow) - Math.max(0, this.options.now() - this.acceptedAt)) / 1000)) : 0;
  }
  private async readPending(): Promise<Pending | 'invalid' | null> {
    try {
      const raw = await this.options.journal.read(this.journalKey()); if (raw === null) return null;
      const v: unknown = JSON.parse(raw);
      if (!wire.record(v) || v.accountId !== this.state.account?.id || !wire.record(v.body) || typeof v.key !== 'string' || !/^[A-Za-z0-9_-]{16,128}$/.test(v.key)) return 'invalid';
      const pathValid = v.operation === 'initialize' ? v.path === '/me/initialize' : v.operation === 'start' ? v.path === '/me/trips' : v.operation === 'claim' && typeof v.path === 'string' && /^\/me\/trips\/[a-f0-9-]{36}\/claim$/.test(v.path);
      return pathValid ? v as Pending : 'invalid';
    } catch {return 'invalid';}
  }
  private credentialKey() {return 'session-v1:' + this.options.baseURL;}
  private credentialTask(action: () => Promise<void>) {
    const task = this.credentialQueue.then(action);
    this.credentialQueue = task.catch(() => {});
    return task;
  }
  restore(): Promise<void> {
    if (this.restoration) return this.restoration;
    this.restoration = this.restoreStored().finally(() => {this.restoration = null;});
    return this.restoration;
  }
  private async restoreStored() {
    if (this.state.account) return;
    this.closeChatStreams();
    const epoch = ++this.generation;
    this.set({restoring: true, restorePending: false, error: null});
    try {
      await this.credentialQueue;
      const raw = await this.options.credentials.read(this.credentialKey());
      if (epoch !== this.generation) return;
      if (raw === null) {this.set({restoring: false}); return;}
      const stored: unknown = JSON.parse(raw);
      if (!wire.auth(stored)) throw new Error('CREDENTIAL_STORAGE');
      this.token = stored.accessToken;
      const result = await this.request('/auth/session');
      if (epoch !== this.generation) return;
      if (result.status === 401) {await this.expire('UNAUTHENTICATED'); return;}
      if (result.code || !wire.session(result.body) || result.body.account.id !== stored.account.id) {
        this.set({restoring: false, restorePending: true, error: result.code ?? 'INVALID_RESPONSE'}); return;
      }
      await this.openAccount(result.body.account, epoch);
    } catch {
      if (epoch === this.generation) this.set({restoring: false, restorePending: true, error: 'CREDENTIAL_STORAGE'});
    }
  }
  async authenticate(email: string, password: string, registration = false, username?: string) {
    if (this.state.busy) return false;
    this.closeChatStreams();
    const epoch = ++this.generation; this.set({busy: true, restoring: false, restorePending: false, error: null});
    const body = registration ? {email, username, password} : {email, password};
    const result = await this.request(registration ? '/auth/register' : '/auth/login', 'POST', body, undefined, false);
    if (epoch !== this.generation) return false;
    if (result.code || !wire.auth(result.body)) {this.set({busy: false, error: result.code ?? 'INVALID_RESPONSE'}); return false;}
    this.token = result.body.accessToken;
    const auth = result.body;
    try {
      await this.credentialTask(async () => {if (epoch === this.generation) await this.options.credentials.write(this.credentialKey(), JSON.stringify(auth));});
    } catch {
      if (epoch !== this.generation) return false;
      await this.request('/auth/logout', 'POST', {});
      await this.expire(); this.set({error: 'CREDENTIAL_STORAGE'}); return false;
    }
    if (epoch !== this.generation) return false;
    await this.openAccount(auth.account, epoch);
    return true;
  }
  private async openAccount(account: AuthResponse['account'], epoch: number) {
    this.resetAccountState(account, null);
    const pending = await this.readPending();
    if (epoch !== this.generation) return false;
    this.set({busy: false, pending, error: pending === 'invalid' ? 'STORAGE' : null});
    await this.refresh(true);
    if (epoch !== this.generation) return;
    try {const raw=await this.options.journal.read(this.journalKey()+':pet-command');if(epoch===this.generation)this.set({petPending:raw!==null});}
    catch {if(epoch===this.generation)this.set({petPending:true,petError:'STORAGE'});}
  }
  async refresh(initialize = false) {
    if (!this.token) return;
    if (this.refreshing) { this.refreshQueued = true; return; }
    this.refreshing = true; const epoch = this.generation;
    const result = await this.request('/me/snapshot');
    if (epoch !== this.generation) return;
    this.refreshing = false;
    const trailing = this.refreshQueued; this.refreshQueued = false;
    try {
      if (result.code === 'PLAYER_NOT_INITIALIZED') {
        // Reconcile an operation journaled by an older client, but new accounts choose their own pet.
        if (initialize && this.state.pending && this.state.pending !== 'invalid' && this.state.pending.operation === 'initialize') await this.retryPending();
        else await this.readBirth();
        return;
      }
      if (result.code || !this.ownedSnapshot(result.body)) {
        if (result.status === 401) {await this.expire('UNAUTHENTICATED'); return;}
        this.set({online: false, error: result.code ?? 'INVALID_RESPONSE'});
      } else {
        this.accept(result.body);
        // A successful read resolves a read outage, but not an unknown write outcome.
        const recovered = this.state.error === 'NETWORK' && !this.state.pending;
        this.set({online: true, ...(recovered ? {error: null} : {})});
        if (!this.state.lifetime?.diedAt) await this.refreshCompanion();
      }
    } finally {
      // A chat tool may commit after the in-flight read started. Coalesce requests, never drop that newer read.
      if (trailing && epoch === this.generation) await this.refresh();
    }
  }
  private async mutate(operation: Pending['operation'], path: string, body: Record<string, unknown>) {
    if (!this.token || !this.state.account || this.state.busy || this.state.pending) return;
    const epoch = this.generation;
    this.set({busy: true, error: null});
    let pending: Pending;
    try {
      const key = this.options.key();
      if (!/^[A-Za-z0-9_-]{16,128}$/.test(key)) throw new Error('STORAGE');
      pending = {accountId: this.state.account!.id, operation, path, body, key};
      await this.options.journal.write(this.journalKey(), JSON.stringify(pending));
    }
    catch {if (epoch === this.generation) this.set({busy: false, error: 'STORAGE'}); return;}
    if (epoch !== this.generation) return;
    this.set({pending, busy: false}); await this.retryPending();
  }
  async startTrip(ids: string[]) {
    const s = this.state.snapshot;
    if (!s || !this.state.online || s.activeTrip) return;
    await this.mutate('start', '/me/trips', {loadoutItemIds: [...ids].sort(), expectedRevision: s.revision});
  }
  async claimTrip() {
    const s = this.state.snapshot;
    if (!s?.activeTrip || !this.state.online) return;
    await this.mutate('claim', `/me/trips/${s.activeTrip.id}/claim`, {});
  }
  async retryPending() {
    const pending = this.state.pending;
    if (!pending || pending === 'invalid' || !this.token || this.state.busy) return;
    const epoch = this.generation; this.set({busy: true, error: null});
    const result = await this.request(pending.path, 'POST', pending.body, pending.key);
    if (epoch !== this.generation) return;
    let candidate: unknown; let rewards: RewardLine[] | undefined;
    if (!result.code) {
      const b = result.body;
      candidate = pending.operation === 'initialize' ? b : wire.record(b) ? b.snapshot : undefined;
      let valid = this.ownedSnapshot(candidate);
      if (pending.operation === 'start') valid = valid && wire.record(b) && wire.trip(b.trip);
      if (pending.operation === 'claim') {
        valid = valid && wire.record(b) && b.tripId === pending.path.split('/')[3] && typeof b.ledgerEntryId === 'string' && wire.lines(b.rewards);
        if (valid && wire.record(b)) rewards = b.rewards as RewardLine[];
      }
      if (!valid) result.code = 'INVALID_RESPONSE';
    }
    const definiteRejection = result.status >= 400 && result.status < 500 && result.status !== 401 && result.status !== 429 && result.code !== 'INVALID_RESPONSE';
    if (!result.code || definiteRejection) {
      try {await this.options.journal.remove(this.journalKey());}
      catch {this.set({busy: false, error: 'STORAGE'}); return;}
      if (epoch !== this.generation) return;
      if (!result.code) this.accept(candidate);
      this.set({pending: null, ...(rewards ? {rewards, lastClaimTripId: pending.path.split('/')[3]} : {})});
    }
    this.set({busy: false, error: result.code ?? null});
    if (result.status === 401) await this.expire();
    else await this.refresh();
  }
  async logout() {
    if (this.state.busy) return;
    this.closeChatStreams();
    this.set({busy: true}); const epoch = this.generation; await this.request('/auth/logout','POST',{});
    if (epoch !== this.generation) return;
    this.set({busy: false});
    await this.expire();
  }
  advanceLife(input: Omit<CatLifeRequest,'expectedRevision'>): Promise<void> {
    if(this.state.companion)return this.refreshCompanion();
    if(!this.token||!this.state.snapshot||this.lifeQueued>=8)return Promise.resolve();
    const epoch=this.generation;this.lifeQueued++;
    const task=this.lifeQueue.then(async()=>{
      if(epoch!==this.generation)return;
      const journalKey=this.journalKey()+':cat-life';
      const accountId=this.state.account!.id;
      const send=async(pending:{accountId:string;key:string;body:CatLifeRequest})=>{
        const result=await this.request('/me/pet/life','POST',pending.body,pending.key);
        if(epoch!==this.generation)return false;
        if(result.status===401){await this.expire();return false;}
        const valid=!result.code&&wire.catLife(result.body)&&result.body.petId===this.state.snapshot?.pet.id;
        if(valid)this.acceptChatLife(result.body);
        const rejected=result.status>=400&&result.status<500&&result.status!==429&&result.code!=='INVALID_RESPONSE';
        if(valid||rejected)await this.options.journal.remove(journalKey);
        return valid;
      };
      try {
        const raw=await this.options.journal.read(journalKey);
        if(epoch!==this.generation)return;
        if(raw){const pending:unknown=JSON.parse(raw);if(!wire.record(pending)||pending.accountId!==accountId||typeof pending.key!=='string'||!/^[A-Za-z0-9_-]{16,128}$/.test(pending.key)||!wire.catRequest(pending.body))return;
          if(!await send(pending as {accountId:string;key:string;body:CatLifeRequest})||epoch!==this.generation)return;
        }
        const key=this.options.key();if(!/^[A-Za-z0-9_-]{16,128}$/.test(key))return;
        const pending={accountId,key,body:{...input,protocolVersion:2 as const,expectedRevision:this.state.life?.revision??0}};
        await this.options.journal.write(journalKey,JSON.stringify(pending));
        if(epoch===this.generation)await send(pending);
      } catch { /* Keep the receipt for the next life event; local cat behavior continues. */ }
    }).finally(()=>{this.lifeQueued--;});
    this.lifeQueue=task.catch(()=>{});return task;
  }
  async changePassword(currentPassword: string, newPassword: string) {
    if (this.state.busy) return;
    this.set({busy: true}); const epoch = this.generation;
    const r = await this.request('/auth/password', 'PUT', {currentPassword, newPassword});
    if (epoch !== this.generation) return;
    this.set({busy: false});
    if (!r.code || r.status === 401) await this.expire(); else this.set({error: r.code});
  }
  async chatRead(path:string):Promise<unknown> {
    const epoch=this.generation;if(!this.token)throw new Error('UNAUTHENTICATED');
    const result=await this.request(path);if(epoch!==this.generation)throw new Error('ACCOUNT_CHANGED');
    if(result.status===401)await this.expire();if(result.code)throw new Error(result.code);return result.body;
  }
  private utteranceJournal(accountId:string){return JSON.stringify([this.options.baseURL,accountId,'utterance-acks-v1']);}
  private utteranceTask(work:()=>Promise<void>){const task=this.utteranceQueue.then(work);this.utteranceQueue=task.catch(()=>{});return task;}
  private async readUtteranceAcks(accountId:string):Promise<UtteranceAck[]>{
    const raw=await this.options.journal.read(this.utteranceJournal(accountId));if(raw===null)return [];
    const items:unknown=JSON.parse(raw),id=/^[a-f0-9-]{36}$/;
    if(!Array.isArray(items)||items.length>1000||!items.every(v=>wire.record(v)&&v.accountId===accountId&&typeof v.petId==='string'&&id.test(v.petId)&&typeof v.id==='string'&&id.test(v.id)&&typeof v.key==='string'&&/^[A-Za-z0-9_-]{16,128}$/.test(v.key)))throw new Error('STORAGE');
    return items as UtteranceAck[];
  }
  private acceptUtterance(value:LatestUtterance){
    if(value.petId!==this.state.snapshot?.pet.id||value.revision<(this.state.utteranceState?.revision??-1))return;
    const item=value.utterance;
    this.set({utteranceState:item&&this.handledUtterances.has(`${this.state.account?.id}:${value.petId}:${item.id}`)?{...value,utterance:null}:value});
  }
  private async flushUtteranceAcks(accountId:string,epoch:number){
    const items=await this.readUtteranceAcks(accountId);
    if(epoch!==this.generation)return;
    for(const item of items)this.handledUtterances.add(`${accountId}:${item.petId}:${item.id}`);
    for(let count=0;items.length&&count<30;count++){
      if(epoch!==this.generation)return;const item=items[0];
      const result=await this.request(`/me/pets/${item.petId}/utterances/${item.id}/acknowledge`,'POST',{},item.key);
      if(epoch!==this.generation)return;
      if(result.status===401){await this.expire('UNAUTHENTICATED');return;}
      if(result.code&&result.status!==404)return;
      if(!result.code){if(!companionWire.latestUtterance(result.body)||result.body.petId!==item.petId)return;this.acceptUtterance(result.body);}
      items.shift();await this.options.journal.write(this.utteranceJournal(accountId),JSON.stringify(items));
    }
  }
  async refreshUtterance(){
    const accountId=this.state.account?.id,petId=this.state.snapshot?.pet.id,epoch=this.generation;
    if(!accountId||!petId||!this.token||this.utteranceRefreshing)return;this.utteranceRefreshing=true;
    try{
      await this.utteranceTask(()=>this.flushUtteranceAcks(accountId,epoch));if(epoch!==this.generation)return;
      const result=await this.request(`/me/pets/${petId}/utterances/latest`);
      if(epoch!==this.generation||this.state.snapshot?.pet.id!==petId)return;
      if(result.status===401){await this.expire('UNAUTHENTICATED');return;}
      if(!result.code&&companionWire.latestUtterance(result.body)&&result.body.petId===petId)this.acceptUtterance(result.body);
    }catch{if(epoch===this.generation)this.set({error:'STORAGE'});}finally{this.utteranceRefreshing=false;}
  }
  async acknowledgeUtterance(id:string){
    const accountId=this.state.account?.id,petId=this.state.snapshot?.pet.id,epoch=this.generation;
    if(!accountId||!petId||!this.token||!/^[a-f0-9-]{36}$/.test(id))return;
    const marker=`${accountId}:${petId}:${id}`;if(this.queuedUtteranceAcks.has(marker))return;this.queuedUtteranceAcks.add(marker);
    try{await this.utteranceTask(async()=>{
      if(epoch!==this.generation)return;const items=await this.readUtteranceAcks(accountId);if(epoch!==this.generation)return;
      if(!items.some(item=>item.petId===petId&&item.id===id)){
        const key=this.options.key();if(!/^[A-Za-z0-9_-]{16,128}$/.test(key)||items.length>=1000)throw new Error('STORAGE');
        items.push({accountId,petId,id,key});
      }
      await this.options.journal.write(this.utteranceJournal(accountId),JSON.stringify(items));if(epoch!==this.generation)return;
      this.handledUtterances.add(marker);
      if(this.state.utteranceState?.utterance?.id===id)this.set({utteranceState:{...this.state.utteranceState,utterance:null}});
      await this.flushUtteranceAcks(accountId,epoch);
    });}catch{this.queuedUtteranceAcks.delete(marker);if(epoch===this.generation)this.set({error:'STORAGE'});}
    finally{if(epoch!==this.generation||!this.handledUtterances.has(marker))this.queuedUtteranceAcks.delete(marker);}
  }
  acceptChatLife(value:unknown) {
    if(wire.catLife(value)&&value.petId===this.state.snapshot?.pet.id&&(!this.state.life||value.revision>=this.state.life.revision)) {
      const profile=value.profile;
      this.set({life:value,...(profile&&(!this.state.profile||profile.revision>=this.state.profile.revision)?{profile}:{})});
    }
  }
  private deviceSessionId='';
  async renderReceipt(kind:'asset_ready'|'render_started'|'render_failed'|'render_completed'){
    const companion=this.state.companion,petId=this.state.snapshot?.pet.id;
    if(!companion?.execution||!petId||!this.token)return;
    if(!this.deviceSessionId)this.deviceSessionId=this.options.key();
    const execution=companion.execution;
    await this.request(`/me/pets/${petId}/render-receipts`,'POST',{deviceSessionId:this.deviceSessionId,executionId:execution.id,stateVersion:execution.stateVersion,contentVersionId:execution.contentVersionId,kind},this.options.key());
  }
  private companionBusy=false;
  private companionAcceptedAt=0;
  private companionRtt=Infinity;
  private clockBase=0;
  companionNow(){return this.state.companion?this.clockBase+Math.max(0,this.options.now()-this.companionAcceptedAt):null;}
  async refreshCompanion(){
    const petId=this.state.snapshot?.pet.id,epoch=this.generation;
    if(!this.token||!petId||this.companionBusy)return;
    this.companionBusy=true;const sent=this.options.now();
    try{
      const result=await this.request(`/me/pets/${petId}/companion`);
      if(epoch!==this.generation||this.state.snapshot?.pet.id!==petId)return;
      if(result.status===401){await this.expire();return;}
      if(result.code||!companionWire.companion(result.body)||result.body.life.petId!==petId)return;
      const value=result.body,current=this.state.companion,received=this.options.now(),rtt=Math.max(0,received-sent);
      if(current&&(value.life.revision<current.life.revision||value.environment.revision<current.environment.revision||Date.parse(value.environment.serverNow)<Date.parse(current.environment.serverNow)))return;
      if(!this.clockBase||rtt<=this.companionRtt*1.5||received-this.companionAcceptedAt>300000){this.companionAcceptedAt=received-rtt/2;this.companionRtt=rtt;this.clockBase=Date.parse(value.environment.serverNow);}
      const changed=current?.content?.contentVersionId!==value.content?.contentVersionId;
      this.set({companion:value,...(changed?{contentPaths:[],contentError:false}:{})});this.acceptChatLife(value.life);
      if(value.content?.renderer.type==='png_frames'&&(changed||!this.state.contentPaths?.length))await this.loadContent(value.content,epoch);
    }finally{if(epoch===this.generation)this.companionBusy=false;}
  }
  private async loadContent(content:ContentManifest,epoch:number){
    const accountId=this.state.account?.id;if(!accountId||!this.token)return;
    this.set({contentLoading:true,contentError:false});
    try{
      if(!this.options.cacheAsset)throw new Error('CONTENT_CACHE_UNAVAILABLE');
      const paths=[];
      for(const asset of content.artifacts)paths.push(await this.options.cacheAsset(this.options.baseURL+`/me/content-assets/${asset.id}`,this.token,accountId,content.contentVersionId,asset.sha256,asset.bytes));
      if(epoch===this.generation&&this.state.companion?.content?.contentVersionId===content.contentVersionId){this.set({contentPaths:paths,contentLoading:false});void this.renderReceipt('asset_ready');}
    }catch{if(epoch===this.generation)this.set({contentLoading:false,contentError:true});}
  }
  private environmentQueue:Promise<void>=Promise.resolve();
  environmentWrite(input?:EnvironmentRequest|'revoke'){
    const requestedEpoch=this.generation;
    const task=this.environmentQueue.then(async()=>{
      if(requestedEpoch!==this.generation)return;
      if(!this.state.account||!this.token)throw new Error('UNAUTHENTICATED');
      const epoch=this.generation,scope=this.journalKey()+':environment',accountId=this.state.account.id;
      let raw=await this.options.journal.read(scope);
      if(epoch!==this.generation)return;
      if(raw&&input!==undefined){this.set({environmentPending:true});throw new Error('ENVIRONMENT_PENDING');}
      if(!raw&&input!==undefined){raw=JSON.stringify({accountId,key:this.options.key(),path:input==='revoke'?'/me/environment/revoke':'/me/environment',body:input==='revoke'?{}:input});await this.options.journal.write(scope,raw);}
      if(!raw){this.set({environmentPending:false});return;}
      if(epoch!==this.generation||this.state.account?.id!==accountId)return;
      const pending=JSON.parse(raw);this.set({environmentPending:true});
      if(!wire.record(pending)||pending.accountId!==accountId||!['/me/environment','/me/environment/revoke'].includes(String(pending.path))||typeof pending.key!=='string'||!/^[A-Za-z0-9_-]{16,128}$/.test(pending.key)||!wire.record(pending.body))throw new Error('STORAGE');
      const result=await this.request(String(pending.path),'POST',pending.body,pending.key);
      if(epoch!==this.generation)return;
      if(result.status===401){await this.expire();return;}
      const value=!result.code&&companionWire.environment(result.body)?result.body:null;
      const rejected=result.status>=400&&result.status<500&&result.status!==429||result.code==='WEATHER_NOT_CONFIGURED';
      if(value||rejected){
        await this.options.journal.remove(scope);if(epoch!==this.generation)return;
        const companion=this.state.companion,current=companion?.environment;
        const newer=value&&current&&(value.revision>current.revision||value.revision===current.revision&&Date.parse(value.serverNow)>=Date.parse(current.serverNow));
        this.set({environmentPending:false,...(newer&&companion?{companion:{...companion,environment:value!}}:{})});
      }
      if(!value)throw new Error(result.code??'INVALID_RESPONSE');
      void this.refreshCompanion().catch(()=>{});
    });
    this.environmentQueue=task.catch(()=>{});return task;
  }
  private lifeWrites = new Set<string>();
  private worldReads = new Set<string>();
  private async readBirth() {
    const epoch = this.generation;
    const result = await this.request('/me/pet-birth');
    if (epoch !== this.generation) return;
    if (result.status === 401) {await this.expire(); return;}
    if (result.code || !lifeWire.birth(result.body)) {
      this.set({error: result.code ?? 'INVALID_RESPONSE', online: result.status > 0});
      return;
    }
    this.set({birth: result.body, error: null, online: true});
  }

  private async lifetimeWrite<T>(path: string, body: unknown, validate: (value: unknown) => value is T, encode?: () => unknown): Promise<T> {
    if (!this.token || !this.state.account) throw new Error('UNAUTHENTICATED');
    const epoch = this.generation;
    const scope = this.journalKey() + ':life:' + path;
    if (this.lifeWrites.has(scope)) throw new Error('PET_BUSY');
    this.lifeWrites.add(scope);
    try {
      const serialized = JSON.stringify(body);
      const saved = await this.options.journal.read(scope);
      const receipt: unknown = saved === null ? {key: this.options.key(), serialized, payload: encode ? JSON.stringify(encode()) : serialized} : JSON.parse(saved);
      if (!wire.record(receipt) || typeof receipt.key !== 'string' || !/^[A-Za-z0-9_-]{16,128}$/.test(receipt.key) || typeof receipt.serialized !== 'string') throw new Error('STORAGE');
      if (saved === null) await this.options.journal.write(scope, JSON.stringify(receipt));
      if (epoch !== this.generation) throw new Error('ACCOUNT_CHANGED');
      // After a lost response, reconcile the original command before accepting a different choice.
      const result = await this.request(path, 'POST', JSON.parse(typeof receipt.payload === 'string' ? receipt.payload : receipt.serialized), receipt.key);
      if (epoch !== this.generation) throw new Error('ACCOUNT_CHANGED');
      if (result.status === 401) { await this.expire(); throw new Error('UNAUTHENTICATED'); }
      const valid = !result.code && validate(result.body);
      const declined = result.code === 'BIRTH_ROLLOUT_PAUSED' || result.status >= 400 && result.status < 500 && result.status !== 429 && result.code !== 'INVALID_RESPONSE';
      if (valid || declined) await this.options.journal.remove(scope);
      if (epoch !== this.generation) throw new Error('ACCOUNT_CHANGED');
      if (!valid) throw new Error(result.code ?? 'INVALID_RESPONSE');
      if (receipt.serialized !== serialized) throw new Error('PREVIOUS_ACTION_CONFIRMED');
      return result.body as T;
    } finally { this.lifeWrites.delete(scope); }
  }
  async submitBirth(input?: PetBirthInput) {
    const birth = await this.lifetimeWrite('/me/pet-birth' + (input ? '' : '/retry'), input ?? {}, lifeWire.birth);
    this.set({birth, online: true}); if (birth.status === 'ready') await this.refresh();
  }
  watchLifeEvents() {
    this.stopEventStream?.();
    const petId = this.state.snapshot?.pet.id, accountId = this.state.account?.id, epoch = this.generation;
    if (!this.options.lifeEventStream || !petId || !accountId || !this.token) return;
    const current = () => this.generation === epoch && this.state.account?.id === accountId && this.state.snapshot?.pet.id === petId;
    this.stopEventStream = watchLifeEventStream(this.options.lifeEventStream, {
      petId, token:this.token, key:this.options.key, current, expire:() => { void this.expire('UNAUTHENTICATED'); },
      ready:ready => { this.eventStreamReady = ready; },
      snapshot:(cards, before) => this.applyEventPage(cards, before, false),
      update:card => this.applyEventUpdate(card),
      remove:id => {
        const cards = this.state.eventCards ?? [];
        const retained = cards.filter(card => card.id !== id || card.status === 'resolved' || card.status === 'closed');
        if (retained.length !== cards.length) { this.eventSequence++; this.set({eventCards:retained}); }
      },
    });
    return this.stopEventStream;
  }
  private applyEventUpdate(card: LifeEventCard) {
    const cards = this.state.eventCards ?? [], prior = cards.find(item => item.id === card.id);
    if (prior && prior.revision >= card.revision) return;
    this.eventSequence++;
    const eventCards = cards.filter(item => item.id !== card.id).concat(card).sort(compareEvents);
    this.set({eventCards});
  }
  private applyEventPage(cards: LifeEventCard[], before: string | null, more: boolean) {
    const existing = new Map((this.state.eventCards ?? []).map(card => [card.id, card]));
    if (!more) {
      const currentIds = new Set(cards.map(card => card.id));
      for (const [id, card] of existing) if ((card.status === 'open' || card.status === 'responding') && !currentIds.has(id)) existing.delete(id);
    }
    for (const card of cards) if ((existing.get(card.id)?.revision ?? -1) < card.revision) existing.set(card.id, card);
    const eventCards = [...existing.values()].sort(compareEvents);
    const last = this.state.eventCards?.at(-1);
    const pageIncludesTail = !last || !existing.has(last.id) || cards.some(card => card.id === last.id);
    this.eventSequence++;
    this.set({eventCards, ...(more || pageIncludesTail ? {eventsBefore:before} : {})});
  }
  async readLifeEvents(more = false) {
    const petId = this.state.snapshot?.pet.id, sequence = this.eventSequence, epoch = this.generation;
    if (!petId || more && !this.state.eventsBefore) return;
    const cursor = more ? this.state.eventsBefore : null;
    const data = await this.chatRead('/me/pets/' + petId + '/events' + (cursor ? '?before=' + encodeURIComponent(cursor) : ''));
    if (epoch !== this.generation || this.state.snapshot?.pet.id !== petId) return;
    if (!lifeWire.events(data, petId)) throw new Error('INVALID_RESPONSE');
    const cards = lifeWire.surfaceCards(data.snapshot);
    if (sequence !== this.eventSequence && !more) {
      // A slower snapshot can still advance a known revision, but cannot resurrect a removed card.
      const known = new Set(this.state.eventCards?.map(card => card.id));
      for (const card of cards) if (known.has(card.id)) this.applyEventUpdate(card);
      return;
    }
    this.applyEventPage(cards, data.snapshot.before, more);
  }
  async respondLifeEvent(card: LifeEventCard, response: {optionId: string} | {text: string}) {
    const id = this.state.snapshot?.pet.id;
    if (!id || !lifeWire.uuid(card.id)) throw new Error('INVALID_INPUT');
    try {
      const context = {expectedRevision: card.revision, ...response};
      const result = await this.lifetimeWrite('/me/pets/' + id + '/events/' + card.id + '/respond', context,
        (v): v is {value:LifeEventCard} => wire.record(v) && v.type === 'CUSTOM' && v.name === 'wanpet.life-event.updated' && lifeWire.eventCard(v.value) && v.value.id === card.id,
        (): LifeEventAction => ({version:'v0.9.1',action:{name:'respond',surfaceId:card.id,sourceComponentId:'root',timestamp:new Date().toISOString(),context}}));
      if (this.state.snapshot?.pet.id === id) this.applyEventUpdate(result.value);
    } finally {if (this.state.snapshot?.pet.id === id) await this.readLifeEvents().catch(() => {});}
  }
  async lifetimeCare(body: LifetimeCareRequest) {
    const id = this.state.snapshot?.pet.id;
    if (!id) throw new Error('UNAUTHENTICATED');
    try {
      const lifetime = await this.lifetimeWrite('/me/pets/' + id + '/lifetime/care', body, (v): v is PetLifetimeView => lifeWire.lifetime(v, id));
      const old=this.state.lifetime;
      if (!old || (!old.diedAt || lifetime.diedAt) && Date.parse(old.serverNow) <= Date.parse(lifetime.serverNow)) this.set({lifetime});
    } finally {if (this.state.snapshot?.pet.id === id) await this.refreshPetWorld();}
  }
  async refreshPetWorld() {
    const id = this.state.snapshot?.pet.id, owner = this.state.account?.id, epoch = this.generation;
    if (!id || !owner || !this.token || this.worldReads.has(id)) return;
    this.worldReads.add(id);
    try {
      const prefix = '/me/pets/' + id;
      const results = await Promise.allSettled([
        this.chatRead(prefix + '/lifetime').then(v => {
          if (epoch !== this.generation) return;
          if (!lifeWire.lifetime(v,id)) throw new Error('INVALID_RESPONSE');
          const old = this.state.lifetime;
          if (!old || (!old.diedAt || v.diedAt) && Date.parse(old.serverNow) <= Date.parse(v.serverNow)) this.set({lifetime:v});
        }),
        this.eventStreamReady ? Promise.resolve() : this.readLifeEvents(),
        this.chatRead(prefix + '/appearance').then(async v => {
          if (epoch !== this.generation) return;
          if (!lifeWire.appearance(v,id)) throw new Error('INVALID_RESPONSE');
          const a = v.appearance;
          if (this.state.appearance?.appearanceVersionId !== a?.appearanceVersionId || this.state.appearance === undefined) this.set({appearance:a, appearancePaths:[]});
          else if (a && JSON.stringify(this.state.appearance?.expressions) !== JSON.stringify(a.expressions)) this.set({appearance:a});
          if (!a || this.state.appearancePaths?.length || !this.options.cacheAsset) return;
          const token = this.token, cache = this.options.cacheAsset;
          const paths = await Promise.all(a.action.artifacts.map(asset => cache(this.options.baseURL + '/me/content-assets/' + asset.id, token, owner, a.action.contentVersionId, asset.sha256, asset.bytes)));
          if (epoch === this.generation && this.state.appearance?.appearanceVersionId === a.appearanceVersionId) this.set({appearancePaths:paths});
        }),
      ]);
      if (epoch === this.generation) this.set({worldError: results.some(result => result.status === 'rejected')});
    } finally {this.worldReads.delete(id);}
  }
  async readMonthArt() {
    const id = this.state.snapshot?.pet.id;
    if (!id) return;
    const response = await this.chatRead('/me/pets/' + id + '/appearances');
    if (this.state.snapshot?.pet.id !== id) return;
    if (!lifeWire.monthArt(response,id)) throw new Error('INVALID_RESPONSE');
    this.set({monthArt:response.months});
  }
  personalArtSource(path: string) {
    const view = this.state.appearance;
    if (!this.token) throw new Error('INVALID_INPUT');
    const permitted = path === view?.posterPath || path === view?.gifPath || Object.values(view?.expressions ?? {}).some(art => art.gifPath === path || art.posterPath === path)
      || this.state.monthArt?.some(art => art.posterPath === path || art.gifPath === path);
    if (!permitted) throw new Error('INVALID_INPUT');
    return {uri:this.options.baseURL + path, headers:{Authorization:'Bearer ' + this.token}, cache:'reload' as const};
  }
  async refreshPet() {
    if(this.state.companion)return this.refreshCompanion();
    const epoch=this.generation;if(!this.token)return;
    const result=await this.request('/me/pet/life');if(epoch!==this.generation)return;
    if(result.status===401){await this.expire();return;}
    if(!result.code)this.acceptChatLife(result.body);
  }
  care(operation:PetCareRequest['operation'],source:PetCareRequest['source']='basic'):Promise<void> {
    return this.petCommand({path:this.state.companion&&this.state.snapshot?`/me/pets/${this.state.snapshot.pet.id}/care`:'/me/pet/care',body:()=>({operation,source,expectedRevision:this.state.life?.revision??0})});
  }
  saveProfile(input:PetProfileRequest):Promise<void> {
    return this.petCommand({path:'/me/pet/profile',body:()=>({...input,temperament:{...input.temperament}})});
  }
  retryPetCommand():Promise<void> {return this.petCommand();}
  private petCommand(fresh?:{path:'/me/pet/care'|'/me/pet/profile'|`/me/pets/${string}/care`;body:()=>PetCareRequest|PetProfileRequest}):Promise<void> {
    if(!this.token||!this.state.account)return Promise.reject(new Error('UNAUTHENTICATED'));
    if(this.state.petBusy)return Promise.reject(new Error('PET_BUSY'));
    const epoch=this.generation,scope=this.journalKey()+':pet-command',accountId=this.state.account.id;
    this.set({petBusy:true,petError:null});
    const task=this.lifeQueue.then(async()=>{
      if(epoch!==this.generation)throw new Error('ACCOUNT_CHANGED');
      let raw=await this.options.journal.read(scope);
      if(epoch!==this.generation)throw new Error('ACCOUNT_CHANGED');
      if(raw&&fresh){this.set({petPending:true});throw new Error('PET_PENDING');}
      if(!raw){
        if(!fresh){this.set({petPending:false});return;}
        const body=fresh.body();
        if(!(fresh.path.endsWith('/care')?wire.petCareRequest(body):wire.petProfileRequest(body)))throw new Error('INVALID_INPUT');
        const key=this.options.key();if(!/^[A-Za-z0-9_-]{16,128}$/.test(key))throw new Error('STORAGE');
        raw=JSON.stringify({accountId,path:fresh.path,body,key});await this.options.journal.write(scope,raw);
      }
      if(epoch!==this.generation)throw new Error('ACCOUNT_CHANGED');
      this.set({petPending:true});
      const pending:unknown=JSON.parse(raw);
      if(!wire.record(pending)||pending.accountId!==accountId||typeof pending.key!=='string'||!/^[A-Za-z0-9_-]{16,128}$/.test(pending.key)||
        !((pending.path==='/me/pet/care'||typeof pending.path==='string'&&/^\/me\/pets\/[a-f0-9-]{36}\/care$/.test(pending.path))?wire.petCareRequest(pending.body):pending.path==='/me/pet/profile'&&wire.petProfileRequest(pending.body)))throw new Error('STORAGE');
      const result=await this.request(pending.path as string,'POST',pending.body,pending.key);
      if(epoch!==this.generation)throw new Error('ACCOUNT_CHANGED');
      const body=result.body;
      const valid=!result.code&&(pending.path==='/me/pet/profile'
        ?wire.petProfile(body)&&body.petId===this.state.snapshot?.pet.id
        :wire.record(body)&&wire.catLife(body.life)&&body.life.petId===this.state.snapshot?.pet.id&&this.ownedSnapshot(body.snapshot));
      const rejected=result.status>=400&&result.status<500&&result.status!==401&&result.status!==429&&result.code!=='INVALID_RESPONSE';
      if(valid||rejected){
        await this.options.journal.remove(scope);if(epoch!==this.generation)throw new Error('ACCOUNT_CHANGED');this.set({petPending:false});
      }
      if(result.status===401)await this.expire();
      if(!valid){if(rejected){await this.refreshPet();await this.refresh();}throw new Error(result.code??'INVALID_RESPONSE');}
      if(pending.path==='/me/pet/profile') {
        const profile=body as PetProfileView;
        if(!this.state.profile||profile.revision>=this.state.profile.revision)this.set({profile});
        await this.refreshPet();await this.refresh();
      }else if(wire.record(body)){this.acceptChatLife(body.life);this.accept(body.snapshot);}
    }).catch(error=>{if(epoch===this.generation)this.set({petError:error instanceof Error?error.message:'STORAGE'});throw error;})
      .finally(()=>{if(epoch===this.generation)this.set({petBusy:false});});
    this.lifeQueue=task.catch(()=>{});return task;
  }
  private chatPath(path:unknown):path is string {return typeof path==='string'&&/^\/me\/pet\/(chat(?:\/[a-f0-9-]{36}\/(?:stop|retry|delete))?|images\/[a-f0-9-]{36}\/(?:confirm|retry|cancel)|memories\/(?:clear|[a-f0-9-]{36}\/(?:update|delete)))$/.test(path);}
  private closeChatStreams(){
    this.stopEventStream?.();
    this.stopEventStream = undefined;
    this.chatStreams.clear();
  }
  subscribeChat=(listener:()=>void)=>this.chatStreams.subscribe(listener);
  getChatSnapshot=()=>this.chatStreams.getSnapshot();
  openChatView(active=true){return this.chatStreams.openView(active);}
  pendingChatTurns(){return this.chatStreams.pending();}
  reportChatCommit(turnId:string,committed?:ChatStreamState){this.chatStreams.report('ui_commit',turnId,undefined,committed);}
  resumeChatTurn(turnId:string){if(!/^[a-f0-9-]{36}$/.test(turnId))throw new Error('INVALID_INPUT');this.chatStreams.resume(turnId);}
  watchChatTurn(turnId:string,callbacks:ChatWatchCallbacks):()=>void {
    if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(turnId))throw new Error('INVALID_INPUT');
    if(!this.state.account||!this.state.snapshot||!this.token)throw new Error('UNAUTHENTICATED');
    if(!this.options.chatStream)throw new Error('CHAT_STREAM_UNAVAILABLE');
    return this.chatStreams.watch(turnId,callbacks);
  }
  async sendChat(input:{text:string;surface:CatSurface;imageIds?:string[];imageIntent?:boolean}):Promise<{id:string}>{
    const body=await this.chatWrite('/me/pet/chat',input);return {id:chatWire.replyId(body)};
  }
  imageSource(id:string,preview=true){
    if(!/^[a-f0-9-]{36}$/.test(id)||!this.token)throw new Error('UNAUTHENTICATED');
    return {uri:this.options.baseURL+`/me/media/${id}/content?preview=${preview?'1':'0'}`,headers:{Authorization:`Bearer ${this.token}`},cache:'reload' as const};
  }
  async saveImage(id:string):Promise<void>{
    if(!this.state.account||!this.token)throw new Error('UNAUTHENTICATED');
    if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id))throw new Error('INVALID_INPUT');
    if(!this.options.saveImage)throw new Error('IMAGE_SAVE_UNAVAILABLE');
    const epoch=this.generation;
    await this.options.saveImage(id,this.token);
    if(epoch!==this.generation)throw new Error('ACCOUNT_CHANGED');
  }
  async imageUpload(data:string,key:string):Promise<unknown>{return this.imageWrite('/me/media',{data},key);}
  async discardImage(id:string,key:string):Promise<unknown>{if(!/^[a-f0-9-]{36}$/.test(id))throw new Error('INVALID_INPUT');return this.imageWrite(`/me/media/${id}/delete`,{},key);}
  private async imageWrite(path:string,body:Record<string,unknown>,key:string):Promise<unknown>{
    if(!/^[A-Za-z0-9_-]{16,128}$/.test(key))throw new Error('INVALID_INPUT');
    const epoch=this.generation;if(!this.token)throw new Error('UNAUTHENTICATED');
    const result=await this.request(path,'POST',body,key);if(epoch!==this.generation)throw new Error('ACCOUNT_CHANGED');
    if(result.status===401)await this.expire();if(result.code)throw new Error(result.code);return result.body;
  }
  async checkChatPending() {
    const epoch=this.generation;const raw=await this.options.journal.read(this.journalKey()+':chat');
    if(epoch===this.generation)this.set({chatPending:raw!==null});
  }
  async chatWrite(path:string,body:Record<string,unknown>):Promise<unknown> {
    if(!this.chatPath(path))throw new Error('INVALID_INPUT');return this.performChatWrite({path,body});
  }
  async retryChatWrite():Promise<unknown> {return this.performChatWrite();}
  private async performChatWrite(fresh?:{path:string;body:Record<string,unknown>}):Promise<unknown> {
    if(!this.token||!this.state.account)throw new Error('UNAUTHENTICATED');
    if(this.chatWriting)throw new Error('CHAT_BUSY');this.chatWriting=true;
    const epoch=this.generation,scope=this.journalKey()+':chat',accountId=this.state.account.id,startedAt=Date.now();
    try {
      let raw=await this.options.journal.read(scope);if(epoch!==this.generation)throw new Error('ACCOUNT_CHANGED');
      if(raw&&fresh){this.set({chatPending:true});throw new Error('CHAT_PENDING');}
      if(!raw){
        if(!fresh){this.set({chatPending:false});return {};}
        const key=this.options.key();if(!/^[A-Za-z0-9_-]{16,128}$/.test(key))throw new Error('STORAGE');
        raw=JSON.stringify({...fresh,key,accountId});await this.options.journal.write(scope,raw);
      }
      if(epoch!==this.generation)throw new Error('ACCOUNT_CHANGED');this.set({chatPending:true});
      const pending:unknown=JSON.parse(raw);
      if(!wire.record(pending)||pending.accountId!==accountId||!this.chatPath(pending.path)||!wire.record(pending.body)||typeof pending.key!=='string'||!/^[A-Za-z0-9_-]{16,128}$/.test(pending.key))throw new Error('STORAGE');
      const result=await this.request(pending.path,'POST',pending.body,pending.key);if(epoch!==this.generation)throw new Error('ACCOUNT_CHANGED');
      const valid=!result.code&&wire.record(result.body)&&(pending.path.startsWith('/me/pet/memories/')?result.body.changed===true:typeof result.body.id==='string'&&/^[a-f0-9-]{36}$/.test(result.body.id)&&(pending.path==='/me/pet/chat'||pending.path.split('/')[4]===result.body.id));
      const rejected=result.status>=400&&result.status<500&&result.status!==401&&result.status!==429&&result.code!=='INVALID_RESPONSE';
      // The accepted turn starts immediately, before journal cleanup or any history request.
      if(valid&&pending.path==='/me/pet/chat'){
        const id=chatWire.replyId(result.body);this.chatStreams.accepted(id,{id,userText:typeof pending.body.text==='string'?pending.body.text:'',reply:'',status:'queued',createdAt:new Date().toISOString(),error:null,invitation:null,memoryStatus:'pending'},startedAt);
      }else if(valid&&/^\/me\/pet\/chat\//.test(pending.path)){
        const id=pending.path.split('/')[4];if(pending.path.endsWith('/delete'))this.chatStreams.remove(id);else this.chatStreams.resume(id,pending.path.endsWith('/retry'));
      }else if(valid&&pending.path.startsWith('/me/pet/images/'))this.chatStreams.resumeImage(pending.path.split('/')[4]);
      if(valid||rejected){await this.options.journal.remove(scope);if(epoch!==this.generation)throw new Error('ACCOUNT_CHANGED');this.set({chatPending:false});}
      if(result.status===401)await this.expire();if(!valid)throw new Error(result.code??'INVALID_RESPONSE');return result.body;
    } finally {this.chatWriting=false;}
  }
  async speechWrite(path:string,body:Record<string,unknown>,key:string):Promise<unknown> {
    if(!/^\/me\/pet\/speech(?:\/[a-f0-9-]{36}\/cancel)?$/.test(path)||!/^[A-Za-z0-9_-]{16,128}$/.test(key))throw new Error('INVALID_INPUT');
    const epoch=this.generation;if(!this.token)throw new Error('UNAUTHENTICATED');
    const result=await this.request(path,'POST',body,key);if(epoch!==this.generation)throw new Error('ACCOUNT_CHANGED');
    if(result.status===401)await this.expire();if(result.code)throw new Error(result.code);return result.body;
  }
  private async expire(error: string | null = null) {
    this.closeChatStreams();
    const epoch = ++this.generation; this.token = '';
    this.resetAccountState(null, error);
    try {await this.credentialTask(() => this.options.credentials.remove(this.credentialKey()));}
    catch {if (epoch === this.generation) this.set({error: 'CREDENTIAL_STORAGE', restorePending: true});}
  }
  private resetAccountState(account: SessionState['account'], error: string | null) {
    this.refreshing = false;
    this.refreshQueued = false;
    this.companionBusy = false;
    this.clockBase = 0;
    this.companionRtt = Infinity;
    this.deviceSessionId = '';
    // Replacing the state also drops every optional pet, asset and memory field.
    this.state = {account, snapshot: null, pending: null, busy: !!account, online: !!account, error,
      restoring: false, restorePending: false, rewards: [], life: null, companion: null, profile: null,
      utteranceState: null, contentPaths: [], contentLoading: false, contentError: false, petError: null,
      environmentPending: false, chatPending: false, petPending: false, petBusy: false, worldError: false};
    this.listeners.forEach(listener => listener());
  }
}
