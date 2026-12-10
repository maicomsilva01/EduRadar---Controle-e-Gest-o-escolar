import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  FileCheck2,
  Info,
  Loader2,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { formatCurrencyBrl } from '../services/authRbacService';
import { StripePaymentService } from '../services/stripePaymentService';
import {
  DeveloperBillingConfig,
  PixKeyType,
  PixReceiptVerificationResult,
  StripePixChargeResult,
  StripePixStatusResult,
  StripeVerifiedPaymentResult,
} from '../types';

export interface PixRenewalConfirmationPayload {
  method: 'pix';
  pixTxId?: string;
  pixKeyUsed?: string;
  stripeVerified?: StripeVerifiedPaymentResult;
  pixReceiptVerification?: PixReceiptVerificationResult;
}

interface PixRenewalModuleProps {
  amountCents: number;
  subtotalCents?: number;
  taxAmountCents?: number;
  expirationDays: number;
  schoolId: string;
  schoolName: string;
  adminCode: string;
  billingConfig?: DeveloperBillingConfig | null;
  reminderInstruction?: string;
  submittingExternal?: boolean;
  onPixConfirmed: (payload: PixRenewalConfirmationPayload) => Promise<void> | void;
  onError?: (msg: string | null) => void;
}

function formatPixKeyTypeLabel(type?: PixKeyType): string {
  switch (type) {
    case 'cpf_cnpj':
      return 'CPF / CNPJ';
    case 'email':
      return 'E-mail';
    case 'phone':
      return 'Telefone';
    default:
      return 'Chave Aleatória (EVP)';
  }
}

function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

