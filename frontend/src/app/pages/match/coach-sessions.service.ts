import { Injectable, inject, signal } from '@angular/core';
import { ApiService, StreamEvent } from '../../core/api.service';
import { CoachView } from '../../core/types';

export interface Turn {
  role: 'user' | 'assistant';
  text: string;
}

/**
 * The coach conversation of one demo. It outlives the Coach tab, so a request keeps filling it
 * while the user is elsewhere. Only one request runs at a time.
 */
export class CoachSession {
  /** The player the report and chat are about. */
  readonly steamId = signal('');
  readonly report = signal('');
  readonly chat = signal<Turn[]>([]);
  readonly streaming = signal<'report' | 'chat' | null>(null);
  /** Why the last request failed. Kept until the next one, so it is seen after coming back. */
  readonly error = signal<string | null>(null);
  readonly loadError = signal<string | null>(null);
  readonly usage = signal<string | null>(null);
  /** Bumped by every load and request: a stored review that arrives late is dropped. */
  private version = 0;

  constructor(
    private readonly api: ApiService,
    private readonly demoId: string,
  ) {}

  /** Shows the stored review. Does nothing while a request runs: the session is ahead of it. */
  async load(steamId: string) {
    if (this.streaming()) return;
    this.switchTo(steamId);
    const version = ++this.version;
    let view: CoachView;
    try {
      view = await this.api.coach(this.demoId);
    } catch {
      if (version === this.version) {
        this.loadError.set(
          'Could not load the saved review. Reload the page to try again: a new review would replace it.',
        );
      }
      return;
    }
    if (version !== this.version) return;
    this.loadError.set(null);
    // A review written for another player isn't shown.
    const mine = view.steamId === steamId;
    this.report.set((mine && view.report) || '');
    this.chat.set(mine && view.report ? view.chat : []);
  }

  async generate(steamId: string) {
    if (this.streaming()) return;
    this.switchTo(steamId);
    this.report.set('');
    this.chat.set([]);
    await this.request('report', 'coach/report', { steamId }, (e) => {
      if (e.type === 'text') this.report.update((r) => r + e.text);
    });
    // Nothing arrived, for example because the request was rejected: the stored review still stands.
    if (this.error() && !this.report()) await this.load(steamId);
  }

  async ask(message: string) {
    if (this.streaming()) return;
    this.chat.update((c) => [...c, { role: 'user', text: message }, { role: 'assistant', text: '' }]);
    await this.request('chat', 'coach/chat', { message }, (e) => {
      if (e.type === 'text') {
        this.chat.update((c) => [
          ...c.slice(0, -1),
          { role: 'assistant', text: c[c.length - 1].text + e.text },
        ]);
      }
      if (e.type === 'error') this.chat.update((c) => c.slice(0, -2));
    });
  }

  private switchTo(steamId: string) {
    if (this.steamId() === steamId) return;
    this.steamId.set(steamId);
    this.report.set('');
    this.chat.set([]);
    this.error.set(null);
    this.loadError.set(null);
    this.usage.set(null);
  }

  private async request(
    kind: 'report' | 'chat',
    path: string,
    body: unknown,
    onEvent: (e: StreamEvent) => void,
  ) {
    this.version++;
    this.error.set(null);
    this.usage.set(null);
    this.streaming.set(kind);
    await this.api.stream(`/api/demos/${this.demoId}/${path}`, body, (e) => {
      onEvent(e);
      this.handleEnd(e);
    });
    this.streaming.set(null);
  }

  private handleEnd(e: StreamEvent) {
    if (e.type === 'error') this.error.set(e.message ?? 'Something went wrong');
    if (e.type === 'done') {
      const u = e['usage'] as
        | { input: number; output: number; cacheRead: number; cacheWrite: number }
        | undefined;
      if (u) {
        this.usage.set(
          `${e['model']} · ${u.input + u.cacheRead + u.cacheWrite} input tokens (${u.cacheRead} from cache) · ${u.output} output tokens${e['truncated'] ? ' · cut off at max length' : ''}`,
        );
      }
    }
  }
}

@Injectable({ providedIn: 'root' })
export class CoachSessionsService {
  private api = inject(ApiService);
  private sessions = new Map<string, CoachSession>();

  for(demoId: string): CoachSession {
    let session = this.sessions.get(demoId);
    if (!session) this.sessions.set(demoId, (session = new CoachSession(this.api, demoId)));
    return session;
  }
}
