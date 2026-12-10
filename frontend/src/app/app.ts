import { Component, inject, OnInit } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { Api } from './api.service';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  template: `
    <header class="topbar">
      <a routerLink="/" class="brand"><span class="logo">◆</span> CS2 Coach</a>
      <nav>
        <a routerLink="/" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }">Demos</a>
        <a routerLink="/insights" routerLinkActive="active">Insights</a>
      </nav>
      <span class="me">
        @if (api.settings().name; as n) { Playing as <b>{{ n }}</b> } @else { <span class="muted">No player picked yet</span> }
      </span>
    </header>
    <main><router-outlet /></main>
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
  `,
})
export class App implements OnInit {
  protected api = inject(Api);
  ngOnInit() {
    this.api.loadSettings().catch(() => {});
  }
}
