import { Component, ElementRef, computed, effect, inject, input, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { marked } from 'marked';
import { Api, StreamEvent } from '../api.service';

interface Turn {
  role: 'user' | 'assistant';
  text: string;
}

@Component({
  selector: 'app-coach-tab',
  imports: [FormsModule],
  template: `
    @if (configured() === false) {
      <div class="card warn">
        <h2>Connect Claude to use the AI coach</h2>
        <p>Create <code>backend/.env</code> with your Claude API key and restart the backend:</p>
        <pre>ANTHROPIC_API_KEY=sk-ant-...</pre>
        <p class="muted">Get a key at console.anthropic.com. The death analyzer works without it. Only the match summary (rounds, kills, positions as text) is sent to Claude, never the demo file.</p>
        <p><strong>No key?</strong> Use "Copy prompt for Claude.ai" and paste it into a new chat at claude.ai. It holds the same instructions and match summary the app would send.</p>
      </div>
    }

    @if (promptText()) {
      <div class="card prompt-box">
        <div class="row" style="justify-content: space-between">
          <strong>Your browser blocked copying. The prompt is selected below: press Ctrl+C, then paste it into a new chat at claude.ai.</strong>
          <button class="small" (click)="promptText.set(null)">Close</button>
        </div>
        <textarea #promptBox readonly rows="8" [value]="promptText()" (focus)="promptBox.select()"></textarea>
      </div>
    }

    @if (!report() && !streaming()) {
      <div class="card intro">
        <h2>AI match review</h2>
        <p class="muted">Claude reads the whole match from your point of view (every round, your deaths and their tags, economy, utility, trades) and writes a review focused on game sense, citing round numbers. Then you can ask follow-up questions.</p>
        <div class="row">
          <button class="primary" (click)="generate()" [disabled]="configured() === false">Generate review</button>
          <button (click)="copyPrompt()">{{ copied() ? 'Copied ✓' : 'Copy prompt for Claude.ai' }}</button>
        </div>
      </div>
    }

    @if (report() || streaming() === 'report') {
      <div class="card">
        <div class="row" style="justify-content: space-between; margin-bottom: 4px">
          <h2 style="margin: 0">Coach review</h2>
          @if (!streaming()) {
            <div class="row" style="gap: 6px">
              <button class="small" (click)="copyPrompt()">{{ copied() ? 'Copied ✓' : 'Copy prompt for Claude.ai' }}</button>
              @if (configured() !== false) { <button class="small" (click)="generate()">Regenerate</button> }
            </div>
          }
        </div>
        @if (streaming() === 'report' && !report()) { <p class="muted">Watching your match… this takes a minute.</p> }
        <div class="markdown" [innerHTML]="html(report())"></div>
      </div>
    }

    @if (report()) {
      <div class="chat">
        @for (t of chat(); track $index) {
          <div class="msg" [class.user]="t.role === 'user'">
            @if (t.role === 'user') { {{ t.text }} } @else { <div class="markdown" [innerHTML]="html(t.text)"></div> }
          </div>
        }
        @if (streaming() === 'chat' && !lastAssistantText()) { <div class="msg muted">Thinking…</div> }
      </div>
      @if (configured() === false) {
        <p class="muted small" style="margin-top: 12px">Follow-up questions need an API key. Without one, paste the copied prompt into Claude.ai and ask there.</p>
      } @else if (!streaming()) {
        <div class="ask">
          <div class="sugg">
            @for (s of suggestions; track s) { <button class="small" (click)="send(s)">{{ s }}</button> }
          </div>
          <form class="row" (ngSubmit)="send(question)">
            <input [(ngModel)]="question" name="q" placeholder="Ask the coach, e.g. what should I have done in round 14?" style="flex: 1" />
            <button class="primary" [disabled]="!question.trim()">Ask</button>
          </form>
        </div>
      }
    }

    @if (error()) { <p class="loss">{{ error() }}</p> }
    @if (usage()) { <p class="muted small">{{ usage() }}</p> }
  `,
  styles: `
    .warn { border-color: #6b4a2a; margin-bottom: 16px; }
    pre { background: var(--bg); padding: 10px; border-radius: 6px; }
    code { background: var(--bg-3); padding: 1px 5px; border-radius: 4px; }
    .intro button { margin-top: 6px; }
    .chat { display: grid; gap: 10px; margin-top: 16px; }
    .msg { background: var(--bg-2); border: 1px solid var(--line); border-radius: 10px; padding: 12px 16px; max-width: 90%; }
    .msg.user { justify-self: end; background: #221d14; border-color: #4a3b22; }
    .ask { margin-top: 14px; display: grid; gap: 10px; }
    .sugg { display: flex; flex-wrap: wrap; gap: 6px; }
    .small { font-size: 12px; }
    .prompt-box { margin-bottom: 16px; display: grid; gap: 10px; }
    .prompt-box textarea { width: 100%; box-sizing: border-box; font: 12px/1.4 ui-monospace, monospace; background: var(--bg); color: inherit; border: 1px solid var(--line); border-radius: 6px; padding: 8px; resize: vertical; }
  `,
})
export class CoachTab {
  private api = inject(Api);
  demoId = input.required<string>();
  steamId = input.required<string>();

  configured = signal<boolean | null>(null);
  report = signal('');
  chat = signal<Turn[]>([]);
  streaming = signal<'report' | 'chat' | null>(null);
  error = signal<string | null>(null);
  usage = signal<string | null>(null);
  copied = signal(false);
  promptText = signal<string | null>(null);
  promptBox = viewChild<ElementRef<HTMLTextAreaElement>>('promptBox');
  question = '';

  suggestions = ['Which of my deaths were avoidable?', 'How should I play my T side differently?', 'Was my utility usage good?', 'Where was my positioning worst?'];

  lastAssistantText = computed(() => {
    const c = this.chat();
    const last = c[c.length - 1];
    return last?.role === 'assistant' ? last.text : '';
  });

  constructor() {
    this.api.coachStatus().then((s) => this.configured.set(s.configured)).catch(() => {});
    effect(() => {
      const id = this.demoId(), sid = this.steamId();
      this.api.coach(id).then((v) => {
        // A review written for another player isn't shown.
        if (v.report && v.steamId === sid) {
          this.report.set(v.report);
          this.chat.set(v.chat);
        }
      });
    });
  }

  html(md: string) {
    return marked.parse(md ?? '', { async: false }) as string;
  }

  async copyPrompt() {
    this.error.set(null);
    this.promptText.set(null);
    let text: string;
    try {
      text = await this.api.coachPrompt(this.demoId(), this.steamId());
    } catch (e: any) {
      let msg = e?.message ?? String(e);
      try { msg = JSON.parse(e.error).message ?? msg; } catch {}
      this.error.set(`Couldn't load the prompt: ${msg}`);
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2500);
    } catch {
      // Clipboard blocked (permissions, embedded browser): show it selected so Ctrl+C works.
      this.promptText.set(text);
      setTimeout(() => this.promptBox()?.nativeElement.select());
    }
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
