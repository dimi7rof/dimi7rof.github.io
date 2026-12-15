import {
  ChangeDetectionStrategy,
  Component,
  input,
  output,
} from '@angular/core';

/** Eye toggle matching the climate charts' hide/show button. */
@Component({
  selector: 'app-chart-visibility-button',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button
      type="button"
      class="chart-btn icon-btn"
      (click)="toggled.emit()"
      [title]="isHidden() ? showLabel() : hideLabel()"
      [attr.aria-label]="isHidden() ? showLabel() : hideLabel()"
      [attr.aria-pressed]="isHidden()"
    >
      @if (isHidden()) {
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          width="16"
          height="16"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
          <circle cx="12" cy="12" r="3" />
          <path d="M4 4l16 16" />
        </svg>
      } @else {
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          width="16"
          height="16"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      }
    </button>
  `,
})
export class ChartVisibilityButtonComponent {
  readonly isHidden = input.required<boolean>();
  readonly showLabel = input.required<string>();
  readonly hideLabel = input.required<string>();
  readonly toggled = output<void>();
}
