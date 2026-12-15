import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ExportButtonComponent } from './export-button';
import { ExportError, ExportStatus, OfflineRenderService } from '../../shared/audio/export/offline-render.service';
import { PlayerService } from '../../shared/services/player.service';
import { NotificationService } from '../../shared/services/notification.service';

/** Tests adverses F18 : bouton d'export. */

@Component({
  imports: [ExportButtonComponent],
  template: `<app-export-button /><app-export-button [compact]="true" />`,
})
class TwoButtonsHost {}

describe('F18 ExportButtonComponent (adverse)', () => {
  let track: ReturnType<typeof signal<{ id: string; title: string } | null>>;
  let blob: ReturnType<typeof signal<Blob | null>>;
  let status: ReturnType<typeof signal<ExportStatus>>;
  let progress: ReturnType<typeof signal<number | null>>;
  let pitch: ReturnType<typeof signal<boolean>>;
  let exportCurrent: ReturnType<typeof vi.fn>;
  let cancel: ReturnType<typeof vi.fn>;
  let show: ReturnType<typeof vi.fn>;
  let pending: { resolve: (v: unknown) => void; reject: (e: unknown) => void } | null;
  let anchorClick: ReturnType<typeof vi.spyOn>;
  const u = URL as unknown as Record<string, unknown>;
  let prevUrl: { c: unknown; r: unknown };

  beforeEach(() => {
    track = signal<{ id: string; title: string } | null>({ id: 'a', title: 'Titre' });
    blob = signal<Blob | null>(new Blob(['x']));
    status = signal<ExportStatus>('idle');
    progress = signal<number | null>(null);
    pitch = signal(false);
    show = vi.fn();
    pending = null;
    // Imite le vrai service : passe en « decoding » de façon synchrone, revient à idle à la fin.
    exportCurrent = vi.fn(
      () =>
        new Promise((resolve, reject) => {
          status.set('decoding');
          pending = {
            resolve: (v) => {
              status.set('idle');
              resolve(v);
            },
            reject: (e) => {
              status.set('idle');
              reject(e);
            },
          };
        }),
    );
    cancel = vi.fn(() => pending?.reject(new ExportError('Exportation annulée.', true)));
    prevUrl = { c: u['createObjectURL'], r: u['revokeObjectURL'] };
    u['createObjectURL'] = () => 'blob:x';
    u['revokeObjectURL'] = () => undefined;
    anchorClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    TestBed.configureTestingModule({
      imports: [ExportButtonComponent, TwoButtonsHost],
      providers: [
        { provide: PlayerService, useValue: { currentTrack: track, currentBlob: blob } },
        {
          provide: OfflineRenderService,
          useValue: { status, progress, busy: () => status() !== 'idle', pitchWarning: pitch, cancel, exportCurrent },
        },
        { provide: NotificationService, useValue: { show } },
      ],
    });
  });

  afterEach(() => {
    u['createObjectURL'] = prevUrl.c;
    u['revokeObjectURL'] = prevUrl.r;
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  const create = () => {
    const f = TestBed.createComponent(ExportButtonComponent);
    f.detectChanges();
    return f;
  };
  const q = (f: { nativeElement: HTMLElement }, sel: string) => f.nativeElement.querySelector(sel) as HTMLElement | null;
  const flush = () => new Promise((r) => setTimeout(r));

  it('désactivé sans morceau ; désactivé si le blob n’est pas encore chargé ; title explicatif', () => {
    track.set(null);
    const f = create();
    const btn = q(f, 'button.primary') as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(btn.getAttribute('title')).toBe('Aucun morceau en cours');
    track.set({ id: 'a', title: 'A' });
    blob.set(null);
    f.detectChanges();
    expect(btn.disabled).toBe(true);
    blob.set(new Blob());
    f.detectChanges();
    expect(btn.disabled).toBe(false);
    expect(btn.hasAttribute('title')).toBe(false);
  });

  it('start() sans morceau : aucun appel au service', async () => {
    track.set(null);
    const f = create();
    await f.componentInstance.start();
    expect(exportCurrent).not.toHaveBeenCalled();
  });

  it('double clic : un seul export lancé', async () => {
    const f = create();
    const btn = q(f, 'button.primary') as HTMLButtonElement;
    btn.click();
    btn.click(); // avant re-rendu, le bouton est encore présent
    expect(exportCurrent).toHaveBeenCalledTimes(1);
    pending!.resolve({ blob: new Blob(), title: 'Titre', gain: 1 });
    await flush();
  });

  it('pendant l’export : progressbar avec valuemin/valuemax/valuenow, Annuler fonctionne', async () => {
    const f = create();
    (q(f, 'button.primary') as HTMLButtonElement).click();
    status.set('rendering');
    progress.set(0.123);
    f.detectChanges();
    const bar = q(f, '[role="progressbar"]')!;
    expect(bar.getAttribute('aria-valuemin')).toBe('0');
    expect(bar.getAttribute('aria-valuemax')).toBe('100');
    expect(bar.getAttribute('aria-valuenow')).toBe('12');
    expect(bar.getAttribute('aria-valuetext')).toBe('Rendu des effets : 12 %');
    expect(bar.classList.contains('indeterminate')).toBe(false);
    expect(q(f, 'button.primary')).toBeNull();
    (q(f, 'button.cancel') as HTMLButtonElement).click();
    expect(cancel).toHaveBeenCalledTimes(1);
    await flush();
    f.detectChanges();
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ kind: 'info' }));
    expect(anchorClick).not.toHaveBeenCalled();
    expect(q(f, '[role="progressbar"]')).toBeNull();
    expect(q(f, '[role="status"]')!.textContent!.trim()).toBe('');
  });

  it('mode indéterminé (décodage, encodage) : pas d’aria-valuenow, classe indeterminate, largeur 100 %', () => {
    const f = create();
    for (const s of ['decoding', 'encoding'] as const) {
      status.set(s);
      progress.set(null);
      f.detectChanges();
      const bar = q(f, '[role="progressbar"]')!;
      expect(bar.hasAttribute('aria-valuenow')).toBe(false);
      expect(bar.classList.contains('indeterminate')).toBe(true);
      expect((bar.querySelector('.fill') as HTMLElement).style.width).toBe('100%');
    }
    expect(q(f, '[role="status"]')!.textContent).toContain('Encodage WAV');
  });

  it('progression 0 % : aria-valuenow="0" (pas indéterminé) ; 100 % borné', () => {
    status.set('rendering');
    progress.set(0);
    const f = create();
    expect(q(f, '[role="progressbar"]')!.getAttribute('aria-valuenow')).toBe('0');
    progress.set(1);
    f.detectChanges();
    expect(q(f, '[role="progressbar"]')!.getAttribute('aria-valuenow')).toBe('100');
  });

  it('avertissement hauteur : affiché seulement s’il y a un morceau exportable', () => {
    pitch.set(true);
    const f = create();
    expect(q(f, '.hint')?.textContent).toContain('Conserver la hauteur');
    track.set(null);
    f.detectChanges();
    expect(q(f, '.hint')).toBeNull();
  });

  it('succès : nom de fichier assaini, mention de réduction du volume si gain < 1', async () => {
    track.set({ id: 'a', title: 'A:B' });
    const f = create();
    const p = f.componentInstance.start();
    pending!.resolve({ blob: new Blob(), title: 'A:B', gain: 0.5 });
    await p;
    const a = anchorClick.mock.contexts[0] as HTMLAnchorElement;
    expect(a.download).toBe('A B (Sillon).wav');
    expect(show).toHaveBeenCalledWith({ kind: 'success', message: 'Export WAV terminé (volume réduit pour éviter la saturation).' });
  });

  it('erreur non ExportError : message générique ; ExportError : son message', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const f = create();
    let p = f.componentInstance.start();
    pending!.reject(new TypeError('interne'));
    await p;
    expect(show).toHaveBeenLastCalledWith({ kind: 'error', message: "L'exportation a échoué." });
    p = f.componentInstance.start();
    pending!.reject(new ExportError('Morceau trop long'));
    await p;
    expect(show).toHaveBeenLastCalledWith({ kind: 'error', message: 'Morceau trop long' });
    expect(anchorClick).not.toHaveBeenCalled();
  });

  it('deux boutons (Studio + En cours) : aucun id dupliqué, état partagé', () => {
    const f = TestBed.createComponent(TwoButtonsHost);
    f.detectChanges();
    const ids = Array.from((f.nativeElement as HTMLElement).querySelectorAll('[id]')).map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    const refs = Array.from((f.nativeElement as HTMLElement).querySelectorAll('[aria-labelledby],[aria-describedby],[for]'));
    for (const el of refs) {
      for (const id of (el.getAttribute('aria-labelledby') ?? el.getAttribute('aria-describedby') ?? el.getAttribute('for'))!.split(' ')) {
        expect(f.nativeElement.querySelectorAll(`#${id}`).length).toBe(1);
      }
    }
    status.set('rendering');
    f.detectChanges();
    expect(f.nativeElement.querySelectorAll('[role="progressbar"]').length).toBe(2);
    expect(f.nativeElement.querySelector('app-export-button:nth-of-type(2) .export')!.classList.contains('compact')).toBe(true);
  });

  it('non-régression : le focus est perdu (body) quand le bouton Exporter est remplacé par la barre', () => {
    const f = create();
    const btn = q(f, 'button.primary') as HTMLButtonElement;
    btn.focus();
    expect(document.activeElement).toBe(btn);
    btn.click();
    f.detectChanges();
    // Attendu : focus déplacé sur « Annuler » (ou conservé dans le composant) ; observé : document.body.
    expect(f.nativeElement.contains(document.activeElement)).toBe(true);
  });

  it('non-régression : après annulation, le focus n’est pas rendu au bouton Exporter', async () => {
    const f = create();
    (q(f, 'button.primary') as HTMLButtonElement).click();
    f.detectChanges();
    const c = q(f, 'button.cancel') as HTMLButtonElement;
    c.focus();
    c.click();
    await flush();
    f.detectChanges();
    // Attendu : focus sur « Exporter en WAV » ; observé : document.body.
    expect(document.activeElement).toBe(q(f, 'button.primary'));
  });

  it('constat : détruire le composant pendant l’export ne l’annule pas ; le téléchargement a lieu après la destruction', async () => {
    const f = create();
    const p = f.componentInstance.start();
    f.destroy();
    expect(cancel).not.toHaveBeenCalled();
    pending!.resolve({ blob: new Blob(), title: 'Titre', gain: 1 });
    await p;
    expect(anchorClick).toHaveBeenCalledTimes(1);
  });
});
