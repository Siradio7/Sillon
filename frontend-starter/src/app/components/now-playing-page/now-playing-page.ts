import { AbLoopControlsComponent } from '../../shared/components/ab-loop-controls/ab-loop-controls';
import { TrackTagsService } from '../../shared/library/id3/track-tags.service';
import { ExportButtonComponent } from '../export-button/export-button';
import { Component, computed, inject, signal } from '@angular/core';
import { Location } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { BpmBadgeComponent } from '../../shared/components/bpm-badge/bpm-badge';
import { PlayerService } from '../../shared/services/player.service';
import { ActiveEffectsService } from '../../shared/audio/active-effects.service';
import { AudioEngineService } from '../../shared/audio/audio-engine.service';
import { FxPanelService } from '../../shared/services/fx-panel.service';
import { BreakpointService } from '../../shared/services/breakpoint.service';
import { repeatLabel } from '../player-bar/repeat-label';
import { IconComponent } from '../../shared/components/icon/icon';
import { CoverComponent } from '../../shared/components/cover/cover';
import { VisualizerComponent } from '../visualizer/visualizer';
import { MilkdropComponent } from '../milkdrop/milkdrop';
import { WaveformComponent } from '../waveform/waveform';
import { Track } from '../../shared/models/track.model';

/** Type de visuel de la vue « En cours de lecture ». */
export type VisualMode = 'milkdrop' | 'classic';
const VISUAL_MODE_KEY = 'gpc_visual_mode';

function readVisualMode(): VisualMode {
  try {
    return localStorage.getItem(VISUAL_MODE_KEY) === 'classic' ? 'classic' : 'milkdrop';
  } catch {
    return 'milkdrop';
  }
}

/** Onglet de la vue mobile. */
export type MobileTab = 'cover' | 'visuals' | 'queue';
const MOBILE_TABS: readonly MobileTab[] = ['cover', 'visuals', 'queue'];

/** Vue plein écran « En cours de lecture » : piste, effets actifs, visualiseur et file d'attente. */
@Component({
  selector: 'app-now-playing-page',
  imports: [RouterLink, IconComponent, CoverComponent, VisualizerComponent, MilkdropComponent, WaveformComponent, ExportButtonComponent, BpmBadgeComponent, AbLoopControlsComponent],
  templateUrl: './now-playing-page.html',
  styleUrl: './now-playing-page.css',
})
export class NowPlayingPageComponent {
  readonly player = inject(PlayerService);
  readonly tags = inject(TrackTagsService);
  private readonly activeEffects = inject(ActiveEffectsService);
  readonly engine = inject(AudioEngineService);
  readonly fxPanel = inject(FxPanelService);
  /** Affichage mobile (≤ 720 px) : mise en page plein écran avec onglets. */
  readonly breakpoint = inject(BreakpointService);
  private readonly location = inject(Location);
  private readonly router = inject(Router);

  /** Visuel affiché : MilkDrop (par défaut) ou visualiseur classique ; mémorisé dans le navigateur. */
  readonly visualMode = signal<VisualMode>(readVisualMode());

  setVisualMode(mode: VisualMode): void {
    this.visualMode.set(mode);
    try {
      localStorage.setItem(VISUAL_MODE_KEY, mode);
    } catch {
      // Stockage indisponible (navigation privée) : le choix vaut pour la session seulement.
    }
  }

  /** Étiquettes des effets actifs (vitesse, preset d'égaliseur puis slots actifs). */
  readonly fxTags = this.activeEffects.tags;
  /** Nombre d'effets actifs (même calcul que le bouton FX de la barre de lecture). */
  readonly activeFxCount = this.activeEffects.count;
  /** Compteur affiché (« off » si les effets sont contournés). */
  readonly fxBadge = this.activeEffects.badge;
  readonly fxAriaLabel = this.activeEffects.ariaLabel;
  readonly fxBypassed = this.activeEffects.bypassed;
  /** Libellé du mode de répétition (identique à la barre de lecture). */
  readonly repeatLabel = computed(() => repeatLabel(this.player.repeat()));

  /** Onglets mobiles et onglet actif. */
  readonly mobileTabs = MOBILE_TABS;
  readonly mobileTab = signal<MobileTab>('cover');
  readonly tabLabels: Record<MobileTab, string> = { cover: 'Pochette', visuals: 'Visuels', queue: 'File' };

  /** Flèches gauche/droite (et Début/Fin) : passe à l'onglet voisin et lui donne le focus. */
  onTabKeydown(event: KeyboardEvent): void {
    const i = MOBILE_TABS.indexOf(this.mobileTab());
    let next: number;
    if (event.key === 'ArrowRight') next = (i + 1) % MOBILE_TABS.length;
    else if (event.key === 'ArrowLeft') next = (i - 1 + MOBILE_TABS.length) % MOBILE_TABS.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = MOBILE_TABS.length - 1;
    else return;
    event.preventDefault();
    const tab = MOBILE_TABS[next];
    this.mobileTab.set(tab);
    document.getElementById(`np-tab-${tab}`)?.focus();
  }

  onVolume(event: Event): void {
    this.engine.setVolume(Number((event.target as HTMLInputElement).value));
  }

  /** Format lisible (extension ou sous-type MIME). */
  format(track: Track): string {
    const ext = track.originalName.split('.').pop();
    if (ext && ext !== track.originalName) return ext.toUpperCase();
    return (track.mimeType.split('/')[1] ?? track.mimeType).toUpperCase();
  }

  /** Revient à la page précédente, ou à la bibliothèque s'il n'y a pas d'historique. */
  collapse(): void {
    const state = this.location.getState() as { navigationId?: number } | null;
    if (state?.navigationId && state.navigationId > 1) this.location.back();
    else void this.router.navigateByUrl('/tracks');
  }
}
