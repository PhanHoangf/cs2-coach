import { Component, inject, OnInit, signal } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { ApiService } from './api.service';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  templateUrl: './app.component.html',
  styleUrl: './app.component.scss',
})
export class AppComponent implements OnInit {
  protected api = inject(ApiService);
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
