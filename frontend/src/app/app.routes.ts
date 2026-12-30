import { Routes } from '@angular/router';

export const routes: Routes = [
  { path: '', loadComponent: () => import('./pages/today/today.component').then((m) => m.TodayComponent) },
  { path: 'leaks', loadComponent: () => import('./pages/leaks/leaks.component').then((m) => m.LeaksComponent) },
  { path: 'overview', loadComponent: () => import('./pages/overview/overview.component').then((m) => m.OverviewComponent) },
  { path: 'matches', loadComponent: () => import('./pages/matches/matches.component').then((m) => m.MatchesComponent) },
  { path: 'match/:id', loadComponent: () => import('./pages/match/match.component').then((m) => m.MatchComponent) },
  { path: 'settings', loadComponent: () => import('./pages/settings/settings.component').then((m) => m.SettingsComponent) },
  { path: 'insights', redirectTo: 'overview' },
  { path: 'valve', redirectTo: 'settings' },
  { path: '**', redirectTo: '' },
];
