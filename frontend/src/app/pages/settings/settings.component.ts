import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { ValveConnectComponent } from './valve-connect/valve-connect.component';
import { DemoMeta, ValveMatchStatus, ValveMode, ValveStatus } from '../../core/types';

const POLL_MS = 1500;
/** After this long without a check, matches may be lost. */
const STALE_MS = 7 * 86_400_000;

@Component({
  selector: 'app-settings',
  imports: [DatePipe, FormsModule, RouterLink, ValveConnectComponent],
  templateUrl: './settings.component.html',
})
export class SettingsComponent {
  private api = inject(ApiService);

  protected status = signal<ValveStatus | null>(null);
  protected loadError = signal('');
  protected saving = signal(false);
  /** True while saved codes are being replaced. */
  protected editing = signal(false);
  /** True while an already connected account is being connected again. */
  protected reconnecting = signal(false);
  protected authCode = signal('');
  protected shareCode = signal('');
  protected authCodeError = signal('');
  protected shareCodeError = signal('');
  protected formError = signal('');

  protected canSave = computed(
    () => !this.saving() && !!this.authCode().trim() && !!this.shareCode().trim(),
  );

  /** True until the backend has answered a click on Check now. */
  protected starting = signal(false);
  protected checkError = signal('');
  /** Share code of the match whose download is being requested. */
  protected requesting = signal<string | null>(null);
  /** Errors of download requests, by share code. */
  protected rowErrors = signal<Record<string, string>>({});
  protected modes: Record<ValveMode, string> = {
    premier: 'Premier',
    competitive: 'Competitive',
    wingman: 'Wingman',
    other: 'Other mode',
  };

  /** The newest match Valve told us about. */
  protected latest = computed(() => this.status()?.matches[0] ?? null);
  private demos = signal<DemoMeta[]>([]);
  protected latestScore = computed(() => {
    const id = this.latest()?.demoId;
    const d = id ? this.demos().find((x) => x.id === id) : null;
    if (!d || d.scoreA == null || d.scoreB == null) return null;
    const me = this.api.me();
    const swap = !!me && !!d.teamB?.includes(me);
    const [mine, theirs] = swap ? [d.scoreB, d.scoreA] : [d.scoreA, d.scoreB];
    const known = !!me && (swap || !!d.teamA?.includes(me));
    return { text: `${mine}:${theirs}`, result: known ? (mine > theirs ? 'W' : mine < theirs ? 'L' : 'D') : null };
  });
  /** Matches Valve listed that are not in the library yet. */
  protected notAdded = computed(
    () => this.status()?.matches.filter((m) => ['available', 'queued', 'downloading', 'failed'].includes(m.status)).length ?? 0,
  );
  private static readonly LABELS: Record<ValveMatchStatus, string> = {
    pending: 'Not resolved', available: 'Found', queued: 'Waiting', downloading: 'Downloading',
    added: 'Added', expired: 'Expired', skipped: 'Skipped', failed: 'Failed',
  };
  protected statusLabel = (s: ValveMatchStatus) => SettingsComponent.LABELS[s];
  protected prettyMap = (m: string) => m.replace(/^de_/, '').replace(/^\w/, (c) => c.toUpperCase());
  protected shortCode = (c: string) => (c.length > 20 ? `${c.slice(0, 11)}…${c.slice(-5)}` : c);

  protected setupDone = computed(() => {
    const setup = this.status()?.setup;
    return !!setup && setup.apiKey && setup.matchHistory && setup.account;
  });
  protected checking = computed(() => this.starting() || !!this.status()?.checking);
  protected canCheck = computed(() => this.setupDone() && !this.checking());
  protected stale = computed(() => {
    const last = this.status()?.lastCheckAt;
    return !!last && Date.now() - Date.parse(last) > STALE_MS;
  });
  /** True while the backend works on something that changes the status. */
  private active = computed(() => {
    const s = this.status();
    if (!s) return false;
    const downloading = s.matches.some((m) => m.status === 'queued' || m.status === 'downloading');
    const parsing = s.matches.some((m) => m.parsing);
    return s.checking || !!s.download || downloading || parsing;
  });

  private polling = false;
  /** Goes up with every change that isn't from a poll, so an older poll answer can't undo it. */
  private changes = 0;

  constructor() {
    this.load();
    effect((onCleanup) => {
      if (!this.active()) return;
      const timer = setInterval(() => this.poll(), POLL_MS);
      onCleanup(() => clearInterval(timer));
    });
  }

  protected async load() {
    this.loadError.set('');
    try {
      this.setStatus(await this.api.valveStatus());
    } catch (e) {
      this.loadError.set(errorMessage(e));
      return;
    }
    if (this.latest()?.demoId) this.demos.set(await this.api.demos().catch(() => []));
  }

  /** A failed poll keeps the last status, and the next one tries again. */
  private async poll() {
    if (this.polling) return;
    this.polling = true;
    const before = this.changes;
    try {
      const status = await this.api.valveStatus();
      if (before === this.changes) this.status.set(status);
    } catch {
    } finally {
      this.polling = false;
    }
  }

  private setStatus(status: ValveStatus) {
    this.changes++;
    this.status.set(status);
  }

  protected async checkNow() {
    if (!this.canCheck()) return;
    this.checkError.set('');
    this.starting.set(true);
    try {
      this.setStatus(await this.api.checkNow());
    } catch (e) {
      this.checkError.set(errorMessage(e));
    } finally {
      this.starting.set(false);
    }
  }

  protected async download(shareCode: string) {
    if (this.requesting()) return;
    this.setRowError(shareCode, '');
    this.requesting.set(shareCode);
    try {
      this.setStatus(await this.api.downloadMatch(shareCode));
    } catch (e) {
      this.setRowError(shareCode, errorMessage(e));
      // The match may have changed in another tab.
      this.poll();
    } finally {
      this.requesting.set(null);
    }
  }

  private setRowError(shareCode: string, message: string) {
    this.rowErrors.update((errors) => ({ ...errors, [shareCode]: message }));
  }

  protected onConnected() {
    this.reconnecting.set(false);
    this.load();
  }

  /** Keeps the saved share code, so replacing only the auth code doesn't lose the place in the history. */
  protected change() {
    this.authCode.set('');
    this.shareCode.set(this.status()?.latestShareCode ?? '');
    this.clearErrors();
    this.editing.set(true);
  }

  protected async save() {
    if (!this.canSave()) return;
    this.clearErrors();
    this.saving.set(true);
    try {
      // Share codes are case-sensitive, auth codes are always uppercase.
      this.setStatus(
        await this.api.saveValveConfig(
          this.authCode().trim().toUpperCase(),
          this.shareCode().trim(),
        ),
      );
      this.authCode.set('');
      this.shareCode.set('');
      this.editing.set(false);
    } catch (e) {
      this.showSaveError(e);
    } finally {
      this.saving.set(false);
    }
  }

  private showSaveError(e: unknown) {
    const message = errorMessage(e);
    const badRequest = e instanceof HttpErrorResponse && e.status === 400;
    if (badRequest && message.startsWith('Match-history')) this.authCodeError.set(message);
    else if (badRequest && /^(Share code|That share code)/.test(message))
      this.shareCodeError.set(message);
    else this.formError.set(message);
  }

  private clearErrors() {
    this.authCodeError.set('');
    this.shareCodeError.set('');
    this.formError.set('');
  }
}

/** The backend's own message, if it sent one. */
function errorMessage(e: unknown): string {
  const message = e instanceof HttpErrorResponse ? e.error?.message : null;
  return typeof message === 'string' ? message : 'Something went wrong, try again';
}
