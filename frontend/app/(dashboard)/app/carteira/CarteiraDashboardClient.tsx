'use client';

import { sessionFetch } from "../../../../utils/sessionFetch";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Banknote,
  BriefcaseBusiness,
  CalendarDays,
  CalendarRange,
  CheckCircle2,
  CircleDollarSign,
  Clock3,
  Eye,
  EyeOff,
  Info,
  Landmark,
  MessageCircle,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import {
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  LineElement,
  LinearScale,
  PointElement,
  Tooltip,
  type ChartOptions,
  type Plugin,
  type ScriptableScaleContext,
} from 'chart.js';
import { Bar, Line } from 'react-chartjs-2';

import { useCashAdjustmentModal } from '../../../components/CashAdjustmentModalProvider';
import { FinancialAccountSelect, findCashAccountId, useFinancialAccounts } from '../../../components/FinancialAccountSelect';
import { FinancialAccountsPanel, FinancialStatementPanel } from '../../../components/FinancialAccountsPanel';
import {
  ModalBalance,
  ModalBase,
  ModalBtnGhost,
  ModalBtnPrimary,
  ModalField,
  modalInputClass,
} from '../../../components/ModalBase';
import { PageHeader } from '../../../components/PageHeader';
import { useToast } from '../../../components/ToastProvider';
import { AppSelect } from '../../../components/AppSelect';
import { formatCurrencyInput, formatCurrencyInputFromNumber, parseCurrencyInput } from '../../../../utils/currencyInput';
import { getTodayIsoInAppTimeZone } from '../../../../utils/dateOnlyStatus';
import styles from './Carteira.module.css';

ChartJS.register(CategoryScale, LinearScale, BarElement, LineElement, PointElement, Tooltip);

// Mantém as duas barras próximas mesmo quando há poucos meses em uma tela larga.
const forecastBarSpacing: Plugin<'bar'> = {
  id: 'forecastBarSpacing',
  beforeDatasetsUpdate({ chartArea, data }) {
    const monthWidth = chartArea.width / (data.labels?.length || 1);
    for (const dataset of data.datasets) {
      dataset.categoryPercentage = Math.min(0.8, 84 / monthWidth);
    }
  },
};

type QueueItem = {
  installmentId: number;
  installmentNumber: number;
  loanInstallmentsCount: number;
  loanId: number;
  debtorId: number;
  debtorName: string;
  phone: string;
  paymentMethod: string;
  amount: number;
  dueDate: string;
  dueRelative: string;
  status: 'ATRASADA' | 'VENCE_HOJE' | 'EM_DIA';
  statusLabel: string;
  statusColor: 'red' | 'yellow' | 'green';
  pixKey?: string | null;
};

type FinancialKpis = {
  cashBalance: number;
  cashAdjustmentNet: number;
  capitalInvested: number;
  totalLoaned: number;
  capitalAtRisk: number;
  lostPrincipal: number;
  lostReceivable: number;
  lostLoansCount: number;
  totalOriginated: number;
  totalToReceive: number;
  totalOpenReceivable: number;
  openReceivableFuture: number;
  openReceivableOverdue: number;
  contractedInterestOutstanding: number;
  totalReceived: number;
  receivedThisMonth: number;
  profitThisMonth: number;
  profitTotal: number;
  roiRate: number;
  ownerGain: number;
  ownerRoiRate: number;
  totalOverdue: number;
  delinquencyRate: number;
  activeLoansCount: number;
  activeClientsCount: number;
  overdueInstallmentsCount: number;
  overdueClientsCount: number;
};

type ChartPoint = {
  label: string;
  loaned: number;
  received: number;
  value?: number;
  overdue: number;
  open: number;
  lost: number;
};

type EvolutionPoint = {
  month: string;
  label: string;
  invested: number;
  result: number;
  capital: number;
};

type MonthlyPoint = { month: string; label: string; value: number };
type ForecastPoint = MonthlyPoint & { principal: number; interest: number };

type KpiTrend = {
  previousValue: number;
  series: MonthlyPoint[];
};

type DashboardPayload = {
  meta?: {
    generatedAt?: string;
    timezone?: string;
  };
  kpis: FinancialKpis;
  cashAdjustment?: {
    added: number;
    withdrawn: number;
    net: number;
  };
  portfolio?: {
    kpis?: Partial<FinancialKpis>;
    chart?: { points: ChartPoint[] };
    forecast?: { points: ForecastPoint[] };
    evolution?: { points: EvolutionPoint[] };
    kpiCards?: { profitThisMonth?: KpiTrend };
  };
  chart: { points: ChartPoint[] };
  dailySummary: {
    dueToday: { count: number; totalValue: number };
    overdue: { count: number; totalValue: number };
    overdueThisMonth: { count: number; totalValue: number };
    next7Days: { count: number; totalValue: number };
  };
  upcomingDue: QueueItem[];
  overduePayments: QueueItem[];
};

type PaymentMethod = 'PIX' | 'DINHEIRO' | 'TRANSFERENCIA' | 'CARTAO';

const QUEUE_PAGE_SIZE = 4;

function cn(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(' ');
}

