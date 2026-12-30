import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { marked } from 'marked';
import { ApiService } from '../../../core/api.service';
import { CoachSessionsService } from '../coach-sessions.service';

@Component({
  selector: 'app-coach-tab',
  imports: [FormsModule],
  templateUrl: './coach-tab.component.html',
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

  private sessions = inject(CoachSessionsService);
  private session = computed(() => this.sessions.for(this.demoId()));
  /** False while the session holds another player's conversation. */
  private shown = computed(() => this.session().steamId() === this.steamId());

  configured = signal<boolean | null>(null);
  report = computed(() => (this.shown() ? this.session().report() : ''));
  chat = computed(() => (this.shown() ? this.session().chat() : []));
  streaming = computed(() => (this.shown() ? this.session().streaming() : null));
  /** A request for this demo is running, whoever it is about: nothing else can be sent. */
  busy = computed(() => this.session().streaming() !== null);
  error = computed(() => (this.shown() ? (this.session().error() ?? this.session().loadError()) : null));
  usage = computed(() => (this.shown() ? this.session().usage() : null));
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
      const session = this.session(), sid = this.steamId();
      untracked(() => session.load(sid));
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

  generate() {
    return this.session().generate(this.steamId());
  }

  send(text: string) {
    const msg = text.trim();
    if (!msg || this.busy()) return;
    this.question = '';
    return this.session().ask(msg);
  }
}
