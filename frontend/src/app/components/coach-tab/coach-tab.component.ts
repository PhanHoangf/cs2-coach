import { Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { marked } from 'marked';
import { ApiService, StreamEvent } from '../../api.service';

interface Turn {
  role: 'user' | 'assistant';
  text: string;
}

@Component({
  selector: 'app-coach-tab',
  imports: [FormsModule],
  templateUrl: './coach-tab.component.html',
  styleUrl: './coach-tab.component.scss',
})
export class CoachTabComponent {
  private api = inject(ApiService);
  demoId = input.required<string>();
  steamId = input.required<string>();
  /** Name of the viewed player, or null when the match is the signed-in user's own. */
  viewedName = input<string | null>(null);
  /** Rounds where the viewed player died: only these become links in the coach text. */
  diedRounds = input<Set<number>>(new Set());
  openRound = output<number>();

  configured = signal<boolean | null>(null);
  report = signal('');
  chat = signal<Turn[]>([]);
  streaming = signal<'report' | 'chat' | null>(null);
  error = signal<string | null>(null);
  usage = signal<string | null>(null);
  question = '';

  whose = computed(() => (this.viewedName() ? `${this.viewedName()}'s` : 'your'));
  suggestions = computed(() => {
    const name = this.viewedName();
    return name
      ? [`Which of ${name}'s deaths were avoidable?`, `How should ${name} play the T side differently?`, `Was ${name}'s utility usage good?`, `Where was ${name}'s positioning worst?`]
      : ['Which of my deaths were avoidable?', 'How should I play my T side differently?', 'Was my utility usage good?', 'Where was my positioning worst?'];
  });

  lastAssistantText = computed(() => {
    const c = this.chat();
    const last = c[c.length - 1];
    return last?.role === 'assistant' ? last.text : '';
  });

  constructor() {
    this.api.coachStatus().then((s) => this.configured.set(s.configured)).catch(() => {});
    effect(() => {
      const id = this.demoId(), sid = this.steamId();
      this.error.set(null);
      this.api.coach(id).then((v) => {
        // A review written for another player isn't shown.
        if (v.report && v.steamId === sid) {
          this.report.set(v.report);
          this.chat.set(v.chat);
        }
      }).catch(() => this.error.set('Could not load the saved review. Reload the page to try again: a new review would replace it.'));
    });
  }

  html(md: string) {
    const html = marked.parse(md ?? '', { async: false }) as string;
    const died = this.diedRounds();
    if (!died.size) return html;
    // Link "R14" and "round 14" in text (never inside a tag or an existing link).
    let inLink = false;
    return html
      .split(/(<[^>]+>)/)
      .map((part) => {
        if (part.startsWith('<')) {
          if (/^<a[\s>]/i.test(part)) inLink = true;
          else if (/^<\/a>/i.test(part)) inLink = false;
          return part;
        }
        if (inLink) return part;
        return part.replace(/\b(?:R|[Rr]ound )(\d{1,2})\b/g, (m, n) => (died.has(+n) ? `<a class="rref" href="#round-${n}">${m}</a>` : m));
      })
      .join('');
  }

  onText(e: Event) {
    const a = (e.target as HTMLElement).closest('a[href^="#round-"]');
    if (!a) return;
    e.preventDefault();
    this.openRound.emit(+a.getAttribute('href')!.slice(7));
  }

  async generate() {
    this.error.set(null);
    this.usage.set(null);
    this.report.set('');
    this.chat.set([]);
    this.streaming.set('report');
    await this.api.stream(`/api/demos/${this.demoId()}/coach/report`, { steamId: this.steamId() }, (e) => {
      if (e.type === 'text') this.report.update((r) => r + e.text);
      this.handleEnd(e);
    });
    this.streaming.set(null);
  }

  async send(text: string) {
    const msg = text.trim();
    if (!msg || this.streaming()) return;
    this.question = '';
    this.error.set(null);
    this.chat.update((c) => [...c, { role: 'user', text: msg }, { role: 'assistant', text: '' }]);
    this.streaming.set('chat');
    await this.api.stream(`/api/demos/${this.demoId()}/coach/chat`, { message: msg }, (e) => {
      if (e.type === 'text') this.chat.update((c) => [...c.slice(0, -1), { role: 'assistant', text: c[c.length - 1].text + e.text }]);
      if (e.type === 'error') this.chat.update((c) => c.slice(0, -2));
      this.handleEnd(e);
    });
    this.streaming.set(null);
  }

  private handleEnd(e: StreamEvent) {
    if (e.type === 'error') this.error.set(e.message ?? 'Something went wrong');
    if (e.type === 'done') {
      const u = e['usage'] as { input: number; output: number; cacheRead: number; cacheWrite: number } | undefined;
      if (u) this.usage.set(`${e['model']} · ${u.input + u.cacheRead + u.cacheWrite} input tokens (${u.cacheRead} from cache) · ${u.output} output tokens${e['truncated'] ? ' · cut off at max length' : ''}`);
    }
  }
}
