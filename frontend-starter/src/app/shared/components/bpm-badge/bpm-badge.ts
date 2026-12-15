import { Component, computed, inject } from '@angular/core';
import { BpmService } from '../../audio/bpm/bpm.service';
import { PlayerService } from '../../services/player.service';

/** Badge « 120 BPM » du morceau courant (F17) ; « … BPM » pendant l'analyse ; rien si indéterminable. */
@Component({
  selector: 'app-bpm-badge',
  templateUrl: './bpm-badge.html',
  styleUrl: './bpm-badge.css',
})
export class BpmBadgeComponent {
  readonly bpmService = inject(BpmService);
  private readonly player = inject(PlayerService);
  readonly playing = computed(() => this.player.isPlaying?.() ?? false);
  /** Durée d'un temps (pour le point pulsant). */
  readonly beat = computed(() => {
    const bpm = this.bpmService.bpm();
    return bpm ? `${(60 / bpm).toFixed(3)}s` : null;
  });
}
