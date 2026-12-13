import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { BAND_CENTERS_HZ, InputWarning, midValue, warningMessage } from '../../acoustics';
import { analyseRoomDoc } from '../../acoustics/from-room-doc';
import { MaterialsStore } from '../../core/materials.store';
import { EditorStore } from '../editor.store';

type Estimate =
  | {
      kind: 'ok';
      sabine: number[];
      eyring: number[];
      mid: number;
      schroederHz: number;
      warnings: InputWarning[];
    }
  | { kind: 'invalid'; messages: string[] }
  | { kind: 'missing'; names: string[] }
  | { kind: 'error'; message: string }
  | { kind: 'loading' };

/**
 * Live reverberation estimate (Sabine and Eyring, per octave band), recomputed in the browser on every edit.
 * Plain-language verdicts and room-type targets come in a later step.
 */
@Component({
  selector: 'app-reverb-card',
  imports: [DecimalPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="panel-section" aria-labelledby="reverb-title">
      <h2 id="reverb-title" class="panel-title">Reverberation (estimate)</h2>
      @let e = estimate();
      @switch (e.kind) {
        @case ('ok') {
          <p class="text-sm">
            RT60 at 500–1000 Hz:
            <strong class="text-base text-sky-300">{{ $any(e).mid | number: '1.2-2' }} s</strong
            >&nbsp;
            <span class="text-xs text-slate-400">(Eyring)</span>
          </p>
          <button
            class="mt-1 text-xs text-sky-400 hover:underline"
            (click)="showBands.set(!showBands())"
          >
            {{ showBands() ? 'Hide' : 'Show' }} octave bands
          </button>
          @if (showBands()) {
            <table class="mt-2 w-full text-right text-xs tabular-nums">
              <thead class="text-slate-400">
                <tr>
                  <th class="text-left font-normal">Hz</th>
                  <th class="font-normal">Sabine</th>
                  <th class="font-normal">Eyring</th>
                </tr>
              </thead>
              <tbody>
                @for (f of bands; track f; let b = $index) {
                  <tr>
                    <td class="text-left text-slate-400">{{ f }}</td>
                    <td>{{ $any(e).sabine[b] | number: '1.2-2' }} s</td>
                    <td>{{ $any(e).eyring[b] | number: '1.2-2' }} s</td>
                  </tr>
                }
              </tbody>
            </table>
            <p class="mt-1 text-xs text-slate-500">
              Below about {{ $any(e).schroederHz | number: '1.0-0' }} Hz, room modes dominate and
              the estimate is less reliable.
            </p>
          }
          @if ($any(e).warnings.length) {
            <ul class="mt-2 space-y-1 text-xs" aria-label="Input warnings">
              @for (w of $any(e).warnings; track w.code) {
                <li [class]="w.severity === 'warning' ? 'text-amber-300' : 'text-slate-400'">
                  {{ w.severity === 'warning' ? '⚠' : 'ℹ' }} {{ message(w) }}
                </li>
              }
            </ul>
          }
        }
        @case ('invalid') {
          <p class="text-sm text-amber-300">Fix the highlighted problems first:</p>
          <ul class="mt-1 list-disc pl-4 text-xs text-amber-200">
            @for (m of $any(e).messages; track $index) {
              <li>{{ m }}</li>
            }
          </ul>
        }
        @case ('missing') {
          <p class="text-sm text-amber-300">
            Choose materials for every surface first. Missing: {{ $any(e).names.join(', ') }}.
          </p>
        }
        @case ('error') {
          <p class="text-sm text-amber-300">Can't estimate yet: {{ $any(e).message }}</p>
        }
        @case ('loading') {
          <p class="text-sm text-slate-400">Loading materials…</p>
        }
      }
      <p class="mt-2 text-xs text-slate-500">
        Design-guidance estimate, not certified acoustic compliance. Assumes a diffuse sound field.
        Not reliable for long or coupled rooms or low-frequency room modes, and does not cover sound
        insulation between flats or neighbour noise. Ask an acoustic consultant for those.
      </p>
    </section>
  `,
})
export class ReverbCardComponent {
  private readonly store = inject(EditorStore);
  private readonly materials = inject(MaterialsStore);

  protected readonly bands = BAND_CENTERS_HZ;
  protected readonly showBands = signal(false);
  protected readonly message = warningMessage;

  protected readonly estimate = computed<Estimate>(() => {
    if (!this.materials.loaded()) return { kind: 'loading' };
    const byId = this.materials.byId();
    const doc = this.store.room();
    const blocking = this.store
      .issues()
      .filter((i) => i.blocking && i.code.startsWith('geometry.'));
    if (blocking.length)
      return { kind: 'invalid', messages: [...new Set(blocking.map((i) => i.message))] };
    try {
      const a = analyseRoomDoc(doc, (id) => byId.get(id)?.absorption);
      if (!a.ok)
        return {
          kind: 'missing',
          names: a.missingMaterialIds.map((id) => byId.get(id)?.name ?? 'unknown material'),
        };
      const t = a.result;
      return {
        kind: 'ok',
        sabine: t.sabine,
        eyring: t.eyring,
        mid: midValue(t.eyring),
        schroederHz: a.facts.schroederHz,
        // The low-frequency note is shown next to the band table instead.
        warnings: a.warnings.filter((w) => w.code !== 'model.low_frequency'),
      };
    } catch (err) {
      return { kind: 'error', message: err instanceof Error ? err.message : String(err) };
    }
  });
}
