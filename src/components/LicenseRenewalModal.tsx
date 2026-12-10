import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  X,
  CalendarClock,
  LogOut,
  QrCode,
  Receipt,
  RefreshCw,
  Copy,
  Check,
  Search,
  Loader2,
  BarChart3,
  SlidersHorizontal,
} from 'lucide-react';
import { auth } from '../firebase';
import {
  AuthRbacService,
  BOOTSTRAPPED_ADMIN_EMAIL,
  DEFAULT_EXPIRATION_DAYS,
  DEFAULT_MONTHLY_PRICE_CENTS,
  formatCurrencyBrl,
} from '../services/authRbacService';
import { StripePaymentService } from '../services/stripePaymentService';
import {
  BillingPaymentRecord,
  DeveloperBillingConfig,
  LicenseStatusInfo,
  PixTrackedChargeSummary,
  PublicBillingPlan,
  UserSessionProfile,
} from '../types';
import { PixRenewalConfirmationPayload, PixRenewalModule } from './PixRenewalModule';

interface LicenseRenewalModalProps {
  isOpen?: boolean;
  inlineMode?: boolean;
  licenseInfo: LicenseStatusInfo;
  initialBillingConfig?: DeveloperBillingConfig | null;
  reminderInstruction?: string;
  onClose?: () => void;
  onCancelSignOut?: () => void;
  onRenewSuccess: (
    session: UserSessionProfile,
    payment: BillingPaymentRecord,
    updatedLicense: LicenseStatusInfo
  ) => void;
}

