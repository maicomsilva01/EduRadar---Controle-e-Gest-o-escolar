import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  ExternalLink,
  HelpCircle,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  buildStripePaymentLinkCheckoutUrl,
  DEFAULT_STRIPE_PAYMENT_LINK_URL,
  normalizeStripePaymentLinkUrl,
  StripePaymentService,
} from '../services/stripePaymentService';
import { formatCurrencyBrl } from '../services/authRbacService';
import {
  StripePublicConfig,
  StripeTaxCalculationResult,
  StripeVerifiedPaymentResult,
} from '../types';

interface StripePaymentBoxProps {
  amountCents: number;
  expirationDays: number;
  flowType: 'registration' | 'renewal';
  adminCode?: string;
  schoolName?: string;
  schoolId?: string;
  paymentLinkUrl?: string;
  prefilledEmail?: string;
  recurring: boolean;
  onRecurringChange: (next: boolean) => void;
  submitLabel: string;
  submittingExternal?: boolean;
  autoInitWhenAuthenticated?: boolean;
  onPrepareAuth: () => Promise<boolean>;
  onPaymentVerified: (result: StripeVerifiedPaymentResult) => Promise<void> | void;
  onTaxPreviewChange?: (preview: StripeTaxCalculationResult | null) => void;
  onError?: (message: string) => void;
}

