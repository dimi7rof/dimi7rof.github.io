import { Component, computed, input } from '@angular/core';

let nextSkeletonId = 0;

@Component({
  selector: 'app-skeleton',
  standalone: true,
  template: `
    <div [class]="'grid skeleton-grid ' + gridClass()">
      @for (item of items(); track item) {
        <div
          class="skeleton-card"
          [class.skeleton-tall]="tall()"
          aria-hidden="true"
          [style.height.px]="height()"
          [style.--i]="item"
        >
          @if (tall()) {
            <span class="skeleton-chart">
              <span class="chart-head">
                <span class="chart-heading"><i></i><i></i></span>
                <span class="chart-legend"><i></i><i></i></span>
              </span>
              <span class="chart-plot">
                <svg
                  class="chart-wave"
                  viewBox="0 0 1200 200"
                  preserveAspectRatio="none"
                >
                  <defs>
                    <linearGradient
                      [attr.id]="'sk-area-' + uid + '-' + item"
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="1"
                    >
                      <stop
                        offset="0%"
                        stop-color="#36c5d8"
                        stop-opacity="0.32"
                      />
                      <stop
                        offset="100%"
                        stop-color="#5598f5"
                        stop-opacity="0"
                      />
                    </linearGradient>
                    <linearGradient
                      [attr.id]="'sk-line-' + uid + '-' + item"
                      x1="0"
                      y1="0"
                      x2="1"
                      y2="0"
                    >
                      <stop offset="0%" stop-color="#36c5d8" />
                      <stop offset="55%" stop-color="#5598f5" />
                      <stop offset="100%" stop-color="#a78bfa" />
                    </linearGradient>
                  </defs>
                  <path
                    [attr.fill]="'url(#sk-area-' + uid + '-' + item + ')'"
                    d="M0 122 C75 102 108 54 192 68 C264 80 302 136 392 126 C472 117 522 84 600 122 C675 102 708 54 792 68 C864 80 902 136 992 126 C1072 117 1122 84 1200 122 L1200 200 L0 200 Z"
                  />
                  <path
                    class="chart-wave-line"
                    [attr.stroke]="'url(#sk-line-' + uid + '-' + item + ')'"
                    vector-effect="non-scaling-stroke"
                    d="M0 122 C75 102 108 54 192 68 C264 80 302 136 392 126 C472 117 522 84 600 122 C675 102 708 54 792 68 C864 80 902 136 992 126 C1072 117 1122 84 1200 122"
                  />
                </svg>
              </span>
              <span class="chart-axis">
                @for (tick of ticks; track tick) {
                  <i></i>
                }
              </span>
            </span>
          } @else {
            <span class="skeleton-loader">
              <i class="skeleton-orbit skeleton-orbit--outer"></i>
              <i class="skeleton-orbit skeleton-orbit--inner"></i>
              <b class="skeleton-core"></b>
            </span>
            <span class="skeleton-lines"><i></i><i></i></span>
          }
        </div>
      }
    </div>
  `,
  styles: [
    `
      :host {
        display: block;
      }

      .skeleton-card {
        position: relative;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 14px;
        height: var(--skeleton-height, 100px);
        padding: 14px;
        overflow: hidden;
        isolation: isolate;
        border: 1px solid rgba(38, 56, 74, 0.9);
        border-radius: var(--radius, 14px);
        background:
          radial-gradient(
            120% 140% at 12% -10%,
            rgba(54, 197, 216, 0.14),
            transparent 55%
          ),
          radial-gradient(
            95% 130% at 100% 112%,
            rgba(167, 139, 250, 0.1),
            transparent 58%
          ),
          linear-gradient(155deg, #132232, #0e1722 72%);
        box-shadow:
          inset 0 1px 0 rgba(255, 255, 255, 0.05),
          0 18px 40px -32px rgba(54, 197, 216, 0.6);
      }

      /* Soft diagonal sheen sweeping across the card. */
      .skeleton-card::before {
        content: '';
        position: absolute;
        top: -30%;
        bottom: -30%;
        left: 0;
        width: 45%;
        background: linear-gradient(
          90deg,
          transparent,
          rgba(151, 216, 255, 0.06) 35%,
          rgba(151, 216, 255, 0.16) 50%,
          rgba(54, 197, 216, 0.1) 62%,
          transparent
        );
        transform: translateX(-180%) skewX(-20deg);
        animation: skeleton-sheen 3.2s ease-in-out infinite;
        animation-delay: calc(var(--i, 0) * -0.4s);
        pointer-events: none;
      }

      /* Ambient glow that gives the card a gentle breathing effect. */
      .skeleton-card::after {
        content: '';
        position: absolute;
        top: -55px;
        right: -45px;
        width: 150px;
        height: 150px;
        border-radius: 50%;
        background: radial-gradient(
          circle,
          rgba(85, 152, 245, 0.26),
          rgba(167, 139, 250, 0.12) 45%,
          transparent 70%
        );
        animation: skeleton-breathe 4.2s ease-in-out infinite;
        animation-delay: calc(var(--i, 0) * -0.5s);
        pointer-events: none;
      }

      .skeleton-loader,
      .skeleton-lines,
      .skeleton-chart {
        position: relative;
        z-index: 1;
      }

      /* Compact loader: glowing core with two counter-rotating orbits. */
      .skeleton-loader {
        position: relative;
        display: grid;
        place-items: center;
        flex: none;
        width: 46px;
        height: 46px;
      }

      .skeleton-loader::before {
        content: '';
        position: absolute;
        inset: -12px;
        border-radius: 50%;
        background: radial-gradient(
          circle,
          rgba(54, 197, 216, 0.2),
          rgba(85, 152, 245, 0.08) 50%,
          transparent 72%
        );
        animation: skeleton-halo 2.2s ease-in-out infinite;
        animation-delay: calc(var(--i, 0) * -0.3s);
      }

      .skeleton-orbit {
        position: absolute;
        display: block;
        border-radius: 50%;
      }

      .skeleton-orbit--outer {
        inset: 0;
        border: 1.5px solid rgba(145, 162, 181, 0.14);
        animation: skeleton-spin 2.8s linear infinite;
      }

      .skeleton-orbit--outer::before {
        content: '';
        position: absolute;
        inset: -1.5px;
        border-radius: 50%;
        border: 1.5px solid transparent;
        border-top-color: var(--blue, #5598f5);
        border-right-color: rgba(85, 152, 245, 0.35);
        filter: drop-shadow(0 0 5px rgba(85, 152, 245, 0.65));
      }

      .skeleton-orbit--outer::after {
        content: '';
        position: absolute;
        top: -3px;
        left: 50%;
        width: 5px;
        height: 5px;
        margin-left: -2.5px;
        border-radius: 50%;
        background: #d7efff;
        box-shadow: 0 0 9px 2px rgba(125, 211, 252, 0.75);
      }

      .skeleton-orbit--inner {
        inset: 8px;
        border: 1.5px solid rgba(145, 162, 181, 0.12);
        animation: skeleton-spin 1.9s linear infinite reverse;
      }

      .skeleton-orbit--inner::before {
        content: '';
        position: absolute;
        inset: -1.5px;
        border-radius: 50%;
        border: 1.5px solid transparent;
        border-top-color: var(--cyan, #36c5d8);
        border-left-color: rgba(167, 139, 250, 0.55);
        filter: drop-shadow(0 0 5px rgba(54, 197, 216, 0.65));
      }

      .skeleton-core {
        width: 10px;
        height: 10px;
        border-radius: 50%;
        background: radial-gradient(
          circle at 35% 30%,
          #ffffff,
          var(--cyan, #36c5d8) 55%,
          #1b93a5
        );
        box-shadow:
          0 0 16px rgba(54, 197, 216, 0.85),
          0 0 4px rgba(255, 255, 255, 0.6);
        animation: skeleton-core 2.2s ease-in-out infinite;
        animation-delay: calc(var(--i, 0) * -0.3s);
      }

      .skeleton-lines {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 6px;
        width: 60%;
        max-width: 170px;
      }

      .skeleton-lines i,
      .chart-heading i,
      .chart-legend i {
        position: relative;
        display: block;
        overflow: hidden;
        border-radius: 999px;
        background: linear-gradient(
          90deg,
          rgba(145, 162, 181, 0.08),
          rgba(145, 162, 181, 0.24),
          rgba(145, 162, 181, 0.08)
        );
      }

      .skeleton-lines i {
        width: 100%;
        height: 6px;
      }

      .skeleton-lines i::after,
      .chart-heading i::after,
      .chart-legend i::after {
        content: '';
        position: absolute;
        inset: 0;
        background: linear-gradient(
          90deg,
          transparent,
          rgba(191, 219, 254, 0.28),
          transparent
        );
        transform: translateX(-100%);
        animation: skeleton-line 2.4s linear infinite;
        animation-delay: calc(var(--i, 0) * -0.4s);
      }

      .skeleton-lines i:last-child {
        width: 64%;
      }

      .skeleton-lines i:last-child::after {
        animation-delay: calc(var(--i, 0) * -0.4s + 0.18s);
      }

      /* Chart-sized placeholders get a live area chart instead of a tiny loader. */
      .skeleton-tall {
        align-items: stretch;
        justify-content: flex-start;
        padding: 16px 18px 14px;
      }

      .skeleton-chart {
        display: flex;
        flex-direction: column;
        gap: 12px;
        width: 100%;
        height: 100%;
        min-height: 0;
      }

      .chart-head {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 12px;
        flex: none;
      }

      .chart-heading {
        display: flex;
        flex-direction: column;
        gap: 7px;
        flex: 1;
        min-width: 0;
      }

      .chart-heading i:first-child {
        width: 34%;
        max-width: 150px;
        height: 9px;
      }

      .chart-heading i:last-child {
        width: 22%;
        max-width: 96px;
        height: 6px;
      }

      .chart-legend {
        display: flex;
        align-items: center;
        gap: 6px;
        flex: none;
      }

      .chart-legend i {
        width: 34px;
        height: 7px;
      }

      .chart-legend i:last-child {
        width: 22px;
      }

      .chart-plot {
        position: relative;
        flex: 1;
        min-height: 0;
        overflow: hidden;
        border-radius: 8px;
        background-image:
          linear-gradient(rgba(145, 162, 181, 0.08) 1px, transparent 1px),
          linear-gradient(90deg, rgba(145, 162, 181, 0.05) 1px, transparent 1px);
        background-size:
          100% 25%,
          12.5% 100%;
      }

      .chart-plot::after {
        content: '';
        position: absolute;
        inset: 0;
        background: linear-gradient(
          100deg,
          transparent 35%,
          rgba(151, 216, 255, 0.08) 48%,
          rgba(54, 197, 216, 0.12) 50%,
          rgba(151, 216, 255, 0.08) 52%,
          transparent 65%
        );
        transform: translateX(-100%);
        animation: skeleton-line 3.4s ease-in-out infinite;
        animation-delay: calc(var(--i, 0) * -0.4s);
        pointer-events: none;
      }

      .chart-wave {
        position: absolute;
        inset: 0 auto 0 0;
        width: 200%;
        height: 100%;
        animation: skeleton-wave 8s linear infinite;
        animation-delay: calc(var(--i, 0) * -1s);
        will-change: transform;
      }

      .chart-wave-line {
        fill: none;
        stroke-width: 2.5;
        stroke-linecap: round;
        stroke-linejoin: round;
        filter: drop-shadow(0 0 6px rgba(54, 197, 216, 0.55));
      }

      .chart-axis {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex: none;
        padding: 0 2px;
      }

      .chart-axis i {
        display: block;
        width: 26px;
        height: 5px;
        border-radius: 999px;
        background: rgba(145, 162, 181, 0.18);
        animation: skeleton-axis 2.6s ease-in-out infinite;
      }

      .chart-axis i:nth-child(2) {
        animation-delay: 0.15s;
      }

      .chart-axis i:nth-child(3) {
        animation-delay: 0.3s;
      }

      .chart-axis i:nth-child(4) {
        animation-delay: 0.45s;
      }

      .chart-axis i:nth-child(5) {
        animation-delay: 0.6s;
      }

      @keyframes skeleton-sheen {
        0% {
          opacity: 0;
          transform: translateX(-180%) skewX(-20deg);
        }
        15% {
          opacity: 1;
        }
        65%,
        100% {
          opacity: 0;
          transform: translateX(340%) skewX(-20deg);
        }
      }

      @keyframes skeleton-breathe {
        0%,
        100% {
          opacity: 0.35;
          transform: scale(0.88);
        }
        50% {
          opacity: 0.8;
          transform: scale(1.12);
        }
      }

      @keyframes skeleton-halo {
        0%,
        100% {
          opacity: 0.35;
          transform: scale(0.9);
        }
        50% {
          opacity: 0.85;
          transform: scale(1.08);
        }
      }

      @keyframes skeleton-spin {
        to {
          transform: rotate(360deg);
        }
      }

      @keyframes skeleton-core {
        0%,
        100% {
          opacity: 0.75;
          transform: scale(0.82);
        }
        50% {
          opacity: 1;
          transform: scale(1.15);
        }
      }

      @keyframes skeleton-line {
        from {
          transform: translateX(-100%);
        }
        to {
          transform: translateX(100%);
        }
      }

      @keyframes skeleton-wave {
        from {
          transform: translateX(0);
        }
        to {
          transform: translateX(-50%);
        }
      }

      @keyframes skeleton-axis {
        0%,
        100% {
          opacity: 0.35;
        }
        50% {
          opacity: 0.9;
        }
      }

      /* Gentle, non-moving fallback for reduced-motion sessions. */
      @keyframes skeleton-calm {
        0%,
        100% {
          opacity: 1;
        }
        50% {
          opacity: 0.55;
        }
      }

      /*
       * Windows can report this preference whenever animation effects are off:
       * the accessibility toggle, Remote Desktop sessions, or some power modes.
       * A fully static skeleton looked like a frozen page, so keep an
       * opacity-only pulse: it shows activity without spatial motion.
       */
      @media (prefers-reduced-motion: reduce) {
        .skeleton-card,
        .skeleton-card::before,
        .skeleton-card::after,
        .skeleton-loader::before,
        .skeleton-orbit,
        .skeleton-core,
        .skeleton-lines i,
        .skeleton-lines i::after,
        .skeleton-chart *,
        .skeleton-chart *::after,
        .chart-plot::after {
          animation: none;
        }

        .skeleton-card {
          animation: skeleton-calm 3.4s ease-in-out infinite;
        }

        .skeleton-card::before,
        .skeleton-lines i::after,
        .chart-heading i::after,
        .chart-legend i::after,
        .chart-plot::after {
          display: none;
        }

        .skeleton-card::after {
          opacity: 0.45;
          transform: scale(1);
        }

        .skeleton-loader::before {
          opacity: 0.5;
          transform: scale(1);
        }

        .skeleton-orbit--outer,
        .skeleton-orbit--inner {
          opacity: 0.7;
        }

        .skeleton-core {
          opacity: 0.85;
          transform: scale(1);
        }

        .skeleton-lines i,
        .chart-heading i,
        .chart-legend i,
        .chart-axis i {
          opacity: 0.65;
        }

        .chart-wave {
          opacity: 0.85;
          transform: translateX(-12%);
        }
      }
    `,
  ],
})
export class SkeletonComponent {
  readonly uid = nextSkeletonId++;
  readonly count = input(6);
  readonly height = input(100);
  /** Global grid class used to match the loaded layout (e.g. kpi-grid, clim-grid). */
  readonly gridClass = input('skeleton-auto');
  readonly items = computed(() =>
    Array.from({ length: Math.max(1, this.count()) }, (_, index) => index),
  );
  readonly tall = computed(() => this.height() >= 180);
  readonly ticks = [0, 1, 2, 3, 4];
}
