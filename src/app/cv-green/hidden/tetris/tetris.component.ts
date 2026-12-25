import { CommonModule } from '@angular/common';
import {
  Component,
  DestroyRef,
  ElementRef,
  inject,
  NgZone,
  OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import { readStoredNumber, writeStoredNumber } from '../../../shared/storage';
import {
  COLS,
  GameState,
  HIDDEN_ROWS,
  Phase,
  ROWS,
  Tetromino,
  VISIBLE_ROWS,
  createGame,
  ghostY,
  gravityMsPerRow,
  hardDrop,
  hold as holdPiece,
  move,
  pieceCells,
  rotate,
  softDrop,
  tick,
  togglePause,
} from './tetris.engine';

const DAS_MS = 170;
const ARR_MS = 50;
const FIXED_STEP_MS = 1000 / 60;
const MAX_STEPS_PER_FRAME = 5;
const BEST_KEY = 'tetrisHighScore';
const LINES_KEY = 'tetrisLines';
const GAMES_KEY = 'tetrisGames';

const COLORS: Record<Tetromino, string> = {
  I: '#22d3ee',
  O: '#facc15',
  T: '#c084fc',
  S: '#4ade80',
  Z: '#fb7185',
  J: '#60a5fa',
  L: '#fb923c',
};

const PREVIEW_ROWS: Record<Tetromino, string[]> = {
  I: ['IIII'],
  O: ['OO', 'OO'],
  T: ['.T.', 'TTT'],
  S: ['.SS', 'SS.'],
  Z: ['ZZ.', '.ZZ'],
  J: ['J..', 'JJJ'],
  L: ['..L', 'LLL'],
};

const PREVIEW_CHARS = Object.fromEntries(
  Object.entries(PREVIEW_ROWS).map(([type, rows]) => [
    type,
    rows.map((row) => [...row]),
  ]),
) as Record<Tetromino, string[][]>;

@Component({
  selector: 'tetris',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './tetris.component.html',
  styleUrls: ['./tetris.component.css'],
})
export class TetrisComponent implements OnInit {
  private readonly boardCanvas =
    viewChild.required<ElementRef<HTMLCanvasElement>>('board');

  private readonly zone = inject(NgZone);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  private state: GameState = createGame();
  private raf = 0;
  private lastFrame = 0;
  private accumulator = 0;
  private dpr = 1;
  private resizeObserver?: ResizeObserver;

  private heldDir: -1 | 0 | 1 = 0;
  private dasMs = 0;
  private arrMs = 0;
  private softDropping = false;
  private softMs = 0;

  private bankedLines = 0;
  private recordBeforeGame = 0;
  private touchStart: { x: number; y: number } | null = null;

  readonly score = signal(0);
  readonly lines = signal(0);
  readonly level = signal(1);
  readonly phase = signal<Phase>('playing');
  readonly nextPieces = signal<Tetromino[]>([]);
  readonly holdType = signal<Tetromino | null>(null);
  readonly highScore = signal(0);
  readonly lifetimeLines = signal(0);
  readonly games = signal(0);
  readonly newHighScore = signal(false);

  ngOnInit(): void {
    const storedHigh = readStoredNumber(BEST_KEY) ?? 0;
    this.highScore.set(storedHigh);
    this.recordBeforeGame = storedHigh;
    this.lifetimeLines.set(readStoredNumber(LINES_KEY) ?? 0);
    this.games.set(readStoredNumber(GAMES_KEY) ?? 0);

    this.state = createGame();
    this.syncSignals();
    this.countGame();

    const canvas = this.boardCanvas().nativeElement;
    this.resizeCanvas();
    this.resizeObserver = new ResizeObserver(() => {
      this.resizeCanvas();
      this.draw();
    });
    this.resizeObserver.observe(canvas);

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onWindowBlur);
    document.addEventListener('visibilitychange', this.onVisibilityChange);

    this.startLoop();

    this.destroyRef.onDestroy(() => this.cleanup());
  }

  // --- rendering -------------------------------------------------------

  private startLoop(): void {
    this.zone.runOutsideAngular(() => {
      const frame = (now: number) => {
        if (this.lastFrame === 0) this.lastFrame = now;
        const delta = Math.min(250, now - this.lastFrame);
        this.lastFrame = now;
        this.accumulator += delta;

        let steps = 0;
        while (
          this.accumulator >= FIXED_STEP_MS &&
          steps < MAX_STEPS_PER_FRAME
        ) {
          this.advance(FIXED_STEP_MS);
          this.accumulator -= FIXED_STEP_MS;
          steps++;
        }
        if (steps === MAX_STEPS_PER_FRAME) this.accumulator = 0;

        this.draw();
        this.raf = requestAnimationFrame(frame);
      };
      this.raf = requestAnimationFrame(frame);
    });
  }

  private advance(dt: number): void {
    const before = this.state;
    this.state = tick(this.state, dt);
    if (this.state.phase === 'playing') this.updateAutoRepeat(dt);
    if (this.state !== before) this.syncSignals();
  }

  private updateAutoRepeat(dt: number): void {
    if (this.heldDir !== 0) {
      const previous = this.dasMs;
      this.dasMs += dt;
      if (previous < DAS_MS && this.dasMs >= DAS_MS) {
        this.state = move(this.state, this.heldDir);
        this.arrMs = ARR_MS;
      } else if (this.dasMs >= DAS_MS) {
        this.arrMs += dt;
        let guard = 0;
        while (this.arrMs >= ARR_MS && guard++ < 10) {
          this.arrMs -= ARR_MS;
          this.state = move(this.state, this.heldDir);
        }
      }
    }

    if (this.softDropping) {
      const interval = Math.max(16, gravityMsPerRow(this.state.level) / 20);
      this.softMs += dt;
      let guard = 0;
      while (this.softMs >= interval && guard++ < 20) {
        this.softMs -= interval;
        this.state = softDrop(this.state);
      }
    }
  }

  private resizeCanvas(): void {
    const canvas = this.boardCanvas().nativeElement;
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(rect.width * dpr));
    const height = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    this.dpr = dpr;
  }

  private draw(): void {
    const canvas = this.boardCanvas().nativeElement;
    const context = canvas.getContext('2d');
    if (!context) return;

    const dpr = this.dpr || 1;
    const width = canvas.width / dpr;
    const height = canvas.height / dpr;
    if (width <= 0 || height <= 0) return;

    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);

    const cell = Math.min(width / COLS, height / VISIBLE_ROWS);
    const boardWidth = cell * COLS;
    const boardHeight = cell * VISIBLE_ROWS;
    const originX = (width - boardWidth) / 2;
    const originY = (height - boardHeight) / 2;

    context.fillStyle = '#0b101c';
    context.fillRect(originX, originY, boardWidth, boardHeight);

    context.strokeStyle = 'rgba(120, 170, 255, 0.08)';
    context.lineWidth = 1;
    for (let col = 1; col < COLS; col++) {
      const x = Math.round(originX + col * cell) + 0.5;
      context.beginPath();
      context.moveTo(x, originY);
      context.lineTo(x, originY + boardHeight);
      context.stroke();
    }
    for (let row = 1; row < VISIBLE_ROWS; row++) {
      const y = Math.round(originY + row * cell) + 0.5;
      context.beginPath();
      context.moveTo(originX, y);
      context.lineTo(originX + boardWidth, y);
      context.stroke();
    }

    const state = this.state;
    for (let row = HIDDEN_ROWS; row < ROWS; row++) {
      for (let col = 0; col < COLS; col++) {
        const type = state.board[row][col];
        if (!type) continue;
        this.drawCell(
          context,
          originX + col * cell,
          originY + (row - HIDDEN_ROWS) * cell,
          cell,
          COLORS[type],
          1,
        );
      }
    }

    const active = state.active;
    if (active && (state.phase === 'playing' || state.phase === 'paused')) {
      const ghost = ghostY(state);
      this.drawPiece(context, active, ghost, cell, originX, originY, 0.2);
      this.drawPiece(context, active, active.y, cell, originX, originY, 1);
    }
  }

  private drawPiece(
    context: CanvasRenderingContext2D,
    piece: GameState['active'],
    y: number,
    cell: number,
    originX: number,
    originY: number,
    alpha: number,
  ): void {
    if (!piece) return;
    const offsets = pieceCells(piece.type, piece.rotation);
    for (const [x, dy] of offsets) {
      const boardRow = y + dy;
      if (boardRow < HIDDEN_ROWS) continue;
      this.drawCell(
        context,
        originX + (piece.x + x) * cell,
        originY + (boardRow - HIDDEN_ROWS) * cell,
        cell,
        COLORS[piece.type],
        alpha,
      );
    }
  }

  private drawCell(
    context: CanvasRenderingContext2D,
    x: number,
    y: number,
    size: number,
    color: string,
    alpha: number,
  ): void {
    const pad = Math.max(1, size * 0.06);
    const inner = size - pad * 2;
    const radius = Math.max(2, size * 0.16);
    context.save();
    context.globalAlpha = alpha;
    context.fillStyle = color;
    context.beginPath();
    context.roundRect(x + pad, y + pad, inner, inner, radius);
    context.fill();
    if (alpha === 1) {
      context.fillStyle = 'rgba(255, 255, 255, 0.32)';
      context.fillRect(
        x + pad + inner * 0.18,
        y + pad + inner * 0.14,
        inner * 0.64,
        Math.max(1, inner * 0.12),
      );
    }
    context.restore();
  }

  // --- input -----------------------------------------------------------

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (this.state.phase === 'paused') {
        this.goBack();
      } else if (this.state.phase === 'playing') {
        this.togglePauseState();
      }
      return;
    }

    if (
      this.state.phase === 'playing' &&
      (event.key === 'ArrowLeft' ||
        event.key === 'ArrowRight' ||
        event.key === 'ArrowDown' ||
        event.key === 'ArrowUp' ||
        event.key === ' ')
    ) {
      event.preventDefault();
    }

    const key = event.key.toLowerCase();
    if (key === 'p') {
      this.togglePauseState();
      return;
    }
    if (this.state.phase === 'gameover') {
      if (key === 'r' || key === 'enter') this.restart();
      return;
    }
    if (this.state.phase !== 'playing' || event.repeat) return;

    switch (key) {
      case 'arrowleft':
        this.heldDir = -1;
        this.dasMs = 0;
        this.arrMs = 0;
        this.apply(move(this.state, -1));
        break;
      case 'arrowright':
        this.heldDir = 1;
        this.dasMs = 0;
        this.arrMs = 0;
        this.apply(move(this.state, 1));
        break;
      case 'arrowdown':
        this.softDropping = true;
        this.softMs = 0;
        this.apply(softDrop(this.state));
        break;
      case 'arrowup':
      case 'x':
        this.apply(rotate(this.state, 'cw'));
        break;
      case 'z':
      case 'control':
        this.apply(rotate(this.state, 'ccw'));
        break;
      case ' ':
        this.apply(hardDrop(this.state));
        break;
      case 'c':
      case 'shift':
        this.apply(holdPiece(this.state));
        break;
      default:
        break;
    }
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    if (event.key === 'ArrowLeft' && this.heldDir === -1) this.heldDir = 0;
    if (event.key === 'ArrowRight' && this.heldDir === 1) this.heldDir = 0;
    if (event.key === 'ArrowDown') this.softDropping = false;
  };

  private readonly onWindowBlur = (): void => this.pauseIfPlaying();

  private readonly onVisibilityChange = (): void => {
    if (document.hidden) this.pauseIfPlaying();
  };

  onPointerDown(event: PointerEvent): void {
    this.touchStart = { x: event.clientX, y: event.clientY };
  }

  onPointerUp(event: PointerEvent): void {
    const start = this.touchStart;
    this.touchStart = null;
    if (!start || this.state.phase !== 'playing') return;

    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);

    if (absX < 24 && absY < 24) {
      this.apply(rotate(this.state, 'cw'));
      return;
    }
    if (absX > absY) {
      const steps = Math.min(5, Math.max(1, Math.round(absX / 28)));
      for (let i = 0; i < steps; i++) {
        this.apply(move(this.state, dx > 0 ? 1 : -1));
      }
      return;
    }
    if (dy > 0) {
      this.apply(softDrop(this.state));
      this.apply(softDrop(this.state));
    } else {
      this.apply(hardDrop(this.state));
    }
  }

  onPointerCancel(): void {
    this.touchStart = null;
  }

  moveLeft(): void {
    this.apply(move(this.state, -1));
  }

  moveRight(): void {
    this.apply(move(this.state, 1));
  }

  rotateCw(): void {
    this.apply(rotate(this.state, 'cw'));
  }

  dropSoft(): void {
    this.apply(softDrop(this.state));
  }

  dropHard(): void {
    this.apply(hardDrop(this.state));
  }

  swapHold(): void {
    this.apply(holdPiece(this.state));
  }

  // --- state helpers ---------------------------------------------------

  private apply(next: GameState): void {
    if (next === this.state) return;
    this.state = next;
    this.syncSignals();
  }

  private syncSignals(): void {
    const state = this.state;
    this.score.set(state.score);
    this.lines.set(state.lines);
    this.level.set(state.level);
    this.phase.set(state.phase);
    this.holdType.set(state.hold);

    const next = state.queue.slice(0, 5);
    if (this.nextPieces().join('|') !== next.join('|')) {
      this.nextPieces.set(next);
    }

    if (state.lines > this.bankedLines) {
      const gained = state.lines - this.bankedLines;
      this.bankedLines = state.lines;
      const lifetime = this.lifetimeLines() + gained;
      this.lifetimeLines.set(lifetime);
      writeStoredNumber(LINES_KEY, lifetime);
    }

    if (state.score > this.highScore()) {
      this.highScore.set(state.score);
      writeStoredNumber(BEST_KEY, state.score);
    }
    if (state.score > this.recordBeforeGame) {
      this.newHighScore.set(true);
    }
  }

  private countGame(): void {
    const games = this.games() + 1;
    this.games.set(games);
    writeStoredNumber(GAMES_KEY, games);
  }

  private pauseIfPlaying(): void {
    if (this.state.phase !== 'playing') return;
    this.state = togglePause(this.state);
    this.resetInputs();
    this.syncSignals();
  }

  togglePauseState(): void {
    if (this.state.phase !== 'playing' && this.state.phase !== 'paused') return;
    this.state = togglePause(this.state);
    this.resetInputs();
    this.syncSignals();
    this.draw();
  }

  private resetInputs(): void {
    this.heldDir = 0;
    this.dasMs = 0;
    this.arrMs = 0;
    this.softDropping = false;
    this.softMs = 0;
  }

  restart(): void {
    this.state = createGame();
    this.bankedLines = 0;
    this.recordBeforeGame = this.highScore();
    this.newHighScore.set(false);
    this.resetInputs();
    this.syncSignals();
    this.countGame();
    this.draw();
  }

  goBack(): void {
    void this.router.navigate(['/cv-green']);
  }

  preview(type: Tetromino): string[][] {
    return PREVIEW_CHARS[type];
  }

  private cleanup(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.resizeObserver?.disconnect();
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onWindowBlur);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
  }
}
