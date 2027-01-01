import type { LucideIcon } from "lucide-react";

type Metric<Filter extends string> = {
  filter: Filter;
  label: string;
  count: number | string;
  detail: string;
  icon: LucideIcon;
  bar: string;
  color: string;
  hint?: string;
};

type MetricCardsProps<Filter extends string> = {
  label: string;
  metrics: readonly Metric<Filter>[];
  selected: Filter | null;
  onSelect: (filter: Filter) => void;
  loading: boolean;
  unavailable?: boolean;
  className?: string;
};

export function MetricCards<Filter extends string>({
  label, metrics, selected, onSelect, loading, unavailable, className = "",
}: MetricCardsProps<Filter>) {
  const placeholder = loading ? "..." : unavailable ? "—" : null;
  return (
    <div role="group" aria-label={label} className={`mobile-metrics mb-6 grid grid-cols-1 gap-3 sm:gap-4 sm:grid-cols-2 xl:grid-cols-4 ${className}`}>
      {metrics.map(({ filter, label, count, detail, icon: Icon, bar, color, hint }) => (
        <div key={filter} data-metric={filter} className="relative overflow-hidden rounded-2xl border border-slate-700/40 bg-slate-900/50 p-4 sm:p-5 shadow-sm">
          <div className={`absolute inset-x-0 top-0 h-0.5 ${bar}`} />
          <Icon aria-hidden="true" className="pointer-events-none absolute right-3 top-3 sm:right-4 sm:top-4 h-5 w-5 text-slate-600" />
          <p className="text-xs font-semibold text-slate-400">
            <button
              type="button"
              aria-pressed={selected === filter}
              aria-label={placeholder ? label : `${label}: ${count}, ${detail}`}
              title={hint}
              disabled={unavailable}
              onClick={() => onSelect(filter)}
              className="text-left after:absolute after:inset-0 after:rounded-lg md:after:rounded-2xl hover:after:bg-blue-600/5"
            >
              {label}
            </button>
          </p>
          <p className={`mt-2 sm:mt-3 text-xl sm:text-[1.375rem] font-bold ${color}`}>{placeholder ?? count}</p>
          <span className="mt-1 block break-words text-xs text-slate-600 tabular-nums">{placeholder ?? detail}</span>
        </div>
      ))}
    </div>
  );
}