function formatIsoDatePtBr(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function formatIsoDateTimePtBr(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function toLocalDayKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatDayLabelPtBr(d: Date): string {
  const day = String(d.getDate()).padStart(2, '0');
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${day}/${m}`;
}

function formatCompactReaisAxis(val: number): string {
  if (val >= 1000) {
    return `R$${(val / 1000).toFixed(1).replace('.', ',')}k`;
  }
  return `R$${Math.round(val)}`;
}

interface DailyPixBarDatum {
  dayKey: string;
  dayLabel: string;
  fullDateLabel: string;
  confirmedReais: number;
  pendingReais: number;
  confirmedCount: number;
  pendingCount: number;
}

interface PixDailyTooltipPayloadItem {
  payload?: DailyPixBarDatum;
}

const PixDailyVolumeTooltip: React.FC<{
  active?: boolean;
  payload?: PixDailyTooltipPayloadItem[];
  metric: 'amount' | 'count';
}> = ({ active, payload, metric }) => {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point) return null;

  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-lg p-3 text-[11px] space-y-1.5 min-w-[205px]">
      <div className="font-bold text-slate-900 border-b border-slate-100 pb-1">
        Dia {point.fullDateLabel}
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
          <span className="w-2 h-2 rounded-xs bg-emerald-600 inline-block" />
          Pix Confirmados ({point.confirmedCount})
        </span>
        <span className="font-mono tabular-nums font-bold text-emerald-700">
          {metric === 'amount'
            ? formatCurrencyBrl(Math.round(point.confirmedReais * 100))
            : `${point.confirmedCount} un.`}
        </span>
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="inline-flex items-center gap-1.5 text-amber-700 font-medium">
          <span className="w-2 h-2 rounded-xs bg-amber-600 inline-block" />
          Pix Pendentes ({point.pendingCount})
        </span>
        <span className="font-mono tabular-nums font-bold text-amber-700">
          {metric === 'amount'
            ? formatCurrencyBrl(Math.round(point.pendingReais * 100))
            : `${point.pendingCount} un.`}
        </span>
      </div>
      {metric === 'count' && (point.confirmedReais > 0 || point.pendingReais > 0) && (
        <div className="pt-1 border-t border-slate-100 text-[10px] text-slate-500 flex items-center justify-between">
          <span>Volume do dia</span>
          <span className="font-mono tabular-nums font-semibold text-slate-700">
            {formatCurrencyBrl(
              Math.round((point.confirmedReais + point.pendingReais) * 100)
            )}
          </span>
        </div>
      )}
    </div>
  );
};

export const LicenseRenewalModal: React.FC<LicenseRenewalModalProps> = ({
  isOpen = true,
  inlineMode = false,
  licenseInfo,
  initialBillingConfig = null,
  reminderInstruction,
  onClose,
  onCancelSignOut,
  onRenewSuccess,
}) => {
  const [activeTab, setActiveTab] = useState<'renew_pix' | 'payment_history'>('renew_pix');
  const [billingConfig, setBillingConfig] = useState<DeveloperBillingConfig | null>(
    initialBillingConfig
  );
  const [loadingConfig, setLoadingConfig] = useState<boolean>(false);
  const [reminderConfigOpen, setReminderConfigOpen] = useState<boolean>(false);
  const [reminderDraft, setReminderDraft] = useState<string>('');
  const [savingReminder, setSavingReminder] = useState<boolean>(false);
  const [reminderFeedback, setReminderFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Pix Payment History State
  const [pixHistory, setPixHistory] = useState<BillingPaymentRecord[]>([]);
  const [trackedPixCharges, setTrackedPixCharges] = useState<PixTrackedChargeSummary[]>([]);
  const [chartMetric, setChartMetric] = useState<'amount' | 'count'>('amount');
  const [loadingHistory, setLoadingHistory] = useState<boolean>(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historySearch, setHistorySearch] = useState<string>('');
  const [copiedTxId, setCopiedTxId] = useState<string | null>(null);

  // Execution & Receipt
  const [processing, setProcessing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<{
    session: UserSessionProfile;
    payment: BillingPaymentRecord;
    license: LicenseStatusInfo;
    bankConfirmationCode: string;
    generatedAccessKey: string;
  } | null>(null);

  const [publicPlan, setPublicPlan] = useState<PublicBillingPlan | null>(null);

  useEffect(() => {
    if (!isOpen && !inlineMode) return;
    let active = true;
    setLoadingConfig(true);
    AuthRbacService.getBillingConfig()
      .then((cfg) => {
        if (active && cfg) setBillingConfig(cfg);
      })
      .catch(() => {
        // Fallback to public plan / default monthly fee if unavailable
      })
      .finally(() => {
        if (active) setLoadingConfig(false);
      });

    const unsubPlan = AuthRbacService.subscribePublicBillingPlan((plan) => {
      if (active) setPublicPlan(plan);
    });

    return () => {
      active = false;
      unsubPlan();
    };
  }, [isOpen, inlineMode]);

  useEffect(() => {
    if (!isOpen && !inlineMode) return;
    setLoadingHistory(true);
    setHistoryError(null);

    const unsubHistory = AuthRbacService.subscribeAdminPixPayments(
      licenseInfo.schoolId,
      (payments) => {
        setPixHistory(payments);
        setLoadingHistory(false);
        setHistoryError(null);
      },
      (err) => {
        setHistoryError(
          err.message || 'Não foi possível carregar o histórico de transações Pix.'
        );
        setLoadingHistory(false);
      }
    );

    let active = true;
    StripePaymentService.listPixCharges(licenseInfo.schoolId)
      .then((charges) => {
        if (active) setTrackedPixCharges(charges);
      })
      .catch(() => {
        // Ignore if session doesn't expose pending QR charges yet
      });

    return () => {
      active = false;
      unsubHistory();
    };
  }, [isOpen, inlineMode, licenseInfo.schoolId]);

  const handleRefreshHistory = useCallback(async () => {
    setLoadingHistory(true);
    setHistoryError(null);
    try {
      const [list, charges] = await Promise.all([
        AuthRbacService.listAdminPixPayments(licenseInfo.schoolId),
        StripePaymentService.listPixCharges(licenseInfo.schoolId).catch(() => []),
      ]);
      setPixHistory(list);
      setTrackedPixCharges(charges);
    } catch (err) {
      setHistoryError(
        err instanceof Error
          ? err.message
          : 'Erro ao atualizar o histórico de transações Pix.'
      );
    } finally {
      setLoadingHistory(false);
    }
  }, [licenseInfo.schoolId]);

  const handleCopyTxId = async (txId: string) => {
    if (!txId) return;
    try {
      await navigator.clipboard.writeText(txId);
      setCopiedTxId(txId);
      window.setTimeout(() => {
        setCopiedTxId((prev) => (prev === txId ? null : prev));
      }, 2000);
    } catch {
      // Clipboard blocked in restricted context
    }
  };

  const filteredPixHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return pixHistory;
    return pixHistory.filter(
      (pay) =>
        pay.txId.toLowerCase().includes(q) ||
        pay.bankConfirmationCode.toLowerCase().includes(q) ||
        pay.pixKeyUsed.toLowerCase().includes(q) ||
        pay.schoolName.toLowerCase().includes(q) ||
        pay.adminCode.toLowerCase().includes(q)
    );
  }, [pixHistory, historySearch]);

  const totalPixPaidCents = useMemo(
    () => pixHistory.reduce((acc, item) => acc + (item.amountCents || 0), 0),
    [pixHistory]
  );

  const { dailyPixVolumeData, summary30d } = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const dayBuckets = new Map<string, DailyPixBarDatum>();
    const orderedKeys: string[] = [];

    for (let offset = 29; offset >= 0; offset--) {
      const d = new Date(today);
      d.setDate(today.getDate() - offset);
      const dayKey = toLocalDayKey(d);
      orderedKeys.push(dayKey);
      dayBuckets.set(dayKey, {
        dayKey,
        dayLabel: formatDayLabelPtBr(d),
        fullDateLabel: d.toLocaleDateString('pt-BR', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
        }),
        confirmedReais: 0,
        pendingReais: 0,
        confirmedCount: 0,
        pendingCount: 0,
      });
    }

    const knownTxRefs = new Set<string>();
    let confirmed30dCents = 0;
    let pending30dCents = 0;
    let confirmed30dCount = 0;
    let pending30dCount = 0;

    for (const pay of pixHistory) {
      if (pay.txId) knownTxRefs.add(pay.txId.trim().toUpperCase());
      if (pay.stripePaymentIntentId) {
        knownTxRefs.add(pay.stripePaymentIntentId.trim().toUpperCase());
      }

      const rawDate = pay.createdAtIso || pay.periodStartIso;
      if (!rawDate) continue;
      const d = new Date(rawDate);
      if (Number.isNaN(d.getTime())) continue;
      const bucket = dayBuckets.get(toLocalDayKey(d));
      if (!bucket) continue;

      if (pay.developerReviewStatus === 'blocked') {
        continue;
      }

      const amountCents = Number(pay.amountCents || 0);
      const isPendingReview = pay.developerReviewStatus === 'pending_review';

      if (isPendingReview) {
        bucket.pendingReais = Number((bucket.pendingReais + amountCents / 100).toFixed(2));
        bucket.pendingCount += 1;
        pending30dCents += amountCents;
        pending30dCount += 1;
      } else {
        bucket.confirmedReais = Number((bucket.confirmedReais + amountCents / 100).toFixed(2));
        bucket.confirmedCount += 1;
        confirmed30dCents += amountCents;
        confirmed30dCount += 1;
      }
    }

    for (const charge of trackedPixCharges) {
      const txUpper = (charge.txId || '').trim().toUpperCase();
      const piUpper = (charge.paymentIntentId || '').trim().toUpperCase();
      if ((txUpper && knownTxRefs.has(txUpper)) || (piUpper && knownTxRefs.has(piUpper))) {
        continue;
      }
      if (!charge.createdAtIso) continue;
      const d = new Date(charge.createdAtIso);
      if (Number.isNaN(d.getTime())) continue;
      const bucket = dayBuckets.get(toLocalDayKey(d));
      if (!bucket) continue;

      const amountCents = Number(charge.amountCents || 0);
      if (charge.status === 'requires_action' || charge.status === 'processing') {
        bucket.pendingReais = Number((bucket.pendingReais + amountCents / 100).toFixed(2));
        bucket.pendingCount += 1;
        pending30dCents += amountCents;
        pending30dCount += 1;
      } else if (charge.status === 'succeeded') {
        bucket.confirmedReais = Number((bucket.confirmedReais + amountCents / 100).toFixed(2));
        bucket.confirmedCount += 1;
        confirmed30dCents += amountCents;
        confirmed30dCount += 1;
      }
    }

    return {
      dailyPixVolumeData: orderedKeys.map((k) => dayBuckets.get(k)!),
      summary30d: {
        confirmed30dCents,
        pending30dCents,
        confirmed30dCount,
        pending30dCount,
      },
    };
  }, [pixHistory, trackedPixCharges]);

  if (!inlineMode && !isOpen) return null;

  const effectivePriceCents =
    (publicPlan?.existsInFirestore
      ? publicPlan.monthlyPriceCents
      : billingConfig?.monthlyPriceCents) ||
    publicPlan?.monthlyPriceCents ||
    DEFAULT_MONTHLY_PRICE_CENTS;

  const renewalDays =
    (publicPlan?.existsInFirestore
      ? publicPlan.defaultExpirationDays
      : billingConfig?.defaultExpirationDays) ||
    publicPlan?.defaultExpirationDays ||
    DEFAULT_EXPIRATION_DAYS;

  const isDeveloperSession =
    (auth.currentUser?.email || '').trim().toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL;

  const effectiveReminderInstruction = (
    reminderInstruction ??
    billingConfig?.pixReminderInstruction ??
    publicPlan?.pixReminderInstruction ??
    ''
  ).trim();

  useEffect(() => {
    if (!reminderConfigOpen) {
      setReminderDraft(
        (
          billingConfig?.pixReminderInstruction ??
          publicPlan?.pixReminderInstruction ??
          reminderInstruction ??
          ''
        ).trim()
      );
    }
  }, [
    reminderConfigOpen,
    billingConfig?.pixReminderInstruction,
    publicPlan?.pixReminderInstruction,
    reminderInstruction,
  ]);

  const handleSaveReminderConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isDeveloperSession || savingReminder) return;
    setSavingReminder(true);
    setReminderFeedback(null);
    try {
      const cleanInstruction = reminderDraft.trim().slice(0, 280);
      const updated = await AuthRbacService.saveDeveloperBillingConfig({
        pixKeyType: billingConfig?.pixKeyType || 'cpf_cnpj',
        pixKey: billingConfig?.pixKey || '',
        beneficiaryName:
          billingConfig?.beneficiaryName ||
          publicPlan?.beneficiaryName ||
          'Desenvolvedor EduRadar',
        monthlyPriceCents: effectivePriceCents,
        defaultExpirationDays: renewalDays,
        stripePaymentLinkUrl:
          billingConfig?.stripePaymentLinkUrl || publicPlan?.stripePaymentLinkUrl,
        pixReminderInstruction: cleanInstruction,
      });
      if (updated.billingConfig) {
        setBillingConfig(updated.billingConfig);
      }
      setPublicPlan((prev) =>
        prev
          ? { ...prev, pixReminderInstruction: cleanInstruction }
          : {
              monthlyPriceCents: effectivePriceCents,
              defaultExpirationDays: renewalDays,
              beneficiaryName:
                billingConfig?.beneficiaryName || 'Desenvolvedor EduRadar',
              pixConfigured: Boolean(billingConfig?.pixKey?.trim()),
              pixReminderInstruction: cleanInstruction,
              existsInFirestore: true,
            }
      );
      setReminderFeedback({
        type: 'success',
        text: cleanInstruction
          ? 'Instrução de lembrete atualizada para os usuários.'
          : 'Instrução de lembrete removida.',
      });
    } catch (err) {
      setReminderFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Não foi possível salvar a instrução de lembrete.',
      });
    } finally {
      setSavingReminder(false);
    }
  };

  const handlePixRenewalConfirmed = async (payload: PixRenewalConfirmationPayload) => {
    setErrorMsg(null);
    setProcessing(true);
    try {
      const result = await AuthRbacService.renewMonthlyLicense({
        method: 'pix',
        recurringCreditEnabled: false,
        pixTxId: payload.pixTxId,
        pixKeyUsedOverride: payload.pixKeyUsed,
        schoolId: licenseInfo.schoolId,
        stripeVerified: payload.stripeVerified,
        pixReceiptVerification: payload.pixReceiptVerification,
      });

      const nextReceipt = {
        session: result.session,
        payment: result.payment,
        license: result.licenseInfo,
        bankConfirmationCode: result.bankConfirmationCode,
        generatedAccessKey: result.generatedAccessKey,
      };
      setReceipt(nextReceipt);
      if (!inlineMode) {
        onRenewSuccess(result.session, result.payment, result.licenseInfo);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Pagamento Pix identificado, mas houve erro ao registrar a renovação.'
      );
      throw err;
    } finally {
      setProcessing(false);
    }
  };

  const content = (
    <div className="space-y-4 text-xs">
      {/* Top Status Banner */}
      <div
        className={`rounded-xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
          licenseInfo.keyBlocked || licenseInfo.isExpired
            ? 'bg-rose-50 border-rose-200 text-rose-950'
            : 'bg-slate-50 border-slate-200 text-slate-900'
        }`}
      >
        <div className="flex items-start gap-2.5">
          {licenseInfo.keyBlocked || licenseInfo.isExpired ? (
            <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          ) : (
            <CalendarClock className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
          )}
          <div>
            <div className="font-bold text-sm">
              {licenseInfo.keyBlocked
                ? 'Chave Bloqueada por Falta de Pagamento'
                : licenseInfo.isExpired
                  ? 'Chave de Acesso Expirada'
                  : (() => {
                      const diffMs =
                        new Date(licenseInfo.licenseExpiresAtIso).getTime() - Date.now();
                      const hoursLeft = Math.max(1, Math.ceil(diffMs / (60 * 60 * 1000)));
                      if (diffMs > 0 && diffMs <= 25 * 60 * 60 * 1000) {
                        return `Chave Provisória (24h) · Ativa por ~${hoursLeft}h`;
                      }
                      return `Licença Ativa · ${licenseInfo.daysRemaining} dia(s) restante(s)`;
                    })()}
            </div>
            <p className="text-[11px] mt-0.5 opacity-90">
              Admin <strong className="font-mono">{licenseInfo.adminCode}</strong> ·{' '}
              {licenseInfo.schoolName} · Vencimento:{' '}
              <strong className="font-mono">
                {formatIsoDateTimePtBr(licenseInfo.licenseExpiresAtIso)}
              </strong>
            </p>
            {licenseInfo.keyBlocked && licenseInfo.blockedReason && (
              <p className="text-[11px] mt-1 font-medium text-rose-800">
                Motivo: {licenseInfo.blockedReason}
              </p>
            )}
          </div>
        </div>

        <div className="text-right shrink-0">
          <div className="text-[11px] font-medium text-slate-500">
            Mensalidade (+{renewalDays} dias)
          </div>
          <div className="text-base font-bold font-mono tabular-nums text-slate-900">
            {loadingConfig ? '...' : formatCurrencyBrl(effectivePriceCents)}
          </div>
        </div>
      </div>

      {/* Modal Navigation Tabs */}
      <div
        className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 border border-slate-200 rounded-xl"
        role="tablist"
        aria-label="Navegação da renovação de licença e histórico Pix"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'renew_pix'}
          onClick={() => setActiveTab('renew_pix')}
          className={`py-2 px-3 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
            activeTab === 'renew_pix'
              ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <QrCode className="w-3.5 h-3.5 text-emerald-700" />
          <span>Renovar via Pix</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'payment_history'}
          onClick={() => setActiveTab('payment_history')}
          className={`py-2 px-3 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
            activeTab === 'payment_history'
              ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Receipt className="w-3.5 h-3.5 text-slate-700" />
          <span>Histórico de Pagamentos</span>
          <span className="font-mono tabular-nums text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-200/80 text-slate-800">
            {pixHistory.length}
          </span>
        </button>
      </div>

      {activeTab === 'renew_pix' ? (
        receipt ? (
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-5 space-y-3">
            <div className="flex items-center gap-2 text-emerald-900 font-bold text-sm">
              <CheckCircle2 className="w-5 h-5 text-emerald-600" />
              <span>
                {receipt.payment.provisional24hAccess
                  ? 'Comprovante Pix Conferido · Chave Liberada por 24 Horas'
                  : 'Pagamento Pix Confirmado e Licença Renovada'}
              </span>
            </div>
            {receipt.payment.provisional24hAccess && (
              <p className="text-[11px] text-emerald-900 bg-white/80 border border-emerald-200 rounded-lg px-3 py-2 leading-relaxed">
                A automação conferiu a data (
                <strong className="font-mono">
                  {receipt.payment.receiptTransactionDateLabel || 'OK'}
                </strong>
                ) e o ID da transação (
                <strong className="font-mono">{receipt.payment.txId}</strong>
                ) no comprovante anexado ({receipt.payment.receiptFileName}). Sua chave de acesso foi liberada imediatamente por{' '}
                <strong>24 horas</strong> para conferência do desenvolvedor na aba Pagamento.
              </p>
            )}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 bg-white border border-emerald-100 rounded-lg p-3 text-[11px]">
              <div>
                <div className="text-slate-500">Confirmação Bancária</div>
                <div className="font-mono font-bold text-emerald-700 truncate">
                  {receipt.bankConfirmationCode}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Chave de Renovação</div>
                <div className="font-mono font-bold text-slate-900 truncate">
                  {receipt.generatedAccessKey}
                </div>
              </div>
              <div>
                <div className="text-slate-500">ID da Transação / TXID</div>
                <div className="font-mono font-semibold text-slate-900 truncate">
                  {receipt.payment.txId}
                </div>
              </div>
              <div>
                <div className="text-slate-500">
                  {receipt.payment.receiptTransactionDateLabel
                    ? 'Data Conferida no Comprovante'
                    : 'Chave Pix Recebedora'}
                </div>
                <div className="font-mono font-semibold text-slate-900 truncate">
                  {receipt.payment.receiptTransactionDateLabel ||
                    receipt.payment.pixKeyUsed ||
                    billingConfig?.pixKey ||
                    '—'}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Valor Pago</div>
                <div className="font-mono tabular-nums font-bold text-emerald-800">
                  {formatCurrencyBrl(receipt.payment.amountCents)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">
                  {receipt.payment.provisional24hAccess
                    ? 'Validade Provisória (24h)'
                    : 'Nova Validade'}
                </div>
                <div className="font-mono font-semibold text-emerald-700">
                  {receipt.payment.provisional24hAccess
                    ? formatIsoDateTimePtBr(receipt.license.licenseExpiresAtIso)
                    : formatIsoDatePtBr(receipt.license.licenseExpiresAtIso)}
                </div>
              </div>
            </div>

            {inlineMode ? (
              <button
                type="button"
                onClick={() => onRenewSuccess(receipt.session, receipt.payment, receipt.license)}
                className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 text-white font-semibold rounded-lg cursor-pointer"
              >
                Concluir e Entrar no EduRadar
              </button>
            ) : (
              onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 text-white font-semibold rounded-lg cursor-pointer"
                >
                  Concluir e Voltar ao EduRadar
                </button>
              )
            )}
          </div>
        ) : (
          <>
            {errorMsg && (
              <div className="bg-rose-50 border border-rose-200 rounded-xl p-3 flex items-start gap-2 text-rose-800">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            {isDeveloperSession && (
              <div className="border border-slate-200 rounded-xl bg-slate-50/80 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-800">
                    <SlidersHorizontal className="w-3.5 h-3.5 text-emerald-700" />
                    <span>Configuração de Lembrete no Pix (Opcional)</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setReminderConfigOpen((prev) => !prev);
                      setReminderFeedback(null);
                    }}
                    className="text-[11px] font-semibold text-emerald-700 hover:text-emerald-800 cursor-pointer"
                  >
                    {reminderConfigOpen ? 'Ocultar' : 'Editar instrução'}
                  </button>
                </div>

                {reminderConfigOpen && (
                  <form onSubmit={handleSaveReminderConfig} className="space-y-2 pt-1">
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                        Instrução de lembrete exibida ao visualizar o código Pix (máx. 280 caracteres)
                      </label>
                      <input
                        type="text"
                        maxLength={280}
                        value={reminderDraft}
                        onChange={(e) => setReminderDraft(e.target.value)}
                        placeholder="Ex: Lembre-se de enviar o comprovante após a transferência"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[10px] font-mono text-slate-500">
                        {reminderDraft.trim().length}/280 caracteres
                      </span>
                      <div className="flex items-center gap-2">
                        {reminderDraft.trim() && (
                          <button
                            type="button"
                            disabled={savingReminder}
                            onClick={() => setReminderDraft('')}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-semibold text-[11px] cursor-pointer"
                          >
                            Limpar
                          </button>
                        )}
                        <button
                          type="submit"
                          disabled={savingReminder}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white font-semibold text-[11px] inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          {savingReminder && <Loader2 className="w-3 h-3 animate-spin" />}
                          <span>Salvar Lembrete</span>
                        </button>
                      </div>
                    </div>
                    {reminderFeedback && (
                      <div
                        className={`text-[11px] font-medium ${
                          reminderFeedback.type === 'success'
                            ? 'text-emerald-700'
                            : 'text-rose-700'
                        }`}
                      >
                        {reminderFeedback.text}
                      </div>
                    )}
                  </form>
                )}
              </div>
            )}

            <div className="space-y-3">
              <PixRenewalModule
                amountCents={effectivePriceCents}
                subtotalCents={effectivePriceCents}
                taxAmountCents={0}
                expirationDays={renewalDays}
                schoolId={licenseInfo.schoolId || ''}
                schoolName={licenseInfo.schoolName}
                adminCode={licenseInfo.adminCode}
                billingConfig={billingConfig}
                reminderInstruction={effectiveReminderInstruction}
                submittingExternal={processing}
                onPixConfirmed={handlePixRenewalConfirmed}
                onError={(msg) => setErrorMsg(msg || null)}
              />
            </div>
          </>
        )
      ) : (
        <div className="space-y-3">
          {/* Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="border border-slate-200 rounded-xl p-3 bg-slate-50">
              <div className="text-[10px] font-medium text-slate-500">Transações Pix</div>
              <div className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                {pixHistory.length}
              </div>
            </div>
            <div className="border border-slate-200 rounded-xl p-3 bg-slate-50">
              <div className="text-[10px] font-medium text-slate-500">Total Pago via Pix</div>
              <div className="text-sm font-bold font-mono tabular-nums text-emerald-700 mt-0.5">
                {formatCurrencyBrl(totalPixPaidCents)}
              </div>
            </div>
            <div className="border border-slate-200 rounded-xl p-3 bg-slate-50">
              <div className="text-[10px] font-medium text-slate-500">Última Transação</div>
              <div className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                {pixHistory[0]
                  ? formatIsoDatePtBr(pixHistory[0].createdAtIso || pixHistory[0].periodStartIso)
                  : '—'}
              </div>
            </div>
          </div>

          {/* 30-Day Confirmed vs Pending Pix Bar Chart (Recharts) */}
          <div className="border border-slate-200 rounded-xl p-4 bg-white space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-start gap-2">
                <BarChart3 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                <div>
                  <h3 className="text-xs font-bold text-slate-900">
                    Volume Diário de Pagamentos Pix (Últimos 30 dias)
                  </h3>
                  <p className="text-[10px] text-slate-500">
                    Confirmados ({summary30d.confirmed30dCount} ·{' '}
                    <span className="font-mono font-semibold text-emerald-700">
                      {formatCurrencyBrl(summary30d.confirmed30dCents)}
                    </span>
                    ) vs. Pendentes ({summary30d.pending30dCount} ·{' '}
                    <span className="font-mono font-semibold text-amber-700">
                      {formatCurrencyBrl(summary30d.pending30dCents)}
                    </span>
                    )
                  </p>
                </div>
              </div>

              <div
                className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 self-start sm:self-auto"
                role="group"
                aria-label="Métrica do gráfico Pix"
              >
                <button
                  type="button"
                  onClick={() => setChartMetric('amount')}
                  className={`px-2.5 py-1 rounded-md text-[10px] font-semibold transition-colors cursor-pointer ${
                    chartMetric === 'amount'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Valor (R$)
                </button>
                <button
                  type="button"
                  onClick={() => setChartMetric('count')}
                  className={`px-2.5 py-1 rounded-md text-[10px] font-semibold transition-colors cursor-pointer ${
                    chartMetric === 'count'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Quantidade
                </button>
              </div>
            </div>

            <div className="h-56 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={dailyPixVolumeData}
                  margin={{ top: 6, right: 8, left: 0, bottom: 2 }}
                  barGap={2}
                >
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                  <XAxis
                    dataKey="dayLabel"
                    interval={4}
                    tick={{ fontSize: 10, fill: '#64748b' }}
                    axisLine={{ stroke: '#cbd5e1' }}
                    tickLine={false}
                  />
                  <YAxis
                    width={chartMetric === 'amount' ? 56 : 32}
                    allowDecimals={chartMetric === 'amount'}
                    tick={{ fontSize: 10, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(val: number) =>
                      chartMetric === 'amount'
                        ? formatCompactReaisAxis(Number(val || 0))
                        : String(Math.round(Number(val || 0)))
                    }
                  />
                  <Tooltip
                    cursor={{ fill: '#f1f5f9' }}
                    content={<PixDailyVolumeTooltip metric={chartMetric} />}
                  />
                  <Legend
                    wrapperStyle={{ fontSize: '11px', paddingTop: '6px' }}
                    iconType="square"
                    iconSize={8}
                  />
                  <Bar
                    dataKey={chartMetric === 'amount' ? 'confirmedReais' : 'confirmedCount'}
                    name="Pix Confirmados"
                    fill="#059669"
                    radius={[3, 3, 0, 0]}
                    maxBarSize={14}
                  />
                  <Bar
                    dataKey={chartMetric === 'amount' ? 'pendingReais' : 'pendingCount'}
                    name="Pix Pendentes"
                    fill="#d97706"
                    radius={[3, 3, 0, 0]}
                    maxBarSize={14}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Search & Refresh Controls */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Buscar por TXID, código bancário ou chave Pix..."
                className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-200 bg-white text-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
              />
            </div>
            <button
              type="button"
              disabled={loadingHistory}
              onClick={() => void handleRefreshHistory()}
              className="px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 font-semibold text-[11px] inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingHistory ? 'animate-spin' : ''}`} />
              <span>Atualizar</span>
            </button>
          </div>

          {historyError && (
            <div className="bg-rose-50 border border-rose-200 rounded-xl p-3 flex items-start gap-2 text-rose-800 text-[11px]">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{historyError}</span>
            </div>
          )}

          {/* Transactions List */}
          <div className="border border-slate-200 rounded-xl bg-white overflow-hidden">
            {loadingHistory && pixHistory.length === 0 ? (
              <div className="py-10 flex flex-col items-center justify-center gap-2 text-slate-500">
                <Loader2 className="w-5 h-5 animate-spin text-emerald-600" />
                <span className="text-xs font-medium">Carregando transações Pix...</span>
              </div>
            ) : filteredPixHistory.length === 0 ? (
              <div className="py-10 px-4 text-center space-y-1.5">
                <QrCode className="w-6 h-6 text-slate-300 mx-auto" />
                <div className="font-semibold text-slate-800 text-xs">
                  {historySearch.trim()
                    ? 'Nenhuma transação Pix encontrada para esta busca.'
                    : 'Nenhuma transação Pix processada anteriormente.'}
                </div>
                <p className="text-[11px] text-slate-500 max-w-sm mx-auto">
                  Assim que uma renovação ou cadastro via Pix for confirmado, o comprovante com TXID e código bancário aparecerá aqui.
                </p>
              </div>
            ) : (
              <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                {filteredPixHistory.map((pay) => (
                  <div
                    key={pay.id}
                    className="p-3.5 hover:bg-slate-50/80 transition-colors space-y-2"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[10px] font-mono font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 px-1.5 py-0.5 rounded">
                            PIX PAGO
                          </span>
                          {pay.receiptAutoVerified && (
                            <span className="text-[10px] font-mono font-bold bg-sky-50 text-sky-700 border border-sky-200 px-1.5 py-0.5 rounded">
                              AUTO 24H
                            </span>
                          )}
                          {pay.developerReviewStatus === 'blocked' && (
                            <span className="text-[10px] font-mono font-bold bg-rose-50 text-rose-700 border border-rose-200 px-1.5 py-0.5 rounded">
                              BLOQUEADO NA CONFERÊNCIA
                            </span>
                          )}
                          {pay.developerReviewStatus === 'approved' && (
                            <span className="text-[10px] font-mono font-bold bg-emerald-100 text-emerald-800 border border-emerald-300 px-1.5 py-0.5 rounded">
                              CONFERIDO PELO DEV
                            </span>
                          )}
                          <span className="font-semibold text-slate-900 truncate">
                            {pay.schoolName || licenseInfo.schoolName}
                          </span>
                          <span className="font-mono text-[10px] text-slate-500">
                            · {pay.adminCode || licenseInfo.adminCode}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          Processado em {formatIsoDateTimePtBr(pay.createdAtIso || pay.periodStartIso)}
                          {pay.receiptFileName ? ` · Anexo: ${pay.receiptFileName}` : ''}
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div className="font-mono tabular-nums text-sm font-bold text-emerald-700">
                          {formatCurrencyBrl(pay.amountCents)}
                        </div>
                        <div className="text-[10px] font-mono text-slate-500">
                          Vigência: {formatIsoDateTimePtBr(pay.periodStartIso)} →{' '}
                          {formatIsoDateTimePtBr(pay.periodEndIso)}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 bg-slate-50 border border-slate-200/80 rounded-lg px-2.5 py-2 text-[10px]">
                      <div className="min-w-0 flex items-center justify-between gap-1.5 sm:block">
                        <div className="text-slate-500">Identificador TXID</div>
                        <div className="flex items-center gap-1 min-w-0">
                          <span className="font-mono font-semibold text-slate-900 truncate">
                            {pay.txId || '—'}
                          </span>
                          {pay.txId && (
                            <button
                              type="button"
                              onClick={() => void handleCopyTxId(pay.txId)}
                              title="Copiar TXID"
                              className="p-0.5 text-slate-500 hover:text-slate-900 cursor-pointer shrink-0"
                            >
                              {copiedTxId === pay.txId ? (
                                <Check className="w-3 h-3 text-emerald-600" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="min-w-0">
                        <div className="text-slate-500">
                          {pay.receiptTransactionDateLabel
                            ? 'Data do Comprovante'
                            : 'Confirmação Bancária'}
                        </div>
                        <div className="font-mono font-semibold text-emerald-700 truncate">
                          {pay.receiptTransactionDateLabel || pay.bankConfirmationCode || '—'}
                        </div>
                      </div>

                      <div className="min-w-0">
                        <div className="text-slate-500">Chave Pix Recebedora</div>
                        <div className="font-mono font-semibold text-slate-800 truncate">
                          {pay.pixKeyUsed || '—'}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {inlineMode && onCancelSignOut && (
        <button
          type="button"
          onClick={onCancelSignOut}
          className="w-full px-3.5 py-2.5 rounded-xl text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 inline-flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sair</span>
        </button>
      )}
    </div>
  );

  if (inlineMode) {
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              <span>Regularização & Renovação via Pix</span>
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {licenseInfo.keyBlocked
                ? 'A chave de acesso está bloqueada. Conclua o pagamento via Pix para reativar imediatamente.'
                : 'Sua licença expirou. Conclua o pagamento mensal via Pix para liberar o acesso imediatamente.'}
            </p>
          </div>
        </div>
        {content}
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-2xl max-w-3xl w-full shadow-xl overflow-hidden my-6">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-emerald-600" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Renovação de Licença via Pix ({renewalDays} Dias)
              </h2>
              <p className="text-[11px] text-slate-500">
                Pagamento instantâneo exclusivo via Pix
              </p>
            </div>
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-500 hover:text-slate-800 rounded-lg hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <div className="p-5">{content}</div>
      </div>
    </div>
  );
};
