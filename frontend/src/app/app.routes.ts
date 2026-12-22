import { Routes } from '@angular/router';

export const routes: Routes = [
  { path: '', loadComponent: () => import('./pages/today/today.component').then((m) => m.TodayComponent) },
  { path: 'leaks', loadComponent: () => import('./pages/leaks/leaks.component').then((m) => m.LeaksComponent) },
  { path: 'overview', loadComponent: () => import('./pages/insights/insights.component').then((m) => m.InsightsComponent) },
  { path: 'matches', loadComponent: () => import('./pages/library/library.component').then((m) => m.LibraryComponent) },
  { path: 'match/:id', loadComponent: () => import('./pages/match/match.component').then((m) => m.MatchComponent) },
  { path: 'settings', loadComponent: () => import('./pages/valve/valve.component').then((m) => m.ValveComponent) },
  { path: 'insights', redirectTo: 'overview' },
  { path: 'valve', redirectTo: 'settings' },
  { path: '**', redirectTo: '' },
];
