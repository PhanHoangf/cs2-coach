import { Component, computed, inject, input, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../api.service';
import { MatchOverview, PlayerStats } from '../types';
import { DeathsTab } from '../components/deaths-tab';
import { CoachTab } from '../components/coach-tab';
import { ReplayStart, ReplayTab } from '../components/replay-tab';

type Tab = 'overview' | 'deaths' | 'replay' | 'coach';

@Component({
  selector: 'app-match',
  imports: [RouterLink, DeathsTab, CoachTab, ReplayTab],
  template: `
    <a routerLink="/" class="muted">← All demos</a>
    @if (error()) { <p class="loss">{{ error() }}</p> }
    @if (data(); as m) {
      <div class="head">
        <div>
          <h1>{{ prettyMap(m.map) }}</h1>
          <div class="muted">{{ m.meta.fileName }} · {{ m.rounds.length }} rounds</div>
        </div>
        @if (meTeam(); as t) {
          <div class="bigscore" [class.win]="myScore() > theirScore()" [class.loss]="myScore() < theirScore()">{{ myScore() }} : {{ theirScore() }}</div>
        }
      </div>

      @if (!meInMatch()) {
        <div class="card pick">
          <h2>Which player are you?</h2>
          <p class="muted">Pick yourself once. It's remembered for your other demos.</p>
          <div class="pickgrid">
            @for (team of ['A', 'B']; track team) {
              <div>
                @for (p of playersOf(team); track p.steamId) {
                  <button class="pbtn" (click)="pickMe(p)">{{ p.name }} <span class="muted">{{ p.kills }}/{{ p.deaths }}</span></button>
                }
              </div>
            }
          </div>
        </div>
      } @else {
        <div class="tabs">
          <button [class.on]="tab() === 'overview'" (click)="tab.set('overview')">Overview</button>
          <button [class.on]="tab() === 'deaths'" (click)="tab.set('deaths')">My deaths</button>
          <button [class.on]="tab() === 'replay'" (click)="tab.set('replay')">2D replay</button>
          <button [class.on]="tab() === 'coach'" (click)="tab.set('coach')">AI coach</button>
          <button class="link" (click)="forgetMe()">Not you? Change player</button>
        </div>

        @switch (tab()) {
          @case ('overview') {
            <div class="card">
              <h2>Rounds</h2>
              <div class="rounds">
                @for (r of m.rounds; track r.number) {
                  @let won = r.winnerTeam === meTeam();
                  @let side = mySide(r.number);
                  <button class="rd" [class.w]="won" [class.l]="!won" [title]="'R' + r.number + ' ' + (side ?? '') + ' · ' + r.reason + ' · click to watch'" (click)="openReplay({ round: r.number })">
                    <span class="n">{{ r.number }}</span>
                    <span class="s side-{{ side }}">{{ side }}</span>
                    @if (diedIn().has(r.number)) { <span class="dead">✕</span> }
                  </button>
                  @if (r.number === 12) { <div class="half"></div> }
                }
              </div>
              <div class="muted small">Green = your team won · ✕ = you died that round · click a round to watch it</div>
            </div>

            <div class="card" style="margin-top: 16px">
              <h2>Scoreboard</h2>
              @for (team of [meTeam()!, otherTeam()]; track team) {
                <table>
                  <thead><tr>
                    <th>{{ team === meTeam() ? 'Your team' : 'Enemy team' }}</th>
                    <th class="num">K</th><th class="num">D</th><th class="num">A</th><th class="num">ADR</th><th class="num">HS%</th>
                    <th class="num" title="Opening kills / opening deaths">Opening</th><th class="num" title="Share of deaths a teammate traded within 5s">Traded %</th><th class="num">Util</th>
                  </tr></thead>
                  <tbody>
                    @for (p of playersOf(team); track p.steamId) {
                      <tr [class.me]="p.steamId === api.settings().steamId">
                        <td>{{ p.name }}</td>
                        <td class="num">{{ p.kills }}</td><td class="num">{{ p.deaths }}</td><td class="num">{{ p.assists }}</td>
                        <td class="num">{{ p.adr }}</td><td class="num">{{ p.hsPct }}</td>
                        <td class="num">{{ p.openingKills }}/{{ p.openingDeaths }}</td><td class="num">{{ p.tradedDeathPct }}</td><td class="num">{{ p.utilityThrown }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              }
            </div>
          }
          @case ('deaths') { <app-deaths-tab [demoId]="id()" [steamId]="api.settings().steamId!" [match]="m" (watch)="openReplay($event)" /> }
          @case ('replay') { <app-replay-tab [demoId]="id()" [match]="m" [me]="api.settings().steamId" [start]="replayStart()" /> }
          @case ('coach') { <app-coach-tab [demoId]="id()" [steamId]="api.settings().steamId!" /> }
        }
      }
    } @else if (!error()) {
      <p class="muted">Loading…</p>
    }
  `,
  styles: `
    .head { display: flex; justify-content: space-between; align-items: center; margin: 14px 0 18px; }
    .bigscore { font-size: 30px; font-weight: 800; font-variant-numeric: tabular-nums; }
    .tabs { display: flex; gap: 6px; margin-bottom: 16px; border-bottom: 1px solid var(--line); }
    .tabs button { background: none; border: none; border-bottom: 2px solid transparent; border-radius: 0; color: var(--muted); padding: 10px 14px; }
    .tabs button.on { color: var(--text); border-bottom-color: var(--accent); }
    .tabs .link { margin-left: auto; font-size: 12px; }
    .rounds { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 8px; }
    .rd { width: 34px; height: 46px; border-radius: 5px; display: flex; flex-direction: column; align-items: center; justify-content: center; font-size: 11px; position: relative; border: 1px solid var(--line); padding: 0; color: var(--text); }
    .rd.w { background: #183026; border-color: #2c5a44; }
    .rd.l { background: #2a1a19; border-color: #5a2f2c; }
    .rd .n { font-weight: 700; font-size: 12px; }
    .rd .dead { position: absolute; top: -6px; right: -4px; color: var(--loss); font-size: 11px; }
    .half { width: 10px; }
    .small { font-size: 12px; }
    table + table { margin-top: 18px; }
    tr.me td { background: #221d14; color: var(--accent); }
    .pick { margin-top: 10px; }
    .pickgrid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
    .pickgrid > div { display: grid; gap: 6px; }
    .pbtn { text-align: left; display: flex; justify-content: space-between; }
  `,
})
export class MatchPage implements OnInit {
  protected api = inject(Api);
  id = input.required<string>();
  data = signal<MatchOverview | null>(null);
  error = signal<string | null>(null);
  tab = signal<Tab>('overview');
  replayStart = signal<ReplayStart | null>(null);
  private replayNonce = 0;

  meTeam = computed(() => this.data()?.players.find((p) => p.steamId === this.api.settings().steamId)?.team ?? null);
  otherTeam = computed(() => (this.meTeam() === 'A' ? 'B' : 'A'));
  meInMatch = computed(() => !!this.meTeam());
  myScore = computed(() => this.finalScore(this.meTeam()));
  theirScore = computed(() => this.finalScore(this.otherTeam()));
  diedIn = computed(() => new Set(this.data()?.kills.filter((k) => k.victim === this.api.settings().steamId).map((k) => k.round) ?? []));

  async ngOnInit() {
    try {
      const m = await this.api.match(this.id());
      if (m.meta.status !== 'ready') this.error.set(`This demo is ${m.meta.status}.`);
      else this.data.set(m);
    } catch {
      this.error.set('Could not load this demo.');
    }
  }

  playersOf(team: string): PlayerStats[] {
    return (this.data()?.stats ?? []).filter((p) => p.team === team).sort((a, b) => b.kills - a.kills);
  }

  mySide(round: number) {
    return this.data()?.rounds[round - 1]?.players.find((p) => p.steamId === this.api.settings().steamId)?.side ?? null;
  }

  openReplay(s: ReplayStart) {
    this.replayStart.set({ ...s, nonce: ++this.replayNonce });
    this.tab.set('replay');
  }

  async pickMe(p: PlayerStats) {
    await this.api.saveSettings({ steamId: p.steamId, name: p.name });
  }
  async forgetMe() {
    await this.api.saveSettings({ steamId: null, name: null });
  }

  prettyMap(m: string) {
    return m.replace(/^de_/, '').replace(/^\w/, (c) => c.toUpperCase());
  }

  private finalScore(team: 'A' | 'B' | null) {
    const last = this.data()?.rounds.at(-1);
    if (!last || !team) return 0;
    return team === 'A' ? last.scoreA : last.scoreB;
  }
}
