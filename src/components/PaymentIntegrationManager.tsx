import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileText,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Webhook,
  X,
} from 'lucide-react';
import { auth } from '../firebase';
import { AuthRbacService, formatCurrencyBrl } from '../services/authRbacService';
import { StripePaymentService } from '../services/stripePaymentService';
import {
  BillingPaymentMethod,
  BillingPaymentRecord,
  LicenseStatusInfo,
  StripeIntegrationOverview,
  StripeInvoiceSummary,
  StripeSubscriptionVerifyResponse,
  UserSessionProfile,
} from '../types';

interface PaymentIntegrationManagerProps {
  isOpen: boolean;
  onClose: () => void;
  schoolId?: string;
  schoolName?: string;
  adminCode?: string;
  licenseInfo?: LicenseStatusInfo;
  onLicenseSynchronized?: (
    session: UserSessionProfile,
    payment: BillingPaymentRecord,
    updatedLicense: LicenseStatusInfo
  ) => void;
}

type ManagerTab = 'invoices' | 'subscriptions' | 'webhook';
type InvoiceFilter = 'pending' | 'all';

function formatPtBrDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function formatPtBrDateTime(iso?: string | null): string {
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

function translateInvoiceStatus(status: string): {
  label: string;
  toneClass: string;
} {
  switch (status) {
    case 'paid':
      return { label: 'Paga', toneClass: 'text-emerald-700' };
    case 'open':
      return { label: 'Pendente (Em aberto)', toneClass: 'text-amber-700' };
    case 'draft':
      return { label: 'Rascunho', toneClass: 'text-slate-600' };
    case 'uncollectible':
      return { label: 'Inadimplente', toneClass: 'text-rose-700' };
    case 'void':
      return { label: 'Anulada', toneClass: 'text-slate-500' };
    default:
      return { label: status || 'Desconhecido', toneClass: 'text-slate-700' };
  }
}

function translateSubscriptionStatus(status: string): {
  label: string;
  toneClass: string;
} {
  switch (status) {
    case 'active':
      return { label: 'Ativa', toneClass: 'text-emerald-700' };
    case 'trialing':
      return { label: 'Em avaliação', toneClass: 'text-emerald-700' };
    case 'past_due':
      return { label: 'Fatura em atraso', toneClass: 'text-rose-700' };
    case 'unpaid':
      return { label: 'Não paga', toneClass: 'text-rose-700' };
    case 'incomplete':
      return { label: 'Aguardando pagamento', toneClass: 'text-amber-700' };
    case 'canceled':
      return { label: 'Cancelada', toneClass: 'text-slate-600' };
    case 'paused':
      return { label: 'Pausada', toneClass: 'text-amber-700' };
    default:
      return { label: status === 'none' ? 'Sem assinatura ativa' : status, toneClass: 'text-slate-700' };
  }
}

export const PaymentIntegrationManager: React.FC<PaymentIntegrationManagerProps> = ({
  isOpen,
  onClose,
  schoolId,
  schoolName,
  adminCode,
  licenseInfo,
  onLicenseSynchronized,
}) => {
  const [activeTab, setActiveTab] = useState<ManagerTab>('invoices');
  const [invoiceFilter, setInvoiceFilter] = useState<InvoiceFilter>('pending');
  const [overview, setOverview] = useState<StripeIntegrationOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [stripeClientSdkReady, setStripeClientSdkReady] = useState(false);

  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<StripeSubscriptionVerifyResponse | null>(null);
  const [syncingLicense, setSyncingLicense] = useState(false);
  const [syncSuccessMsg, setSyncSuccessMsg] = useState<string | null>(null);

  const [portalLoading, setPortalLoading] = useState(false);
  const [portalUrl, setPortalUrl] = useState<string | null>(null);
  const [copiedWebhookUrl, setCopiedWebhookUrl] = useState(false);

  const resolvedAdminCode = (adminCode || licenseInfo?.adminCode || '').trim();
  const resolvedSchoolId = (schoolId || licenseInfo?.schoolId || '').trim();
  const resolvedSchoolName =
    schoolName || licenseInfo?.schoolName || 'Instituição EduRadar';
  const adminEmail = auth.currentUser?.email || '';

  const webhookFullUrl = useMemo(() => {
    const path = overview?.webhookEndpointPath || '/api/stripe/webhook';
    if (typeof window === 'undefined') return path;
    return `${window.location.origin}${path}`;
  }, [overview?.webhookEndpointPath]);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await StripePaymentService.getIntegrationOverview({
        clientReferenceId: resolvedAdminCode || undefined,
        schoolId: resolvedSchoolId || undefined,
      });
      setOverview(data);

      // Initialize @stripe/stripe-js client SDK when publishableKey is present
      if (data.publishableKey) {
        const stripePromise = StripePaymentService.getStripePromise(data.publishableKey);
        if (stripePromise) {
          const instance = await stripePromise;
          setStripeClientSdkReady(Boolean(instance));
        } else {
          setStripeClientSdkReady(false);
        }
      } else {
        setStripeClientSdkReady(false);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Erro ao carregar informações do Stripe.'
      );
    } finally {
      setLoading(false);
    }
  }, [resolvedAdminCode, resolvedSchoolId]);

  useEffect(() => {
    if (!isOpen) return;
    setVerifyResult(null);
    setSyncSuccessMsg(null);
    void loadOverview();
  }, [isOpen, loadOverview]);

  const displayedInvoices: StripeInvoiceSummary[] = useMemo(() => {
    if (!overview) return [];
    return invoiceFilter === 'pending' ? overview.pendingInvoices : overview.invoices;
  }, [invoiceFilter, overview]);

  if (!isOpen) return null;

  const primarySubscription = overview?.subscriptions?.[0] || null;
  const subStatusUi = translateSubscriptionStatus(
    primarySubscription?.status || verifyResult?.subscriptionStatus || 'none'
  );

  const handleVerifySubscriptionOrInvoice = async (params: {
    subscriptionId?: string;
    invoiceId?: string;
  }) => {
    setVerifying(true);
    setErrorMsg(null);
    setSyncSuccessMsg(null);
    try {
      const result = await StripePaymentService.verifySubscriptionStatus({
        subscriptionId: params.subscriptionId,
        invoiceId: params.invoiceId,
        clientReferenceId: resolvedAdminCode || undefined,
      });
      setVerifyResult(result);
      await loadOverview();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Erro ao verificar assinatura/fatura no Stripe.'
      );
    } finally {
      setVerifying(false);
    }
  };

  const handleApplyVerifiedPaymentToLicense = async () => {
    if (!verifyResult?.verified || !verifyResult.payment || syncingLicense) return;
    setSyncingLicense(true);
    setErrorMsg(null);
    setSyncSuccessMsg(null);
    try {
      const verifiedPayment = verifyResult.payment;
      const method: BillingPaymentMethod = verifiedPayment.recurring
        ? 'stripe_subscription'
        : 'stripe_card';
      const result = await AuthRbacService.renewMonthlyLicense({
        method,
        recurringCreditEnabled: verifiedPayment.recurring,
        schoolId: resolvedSchoolId || undefined,
        stripeVerified: verifiedPayment,
      });

      setSyncSuccessMsg(
        `Licença sincronizada com o Stripe até ${formatPtBrDate(result.licenseInfo.licenseExpiresAtIso)} (${result.bankConfirmationCode}).`
      );
      if (onLicenseSynchronized) {
        onLicenseSynchronized(result.session, result.payment, result.licenseInfo);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Não foi possível aplicar a renovação da licença no Firestore.'
      );
    } finally {
      setSyncingLicense(false);
    }
  };

  const handleOpenCustomerPortal = async () => {
    setPortalLoading(true);
    setErrorMsg(null);
    try {
      const url = await StripePaymentService.createCustomerPortalSession(
        window.location.href
      );
      setPortalUrl(url);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Portal do Cliente indisponível para esta conta no momento.'
      );
    } finally {
      setPortalLoading(false);
    }
  };

  const handleCopyWebhookUrl = async () => {
    try {
      await navigator.clipboard.writeText(webhookFullUrl);
      setCopiedWebhookUrl(true);
      setTimeout(() => setCopiedWebhookUrl(false), 2200);
    } catch {
      // Clipboard blocked
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="payment-manager-title"
    >
      <div className="bg-white border border-slate-200 rounded-2xl max-w-4xl w-full shadow-xl overflow-hidden my-6 text-slate-900">
        {/* Modal Top Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <h2
              id="payment-manager-title"
              className="text-base font-bold text-slate-900 flex items-center gap-2"
            >
              <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0" />
              <span>Gerenciador Stripe · Faturas, Assinatura & Webhook</span>
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
              <span className="font-medium text-slate-700">{resolvedSchoolName}</span>
              {resolvedAdminCode && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{resolvedAdminCode}</span>
                </>
              )}
              {adminEmail && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{adminEmail}</span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadOverview()}
              className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Atualizar</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar gerenciador Stripe"
              className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-6 space-y-5 text-xs">
          {/* 4-Column Flat KPI Summary Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 pb-5 border-b border-slate-200">
            <div>
              <div className="text-[11px] font-medium text-slate-500">
                Status da Assinatura
              </div>
              <div className={`text-sm font-bold mt-1 ${subStatusUi.toneClass}`}>
                {loading && !overview ? 'Consultando...' : subStatusUi.label}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
                {primarySubscription
                  ? `Renova ${formatPtBrDate(primarySubscription.currentPeriodEndIso)}`
                  : licenseInfo
                    ? `Licença até ${formatPtBrDate(licenseInfo.licenseExpiresAtIso)}`
                    : 'Sem ciclo ativo'}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-medium text-slate-500">
                Faturas Pendentes
              </div>
              <div
                className={`text-sm font-bold font-mono tabular-nums mt-1 ${
                  (overview?.pendingCount || 0) > 0 ? 'text-amber-700' : 'text-emerald-700'
                }`}
              >
                {overview ? `${overview.pendingCount} pendente(s)` : '—'}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
                {overview
                  ? `Em aberto: ${formatCurrencyBrl(overview.pendingTotalCents)}`
                  : 'Total a pagar'}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-medium text-slate-500">
                Webhook (/api/stripe/webhook)
              </div>
              <div
                className={`text-sm font-bold mt-1 ${
                  overview?.webhookConfigured ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {overview?.webhookConfigured
                  ? 'Assinatura HMAC Ativa'
                  : 'Secret Pendente'}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
                {overview
                  ? `${overview.webhookEvents.length} evento(s) registrado(s)`
                  : 'Aguardando eventos'}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-medium text-slate-500">
                Stripe SDK
              </div>
              <div className="text-sm font-bold text-slate-900 mt-1">
                {overview?.mode === 'live'
                  ? 'Produção (Live)'
                  : overview?.mode === 'test'
                    ? 'Modo Teste'
                    : 'Chaves Pendentes'}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {stripeClientSdkReady
                  ? 'Stripe.js SDK inicializado'
                  : overview?.linkVerificationReady
                    ? 'API Server-side ativa'
                    : 'Defina STRIPE_SECRET_KEY'}
              </div>
            </div>
          </div>

          {/* Alerts / Sync Feedback */}
          {errorMsg && (
            <div className="border border-rose-200 bg-rose-50 rounded-xl p-3.5 flex items-start gap-2.5 text-rose-900">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {syncSuccessMsg && (
            <div className="border border-emerald-200 bg-emerald-50 rounded-xl p-3.5 flex items-start gap-2.5 text-emerald-900">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>{syncSuccessMsg}</span>
            </div>
          )}

          {verifyResult && (
            <div
              className={`border rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                verifyResult.verified
                  ? 'border-emerald-200 bg-emerald-50/70 text-emerald-950'
                  : 'border-amber-200 bg-amber-50/70 text-amber-950'
              }`}
            >
              <div className="space-y-1">
                <div className="font-semibold flex items-center gap-2">
                  {verifyResult.verified ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  )}
                  <span>{verifyResult.message}</span>
                </div>
                <div className="text-[11px] opacity-85 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono">
                  <span>Status: {verifyResult.subscriptionStatus}</span>
                  {verifyResult.currentPeriodEndIso && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Fim do ciclo: {formatPtBrDate(verifyResult.currentPeriodEndIso)}</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span>
                    Webhook: {verifyResult.webhookConfirmed ? 'Confirmado' : 'Consulta direta API'}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {verifyResult.verified && verifyResult.payment && (
                  <button
                    type="button"
                    disabled={syncingLicense}
                    onClick={() => void handleApplyVerifiedPaymentToLicense()}
                    className="px-3.5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    {syncingLicense ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    )}
                    <span>Sincronizar na Licença</span>
                  </button>
                )}
                {!verifyResult.verified && verifyResult.pendingInvoiceUrl && (
                  <a
                    href={verifyResult.pendingInvoiceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Pagar Fatura no Stripe</span>
                  </a>
                )}
              </div>
            </div>
          )}

          {/* Setup Notice if Stripe Secret Key not configured yet */}
          {overview && !overview.linkVerificationReady && (
            <div className="border border-slate-200 bg-slate-50 rounded-xl p-4 space-y-1.5 text-slate-700">
              <div className="font-semibold text-slate-900">
                Configuração necessária nas Variáveis Secretas (Settings → Secrets)
              </div>
              <p className="text-[11px] leading-relaxed">
                Para listar faturas pendentes, validar status de assinaturas via Stripe SDK e autenticar eventos recebidos em{' '}
                <code className="font-mono text-slate-900">/api/stripe/webhook</code>, defina{' '}
                <code className="font-mono text-slate-900">STRIPE_SECRET_KEY</code>,{' '}
                <code className="font-mono text-slate-900">STRIPE_PUBLISHABLE_KEY</code> e{' '}
                <code className="font-mono text-slate-900">STRIPE_WEBHOOK_SECRET</code> nas variáveis secretas do ambiente.
              </p>
            </div>
          )}

          {/* Segmented Control Navigation */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setActiveTab('invoices')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === 'invoices'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Faturas ({overview?.pendingCount || 0} pendentes)
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('subscriptions')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === 'subscriptions'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Assinatura ({overview?.subscriptions.length || 0})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('webhook')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === 'webhook'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Webhook ({overview?.webhookEvents.length || 0})
              </button>
            </div>

            {/* Primary Verification CTA */}
            <button
              type="button"
              disabled={verifying || !overview?.linkVerificationReady}
              onClick={() =>
                void handleVerifySubscriptionOrInvoice({
                  subscriptionId: primarySubscription?.id,
                })
              }
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              {verifying ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              )}
              <span>Verificar Status da Assinatura</span>
            </button>
          </div>

          {/* TAB 1: PENDING & HISTORICAL INVOICES */}
          {activeTab === 'invoices' && (
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                  <FileText className="w-4 h-4 text-slate-600" />
                  <span>Monitoramento de Faturas Stripe</span>
                </div>
                <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 rounded-md">
                  <button
                    type="button"
                    onClick={() => setInvoiceFilter('pending')}
                    className={`px-2.5 py-1 text-[11px] font-semibold rounded transition-colors whitespace-nowrap cursor-pointer ${
                      invoiceFilter === 'pending'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Somente Pendentes ({overview?.pendingCount || 0})
                  </button>
                  <button
                    type="button"
                    onClick={() => setInvoiceFilter('all')}
                    className={`px-2.5 py-1 text-[11px] font-semibold rounded transition-colors whitespace-nowrap cursor-pointer ${
                      invoiceFilter === 'all'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Todas ({overview?.invoices.length || 0})
                  </button>
                </div>
              </div>

              {loading ? (
                <div className="p-8 text-center text-slate-500 flex items-center justify-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-slate-700" />
                  <span>Consultando faturas no Stripe SDK...</span>
                </div>
              ) : displayedInvoices.length === 0 ? (
                <div className="p-8 text-center space-y-2.5">
                  <div className="text-sm font-semibold text-slate-900">
                    {invoiceFilter === 'pending'
                      ? 'Nenhuma fatura pendente encontrada no Stripe'
                      : 'Nenhuma fatura emitida para esta conta ainda'}
                  </div>
                  <p className="text-[11px] text-slate-500 max-w-md mx-auto">
                    {invoiceFilter === 'pending'
                      ? 'Todas as faturas associadas ao e-mail desta conta administrativa estão quitadas ou não há cobranças em aberto.'
                      : 'Quando você concluir uma cobrança ou assinatura pelo Link Stripe ou portal de faturamento, os boletos e recibos aparecerão aqui.'}
                  </p>
                  {invoiceFilter === 'pending' && (overview?.invoices.length || 0) > 0 && (
                    <button
                      type="button"
                      onClick={() => setInvoiceFilter('all')}
                      className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                    >
                      Ver Histórico Completo ({overview?.invoices.length})
                    </button>
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 text-[11px] font-semibold text-slate-600 border-b border-slate-200">
                        <th className="py-2.5 px-4">Fatura</th>
                        <th className="py-2.5 px-4">Emissão / Vencimento</th>
                        <th className="py-2.5 px-4">Status</th>
                        <th className="py-2.5 px-4 text-right">Valor</th>
                        <th className="py-2.5 px-4 text-right">Ações</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {displayedInvoices.map((inv) => {
                        const st = translateInvoiceStatus(inv.status);
                        const isPending =
                          inv.status === 'open' ||
                          inv.status === 'draft' ||
                          inv.status === 'uncollectible';
                        const displayCents = isPending
                          ? inv.amountRemainingCents || inv.amountDueCents
                          : inv.amountPaidCents || inv.amountDueCents;

                        return (
                          <tr key={inv.id} className="hover:bg-slate-50/70">
                            <td className="py-2.5 px-4">
                              <div className="font-mono font-semibold text-slate-900">
                                #{inv.number}
                              </div>
                              <div className="text-[11px] text-slate-500 font-mono">
                                {inv.id}
                              </div>
                            </td>
                            <td className="py-2.5 px-4 font-mono tabular-nums text-[11px] text-slate-600">
                              <div>Emitida: {formatPtBrDate(inv.createdIso)}</div>
                              {inv.dueDateIso && (
                                <div>Venc.: {formatPtBrDate(inv.dueDateIso)}</div>
                              )}
                            </td>
                            <td className="py-2.5 px-4">
                              <span className={`font-semibold ${st.toneClass}`}>
                                {st.label}
                              </span>
                              {typeof inv.attemptCount === 'number' && inv.attemptCount > 0 && isPending && (
                                <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                                  Tentativas: {inv.attemptCount}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                              {formatCurrencyBrl(displayCents)}
                            </td>
                            <td className="py-2.5 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-2">
                                {isPending && inv.hostedInvoiceUrl && (
                                  <a
                                    href={inv.hostedInvoiceUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="px-2.5 py-1 text-[11px] font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md inline-flex items-center gap-1"
                                  >
                                    <ExternalLink className="w-3 h-3" />
                                    <span>Pagar</span>
                                  </a>
                                )}
                                {!isPending && inv.hostedInvoiceUrl && (
                                  <a
                                    href={inv.hostedInvoiceUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-[11px] font-semibold text-slate-700 hover:underline"
                                  >
                                    Ver Fatura
                                  </a>
                                )}
                                {inv.invoicePdf && (
                                  <a
                                    href={inv.invoicePdf}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-[11px] font-semibold text-indigo-700 hover:underline"
                                  >
                                    PDF
                                  </a>
                                )}
                                <button
                                  type="button"
                                  disabled={verifying}
                                  onClick={() =>
                                    void handleVerifySubscriptionOrInvoice({
                                      invoiceId: inv.id,
                                    })
                                  }
                                  className="px-2 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
                                >
                                  Verificar
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: SUBSCRIPTIONS & CUSTOMER PORTAL */}
          {activeTab === 'subscriptions' && (
            <div className="space-y-4">
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-slate-900">
                    Assinaturas Recorrentes no Stripe
                  </div>
                  <div className="flex items-center gap-2">
                    {portalUrl ? (
                      <a
                        href={portalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3 py-1.5 text-[11px] font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg inline-flex items-center gap-1"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Abrir Portal de Cobrança</span>
                      </a>
                    ) : (
                      <button
                        type="button"
                        disabled={portalLoading || !overview?.linkVerificationReady}
                        onClick={() => void handleOpenCustomerPortal()}
                        className="px-3 py-1.5 text-[11px] font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        {portalLoading && <Loader2 className="w-3 h-3 animate-spin" />}
                        <span>Gerenciar Cartão no Portal Stripe</span>
                      </button>
                    )}
                  </div>
                </div>

                {loading ? (
                  <div className="p-8 text-center text-slate-500 flex items-center justify-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Consultando assinaturas...</span>
                  </div>
                ) : !overview || overview.subscriptions.length === 0 ? (
                  <div className="p-8 text-center space-y-2">
                    <div className="text-sm font-semibold text-slate-900">
                      Nenhuma assinatura recorrente localizada
                    </div>
                    <p className="text-[11px] text-slate-500 max-w-md mx-auto">
                      Caso você tenha pago via Link de Pagamento avulso, utilize o botão &quot;Verificar Status da Assinatura&quot; acima para validar o último checkout concluído.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {overview.subscriptions.map((sub) => {
                      const st = translateSubscriptionStatus(sub.status);
                      return (
                        <div
                          key={sub.id}
                          className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                        >
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-slate-900">
                                {sub.planLabel}
                              </span>
                              <span aria-hidden="true" className="text-slate-300">·</span>
                              <span className={`font-semibold ${st.toneClass}`}>
                                {st.label}
                              </span>
                              {sub.cancelAtPeriodEnd && (
                                <>
                                  <span aria-hidden="true" className="text-slate-300">·</span>
                                  <span className="text-amber-700 font-medium">
                                    Cancela ao fim do ciclo
                                  </span>
                                </>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span>{sub.id}</span>
                              <span aria-hidden="true">·</span>
                              <span>
                                Ciclo: {formatPtBrDate(sub.currentPeriodStartIso)} até{' '}
                                {formatPtBrDate(sub.currentPeriodEndIso)}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>
                                Webhook: {sub.webhookSynced ? 'Sincronizado' : 'Sob demanda'}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-3 shrink-0">
                            <div className="text-right font-mono tabular-nums">
                              <div className="font-bold text-slate-900">
                                {formatCurrencyBrl(sub.amountCents)}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                /{sub.interval === 'year' ? 'ano' : 'mês'}
                              </div>
                            </div>
                            {sub.latestInvoiceUrl && (
                              <a
                                href={sub.latestInvoiceUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                              >
                                Última Fatura
                              </a>
                            )}
                            <button
                              type="button"
                              disabled={verifying}
                              onClick={() =>
                                void handleVerifySubscriptionOrInvoice({
                                  subscriptionId: sub.id,
                                })
                              }
                              className="px-3 py-1.5 text-[11px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg cursor-pointer disabled:opacity-50"
                            >
                              Verificar & Sincronizar
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: WEBHOOK MONITOR (/api/stripe/webhook) */}
          {activeTab === 'webhook' && (
            <div className="space-y-4">
              <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/70 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-slate-900 flex items-center gap-2">
                    <Webhook className="w-4 h-4 text-slate-700" />
                    <span>Endpoint Oficial de Webhook em server.ts</span>
                  </div>
                  <span
                    className={`text-[11px] font-semibold ${
                      overview?.webhookConfigured ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {overview?.webhookConfigured
                      ? 'Validação HMAC (stripe-signature) ativa'
                      : 'Defina STRIPE_WEBHOOK_SECRET para ativar'}
                  </span>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                  <code className="flex-1 bg-white border border-slate-200 rounded-lg px-3 py-2 font-mono text-[11px] text-slate-800 break-all">
                    {webhookFullUrl}
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopyWebhookUrl()}
                    className="px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>{copiedWebhookUrl ? 'URL Copiada' : 'Copiar Endpoint'}</span>
                  </button>
                </div>

                <p className="text-[11px] text-slate-600 leading-relaxed">
                  No <strong>Stripe Dashboard → Developers → Webhooks</strong>, cadastre a URL acima e assine os eventos{' '}
                  <code className="font-mono text-slate-900">checkout.session.completed</code>,{' '}
                  <code className="font-mono text-slate-900">invoice.paid</code>,{' '}
                  <code className="font-mono text-slate-900">invoice.payment_failed</code> e{' '}
                  <code className="font-mono text-slate-900">customer.subscription.updated</code>.
                </p>
              </div>

              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 font-semibold text-slate-900">
                  Eventos Verificados Recebidos para esta Escola
                </div>
                {!overview || overview.webhookEvents.length === 0 ? (
                  <div className="p-8 text-center space-y-1.5">
                    <div className="text-sm font-semibold text-slate-900">
                      Nenhum evento webhook recebido nesta sessão do servidor ainda
                    </div>
                    <p className="text-[11px] text-slate-500 max-w-md mx-auto">
                      Quando o Stripe enviar eventos assinados para <code className="font-mono">/api/stripe/webhook</code> referentes ao seu e-mail ou código escolar ({resolvedAdminCode || 'ADM'}), eles aparecerão aqui em tempo real após atualizar.
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50 text-[11px] font-semibold text-slate-600 border-b border-slate-200">
                          <th className="py-2.5 px-4">Evento</th>
                          <th className="py-2.5 px-4">Recebido em</th>
                          <th className="py-2.5 px-4">Resumo</th>
                          <th className="py-2.5 px-4 text-right">Valor</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {overview.webhookEvents.map((ev) => (
                          <tr key={ev.eventId} className="hover:bg-slate-50/70">
                            <td className="py-2.5 px-4">
                              <div className="font-mono font-semibold text-slate-900">
                                {ev.eventType}
                              </div>
                              <div className="text-[11px] text-slate-500 font-mono">
                                {ev.eventId}
                              </div>
                            </td>
                            <td className="py-2.5 px-4 font-mono tabular-nums text-[11px] text-slate-600">
                              {formatPtBrDateTime(ev.receivedAtIso)}
                            </td>
                            <td className="py-2.5 px-4 text-slate-700">
                              <div>{ev.summary}</div>
                              <div className="text-[11px] text-slate-500 font-mono">
                                Status: {ev.status}
                              </div>
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                              {ev.amountCents > 0 ? formatCurrencyBrl(ev.amountCents) : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
