import {useMemo} from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {HourlySalesPoint, Sale, ThemeMode} from '../../types';
import {computeHourlySalesSeries, formatCurrency} from '../../utils/analytics';

interface HourlySalesChartProps {
  sales: Sale[];
  theme: ThemeMode;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{payload: HourlySalesPoint}>;
  theme: ThemeMode;
}

function HourlyTooltip({active, payload, theme}: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0].payload;
  const isDark = theme === 'dark';

  return (
    <div
      className={`rounded-xl border px-3.5 py-2.5 text-xs shadow-lg ${
        isDark
          ? 'bg-[#1a1d24] border-white/15 text-stone-100'
          : 'bg-white border-stone-200 text-stone-900'
      }`}
    >
      <p className="font-semibold font-mono mb-1.5">{point.hourLabel}</p>
      <div className="space-y-1 font-mono tabular-nums">
        <div className="flex items-center justify-between gap-5">
          <span className={isDark ? 'text-stone-400' : 'text-stone-500'}>Ventes (1 h)</span>
          <span className="font-semibold text-amber-600 dark:text-amber-400">
            {formatCurrency(point.revenue)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-5">
          <span className={isDark ? 'text-stone-400' : 'text-stone-500'}>CA cumulé</span>
          <span className="font-semibold">{formatCurrency(point.cumulativeRevenue)}</span>
        </div>
        <div className="flex items-center justify-between gap-5">
          <span className={isDark ? 'text-stone-400' : 'text-stone-500'}>Tickets</span>
          <span>{point.saleCount}</span>
        </div>
      </div>
    </div>
  );
}

export function HourlySalesChart({sales, theme}: HourlySalesChartProps) {
  const data = useMemo(() => computeHourlySalesSeries(sales), [sales]);
  const isDark = theme === 'dark';

  const axisColor = isDark ? '#a8a29e' : '#57534e';
  const gridColor = isDark ? 'rgba(255,255,255,0.07)' : 'rgba(28,25,23,0.08)';
  const lineColor = isDark ? '#f5f5f4' : '#1c1917';
  const barColor = '#d9a444';

  const peakHour = useMemo(() => {
    if (data.length === 0) return null;
    return data.reduce((best, curr) => (curr.revenue > best.revenue ? curr : best), data[0]);
  }, [data]);

  return (
    <section
      aria-labelledby="hourly-chart-heading"
      className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] p-5 sm:p-6"
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-baseline sm:justify-between">
        <div>
          <h2
            id="hourly-chart-heading"
            className="text-base font-semibold text-stone-900 dark:text-stone-100"
          >
            Rythme horaire & CA cumulé
          </h2>
          <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">
            Barres des encaissements par tranche de 1 h et courbe du chiffre d’affaires cumulé.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-stone-600 dark:text-stone-400 shrink-0">
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span className="h-2.5 w-2.5 rounded-xs bg-[#d9a444]" aria-hidden="true" />
            <span>CA / heure</span>
          </span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span
              className="h-0.5 w-3.5 rounded-full bg-stone-900 dark:bg-stone-100"
              aria-hidden="true"
            />
            <span>CA cumulé</span>
          </span>
          {peakHour && peakHour.revenue > 0 && (
            <span className="font-mono tabular-nums text-stone-500 dark:text-stone-400 whitespace-nowrap">
              Pic {peakHour.hourLabel} ({formatCurrency(peakHour.revenue)})
            </span>
          )}
        </div>
      </div>

      {data.length === 0 ? (
        <p className="mt-6 py-8 text-center text-sm text-stone-500 dark:text-stone-400 border-t border-stone-200/70 dark:border-white/[0.06]">
          Aucune vente sur la sélection pour tracer la courbe horaire.
        </p>
      ) : (
        <div className="mt-5 h-64 sm:h-72 w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data} margin={{top: 8, right: 8, left: -12, bottom: 0}}>
              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
              <XAxis
                dataKey="hourLabel"
                tick={{fill: axisColor, fontSize: 11}}
                axisLine={{stroke: gridColor}}
                tickLine={false}
              />
              <YAxis
                yAxisId="left"
                tick={{fill: axisColor, fontSize: 11}}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v: number) => `${Math.round(v)}€`}
              />
              <YAxis
                yAxisId="right"
                orientation="right"
                tick={{fill: axisColor, fontSize: 11}}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v: number) => `${Math.round(v)}€`}
              />
              <Tooltip
                cursor={{fill: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(28,25,23,0.04)'}}
                content={<HourlyTooltip theme={theme} />}
              />
              <Bar
                yAxisId="left"
                dataKey="revenue"
                name="CA / heure"
                fill={barColor}
                radius={[4, 4, 0, 0]}
                maxBarSize={36}
              />
              <Line
                yAxisId="right"
                type="monotone"
                dataKey="cumulativeRevenue"
                name="CA cumulé"
                stroke={lineColor}
                strokeWidth={2.25}
                dot={{r: 3, fill: lineColor, strokeWidth: 0}}
                activeDot={{r: 5, fill: barColor, stroke: lineColor, strokeWidth: 1.5}}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}
