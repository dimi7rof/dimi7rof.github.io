import { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: '',
    loadComponent: () =>
      import('./home/home.component').then((m) => m.HomeComponent),
  },
  {
    path: 'dashboard',
    loadComponent: () =>
      import('./dashboard/dashboard.component').then(
        (m) => m.DashboardComponent,
      ),
  },
  {
    path: 'wishes',
    loadComponent: () =>
      import('./wishes/wishes.component').then((m) => m.WishesComponent),
  },
  {
    path: 'cv-green',
    loadComponent: () =>
      import('./cv-green/cv.component').then((m) => m.CVComponent),
  },
  {
    path: 'cv-blue',
    loadComponent: () =>
      import('./cv-blue/cv-blue.component').then((m) => m.CVBlueComponent),
  },
  {
    path: 'links',
    loadComponent: () =>
      import('./cv-green/hidden/links.component/links.component').then(
        (m) => m.LinksComponent,
      ),
  },
  {
    path: 'sudoku',
    loadComponent: () =>
      import('./cv-green/hidden/sudoku/sudoku.component').then(
        (m) => m.SudokuComponent,
      ),
  },
  {
    path: 'tetris',
    loadComponent: () =>
      import('./cv-green/hidden/tetris/tetris.component').then(
        (m) => m.TetrisComponent,
      ),
  },
  {
    path: 'rubiks',
    loadComponent: () =>
      import('./cv-green/hidden/rubiks/rubiks.component').then(
        (m) => m.RubiksComponent,
      ),
  },
  {
    path: 'visitors',
    loadComponent: () =>
      import('./dashboard/visitors/visitors.component').then(
        (m) => m.VisitorsPageComponent,
      ),
  },
  { path: '**', redirectTo: '/' },
];
