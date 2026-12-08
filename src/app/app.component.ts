import { Component, HostListener, inject, signal } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { environment } from '../environments/environment';
import { I18nService } from './services/i18n.service';

/** Feature highlights shown in the "about" popup; values are translation keys. */
const FEATURES = [
  { title: 'aboutF1Title', desc: 'aboutF1Desc' },
  { title: 'aboutF2Title', desc: 'aboutF2Desc' },
  { title: 'aboutF3Title', desc: 'aboutF3Desc' },
  { title: 'aboutF4Title', desc: 'aboutF4Desc' },
  { title: 'aboutF5Title', desc: 'aboutF5Desc' },
  { title: 'aboutF6Title', desc: 'aboutF6Desc' },
  { title: 'aboutF7Title', desc: 'aboutF7Desc' },
];

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet],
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

    @if (aboutOpen()) {
      <div class="about-backdrop">
        <section
          class="about-card"
          role="dialog"
          aria-modal="true"
          aria-labelledby="aboutTitle"
        >
          <button
            type="button"
            class="about-close"
            [attr.aria-label]="t('close')"
            (click)="closeAbout()"
          >
            ×
          </button>

          <p class="about-kicker">{{ t('aboutKicker') }} · v{{ version }}</p>
          <h2 id="aboutTitle">{{ t('appTitle') }}</h2>
          <p class="about-intro">{{ t('aboutIntro') }}</p>

          <ul class="about-features">
            @for (feature of features; track feature.title) {
              <li>
                <h3>{{ t(feature.title) }}</h3>
                <p>{{ t(feature.desc) }}</p>
              </li>
            }
          </ul>

          <div class="about-section">
            <h3 class="about-section-title">{{ t('aboutHowTitle') }}</h3>
            <p class="about-data">{{ t('aboutData') }}</p>
            <p class="about-flow">{{ t('aboutFlow') }}</p>
          </div>

          <div class="about-section">
            <h3 class="about-section-title">{{ t('aboutStackTitle') }}</h3>
            <div class="about-stack">
              @for (item of stack; track item) {
                <span>{{ item }}</span>
              }
            </div>
          </div>
        </section>
      </div>
    }
  `,
  styles: ``,
})
export class AppComponent {
  title = 'web-app';
  readonly version = environment.version;
  readonly features = FEATURES;
  readonly stack = [
    'Angular 22',
    'TypeScript',
    'Chart.js',
    'Google Sheets',
    'Google Apps Script',
    'GitHub Pages',
  ];
  readonly aboutOpen = signal(false);

  private readonly i18n = inject(I18nService);
  t = (key: string) => this.i18n.t(key);

  @HostListener('document:keydown.escape')
  closeAbout(): void {
    this.aboutOpen.set(false);
  }
}
