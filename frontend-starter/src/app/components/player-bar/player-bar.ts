import { TrackTagsService } from '../../shared/library/id3/track-tags.service';
import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BpmBadgeComponent } from '../../shared/components/bpm-badge/bpm-badge';
import { AudioEngineService } from '../../shared/audio/audio-engine.service';
import { ActiveEffectsService } from '../../shared/audio/active-effects.service';
import { PlayerService } from '../../shared/services/player.service';
import { FxPanelService } from '../../shared/services/fx-panel.service';
import { IconComponent } from '../../shared/components/icon/icon';
import { CoverComponent } from '../../shared/components/cover/cover';
import { formatTime } from './format-time';
import { repeatLabel } from './repeat-label';
import { formatRate } from '../../shared/audio/format-rate';
import { WaveformService } from '../../shared/audio/waveform/waveform.service';
import { AbLoopService } from '../../shared/audio/loop/ab-loop.service';
import { AbLoopControlsComponent } from '../../shared/components/ab-loop-controls/ab-loop-controls';
import { downsamplePeaks } from '../../shared/library/waveform-bars';

/** Nombre de barres de la forme d'onde de progression. */
const WAVE_BARS = 120;

/** Barre de lecture fixe en bas de l'écran (contrôles du lecteur global). */
@Component({
  selector: 'app-player-bar',
  imports: [IconComponent, RouterLink, CoverComponent, BpmBadgeComponent, AbLoopControlsComponent],
  templateUrl: './player-bar.html',
  styleUrl: './player-bar.css',
})
export class PlayerBarComponent {
  readonly player = inject(PlayerService);
  readonly tags = inject(TrackTagsService);
  readonly engine = inject(AudioEngineService);
  readonly fxPanel = inject(FxPanelService);
  private readonly activeEffects = inject(ActiveEffectsService);
  readonly formatTime = formatTime;
  private readonly waveform = inject(WaveformService);

  /** Barres de la forme d'onde (F14) du morceau en cours ; vide si indisponible (repli sur la barre simple). */
  readonly waveBars = computed(() => downsamplePeaks(this.waveform.peaks(), WAVE_BARS));
  /** Largeur d'une barre dans le repère SVG (0..WAVE_BARS). */
  readonly waveBarWidth = 0.6;
  /** Fraction lue (0..1). */
  readonly progress = computed(() => {
    const d = this.player.duration();
    return d > 0 ? Math.min(1, Math.max(0, this.player.currentTime() / d)) : 0;
  });

  readonly abLoop = inject(AbLoopService);
  /** Zone A-B en pourcentage de la durée (surlignage), ou null. */
  readonly loopZone = computed(() => {
    const r = this.abLoop.range();
    const d = this.player.duration();
    if (!r || !(d > 0)) return null;
    return { left: (r.a / d) * 100, width: ((r.b - r.a) / d) * 100, active: this.abLoop.active() };
  });

  /** Volume mémorisé avant la coupure du son. */
  private readonly volumeBeforeMute = signal(0.8);

  /** Libellé du mode de répétition. */
  readonly repeatLabel = computed(() => repeatLabel(this.player.repeat()));

  /** Vitesse formatée (« ×0,85 »). */
  readonly rateText = computed(() => formatRate(this.player.playbackRate()));

  /** Nombre d'effets actifs (slots activés + égaliseur actif et non plat). */
  readonly activeFxCount = this.activeEffects.count;
  /** Compteur affiché (« off » si les effets sont contournés). */
  readonly fxBadge = this.activeEffects.badge;
  readonly fxAriaLabel = this.activeEffects.ariaLabel;
  readonly fxBypassed = this.activeEffects.bypassed;

  onSeek(event: Event): void {
    this.player.seek(Number((event.target as HTMLInputElement).value));
  }

  onVolume(event: Event): void {
    this.engine.setVolume(Number((event.target as HTMLInputElement).value));
  }

  /** Coupe le son ou rétablit le volume précédent. */
  toggleMute(): void {
    const v = this.engine.volume();
    if (v > 0) {
      this.volumeBeforeMute.set(v);
      this.engine.setVolume(0);
    } else {
      this.engine.setVolume(this.volumeBeforeMute() || 0.8);
    }
  }
}
