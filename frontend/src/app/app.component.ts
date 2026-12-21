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