function toFiniteNumber(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

const PRIVACY_KEY = 'credix:carteira:valores-ocultos';
const HIDDEN_AMOUNT = 'R$ ••••••';

function formatCurrency(value: unknown) {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(toFiniteNumber(value));
}

function formatPercent(value: unknown) {
  return new Intl.NumberFormat('pt-BR', {
    style: 'percent',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(toFiniteNumber(value) / 100);
}

function chartTicks(family: string) {
  return {
    color: '#293d55',
    font: ({ chart }: ScriptableScaleContext) => ({
      family,
      size: chart.width >= 900 ? 16 : 13,
      weight: 600,
    }),
  };
}

function chartTooltip(family: string) {
  const font = (size: number) => ({
    family,
    size: ({ chart }: { chart: Pick<ChartJS, 'width'> }) => chart.width >= 400 ? size : size - 2,
  });

  return {
    backgroundColor: '#292524',
    padding: 12,
    titleFont: { ...font(18), weight: 'bold' as const },
    bodyFont: { ...font(16), weight: 500 },
    titleMarginBottom: 8,
    bodySpacing: 6,
    boxPadding: 4,
  };
}

function tooltipAmount(width: number, label: string, value: unknown) {
  const amount = formatCurrency(value);
  return width < 300 ? [`${label}:`, amount] : `${label}: ${amount}`;
}

function formatCompactCurrency(value: unknown) {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(toFiniteNumber(value));
}

function formatDate(isoDate: string) {
  const [year, month, day] = String(isoDate || '').split('-');
  return year && month && day ? `${day}/${month}/${year}` : '-';
}

function InfoHint({ text }: { text: string }) {
  return (
    <span className="group relative inline-flex shrink-0">
      <button
        aria-label={text}
        className="flex h-5 w-5 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 focus-visible:bg-slate-100 focus-visible:text-slate-600 focus-visible:outline-none"
        type="button"
      >
        <Info className="h-3.5 w-3.5" />
      </button>
      <span
        className="pointer-events-none invisible absolute bottom-full left-1/2 z-30 mb-2 w-64 -translate-x-1/2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-left text-xs font-medium leading-5 text-slate-800 opacity-0 shadow-[0_12px_30px_rgba(15,23,42,0.14)] transition group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100"
        role="tooltip"
      >
        {text}
      </span>
    </span>
  );
}

function todayInputValue() {
  return getTodayIsoInAppTimeZone();
}

function isPaymentAmountWithinBalance(value: string, balance: number) {
  const amount = parseCurrencyInput(value);
  return Number.isFinite(amount) && amount > 0 && Number.isFinite(balance) && amount <= balance + 0.005;
}

function MetricCard({
  label,
  value,
  note,
  detail,
  icon,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  note?: string;
  detail?: ReactNode;
  icon: ReactNode;
  tone?: 'neutral' | 'emerald' | 'slate';
}) {
  const toneClasses = {
    neutral: 'bg-stone-100 text-stone-600',
    emerald: 'bg-emerald-50 text-emerald-600',
    slate: 'bg-slate-100 text-slate-600',
  }[tone];

  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <p className="text-xs font-semibold text-slate-500">{label}</p>
            {note ? <InfoHint text={note} /> : null}
          </div>
          <p data-number="card" className="mt-2 text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">{value}</p>
          {detail ? <p className="mt-1 text-xs font-medium text-slate-500">{detail}</p> : null}
        </div>
        <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', toneClasses)}>
          {icon}
        </span>
      </div>
    </article>
  );
}

function MonthlyReceipts({ received, upcoming, overdue, masked }: { received: number; upcoming: number; overdue: number; masked: boolean }) {
  const parts = [
    { label: 'Recebido no mês', amount: received, color: 'text-emerald-700', bar: 'bg-[#197958]' },
    { label: 'A vencer até o fim do mês', amount: upcoming, color: 'text-blue-700', bar: 'bg-[#386bcd]' },
    { label: 'Em atraso neste mês', amount: overdue, color: 'text-rose-700', bar: 'bg-[#b53653]' },
  ];
  const total = parts.reduce((sum, part) => sum + part.amount, 0);

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-slate-900">
        <CalendarRange aria-hidden="true" size={19} className="text-blue-700" />
        Recebimentos do mês
      </h2>
      <div className="my-4 grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 md:grid-cols-4">
        {[...parts, { label: 'Total do mês', amount: total, color: 'text-slate-900' }].map(({ label, amount, color }) => (
          <div key={label} className="flex min-w-0 flex-col justify-between">
            <p className="text-xs font-medium text-slate-600">{label}</p>
            <p data-number="secondary" className={cn('mt-1', color)}>{masked ? HIDDEN_AMOUNT : formatCurrency(amount)}</p>
          </div>
        ))}
      </div>
      <div aria-hidden="true" className="flex h-2 overflow-hidden rounded-full bg-slate-100">
        {!masked && total > 0 && parts.map(({ label, amount, bar }) => (
          <span key={label} className={bar} style={{ width: `${100 * amount / total}%` }} />
        ))}
      </div>
    </section>
  );
}

function HeroStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p data-number="secondary" className="mt-1 break-words text-lg font-bold tracking-tight text-slate-900">{value}</p>
    </div>
  );
}

function RiskStat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1">
        <p className="text-xs font-medium text-slate-500">{label}</p>
        {note ? <InfoHint text={note} /> : null}
      </div>
      <p data-number="secondary" className="mt-1 text-lg font-bold tracking-tight text-slate-900">{value}</p>
    </div>
  );
}

function DeadlineCard({
  label,
  count,
  value,
  icon,
  tone = 'neutral',
  onClick,
}: {
  label: string;
  count: number;
  value: string;
  icon: ReactNode;
  tone?: 'neutral' | 'blue' | 'rose';
  onClick: () => void;
}) {
  const colors = {
    neutral: {
      card: 'border-slate-200 hover:border-slate-300',
      icon: 'bg-stone-100 text-stone-600',
    },
    blue: {
      card: 'border-blue-100 hover:border-blue-300',
      icon: 'bg-blue-50 text-[#4F7EF7]',
    },
    rose: {
      card: 'border-rose-200 hover:border-rose-300',
      icon: 'bg-rose-50 text-rose-600',
    },
  }[tone];

  return (
    <button
      className={cn(
        'group flex min-h-[96px] w-full items-center justify-between gap-4 rounded-2xl border bg-white p-4 text-left transition-all duration-150 hover:shadow-[0_4px_12px_rgba(15,23,42,0.04)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F7EF7]/30',
        colors.card,
      )}
      onClick={onClick}
      type="button"
    >
      <span className="flex min-w-0 items-center gap-3">
        <span className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-xl', colors.icon)}>
          {icon}
        </span>
        <span className="min-w-0">
          <span className="block text-sm font-bold text-slate-900">{label}</span>
          <span className="mt-1 block text-xs text-slate-500">
            <span data-number="row">{count}</span> {count === 1 ? 'parcela' : 'parcelas'}
          </span>
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-2">
        <span data-number="row" className={cn('text-sm font-bold', tone === 'rose' ? 'text-rose-700' : 'text-slate-900')}>
          {value}
        </span>
        <ArrowRight className="h-4 w-4 text-slate-400 transition-transform group-hover:translate-x-0.5" />
      </span>
    </button>
  );
}

function statusClass(color: QueueItem['statusColor']) {
  return {
    red: 'text-rose-700',
    yellow: 'text-amber-800',
    green: 'text-emerald-700',
  }[color];
}

