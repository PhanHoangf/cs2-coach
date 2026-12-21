import { Component, inject, OnInit, signal } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { Api } from './api.service';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  template: `
    @if (api.backendDown()) {
      <div class="center">
        <p class="loss">Backend not reachable. Is it running on port 3100?</p>
        <button (click)="api.loadAuth()">Retry</button>
      </div>
    } @else if (api.auth(); as auth) {
      @if (auth.signedIn) {
        <header class="topbar">
          <a routerLink="/" class="brand"><span class="logo">◆</span> CS2 Coach</a>
          <nav>
            <a routerLink="/" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }">Demos</a>
            <a routerLink="/insights" routerLinkActive="active">Insights</a>
          </nav>
          <span class="me">Playing as <b>{{ auth.name }}</b></span>
          <button class="small" (click)="signOut()">Sign out</button>
        </header>
        <main><router-outlet /></main>
      } @else {
        <div class="center">
          <div class="card wall">
            <h1><span class="logo">◆</span> CS2 Coach</h1>
            @if (signinFailed()) { <p class="loss">Steam sign-in failed, try again</p> }
            <a class="btn primary" href="/api/auth/steam/login">Sign in through Steam</a>
            <p class="muted">This app runs locally on your PC and only reads your SteamID.</p>
          </div>
        </div>
      }
    } @else {
      <div class="center muted">Loading…</div>
    }
  `,
  styles: `
    .topbar { display: flex; align-items: center; gap: 28px; padding: 14px 28px; border-bottom: 1px solid var(--line); background: var(--bg-2); position: sticky; top: 0; z-index: 10; }
    .brand { font-weight: 700; font-size: 17px; color: var(--text); letter-spacing: .3px; }
    .logo { color: var(--accent); }
    nav { display: flex; gap: 4px; }
    nav a { color: var(--muted); padding: 6px 12px; border-radius: 6px; }
    nav a.active, nav a:hover { color: var(--text); background: var(--bg-3); }
    .me { margin-left: auto; font-size: 13px; color: var(--muted); }
    .me b { color: var(--text); }
    main { max-width: 1240px; margin: 0 auto; padding: 24px 28px 64px; }
    .center { min-height: 100vh; display: grid; place-content: center; justify-items: center; gap: 8px; }
    .wall { max-width: 420px; padding: 36px; text-align: center; }
    .wall .btn { display: inline-block; margin: 8px 0; }
    .wall p { margin: 8px 0; }
  `,
})
export class App implements OnInit {
  protected api = inject(Api);
  protected signinFailed = signal(false);

  ngOnInit() {
    const signin = new URLSearchParams(location.search).get('signin');
    this.signinFailed.set(signin === 'failed');
    if (signin !== null) history.replaceState(null, '', location.pathname);
    this.api.loadAuth();
  }

  /** If signing out fails, reload the status so the page shows what is really going on. */
  signOut() {
    this.api.logout().catch(() => this.api.loadAuth());
  }
}
