import { Routes } from '@angular/router';

export const routes: Routes = [
  { path: '', loadComponent: () => import('./pages/library').then((m) => m.LibraryPage) },
  { path: 'match/:id', loadComponent: () => import('./pages/match').then((m) => m.MatchPage) },
  { path: 'insights', loadComponent: () => import('./pages/insights').then((m) => m.InsightsPage) },
  { path: '**', redirectTo: '' },
];