export const StripePaymentBox: React.FC<StripePaymentBoxProps> = ({
  amountCents,
  expirationDays,
  adminCode,
  schoolId,
  paymentLinkUrl,
  prefilledEmail,
  submittingExternal = false,
  onPrepareAuth,
  onPaymentVerified,
  onTaxPreviewChange,
  onError,
}) => {
  const [stripeConfig, setStripeConfig] = useState<StripePublicConfig | null>(null);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [verifyingLink, setVerifyingLink] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedRef, setCopiedRef] = useState(false);
  const [manualSessionId, setManualSessionId] = useState('');
  const [showSessionInput, setShowSessionInput] = useState(false);
  const [showConfirmationGuide, setShowConfirmationGuide] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const reportError = useCallback(
    (msg: string) => {
      const clean = msg.trim();
      setLocalError(clean || null);
      if (onError) onError(clean);
    },
    [onError]
  );

  const loadConfig = useCallback(async (force = false) => {
    setLoadingConfig(true);
    const cfg = await StripePaymentService.getPublicConfig(force);
    setStripeConfig(cfg);
    setLoadingConfig(false);
    return cfg;
  }, []);

  useEffect(() => {
    void loadConfig(false);
  }, [loadConfig]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const params = new URLSearchParams(window.location.search);
      const returnedSession = (params.get('session_id') || '').trim();
      if (returnedSession.startsWith('cs_')) {
        setManualSessionId(returnedSession);
        setShowSessionInput(true);
      }
    } catch {
      // Ignore malformed search query
    }
  }, []);

  useEffect(() => {
    if (onTaxPreviewChange) {
      onTaxPreviewChange(null);
    }
  }, [onTaxPreviewChange]);

  const resolvedBasePaymentLink = useMemo(() => {
    if (paymentLinkUrl !== undefined) {
      return normalizeStripePaymentLinkUrl(paymentLinkUrl);
    }
    return (
      normalizeStripePaymentLinkUrl(stripeConfig?.paymentLinkUrl) ||
      DEFAULT_STRIPE_PAYMENT_LINK_URL
    );
  }, [paymentLinkUrl, stripeConfig?.paymentLinkUrl]);

  const referenceCode = useMemo(
    () => (adminCode || schoolId || '').trim(),
    [adminCode, schoolId]
  );

  const checkoutPaymentLinkUrl = useMemo(() => {
    if (!resolvedBasePaymentLink) return '';
    return buildStripePaymentLinkCheckoutUrl(resolvedBasePaymentLink, {
      prefilledEmail,
      clientReferenceId: referenceCode,
    });
  }, [prefilledEmail, referenceCode, resolvedBasePaymentLink]);

  const handleCopyText = async (value: string, kind: 'link' | 'ref') => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      if (kind === 'link') {
        setCopiedLink(true);
        setTimeout(() => setCopiedLink(false), 2200);
      } else {
        setCopiedRef(true);
        setTimeout(() => setCopiedRef(false), 2200);
      }
    } catch {
      // Clipboard blocked
    }
  };

  const handleVerifyPaymentLink = async () => {
    if (verifyingLink || submittingExternal) return;
    setVerifyingLink(true);
    reportError('');
    try {
      const authReady = await onPrepareAuth();
      if (!authReady) {
        return;
      }
      const cleanSessionId = manualSessionId.trim();
      const verified = await StripePaymentService.verifyPaymentLinkCheckout({
        clientReferenceId: referenceCode || undefined,
        sessionId: cleanSessionId.startsWith('cs_') ? cleanSessionId : undefined,
      });
      await onPaymentVerified(verified);
    } catch (err) {
      reportError(
        err instanceof Error
          ? err.message
          : 'Não foi possível verificar o pagamento no Link Stripe.'
      );
    } finally {
      setVerifyingLink(false);
    }
  };

  const linkVerificationReady = Boolean(stripeConfig?.linkVerificationReady);
  const displayTotalCents = amountCents;

  return (
    <div className="border border-slate-200 rounded-xl bg-white overflow-hidden text-xs">
      {/* Plan & Price Summary Header */}
      <div className="px-4 py-3.5 bg-slate-50/75 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 font-bold text-slate-900 text-sm">
            <ShieldCheck className="w-4 h-4 text-indigo-600 shrink-0" />
            <span>Pagamento via Stripe</span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
            <span>Licença de {expirationDays} dias</span>
            {referenceCode && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-slate-700">Ref. {referenceCode}</span>
              </>
            )}
            {prefilledEmail && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono truncate max-w-[200px]">{prefilledEmail}</span>
              </>
            )}
          </div>
        </div>

        <div className="text-right shrink-0">
          <div className="font-mono tabular-nums text-lg font-bold text-slate-900 leading-none">
            {formatCurrencyBrl(displayTotalCents)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {stripeConfig?.mode === 'live'
              ? 'Ambiente Produção'
              : stripeConfig?.mode === 'test'
                ? 'Ambiente Teste Stripe'
                : 'Checkout Externo Stripe'}
          </div>
        </div>
      </div>

      {/* Step 01: Pay via Official Stripe Link */}
      <div className="p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-semibold text-slate-900">
            01. Pagar com segurança no Link oficial Stripe
          </h3>
          <span className="text-[11px] text-slate-500 inline-flex items-center gap-1 whitespace-nowrap">
            <Lock className="w-3 h-3" />
            <span>buy.stripe.com</span>
          </span>
        </div>

        {checkoutPaymentLinkUrl ? (
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={checkoutPaymentLinkUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 min-w-[200px] py-3 px-4 rounded-xl text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap"
            >
              <ExternalLink className="w-4 h-4 shrink-0" />
              <span>Abrir Checkout Stripe ({formatCurrencyBrl(displayTotalCents)})</span>
            </a>

            <button
              type="button"
              onClick={() => void handleCopyText(checkoutPaymentLinkUrl, 'link')}
              className="py-3 px-4 rounded-xl text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>{copiedLink ? 'Link copiado' : 'Copiar link'}</span>
            </button>
          </div>
        ) : (
          <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            Nenhum Link de Pagamento Stripe configurado no momento.
          </p>
        )}
      </div>

      {/* Step 02: Confirm Payment & Activate */}
      <div className="p-4 border-t border-slate-200 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold text-slate-900">
            02. Confirmar pagamento e ativar acesso
          </h3>
          <button
            type="button"
            onClick={() => setShowConfirmationGuide((prev) => !prev)}
            className="text-[11px] font-semibold text-indigo-700 hover:text-indigo-800 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
          >
            <HelpCircle className="w-3.5 h-3.5" />
            <span>Como confirmar?</span>
          </button>
        </div>

        {localError && (
          <div className="bg-rose-50 border border-rose-200 rounded-lg px-3 py-2.5 flex items-start gap-2 text-rose-800 text-[11px]">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span>{localError}</span>
          </div>
        )}

        {showSessionInput && (
          <div>
            <label className="block font-medium text-slate-700 mb-1 text-[11px]">
              ID da Sessão Stripe (opcional — preenchido no retorno automático)
            </label>
            <input
              type="text"
              value={manualSessionId}
              onChange={(e) => setManualSessionId(e.target.value)}
              placeholder="cs_test_..."
              className="w-full font-mono bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 text-[11px] focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={verifyingLink || submittingExternal || loadingConfig}
            onClick={() => void handleVerifyPaymentLink()}
            className="flex-1 min-w-[220px] py-2.5 px-4 rounded-xl text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 transition-colors inline-flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer whitespace-nowrap"
          >
            {verifyingLink || submittingExternal ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Verificando pagamento no Stripe...</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4" />
                <span>Já paguei — Verificar no Stripe e ativar</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => setShowSessionInput((prev) => !prev)}
            className="py-2.5 px-3 rounded-xl text-[11px] font-semibold text-slate-600 hover:text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200 transition-colors cursor-pointer whitespace-nowrap"
          >
            {showSessionInput ? 'Ocultar ID sessão' : 'Informar ID sessão'}
          </button>
        </div>

        {/* Clear Status-Aware Confirmation Explanation */}
        {(showConfirmationGuide || !linkVerificationReady) && (
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2 text-[11px] text-slate-700 leading-relaxed">
            <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-slate-900">
              <span>
                {linkVerificationReady
                  ? 'Verificação automática pela API Stripe ativa'
                  : 'Como confirmar pagamentos realizados no Link Stripe'}
              </span>
              {!loadingConfig && (
                <button
                  type="button"
                  onClick={() => void loadConfig(true)}
                  className="text-[11px] font-semibold text-indigo-700 hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Atualizar status</span>
                </button>
              )}
            </div>

            {linkVerificationReady ? (
              <p>
                Após concluir o pagamento na página do Stripe, clique em{' '}
                <strong>Já paguei — Verificar no Stripe e ativar</strong>. O servidor consulta a sessão paga para{' '}
                <span className="font-mono text-slate-900">
                  {prefilledEmail || 'seu e-mail Google'}
                </span>
                {referenceCode ? (
                  <>
                    {' '}
                    ou referência <span className="font-mono text-slate-900">{referenceCode}</span>
                  </>
                ) : null}{' '}
                e libera sua chave imediatamente.
              </p>
            ) : (
              <div className="space-y-1.5">
                <p>
                  <strong>1. Confirmação automática (1 clique):</strong> Adicione{' '}
                  <code className="font-mono font-semibold text-slate-900 bg-white border border-slate-200 px-1 rounded">
                    STRIPE_SECRET_KEY
                  </code>{' '}
                  em <strong>Settings → Secrets</strong>. Ao voltar do checkout Stripe, o botão verde acima valida automaticamente o pagamento via API.
                </p>
                <p>
                  <strong>2. Liberação manual pelo Desenvolvedor (sem Secret):</strong> Confira o recebimento no painel da Stripe pela referência{' '}
                  <span className="font-mono font-semibold text-slate-900">
                    {referenceCode || prefilledEmail || 'da escola'}
                  </span>
                  {referenceCode && (
                    <button
                      type="button"
                      onClick={() => void handleCopyText(referenceCode, 'ref')}
                      className="ml-1.5 text-indigo-700 hover:underline font-semibold cursor-pointer"
                    >
                      {copiedRef ? 'Copiado' : 'Copiar código'}
                    </button>
                  )}{' '}
                  e gere uma chave prévia (ou renove +30 dias) no <strong>Painel do Desenvolvedor</strong>.
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
