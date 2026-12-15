import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { TrackTagsService } from '../../library/id3/track-tags.service';
import { IconComponent } from '../icon/icon';
import { coverStyle } from './cover-style';

/**
 * Pochette : image ID3 réelle de la piste (graine = id) si connue, sinon dégradé déterministe décoratif.
 */
@Component({
  selector: 'app-cover',
  imports: [IconComponent],
  templateUrl: './cover.html',
  styleUrl: './cover.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.aria-hidden]': 'imageUrl() ? null : "true"',
    '[attr.role]': 'imageUrl() ? "img" : null',
    '[attr.aria-label]': 'imageUrl() ? altText() : null',
    '[class.has-art]': '!!imageUrl()',
    '[class.glow]': 'glow()',
    '[class.playing]': 'playing()',
    '[class.large]': 'size() >= 96',
    '[style.width.px]': 'size()',
    '[style.height.px]': 'size()',
    '[style.background]': 'style().background',
    '[style.--cover-accent]': 'style().accent',
  },
})
export class CoverComponent {
  /** Graine (id du morceau). */
  readonly seed = input.required<string>();
  /** Côté en pixels. */
  readonly size = input(48);
  /** Ajoute une lueur colorée. */
  readonly glow = input(false);
  /** Morceau en cours de lecture. */
  readonly playing = input(false);
  /** Libellé de la piste (texte alternatif de la pochette réelle). */
  readonly label = input<string>('');

  private readonly tags = inject(TrackTagsService);
  /** URL d'objet de la pochette ID3, ou null. */
  protected readonly imageUrl = computed(() => {
    const url = this.tags.coverUrl(this.seed());
    return url && url !== this.brokenUrl() ? url : null;
  });
  /** URL dont le chargement a échoué (données d'image corrompues) : repli sur le dégradé. */
  private readonly brokenUrl = signal<string | null>(null);

  constructor() {
    // Pochette mémorisée (IndexedDB) : chargée dès l'affichage, sans attendre la lecture du morceau.
    effect(() => {
      void this.tags.ensure(this.seed());
    });
  }

  protected onImageError(url: string): void {
    this.brokenUrl.set(url);
  }
  protected readonly altText = computed(() => {
    const t = this.tags.tags(this.seed());
    const name = [t?.artist, t?.album || t?.title || this.label()].filter(Boolean).join(' – ');
    return name ? `Pochette : ${name}` : 'Pochette';
  });

  protected readonly style = computed(() => coverStyle(this.seed()));
  protected readonly iconSize = computed(() => Math.round(this.size() * 0.3));
}
