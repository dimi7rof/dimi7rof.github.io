import { Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { environment } from '../environments/environment';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet],
  template: `
    <router-outlet></router-outlet>
    <span class="build-tag">
      {{ version }}
    </span>
  `,
  styles: ``,
})
export class AppComponent {
  title = 'web-app';
  readonly version = environment.version;
}