function QueuePanel({
  masked,
  title,
  items,
  totalItems,
  page,
  totalPages,
  emptyMessage,
  emptyIcon,
  countClassName,
  onPrevious,
  onNext,
  onViewAll,
  renderActions,
}: {
  masked: boolean;
  title: string;
  items: QueueItem[];
  totalItems: number;
  page: number;
  totalPages: number;
  emptyMessage: string;
  emptyIcon: ReactNode;
  countClassName: string;
  onPrevious: () => void;
  onNext: () => void;
  onViewAll: () => void;
  renderActions: (item: QueueItem) => ReactNode;
}) {
  return (
    <article className="portfolio-queue flex h-[29rem] min-w-0 flex-col rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-base font-bold text-slate-900">{title}</h2>
        </div>
        <span data-number="row" className={cn('shrink-0 text-sm font-bold tabular-nums', countClassName)}>
          {totalItems}
        </span>
      </div>

      <div className="mt-4 min-h-0 flex-1 space-y-2.5 overflow-y-auto pr-1">
        {items.length === 0 ? (
          <div className="flex h-full min-h-44 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50 px-6 text-center text-slate-500">
            {emptyIcon}
            <p className="mt-3 text-sm font-semibold">{emptyMessage}</p>
          </div>
        ) : (
          items.map((item) => (
            <div
              className="rounded-xl border border-slate-200 px-4 py-3 transition-colors hover:border-slate-300"
              key={item.installmentId}
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={cn('text-xs font-semibold', statusClass(item.statusColor))}>
                      {item.statusLabel}
                    </span>
                    <span className="text-xs text-slate-400">{item.dueRelative}</span>
                  </div>
                  <p className="mt-2 text-sm font-semibold text-slate-900">{item.debtorName}</p>
                  <p className="mt-1 text-xs text-slate-500">
                    Parcela <span data-number="row">{item.installmentNumber}/{item.loanInstallmentsCount}</span> · <span data-number="row">{formatDate(item.dueDate)}</span>
                  </p>
                </div>
                <div className="flex shrink-0 items-center justify-between gap-3 sm:flex-col sm:items-end sm:gap-2.5">
                  <p data-number="row" className="text-sm font-bold text-slate-900">{masked ? HIDDEN_AMOUNT : formatCurrency(item.amount)}</p>
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {renderActions(item)}
                  </div>
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-4">
        {totalPages > 1 ? (
          <>
            <button
              className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-40"
              disabled={page === 1}
              onClick={onPrevious}
              type="button"
            >
              Anterior
            </button>
            <span className="text-xs text-slate-500">{page} de {totalPages}</span>
            <button
              className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-40"
              disabled={page === totalPages}
              onClick={onNext}
              type="button"
            >
              Próxima
            </button>
          </>
        ) : (
          <button
            className="ml-auto inline-flex items-center gap-1.5 text-xs font-semibold text-stone-600 transition hover:text-stone-900"
            onClick={onViewAll}
            type="button"
          >
            Ver todas
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </article>
  );
}

function LoadingState() {
  return (
    <div className="mx-auto w-full max-w-[90rem] animate-pulse space-y-5" aria-label="Carregando carteira">
      <div className="h-20 rounded-2xl bg-slate-100" />
      <div className="h-64 rounded-3xl bg-slate-200" />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((item) => <div className="h-36 rounded-2xl bg-slate-100" key={item} />)}
      </div>
    </div>
  );
}

export default function CarteiraDashboardClient() {
  const router = useRouter();
  const toast = useToast();
  const { openCashAdjustmentModal } = useCashAdjustmentModal();
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [period, setPeriod] = useState<'3m' | '6m' | '12m'>('6m');
  const [chartView, setChartView] = useState<'movement' | 'evolution' | 'profit' | 'forecast'>('movement');
  const [evolutionPeriod, setEvolutionPeriod] = useState<'all' | '3m' | '6m' | '12m'>('all');
  const [profitPeriod, setProfitPeriod] = useState<'3m' | '6m' | '12m'>('6m');
  const [forecastPeriod, setForecastPeriod] = useState<'3m' | '6m' | '12m'>('6m');
  const [chartFont, setChartFont] = useState('system-ui, sans-serif');
  const [upcomingPage, setUpcomingPage] = useState(1);
  const [overduePage, setOverduePage] = useState(1);
  const [paymentItem, setPaymentItem] = useState<QueueItem | null>(null);
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentAddInterest, setPaymentAddInterest] = useState(false);
  const [paymentInterest, setPaymentInterest] = useState("");
  const [paymentKey, setPaymentKey] = useState("");
  const { accounts: financialAccounts, refresh: refreshFinancialAccounts } = useFinancialAccounts();
  const [financialAccountId, setFinancialAccountId] = useState<number | null>(null);
  const [paymentDate, setPaymentDate] = useState(todayInputValue);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('PIX');
  const [paymentSaving, setPaymentSaving] = useState(false);
  const [paymentError, setPaymentError] = useState('');
  const [financialStatementVersion, setFinancialStatementVersion] = useState(0);
  const [masked, setMasked] = useState(false);

  useEffect(() => {
    try {
      setMasked(localStorage.getItem(PRIVACY_KEY) === 'true');
    } catch {
      // O botão também funciona quando o navegador bloqueia o armazenamento.
    }
  }, []);

  function toggleVisibility() {
    const next = !masked;
    setMasked(next);
    try {
      localStorage.setItem(PRIVACY_KEY, String(next));
    } catch {
      // Sem armazenamento, a escolha vale até sair da tela.
    }
  }

  useEffect(() => {
    if (!paymentItem || paymentMethod !== 'DINHEIRO' || financialAccountId !== null) return;
    setFinancialAccountId(findCashAccountId(financialAccounts));
  }, [financialAccountId, financialAccounts, paymentItem, paymentMethod]);

  useEffect(() => {
    let active = true;
    const syncFont = () => {
      if (active) setChartFont(window.getComputedStyle(document.body).fontFamily);
    };
    syncFont();
    void document.fonts.ready.then(syncFont);
    return () => { active = false; };
  }, []);

  const fetchDashboard = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError('');

    try {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo';
      const response = await sessionFetch(`/api/dashboard?period=${period}&metric=recebido&tz=${encodeURIComponent(timezone)}`, {
        credentials: 'include',
        cache: 'no-store',
      });

      if (response.status === 401) {
        router.replace('/login');
        return;
      }

      if (!response.ok) {
        const body = await response.json().catch(() => null) as { message?: string } | null;
        throw new Error(body?.message || 'Não foi possível carregar os dados da carteira.');
      }

      const payload = await response.json() as DashboardPayload;
      setData(payload);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : 'Erro de conexão com o servidor.');
    } finally {
      setLoading(false);
    }
  }, [period, router]);

  useEffect(() => {
    void fetchDashboard();
  }, [fetchDashboard]);

  useEffect(() => {
    setUpcomingPage(1);
    setOverduePage(1);
  }, [data?.upcomingDue.length, data?.overduePayments.length]);

  const kpis = useMemo<FinancialKpis>(() => ({
    ...(data?.kpis || {} as FinancialKpis),
    ...(data?.portfolio?.kpis || {}),
  }), [data]);

  const chart = data?.portfolio?.chart || data?.chart;
  const allEvolutionPoints = data?.portfolio?.evolution?.points;
  // A série traz o resultado acumulado de cada mês até o mês atual.
  const currentResult = allEvolutionPoints?.at(-1)?.result;
  const previousResult = allEvolutionPoints?.at(-2)?.result ?? 0;
  const monthlyNetResult = currentResult == null
    ? null
    : (Math.round(currentResult * 100) - Math.round(previousResult * 100)) / 100;
  const evolutionPoints = useMemo(() => {
    const points = allEvolutionPoints || [];
    if (evolutionPeriod === 'all') return points;
    return points.slice(-Number(evolutionPeriod.replace('m', '')));
  }, [allEvolutionPoints, evolutionPeriod]);
  const totalToReceive = kpis.totalToReceive ?? kpis.totalOpenReceivable ?? 0;
  const projectedWealth = toFiniteNumber(kpis.cashBalance) + toFiniteNumber(totalToReceive);
  const totalOverdue = kpis.totalOverdue ?? kpis.openReceivableOverdue ?? 0;
  const overdueInstallmentsCount = kpis.overdueInstallmentsCount ?? data?.dailySummary.overdue.count ?? 0;
  const cashAdded = data?.cashAdjustment?.added ?? 0;
  const cashWithdrawn = data?.cashAdjustment?.withdrawn ?? 0;
  const cashAdjustmentNet = data?.cashAdjustment?.net ?? kpis.cashAdjustmentNet ?? 0;
  const lostCapitalRate = kpis.totalOriginated > 0
    ? (toFiniteNumber(kpis.lostPrincipal) / kpis.totalOriginated) * 100
    : 0;
  const monthlyProfitTrend = data?.portfolio?.kpiCards?.profitThisMonth;
  const forecastPoints = data?.portfolio?.forecast?.points;
  const isForecast = chartView === 'forecast';
  const chartPeriod = { movement: period, evolution: evolutionPeriod, profit: profitPeriod, forecast: forecastPeriod }[chartView];
  const visibleForecast = useMemo(() => (
    forecastPoints?.slice(0, parseInt(forecastPeriod, 10)) ?? []
  ), [forecastPoints, forecastPeriod]);
  const monthlyProfitPoints = useMemo(() => (
    monthlyProfitTrend?.series.slice(-parseInt(profitPeriod, 10)) ?? []
  ), [monthlyProfitTrend, profitPeriod]);

  const upcomingItems = data?.upcomingDue || [];
  const overdueItems = data?.overduePayments || [];
  const upcomingTotalPages = Math.max(1, Math.ceil(upcomingItems.length / QUEUE_PAGE_SIZE));
  const overdueTotalPages = Math.max(1, Math.ceil(overdueItems.length / QUEUE_PAGE_SIZE));
  const pagedUpcoming = upcomingItems.slice((upcomingPage - 1) * QUEUE_PAGE_SIZE, upcomingPage * QUEUE_PAGE_SIZE);
  const pagedOverdue = overdueItems.slice((overduePage - 1) * QUEUE_PAGE_SIZE, overduePage * QUEUE_PAGE_SIZE);

  const chartData = useMemo(() => ({
    labels: chart?.points.map((point) => point.label) || [],
    datasets: [
      {
        label: 'Emprestado',
        data: chart?.points.map((point) => point.loaned || 0) || [],
        backgroundColor: '#4F7EF7',
        borderRadius: 6,
        maxBarThickness: 30,
      },
      {
        label: 'Recebido',
        data: chart?.points.map((point) => point.received || point.value || 0) || [],
        backgroundColor: '#4f8a70',
        borderRadius: 6,
        maxBarThickness: 34,
      },
      {
        label: 'A receber',
        data: chart?.points.map((point) => point.open || 0) || [],
        backgroundColor: '#8293a9',
        borderRadius: 6,
        maxBarThickness: 34,
      },
      {
        label: 'Vencido',
        data: chart?.points.map((point) => point.overdue || 0) || [],
        backgroundColor: '#fb7185',
        borderRadius: 6,
        maxBarThickness: 34,
      },
      {
        label: 'Perdido',
        data: chart?.points.map((point) => point.lost || 0) || [],
        backgroundColor: '#b45309',
        borderRadius: 6,
        maxBarThickness: 34,
      },
    ],
  }), [chart]);

  const evolutionData = useMemo(() => ({
    labels: evolutionPoints.map((point) => point.label),
    datasets: [
      {
        label: 'Dinheiro investido',
        data: evolutionPoints.map((point) => point.invested),
        borderColor: '#4F7EF7',
        pointBackgroundColor: '#4F7EF7',
        pointBorderColor: '#ffffff',
        pointBorderWidth: 2,
        pointRadius: evolutionPoints.length > 48 ? 1 : 3,
        pointHoverRadius: 5,
        pointHitRadius: 16,
        borderWidth: 2.5,
        borderDash: [5, 4],
        tension: 0,
      },
      {
        label: 'Capital com ganhos',
        data: evolutionPoints.map((point) => point.capital),
        borderColor: '#4f8a70',
        pointBackgroundColor: '#4f8a70',
        pointBorderColor: '#ffffff',
        pointBorderWidth: 2,
        pointRadius: evolutionPoints.length > 48 ? 1 : 3,
        pointHoverRadius: 5,
        pointHitRadius: 16,
        borderWidth: 2.5,
        tension: 0,
      },
    ],
  }), [evolutionPoints]);

  const forecastChartData = useMemo(() => ({
    labels: visibleForecast.map(point => point.label),
    datasets: [
      {
        label: 'Capital a receber',
        data: visibleForecast.map(point => point.principal),
        backgroundColor: '#4F7EF7',
        borderRadius: 6,
        maxBarThickness: 34,
      },
      {
        label: 'Juros previstos',
        data: visibleForecast.map(point => point.interest),
        backgroundColor: '#4f8a70',
        borderRadius: 6,
        maxBarThickness: 34,
      },
    ],
  }), [visibleForecast]);

  const monthlyProfitChartData = useMemo(() => ({
    labels: monthlyProfitPoints.map((point) => point.label),
    datasets: [{
      label: 'Lucro realizado',
      data: monthlyProfitPoints.map((point) => point.value),
      backgroundColor: monthlyProfitPoints.map((_, index) => (
        index === monthlyProfitPoints.length - 1 ? '#047857' : '#a7d8c3'
      )),
      borderRadius: 5,
      maxBarThickness: 80,
    }],
  }), [monthlyProfitPoints]);

  const monthlyChartOptions = useMemo<ChartOptions<'bar'>>(() => ({
    responsive: true,
    maintainAspectRatio: false,
    interaction: isForecast ? { mode: 'index', intersect: false } : { mode: 'nearest', intersect: true },
    font: { family: chartFont, size: 14 },
    plugins: {
      legend: { display: false },
      tooltip: {
        ...chartTooltip(chartFont),
        ...(isForecast && { footerFont: { family: chartFont, size: 14, weight: 'bold' as const } }),
        callbacks: {
          label: (context) => tooltipAmount(context.chart.width, context.dataset.label ?? '', context.parsed.y),
          footer: (items) => isForecast && items.length
            ? tooltipAmount(items[0].chart.width, 'Total previsto', visibleForecast[items[0].dataIndex].value)
            : '',
        },
      },
    },
    scales: {
      x: {
        grid: { display: false },
        border: { display: false },
        ticks: isForecast ? {
          ...chartTicks(chartFont),
          autoSkip: false,
          maxRotation: 90,
          callback: (index) => {
            const point = visibleForecast[Number(index)];
            return `${point.label.slice(0, 3)}/${point.month.slice(2, 4)}`;
          },
        } : chartTicks(chartFont),
      },
      y: {
        beginAtZero: true,
        border: { display: false },
        grid: { color: '#c4cedb' },
        ticks: {
          ...chartTicks(chartFont),
          callback: (value) => formatCompactCurrency(value),
        },
      },
    },
  }), [chartFont, isForecast, visibleForecast]);

  const chartOptions = useMemo<ChartOptions<'bar'>>(() => ({
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: 'index', intersect: false },
    font: { family: chartFont, size: 14 },
    plugins: {
      legend: { display: false },
      tooltip: {
        ...chartTooltip(chartFont),
        callbacks: {
          label: (context) => `${context.dataset.label}: ${formatCurrency(context.parsed.y)}`,
        },
      },
    },
    scales: {
      x: {
        grid: { display: false },
        border: { display: false },
        ticks: chartTicks(chartFont),
      },
      y: {
        beginAtZero: true,
        border: { display: false },
        grid: { color: '#c4cedb' },
        ticks: {
          ...chartTicks(chartFont),
          callback: (value) => formatCompactCurrency(value),
        },
      },
    },
  }), [chartFont]);

  const evolutionOptions = useMemo<ChartOptions<'line'>>(() => ({
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: 'index', intersect: false },
    font: { family: chartFont, size: 14 },
    plugins: {
      legend: { display: false },
      tooltip: {
        ...chartTooltip(chartFont),
        callbacks: {
          label: (context) => tooltipAmount(context.chart.width, context.dataset.label ?? '', context.parsed.y),
          afterBody: (items) => items.length > 0
            ? tooltipAmount(items[0].chart.width, 'Resultado acumulado', evolutionPoints[items[0].dataIndex]?.result)
            : '',
        },
      },
    },
    scales: {
      x: {
        grid: { display: false },
        border: { display: false },
        ticks: {
          ...chartTicks(chartFont),
          autoSkip: true,
          maxTicksLimit: 8,
          maxRotation: 0,
        },
      },
      y: {
        beginAtZero: true,
        border: { display: false },
        grid: { color: '#c4cedb' },
        ticks: {
          ...chartTicks(chartFont),
          callback: (value) => formatCompactCurrency(value),
        },
      },
    },
  }), [evolutionPoints, chartFont]);

  function goToInstallments(filters?: { period?: string; status?: string }) {
    const params = new URLSearchParams();
    if (filters?.period) params.set('period', filters.period);
    if (filters?.status) params.set('status', filters.status);
    router.push(params.size ? `/app/parcelas?${params}` : '/app/parcelas');
  }

  function normalizeWhatsAppPhone(rawPhone: string) {
    const digits = String(rawPhone || '').replace(/\D/g, '');
    if (digits.startsWith('55') && digits.length >= 12) return digits;
    if (digits.length === 10 || digits.length === 11) return `55${digits}`;
    return digits.length > 11 ? digits : '';
  }

  function handleWhatsApp(item: QueueItem) {
    const phone = normalizeWhatsAppPhone(item.phone);
    if (!phone) {
      toast.error('Cadastre um telefone válido para este cliente.', 'WhatsApp indisponível');
      return;
    }

    const message = `Olá, ${item.debtorName}. A parcela de ${formatCurrency(item.amount)}, vencida em ${formatDate(item.dueDate)}, está em aberto. Chave PIX: ${item.pixKey || 'não informada'}.`;
    const openedWindow = window.open(`https://wa.me/${phone}?text=${encodeURIComponent(message)}`, '_blank', 'noopener,noreferrer');
    if (openedWindow) openedWindow.opener = null;
  }

  function openPaymentModal(item: QueueItem) {
    setPaymentKey(crypto.randomUUID());
    setPaymentAmount(formatCurrencyInputFromNumber(item.amount));
    setPaymentAddInterest(false);
    setPaymentInterest("");
    setFinancialAccountId(null);
    void refreshFinancialAccounts();
    setPaymentItem(item);
    setPaymentDate(todayInputValue());
    setPaymentMethod((['PIX', 'DINHEIRO', 'TRANSFERENCIA', 'CARTAO'].includes(item.paymentMethod)
      ? item.paymentMethod
      : 'PIX') as PaymentMethod);
    setPaymentError('');
  }

  function closePaymentModal() {
    if (paymentSaving) return;
    setPaymentItem(null);
    setPaymentError('');
  }

  async function handleMarkPaid() {
    const parsedAmount = parseCurrencyInput(paymentAmount);
    const extraAmount = paymentAddInterest ? parseCurrencyInput(paymentInterest) : 0;
    if (!paymentItem || !paymentDate || !financialAccountId || !Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setPaymentError('Informe o valor, a data e a conta de destino.');
      return;
    }
    if (paymentAddInterest && (!Number.isFinite(extraAmount) || extraAmount <= 0 || Math.abs(parsedAmount - paymentItem.amount) > 0.005)) {
      setPaymentError('Para adicionar juros, quite o saldo em aberto e informe um valor de juros válido.');
      return;
    }
    if (!isPaymentAmountWithinBalance(paymentAmount, paymentItem.amount)) {
      setPaymentError(`O valor recebido não pode ultrapassar ${formatCurrency(paymentItem.amount)}.`);
      return;
    }
    if (paymentDate > todayInputValue()) {
      setPaymentError('A data do pagamento não pode ser futura.');
      return;
    }

    setPaymentSaving(true);
    setPaymentError('');

    try {
      const response = await sessionFetch('/api/payments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          loanId: paymentItem.loanId,
          financialAccountId,
          installmentId: paymentItem.installmentId,
          amount: Math.round((parsedAmount + extraAmount) * 100) / 100,
          extraAmount,
          idempotencyKey: paymentKey,
          paymentDate,
          method: paymentMethod,
          notes: 'Recebimento registrado pela Carteira',
        }),
      });

      const body = await response.json().catch(() => null) as { message?: string } | null;
      if (!response.ok) throw new Error(body?.message || 'Não foi possível baixar a parcela.');

      const fullyPaid = parsedAmount >= paymentItem.amount - 0.005;
      setPaymentItem(null);
      toast.success(
        paymentAddInterest ? 'A parcela foi quitada com os juros informados.' : fullyPaid ? 'A parcela foi quitada e o saldo em aberto chegou a zero.' : 'O recebimento foi abatido do saldo em aberto.',
        fullyPaid ? 'Parcela quitada' : 'Pagamento parcial registrado',
      );
      await fetchDashboard(true);
    } catch (nextError) {
      setPaymentError(nextError instanceof Error ? nextError.message : 'Não foi possível baixar a parcela.');
    } finally {
      setPaymentSaving(false);
    }
  }

  const interestAmount = paymentAddInterest ? parseCurrencyInput(paymentInterest) : 0;
  const interestValid = !paymentAddInterest || (
    Number.isFinite(interestAmount)
    && interestAmount > 0
    && paymentItem !== null
    && Math.abs(parseCurrencyInput(paymentAmount) - paymentItem.amount) <= 0.005
  );

  if (loading && !data) return <LoadingState />;

  if (!data) {
    return (
      <div className="mx-auto flex min-h-[55vh] w-full max-w-xl items-center justify-center">
        <div className="w-full rounded-2xl border border-rose-200 bg-white p-6 text-center">
          <AlertCircle className="mx-auto h-8 w-8 text-rose-500" />
          <h1 className="mt-3 text-lg font-bold text-slate-900">Não foi possível abrir a Carteira</h1>
          <p className="mt-2 text-sm text-slate-500">{error || 'Tente carregar os dados novamente.'}</p>
          <button
            className="mt-5 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition"
            onClick={() => void fetchDashboard()}
            type="button"
          >
            Tentar novamente
          </button>
        </div>
      </div>
    );
  }

  const hasChartData = chartData.datasets.some((dataset) => dataset.data.some((value) => toFiniteNumber(value) > 0));
  const hasEvolutionData = evolutionPoints.length > 0;
  const displayCurrency = masked ? () => HIDDEN_AMOUNT : formatCurrency;
  const displayPercent = masked ? () => '••••%' : formatPercent;
  const visibilityLabel = masked ? 'Mostrar valores da carteira' : 'Ocultar valores da carteira';
  const sensitiveAction = masked ? { disabled: true, title: 'Mostre os valores da carteira para continuar.' } : {};
  const hasMonthlyData = isForecast
    ? visibleForecast.some(point => point.value > 0)
    : chartView === 'profit' && monthlyProfitPoints.length > 0;
  const emptyChartMessage = {
    movement: 'Sem movimentação no período',
    evolution: 'Sem movimentos financeiros para mostrar a evolução.',
    profit: 'Ainda não há histórico de lucro para exibir.',
    forecast: forecastPoints ? 'Sem recebimentos previstos no período.' : 'Previsão de recebimentos indisponível.',
  }[chartView];

  return (
    <div className={cn('mobile-page portfolio-page mx-auto w-full max-w-[90rem] space-y-5 pb-24 lg:pb-8', styles.wallet)}>
      <PageHeader title="Carteira" />

      {error ? (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <span>{error}</span>
          <button className="shrink-0 font-semibold underline" onClick={() => void fetchDashboard(true)} type="button">
            Tentar novamente
          </button>
        </div>
      ) : null}

      <section className="portfolio-balance overflow-hidden rounded-3xl border border-slate-200 bg-white">
        <div className="grid grid-cols-1 gap-6 p-5 sm:p-7 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] xl:items-end lg:p-8">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-600">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-600">
                <Landmark className="h-4 w-4" />
              </span>
              Saldo disponível
            </div>
            <div className="mt-2.5 flex items-center gap-3 md:mt-4">
              <p data-number="balance" className={cn(
                'min-w-0 break-words text-4xl font-bold tracking-[-0.04em] sm:text-5xl',
                !masked && kpis.cashBalance < 0 ? 'text-rose-600' : 'text-slate-950',
              )}>
                {displayCurrency(kpis.cashBalance)}
              </p>
              <button
                type="button"
                aria-label={visibilityLabel}
                title={visibilityLabel}
                className="relative shrink-0 rounded text-blue-700 before:absolute before:-inset-2.5 hover:text-blue-900 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-700"
                onClick={toggleVisibility}
              >
                {masked ? <Eye aria-hidden="true" size={22} /> : <EyeOff aria-hidden="true" size={22} />}
              </button>
            </div>
            <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm font-medium text-slate-600">
              <span>Patrimônio projetado</span>
              <span data-number="secondary" className="text-blue-700">{displayCurrency(projectedWealth)}</span>
            </div>
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <button
                className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                {...sensitiveAction}
                onClick={() => openCashAdjustmentModal({ onSuccess: () => void fetchDashboard(true) })}
                type="button"
              >
                <Banknote className="h-4 w-4" />
                Alterar caixa
              </button>
            </div>
          </div>

          <div className="grid min-w-0 gap-2.5 sm:grid-cols-2">
            <HeroStat label="Total já emprestado" value={displayCurrency(kpis.totalOriginated)} />
            <HeroStat label="Dinheiro adicionado" value={displayCurrency(cashAdded)} />
            <HeroStat label="Dinheiro retirado" value={displayCurrency(cashWithdrawn)} />
            <div className="min-w-0 rounded-xl border border-slate-200 bg-slate-100 px-4 py-3">
              <p className="text-xs font-medium text-slate-600">Aporte líquido</p>
              <p data-number="secondary" className={cn('mt-1 break-words text-lg font-bold tracking-tight', !masked && cashAdjustmentNet < 0 ? 'text-rose-600' : 'text-slate-950')}>
                {displayCurrency(cashAdjustmentNet)}
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className="portfolio-deadlines grid gap-3 xl:grid-cols-3">
        <DeadlineCard
          count={data.dailySummary.dueToday.count}
          icon={<Clock3 className="h-5 w-5" />}
          label="Vence hoje"
          onClick={() => goToInstallments({ period: 'today', status: 'pendente' })}
          value={displayCurrency(data.dailySummary.dueToday.totalValue)}
        />
        <DeadlineCard
          count={data.dailySummary.next7Days.count}
          icon={<CalendarDays className="h-5 w-5" />}
          label="Próximos 7 dias"
          onClick={() => goToInstallments({ period: 'next7', status: 'pendente' })}
          tone="blue"
          value={displayCurrency(data.dailySummary.next7Days.totalValue)}
        />
        <DeadlineCard
          count={data.dailySummary.overdueThisMonth.count}
          icon={<ShieldAlert className="h-5 w-5" />}
          label="Vencido no mês"
          onClick={() => goToInstallments({ period: 'month_current', status: 'atrasado' })}
          tone="rose"
          value={displayCurrency(data.dailySummary.overdueThisMonth.totalValue)}
        />
      </section>

      <FinancialAccountsPanel masked={masked} key={kpis.cashBalance} onMovementsChanged={() => setFinancialStatementVersion((current) => current + 1)} />

      <section className="portfolio-metrics grid gap-3 sm:grid-cols-2 min-[1560px]:grid-cols-4">
        <MetricCard
          icon={<BriefcaseBusiness className="h-5 w-5" />}
          label="Capital exposto"
          note="Valor do principal que ainda não retornou ao caixa. Não inclui juros futuros."
          value={displayCurrency(kpis.totalLoaned)}
        />
        <MetricCard
          icon={<CircleDollarSign className="h-5 w-5" />}
          label="Total a receber"
          note="Soma do principal e dos juros de todas as parcelas ainda abertas."
          detail={<><span data-number="row">{displayCurrency(kpis.contractedInterestOutstanding)}</span> em juros futuros</>}
          tone="slate"
          value={displayCurrency(totalToReceive)}
        />
        <MetricCard
          icon={<CheckCircle2 className="h-5 w-5" />}
          label="Valor recebido"
          detail={<><span data-number="row">{displayCurrency(kpis.receivedThisMonth)}</span> recebido no mês</>}
          tone="emerald"
          value={displayCurrency(kpis.totalReceived)}
        />
        <MetricCard
          icon={<TrendingUp className="h-5 w-5" />}
          label="Lucro realizado"
          note="Somente juros efetivamente recebidos; principal devolvido não entra no lucro."
          tone="emerald"
          value={displayCurrency(kpis.profitTotal)}
        />
      </section>

      <MonthlyReceipts
        masked={masked}
        received={kpis.receivedThisMonth}
        upcoming={chart?.points.at(-1)?.open ?? 0}
        overdue={data.dailySummary.overdueThisMonth.totalValue}
      />

      <section className="portfolio-analysis grid gap-4 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,.8fr)]">
        <article className="rounded-2xl border border-rose-200 bg-rose-50/60 p-4 sm:p-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <div className="flex items-center gap-2 text-rose-700">
                <ShieldAlert className="h-5 w-5" />
                <h2 className="font-bold">Inadimplência</h2>
              </div>
            </div>
            <button
              className="inline-flex items-center gap-2 self-start rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-100"
              onClick={() => goToInstallments({ status: 'atrasado' })}
              type="button"
            >
              Ver cobranças
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="mt-5 grid gap-5 sm:grid-cols-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <p className="text-xs font-semibold text-rose-700">Capital em risco</p>
                <InfoHint text="Principal ainda não recebido dos empréstimos com pelo menos uma parcela vencida. Não inclui juros." />
              </div>
              <p data-number="card" className="mt-1 break-words text-3xl font-bold tracking-tight text-rose-700">{displayCurrency(kpis.capitalAtRisk ?? 0)}</p>
            </div>
            <div className="min-w-0 sm:border-l sm:border-rose-200 sm:pl-5">
              <div className="flex items-center gap-1.5">
                <p className="text-xs font-semibold text-slate-500">Valor das parcelas vencidas</p>
                <InfoHint text="Saldo das parcelas vencidas e não pagas, incluindo o principal e os juros previstos nelas." />
              </div>
              <p data-number="card" className="mt-1 break-words text-2xl font-bold tracking-tight text-slate-900">{displayCurrency(totalOverdue)}</p>
            </div>
          </div>
          <div className="mt-5 grid gap-4 border-t border-rose-200 pt-4 sm:grid-cols-3">
            <RiskStat label="Parcelas vencidas" value={String(overdueInstallmentsCount)} />
            <RiskStat label="Clientes em atraso" value={String(kpis.overdueClientsCount ?? 0)} />
            <RiskStat
              label="Taxa de inadimplência"
              note="Capital em risco dividido pelo capital exposto em todos os empréstimos ativos."
              value={displayPercent(kpis.delinquencyRate)}
            />
          </div>
        </article>

        <article className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
          <div className="flex items-center gap-2 text-slate-900">
            <TrendingUp className="h-5 w-5 text-emerald-700" />
            <h2 className="font-bold">ROI do proprietário</h2>
            <InfoHint text={`(Caixa + capital exposto + retirado − adicionado) ÷ total adicionado (${displayCurrency(data.cashAdjustment?.added ?? 0)}). Não inclui juros futuros.`} />
          </div>
          <p data-number="card" className="mt-3 text-3xl font-bold tracking-tight text-slate-900">{displayPercent(kpis.ownerRoiRate)}</p>
          <p className="mt-1 text-xs text-slate-500">
            <span className={cn('font-semibold', masked ? 'text-slate-500' : kpis.ownerGain < 0 ? 'text-rose-700' : 'text-emerald-700')}>
              <span data-number="row">{displayCurrency(kpis.ownerGain)}</span> de resultado líquido
            </span>
            {' '}sobre o total aportado.
          </p>
          <div className="mt-4 grid grid-cols-2 gap-2.5 border-t border-slate-100 pt-4">
            <div>
              <p className="text-xs text-slate-500">Resultado líquido no mês</p>
              <p data-number="secondary" className={cn('mt-1 font-bold', masked ? 'text-slate-500' : (monthlyNetResult ?? 0) < 0 ? 'text-rose-700' : 'text-emerald-700')}>
                {monthlyNetResult == null ? '—' : displayCurrency(monthlyNetResult)}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Retorno dos empréstimos</p>
              <p data-number="secondary" className="mt-1 font-bold text-slate-900">{displayPercent(kpis.roiRate)}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Juros no mês</p>
              <p data-number="secondary" className="mt-1 font-bold text-slate-900">{displayCurrency(kpis.profitThisMonth)}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Juros no mês anterior</p>
              <p data-number="secondary" className="mt-1 font-bold text-slate-900">
                {monthlyProfitTrend?.previousValue != null ? displayCurrency(monthlyProfitTrend.previousValue) : '—'}
              </p>
            </div>
          </div>
        </article>

        <article className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 xl:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900">Perdas registradas</h2>
            <button
              type="button"
              onClick={() => router.push('/app/emprestimos?status=perdido')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 hover:text-slate-950"
            >
              Ver perdas <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            <div>
              <div className="flex items-center gap-1.5 text-xs text-slate-500">
                Capital perdido
                <InfoHint text="Principal emprestado ainda não recuperado na data da baixa. Não inclui juros previstos." />
              </div>
              <p data-number="secondary" className="mt-1 text-xl font-bold text-slate-900">{displayCurrency(kpis.lostPrincipal ?? 0)}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Empréstimos perdidos</p>
              <p data-number="secondary" className="mt-1 text-xl font-bold text-slate-900">{kpis.lostLoansCount ?? 0}</p>
            </div>
            <div>
              <div className="flex items-center gap-1.5 text-xs text-slate-500">
                Capital perdido (%)
                <InfoHint text="Capital perdido dividido pelo total já emprestado, considerando apenas o principal dos empréstimos liberados. Não inclui juros." />
              </div>
              <p data-number="secondary" className="mt-1 text-xl font-bold text-slate-900">{displayPercent(lostCapitalRate)}</p>
            </div>
          </div>
        </article>
      </section>

      <section>
        <article className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="min-w-0">
              <AppSelect
                label="Gráfico da carteira"
                onChange={(value) => setChartView(value as typeof chartView)}
                options={[
                  { value: 'movement', label: 'Movimento da carteira' },
                  { value: 'evolution', label: 'Evolução da carteira' },
                  { value: 'profit', label: 'Evolução do lucro' },
                  { value: 'forecast', label: 'Previsão de recebimentos' },
                ]}
                value={chartView}
                variant="heading"
              />
            </h2>
            <AppSelect
              align="end"
              className="w-full shrink-0 sm:w-auto"
              label="Período do gráfico"
              onChange={(value) => {
                if (chartView === 'movement') setPeriod(value as '3m' | '6m' | '12m');
                else if (chartView === 'evolution') setEvolutionPeriod(value as 'all' | '3m' | '6m' | '12m');
                else if (isForecast) setForecastPeriod(value as typeof forecastPeriod);
                else setProfitPeriod(value as '3m' | '6m' | '12m');
              }}
              options={[
                ...(chartView === 'evolution' ? [{ value: 'all', label: 'Desde o início' }] : []),
                { value: '3m', label: '3 meses' },
                { value: '6m', label: '6 meses' },
                { value: '12m', label: '12 meses' },
              ]}
              value={chartPeriod}
            />
          </div>

          <div className="relative mt-4 h-[280px] min-w-0 sm:h-[320px]">
            {masked ? (
              <div className="flex h-full items-center justify-center gap-2 text-sm text-slate-500">
                <EyeOff aria-hidden="true" size={18} /> Valores ocultos
              </div>
            ) : chartView === 'movement' && hasChartData ? (
              <Bar aria-label="Movimento mensal da carteira em reais" data={chartData} options={chartOptions} role="img" />
            ) : chartView === 'evolution' && hasEvolutionData ? (
              <Line aria-label="Evolução mensal do dinheiro investido e do capital com ganhos em reais" data={evolutionData} options={evolutionOptions} role="img" />
            ) : hasMonthlyData ? (
              <Bar
                key={chartView}
                plugins={isForecast ? [forecastBarSpacing] : []}
                aria-label={isForecast
                  ? `Previsão de recebimentos em reais por mês, incluindo o mês atual, por ${parseInt(forecastPeriod, 10)} meses`
                  : `Lucro realizado nos últimos ${profitPeriod.replace('m', '')} meses em reais`}
                data={isForecast ? forecastChartData : monthlyProfitChartData}
                options={monthlyChartOptions}
                role="img"
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 text-center text-slate-500">
                <TrendingUp className="h-8 w-8 text-slate-300" />
                <p className="mt-3 text-sm font-semibold">{emptyChartMessage}</p>
              </div>
            )}
          </div>
          {masked ? null : chartView === 'movement' ? (
            <div className="mt-3 flex flex-wrap gap-4 text-xs font-medium text-slate-500">
              <span className="inline-flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-sm bg-[#4F7EF7]" />Emprestado</span>
              <span className="inline-flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-sm bg-[#4f8a70]" />Recebido</span>
              <span className="inline-flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-sm bg-[#8293a9]" />A receber</span>
              <span className="inline-flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-sm bg-rose-400" />Vencido</span>
              <span className="inline-flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-sm bg-[#b45309]" />Perdido</span>
            </div>
          ) : chartView === 'evolution' && hasEvolutionData ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
              <div className="flex flex-wrap items-center gap-4 font-medium">
                <span className="inline-flex items-center gap-2"><span className="w-5 border-t-2 border-dashed border-[#4F7EF7]" />Dinheiro investido</span>
                <span className="inline-flex items-center gap-2"><span className="h-0.5 w-5 rounded-full bg-[#4f8a70]" />Capital com ganhos</span>
                <InfoHint text="Dinheiro investido é a soma das adições menos as retiradas. Capital com ganhos inclui os juros recebidos e desconta as despesas financeiras registradas. O histórico usa a data de cada movimento." />
              </div>
              <span>Mês atual: posição de hoje.</span>
            </div>
          ) : isForecast && forecastPoints ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
              <div className="flex flex-wrap gap-4 font-medium">
                {forecastChartData.datasets.map(dataset => (
                  <span key={dataset.label} className="inline-flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: dataset.backgroundColor }} />
                    {dataset.label}
                  </span>
                ))}
              </div>
              <span>Saldos de parcelas a vencer a partir de hoje, sem atrasados. Os valores podem mudar.</span>
            </div>
          ) : chartView === 'profit' && monthlyProfitTrend ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
              <span>Mês atual: lucro realizado até hoje.</span>
              <span>
                <span data-number="row">{displayCurrency(kpis.profitThisMonth)}</span> neste mês até agora, frente a{' '}
                <span data-number="row">{displayCurrency(monthlyProfitTrend.previousValue)}</span> no mês anterior.
              </span>
            </div>
          ) : null}
        </article>
      </section>

      <section className="grid gap-4 min-[1400px]:grid-cols-2">
        <QueuePanel
          masked={masked}
          countClassName="text-slate-700"
          emptyIcon={<CalendarDays className="h-8 w-8 text-slate-300" />}
          emptyMessage="Nenhum vencimento próximo."
          items={pagedUpcoming}
          onNext={() => setUpcomingPage((current) => Math.min(upcomingTotalPages, current + 1))}
          onPrevious={() => setUpcomingPage((current) => Math.max(1, current - 1))}
          onViewAll={() => goToInstallments({ period: 'next7', status: 'pendente' })}
          page={upcomingPage}
          renderActions={(item) => (
            <button
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50"
              {...sensitiveAction}
              onClick={() => openPaymentModal(item)}
              type="button"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              Baixar parcela
            </button>
          )}
          title="Próximos vencimentos"
          totalItems={upcomingItems.length}
          totalPages={upcomingTotalPages}
        />

        <QueuePanel
          masked={masked}
          countClassName="text-rose-700"
          emptyIcon={<CheckCircle2 className="h-8 w-8 text-emerald-400" />}
          emptyMessage="Nenhuma cobrança em atraso."
          items={pagedOverdue}
          onNext={() => setOverduePage((current) => Math.min(overdueTotalPages, current + 1))}
          onPrevious={() => setOverduePage((current) => Math.max(1, current - 1))}
          onViewAll={() => goToInstallments({ status: 'atrasado' })}
          page={overduePage}
          renderActions={(item) => (
            <>
              <button
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 transition hover:border-emerald-200 hover:bg-emerald-50 hover:text-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                {...sensitiveAction}
                onClick={() => handleWhatsApp(item)}
                type="button"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                Cobrar
              </button>
              <button
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50"
                {...sensitiveAction}
                onClick={() => openPaymentModal(item)}
                type="button"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Baixar parcela
              </button>
            </>
          )}
          title="Cobranças em atraso"
          totalItems={overdueItems.length}
          totalPages={overdueTotalPages}
        />
      </section>

      <FinancialStatementPanel compact masked={masked} key={`${kpis.cashBalance}-${financialStatementVersion}`} />

      <ModalBase
        footer={(
          <>
            <ModalBtnGhost disabled={paymentSaving} onClick={closePaymentModal}>Cancelar</ModalBtnGhost>
            <ModalBtnPrimary disabled={paymentSaving || !paymentItem || !isPaymentAmountWithinBalance(paymentAmount, paymentItem.amount) || !interestValid || !financialAccountId} onClick={() => void handleMarkPaid()} variant="emerald">
              {paymentSaving ? "Salvando..." : "Confirmar"}
            </ModalBtnPrimary>
          </>
        )}
        onClose={closePaymentModal}
        open={Boolean(paymentItem)}
        size="max-w-md"
        subtitle="A baixa atualiza o caixa, o saldo a receber e os indicadores da carteira."
        title="Baixar parcela"
      >
        {paymentItem ? (
          <div className="space-y-4">
            <ModalBalance
              label="Saldo em aberto"
              value={formatCurrency(paymentItem.amount)}
              heading={<div><p className="font-semibold">{paymentItem.debtorName}</p><p className="text-xs">Parcela {paymentItem.installmentNumber}/{paymentItem.loanInstallmentsCount}</p></div>}
            />
            <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={paymentAddInterest}
                disabled={paymentSaving}
                onChange={(event) => {
                  setPaymentAddInterest(event.target.checked);
                  setPaymentInterest("");
                  setPaymentError("");
                }}
                className="h-4 w-4 accent-blue-600"
              />
              Adicionar juros?
            </label>
            {paymentAddInterest ? (
              <ModalField label="Valor dos juros (R$)">
                <input
                  className={modalInputClass}
                  disabled={paymentSaving}
                  inputMode="decimal"
                  maxLength={24}
                  placeholder="0,00"
                  type="text"
                  value={paymentInterest}
                  onChange={(event) => {
                    setPaymentInterest(formatCurrencyInput(event.target.value));
                    setPaymentError("");
                  }}
                />
                {paymentAmount && Math.abs(parseCurrencyInput(paymentAmount) - paymentItem.amount) > 0.005 ? (
                  <span className="mt-1.5 block text-[11px] font-medium normal-case tracking-normal text-red-600">
                    Para adicionar juros, receba o saldo em aberto integralmente.
                  </span>
                ) : null}
              </ModalField>
            ) : null}

            <ModalField label="Data do recebimento">
              <input className={modalInputClass} disabled={paymentSaving} max={todayInputValue()} onChange={(event) => setPaymentDate(event.target.value)} type="date" value={paymentDate} />
            </ModalField>
            <ModalField label="Valor recebido (R$)">
              <input
                aria-invalid={Boolean(paymentAmount) && !isPaymentAmountWithinBalance(paymentAmount, paymentItem.amount)}
                className={`${modalInputClass} aria-[invalid=true]:border-red-400 aria-[invalid=true]:focus:border-red-500 aria-[invalid=true]:focus:ring-red-500/15`}
                disabled={paymentSaving}
                inputMode="decimal"
                maxLength={24}
                placeholder="0,00"
                type="text"
                value={paymentAmount}
                onChange={(event) => {
                  setPaymentAmount(formatCurrencyInput(event.target.value));
                  setPaymentError('');
                }}
              />
              {paymentAmount && !isPaymentAmountWithinBalance(paymentAmount, paymentItem.amount) ? (
                <span className="mt-1.5 block text-[11px] font-medium normal-case tracking-normal text-red-600">
                  Informe um valor entre R$ 0,01 e {formatCurrency(paymentItem.amount)}.
                </span>
              ) : null}
            </ModalField>
            <FinancialAccountSelect accounts={financialAccounts} value={financialAccountId} onChange={setFinancialAccountId} label="Conta de destino" />

            <ModalField label="Forma de pagamento">
              <select className={modalInputClass} disabled={paymentSaving} onChange={(event) => {
                const method = event.target.value as PaymentMethod;
                setPaymentMethod(method);
                const cashAccountId = method === 'DINHEIRO' ? findCashAccountId(financialAccounts) : null;
                if (cashAccountId !== null) setFinancialAccountId(cashAccountId);
              }} value={paymentMethod}>
                <option value="PIX">PIX</option>
                <option value="DINHEIRO">Dinheiro</option>
                <option value="TRANSFERENCIA">Transferência</option>
              </select>
            </ModalField>

            {paymentError ? (
              <div className="flex gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-700">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{paymentError}</span>
              </div>
            ) : null}
          </div>
        ) : null}
      </ModalBase>
    </div>
  );
}
