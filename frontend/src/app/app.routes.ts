import { Routes } from '@angular/router';

export const routes: Routes = [
  { path: '', loadComponent: () => import('./pages/library/library.component').then((m) => m.LibraryComponent) },
  { path: 'match/:id', loadComponent: () => import('./pages/match/match.component').then((m) => m.MatchComponent) },
  { path: 'insights', loadComponent: () => import('./pages/insights/insights.component').then((m) => m.InsightsComponent) },
  { path: 'valve', loadComponent: () => import('./pages/valve/valve.component').then((m) => m.ValveComponent) },
  { path: '**', redirectTo: '' },
];
