import { HttpClient, HttpEventType } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AimResponse, AuthStatus, CoachView, ConnectStatus, DeathTag, DeathsResponse, DemoMeta, GoalResponse, InsightsResponse, MatchOverview, PositionsResponse, ReplayResponse, ValveStatus } from './types';

export interface StreamEvent {
  type: 'text' | 'done' | 'error';
  text?: string;
  message?: string;
  [k: string]: unknown;
}

@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(HttpClient);
  /** null while the first status request is running. */
  readonly auth = signal<AuthStatus | null>(null);
  readonly backendDown = signal(false);
  /** SteamID of the signed-in account. */
  readonly me = computed(() => this.auth()?.steamId ?? null);

  async loadAuth() {
    try {
      this.auth.set(await firstValueFrom(this.http.get<AuthStatus>('/api/auth/status')));
      this.backendDown.set(false);
    } catch {
      this.backendDown.set(true);
    }
  }
  async logout() {
    await firstValueFrom(this.http.post('/api/auth/steam/logout', null));
    this.signedOut();
  }
  signedOut() {
    this.auth.set({ signedIn: false, steamId: null, name: null });
  }

  demos() {
    return firstValueFrom(this.http.get<DemoMeta[]>('/api/demos'));
  }
  deleteDemo(id: string) {
    return firstValueFrom(this.http.delete(`/api/demos/${id}`));
  }
  match(id: string) {
    return firstValueFrom(this.http.get<MatchOverview>(`/api/demos/${id}`));
  }
  deaths(id: string, steamId: string) {
    return firstValueFrom(this.http.get<DeathsResponse>(`/api/demos/${id}/deaths`, { params: { steamId } }));
  }
  aim(id: string, steamId: string) {
    return firstValueFrom(this.http.get<AimResponse>(`/api/demos/${id}/aim`, { params: { steamId } }));
  }
  positions(id: string, steamId: string) {
    return firstValueFrom(this.http.get<PositionsResponse>(`/api/demos/${id}/positions`, { params: { steamId } }));
  }
  replay(id: string, round: number) {
    return firstValueFrom(this.http.get<ReplayResponse>(`/api/demos/${id}/replay`, { params: { round } }));
  }
  insights(steamId: string) {
    return firstValueFrom(this.http.get<InsightsResponse>('/api/insights', { params: { steamId } }));
  }
  goal() {
    return firstValueFrom(this.http.get<GoalResponse>('/api/goal'));
  }
  setGoal(tag: DeathTag, targetPct: number) {
    return firstValueFrom(this.http.put<GoalResponse>('/api/goal', { tag, targetPct }));
  }
  dropGoal() {
    return firstValueFrom(this.http.delete<GoalResponse>('/api/goal'));
  }
  coachStatus() {
    return firstValueFrom(this.http.get<{ configured: boolean }>('/api/coach/status'));
  }
  coachPrompt(id: string, steamId: string) {
    return firstValueFrom(this.http.get(`/api/demos/${id}/coach/prompt`, { params: { steamId }, responseType: 'text' }));
  }
  coach(id: string) {
    return firstValueFrom(this.http.get<CoachView>(`/api/demos/${id}/coach`));
  }

  valveStatus() {
    return firstValueFrom(this.http.get<ValveStatus>('/api/valve/status'));
  }
  saveValveConfig(authCode: string, shareCode: string) {
    return firstValueFrom(this.http.put<ValveStatus>('/api/valve/config', { authCode, shareCode }));
  }
  startConnect() {
    return firstValueFrom(this.http.post<ConnectStatus>('/api/valve/connect', { acknowledgedRisks: true }));
  }
  connectStatus(flowId: string) {
    return firstValueFrom(this.http.get<ConnectStatus>(`/api/valve/connect/${flowId}`));
  }
  cancelConnect(flowId: string) {
    return firstValueFrom(this.http.delete<ConnectStatus>(`/api/valve/connect/${flowId}`));
  }
  checkNow() {
    return firstValueFrom(this.http.post<ValveStatus>('/api/valve/check', null));
  }
  downloadMatch(shareCode: string) {
    return firstValueFrom(this.http.post<ValveStatus>(`/api/valve/matches/${shareCode}/download`, null));
  }

  upload(files: File[], onProgress: (pct: number) => void): Promise<DemoMeta[]> {
    const form = new FormData();
    for (const f of files) form.append('files', f, f.name);
    return new Promise((resolve, reject) => {
      this.http.post<DemoMeta[]>('/api/demos', form, { reportProgress: true, observe: 'events' }).subscribe({
        next: (e) => {
          if (e.type === HttpEventType.UploadProgress && e.total) onProgress(Math.round((e.loaded / e.total) * 100));
          if (e.type === HttpEventType.Response) resolve(e.body ?? []);
        },
        error: reject,
      });
    });
  }

  /** POST that answers with server-sent events. Every failure arrives as an `error` event. */
  async stream(url: string, body: unknown, onEvent: (e: StreamEvent) => void): Promise<void> {
    try {
      await this.readEvents(url, body, onEvent);
    } catch {
      onEvent({ type: 'error', message: 'The connection to the backend was lost.' });
    }
  }

  private async readEvents(url: string, body: unknown, onEvent: (e: StreamEvent) => void) {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok || !res.body) {
      if (res.status === 401) this.signedOut();
      let message = `HTTP ${res.status}`;
      try { message = (await res.json()).message ?? message; } catch {}
      onEvent({ type: 'error', message });
      return;
    }
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += value;
      let i: number;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const line = chunk.split('\n').find((l) => l.startsWith('data: '));
        if (line) onEvent(JSON.parse(line.slice(6)));
      }
    }
  }
}
