import { DOCUMENT } from '@angular/common';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  Injector,
  input,
} from '@angular/core';
import { ExportError, OfflineRenderService } from '../../shared/audio/export/offline-render.service';
import { downloadBlob, exportFileName } from '../../shared/audio/export/export-file-name';
import { NotificationService } from '../../shared/services/notification.service';
import { PlayerService } from '../../shared/services/player.service';

/** Bouton « Exporter en WAV » : rendu hors ligne du morceau courant avec ses effets, progression et annulation. */
@Component({
  selector: 'app-export-button',
  templateUrl: './export-button.html',
  styleUrl: './export-button.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExportButtonComponent {
  private readonly player = inject(PlayerService);
  private readonly notifications = inject(NotificationService);
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly exporter = inject(OfflineRenderService);
  /** Variante compacte (vue « En cours »). */
  readonly compact = input(false);

  readonly canExport = computed(() => !!this.player.currentTrack() && !!this.player.currentBlob?.());
  readonly percent = computed(() => {
    const p = this.exporter.progress();
    return p === null ? null : Math.round(p * 100);
  });
  readonly statusText = computed(() => {
    switch (this.exporter.status()) {
      case 'decoding':
        return 'Décodage du morceau…';
      case 'rendering': {
        const p = this.percent();
        return p === null ? 'Rendu des effets…' : `Rendu des effets : ${p} %`;
      }
      case 'encoding':
        return 'Encodage WAV…';
      default:
        return '';
    }
  });

  async start(): Promise<void> {
    if (!this.canExport() || this.exporter.busy()) return;
    // Le bouton qui a le focus est remplacé par la barre : le focus suit sur « Annuler », puis revient à la fin.
    const hadFocus = this.host.nativeElement.contains(this.document.activeElement);
    if (hadFocus) this.focusSoon('button.cancel');
    try {
      const result = await this.exporter.exportCurrent();
      downloadBlob(result.blob, exportFileName(result.title), this.document);
      const notes = [...(result.gain < 1 ? ['volume réduit pour éviter la saturation'] : []), ...(result.warnings ?? [])];
      const note = notes.length ? ` (${notes.join(' ; ')})` : '';
      this.notifications.show({ kind: notes.length && result.warnings?.length ? 'info' : 'success', message: `Export WAV terminé${note}.` });
    } catch (err) {
      if (err instanceof ExportError && err.aborted) {
        this.notifications.show({ kind: 'info', message: 'Exportation annulée.' });
        return;
      }
      console.error('[ExportButton] échec', err);
      const message = err instanceof ExportError ? err.message : "L'exportation a échoué.";
      this.notifications.show({ kind: 'error', message });
    } finally {
      const focusInside =
        this.host.nativeElement.contains(this.document.activeElement) || this.document.activeElement === this.document.body;
      // Focus dans le composant (bouton Annuler) ou perdu : il revient sur « Exporter en WAV ».
      if ((hadFocus && focusInside) || this.host.nativeElement.contains(this.document.activeElement)) {
        this.focusSoon('button.primary');
      }
    }
  }

  private focusSoon(selector: string): void {
    // Synchrone si l'élément est déjà rendu, sinon après le prochain rendu.
    const now = this.host.nativeElement.querySelector<HTMLElement>(selector);
    if (now) {
      now.focus();
      return;
    }
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), { injector: this.injector });
  }

  cancel(): void {
    this.exporter.cancel();
  }
}
