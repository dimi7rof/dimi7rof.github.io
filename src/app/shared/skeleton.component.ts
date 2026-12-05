import { Component, computed, input } from '@angular/core';

@Component({
  selector: 'app-skeleton',
  standalone: true,
  template: `
    <div [class]="'grid skeleton-grid ' + gridClass()">
      @for (item of items(); track item) {
        <div
          class="skeleton-card"
          aria-hidden="true"
          [style.height.px]="height()"
        >
          <span class="skeleton-loader">
            <i></i><i></i><i></i><i></i>
          </span>
          <span class="skeleton-lines">
            <i></i><i></i>
          </span>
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
        gap: 11px;
        height: var(--skeleton-height, 100px);
        overflow: hidden;
        isolation: isolate;
        border: 1px solid rgba(38, 56, 74, 0.85);
        border-radius: var(--radius, 14px);
        background:
          radial-gradient(
            120% 130% at 10% 0%,
            rgba(54, 197, 216, 0.11),
            transparent 52%
          ),
          linear-gradient(150deg, #12202e, #0f1823 72%);
        box-shadow:
          inset 0 1px 0 rgba(255, 255, 255, 0.04),
          0 16px 36px -30px rgba(54, 197, 216, 0.55);
        animation: skeleton-frame 3.2s ease-in-out infinite;
      }

      /* Soft diagonal sheen sweeping across the card. */
      .skeleton-card::before {
        content: '';
        position: absolute;
        top: -20%;
        bottom: -20%;
        left: 0;
        width: 55%;
        background: linear-gradient(
          90deg,
          transparent,
          rgba(151, 216, 255, 0.09) 42%,
          rgba(54, 197, 216, 0.18) 50%,
          rgba(151, 216, 255, 0.09) 58%,
          transparent
        );
        transform: translateX(-170%) skewX(-18deg);
        animation: skeleton-sheen 2.8s ease-in-out infinite;
      }

      /* Ambient glow that gives the card a gentle breathing effect. */
      .skeleton-card::after {
        content: '';
        position: absolute;
        top: -45px;
        right: -35px;
        width: 120px;
        height: 120px;
        border-radius: 50%;
        background: radial-gradient(
          circle,
          rgba(85, 152, 245, 0.28),
          rgba(167, 139, 250, 0.12) 45%,
          transparent 70%
        );
        animation: skeleton-breathe 3.6s ease-in-out infinite;
      }

      .skeleton-loader,
      .skeleton-lines {
        position: relative;
        z-index: 1;
      }

      .skeleton-loader {
        display: flex;
        align-items: center;
        gap: 5px;
        height: 28px;
        filter: drop-shadow(0 0 9px rgba(54, 197, 216, 0.28));
      }

      .skeleton-loader::before {
        content: '';
        position: absolute;
        inset: -12px -18px;
        border-radius: 999px;
        background: radial-gradient(
          ellipse,
          rgba(54, 197, 216, 0.16),
          transparent 70%
        );
        animation: skeleton-halo 1.6s ease-in-out infinite;
      }

      .skeleton-loader i {
        position: relative;
        z-index: 1;
        display: block;
        width: 5px;
        height: 100%;
        border-radius: 999px;
        background: linear-gradient(
          180deg,
          rgba(255, 255, 255, 0.65),
          var(--bar, var(--cyan))
        );
        transform-origin: center;
        animation: skeleton-eq 1.05s ease-in-out infinite;
      }

      .skeleton-loader i:nth-child(2) {
        --bar: var(--blue);
        animation-delay: 0.14s;
      }

      .skeleton-loader i:nth-child(3) {
        --bar: var(--purple);
        animation-delay: 0.28s;
      }

      .skeleton-loader i:nth-child(4) {
        --bar: var(--cyan);
        animation-delay: 0.42s;
      }

      .skeleton-lines {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 6px;
        width: 58%;
        max-width: 170px;
      }

      .skeleton-lines i {
        display: block;
        height: 6px;
        width: 100%;
        border-radius: 999px;
        background: linear-gradient(
          90deg,
          rgba(145, 162, 181, 0.08),
          rgba(145, 162, 181, 0.28),
          rgba(145, 162, 181, 0.08)
        );
        background-size: 220% 100%;
        animation: skeleton-line 2.2s linear infinite;
      }

      .skeleton-lines i:last-child {
        width: 64%;
        animation-delay: 0.18s;
      }

      @keyframes skeleton-frame {
        0%,
        100% {
          border-color: rgba(38, 56, 74, 0.85);
          box-shadow:
            inset 0 1px 0 rgba(255, 255, 255, 0.04),
            0 16px 36px -30px rgba(54, 197, 216, 0.45);
        }
        50% {
          border-color: rgba(54, 197, 216, 0.45);
          box-shadow:
            inset 0 1px 0 rgba(255, 255, 255, 0.06),
            0 0 30px -12px rgba(54, 197, 216, 0.6);
        }
      }

      @keyframes skeleton-sheen {
        0% {
          opacity: 0;
          transform: translateX(-170%) skewX(-18deg);
        }
        15% {
          opacity: 1;
        }
        65%,
        100% {
          opacity: 0;
          transform: translateX(330%) skewX(-18deg);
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

      @keyframes skeleton-eq {
        0%,
        100% {
          opacity: 0.42;
          transform: scaleY(0.24);
        }
        45% {
          opacity: 1;
          transform: scaleY(1);
        }
      }

      @keyframes skeleton-line {
        from {
          background-position: 180% 0;
        }
        to {
          background-position: -80% 0;
        }
      }

      @media (prefers-reduced-motion: reduce) {
        .skeleton-card,
        .skeleton-card::before,
        .skeleton-card::after,
        .skeleton-loader::before,
        .skeleton-loader i,
        .skeleton-lines i {
          animation: none;
        }

        .skeleton-card::before {
          display: none;
        }

        .skeleton-loader i {
          opacity: 0.75;
          transform: scaleY(0.6);
        }
      }
    `,
  ],
})
export class SkeletonComponent {
  readonly count = input(6);
  readonly height = input(100);
  /** Global grid class used to match the loaded layout (e.g. kpi-grid, clim-grid). */
  readonly gridClass = input('skeleton-auto');
  readonly items = computed(() =>
    Array.from({ length: Math.max(1, this.count()) }, (_, index) => index),
  );
}
