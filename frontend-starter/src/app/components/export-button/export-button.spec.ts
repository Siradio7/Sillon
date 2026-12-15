import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ExportButtonComponent } from './export-button';
import { ExportError, ExportStatus, OfflineRenderService } from '../../shared/audio/export/offline-render.service';
import { PlayerService } from '../../shared/services/player.service';
import { NotificationService } from '../../shared/services/notification.service';

describe('ExportButtonComponent', () => {
  let track: ReturnType<typeof signal<{ id: string; title: string } | null>>;
  let status: ReturnType<typeof signal<ExportStatus>>;
  let progress: ReturnType<typeof signal<number | null>>;
  let exporter: Record<string, unknown>;
  let show: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    track = signal<{ id: string; title: string } | null>(null);
    status = signal<ExportStatus>('idle');
    progress = signal<number | null>(null);
    show = vi.fn();
    exporter = {
      status,
      progress,
      busy: () => status() !== 'idle',
      pitchWarning: signal(false),
      cancel: vi.fn(),
      exportCurrent: vi.fn(),
    };
    TestBed.configureTestingModule({
      imports: [ExportButtonComponent],
      providers: [
        { provide: PlayerService, useValue: { currentTrack: track, currentBlob: () => (track() ? new Blob() : null) } },
        { provide: OfflineRenderService, useValue: exporter },
        { provide: NotificationService, useValue: { show } },
      ],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  const create = () => {
    const f = TestBed.createComponent(ExportButtonComponent);
    f.detectChanges();
    return f;
  };

  it('désactivé sans morceau courant', () => {
    const f = create();
    const btn = f.nativeElement.querySelector('button') as HTMLButtonElement;
    expect(btn.textContent).toContain('Exporter en WAV');
    expect(btn.disabled).toBe(true);
    track.set({ id: 'a', title: 'A' });
    f.detectChanges();
    expect(btn.disabled).toBe(false);
  });

  it('affiche une barre de progression accessible et un bouton Annuler', () => {
    track.set({ id: 'a', title: 'A' });
    status.set('rendering');
    progress.set(0.45);
    const f = create();
    const bar = f.nativeElement.querySelector('[role="progressbar"]') as HTMLElement;
    expect(bar.getAttribute('aria-valuenow')).toBe('45');
    expect(f.nativeElement.querySelector('[role="status"]').textContent).toContain('45 %');
    const cancel = f.nativeElement.querySelector('button') as HTMLButtonElement;
    expect(cancel.textContent).toContain('Annuler');
    cancel.click();
    expect(exporter['cancel']).toHaveBeenCalled();
  });

  it('progression indéterminée : pas d’aria-valuenow', () => {
    status.set('decoding');
    const f = create();
    expect(f.nativeElement.querySelector('[role="progressbar"]').hasAttribute('aria-valuenow')).toBe(false);
  });

  it('télécharge le fichier nommé et notifie', async () => {
    track.set({ id: 'a', title: 'Mon/titre' });
    (exporter['exportCurrent'] as ReturnType<typeof vi.fn>).mockResolvedValue({ blob: new Blob(), title: 'Mon/titre', gain: 1 });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe('Mon titre (Sillon).wav');
    });
    URL.createObjectURL ??= () => 'blob:x';
    URL.revokeObjectURL ??= () => undefined;
    const f = create();
    await f.componentInstance.start();
    expect(click).toHaveBeenCalled();
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ kind: 'success' }));
  });

  it('annulation : notification d’information', async () => {
    track.set({ id: 'a', title: 'A' });
    (exporter['exportCurrent'] as ReturnType<typeof vi.fn>).mockRejectedValue(new ExportError('Exportation annulée.', true));
    const f = create();
    await f.componentInstance.start();
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ kind: 'info' }));
  });
});
