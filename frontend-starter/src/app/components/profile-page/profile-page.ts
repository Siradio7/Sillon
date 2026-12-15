import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  signal,
  viewChild,
} from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AuthService } from '../../shared/services/auth.service';
import { SessionService } from '../../shared/services/session.service';
import { TrackService } from '../../shared/services/track.service';
import { PlayerService, MAX_CROSSFADE, CROSSFADE_STEP } from '../../shared/services/player.service';
import { NotificationService } from '../../shared/services/notification.service';
import { BreakpointService } from '../../shared/services/breakpoint.service';
import { PlaylistService } from '../../shared/playlists/playlist.service';
import { UserPresetService } from '../../shared/audio/user-presets/user-preset.service';
import { PlayHistoryService } from '../../shared/library/play-history.service';
import { TrackDurationService } from '../../shared/library/track-duration.service';
import { BpmService } from '../../shared/audio/bpm/bpm.service';
import { TrackTagsService } from '../../shared/library/id3/track-tags.service';
import { HistoryTrack } from '../../shared/library/play-history';
import { ActiveEffectsService } from '../../shared/audio/active-effects.service';
import { EqualizerService } from '../../shared/audio/equalizer.service';
import { EQ_PRESETS } from '../../shared/audio/effects/equalizer-bands';
import { ProfilePreferencesService } from '../../shared/profile/profile-preferences.service';
import {
  avatarGradient,
  buildExport,
  checkName,
  exportFileName,
  formatBytes,
  formatMemberSince,
  formatSeniority,
  initials,
  NAME_MAX,
} from '../../shared/profile/profile-format';
import { CoverComponent } from '../../shared/components/cover/cover';
import { IconComponent } from '../../shared/components/icon/icon';
import { Track } from '../../shared/models/track.model';

/** Nombre de morceaux demandés pour les statistiques (une seule page, jamais toute la bibliothèque). */
const STATS_LIMIT = 50;
const COUNTER_MS = 900;

/** Statistiques de la bibliothèque calculées depuis la première page de GET /api/tracks. */
interface LibraryStats {
  total: number;
  bytes: number | null;
  sampled: number;
  partial: boolean;
}

/**
 * Page « Mon profil » : carte d'identité, édition du nom en place, statistiques,
 * écoutes récentes, son actif, préférences locales, export et zone sensible.
 */
@Component({
  imports: [ReactiveFormsModule, RouterLink, CoverComponent, IconComponent],
  templateUrl: './profile-page.html',
  styleUrl: './profile-page.css',
})
export class ProfilePageComponent {
  readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly session = inject(SessionService);
  private readonly tracks = inject(TrackService);
  readonly player = inject(PlayerService);
  private readonly notifications = inject(NotificationService);
  readonly breakpoint = inject(BreakpointService);
  readonly playlists = inject(PlaylistService);
  readonly presets = inject(UserPresetService);
  readonly history = inject(PlayHistoryService);
  private readonly durations = inject(TrackDurationService);
  private readonly bpm = inject(BpmService);
  private readonly trackTags = inject(TrackTagsService);
  readonly effects = inject(ActiveEffectsService);
  private readonly equalizer = inject(EqualizerService);
  readonly prefs = inject(ProfilePreferencesService);
  private readonly injector = inject(Injector);

  readonly nameMax = NAME_MAX;
  readonly crossfadeMax = MAX_CROSSFADE;
  readonly crossfadeStep = CROSSFADE_STEP;

  // --- Chargement du profil ---
  readonly loading = signal(false);
  readonly error = signal('');

  readonly user = this.auth.currentUser;
  readonly initials = computed(() => initials(this.user()?.name));
  readonly avatarBg = computed(() => avatarGradient(this.user()?.id ?? 'anonyme'));
  readonly memberSince = computed(() => formatMemberSince(this.user()?.createdAt));
  readonly seniority = computed(() => formatSeniority(this.user()?.createdAt));

