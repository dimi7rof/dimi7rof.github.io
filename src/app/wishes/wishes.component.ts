import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  COMMON_FORTUNES,
  SPECIFIC_FORTUNES,
  WishGender,
  WishStatus,
} from './fortunes';

interface Snowflake {
  left: number;
  delay: number;
  duration: number;
  size: number;
  opacity: number;
}

const SNOWFLAKES: Snowflake[] = Array.from({ length: 26 }, (_, i) => ({
  left: (i * 37 + 11) % 100,
  delay: -((i * 13) % 22),
  duration: 10 + ((i * 7) % 12),
  size: 3 + (i % 4) * 1.4,
  opacity: 0.24 + ((i * 11) % 52) / 100,
}));

/** Festive fortune draw, ported from the standalone NewYearWishes v2.0 page. */
@Component({
  selector: 'app-wishes',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './wishes.component.html',
  styleUrl: './wishes.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WishesComponent {
  readonly genders: readonly { value: WishGender; label: string }[] = [
    { value: 'man', label: 'Мъж' },
    { value: 'woman', label: 'Жена' },
  ];
  readonly statuses: readonly { value: WishStatus; label: string }[] = [
    { value: 'single', label: 'Необвързан/а' },
    { value: 'married', label: 'Женен/Омъжена' },
  ];
  readonly snowflakes = SNOWFLAKES;

  readonly gender = signal<WishGender | null>(null);
  readonly status = signal<WishStatus | null>(null);
  readonly fortune = signal('');
  readonly message = signal('');
  readonly roll = signal(0);

  selectGender(value: WishGender): void {
    this.gender.set(value);
    if (this.status()) this.message.set('');
  }

  selectStatus(value: WishStatus): void {
    this.status.set(value);
    if (this.gender()) this.message.set('');
  }

  generate(): void {
    const gender = this.gender();
    const status = this.status();
    if (!gender || !status) {
      this.message.set('Моля, изберете пол и статус!');
      return;
    }

    this.message.set('');
    const pool = [...COMMON_FORTUNES, ...SPECIFIC_FORTUNES[gender][status]];
    this.fortune.set(pool[Math.floor(Math.random() * pool.length)]);
    this.roll.update((n) => n + 1);
  }
}
