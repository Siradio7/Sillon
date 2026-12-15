import { Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { HttpEvent, HttpEventType } from '@angular/common/http';
import { Track } from '../../shared/models/track.model';
import { TrackService } from '../../shared/services/track.service';
import { PlayerService } from '../../shared/services/player.service';
import { IconComponent } from '../../shared/components/icon/icon';
import { CoverComponent } from '../../shared/components/cover/cover';
import { NotificationService } from '../../shared/services/notification.service';
import { BreakpointService } from '../../shared/services/breakpoint.service';
import { PlaylistService } from '../../shared/playlists/playlist.service';
import { PLAYLIST_NAME_MAX, Playlist } from '../../shared/playlists/playlist';
import { validateAudioFile } from '../../shared/library/audio-file';
import { Id3Tags, readId3, suggestedTitle } from '../../shared/library/id3/id3';
import { TrackTagsService } from '../../shared/library/id3/track-tags.service';
import { PlayHistoryService } from '../../shared/library/play-history.service';
import { HistoryTrack } from '../../shared/library/play-history';
import { TrackDurationService } from '../../shared/library/track-duration.service';
import { formatDuration } from '../../shared/library/track-durations';
import { BpmService } from '../../shared/audio/bpm/bpm.service';
import { IMPORT_STATUS_LABELS, ImportQueueService } from '../../shared/library/import-queue.service';
import { TRACK_SORTS, TrackSort, isTrackSort, loadTrackSort, saveTrackSort, sortTracks } from '../../shared/library/sort-tracks';

// Nombre de pistes demandées par page (maximum accepté par le backend)
const PAGE_SIZE = 20;

/** Normalise un texte pour une recherche insensible à la casse et aux accents. */
function normalize(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

/**
 * Composant de gestion de la bibliothèque audio :
 * - Pagination serveur avec contrôles aux bornes
 * - Téléversement multipart avec progression (0-100%) et validation locale (taille <= 25 Mo et format audio)
 * - Lecture et mise en file via le lecteur global (PlayerService)
 * - Suppression de pistes avec confirmation, protection anti-rebond et notifications
 */
@Component({
  imports: [ReactiveFormsModule, IconComponent, CoverComponent],
  templateUrl: './tracks-page.html',
  styleUrl: './tracks-page.css',
  host: { '(window:dragover)': 'onWindowDrag($event)', '(window:drop)': 'onWindowDrag($event)' },
})
export class TracksPageComponent {
  private readonly service = inject(TrackService);
  private readonly notifications = inject(NotificationService);
  readonly player = inject(PlayerService);
  readonly playlists = inject(PlaylistService);
  /** Affichage mobile : liste et panneau d'actions à la place du tableau. */
  readonly breakpoint = inject(BreakpointService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  /** Les requêtes en cours sont annulées si l'on quitte la page : aucun effet sur un composant détruit. */
  private readonly destroyRef = inject(DestroyRef);

  // État de la liste paginée
  readonly tracks = signal<Track[]>([]);
  readonly page = signal(1);
  readonly pages = signal(1);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly deletingTrackId = signal<string | null>(null);
  /** Nombre total de pistes renvoyé par l'API. */
  readonly total = signal(0);
  /** Taille de page utilisée pour la numérotation des lignes. */
  readonly pageSize = PAGE_SIZE;

  /** Texte de recherche locale (filtre la page courante). */
  readonly query = signal('');
  /** Tri de la liste (vue bureau), mémorisé dans localStorage. */
  readonly sort = signal<TrackSort>(loadTrackSort());
  readonly sortOptions = TRACK_SORTS;
  /** Pistes de la page triées (le tri ne s'applique qu'à la vue bureau). */
  readonly sortedTracks = computed(() =>
    this.breakpoint.isMobile() ? this.tracks() : sortTracks(this.tracks(), this.sort()),
  );
  /** Pistes de la page courante filtrées par titre ou nom de fichier. */
  readonly filteredTracks = computed(() => {
    const q = normalize(this.query().trim());
    if (!q) return this.sortedTracks();
    return this.sortedTracks().filter(
      (t) => normalize(t.title).includes(q) || normalize(t.originalName).includes(q),
    );
  });

  // Fenêtre d'import et bouton qui l'ouvre (pour restituer le focus)
  private readonly uploadDialog = viewChild<ElementRef<HTMLDialogElement>>('uploadDialog');
  private readonly importButton = viewChild<ElementRef<HTMLButtonElement>>('importButton');
  private readonly searchInput = viewChild<ElementRef<HTMLInputElement>>('searchInput');

  // Fenêtre « Ajouter à une playlist »
  private readonly playlistDialog = viewChild<ElementRef<HTMLDialogElement>>('playlistDialog');
  /** Piste en cours d'ajout et bouton d'origine (pour restituer le focus). */
  readonly playlistTarget = signal<Track | null>(null);
  private playlistOrigin: HTMLElement | null = null;
  readonly playlistNameMax = PLAYLIST_NAME_MAX;
  readonly newPlaylistName = signal('');
  readonly playlistBusy = signal(false);
  readonly playlistResult = signal('');
  readonly playlistError = signal('');

  // Panneau d'actions mobile (bottom sheet)
  private readonly actionSheet = viewChild<ElementRef<HTMLDialogElement>>('actionSheet');
  private readonly mobileList = viewChild<ElementRef<HTMLUListElement>>('mobileList');
  /** Piste dont le panneau d'actions est ouvert. */
  readonly sheetTarget = signal<Track | null>(null);
  /** Bouton « ⋯ » d'origine (pour restituer le focus). */
  private sheetOrigin: HTMLElement | null = null;
  /** Position du bouton « ⋯ » à refocaliser après le rechargement consécutif à une suppression. */
  private focusAfterLoad: number | null = null;
  /** Piste supprimée depuis le panneau d'actions (pour vérifier que la suppression a bien eu lieu). */
  private focusAfterDeleteId: string | null = null;

  // État du formulaire d'upload et progression
  readonly title = new FormControl('', { nonNullable: true });
  file?: File;
  /** Tags ID3 du fichier sélectionné (associés à la piste après l'envoi). */
  private fileTags: Id3Tags | null = null;
  /** Dernier titre proposé depuis les tags (distingue une proposition d'une saisie de l'utilisateur). */
  private proposedTitle: string | null = null;
  private readonly trackTags = inject(TrackTagsService);
  readonly uploading = signal(false);
  readonly uploadProgress = signal<number | null>(null);
  readonly uploadError = signal('');
  readonly uploadSuccess = signal('');

  /** « Écoutés récemment », durées connues et file d'imports par glisser-déposer. */
  readonly history = inject(PlayHistoryService);
  readonly durations = inject(TrackDurationService);
  readonly imports = inject(ImportQueueService);
  readonly importStatusLabels = IMPORT_STATUS_LABELS;
  readonly formatDuration = formatDuration;
  readonly bpmService = inject(BpmService);
  readonly roundBpm = (b: number) => Math.round(b);
  /** Vrai pendant le survol de la page par des fichiers glissés. */
  readonly dragActive = signal(false);
  private dragDepth = 0;

  constructor() {
    this.load();
    const unsubscribe = this.imports.onImported((track) => {
      this.notifications.show({
        message: `Piste "${track.title}" ajoutée avec succès`,
        kind: 'success',
        action: { label: 'Lire', run: () => this.player.playTrack(track) },
      });
      this.page.set(1);
      this.load();
    });
    this.destroyRef.onDestroy(unsubscribe);
    this.destroyRef.onDestroy(() => this.clearPlaylistCloseTimer());
    // Retour en affichage bureau (rotation, fenêtre agrandie) : le panneau d'actions mobile n'a plus de sens.
    effect(() => {
      if (!this.breakpoint.isMobile()) untracked(() => this.closeSheet(false));
    });
  }

  /**
   * Valide localement le fichier sélectionné avant tout envoi HTTP.
   * Vérifie la taille maximale (25 Mo) et les formats audio supportés.
   */
  choose(event: Event): void {
    const input = event.target as HTMLInputElement;
    const selected = input.files?.[0];
    this.uploadError.set('');
    this.uploadSuccess.set('');

    if (!selected) {
      this.file = undefined;
      return;
    }

    const invalid = validateAudioFile(selected);
    if (invalid) {
      this.uploadError.set(invalid);
      this.file = undefined;
      input.value = '';
      return;
    }

    this.file = selected;
    this.fileTags = null;
    // Le titre proposé pour le fichier précédent n'est pas une saisie : il ne doit pas suivre le nouveau fichier.
    if (this.proposedTitle !== null && this.title.value === this.proposedTitle) this.title.setValue('');
    this.proposedTitle = null;
    console.debug('[TracksPage] Fichier valide sélectionné', this.file.name);
    // Titre proposé depuis les tags ID3, sans écraser un titre déjà saisi.
    void readId3(selected).then((tags) => {
      if (this.file !== selected) return;
      this.fileTags = tags;
      const proposed = suggestedTitle(tags);
      if (proposed && !this.title.value.trim()) {
        this.title.setValue(proposed);
        this.proposedTitle = proposed;
      }
    });
  }

  /** Charge la liste des pistes auprès du backend pour la page courante. */
  load(): void {
    this.loading.set(true);
    this.error.set('');

    this.service.list(this.page(), PAGE_SIZE).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (response) => {
        console.debug('[TracksPage] Pistes chargées', response.items.length);
        this.tracks.set(response.items);
        this.pages.set(response.pages);
        this.total.set(response.total);
        this.loading.set(false);
        this.restoreFocusAfterDelete();
      },
      error: (error: { error?: { message?: string } }) => {
        console.error('[TracksPage] Chargement impossible', error);
        this.error.set(error.error?.message ?? 'Impossible de charger les pistes');
        this.loading.set(false);
      },
    });
  }

  /** Navigation de page avec contrôle strict des bornes [1, pages]. */
  go(targetPage: number): void {
    if (targetPage < 1 || targetPage > this.pages() || targetPage === this.page()) {
      return;
    }
    this.page.set(targetPage);
    this.load();
  }

  /**
   * Envoie le fichier audio et son titre sous forme de FormData multipart
   * avec suivi temps réel de la progression de téléversement (0-100%).
   */
  upload(fileInput: HTMLInputElement): void {
    if (!this.file || this.uploading()) return;

    this.uploading.set(true);
    this.uploadProgress.set(0);
    this.uploadError.set('');
    this.uploadSuccess.set('');

    const trackTitle = this.title.value.trim() || this.file.name;

    this.service.upload(this.file, trackTitle).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (event: HttpEvent<Track>) => {
        if (event.type === HttpEventType.UploadProgress) {
          const percent = event.total ? Math.round((100 * event.loaded) / event.total) : 0;
          this.uploadProgress.set(percent);
          console.debug(`[TracksPage] Progression upload: ${percent}%`);
        } else if (event.type === HttpEventType.Response) {
          const track = event.body!;
          console.debug('[TracksPage] Piste téléversée avec succès', track.id);
          if (this.fileTags) void this.trackTags.set(track.id, this.fileTags);
          this.fileTags = null;
          this.uploadSuccess.set(`Piste "${track.title}" importée avec succès !`);
          this.notifications.show({
            message: `Piste "${track.title}" ajoutée avec succès`,
            kind: 'success',
            action: { label: 'Lire', run: () => this.player.playTrack(track) },
          });
          this.uploading.set(false);
          this.uploadProgress.set(null);
          this.title.setValue('');
          this.file = undefined;
          fileInput.value = '';
          // Retour sur la première page pour visualiser la nouvelle piste
          this.page.set(1);
          this.load();
          this.closeUpload();
        }
      },
      error: (err: { error?: { message?: string } }) => {
        console.error('[TracksPage] Échec du téléversement', err);
        const message = err.error?.message ?? 'Échec lors du téléversement du fichier';
        this.uploadError.set(message);
        this.notifications.show({ message, kind: 'error' });
        this.uploading.set(false);
        this.uploadProgress.set(null);
      },
    });
  }

  /**
   * Supprime la piste sélectionnée avec confirmation préalable,
   * protection anti-rebond (désactivation double-clic),
   * notification et gestion spécifique du cas 404.
   */
  deleteTrack(track: Track): void {
    if (this.deletingTrackId()) {
      return; // Empêche un double clic ou suppression simultanée
    }

    if (!confirm(`Supprimer définitivement "${track.title}" ?`)) {
      return;
    }

    this.deletingTrackId.set(track.id);

    this.service.delete(track.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        console.debug('[TracksPage] Piste supprimée', track.id);
        this.deletingTrackId.set(null);

        // Retire la piste de la file du lecteur (arrête la lecture si elle était en cours)
        this.player.removeFromQueue(track.id);
        this.removeFromPlaylists(track.id);
        void this.history.remove(track.id);
        void this.trackTags.forget(track.id);

        // Notification de succès
        this.notifications.show({ message: `Piste "${track.title}" supprimée avec succès`, kind: 'success' });

        // Si on supprime le dernier élément d'une page > 1, revenir à la page précédente
        if (this.tracks().length === 1 && this.page() > 1) {
          this.page.set(this.page() - 1);
        }
        this.load();
      },
      error: (err: { status?: number; error?: { message?: string } }) => {
        console.error('[TracksPage] Échec de la suppression', err);
        this.deletingTrackId.set(null);

        if (err.status === 404) {
          this.notifications.show({ message: `Cette piste n'existe plus ou a déjà été supprimée.`, kind: 'error' });
          this.player.removeFromQueue(track.id);
          this.removeFromPlaylists(track.id);
          void this.history.remove(track.id);
          void this.trackTags.forget(track.id);
          // Actualise la liste pour retirer la piste orpheline de l'affichage
          this.load();
        } else {
          const message = err.error?.message ?? 'Impossible de supprimer cette piste';
          this.notifications.show({ message, kind: 'error' });
        }
      },
    });
  }

  /** Met à jour le texte de recherche. */
  onSearch(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
  }

  /** Lit toutes les pistes affichées (filtrées) depuis la première. */
  playAll(): void {
    const list = this.filteredTracks();
    if (list.length) this.player.playQueue(list, 0);
  }

  /** Active l'aléatoire si besoin puis lance la lecture depuis une piste au hasard. */
  playShuffled(): void {
    const list = this.filteredTracks();
    if (!list.length) return;
    if (!this.player.shuffle()) this.player.toggleShuffle();
    this.player.playQueue(list, Math.floor(Math.random() * list.length));
  }

  /** Ouvre la fenêtre modale d'import (repli sur l'attribut open si showModal est absent). */
  /** Vide la recherche et rend le focus au champ (le bouton « Effacer » disparaît après le clic). */
  clearSearch(): void {
    this.query.set('');
    this.searchInput()?.nativeElement.focus();
  }

  /** Position d'une piste dans la page (et non dans la liste filtrée), pour une numérotation stable. */
  rowNumber(track: Track): number {
    return (this.page() - 1) * PAGE_SIZE + this.sortedTracks().indexOf(track) + 1;
  }

  /** Change le tri de la liste et le mémorise. */
  onSort(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    if (!isTrackSort(value)) return;
    this.sort.set(value);
    saveTrackSort(value);
  }

  /** Clic sur une ligne : lecture (les boutons de la ligne arrêtent la propagation). */
  playRow(track: Track): void {
    this.player.playTrack(track);
  }

  /** Entrée ou Espace sur la ligne elle-même (pas sur un bouton qu'elle contient) : lecture. */
  onRowKey(track: Track, event: Event): void {
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    this.player.playTrack(track);
  }

  /** Lit un morceau de l'historique. */
  playRecent(track: HistoryTrack): void {
    this.player.playTrack(track);
  }

  private hasFiles(event: DragEvent): boolean {
    return !!event.dataTransfer && Array.from(event.dataTransfer.types ?? []).includes('Files');
  }

  onDragEnter(event: DragEvent): void {
    if (this.breakpoint.isMobile() || !this.hasFiles(event)) return;
    event.preventDefault();
    this.dragDepth++;
    this.dragActive.set(true);
  }

  onDragOver(event: DragEvent): void {
    if (this.breakpoint.isMobile() || !this.hasFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  }

  onDragLeave(event: DragEvent): void {
    if (!this.dragActive()) return;
    this.dragDepth = Math.max(0, this.dragDepth - 1);
    if (this.dragDepth === 0) this.dragActive.set(false);
  }

  /** Dépôt de fichiers : les fichiers audio rejoignent la file d'imports, les autres sont refusés. */
  onDrop(event: DragEvent): void {
    if (this.breakpoint.isMobile() || !this.hasFiles(event)) return;
    event.preventDefault();
    this.dragDepth = 0;
    this.dragActive.set(false);
    this.dropFiles(Array.from(event.dataTransfer?.files ?? []));
  }

  dropFiles(files: File[]): void {
    const rejected = this.imports.add(files);
    // Beaucoup de refus : un seul message récapitulatif plutôt qu'une pile de notifications.
    if (rejected.length > 3) {
      this.notifications.show({ message: `${rejected.length} fichiers refusés (formats acceptés : MP3, WAV, OGG, M4A ; 25 Mo au plus).`, kind: 'error' });
      return;
    }
    for (const message of rejected) {
      this.notifications.show({ message, kind: 'error' });
    }
  }

  /** Fichier lâché hors de la zone de dépôt (en-tête, barre de lecture…) : le navigateur ne doit pas l'ouvrir et quitter l'app. */
  onWindowDrag(event: DragEvent): void {
    if (this.breakpoint.isMobile() || !this.hasFiles(event)) return;
    event.preventDefault();
    const inside = event.target instanceof Node && this.host.nativeElement.contains(event.target);
    if (event.type === 'dragover' && event.dataTransfer && !inside) event.dataTransfer.dropEffect = 'none';
  }

  openUpload(): void {
    const dialog = this.uploadDialog()?.nativeElement;
    if (!dialog || dialog.open) return;
    // Un message d'un envoi précédent ne doit pas réapparaître à la réouverture.
    this.uploadSuccess.set('');
    this.uploadError.set('');
    if (typeof dialog.showModal === 'function') {
      dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  /** Ferme la fenêtre d'import (bloqué pendant un envoi) et rend le focus au bouton Importer. */
  closeUpload(): void {
    if (this.uploading()) return;
    const dialog = this.uploadDialog()?.nativeElement;
    if (!dialog) return;
    if (typeof dialog.close === 'function') {
      dialog.close();
    } else {
      dialog.removeAttribute('open');
    }
    this.importButton()?.nativeElement.focus();
  }

  /** Touche Échap : empêche la fermeture native et passe par closeUpload. */
  onDialogCancel(event: Event): void {
    event.preventDefault();
    this.closeUpload();
  }

  /** Retire une piste supprimée de toutes les playlists (échec signalé en console, sans bloquer). */
  private removeFromPlaylists(trackId: string): void {
    this.playlists.removeTrackEverywhere(trackId).catch((e: unknown) =>
      console.error('[TracksPage] Mise à jour des playlists impossible', e),
    );
  }

  /** Vrai si la piste est déjà dans la playlist. */
  inPlaylist(p: Playlist, track: Track): boolean {
    return p.tracks.some((t) => t.id === track.id);
  }

  /** Ouvre la fenêtre « Ajouter à une playlist » pour une piste (focus rendu au bouton d'origine). */
  openAddToPlaylist(track: Track, event: Event): void {
    this.showPlaylistDialog(track, event.currentTarget instanceof HTMLElement ? event.currentTarget : null);
  }

  private showPlaylistDialog(track: Track, origin: HTMLElement | null): void {
    const dialog = this.playlistDialog()?.nativeElement;
    if (!dialog || dialog.open) return;
    this.clearPlaylistCloseTimer();
    this.playlistOrigin = origin;
    this.playlistTarget.set(track);
    this.newPlaylistName.set('');
    this.playlistResult.set('');
    this.playlistError.set('');
    this.playlists.clearError();
    if (typeof dialog.showModal === 'function') {
      dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  /** Ferme la fenêtre « Ajouter à une playlist » et rend le focus au bouton d'origine. */
  closeAddToPlaylist(): void {
    this.clearPlaylistCloseTimer();
    const dialog = this.playlistDialog()?.nativeElement;
    if (!dialog) return;
    if (typeof dialog.close === 'function') {
      dialog.close();
    } else {
      dialog.removeAttribute('open');
    }
    this.playlistTarget.set(null);
    const origin = this.playlistOrigin;
    this.playlistOrigin = null;
    if (origin?.isConnected) origin.focus();
  }

  private playlistCloseTimer: ReturnType<typeof setTimeout> | null = null;

  private clearPlaylistCloseTimer(): void {
    if (this.playlistCloseTimer !== null) {
      clearTimeout(this.playlistCloseTimer);
      this.playlistCloseTimer = null;
    }
  }

  /** Touche Échap : passe par closeAddToPlaylist pour restituer le focus. */
  onPlaylistDialogCancel(event: Event): void {
    event.preventDefault();
    this.closeAddToPlaylist();
  }

  onNewPlaylistName(event: Event): void {
    this.newPlaylistName.set((event.target as HTMLInputElement).value);
  }

  /** Ajoute la piste ciblée à une playlist existante. */
  async addToPlaylist(p: Playlist): Promise<void> {
    const track = this.playlistTarget();
    if (!track || this.playlistBusy()) return;
    await this.runPlaylistAction(async () => {
      const added = await this.playlists.addTrack(p.id, track);
      return added ? `« ${track.title} » ajouté à « ${p.name} ».` : `« ${track.title} » est déjà dans « ${p.name} ».`;
    });
  }

  /** Crée une playlist puis y ajoute directement la piste ciblée. */
  async createPlaylistAndAdd(event: Event): Promise<void> {
    event.preventDefault();
    const track = this.playlistTarget();
    if (!track || this.playlistBusy() || !this.newPlaylistName().trim()) return;
    await this.runPlaylistAction(async () => {
      const p = await this.playlists.create(this.newPlaylistName());
      await this.playlists.addTrack(p.id, track);
      this.newPlaylistName.set('');
      return `Playlist « ${p.name} » créée avec « ${track.title} ».`;
    });
  }

  /** Exécute une action de playlist : message de résultat, puis fermeture après un court délai. */
  private async runPlaylistAction(action: () => Promise<string>): Promise<void> {
    this.playlistBusy.set(true);
    this.playlistResult.set('');
    this.playlistError.set('');
    try {
      this.playlistResult.set(await action());
      // Minuterie mémorisée : annulée à la fermeture, à la réouverture et à la destruction du composant,
      // pour ne jamais fermer un dialog rouvert entre-temps pour un autre morceau.
      this.clearPlaylistCloseTimer();
      this.playlistCloseTimer = setTimeout(() => {
        this.playlistCloseTimer = null;
        if (this.playlistTarget() && !this.playlistBusy()) this.closeAddToPlaylist();
      }, 1200);
    } catch (e) {
      this.playlistError.set(e instanceof Error && e.message ? e.message : "Impossible d'ajouter le morceau.");
    } finally {
      this.playlistBusy.set(false);
    }
  }

  /** Ouvre le panneau d'actions mobile d'une piste depuis son bouton « ⋯ ». */
  openSheet(track: Track, event: Event): void {
    const dialog = this.actionSheet()?.nativeElement;
    if (!dialog || dialog.open) return;
    this.sheetOrigin = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    this.sheetTarget.set(track);
    if (typeof dialog.showModal === 'function') {
      dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  /** Ferme le panneau d'actions ; rend le focus au bouton « ⋯ » d'origine si demandé. */
  closeSheet(restoreFocus = true): void {
    const dialog = this.actionSheet()?.nativeElement;
    if (dialog) {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    }
    this.sheetTarget.set(null);
    const origin = this.sheetOrigin;
    this.sheetOrigin = null;
    if (restoreFocus && origin?.isConnected) origin.focus();
  }

  /** Échap : passe par closeSheet pour restituer le focus. */
  onSheetCancel(event: Event): void {
    event.preventDefault();
    this.closeSheet();
  }

  /** Clic sur le fond assombri (hors du contenu du panneau) : fermeture. */
  onSheetClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) this.closeSheet();
  }

  /** Lance la lecture de la piste du panneau. */
  sheetPlay(track: Track): void {
    this.closeSheet();
    this.player.playTrack(track);
  }

  /** Ajoute la piste du panneau à la file. */
  sheetEnqueue(track: Track): void {
    this.closeSheet();
    this.player.enqueue(track);
  }

  /** Ouvre la fenêtre « Ajouter à une playlist » ; le focus reviendra au bouton « ⋯ ». */
  sheetAddToPlaylist(track: Track): void {
    const origin = this.sheetOrigin;
    this.closeSheet(false);
    this.showPlaylistDialog(track, origin);
  }

  /** Supprime la piste du panneau (même logique et confirmation que sur bureau). */
  sheetDelete(track: Track): void {
    const index = this.filteredTracks().indexOf(track);
    this.closeSheet();
    this.focusAfterLoad = index;
    this.focusAfterDeleteId = track.id;
    this.deleteTrack(track);
    // Suppression annulée ou refusée : rien à refocaliser après un rechargement.
    if (this.deletingTrackId() !== track.id) {
      this.focusAfterLoad = null;
      this.focusAfterDeleteId = null;
    }
  }

  /** Après une suppression depuis le panneau : focus sur le bouton « ⋯ » suivant (ou le dernier). */
  private restoreFocusAfterDelete(): void {
    const index = this.focusAfterLoad;
    const deletedId = this.focusAfterDeleteId;
    this.focusAfterLoad = null;
    this.focusAfterDeleteId = null;
    if (index === null) return;
    // La suppression a échoué (la piste est toujours là) : un rechargement ultérieur ne doit pas voler le focus.
    if (deletedId && this.tracks().some((t) => t.id === deletedId)) return;
    setTimeout(() => {
      const host = this.host.nativeElement as HTMLElement;
      const buttons = this.mobileList()?.nativeElement.querySelectorAll<HTMLElement>('.more-btn');
      if (buttons?.length) {
        buttons[Math.min(index, buttons.length - 1)].focus();
        return;
      }
      // Plus aucun morceau : focus sur l'action de l'état vide, sinon sur le titre de la page.
      const fallback =
        host.querySelector<HTMLElement>('.empty-state button') ?? host.querySelector<HTMLElement>('h1');
      if (fallback && fallback.tagName === 'H1') fallback.setAttribute('tabindex', '-1');
      fallback?.focus();
    });
  }

  /** Formate une taille en octets en Mo ou Ko lisible. */
  formatSize(bytes: number): string {
    if (bytes >= 1024 * 1024) {
      return (bytes / (1024 * 1024)).toFixed(1).replace('.', ',') + ' Mo';
    }
    return Math.round(bytes / 1024) + ' Ko';
  }

  /** Formate une date ISO en chaîne lisible en français. */
  formatDate(isoString: string): string {
    return new Date(isoString).toLocaleDateString('fr-FR', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  }

  /** Simplifie l'affichage du format audio. */
  formatMime(mime: string, fileName = ''): string {
    const ext = fileName.slice(fileName.lastIndexOf('.') + 1).toLowerCase();
    if (mime.includes('mpeg')) return 'MP3';
    if (mime.includes('wav')) return 'WAV';
    if (mime.includes('ogg')) return 'OGG';
    if (mime.includes('mp4') || mime.includes('m4a')) return 'M4A';
    if (['mp3', 'wav', 'ogg', 'm4a'].includes(ext)) return ext.toUpperCase();
    return 'AUDIO';
  }

}

