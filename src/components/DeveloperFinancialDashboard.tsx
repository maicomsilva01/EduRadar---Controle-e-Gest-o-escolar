import React, { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  BarChart3,
  CalendarClock,
  CreditCard,
  Download,
  QrCode,
  Receipt,
  RefreshCw,
  Search,
  SlidersHorizontal,
  TrendingUp,
} from 'lucide-react';
import {
  DEFAULT_EXPIRATION_DAYS,
  DEFAULT_MONTHLY_PRICE_CENTS,
  formatCurrencyBrl,
} from '../services/authRbacService';
import {
  BillingPaymentMethod,
  BillingPaymentRecord,
  DeveloperAdminStatus,
} from '../types';

interface DeveloperFinancialDashboardProps {
  payments: BillingPaymentRecord[];
  devStatus: DeveloperAdminStatus | null;
  loading: boolean;
  onRefresh: () => void;
  onOpenPlanSettings: () => void;
}

type PeriodRange = '3m' | '6m' | '12m' | 'all';
type MethodFilter = 'all' | BillingPaymentMethod;
type ChartMode = 'stacked_bars' | 'cumulative_area';

interface MonthlyRevenuePoint {
  monthKey: string;
  monthLabel: string;
  stripeSubscriptionReais: number;
  stripeCardReais: number;
  creditRecurringReais: number;
  creditSingleReais: number;
  debitReais: number;
  pixReais: number;
  totalReais: number;
  cumulativeReais: number;
  txCount: number;
}

const METHOD_LABELS: Record<BillingPaymentMethod, string> = {
  stripe_subscription: 'Stripe Assinatura',
  stripe_card: 'Stripe Avulso',
  credit_recurring: 'Crédito Recorrente',
  credit_card: 'Crédito Avulso',
  debit_card: 'Cartão de Débito',
  pix: 'PIX',
};

const METHOD_COLORS: Record<BillingPaymentMethod, string> = {
  stripe_subscription: '#635bff',
  stripe_card: '#4f46e5',
  credit_recurring: '#059669',
  credit_card: '#0284c7',
  debit_card: '#475569',
  pix: '#d97706',
};

const PT_BR_SHORT_MONTHS = [
  'jan',
  'fev',
  'mar',
  'abr',
  'mai',
  'jun',
  'jul',
  'ago',
  'set',
  'out',
  'nov',
  'dez',
];

function parsePaymentDate(p: BillingPaymentRecord): Date {
  const candidates = [p.createdAtIso, p.periodStartIso];
  for (const raw of candidates) {
    if (raw) {
      const parsed = new Date(raw);
      if (!Number.isNaN(parsed.getTime())) {
        return parsed;
      }
    }
  }
  return new Date();
}

function getMonthKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function formatMonthLabel(monthKey: string): string {
  const [yStr, mStr] = monthKey.split('-');
  const y = Number(yStr);
  const mIdx = Number(mStr) - 1;
  if (Number.isNaN(y) || mIdx < 0 || mIdx > 11) return monthKey;
  return `${PT_BR_SHORT_MONTHS[mIdx]}/${String(y).slice(-2)}`;
}