  // --- Édition du nom ---
  readonly editing = signal(false);
  readonly saving = signal(false);
  readonly nameError = signal<string | null>(null);
  readonly nameControl = new FormControl('', { nonNullable: true });
  private readonly editButton = viewChild<ElementRef<HTMLButtonElement>>('editButton');
  private readonly nameInput = viewChild<ElementRef<HTMLInputElement>>('nameInput');

  // --- Statistiques ---
  readonly stats = signal<LibraryStats | null>(null);
  readonly statsError = signal(false);
  private readonly progress = signal(1);
  readonly tiles = computed(() => {
    const s = this.stats();
    const p = this.progress();
    const count = (n: number) => Math.round(n * p);
    return [
      { key: 'tracks', label: 'Morceaux', value: s ? String(count(s.total)) : '—', hint: '' },
      {
        key: 'space',
        label: 'Espace utilisé',
        value: s && s.bytes !== null ? formatBytes(s.bytes * p) : '—',
        hint: s?.partial ? `sur les ${s.sampled} derniers` : '',
      },
      { key: 'playlists', label: 'Playlists', value: String(count(this.playlists.playlists().length)), hint: '' },
      { key: 'presets', label: 'Mes réglages', value: String(count(this.presets.presets().length)), hint: '' },
    ];
  });

  // --- Mon son ---
  readonly eqLabel = computed(() => {
    if (!this.equalizer.enabled()) return 'Désactivé';
    const p = this.equalizer.preset();
    return p === 'custom' ? 'Personnalisé' : EQ_PRESETS[p].label;
  });

  // --- Zone sensible ---
  private readonly clearDialog = viewChild<ElementRef<HTMLDialogElement>>('clearDialog');
  readonly status = signal('');

