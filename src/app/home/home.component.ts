import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { I18nService } from '../services/i18n.service';
import { VisitTrackerService } from '../services/visit-tracker.service';

/** Landing hub that links to every app living on the site. */
@Component({
  selector: 'app-home',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './home.component.html',
  styleUrl: './home.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HomeComponent {
  private readonly tracker = inject(VisitTrackerService);
  readonly i18n = inject(I18nService);

  constructor() {
    this.tracker.track('home');
  }

  t(key: string): string {
    return this.i18n.t(key);
  }
}
