import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { AbLoopService } from '../../audio/loop/ab-loop.service';
import { formatTime } from '../../../components/player-bar/format-time';

/** Boutons A / B / Boucle (F16) avec annonce aria-live. */
@Component({
  selector: 'app-ab-loop-controls',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ab" role="group" aria-label="Boucle A-B">
      <button type="button" class="ab-btn" [class.on]="loop.a() !== null" [attr.aria-pressed]="loop.a() !== null"
        [attr.aria-label]="loop.a() === null ? 'Fixer le point A au temps courant' : 'Point A : ' + fmt(loop.a()!) + ' — refixer au temps courant'"
        (click)="loop.setA()">A</button>
      <button type="button" class="ab-btn" [class.on]="loop.b() !== null" [attr.aria-pressed]="loop.b() !== null"
        [attr.aria-label]="loop.b() === null ? 'Fixer le point B au temps courant' : 'Point B : ' + fmt(loop.b()!) + ' — refixer au temps courant'"
        (click)="loop.setB()">B</button>
      <button type="button" class="ab-btn loop" [class.on]="loop.active()" [attr.aria-pressed]="loop.active()"
        [disabled]="loop.range() === null"
        [attr.aria-label]="loop.active() ? 'Désactiver la boucle A-B' : 'Activer la boucle A-B'"
        (click)="loop.toggle()">Boucle</button>
      @if (loop.label()) {
        <span class="ab-range">{{ loop.label() }}</span>
        <button type="button" class="ab-btn clear" aria-label="Effacer la boucle A-B" (click)="loop.clear()">×</button>
      }
      <span class="sr-only" aria-live="polite">{{ loop.announcement() }}</span>
    </div>
  `,
  styles: `
    .ab { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; }
    .ab-btn { min-width: 28px; height: 24px; padding: 0 6px; border-radius: 6px; border: 1px solid var(--color-off, #3a4049);
      background: transparent; color: inherit; cursor: pointer; font: inherit; transition: background-color .15s, color .15s; }
    .ab-btn.on { background: var(--color-accent, #f5a524); color: #111; border-color: transparent; }
    .ab-btn:disabled { opacity: .45; cursor: default; }
    .ab-btn:focus-visible { outline: 2px solid var(--color-accent, #f5a524); outline-offset: 2px; }
    .ab-range { font-variant-numeric: tabular-nums; opacity: .85; }
    .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    @media (prefers-reduced-motion: reduce) { .ab-btn { transition: none; } }
  `,
})
export class AbLoopControlsComponent {
  readonly loop = inject(AbLoopService);
  readonly fmt = formatTime;
}
