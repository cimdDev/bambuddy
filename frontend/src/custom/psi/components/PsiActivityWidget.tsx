/**
 * Upstream's "Print activity" widget (PrintCalendar / HourlyHeatmap in
 * `pages/StatsPage.tsx`), with every cell split into PSI (green) and private
 * (blue). Layout, sizing and period rules are upstream's, copied; only the
 * colour and the tooltip differ. Last mirrored from upstream v1.4.0
 * (PrintCalendar #3705: the calendar covers the selected range).
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { localDateKey } from '../../../utils/date';
import type { PeriodQuery } from '../api';
import { usePsiChartRuns } from '../hooks';
import { HOUR_LABELS, JOBS, cellBackground, countByDay, countByDayHour, jobRgba, jobTotal } from '../jobSplit';
import type { JobCounts } from '../jobSplit';
import '../i18n';

export function PsiActivityWidget({ period, size = 2, fallback = null }: {
  period: PeriodQuery;
  size?: 1 | 2 | 4;
  /** Upstream's own chart, shown when the PSI data cannot be loaded. */
  fallback?: ReactNode;
}) {
  const { data: runs = [], isError } = usePsiChartRuns(period);
  const { dateFrom, dateTo } = period;
  if (isError) return <>{fallback}</>;

  // Upstream's PrintActivityWidget: under seven days hour by hour, otherwise the
  // calendar over the selected range (a rolling window only without a start).
  // Date-only strings parse at UTC midnight, so DST cannot shorten or lengthen the day count.
  if (dateFrom && dateTo && (Date.parse(dateTo) - Date.parse(dateFrom)) / 86400000 < 7) {
    return <HourlyGrid counts={countByDayHour(runs)} dateFrom={dateFrom} dateTo={dateTo} />;
  }
  const months = size === 1 ? 3 : size === 2 ? 6 : 12;
  return <Calendar counts={countByDay(runs)} dateFrom={dateFrom} dateTo={dateTo} months={months} />;
}

function useCellTitle() {
  const { t } = useTranslation();
  return (label: string, c: JobCounts | undefined) =>
    t('psi.stats.activityCell', { label, count: c ? jobTotal(c) : 0, psi: c?.psi ?? 0, private: c?.private ?? 0 });
}

const maxOf = (counts: Record<string, JobCounts>) => Math.max(1, ...Object.values(counts).map(jobTotal));

function Calendar({ counts, dateFrom, dateTo, months }: {
  counts: Record<string, JobCounts>;
  dateFrom?: string;
  dateTo?: string;
  months: number;
}) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const title = useCellTitle();

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const observer = new ResizeObserver((entries) => setContainerWidth(entries[0]?.contentRect.width || 0));
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  const { weeks, monthLabels } = useMemo(() => {
    // Walk local calendar days at noon, including in zones where DST skips midnight.
    const endDate = dateTo ? new Date(dateTo + 'T12:00:00') : new Date();
    endDate.setHours(12, 0, 0, 0);
    const startDate = dateFrom ? new Date(dateFrom + 'T12:00:00') : new Date(endDate);
    if (!dateFrom) startDate.setMonth(startDate.getMonth() - months);

    const weeks: Date[][] = [];
    const monthLabels: { month: string; weekIndex: number }[] = [];
    let currentWeek: Date[] = [];
    let lastMonth = -1;
    let weekIndex = 0;
    const current = new Date(startDate);
    current.setDate(current.getDate() - current.getDay()); // Align the first column to Sunday
    while (current <= endDate) {
      if (current.getDay() === 0 && currentWeek.length > 0) {
        weeks.push(currentWeek);
        currentWeek = [];
        weekIndex++;
      }
      if ((!dateFrom || current >= startDate) && current.getMonth() !== lastMonth) {
        monthLabels.push({ month: current.toLocaleDateString('en-US', { month: 'short' }), weekIndex });
        lastMonth = current.getMonth();
      }
      currentWeek.push(new Date(current));
      current.setDate(current.getDate() + 1);
    }
    if (currentWeek.length > 0) weeks.push(currentWeek);
    return { weeks, monthLabels };
  }, [dateFrom, dateTo, months]);

  const maxCount = maxOf(counts);
  const dayLabels = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const numWeeks = weeks.length;
  const dayLabelWidth = 32;
  const gap = 2;
  const availableWidth = containerWidth - dayLabelWidth - 16;
  const calculatedCellSize = numWeeks > 0 ? Math.floor((availableWidth - (numWeeks - 1) * gap) / numWeeks) : 12;
  const cellSize = Math.max(8, Math.min(20, calculatedCellSize));
  const fontSize = cellSize <= 10 ? 10 : 12;
  const todayKey = localDateKey(new Date());
  // A partial first month may share a column with the following month.
  const visibleMonthLabels = monthLabels.filter(({ weekIndex }, i) => {
    const next = monthLabels[i + 1];
    return !next || (next.weekIndex - weekIndex) * (cellSize + gap) >= 24;
  });

  return (
    <div ref={containerRef} className="w-full overflow-x-auto">
      {containerWidth > 0 && (
        <div className="w-max mx-auto">
          <div className="grid mb-1" style={{ marginLeft: dayLabelWidth + 4, gridAutoColumns: cellSize, columnGap: gap }}>
            {visibleMonthLabels.map(({ month, weekIndex }) => (
              <div key={weekIndex} className="text-bambu-gray" style={{ fontSize, gridColumn: weekIndex + 1 }}>
                {month}
              </div>
            ))}
          </div>

          <div className="flex" style={{ gap }}>
            <div className="flex flex-col" style={{ gap, marginRight: 4, width: dayLabelWidth }}>
              {dayLabels.map((day, i) => (
                <div
                  key={day}
                  className="text-bambu-gray flex items-center"
                  style={{ width: dayLabelWidth, height: cellSize, fontSize, visibility: i % 2 === 1 ? 'visible' : 'hidden' }}
                >
                  {t(`printCalendar.days.${day}`)}
                </div>
              ))}
            </div>

            {weeks.map((week, weekIdx) => (
              <div key={weekIdx} className="flex flex-col" style={{ gap }}>
                {[0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => {
                  const day = week.find((d) => d.getDay() === dayOfWeek);
                  if (!day) return <div key={dayOfWeek} style={{ width: cellSize, height: cellSize }} />;
                  const key = localDateKey(day);
                  return (
                    <Cell
                      key={dayOfWeek}
                      counts={counts[key]}
                      max={maxCount}
                      size={cellSize}
                      ring={key === todayKey}
                      title={title(day.toLocaleDateString(), counts[key])}
                    />
                  );
                })}
              </div>
            ))}
          </div>

          <Legend size={cellSize} fontSize={fontSize} gap={gap} />
        </div>
      )}
    </div>
  );
}