function formatIsoDateShort(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function formatCompactReaisAxis(val: number): string {
  if (val >= 1000) {
    return `R$ ${(val / 1000).toFixed(1).replace('.', ',')}k`;
  }
  return `R$ ${Math.round(val)}`;
}

interface CustomTooltipPayloadItem {
  name?: string;
  value?: number;
  color?: string;
  dataKey?: string;
  payload?: MonthlyRevenuePoint;
}

const MonthlyChartTooltip: React.FC<{
  active?: boolean;
  payload?: CustomTooltipPayloadItem[];
  label?: string;
}> = ({ active, payload, label }) => {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;

  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-md px-3.5 py-2.5 text-[11px] space-y-1.5 min-w-[190px]">
      <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-1">
        <span className="font-bold text-slate-900 uppercase">{label}</span>
        {point && (
          <span className="font-mono tabular-nums text-slate-500">
            {point.txCount} pag.
          </span>
        )}
      </div>
      <div className="space-y-1">
        {payload.map((entry, idx) => (
          <div key={`${entry.dataKey || idx}`} className="flex items-center justify-between gap-4">
            <span className="text-slate-600 flex items-center gap-1.5">
              <span
                className="w-2 h-2 rounded-xs shrink-0"
                style={{ backgroundColor: entry.color || '#0f172a' }}
              />
              <span>{entry.name}</span>
            </span>
            <span className="font-mono tabular-nums font-semibold text-slate-900">
              {formatCurrencyBrl(Math.round(Number(entry.value || 0) * 100))}
            </span>
          </div>
        ))}
      </div>
      {point && (
        <div className="border-t border-slate-100 pt-1 flex items-center justify-between gap-4 font-bold text-emerald-700">
          <span>Total do Mês</span>
          <span className="font-mono tabular-nums">
            {formatCurrencyBrl(Math.round(point.totalReais * 100))}
          </span>
        </div>
      )}
    </div>
  );
};

