import { HttpClient, HttpEventType } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { CoachView, DeathsResponse, DemoMeta, InsightsResponse, MatchOverview, Settings } from './types';

export interface StreamEvent {
  type: 'text' | 'done' | 'error';
  text?: string;
  message?: string;
  [k: string]: unknown;
}

@Injectable({ providedIn: 'root' })
export class Api {
  private http = inject(HttpClient);
  readonly settings = signal<Settings>({ steamId: null, name: null });

  async loadSettings() {
    this.settings.set(await firstValueFrom(this.http.get<Settings>('/api/settings')));
  }
  async saveSettings(s: Settings) {
    this.settings.set(await firstValueFrom(this.http.put<Settings>('/api/settings', s)));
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
  insights(steamId: string) {
    return firstValueFrom(this.http.get<InsightsResponse>('/api/insights', { params: { steamId } }));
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

  /** POST that answers with server-sent events. */
  async stream(url: string, body: unknown, onEvent: (e: StreamEvent) => void): Promise<void> {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok || !res.body) {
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
