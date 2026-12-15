import { DOCUMENT } from '@angular/common';
import { Injectable, OnDestroy, inject } from '@angular/core';
import { AudioEngineService } from '../audio/audio-engine.service';
import { AbLoopService } from '../audio/loop/ab-loop.service';
import { PlayerService } from './player.service';

/** Pas de déplacement dans la piste, en secondes. */
const SEEK_STEP = 5;
/** Pas de réglage du volume. */
const VOLUME_STEP = 0.05;

/**
 * Raccourcis clavier globaux du lecteur (Espace, flèches, N, P).
 * Un unique écouteur `keydown` est posé sur le document.
 */
/** Éléments que la touche Espace active nativement. */
const SPACE_ACTIVATED =
  'button, a[href], summary, [role="button"], [role="link"], [role="checkbox"], [role="switch"], [role="menuitem"], [role="tab"]';
/** Éléments dont les flèches règlent nativement la valeur. */
const ARROW_CONTROLLED = '[role="slider"], [role="spinbutton"], [role="listbox"], [role="tablist"], [role="radiogroup"]';

/** Touches de la boucle A-B (F16). */
const LOOP_KEYS = new Set(['[', ']', '\\']);

@Injectable({ providedIn: 'root' })
export class KeyboardShortcutsService implements OnDestroy {
  private readonly document = inject(DOCUMENT);
  private readonly player = inject(PlayerService);
  private readonly engine = inject(AudioEngineService);
  private readonly abLoop = inject(AbLoopService);

  private readonly listener = (event: KeyboardEvent): void => {
    this.handleKey(event);
  };

  constructor() {
    this.document.addEventListener('keydown', this.listener);
  }

  ngOnDestroy(): void {
    this.document.removeEventListener('keydown', this.listener);
  }

  /**
   * Traite une touche ; renvoie true (et empêche le comportement par défaut)
   * uniquement si la touche correspond à un raccourci appliqué.
   */
  handleKey(event: KeyboardEvent): boolean {
    if (event.defaultPrevented || event.metaKey) return false;
    const target = event.target instanceof Element ? event.target : null;
    if (target && this.isEditable(target)) return false;
    // F16 : [ = A, ] = B, \ = boucle. Reconnus par le caractère produit, y compris avec ⌥ (Mac AZERTY : ⌥⇧( ⌥⇧) ⌥⇧:)
    // ou AltGr (Windows AZERTY : Ctrl+Alt) : ces caractères n'existent pas sans modificateur en AZERTY.
    // Ctrl seul (sans Alt) : raccourci du navigateur (Ctrl+[ …), laissé tel quel.
    if (LOOP_KEYS.has(event.key) && !(event.ctrlKey && !event.altKey)) {
      if (event.repeat || !this.player.currentTrack()) return false;
      if (event.key === '[') this.abLoop.setA();
      else if (event.key === ']') this.abLoop.setB();
      else this.abLoop.toggle();
      return this.consume(event);
    }
    if (event.ctrlKey || event.altKey) return false;

    const isSpace = event.code === 'Space' || event.key === ' ';
    const lower = event.key.toLowerCase();
    if (event.repeat && (isSpace || lower === 'n' || lower === 'p')) return false;

    if (isSpace) {
      // Espace active nativement ces éléments (bouton, lien, <summary>, widgets ARIA) : on la leur laisse.
      if (target?.closest(SPACE_ACTIVATED)) return false;
      if (this.player.queue().length === 0) return false;
      this.player.togglePlay();
      return this.consume(event);
    }

    if (!this.player.currentTrack()) return false;
    // Les flèches pilotent nativement les curseurs et champs numériques ARIA.
    if (event.key.startsWith('Arrow') && target?.closest(ARROW_CONTROLLED)) return false;

    switch (event.key) {
      case 'ArrowLeft':
        this.player.seek(this.player.currentTime() - SEEK_STEP);
        return this.consume(event);
      case 'ArrowRight':
        this.player.seek(this.player.currentTime() + SEEK_STEP);
        return this.consume(event);
      case 'ArrowUp':
        this.engine.setVolume(this.round(this.engine.volume() + VOLUME_STEP));
        return this.consume(event);
      case 'ArrowDown':
        this.engine.setVolume(this.round(this.engine.volume() - VOLUME_STEP));
        return this.consume(event);
    }
    if (lower === 'n') {
      this.player.next();
      return this.consume(event);
    }
    if (lower === 'p') {
      this.player.previous();
      return this.consume(event);
    }
    return false;
  }

  /** Indique si l'élément est un champ de saisie. */
  private isEditable(el: Element): boolean {
    const tag = el.tagName.toLowerCase();
    return (
      tag === 'input' ||
      tag === 'textarea' ||
      tag === 'select' ||
      (el instanceof HTMLElement && el.isContentEditable)
    );
  }

  /** Arrondit à 2 décimales. */
  private round(v: number): number {
    return Math.round(v * 100) / 100;
  }

  /** Marque l'événement comme traité. */
  private consume(event: KeyboardEvent): true {
    event.preventDefault();
    return true;
  }
}
