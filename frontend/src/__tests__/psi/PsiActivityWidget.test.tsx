/**
 * The PSI copy of upstream's "Print activity" widget follows upstream's period
 * rules (mirrored from v1.4.0, #3705) and falls back to upstream's own chart
 * when the PSI data cannot be loaded.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { render } from '../utils';
import { server } from '../mocks/server';
import { PsiActivityWidget } from '../../custom/psi/components/PsiActivityWidget';
import type { PsiChartRun } from '../../custom/psi/model';

const run = (created: Date, job: 'psi' | 'private'): PsiChartRun => ({
  printer_id: 1,
  print_name: 'x',
  print_time_seconds: 3600,
  actual_time_seconds: null,
  filament_used_grams: 10,
  status: 'completed',
  started_at: created.toISOString(),
  created_at: created.toISOString(),
  job,
});

describe('PsiActivityWidget', () => {
  const originalObserver = globalThis.ResizeObserver;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2024, 2, 15, 12));
    // jsdom does not lay out the calendar. Report a width so it renders its cells.
    globalThis.ResizeObserver = class implements ResizeObserver {
      private callback: ResizeObserverCallback;
      constructor(callback: ResizeObserverCallback) { this.callback = callback; }
      disconnect() {}
      unobserve() {}
      observe(target: Element) {
        this.callback([{ target, contentRect: new DOMRect(0, 0, 800, 200) } as ResizeObserverEntry], this);
      }
    };
  });

  afterEach(() => {
    globalThis.ResizeObserver = originalObserver;
    vi.useRealTimers();
  });

  it('covers the selected range, not a rolling window up to today', async () => {
    // Ten months before "today": outside upstream's old rolling six months.
    const print = new Date(2023, 4, 10, 10);
    server.use(http.get('/api/v1/psi/stats/runs', () => HttpResponse.json([run(print, 'private')])));
    render(<PsiActivityWidget period={{ dateFrom: '2023-05-01', dateTo: '2023-06-30' }} />);

    expect(await screen.findByTitle(new RegExp(`^${print.toLocaleDateString()}: 1 `))).toBeInTheDocument();
    const days = screen.getAllByTitle(/^\d.*: \d+ /).map((cell) => cell.getAttribute('title')!);
    expect(days.some((title) => title.startsWith(`${new Date(2023, 6, 1).toLocaleDateString()}:`))).toBe(false);
    expect(days.some((title) => title.startsWith(`${new Date(2024, 2, 15).toLocaleDateString()}:`))).toBe(false);
  });

  it("shows upstream's chart when the PSI data cannot be loaded", async () => {
    server.use(http.get('/api/v1/psi/stats/runs', () => HttpResponse.json({ detail: 'off' }, { status: 500 })));
    render(<PsiActivityWidget period={{}} fallback={<div>upstream chart</div>} />);

    expect(await screen.findByText('upstream chart')).toBeInTheDocument();
  });
});
