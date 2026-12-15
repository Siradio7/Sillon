import { describe, it, expect, beforeEach } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { BpmBadgeComponent } from './bpm-badge';
import { BpmService } from '../../audio/bpm/bpm.service';
import { PlayerService } from '../../services/player.service';

describe('BpmBadgeComponent', () => {
  const bpm = signal<number | null>(null);
  const analyzing = signal(false);

  beforeEach(() => {
    bpm.set(null);
    analyzing.set(false);
    TestBed.configureTestingModule({
      providers: [
        { provide: BpmService, useValue: { bpm, analyzing } },
        { provide: PlayerService, useValue: { isPlaying: signal(true) } },
      ],
    });
  });

  const render = () => {
    const f = TestBed.createComponent(BpmBadgeComponent);
    f.detectChanges();
    return f.nativeElement as HTMLElement;
  };

  it('affiche « 120 BPM » avec l’étiquette « Tempo estimé »', () => {
    bpm.set(120);
    const el = render();
    const badge = el.querySelector('.bpm')!;
    expect(badge.textContent).toContain('120 BPM');
    expect(badge.getAttribute('title')).toBe('Tempo estimé');
    expect(badge.getAttribute('aria-label')).toContain('Tempo estimé');
    expect((el.querySelector('.dot') as HTMLElement).style.animationDuration).toBe('0.500s');
  });

  it('affiche « … BPM » pendant l’analyse', () => {
    analyzing.set(true);
    expect(render().textContent).toContain('… BPM');
  });

  it('n’affiche rien si le tempo est indéterminable', () => {
    expect(render().textContent!.trim()).toBe('');
  });
});