export const PixRenewalModule: React.FC<PixRenewalModuleProps> = ({
  amountCents,
  subtotalCents,
  taxAmountCents = 0,
  expirationDays,
  schoolId,
  schoolName,
  adminCode,
  billingConfig,
  reminderInstruction,
  submittingExternal = false,
  onPixConfirmed,
  onError,
}) => {
  const [charge, setCharge] = useState<StripePixChargeResult | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [loadingCharge, setLoadingCharge] = useState<boolean>(true);
  const [moduleError, setModuleError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>(
    'Realize o pagamento via Pix e anexe o comprovante acima para liberar a chave por 24 horas.'
  );
  const [lastStatus, setLastStatus] = useState<StripePixStatusResult | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [copiedField, setCopiedField] = useState<'brCode' | 'pixKey' | null>(null);

  // Attached Pix Receipt Automation State
  const [attachedReceipt, setAttachedReceipt] = useState<{
    fileName: string;
    mimeType: string;
    fileBase64: string;
  } | null>(null);
  const [verifyingReceipt, setVerifyingReceipt] = useState<boolean>(false);
  const [receiptResult, setReceiptResult] = useState<PixReceiptVerificationResult | null>(null);
  const [fallbackReceiptDate, setFallbackReceiptDate] = useState<string>(() =>
    new Date().toLocaleDateString('pt-BR')
  );
  const [fallbackReceiptTxId, setFallbackReceiptTxId] = useState<string>('');
  const receiptInputRef = useRef<HTMLInputElement | null>(null);

  const confirmedTriggeredRef = useRef<boolean>(false);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const triggerPixConfirmed = useCallback(
    async (payload: PixRenewalConfirmationPayload) => {
      if (confirmedTriggeredRef.current) return;
      confirmedTriggeredRef.current = true;
      await onPixConfirmed(payload);
    },
    [onPixConfirmed]
  );

  const loadOrCreatePixCharge = useCallback(async () => {
    setLoadingCharge(true);
    setModuleError(null);
    onErrorRef.current?.(null);
    confirmedTriggeredRef.current = false;
    setLastStatus(null);
    setQrDataUrl('');

    try {
      await StripePaymentService.getPixConfig();

      const created = await StripePaymentService.createPixCharge({
        amountCents,
        subtotalCents: subtotalCents ?? amountCents,
        taxAmountCents,
        schoolId,
        schoolName,
        adminCode,
        fallbackPixKey: billingConfig?.pixKey || undefined,
        fallbackPixKeyType: billingConfig?.pixKeyType,
        fallbackBeneficiaryName: billingConfig?.beneficiaryName || undefined,
      });

      setCharge(created);
      setNowMs(Date.now());
      setStatusMessage(
        'QR Code Pix dinâmico pronto. Após transferir, anexe o comprovante para liberar a chave por 24 horas.'
      );

      if (created.status === 'succeeded') {
        setStatusMessage('Pagamento Pix confirmado.');
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Não foi possível preparar a cobrança Pix.';
      setModuleError(msg);
      onErrorRef.current?.(msg);
    } finally {
      setLoadingCharge(false);
    }
  }, [
    amountCents,
    subtotalCents,
    taxAmountCents,
    schoolId,
    schoolName,
    adminCode,
    billingConfig?.pixKey,
    billingConfig?.pixKeyType,
    billingConfig?.beneficiaryName,
  ]);

  useEffect(() => {
    void loadOrCreatePixCharge();
  }, [loadOrCreatePixCharge]);

  // Generate dynamic QR Code image safely via qrcode.toDataURL (zero raw SVG/HTML injection)
  useEffect(() => {
    if (!charge?.brCodePayload) {
      setQrDataUrl('');
      return;
    }
    let active = true;
    QRCode.toDataURL(charge.brCodePayload, {
      width: 224,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });

    return () => {
      active = false;
    };
  }, [charge?.brCodePayload]);

  // Live 1-second expiration countdown timer
  useEffect(() => {
    if (!charge?.expiresAtIso) return;
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [charge?.expiresAtIso]);

  const remainingSeconds = useMemo(() => {
    if (!charge?.expiresAtIso) return 0;
    const expMs = new Date(charge.expiresAtIso).getTime();
    if (Number.isNaN(expMs)) return 0;
    return Math.max(0, Math.floor((expMs - nowMs) / 1000));
  }, [charge?.expiresAtIso, nowMs]);

  const totalDurationSeconds = Math.max(60, charge?.expiresAfterSeconds || 900);
  const progressPct = Math.min(
    100,
    Math.max(0, Math.round((remainingSeconds / totalDurationSeconds) * 100))
  );
  const isSucceeded = lastStatus?.status === 'succeeded' || charge?.status === 'succeeded';
  const isExpired =
    Boolean(charge) &&
    !isSucceeded &&
    (remainingSeconds <= 0 || lastStatus?.status === 'expired');

  // Subscribe to real-time SSE updates pushed by server.ts
  useEffect(() => {
    if (!charge?.chargeId || isSucceeded || isExpired) return;

    const unsubscribe = StripePaymentService.subscribePixChargeStream(
      charge.chargeId,
      {
        onStatus: (res) => {
          setLastStatus(res);
          if (res.status === 'succeeded' && res.message) {
            setStatusMessage(res.message);
          }
          if (res.verified && res.status === 'succeeded' && res.payment) {
            void triggerPixConfirmed({
              method: 'pix',
              pixTxId: res.payment.txId || charge.txId,
              pixKeyUsed: charge.pixKey || res.payment.pixKeyUsed,
              stripeVerified: res.payment,
            });
          }
        },
        onError: () => {
          // Keep manual check available if SSE stream disconnects
        },
      }
    );

    return () => {
      unsubscribe();
    };
  }, [charge?.chargeId, charge?.pixKey, charge?.txId, isSucceeded, isExpired, triggerPixConfirmed]);

  const handleCopy = async (text: string, field: 'brCode' | 'pixKey') => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      window.setTimeout(() => {
        setCopiedField((prev) => (prev === field ? null : prev));
      }, 2200);
    } catch {
      // Clipboard blocked in restricted context
    }
  };

  const runReceiptAutoVerification = useCallback(
    async (
      filePayload: { fileName: string; mimeType: string; fileBase64: string },
      overrides?: { manualDateInput?: string; manualTxIdInput?: string }
    ) => {
      if (!charge || isExpired) return;
      setVerifyingReceipt(true);
      setModuleError(null);
      onErrorRef.current?.(null);

      try {
        const result = await StripePaymentService.verifyPixReceipt({
          fileName: filePayload.fileName,
          mimeType: filePayload.mimeType,
          fileBase64: filePayload.fileBase64,
          expectedAmountCents: charge.amountCents,
          expectedBeneficiary: charge.beneficiaryName,
          expectedPixKey: charge.pixKey,
          expectedTxId: charge.txId,
          manualDateInput: overrides?.manualDateInput,
          manualTxIdInput: overrides?.manualTxIdInput,
        });

        setReceiptResult(result);
        if (result.transactionDateLabel && !overrides?.manualDateInput) {
          setFallbackReceiptDate(result.transactionDateLabel.split(' ')[0] || '');
        }
        if (result.transactionId && !overrides?.manualTxIdInput) {
          setFallbackReceiptTxId(result.transactionId);
        }

        if (result.verified) {
          setStatusMessage(
            `Comprovante conferido (Data ${result.transactionDateLabel} · ID ${result.transactionId}). Liberando chave de acesso por 24 horas...`
          );
          await triggerPixConfirmed({
            method: 'pix',
            pixTxId: result.transactionId,
            pixKeyUsed: charge.pixKey,
            pixReceiptVerification: result,
          });
        } else if (result.errorReason) {
          setModuleError(result.errorReason);
          onErrorRef.current?.(result.errorReason);
        }
      } catch (err) {
        confirmedTriggeredRef.current = false;
        const msg =
          err instanceof Error
            ? err.message
            : 'Não foi possível conferir o comprovante Pix anexado.';
        setModuleError(msg);
        onErrorRef.current?.(msg);
      } finally {
        setVerifyingReceipt(false);
      }
    },
    [charge, isExpired, triggerPixConfirmed]
  );

  const handleReceiptFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !charge || isExpired) return;

    const allowedTypes = [
      'image/png',
      'image/jpeg',
      'image/jpg',
      'image/webp',
      'application/pdf',
      'text/plain',
    ];
    const resolvedMime =
      file.type ||
      (file.name.toLowerCase().endsWith('.txt')
        ? 'text/plain'
        : file.name.toLowerCase().endsWith('.pdf')
          ? 'application/pdf'
          : 'image/png');

    if (!allowedTypes.includes(resolvedMime.toLowerCase())) {
      const msg = 'Formato inválido. Anexe o comprovante Pix em PNG, JPG, WebP, PDF ou TXT.';
      setModuleError(msg);
      onErrorRef.current?.(msg);
      return;
    }

    if (file.size > 8 * 1024 * 1024) {
      const msg = 'O arquivo do comprovante excede o limite de 8 MB.';
      setModuleError(msg);
      onErrorRef.current?.(msg);
      return;
    }

    setModuleError(null);
    onErrorRef.current?.(null);
    setReceiptResult(null);

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) {
        setModuleError('Não foi possível ler o arquivo selecionado.');
        return;
      }
      const nextPayload = {
        fileName: file.name,
        mimeType: resolvedMime,
        fileBase64: dataUrl,
      };
      setAttachedReceipt(nextPayload);
      void runReceiptAutoVerification(nextPayload);
    };
    reader.readAsDataURL(file);
  };

  if (loadingCharge) {
    return (
      <div className="border border-slate-200 rounded-xl p-6 bg-white flex flex-col items-center justify-center gap-2.5 text-center">
        <Loader2 className="w-6 h-6 text-emerald-600 animate-spin" />
        <div className="text-xs font-semibold text-slate-900">
          Gerando QR Code Pix Dinâmico e Temporizador...
        </div>
        <p className="text-[11px] text-slate-500 max-w-xs">
          Carregando a Chave Pix configurada e montando o código Pix Copia e Cola.
        </p>
      </div>
    );
  }

  if (moduleError && !charge) {
    return (
      <div className="border border-rose-200 bg-rose-50 rounded-xl p-4 space-y-3 text-xs">
        <div className="flex items-start gap-2 text-rose-900">
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          <div>
            <div className="font-bold">Não foi possível iniciar o pagamento via Pix</div>
            <p className="text-[11px] text-rose-800 mt-0.5">{moduleError}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadOrCreatePixCharge()}
          className="px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold text-[11px] inline-flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Tentar Gerar QR Code Novamente</span>
        </button>
      </div>
    );
  }

  if (!charge) return null;

  const effectiveQrSrc = qrDataUrl || charge.stripeQrImageUrl || '';
  const urgentTimer = remainingSeconds > 0 && remainingSeconds <= 120;
  const effectiveReminderInstruction = (
    reminderInstruction ??
    billingConfig?.pixReminderInstruction ??
    ''
  ).trim();

  return (
    <div className="border border-slate-200 rounded-xl bg-white overflow-hidden text-xs">
      {/* Header strip with Live Expiration Countdown Timer */}
      <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <QrCode className="w-4 h-4 text-emerald-700 shrink-0" />
          <div>
            <div className="font-bold text-slate-900 text-xs">
              Pagamento Instantâneo via Pix
            </div>
            <div className="text-[11px] text-slate-500">
              QR Code Dinâmico EMVCo · Chave Configurada para Recebimento
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="text-right">
            <div className="text-[10px] uppercase tracking-wide font-semibold text-slate-500">
              {isSucceeded
                ? 'Pagamento Confirmado'
                : isExpired
                  ? 'Código Expirado'
                  : 'Expira em'}
            </div>
            <div
              className={`font-mono tabular-nums text-sm font-bold flex items-center justify-end gap-1 ${
                isSucceeded
                  ? 'text-emerald-700'
                  : isExpired
                    ? 'text-rose-700'
                    : urgentTimer
                      ? 'text-amber-700'
                      : 'text-slate-900'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              <span>{isSucceeded ? 'PAGO' : formatCountdown(remainingSeconds)}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Countdown Progress Line */}
      <div className="h-1 w-full bg-slate-100">
        <div
          className={`h-full transition-all duration-500 ${
            isSucceeded
              ? 'bg-emerald-600'
              : isExpired
                ? 'bg-rose-500'
                : urgentTimer
                  ? 'bg-amber-500'
                  : 'bg-emerald-600'
          }`}
          style={{ width: `${isSucceeded ? 100 : progressPct}%` }}
        />
      </div>

      <div className="p-4 space-y-4">
        {moduleError && (
          <div className="bg-rose-50 border border-rose-200 rounded-lg p-2.5 flex items-start gap-2 text-rose-800 text-[11px]">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span>{moduleError}</span>
          </div>
        )}

        {effectiveReminderInstruction && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5 flex items-start gap-2.5 text-amber-950 text-[11px]">
            <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-0.5 min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-wide text-amber-800">
                Instrução de Lembrete
              </div>
              <p className="leading-relaxed break-words">{effectiveReminderInstruction}</p>
            </div>
          </div>
        )}

        {/* Main 2-column layout: Dynamic QR Code + Charge Metadata */}
        <div className="grid grid-cols-1 md:grid-cols-[216px_1fr] gap-4 items-start">
          {/* QR Code Surface */}
          <div className="border border-slate-200 rounded-xl p-3 bg-slate-50 flex flex-col items-center justify-center gap-2 relative">
            {effectiveQrSrc ? (
              <div className="relative bg-white p-2 rounded-lg border border-slate-200">
                <img
                  src={effectiveQrSrc}
                  alt="QR Code Pix Dinâmico para Renovação EduRadar"
                  className={`w-44 h-44 object-contain transition-opacity ${
                    isExpired ? 'opacity-20 grayscale' : 'opacity-100'
                  }`}
                />
                {isExpired && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center p-3 text-center">
                    <span className="text-[11px] font-bold text-rose-800 bg-white/95 border border-rose-200 rounded-md px-2.5 py-1 shadow-xs">
                      QR Code Expirado
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <div className="w-44 h-44 bg-white border border-slate-200 rounded-lg flex items-center justify-center text-slate-400">
                <QrCode className="w-10 h-10" />
              </div>
            )}

            <div className="text-center w-full">
              <div className="text-[10px] text-slate-500 font-medium">Valor Total da Renovação</div>
              <div className="font-mono tabular-nums text-sm font-bold text-slate-900">
                {formatCurrencyBrl(charge.amountCents)}
              </div>
              {charge.taxAmountCents > 0 && (
                <div className="text-[10px] font-mono tabular-nums text-slate-500">
                  Base {formatCurrencyBrl(charge.subtotalCents)} +{' '}
                  {formatCurrencyBrl(charge.taxAmountCents)} imp.
                </div>
              )}
            </div>

            {isExpired && (
              <button
                type="button"
                onClick={() => void loadOrCreatePixCharge()}
                className="w-full py-2 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold text-[11px] inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Gerar Novo QR Code</span>
              </button>
            )}
          </div>

          {/* Configured Pix Key + Copia e Cola + Detailed Step Instructions */}
          <div className="space-y-3 min-w-0">
            <div className="border border-slate-200 rounded-lg p-3 space-y-2 bg-white">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                <div>
                  <div className="text-slate-500">Beneficiário</div>
                  <div className="font-semibold text-slate-900 truncate">
                    {charge.beneficiaryName}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Identificador TXID</div>
                  <div className="font-mono tabular-nums font-semibold text-slate-900 truncate">
                    {charge.txId}
                  </div>
                </div>
              </div>

              {charge.pixKey && (
                <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[10px] text-slate-500">
                      Chave Pix Configurada ({formatPixKeyTypeLabel(charge.pixKeyType)})
                    </div>
                    <div className="font-mono text-[11px] font-semibold text-slate-900 truncate">
                      {charge.pixKey}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopy(charge.pixKey, 'pixKey')}
                    className="shrink-0 px-2.5 py-1.5 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 font-semibold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                  >
                    {copiedField === 'pixKey' ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-600" />
                        <span>Copiada</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copiar Chave</span>
                      </>
                    )}
                  </button>
                </div>
              )}

              <div className="pt-2 border-t border-slate-100 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-semibold text-slate-600">
                    Pix Copia e Cola (EMV BR Code Dinâmico)
                  </span>
                  <button
                    type="button"
                    disabled={isExpired}
                    onClick={() => void handleCopy(charge.brCodePayload, 'brCode')}
                    className="px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white font-semibold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                  >
                    {copiedField === 'brCode' ? (
                      <>
                        <Check className="w-3 h-3" />
                        <span>Código Copiado</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copiar Pix Copia e Cola</span>
                      </>
                    )}
                  </button>
                </div>
                <div className="font-mono text-[10px] text-slate-700 bg-slate-50 border border-slate-200 rounded-md p-2 break-all max-h-16 overflow-y-auto select-all">
                  {charge.brCodePayload}
                </div>
              </div>
            </div>

            {/* Detailed Step-by-Step Instructions */}
            <div className="border border-slate-200 rounded-lg p-3 bg-slate-50/70 space-y-2">
              <div className="font-bold text-slate-900 text-[11px]">
                Instruções Detalhadas para Pagamento via Pix
              </div>
              <ol className="space-y-1.5 text-[11px] text-slate-700">
                <li className="flex items-start gap-2">
                  <span className="font-mono font-bold text-emerald-700 shrink-0">01.</span>
                  <span>
                    Abra o aplicativo do seu banco e acesse a área <strong>Pix</strong> →{' '}
                    <strong>Pagar com QR Code</strong> (ou <strong>Pix Copia e Cola</strong>).
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="font-mono font-bold text-emerald-700 shrink-0">02.</span>
                  <span>
                    Confira os dados do recebedor (<strong>{charge.beneficiaryName}</strong>) e o
                    valor exato de{' '}
                    <strong className="font-mono tabular-nums">
                      {formatCurrencyBrl(charge.amountCents)}
                    </strong>{' '}
                    referente a +{expirationDays} dias de licença.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="font-mono font-bold text-emerald-700 shrink-0">03.</span>
                  <span>
                    Conclua a transferência antes do vencimento do temporizador ({formatCountdown(remainingSeconds)}).
                    O QR Code expira automaticamente ao zerar.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="font-mono font-bold text-emerald-700 shrink-0">04.</span>
                  <span>
                    Anexe o comprovante do Pix abaixo: a automação confere a{' '}
                    <strong>data</strong> e o <strong>ID da transação</strong>, confirma o
                    pagamento e libera a chave de acesso imediatamente por{' '}
                    <strong>24 horas</strong> para conferência do desenvolvedor.
                  </span>
                </li>
              </ol>
            </div>
          </div>
        </div>

        {/* Automated Pix Receipt Upload & 24h Access Release Module */}
        <div className="border border-emerald-200 bg-emerald-50/50 rounded-xl p-3.5 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex items-start gap-2">
              <FileCheck2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold text-slate-900 text-xs">
                  Anexar Comprovante do Pix (Liberação Automática por 24 Horas)
                </div>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  Assim que o arquivo for anexado (PNG, JPG, PDF ou TXT), o sistema confere a data e o ID da transação e libera sua chave por 24 horas.
                </p>
              </div>
            </div>

            <input
              ref={receiptInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,application/pdf,.txt"
              onChange={handleReceiptFileSelected}
              className="hidden"
            />
            <button
              type="button"
              disabled={isExpired || verifyingReceipt || submittingExternal}
              onClick={() => receiptInputRef.current?.click()}
              className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              {verifyingReceipt ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Conferindo Comprovante...</span>
                </>
              ) : (
                <>
                  <Upload className="w-3.5 h-3.5" />
                  <span>
                    {attachedReceipt ? 'Trocar Comprovante Pix' : 'Anexar Comprovante Pix'}
                  </span>
                </>
              )}
            </button>
          </div>

          {attachedReceipt && (
            <div className="bg-white border border-slate-200 rounded-lg p-3 space-y-2.5 text-[11px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono font-semibold text-slate-900 truncate">
                  Arquivo: {attachedReceipt.fileName}
                </span>
                {receiptResult?.verified && (
                  <span className="font-mono text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 rounded">
                    LIBERADO AUTOMATICAMENTE POR 24H
                  </span>
                )}
              </div>

              {receiptResult && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div
                    className={`rounded-lg border px-2.5 py-1.5 ${
                      receiptResult.dateCheckPassed
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-rose-50 border-rose-200 text-rose-900'
                    }`}
                  >
                    <div className="text-[10px] font-semibold">Conferência da Data</div>
                    <div className="font-mono font-bold truncate">
                      {receiptResult.dateCheckPassed
                        ? `OK · ${receiptResult.transactionDateLabel}`
                        : receiptResult.transactionDateLabel || 'Data não identificada'}
                    </div>
                  </div>
                  <div
                    className={`rounded-lg border px-2.5 py-1.5 ${
                      receiptResult.txIdCheckPassed
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-rose-50 border-rose-200 text-rose-900'
                    }`}
                  >
                    <div className="text-[10px] font-semibold">Conferência do ID da Transação</div>
                    <div className="font-mono font-bold truncate">
                      {receiptResult.txIdCheckPassed
                        ? `OK · ${receiptResult.transactionId}`
                        : receiptResult.transactionId || 'ID não identificado'}
                    </div>
                  </div>
                </div>
              )}

              {receiptResult && !receiptResult.verified && receiptResult.needsManualFields && (
                <div className="border-t border-slate-200 pt-2.5 space-y-2">
                  <div className="text-[11px] font-medium text-slate-700">
                    Confirme os dados exatamente como constam no comprovante anexado:
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                        Data do Comprovante (DD/MM/AAAA)
                      </label>
                      <input
                        type="text"
                        value={fallbackReceiptDate}
                        onChange={(e) => setFallbackReceiptDate(e.target.value)}
                        placeholder="Ex: 24/11/2026"
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-900 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                        ID da Transação / E2E / TXID
                      </label>
                      <input
                        type="text"
                        value={fallbackReceiptTxId}
                        onChange={(e) => setFallbackReceiptTxId(e.target.value)}
                        placeholder="Ex: E0000000020261124..."
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-900 font-mono text-xs"
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={verifyingReceipt || submittingExternal}
                    onClick={() =>
                      void runReceiptAutoVerification(attachedReceipt, {
                        manualDateInput: fallbackReceiptDate,
                        manualTxIdInput: fallbackReceiptTxId,
                      })
                    }
                    className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 text-white font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Validar Data e ID do Comprovante e Liberar 24h</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Receipt & 24h Provisional Verification Status Footer */}
        <div className="border-t border-slate-200 pt-3">
          <div className="flex items-center gap-2 text-[11px] text-slate-700">
            {isSucceeded ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
            )}
            <span>{statusMessage}</span>
          </div>
        </div>
      </div>
    </div>
  );
};