export const DeveloperFinancialDashboard: React.FC<DeveloperFinancialDashboardProps> = ({
  payments,
  devStatus,
  loading,
  onRefresh,
  onOpenPlanSettings,
}) => {
  const [periodRange, setPeriodRange] = useState<PeriodRange>('6m');
  const [methodFilter, setMethodFilter] = useState<MethodFilter>('all');
  const [chartMode, setChartMode] = useState<ChartMode>('stacked_bars');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const configuredPriceCents =
    devStatus?.billingConfig?.monthlyPriceCents || DEFAULT_MONTHLY_PRICE_CENTS;
  const configuredDays =
    devStatus?.billingConfig?.defaultExpirationDays || DEFAULT_EXPIRATION_DAYS;

  const confirmedPayments = useMemo(
    () => payments.filter((p) => p.status === 'paid'),
    [payments]
  );

  // Filter payments by period range & method filter
  const { filteredPayments, monthKeys } = useMemo(() => {
    const now = new Date();
    const monthsCount =
      periodRange === '3m' ? 3 : periodRange === '6m' ? 6 : periodRange === '12m' ? 12 : 0;

    let cutoffDate: Date | null = null;
    if (monthsCount > 0) {
      cutoffDate = new Date(now.getFullYear(), now.getMonth() - (monthsCount - 1), 1, 0, 0, 0, 0);
    }

    const q = searchQuery.trim().toLowerCase();

    const scoped = confirmedPayments.filter((p) => {
      if (methodFilter !== 'all' && p.paymentMethod !== methodFilter) return false;
      const d = parsePaymentDate(p);
      if (cutoffDate && d < cutoffDate) return false;
      if (q) {
        const haystack = `${p.schoolName} ${p.adminCode} ${p.payerEmail} ${p.bankConfirmationCode} ${p.txId} ${p.cardBrand} ${p.cardLast4}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    // Build chronological month buckets
    const keys: string[] = [];
    if (monthsCount > 0) {
      for (let i = monthsCount - 1; i >= 0; i--) {
        const dt = new Date(now.getFullYear(), now.getMonth() - i, 1);
        keys.push(getMonthKey(dt));
      }
    } else {
      // 'all': from earliest confirmed payment month up to current month (min 6 months)
      let earliest = new Date(now.getFullYear(), now.getMonth() - 5, 1);
      confirmedPayments.forEach((p) => {
        const d = parsePaymentDate(p);
        const startOfMonth = new Date(d.getFullYear(), d.getMonth(), 1);
        if (startOfMonth < earliest) earliest = startOfMonth;
      });
      const cursor = new Date(earliest.getFullYear(), earliest.getMonth(), 1);
      const endMonth = new Date(now.getFullYear(), now.getMonth(), 1);
      while (cursor <= endMonth && keys.length < 36) {
        keys.push(getMonthKey(cursor));
        cursor.setMonth(cursor.getMonth() + 1);
      }
    }

    return { filteredPayments: scoped, monthKeys: keys };
  }, [confirmedPayments, periodRange, methodFilter, searchQuery]);

  // Aggregate Recharts Monthly Series
  const monthlySeries = useMemo<MonthlyRevenuePoint[]>(() => {
    const bucketMap = new Map<
      string,
      {
        stripeSubscriptionCents: number;
        stripeCardCents: number;
        creditRecurringCents: number;
        creditSingleCents: number;
        debitCents: number;
        pixCents: number;
        txCount: number;
      }
    >();

    monthKeys.forEach((k) => {
      bucketMap.set(k, {
        stripeSubscriptionCents: 0,
        stripeCardCents: 0,
        creditRecurringCents: 0,
        creditSingleCents: 0,
        debitCents: 0,
        pixCents: 0,
        txCount: 0,
      });
    });

    filteredPayments.forEach((p) => {
      const k = getMonthKey(parsePaymentDate(p));
      const existing = bucketMap.get(k);
      if (!existing) return;
      existing.txCount += 1;
      if (p.paymentMethod === 'stripe_subscription') {
        existing.stripeSubscriptionCents += p.amountCents;
      } else if (p.paymentMethod === 'stripe_card') {
        existing.stripeCardCents += p.amountCents;
      } else if (p.paymentMethod === 'credit_recurring') {
        existing.creditRecurringCents += p.amountCents;
      } else if (p.paymentMethod === 'credit_card') {
        existing.creditSingleCents += p.amountCents;
      } else if (p.paymentMethod === 'debit_card') {
        existing.debitCents += p.amountCents;
      } else if (p.paymentMethod === 'pix') {
        existing.pixCents += p.amountCents;
      }
    });

    let runningCumulativeCents = 0;
    return monthKeys.map((k) => {
      const b = bucketMap.get(k)!;
      const monthTotalCents =
        b.stripeSubscriptionCents +
        b.stripeCardCents +
        b.creditRecurringCents +
        b.creditSingleCents +
        b.debitCents +
        b.pixCents;
      runningCumulativeCents += monthTotalCents;

      return {
        monthKey: k,
        monthLabel: formatMonthLabel(k),
        stripeSubscriptionReais: Number((b.stripeSubscriptionCents / 100).toFixed(2)),
        stripeCardReais: Number((b.stripeCardCents / 100).toFixed(2)),
        creditRecurringReais: Number((b.creditRecurringCents / 100).toFixed(2)),
        creditSingleReais: Number((b.creditSingleCents / 100).toFixed(2)),
        debitReais: Number((b.debitCents / 100).toFixed(2)),
        pixReais: Number((b.pixCents / 100).toFixed(2)),
        totalReais: Number((monthTotalCents / 100).toFixed(2)),
        cumulativeReais: Number((runningCumulativeCents / 100).toFixed(2)),
        txCount: b.txCount,
      };
    });
  }, [filteredPayments, monthKeys]);

  // Financial KPIs & Channel Mix
  const metrics = useMemo(() => {
    let totalCents = 0;
    let recurringCents = 0;
    const byMethod: Record<BillingPaymentMethod, { count: number; cents: number }> = {
      stripe_subscription: { count: 0, cents: 0 },
      stripe_card: { count: 0, cents: 0 },
      credit_recurring: { count: 0, cents: 0 },
      credit_card: { count: 0, cents: 0 },
      debit_card: { count: 0, cents: 0 },
      pix: { count: 0, cents: 0 },
    };

    filteredPayments.forEach((p) => {
      totalCents += p.amountCents;
      if (
        p.paymentMethod === 'stripe_subscription' ||
        p.paymentMethod === 'credit_recurring' ||
        p.recurringEnabled
      ) {
        recurringCents += p.amountCents;
      }
      if (byMethod[p.paymentMethod]) {
        byMethod[p.paymentMethod].count += 1;
        byMethod[p.paymentMethod].cents += p.amountCents;
      }
    });

    const now = new Date();
    const currentMonthKey = getMonthKey(now);
    const prevDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const prevMonthKey = getMonthKey(prevDate);

    let currentMonthCents = 0;
    let prevMonthCents = 0;
    confirmedPayments.forEach((p) => {
      const k = getMonthKey(parsePaymentDate(p));
      if (k === currentMonthKey) currentMonthCents += p.amountCents;
      if (k === prevMonthKey) prevMonthCents += p.amountCents;
    });

    const avgTicketCents =
      filteredPayments.length > 0 ? Math.round(totalCents / filteredPayments.length) : 0;
    const recurringSharePct =
      totalCents > 0 ? Math.round((recurringCents / totalCents) * 100) : 0;

    const momDeltaPct =
      prevMonthCents > 0
        ? Math.round(((currentMonthCents - prevMonthCents) / prevMonthCents) * 100)
        : null;

    const pieData = (Object.keys(byMethod) as BillingPaymentMethod[])
      .map((m) => ({
        method: m,
        name: METHOD_LABELS[m],
        value: Number((byMethod[m].cents / 100).toFixed(2)),
        cents: byMethod[m].cents,
        count: byMethod[m].count,
        pct: totalCents > 0 ? Math.round((byMethod[m].cents / totalCents) * 100) : 0,
        color: METHOD_COLORS[m],
      }))
      .filter((item) => item.count > 0);

    return {
      totalCents,
      currentMonthCents,
      prevMonthCents,
      momDeltaPct,
      avgTicketCents,
      recurringCents,
      recurringSharePct,
      byMethod,
      pieData,
    };
  }, [filteredPayments, confirmedPayments]);

  const handleExportCsv = () => {
    const header = [
      'Data Pagamento',
      'Instituicao',
      'ID Admin',
      'Email Pagador',
      'Metodo',
      'Recorrencia Mensal',
      'Detalhe Pagamento',
      'Confirmacao Bancaria',
      'TX ID',
      'Valor (BRL)',
      'Inicio Vigencia',
      'Fim Vigencia',
    ];

    const rows = filteredPayments.map((p) => {
      const detail =
        p.paymentMethod === 'pix'
          ? `PIX (${p.pixKeyUsed || 'Chave'})`
          : `${p.cardBrand || 'Cartao'} ****${p.cardLast4} (${p.cardExpiry || '--/--'})`;
      return [
        p.createdAt,
        p.schoolName,
        p.adminCode,
        p.payerEmail,
        METHOD_LABELS[p.paymentMethod] || p.paymentMethod,
        p.recurringEnabled ? 'Sim' : 'Nao',
        detail,
        p.bankConfirmationCode,
        p.txId,
        (p.amountCents / 100).toFixed(2).replace('.', ','),
        formatIsoDateShort(p.periodStartIso),
        formatIsoDateShort(p.periodEndIso),
      ]
        .map((cell) => `"${String(cell || '').replace(/"/g, '""')}"`)
        .join(';');
    });

    const csvContent = `\uFEFF${header.join(';')}\n${rows.join('\n')}`;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `eduradar-financeiro-cobranca-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5 text-xs">
      {/* Top Toolbar: Title & Filter Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-200 pb-3.5">
        <div>
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>Financeiro e Cobrança</span>
          </h3>
          <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-1.5">
            <span>Receita mensal confirmada de administradores</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-slate-700 font-medium">
              Plano vigente: {formatCurrencyBrl(configuredPriceCents)} / {configuredDays}d
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Period Range Segmented Selector */}
          <div className="flex items-center gap-0.5 bg-slate-100 p-1 rounded-lg">
            {(
              [
                { id: '3m', label: '3 meses' },
                { id: '6m', label: '6 meses' },
                { id: '12m', label: '12 meses' },
                { id: 'all', label: 'Tudo' },
              ] as { id: PeriodRange; label: string }[]
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPeriodRange(opt.id)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  periodRange === opt.id
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onOpenPlanSettings}
            className="px-3 py-1.5 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />
            <span>Ajustar Preço & PIX</span>
          </button>

          <button
            type="button"
            disabled={filteredPayments.length === 0}
            onClick={handleExportCsv}
            className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-40 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Exportar CSV</span>
          </button>
        </div>
      </div>

      {/* Loading Skeleton State */}
      {loading && payments.length === 0 ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[0, 1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="border border-slate-200 rounded-xl p-3.5 bg-slate-50/70 space-y-2 animate-pulse"
              >
                <div className="h-3 w-24 bg-slate-200 rounded" />
                <div className="h-6 w-28 bg-slate-200 rounded" />
                <div className="h-3 w-20 bg-slate-200 rounded" />
              </div>
            ))}
          </div>
          <div className="border border-slate-200 rounded-xl p-4 h-72 bg-slate-50/60 animate-pulse" />
        </div>
      ) : (
        <>
          {/* 4-Column Financial KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="border border-slate-200 rounded-xl p-3.5 bg-white space-y-1">
              <div className="text-[11px] font-medium text-slate-500">
                Receita Confirmada (Período)
              </div>
              <div className="text-lg font-bold font-mono tabular-nums text-emerald-700">
                {formatCurrencyBrl(metrics.totalCents)}
              </div>
              <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                {filteredPayments.length} pagamento(s) confirmado(s)
              </div>
            </div>

            <div className="border border-slate-200 rounded-xl p-3.5 bg-white space-y-1">
              <div className="text-[11px] font-medium text-slate-500">
                Receita no Mês Atual
              </div>
              <div className="text-lg font-bold font-mono tabular-nums text-slate-900">
                {formatCurrencyBrl(metrics.currentMonthCents)}
              </div>
              <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                {metrics.momDeltaPct === null
                  ? `Mês anterior: ${formatCurrencyBrl(metrics.prevMonthCents)}`
                  : `${metrics.momDeltaPct >= 0 ? '+' : ''}${metrics.momDeltaPct}% vs. mês anterior`}
              </div>
            </div>

            <div className="border border-slate-200 rounded-xl p-3.5 bg-white space-y-1">
              <div className="text-[11px] font-medium text-slate-500">
                Receita Recorrente (Crédito)
              </div>
              <div className="text-lg font-bold font-mono tabular-nums text-slate-900">
                {formatCurrencyBrl(metrics.recurringCents)}
              </div>
              <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                {metrics.recurringSharePct}% da receita do período
              </div>
            </div>

            <div className="border border-slate-200 rounded-xl p-3.5 bg-white space-y-1">
              <div className="text-[11px] font-medium text-slate-500">
                Ticket Médio vs. Tabela
              </div>
              <div className="text-lg font-bold font-mono tabular-nums text-slate-900">
                {filteredPayments.length > 0
                  ? formatCurrencyBrl(metrics.avgTicketCents)
                  : formatCurrencyBrl(configuredPriceCents)}
              </div>
              <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                Cobrança atual: {formatCurrencyBrl(configuredPriceCents)}
              </div>
            </div>
          </div>

          {/* Charts Grid: Primary Monthly Revenue Recharts + Channel Mix */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Primary Monthly Revenue Chart (8 cols) */}
            <div className="lg:col-span-8 border border-slate-200 rounded-xl p-4 bg-white space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="font-bold text-slate-900 flex items-center gap-1.5">
                    <TrendingUp className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>Receita Mensal Baseada em Pagamentos Confirmados</span>
                  </h4>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Valores liquidados em R$ agrupados por competência mensal e canal de pagamento
                  </p>
                </div>

                <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setChartMode('stacked_bars')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                      chartMode === 'stacked_bars'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Barras por Canal
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartMode('cumulative_area')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                      chartMode === 'cumulative_area'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Evolução Acumulada
                  </button>
                </div>
              </div>

              {filteredPayments.length === 0 ? (
                <div className="h-64 border border-dashed border-slate-200 rounded-xl bg-slate-50/70 flex flex-col items-center justify-center p-6 text-center space-y-2.5">
                  <Receipt className="w-7 h-7 text-slate-400" />
                  <div className="font-bold text-slate-800">
                    Nenhum pagamento confirmado neste recorte
                  </div>
                  <p className="text-[11px] text-slate-500 max-w-md leading-relaxed">
                    Assim que um administrador concluir o cadastro pago ou renovação mensal via Cartão de Crédito, Débito ou PIX, os valores confirmados aparecerão automaticamente neste gráfico mensal.
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    {(methodFilter !== 'all' || searchQuery.trim() !== '') && (
                      <button
                        type="button"
                        onClick={() => {
                          setMethodFilter('all');
                          setSearchQuery('');
                        }}
                        className="px-3 py-1.5 bg-slate-900 text-white rounded-lg text-[11px] font-semibold cursor-pointer"
                      >
                        Limpar Filtros
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={onRefresh}
                      className="px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Verificar Novamente</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    {chartMode === 'stacked_bars' ? (
                      <BarChart
                        data={monthlySeries}
                        margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                        <XAxis
                          dataKey="monthLabel"
                          tick={{ fill: '#64748b', fontSize: 11 }}
                          axisLine={{ stroke: '#cbd5e1' }}
                          tickLine={false}
                        />
                        <YAxis
                          tickFormatter={formatCompactReaisAxis}
                          tick={{ fill: '#64748b', fontSize: 11 }}
                          axisLine={false}
                          tickLine={false}
                          width={64}
                        />
                        <Tooltip content={<MonthlyChartTooltip />} />
                        <Legend
                          wrapperStyle={{ fontSize: '11px', paddingTop: '8px' }}
                          iconType="square"
                          iconSize={8}
                        />
                        <Bar
                          dataKey="stripeSubscriptionReais"
                          name="Stripe Assinatura"
                          stackId="rev"
                          fill="#635bff"
                          radius={[0, 0, 0, 0]}
                        />
                        <Bar
                          dataKey="stripeCardReais"
                          name="Stripe Avulso"
                          stackId="rev"
                          fill="#4f46e5"
                          radius={[0, 0, 0, 0]}
                        />
                        <Bar
                          dataKey="creditRecurringReais"
                          name="Crédito Recorrente"
                          stackId="rev"
                          fill="#059669"
                          radius={[0, 0, 0, 0]}
                        />
                        <Bar
                          dataKey="creditSingleReais"
                          name="Crédito Avulso"
                          stackId="rev"
                          fill="#0284c7"
                          radius={[0, 0, 0, 0]}
                        />
                        <Bar
                          dataKey="debitReais"
                          name="Débito"
                          stackId="rev"
                          fill="#475569"
                          radius={[0, 0, 0, 0]}
                        />
                        <Bar
                          dataKey="pixReais"
                          name="PIX"
                          stackId="rev"
                          fill="#d97706"
                          radius={[4, 4, 0, 0]}
                        />
                      </BarChart>
                    ) : (
                      <AreaChart
                        data={monthlySeries}
                        margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                      >
                        <defs>
                          <linearGradient id="eduradarCumulativeGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#059669" stopOpacity={0.28} />
                            <stop offset="95%" stopColor="#059669" stopOpacity={0.02} />
                          </linearGradient>
                          <linearGradient id="eduradarMonthlyGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#0284c7" stopOpacity={0.22} />
                            <stop offset="95%" stopColor="#0284c7" stopOpacity={0.02} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                        <XAxis
                          dataKey="monthLabel"
                          tick={{ fill: '#64748b', fontSize: 11 }}
                          axisLine={{ stroke: '#cbd5e1' }}
                          tickLine={false}
                        />
                        <YAxis
                          tickFormatter={formatCompactReaisAxis}
                          tick={{ fill: '#64748b', fontSize: 11 }}
                          axisLine={false}
                          tickLine={false}
                          width={64}
                        />
                        <Tooltip content={<MonthlyChartTooltip />} />
                        <Legend
                          wrapperStyle={{ fontSize: '11px', paddingTop: '8px' }}
                          iconType="line"
                        />
                        <Area
                          type="monotone"
                          dataKey="cumulativeReais"
                          name="Receita Acumulada"
                          stroke="#059669"
                          strokeWidth={2}
                          fill="url(#eduradarCumulativeGrad)"
                        />
                        <Area
                          type="monotone"
                          dataKey="totalReais"
                          name="Receita do Mês"
                          stroke="#0284c7"
                          strokeWidth={2}
                          fill="url(#eduradarMonthlyGrad)"
                        />
                      </AreaChart>
                    )}
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            {/* Channel Mix & Subscription Health Panel (4 cols) */}
            <div className="lg:col-span-4 border border-slate-200 rounded-xl p-4 bg-white flex flex-col justify-between space-y-3">
              <div>
                <h4 className="font-bold text-slate-900">Distribuição por Meio</h4>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Participação dos canais na receita líquida confirmada
                </p>
              </div>

              {metrics.pieData.length === 0 ? (
                <div className="flex-1 flex items-center justify-center py-8 text-[11px] text-slate-500 text-center">
                  Sem transações confirmadas para compor a distribuição por canal.
                </div>
              ) : (
                <>
                  <div className="h-36 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={metrics.pieData}
                          dataKey="value"
                          nameKey="name"
                          innerRadius={38}
                          outerRadius={58}
                          paddingAngle={2}
                        >
                          {metrics.pieData.map((entry) => (
                            <Cell key={entry.method} fill={entry.color} />
                          ))}
                        </Pie>
                        <Tooltip
                          formatter={(value: unknown) =>
                            formatCurrencyBrl(Math.round(Number(value || 0) * 100))
                          }
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>

                  <div className="divide-y divide-slate-100 border-t border-slate-100">
                    {metrics.pieData.map((item) => (
                      <div
                        key={item.method}
                        className="py-1.5 flex items-center justify-between gap-2 text-[11px]"
                      >
                        <span className="flex items-center gap-2 text-slate-700 truncate">
                          <span
                            className="w-2.5 h-2.5 rounded-xs shrink-0"
                            style={{ backgroundColor: item.color }}
                          />
                          <span className="truncate">{item.name}</span>
                        </span>
                        <span className="font-mono tabular-nums text-slate-900 font-semibold shrink-0">
                          {formatCurrencyBrl(item.cents)} · {item.pct}%
                        </span>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {/* Multi-School Network Contract Summary */}
              <div className="border-t border-slate-200 pt-3 space-y-1 text-[11px]">
                <div className="flex items-center justify-between text-slate-500">
                  <span className="inline-flex items-center gap-1">
                    <CalendarClock className="w-3.5 h-3.5 text-slate-400" />
                    <span>Rede de Escolas</span>
                  </span>
                  {(devStatus?.totalSchools || 0) > 0 || devStatus?.adminLockExists ? (
                    <span
                      className={`font-semibold ${
                        (devStatus?.blockedSchoolsCount || 0) > 0 || devStatus?.keyBlocked
                          ? 'text-rose-700'
                          : 'text-emerald-700'
                      }`}
                    >
                      {devStatus?.activeSchoolsCount ?? (devStatus?.keyBlocked || devStatus?.licenseExpired ? 0 : 1)}{' '}
                      adimplente(s)
                    </span>
                  ) : (
                    <span className="text-slate-500">Aguardando adesão</span>
                  )}
                </div>
                {((devStatus?.totalSchools || 0) > 0 || devStatus?.adminLockExists) && (
                  <div className="text-slate-600 flex items-center justify-between gap-2">
                    <span className="truncate">
                      {devStatus?.totalSchools || 1} escola(s) cadastrada(s)
                    </span>
                    <span className="font-mono tabular-nums text-slate-900 shrink-0">
                      {devStatus?.pendingInvitesCount || 0} convite(s) pend.
                    </span>
                  </div>
                )}
                {((devStatus?.blockedSchoolsCount || 0) > 0 || devStatus?.keyBlocked) && (
                  <div className="text-rose-700 flex items-center gap-1 pt-0.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      {devStatus?.blockedSchoolsCount || 1} escola(s) bloqueada(s) por inadimplência
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Confirmed Billing Ledger Table */}
          <div className="border border-slate-200 rounded-xl bg-white overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div>
                <h4 className="font-bold text-slate-900">
                  Extrato de Cobranças & Confirmações Bancárias
                </h4>
                <p className="text-[11px] text-slate-500">
                  Registros imutáveis gravados após aprovação no Checkout ou Renovação
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Buscar escola, ID, BKO..."
                    className="pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-[11px] text-slate-900 w-48 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-0.5 rounded-lg">
                  {(
                    [
                      { id: 'all', label: 'Todos' },
                      { id: 'stripe_subscription', label: 'Stripe Recorr.' },
                      { id: 'stripe_card', label: 'Stripe Avulso' },
                      { id: 'credit_recurring', label: 'Recorrente' },
                      { id: 'credit_card', label: 'Crédito' },
                      { id: 'debit_card', label: 'Débito' },
                      { id: 'pix', label: 'PIX' },
                    ] as { id: MethodFilter; label: string }[]
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setMethodFilter(m.id)}
                      className={`px-2 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                        methodFilter === m.id
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {filteredPayments.length === 0 ? (
              <div className="py-8 text-center text-slate-500 text-[11px]">
                Nenhuma cobrança confirmada corresponde aos filtros atuais.
              </div>
            ) : (
              <div className="overflow-x-auto max-h-72 overflow-y-auto">
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                    <tr>
                      <th className="py-2.5 px-3.5 font-semibold">Data</th>
                      <th className="py-2.5 px-3.5 font-semibold">Administrador / Escola</th>
                      <th className="py-2.5 px-3.5 font-semibold">Canal & Detalhe</th>
                      <th className="py-2.5 px-3.5 font-semibold">Confirmação Bancária</th>
                      <th className="py-2.5 px-3.5 font-semibold">Vigência</th>
                      <th className="py-2.5 px-3.5 font-semibold text-right">Valor</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredPayments.map((pay) => (
                      <tr key={pay.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-2.5 px-3.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {pay.createdAt}
                        </td>
                        <td className="py-2.5 px-3.5">
                          <div className="font-semibold text-slate-900">
                            {pay.schoolName} · <span className="font-mono">{pay.adminCode}</span>
                          </div>
                          <div className="text-slate-500 font-mono text-[10px]">
                            {pay.payerEmail}
                          </div>
                        </td>
                        <td className="py-2.5 px-3.5">
                          <div className="font-medium text-slate-800 inline-flex items-center gap-1">
                            {pay.paymentMethod === 'pix' ? (
                              <QrCode className="w-3 h-3 text-amber-600 shrink-0" />
                            ) : (
                              <CreditCard className="w-3 h-3 text-emerald-600 shrink-0" />
                            )}
                            <span>{METHOD_LABELS[pay.paymentMethod]}</span>
                          </div>
                          <div className="font-mono text-[10px] text-slate-500">
                            {pay.paymentMethod === 'pix'
                              ? pay.pixKeyUsed || 'PIX Recebido'
                              : `${pay.cardBrand || 'Cartão'} •••• ${pay.cardLast4} (${pay.cardExpiry || '--/--'})`}
                          </div>
                        </td>
                        <td className="py-2.5 px-3.5 font-mono text-slate-700 whitespace-nowrap">
                          <div>{pay.bankConfirmationCode || pay.txId}</div>
                          <div className="text-[10px] text-slate-400">{pay.txId}</div>
                        </td>
                        <td className="py-2.5 px-3.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {formatIsoDateShort(pay.periodStartIso)} →{' '}
                          {formatIsoDateShort(pay.periodEndIso)}
                        </td>
                        <td className="py-2.5 px-3.5 text-right font-mono tabular-nums font-bold text-emerald-700 whitespace-nowrap">
                          {formatCurrencyBrl(pay.amountCents)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
