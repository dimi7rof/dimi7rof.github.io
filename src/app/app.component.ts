import { Component, signal } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { environment } from '../environments/environment';
import { AboutComponent } from './shared/about.component';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, AboutComponent],
  template: `
    <router-outlet></router-outlet>

    <button
      type="button"
      class="build-tag"
      [attr.aria-expanded]="aboutOpen()"
      [attr.aria-label]="'v' + version"
      (click)="aboutOpen.set(true)"
    >
      {{ version }}
    </button>

    <app-about
      [open]="aboutOpen()"
      [version]="version"
      (closed)="aboutOpen.set(false)"
    />
  `,
  styles: ``,
})
export class AppComponent {
  title = 'web-app';
  readonly version = environment.version;
  readonly aboutOpen = signal(false);
}