  private frame = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      if (this.frame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.frame);
    });
    this.load();
    this.loadStats();
  }

  /** Compteurs qui montent (ease-out) ; valeurs finales immédiates sous « réduire les animations ». */
  private animateCounters(): void {
    if (this.prefs.prefersReducedMotion() || typeof requestAnimationFrame !== 'function') {
      this.progress.set(1);
      return;
    }
    const start = performance.now();
    this.progress.set(0);
    const step = (t: number) => {
      const x = Math.min(1, Math.max(0, (t - start) / COUNTER_MS));
      this.progress.set(1 - Math.pow(1 - x, 3));
      this.frame = x < 1 ? requestAnimationFrame(step) : 0;
    };
    this.frame = requestAnimationFrame(step);
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.auth.profile().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (user) => {
        console.debug('[ProfilePage] Profil chargé', user.id);
        this.loading.set(false);
      },
      error: (error: { error?: { message?: string } }) => {
        console.error('[ProfilePage] Chargement impossible', error);
        this.error.set(error.error?.message ?? 'Impossible de charger le profil');
        this.loading.set(false);
      },
    });
  }

  private loadStats(): void {
    this.tracks.list(1, STATS_LIMIT).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (page) => {
        const items = page?.items ?? [];
        const sizes = items.map((t) => t.size).filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
        this.stats.set({
          total: typeof page?.total === 'number' ? page.total : items.length,
          bytes: items.length > 0 && sizes.length === items.length ? sizes.reduce((a, b) => a + b, 0) : items.length === 0 ? 0 : null,
          sampled: items.length,
          partial: (page?.pages ?? 1) > 1,
        });
        this.animateCounters();
      },
      error: (error: unknown) => {
        console.error('[ProfilePage] Statistiques indisponibles', error);
        this.statsError.set(true);
      },
    });
  }

  // --- Édition du nom ---

  startEdit(): void {
    this.nameControl.setValue(this.user()?.name ?? '');
    this.nameError.set(null);
    this.editing.set(true);
    afterNextRender(() => this.nameInput()?.nativeElement.select(), { injector: this.injector });
  }

  cancelEdit(): void {
    if (this.saving()) return;
    this.editing.set(false);
    this.nameError.set(null);
    this.focusEditButton();
  }

  onNameKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      this.cancelEdit();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      this.saveName();
    }
  }

  saveName(): void {
    const current = this.user()?.name ?? '';
    if (this.saving()) return;
    const check = checkName(this.nameControl.value, current);
    if (!check.ok) {
      if (check.error === null) {
        this.cancelEdit();
      } else {
        this.nameError.set(check.error);
      }
      return;
    }
    this.saving.set(true);
    this.nameError.set(null);
    this.status.set('Enregistrement du nom…');
    this.auth.update(check.value).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (user) => {
        console.debug('[ProfilePage] Profil enregistré', user.id);
        this.saving.set(false);
        this.editing.set(false);
        this.status.set('Nom mis à jour.');
        this.notifications.show({ kind: 'success', message: 'Nom mis à jour avec succès !' });
        this.focusEditButton();
      },
      error: (error: { error?: { message?: string } }) => {
        console.error('[ProfilePage] Enregistrement impossible', error);
        const message = error.error?.message ?? 'Impossible de mettre à jour le profil';
        this.saving.set(false);
        this.nameError.set(message);
        this.status.set('');
        this.notifications.show({ kind: 'error', message });
      },
    });
  }

  private focusEditButton(): void {
    afterNextRender(() => this.editButton()?.nativeElement.focus(), { injector: this.injector });
  }

  // --- Écoutés récemment ---

  play(track: HistoryTrack): void {
    this.player.playTrack(track as Track);
  }

  // --- Préférences ---

  toggleReduceMotion(): void {
    this.prefs.setReduceMotion(!this.prefs.reduceMotion());
    if (this.prefs.reduceMotion()) this.progress.set(1);
  }

  /** Durée en français, virgule décimale : « 2,5 ». */
  formatSeconds(value: number): string {
    return value.toLocaleString('fr-FR', { maximumFractionDigits: 1 });
  }

  onCrossfade(event: Event): void {
    this.player.setCrossfade(Number((event.target as HTMLInputElement).value));
  }

  // --- Mes données ---

  /** Document JSON exporté (profil public, playlists, presets, historique, préférences ; jamais le jeton). */
  exportData(): Record<string, unknown> | null {
    const u = this.user();
    if (!u) return null;
    return buildExport({
      profile: u,
      playlists: this.playlists.playlists(),
      presets: this.presets.presets(),
      history: this.history.tracks(),
      preferences: { reduceMotion: this.prefs.reduceMotion(), crossfade: this.player.crossfade() },
    });
  }

  downloadExport(): void {
    const data = this.exportData();
    const u = this.user();
    if (!data || !u) return;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = exportFileName(u.name);
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
    this.status.set('Export téléchargé.');
    this.notifications.show({ kind: 'success', message: 'Vos données ont été exportées.' });
  }

  // --- Zone sensible ---

  openClearDialog(): void {
    const dialog = this.clearDialog()?.nativeElement;
    if (dialog?.showModal) dialog.showModal();
    else dialog?.setAttribute('open', '');
  }

  closeClearDialog(): void {
    const dialog = this.clearDialog()?.nativeElement;
    if (dialog?.close) dialog.close();
    else dialog?.removeAttribute('open');
  }

  /** Efface l'historique d'écoute, les préférences locales et le cache des durées. */
  async clearLocalData(): Promise<void> {
    this.closeClearDialog();
    this.durations.clear();
    this.bpm.clear();
    void this.trackTags.clear();
    this.prefs.setReduceMotion(false);
    this.player.setCrossfade(0);
    try {
      await this.history.clear();
      this.status.set('Données locales effacées.');
      this.notifications.show({ kind: 'success', message: 'Données locales effacées.' });
    } catch (e: unknown) {
      console.error('[ProfilePage] Effacement impossible', e);
      this.notifications.show({ kind: 'error', message: "Impossible d'effacer l'historique d'écoute." });
    }
  }

  /** Déconnexion (même comportement que le bouton du menu latéral). */
  logout(): void {
    this.session.logout();
  }
}
