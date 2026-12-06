import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  Injector,
  OnInit,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import { ClimateComponent } from '../climate/climate.component';
import { I18nService } from '../services/i18n.service';
import { VisitTrackerService } from '../services/visit-tracker.service';
import { DashboardStore, DashboardView } from './dashboard.store';
import { SeasonTabComponent } from './season-tab.component';
import { CompareTabComponent } from './compare-tab.component';
import { HistoryTabComponent } from './history-tab.component';
import { Lang } from '../translations';

/** Minimum accumulated scroll (px) before the toolbar reacts, so tiny nudges are ignored. */
const SCROLL_DEADZONE_PX = 24;
/** Minimum downward scroll (px) after the bar sticks before it hides. */
const HIDE_TABS_AFTER_DOWN_SCROLL = 96;
/** Minimum upward scroll (px) before the hidden sticky toolbar is shown again. */
const SHOW_TABS_AFTER_UP_SCROLL = 48;

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [
    ClimateComponent,
    SeasonTabComponent,
    CompareTabComponent,
    HistoryTabComponent,
  ],
  providers: [DashboardStore],
  templateUrl: './dashboard.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardComponent implements OnInit {
  private readonly tracker = inject(VisitTrackerService);
  readonly i18n = inject(I18nService);
  readonly store = inject(DashboardStore);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);

  readonly tabs: { view: DashboardView; label: string }[] = [
    { view: 'climate', label: 'tabClimate' },
    { view: 'season', label: 'tabSeason' },
    { view: 'compare', label: 'tabCompare' },
    { view: 'history', label: 'tabHistory' },
  ];

  readonly view = signal<DashboardView>('climate');
  readonly tabsVisible = signal(true);

  private readonly toolbarAnchor =
    viewChild<ElementRef<HTMLElement>>('toolbarAnchor');
  readonly climate = viewChild(ClimateComponent);

  private lastScrollY = 0;
  private upScroll = 0;
  private downScroll = 0;
  private toolbarTop = 0;
  private toolbarTopMeasured = false;
  private readonly autoHideToolbar = window.matchMedia(
    '(orientation: portrait) and (max-width: 600px), ' +
      '(orientation: landscape) and (max-height: 600px) and (pointer: coarse)',
  );

  constructor() {
    // Keep the store's recommendation in sync with the live climate sensor.
    effect(() => {
      const climate = this.climate();
      this.store.setLiveOutdoor(climate?.currentOutdoor() ?? null);
    });
  }

  readonly connection = computed<'ok' | 'stale' | 'loading' | 'error'>(() => {
    const climate = this.climate();
    if (
      this.store.seasonError() ||
      this.store.overviewError() ||
      climate?.error()
    ) {
      return 'error';
    }
    if (
      this.store.seasonLoading() ||
      this.store.overviewLoading() ||
      climate?.loading()
    ) {
      return 'loading';
    }
    const last = Math.max(
      this.store.lastSuccessAt(),
      climate?.lastSuccessAt() ?? 0,
    );
    if (!last) return 'loading';
    return this.store.now() - last > 10 * 60_000 ? 'stale' : 'ok';
  });

  readonly connectionLabel = computed(
    () =>
      ({
        ok: this.store.t('connected'),
        loading: this.store.t('connecting'),
        stale: this.store.t('staleData'),
        error: this.store.t('disconnected'),
      })[this.connection()],
  );

  readonly refreshing = computed(() => {
    if (this.view() === 'climate') return !!this.climate()?.refreshing();
    if (this.view() === 'compare') {
      return this.store.overviewLoading() || this.store.normalizedLoading();
    }
    return this.store.seasonLoading();
  });

  t = (key: string) => this.store.t(key);

  ngOnInit(): void {
    document.title = this.t('appTitle');
    this.lastScrollY = window.scrollY;
    this.tracker.track('dashboard');
  }

  refresh(): void {
    if (this.view() === 'climate') {
      this.climate()?.refresh();
      return;
    }
    this.store.refresh(this.view() as Exclude<DashboardView, 'climate'>);
  }

  switchView(view: DashboardView): void {
    this.view.set(view);
    if (view === 'climate') {
      afterNextRender(() => this.climate()?.redraw(), {
        injector: this.injector,
      });
    }
  }

  onSeasonChange(event: Event): void {
    this.store.onSeasonChange(event);
  }

  onLangChange(event: Event): void {
    this.i18n.set((event.target as HTMLSelectElement).value as Lang);
  }

  onTabKeydown(event: KeyboardEvent, index: number): void {
    const keys = ['ArrowRight', 'ArrowLeft', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    let next = index;
    if (event.key === 'ArrowRight') next = (index + 1) % this.tabs.length;
    if (event.key === 'ArrowLeft') {
      next = (index - 1 + this.tabs.length) % this.tabs.length;
    }
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = this.tabs.length - 1;
    this.switchView(this.tabs[next].view);
    const buttons = (
      event.currentTarget as HTMLElement
    ).parentElement?.querySelectorAll<HTMLButtonElement>('.tab');
    buttons?.[next]?.focus();
  }

  @HostListener('window:scroll')
  onWindowScroll(): void {
    if (!this.autoHideToolbar.matches) return;

    const scrollY = Math.max(0, window.scrollY);
    const delta = scrollY - this.lastScrollY;
    if (Math.abs(delta) < SCROLL_DEADZONE_PX) return;

    this.lastScrollY = scrollY;

    // Keep the bar visible while it still occupies its natural position in the page.
    if (scrollY <= this.getToolbarTop()) {
      this.upScroll = 0;
      this.downScroll = 0;
      if (!this.tabsVisible()) this.tabsVisible.set(true);
      return;
    }

    if (delta > 0) {
      this.upScroll = 0;
      if (!this.tabsVisible()) {
        this.downScroll = 0;
        return;
      }

      this.downScroll += delta;
      if (this.downScroll >= HIDE_TABS_AFTER_DOWN_SCROLL) {
        this.downScroll = 0;
        this.tabsVisible.set(false);
      }
      return;
    }

    this.downScroll = 0;
    this.upScroll -= delta;
    if (!this.tabsVisible() && this.upScroll >= SHOW_TABS_AFTER_UP_SCROLL) {
      this.upScroll = 0;
      this.tabsVisible.set(true);
    }
  }

  private getToolbarTop(): number {
    if (this.toolbarTopMeasured) return this.toolbarTop;

    const anchor = this.toolbarAnchor()?.nativeElement;
    if (!anchor) return Number.POSITIVE_INFINITY;

    // The anchor sits in normal flow just before the sticky bar, so its document
    // position stays the toolbar's original position even while the bar is stuck.
    this.toolbarTop = anchor.getBoundingClientRect().top + window.scrollY;
    this.toolbarTopMeasured = true;
    return this.toolbarTop;
  }

  @HostListener('window:resize')
  onWindowResize(): void {
    this.toolbarTopMeasured = false;
    this.upScroll = 0;
    this.downScroll = 0;
    if (!this.autoHideToolbar.matches && !this.tabsVisible()) {
      this.tabsVisible.set(true);
    }
  }

  showTabs(): void {
    this.upScroll = 0;
    this.downScroll = 0;
    this.tabsVisible.set(true);
  }

  scrollToTop(): void {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  navigateTo(url: string): void {
    this.router.navigateByUrl(url);
  }
}
