import { Component, computed, input } from '@angular/core';

@Component({
  selector: 'app-skeleton',
  standalone: true,
  template: `
    <div class="skeleton-grid">
      @for (item of items(); track item) {
        <div
          class="skeleton-card"
          aria-hidden="true"
          [style.height.px]="height()"
        ></div>
      }
    </div>
  `,
  styles: [
    `
      .skeleton-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
        gap: 10px;
        margin: 4px 0 12px;
      }
      .skeleton-card {
        height: var(--skeleton-height, 100px);
        border: 1px solid var(--border, #26384a);
        border-radius: var(--radius, 14px);
        background: linear-gradient(
          100deg,
          #111b26 20%,
          #1a2a3a 40%,
          #111b26 60%
        );
        background-size: 200% 100%;
        animation: skeleton-shimmer 1.4s ease-in-out infinite;
      }
      @keyframes skeleton-shimmer {
        from {
          background-position: 180% 0;
        }
        to {
          background-position: -40% 0;
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .skeleton-card {
          animation: none;
        }
      }
    `,
  ],
})
export class SkeletonComponent {
  readonly count = input(6);
  readonly height = input(100);
  readonly items = computed(() =>
    Array.from({ length: Math.max(1, this.count()) }, (_, index) => index),
  );
}
