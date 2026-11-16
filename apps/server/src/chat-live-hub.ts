import { Subject, type Observable } from 'rxjs';

export type ChatLiveSnapshot = Readonly<{
  attempt: number;
  revision: number;
  text: string;
  delta?: string;
  active: boolean;
  published: boolean;
}>;

export type ChatLiveSource = {
  current(): ChatLiveSnapshot | undefined;
  subscribe(listener: () => void): () => void;
  readonly changes$: Observable<ChatLiveSnapshot>;
};

type Entry = {
  snapshot: ChatLiveSnapshot;
  valid: boolean;
  holds: number;
  deferred?: string;
  touched: number;
  signal: AbortSignal;
  detach(): void;
};

/**
 * Reactive in-memory broadcast hub powered by RxJS Subject.
 * Accelerates live delta delivery while ownership, attempts, and completion remain database-authoritative.
 */
export class ChatLiveHub {
  private entries = new Map<string, Entry>();
  private subjects = new Map<string, Subject<ChatLiveSnapshot>>();
  private revision = 0;

  private subjectFor(id: string): Subject<ChatLiveSnapshot> {
    let subject = this.subjects.get(id);
    if (!subject) {
      subject = new Subject<ChatLiveSnapshot>();
      this.subjects.set(id, subject);
    }
    return subject;
  }

  private notify(id: string, snapshot: ChatLiveSnapshot) {
    const subject = this.subjects.get(id);
    if (!subject) return;
    subject.next(snapshot);
  }

  private prune() {
    const now = Date.now();
    for (const [id, entry] of this.entries) {
      const subject = this.subjects.get(id);
      const hasObservers = !!subject && subject.observed;
      if (!entry.snapshot.active && !hasObservers && (now - entry.touched > 300000 || this.entries.size > 128)) {
        entry.detach();
        this.entries.delete(id);
        if (subject && !subject.observed) {
          subject.complete();
          this.subjects.delete(id);
        }
      }
    }
  }

  source(id: string): ChatLiveSource {
    const subject = this.subjectFor(id);
    return {
      current: () => this.entries.get(id)?.snapshot,
      changes$: subject.asObservable(),
      subscribe: listener => {
        const sub = subject.subscribe({
          next: () => {
            try {
              listener();
            } catch {
              /* A subscriber error must never fail generation. */
            }
          },
        });
        return () => {
          sub.unsubscribe();
          this.prune();
        };
      },
    };
  }

  begin(id: string, attempt: number, signal: AbortSignal) {
    this.entries.get(id)?.detach();
    const initial: ChatLiveSnapshot = {
      attempt,
      revision: ++this.revision,
      text: '',
      active: !signal.aborted,
      published: false,
    };
    const entry: Entry = {
      snapshot: initial,
      valid: !signal.aborted,
      holds: 0,
      touched: Date.now(),
      signal,
      detach: () => signal.removeEventListener('abort', abort),
    };
    const current = () => this.entries.get(id) === entry;
    const update = (text: string, active = entry.snapshot.active, published = entry.snapshot.published) => {
      const prev = entry.snapshot.text;
      const delta = text.startsWith(prev) ? text.slice(prev.length) : undefined;
      entry.snapshot = {
        attempt,
        revision: ++this.revision,
        text,
        ...(delta ? { delta } : {}),
        active,
        published,
      };
      entry.touched = Date.now();
      this.notify(id, entry.snapshot);
    };
    const abort = () => {
      if (current()) {
        entry.valid = false;
        update(entry.snapshot.text, false);
      }
    };
    this.entries.set(id, entry);
    signal.addEventListener('abort', abort, { once: true });
    this.prune();
    this.notify(id, entry.snapshot);
    return {
      publish: (text: string) => {
        if (!current() || !entry.valid || signal.aborted || !entry.snapshot.active) return;
        const clipped = text.slice(0, 16000);
        if (entry.holds) {
          entry.deferred = clipped;
          return;
        }
        if (!entry.snapshot.published || clipped !== entry.snapshot.text) {
          update(clipped, true, true);
        }
      },
      finish: () => {
        if (current()) {
          entry.valid = false;
          update(entry.snapshot.text, false);
          entry.detach();
          this.prune();
        }
      },
    };
  }

  /** Hold only after authenticated transaction guards. Rollback restores newly received text. */
  hold(id: string, attempt: number) {
    const entry = this.entries.get(id);
    if (!entry || entry.snapshot.attempt !== attempt || !entry.snapshot.published) return;
    entry.holds++;
    const text = entry.snapshot.text;
    let released = false;
    return {
      text,
      commit: () => {
        if (!released && this.entries.get(id) === entry) this.invalidate(id, attempt);
        released = true;
      },
      rollback: () => {
        if (released || this.entries.get(id) !== entry) return;
        released = true;
        entry.holds = Math.max(0, entry.holds - 1);
        if (entry.holds) return;
        if (entry.valid && !entry.signal.aborted && entry.deferred !== undefined && entry.deferred !== entry.snapshot.text) {
          const prev = entry.snapshot.text;
          const delta = entry.deferred.startsWith(prev) ? entry.deferred.slice(prev.length) : undefined;
          entry.snapshot = {
            ...entry.snapshot,
            text: entry.deferred,
            ...(delta ? { delta } : {}),
            revision: ++this.revision,
          };
          this.notify(id, entry.snapshot);
        }
        entry.deferred = undefined;
      },
    };
  }

  invalidate(id: string, attempt: number) {
    const entry = this.entries.get(id);
    if (!entry || entry.snapshot.attempt !== attempt) return;
    entry.valid = false;
    entry.holds = 0;
    entry.deferred = undefined;
    entry.touched = Date.now();
    entry.detach();
    entry.snapshot = { ...entry.snapshot, active: false, revision: ++this.revision };
    this.notify(id, entry.snapshot);
    this.prune();
  }

  close() {
    for (const [id, entry] of this.entries) {
      this.invalidate(id, entry.snapshot.attempt);
    }
    for (const subject of this.subjects.values()) {
      subject.complete();
    }
    this.entries.clear();
    this.subjects.clear();
  }
}
