import { ExportButtonComponent } from '../export-button/export-button';
import { DOCUMENT } from '@angular/common';
import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  signal,
  viewChild,
  viewChildren,
} from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { filter } from 'rxjs';
import { AudioEngineService } from '../../shared/audio/audio-engine.service';
import { EffectsRackService } from '../../shared/audio/effects-rack.service';
import { EqualizerService } from '../../shared/audio/equalizer.service';
import { EQ_PRESETS } from '../../shared/audio/effects/equalizer-bands';
import { StudioHistoryService } from '../../shared/audio/studio/studio-history.service';
import { EffectsRackComponent } from '../effects-rack/effects-rack';
import { EqCurveEditorComponent } from '../eq-curve-editor/eq-curve-editor';
import { PlaybackControlsComponent } from '../playback-controls/playback-controls';
import { StudioMetersComponent } from '../studio-meters/studio-meters';
import { UserPresetsComponent } from '../user-presets/user-presets';

/** Identifiants des onglets du Studio (valeurs du paramètre d'URL `?onglet=`). */
export const STUDIO_TABS = ['ambiances', 'egaliseur', 'pedalier', 'reglages'] as const;
export type StudioTab = (typeof STUDIO_TABS)[number];
/** Clé localStorage de l'onglet mémorisé. */
export const STUDIO_TAB_KEY = 'gpc_studio_tab';

const TAB_LABELS: Record<StudioTab, string> = {
  ambiances: 'Ambiances',
  egaliseur: 'Égaliseur',
  pedalier: 'Pédalier',
  reglages: 'Mes réglages',
};

function isTab(v: unknown): v is StudioTab {
  return typeof v === 'string' && (STUDIO_TABS as readonly string[]).includes(v);
}

/** Vrai si la cible est un champ de saisie de texte (où Ctrl+Z appartient au champ). */
function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  if (target instanceof HTMLInputElement) {
    return !['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'color', 'file'].includes(target.type);
  }
  return false;
}

/** Page « Studio » en onglets : Ambiances, Égaliseur, Pédalier et Mes réglages ; contournement, historique et vu-mètres. */
@Component({
  imports: [PlaybackControlsComponent, EqCurveEditorComponent, EffectsRackComponent, UserPresetsComponent, StudioMetersComponent, ExportButtonComponent],
  templateUrl: './effects-page.html',
  styleUrl: './effects-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EffectsPageComponent {
  private readonly rack = inject(EffectsRackService);
  private readonly equalizer = inject(EqualizerService);
  private readonly router = inject(Router);
  private readonly document = inject(DOCUMENT);
  readonly engine = inject(AudioEngineService);
  readonly history = inject(StudioHistoryService);

  /** Nombre de pédales actives (non contournées). */
  readonly activePedals = computed(() => this.rack.slots().filter((s) => s.enabled).length);

  /** Onglets avec leur pastille d'information. */
  readonly tabs = computed(() =>
    STUDIO_TABS.map((id) => ({ id, label: TAB_LABELS[id], badge: this.badge(id) })),
  );
  readonly active = signal<StudioTab>(this.initialTab());

  private readonly tabButtons = viewChildren<ElementRef<HTMLButtonElement>>('tab');
  private readonly indicator = viewChild<ElementRef<HTMLElement>>('indicator');

  constructor() {
    // Le routeur réutilise le composant : une navigation vers ?onglet=X (lien, retour arrière) active l'onglet X.
    this.router.events
      .pipe(filter((e) => e instanceof NavigationEnd), takeUntilDestroyed())
      .subscribe(() => {
        const v = this.router.parseUrl(this.router.url).queryParams['onglet'];
        if (v !== undefined) this.active.set(isTab(v) ? v : STUDIO_TABS[0]);
      });
    const onKey = (e: KeyboardEvent) => this.onDocumentKey(e);
    this.document.addEventListener('keydown', onKey);
    inject(DestroyRef).onDestroy(() => this.document.removeEventListener('keydown', onKey));
    // Indicateur glissant : se place sous l'onglet actif après chaque rendu.
    afterRenderEffect(() => {
      const index = STUDIO_TABS.indexOf(this.active());
      const btn = this.tabButtons()[index]?.nativeElement;
      const ind = this.indicator()?.nativeElement;
      if (!btn || !ind) return;
      ind.style.width = `${btn.offsetWidth}px`;
      ind.style.transform = `translateX(${btn.offsetLeft}px)`;
    });
  }

  /** Sélectionne un onglet, le mémorise et le reflète dans l'URL. */
  select(tab: StudioTab, focus = false): void {
    this.active.set(tab);
    try {
      localStorage.setItem(STUDIO_TAB_KEY, tab);
    } catch {
      // Stockage indisponible : on ignore.
    }
    if (focus) this.tabButtons()[STUDIO_TABS.indexOf(tab)]?.nativeElement.focus();
    // Hors navigation (tests, rendu isolé) on ne touche pas à l'URL.
    if (this.router.navigated) {
      const tree = this.router.parseUrl(this.router.url);
      if (tree.queryParams['onglet'] !== tab) {
        tree.queryParams = { ...tree.queryParams, onglet: tab };
        void this.router.navigateByUrl(tree, { replaceUrl: true });
      }
    }
  }

  /** Clavier du tablist : flèches gauche/droite (en boucle), Début, Fin. */
  onTabKey(event: KeyboardEvent): void {
    const i = STUDIO_TABS.indexOf(this.active());
    const n = STUDIO_TABS.length;
    let next: number | null = null;
    switch (event.key) {
      case 'ArrowRight':
        next = (i + 1) % n;
        break;
      case 'ArrowLeft':
        next = (i - 1 + n) % n;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = n - 1;
        break;
    }
    if (next === null) return;
    event.preventDefault();
    this.select(STUDIO_TABS[next], true);
  }

  /** Raccourcis Annuler/Rétablir, hors champs de texte. */
  onDocumentKey(event: KeyboardEvent): boolean {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || isTextField(event.target)) return false;
    const key = event.key.toLowerCase();
    let done: boolean;
    if (key === 'z' && !event.shiftKey) done = this.history.undo();
    else if ((key === 'z' && event.shiftKey) || (key === 'y' && !event.shiftKey)) done = this.history.redo();
    else return false;
    event.preventDefault();
    return done;
  }

  private badge(id: StudioTab): string {
    if (id === 'egaliseur') {
      const p = this.equalizer.preset();
      return this.equalizer.enabled() ? (p === 'custom' ? 'Perso' : EQ_PRESETS[p].label) : 'Off';
    }
    if (id === 'pedalier') return String(this.rack.slots().length);
    return '';
  }

  private initialTab(): StudioTab {
    const fromUrl = this.router.parseUrl(this.router.url).queryParams['onglet'];
    if (fromUrl !== undefined) return isTab(fromUrl) ? fromUrl : STUDIO_TABS[0];
    try {
      const stored = localStorage.getItem(STUDIO_TAB_KEY);
      if (isTab(stored)) return stored;
    } catch {
      // Stockage indisponible.
    }
    return STUDIO_TABS[0];
  }
}