function HourlyGrid({ counts, dateFrom, dateTo }: { counts: Record<string, JobCounts>; dateFrom: string; dateTo: string }) {
  const title = useCellTitle();
  const days = useMemo(() => {
    const out: { key: string; label: string }[] = [];
    const current = new Date(dateFrom + 'T00:00:00');
    const end = new Date(dateTo + 'T00:00:00');
    while (current <= end) {
      out.push({
        key: localDateKey(current),
        label: current.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }),
      });
      current.setDate(current.getDate() + 1);
    }
    return out;
  }, [dateFrom, dateTo]);

  const maxCount = maxOf(counts);
  const cellSize = 20;
  const gap = 2;
  const dayLabelWidth = 80;

  return (
    <div className="w-full overflow-x-auto">
      <div className="inline-flex flex-col" style={{ gap }}>
        <div className="flex" style={{ gap, marginLeft: dayLabelWidth + 4 }}>
          {HOUR_LABELS.map((label, i) => (
            <div
              key={i}
              className="text-bambu-gray text-[10px] text-center"
              style={{ width: cellSize, visibility: i % 2 === 0 ? 'visible' : 'hidden' }}
            >
              {label}
            </div>
          ))}
        </div>
        {days.map((day) => (
          <div key={day.key} className="flex items-center" style={{ gap }}>
            <div className="text-bambu-gray text-[10px] flex-shrink-0 truncate" style={{ width: dayLabelWidth }}>
              {day.label}
            </div>
            {Array.from({ length: 24 }, (_, hour) => {
              const c = counts[`${day.key}-${hour}`];
              return (
                <Cell key={hour} counts={c} max={maxCount} size={cellSize} title={title(`${day.label} ${HOUR_LABELS[hour]}`, c)} />
              );
            })}
          </div>
        ))}
      </div>
      <Legend size={cellSize} fontSize={12} gap={gap} />
    </div>
  );
}

function Cell({ counts, max, size, title, ring = false }: {
  counts: JobCounts | undefined;
  max: number;
  size: number;
  title: string;
  ring?: boolean;
}) {
  const background = cellBackground(counts, max);
  return (
    <div
      className={`rounded-sm ${background ? '' : 'bg-bambu-dark'} ${ring ? 'ring-1 ring-white' : ''}`}
      style={{ width: size, height: size, background }}
      title={title}
    />
  );
}

/** Upstream's less/more scale, drawn once per job, then the job names. */
function Legend({ size, fontSize, gap }: { size: number; fontSize: number; gap: number }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-3 text-bambu-gray" style={{ fontSize }}>
      {JOBS.map((job) => (
        <div key={job} className="flex items-center gap-2">
          <span>{t(`psi.stats.job.${job}`)}</span>
          <div className="flex" style={{ gap }}>
            {[0.3, 0.5, 0.75, 1].map((alpha) => (
              <div key={alpha} className="rounded-sm" style={{ width: size, height: size, background: jobRgba(job, alpha) }} />
            ))}
          </div>
        </div>
      ))}
      <span>{t('psi.stats.activityLegend')}</span>
    </div>
  );
}
