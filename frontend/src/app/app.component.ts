import { Component, inject, OnInit, signal } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { ApiService } from './core/api.service';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  templateUrl: './app.component.html',
})
export class AppComponent implements OnInit {
  protected api = inject(ApiService);
  protected readonly links = [
    { path: '/', label: 'Today', exact: true, icon: 'M4 11l8-7 8 7v9H4z' },
    { path: '/leaks', label: 'Leak map', exact: false, icon: 'M9 4L3 6v14l6-2 6 2 6-2V4l-6 2-6-2zm0 0v14m6-12v14' },
    { path: '/overview', label: 'Player overview', exact: false, icon: 'M12 12a4 4 0 100-8 4 4 0 000 8zm-7 8c1-4 4-6 7-6s6 2 7 6' },
    { path: '/matches', label: 'Matches', exact: false, icon: 'M4 6h16M4 12h16M4 18h16' },
    { path: '/settings', label: 'Settings', exact: false, icon: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4' },
  ];
  protected readonly features = [
    { title: 'See why you died', text: 'Each death is tagged: untraded, isolated, flashed and more.' },
    { title: 'Find your leaks', text: 'Where and when you die most across your matches.' },
    { title: 'Ask the AI coach', text: 'A written review that cites round numbers, then your follow-up questions.' },
  ];
  protected signinFailed = signal(false);
  protected signOutFailed = signal(false);

  ngOnInit() {
    const signin = new URLSearchParams(location.search).get('signin');
    this.signinFailed.set(signin === 'failed');
    if (signin !== null) history.replaceState(null, '', location.pathname);
    this.api.loadAuth();
  }

  /** If signing out fails, reload the status so the page shows what is really going on. */
  async signOut() {
    try {
      await this.api.logout();
      this.signOutFailed.set(false);
    } catch {
      this.signOutFailed.set(true);
      await this.api.loadAuth();
    }
  }
}
