import { loadStripe, Stripe } from '@stripe/stripe-js';
import { auth } from '../firebase';
import {
  PixReceiptVerificationResult,
  PixTrackedChargeSummary,
  StripeBillingAddress,
  StripeIntegrationOverview,
  StripeInvoiceSummary,
  StripePixBackendConfig,
  StripePixChargeResult,
  StripePixStatusResult,
  StripePublicConfig,
  StripeSubscriptionVerifyResponse,
  StripeTaxBehavior,
  StripeTaxBreakdownItem,
  StripeTaxCalculationResult,
  StripeVerifiedPaymentResult,
} from '../types';

export const DEFAULT_STRIPE_PAYMENT_LINK_URL =
  'https://buy.stripe.com/test_bJe4gAgfcbHx9bLdDpdjO00';

export function normalizeStripePaymentLinkUrl(raw?: string | null): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed.length > 240) return '';
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'buy.stripe.com' || parsed.hostname === 'checkout.stripe.com') &&
      parsed.pathname.length > 1
    ) {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

export function buildStripePaymentLinkCheckoutUrl(
  baseUrl?: string | null,
  options?: {
    prefilledEmail?: string;
    clientReferenceId?: string;
  }
): string {
  const safeBase =
    normalizeStripePaymentLinkUrl(baseUrl) || DEFAULT_STRIPE_PAYMENT_LINK_URL;
  try {
    const url = new URL(safeBase);
    const cleanEmail = String(options?.prefilledEmail || '').trim().toLowerCase();
    if (cleanEmail && cleanEmail.includes('@')) {
      url.searchParams.set('prefilled_email', cleanEmail);
    }
    const cleanRef = String(options?.clientReferenceId || '')
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 64);
    if (cleanRef) {
      url.searchParams.set('client_reference_id', cleanRef);
    }
    return url.toString();
  } catch {
    return DEFAULT_STRIPE_PAYMENT_LINK_URL;
  }
}

let cachedConfig: StripePublicConfig | null = null;
let cachedPublishableKey = '';
let cachedStripePromise: Promise<Stripe | null> | null = null;

async function getAuthenticatedIdToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error('Autentique sua conta Google verificada antes de iniciar o pagamento via Stripe.');
  }
  return user.getIdToken();
}

export const StripePaymentService = {
  async getPublicConfig(forceRefresh = false): Promise<StripePublicConfig> {
    if (cachedConfig && !forceRefresh) {
      return cachedConfig;
    }
    try {
      const res = await fetch('/api/stripe/config', { cache: 'no-store' });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as Partial<StripePublicConfig>;
      cachedConfig = {
        configured: Boolean(data.configured && data.publishableKey),
        linkVerificationReady: Boolean(data.linkVerificationReady),
        publishableKey: String(data.publishableKey || ''),
        mode:
          data.mode === 'live' || data.mode === 'test'
            ? data.mode
            : 'unconfigured',
        webhookConfigured: Boolean(data.webhookConfigured),
        taxEnabled: Boolean(data.taxEnabled),
        taxBehavior:
          data.taxBehavior === 'inclusive' || data.taxBehavior === 'exclusive'
            ? data.taxBehavior
            : 'exclusive',
        taxSettingsStatus:
          data.taxSettingsStatus === 'active' || data.taxSettingsStatus === 'pending'
            ? data.taxSettingsStatus
            : 'unknown',
        taxMissingFields: Array.isArray(data.taxMissingFields) ? data.taxMissingFields : [],
        paymentLinkUrl:
          normalizeStripePaymentLinkUrl(data.paymentLinkUrl) ||
          DEFAULT_STRIPE_PAYMENT_LINK_URL,
      };
      return cachedConfig;
    } catch {
      return {
        configured: false,
        linkVerificationReady: false,
        publishableKey: '',
        mode: 'unconfigured',
        webhookConfigured: false,
        taxEnabled: false,
        taxBehavior: 'exclusive',
        taxSettingsStatus: 'unknown',
        taxMissingFields: [],
        paymentLinkUrl: DEFAULT_STRIPE_PAYMENT_LINK_URL,
      };
    }
  },

  getStripePromise(publishableKey: string): Promise<Stripe | null> | null {
    const clean = publishableKey.trim();
    if (!clean) return null;
    if (!cachedStripePromise || cachedPublishableKey !== clean) {
      cachedPublishableKey = clean;
      cachedStripePromise = loadStripe(clean, { locale: 'pt-BR' });
    }
    return cachedStripePromise;
  },

  async calculateTaxPreview(params: {
    amountCents: number;
    taxIdCnpj?: string;
    taxBehavior?: StripeTaxBehavior;
    billingAddress?: StripeBillingAddress;
  }): Promise<StripeTaxCalculationResult> {
    const idToken = await getAuthenticatedIdToken();
    const res = await fetch('/api/stripe/calculate-tax', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(params),
    });

    const data = (await res.json().catch(() => ({}))) as Partial<StripeTaxCalculationResult> & {
      error?: string;
    };

    if (!res.ok) {
      throw new Error(
        data.error || 'Não foi possível calcular impostos no Stripe Tax.'
      );
    }

    return {
      calculationId: String(data.calculationId || ''),
      taxEnabled: Boolean(data.taxEnabled),
      taxApplied: Boolean(data.taxApplied),
      taxBehavior:
        data.taxBehavior === 'inclusive' || data.taxBehavior === 'exclusive'
          ? data.taxBehavior
          : 'exclusive',
      automaticTaxStatus:
        data.automaticTaxStatus === 'complete' ||
        data.automaticTaxStatus === 'requires_location_inputs' ||
        data.automaticTaxStatus === 'failed' ||
        data.automaticTaxStatus === 'disabled'
          ? data.automaticTaxStatus
          : 'unknown',
      taxSettingsStatus:
        data.taxSettingsStatus === 'active' || data.taxSettingsStatus === 'pending'
          ? data.taxSettingsStatus
          : 'unknown',
      subtotalCents: Number(data.subtotalCents ?? params.amountCents),
      taxAmountCents: Number(data.taxAmountCents ?? 0),
      totalCents: Number(data.totalCents ?? params.amountCents),
      taxBreakdown: Array.isArray(data.taxBreakdown) ? data.taxBreakdown : [],
      taxWarning: String(data.taxWarning || ''),
      expiresAtIso: data.expiresAtIso || null,
    };
  },

  async createPaymentIntent(params: {
    amountCents: number;
    recurring: boolean;
    flowType: 'registration' | 'renewal';
    adminCode?: string;
    schoolName?: string;
    schoolId?: string;
    taxIdCnpj?: string;
    taxBehavior?: StripeTaxBehavior;
    taxCalculationId?: string;
    billingAddress?: StripeBillingAddress;
    idempotencySeed?: string;
  }): Promise<{
    clientSecret: string;
    paymentIntentId: string;
    subscriptionId: string;
    customerId: string;
    invoiceId: string;
    invoiceNumber: string;
    hostedInvoiceUrl: string;
    invoicePdf: string;
    subtotalCents: number;
    taxAmountCents: number;
    amountCents: number;
    recurring: boolean;
    taxApplied: boolean;
    taxBehavior: StripeTaxBehavior;
    automaticTaxStatus: string;
    taxBreakdown: StripeTaxBreakdownItem[];
    taxWarning: string;
  }> {
    const idToken = await getAuthenticatedIdToken();
    const res = await fetch('/api/stripe/create-payment-intent', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(params),
    });

    const data = (await res.json().catch(() => ({}))) as {
      error?: string;
      clientSecret?: string;
      paymentIntentId?: string;
      subscriptionId?: string;
      customerId?: string;
      invoiceId?: string;
      invoiceNumber?: string;
      hostedInvoiceUrl?: string;
      invoicePdf?: string;
      subtotalCents?: number;
      taxAmountCents?: number;
      amountCents?: number;
      recurring?: boolean;
      taxApplied?: boolean;
      taxBehavior?: StripeTaxBehavior;
      automaticTaxStatus?: string;
      taxBreakdown?: StripeTaxBreakdownItem[];
      taxWarning?: string;
    };

    if (!res.ok || !data.clientSecret || !data.paymentIntentId) {
      throw new Error(
        data.error || 'Não foi possível preparar a cobrança segura no Stripe.'
      );
    }

    return {
      clientSecret: data.clientSecret,
      paymentIntentId: data.paymentIntentId,
      subscriptionId: String(data.subscriptionId || ''),
      customerId: String(data.customerId || ''),
      invoiceId: String(data.invoiceId || ''),
      invoiceNumber: String(data.invoiceNumber || ''),
      hostedInvoiceUrl: String(data.hostedInvoiceUrl || ''),
      invoicePdf: String(data.invoicePdf || ''),
      subtotalCents: Number(data.subtotalCents ?? params.amountCents),
      taxAmountCents: Number(data.taxAmountCents ?? 0),
      amountCents: Number(data.amountCents || params.amountCents),
      recurring: Boolean(data.recurring),
      taxApplied: Boolean(data.taxApplied),
      taxBehavior:
        data.taxBehavior === 'inclusive' || data.taxBehavior === 'exclusive'
          ? data.taxBehavior
          : 'exclusive',
      automaticTaxStatus: String(data.automaticTaxStatus || ''),
      taxBreakdown: Array.isArray(data.taxBreakdown) ? data.taxBreakdown : [],
      taxWarning: String(data.taxWarning || ''),
    };
  },

  async verifyPayment(params: {
    paymentIntentId: string;
    subscriptionId?: string;
    invoiceId?: string;
  }): Promise<StripeVerifiedPaymentResult> {
    const idToken = await getAuthenticatedIdToken();
    const res = await fetch('/api/stripe/verify-payment', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(params),
    });

    const data = (await res.json().catch(() => ({}))) as Partial<StripeVerifiedPaymentResult> & {
      error?: string;
    };

    if (!res.ok || !data.verified || !data.paymentIntentId) {
      throw new Error(
        data.error || 'O pagamento ainda não foi confirmado pelo Stripe.'
      );
    }

    return {
      verified: true,
      paymentIntentId: data.paymentIntentId,
      subscriptionId: String(data.subscriptionId || ''),
      customerId: String(data.customerId || ''),
      amountCents: Number(data.amountCents || 0),
      cardBrand: String(data.cardBrand || 'STRIPE'),
      cardLast4: String(data.cardLast4 || ''),
      cardExpiry: String(data.cardExpiry || ''),
      cardHolder: String(data.cardHolder || ''),
      cardFunding: String(data.cardFunding || 'credit'),
      recurring: Boolean(data.recurring),
      txId: String(data.txId || data.paymentIntentId),
      bankConfirmationCode: String(data.bankConfirmationCode || ''),
      receiptUrl: String(data.receiptUrl || ''),
      invoiceId: data.invoiceId ? String(data.invoiceId) : undefined,
      invoiceNumber: data.invoiceNumber ? String(data.invoiceNumber) : undefined,
      hostedInvoiceUrl: data.hostedInvoiceUrl ? String(data.hostedInvoiceUrl) : undefined,
      invoicePdf: data.invoicePdf ? String(data.invoicePdf) : undefined,
      subtotalCents: typeof data.subtotalCents === 'number' ? data.subtotalCents : undefined,
      taxAmountCents: typeof data.taxAmountCents === 'number' ? data.taxAmountCents : undefined,
      taxBehavior:
        data.taxBehavior === 'inclusive' || data.taxBehavior === 'exclusive'
          ? data.taxBehavior
          : undefined,
      automaticTaxStatus: data.automaticTaxStatus ? String(data.automaticTaxStatus) : undefined,
      taxBreakdown: Array.isArray(data.taxBreakdown) ? data.taxBreakdown : undefined,
    };
  },

  async verifyPaymentLinkCheckout(params: {
    clientReferenceId?: string;
    sessionId?: string;
  }): Promise<StripeVerifiedPaymentResult> {
    const idToken = await getAuthenticatedIdToken();
    const res = await fetch('/api/stripe/verify-payment-link', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(params),
    });

    const data = (await res.json().catch(() => ({}))) as Partial<StripeVerifiedPaymentResult> & {
      error?: string;
    };

    if (!res.ok || !data.verified || !data.paymentIntentId) {
      throw new Error(
        data.error || 'O pagamento via Link Stripe ainda não foi localizado ou confirmado.'
      );
    }

    return {
      verified: true,
      paymentIntentId: data.paymentIntentId,
      subscriptionId: String(data.subscriptionId || ''),
      customerId: String(data.customerId || ''),
      amountCents: Number(data.amountCents || 0),
      cardBrand: String(data.cardBrand || 'STRIPE_LINK'),
      cardLast4: String(data.cardLast4 || ''),
      cardExpiry: String(data.cardExpiry || ''),
      cardHolder: String(data.cardHolder || ''),
      cardFunding: String(data.cardFunding || 'credit'),
      recurring: Boolean(data.recurring),
      txId: String(data.txId || data.paymentIntentId),
      bankConfirmationCode: String(data.bankConfirmationCode || ''),
      receiptUrl: String(data.receiptUrl || ''),
      invoiceId: data.invoiceId ? String(data.invoiceId) : undefined,
      invoiceNumber: data.invoiceNumber ? String(data.invoiceNumber) : undefined,
      hostedInvoiceUrl: data.hostedInvoiceUrl ? String(data.hostedInvoiceUrl) : undefined,
      invoicePdf: data.invoicePdf ? String(data.invoicePdf) : undefined,
      subtotalCents: typeof data.subtotalCents === 'number' ? data.subtotalCents : undefined,
      taxAmountCents: typeof data.taxAmountCents === 'number' ? data.taxAmountCents : undefined,
      taxBehavior:
        data.taxBehavior === 'inclusive' || data.taxBehavior === 'exclusive'
          ? data.taxBehavior
          : undefined,
      automaticTaxStatus: data.automaticTaxStatus ? String(data.automaticTaxStatus) : undefined,
      taxBreakdown: Array.isArray(data.taxBreakdown) ? data.taxBreakdown : undefined,
    };
  },

  async listInvoices(): Promise<StripeInvoiceSummary[]> {
    const idToken = await getAuthenticatedIdToken();
    const res = await fetch('/api/stripe/invoices', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
      cache: 'no-store',
    });

    const data = (await res.json().catch(() => ({}))) as {
      error?: string;
      invoices?: StripeInvoiceSummary[];
    };

    if (!res.ok) {
      throw new Error(data.error || 'Não foi possível consultar suas faturas no Stripe.');
    }

    return Array.isArray(data.invoices) ? data.invoices : [];
  },

  async createCustomerPortalSession(returnUrl: string): Promise<string> {
    const idToken = await getAuthenticatedIdToken();
    const res = await fetch('/api/stripe/customer-portal', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ returnUrl }),
    });

    const data = (await res.json().catch(() => ({}))) as {
      error?: string;
      url?: string;
    };

    if (!res.ok || !data.url) {
      throw new Error(
        data.error || 'Não foi possível abrir o Portal de Faturas do Cliente Stripe.'
      );
    }

    return data.url;
  },

  async getIntegrationOverview(options?: {
    clientReferenceId?: string;
    schoolId?: string;
  }): Promise<StripeIntegrationOverview> {
    const idToken = await getAuthenticatedIdToken();
    const qs = new URLSearchParams();
    if (options?.clientReferenceId) {
      qs.set('clientReferenceId', options.clientReferenceId);
    }
    if (options?.schoolId) {
      qs.set('schoolId', options.schoolId);
    }
    const querySuffix = qs.toString() ? `?${qs.toString()}` : '';
    const res = await fetch(`/api/stripe/subscription-overview${querySuffix}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
      cache: 'no-store',
    });

    const data = (await res.json().catch(() => ({}))) as Partial<StripeIntegrationOverview> & {
      error?: string;
    };

    if (!res.ok) {
      throw new Error(
        data.error || 'Não foi possível consultar faturas pendentes e assinatura no Stripe.'
      );
    }

    return {
      configured: Boolean(data.configured),
      linkVerificationReady: Boolean(data.linkVerificationReady),
      publishableKey: String(data.publishableKey || ''),
      mode:
        data.mode === 'live' || data.mode === 'test' ? data.mode : 'unconfigured',
      webhookConfigured: Boolean(data.webhookConfigured),
      webhookEndpointPath: String(data.webhookEndpointPath || '/api/stripe/webhook'),
      customerId: String(data.customerId || ''),
      pendingCount: Number(data.pendingCount || 0),
      pendingTotalCents: Number(data.pendingTotalCents || 0),
      pendingInvoices: Array.isArray(data.pendingInvoices) ? data.pendingInvoices : [],
      invoices: Array.isArray(data.invoices) ? data.invoices : [],
      subscriptions: Array.isArray(data.subscriptions) ? data.subscriptions : [],
      webhookEvents: Array.isArray(data.webhookEvents) ? data.webhookEvents : [],
      lastWebhookReceivedAtIso: data.lastWebhookReceivedAtIso || null,
    };
  },

  async verifySubscriptionStatus(params: {
    subscriptionId?: string;
    invoiceId?: string;
    sessionId?: string;
    clientReferenceId?: string;
  }): Promise<StripeSubscriptionVerifyResponse> {
    const idToken = await getAuthenticatedIdToken();
    const res = await fetch('/api/stripe/verify-subscription', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(params),
    });

    const data = (await res.json().catch(() => ({}))) as Partial<StripeSubscriptionVerifyResponse> & {
      error?: string;
    };

    if (!res.ok) {
      throw new Error(
        data.error || 'Não foi possível verificar o status da assinatura no Stripe.'
      );
    }

    return {
      verified: Boolean(data.verified),
      subscriptionStatus: String(data.subscriptionStatus || 'none'),
      subscriptionId: String(data.subscriptionId || ''),
      customerId: String(data.customerId || ''),
      currentPeriodEndIso: data.currentPeriodEndIso || null,
      webhookConfirmed: Boolean(data.webhookConfirmed),
      latestWebhookEvent: data.latestWebhookEvent || null,
      pendingInvoiceId: data.pendingInvoiceId,
      pendingInvoiceUrl: data.pendingInvoiceUrl,
      message: String(data.message || ''),
      payment: data.payment,
    };
  },

  async getPixConfig(): Promise<StripePixBackendConfig> {
    const idToken = await getAuthenticatedIdToken();
    const res = await fetch('/api/stripe/pix-config', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
      cache: 'no-store',
    });

    const data = (await res.json().catch(() => ({}))) as Partial<StripePixBackendConfig> & {
      error?: string;
    };

    if (!res.ok) {
      throw new Error(
        data.error || 'Não foi possível carregar a configuração Pix do servidor.'
      );
    }

    return {
      configured: Boolean(data.configured),
      pixKey: String(data.pixKey || ''),
      pixKeyType:
        data.pixKeyType === 'cpf_cnpj' ||
        data.pixKeyType === 'email' ||
        data.pixKeyType === 'phone' ||
        data.pixKeyType === 'random'
          ? data.pixKeyType
          : 'random',
      beneficiaryName: String(data.beneficiaryName || 'EDURADAR'),
      city: String(data.city || 'SAO PAULO'),
      expiresAfterSeconds: Number(data.expiresAfterSeconds || 900),
      stripePixSupported: Boolean(data.stripePixSupported),
      pixWebhookPath: String(data.pixWebhookPath || '/api/stripe/pix-webhook'),
      pixWebhookConfigured: Boolean(data.pixWebhookConfigured),
    };
  },

  async createPixCharge(params: {
    amountCents: number;
    subtotalCents?: number;
    taxAmountCents?: number;
    schoolId?: string;
    schoolName?: string;
    adminCode?: string;
    fallbackPixKey?: string;
    fallbackPixKeyType?: StripePixBackendConfig['pixKeyType'];
    fallbackBeneficiaryName?: string;
    expiresAfterSeconds?: number;
  }): Promise<StripePixChargeResult> {
    const idToken = await getAuthenticatedIdToken();
    const res = await fetch('/api/stripe/pix/create-charge', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(params),
    });

    const data = (await res.json().catch(() => ({}))) as Partial<StripePixChargeResult> & {
      error?: string;
    };

    if (!res.ok || !data.chargeId || !data.brCodePayload) {
      throw new Error(
        data.error || 'Não foi possível gerar a cobrança e o QR Code Pix.'
      );
    }

    return {
      chargeId: String(data.chargeId),
      paymentIntentId: String(data.paymentIntentId || ''),
      source: data.source === 'stripe_pix' ? 'stripe_pix' : 'backend_pix_key',
      status:
        data.status === 'processing' ||
        data.status === 'succeeded' ||
        data.status === 'payment_failed' ||
        data.status === 'canceled' ||
        data.status === 'expired'
          ? data.status
          : 'requires_action',
      amountCents: Number(data.amountCents || params.amountCents),
      subtotalCents: Number(data.subtotalCents ?? params.subtotalCents ?? params.amountCents),
      taxAmountCents: Number(data.taxAmountCents ?? params.taxAmountCents ?? 0),
      pixKey: String(data.pixKey || ''),
      pixKeyType:
        data.pixKeyType === 'cpf_cnpj' ||
        data.pixKeyType === 'email' ||
        data.pixKeyType === 'phone' ||
        data.pixKeyType === 'random'
          ? data.pixKeyType
          : 'random',
      beneficiaryName: String(data.beneficiaryName || 'EDURADAR'),
      txId: String(data.txId || ''),
      brCodePayload: String(data.brCodePayload),
      stripeQrImageUrl: data.stripeQrImageUrl ? String(data.stripeQrImageUrl) : undefined,
      hostedInstructionsUrl: data.hostedInstructionsUrl
        ? String(data.hostedInstructionsUrl)
        : undefined,
      expiresAtIso: String(data.expiresAtIso || new Date(Date.now() + 900 * 1000).toISOString()),
      expiresAfterSeconds: Number(data.expiresAfterSeconds || 900),
      createdAtIso: String(data.createdAtIso || new Date().toISOString()),
      message: data.message ? String(data.message) : undefined,
    };
  },

  async getPixChargeStatus(chargeId: string): Promise<StripePixStatusResult> {
    const idToken = await getAuthenticatedIdToken();
    const res = await fetch(
      `/api/stripe/pix/status/${encodeURIComponent(chargeId)}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
        cache: 'no-store',
      }
    );

    const data = (await res.json().catch(() => ({}))) as Partial<StripePixStatusResult> & {
      error?: string;
    };

    if (!res.ok) {
      throw new Error(
        data.error || 'Não foi possível consultar o status da cobrança Pix no Stripe.'
      );
    }

    return {
      chargeId: String(data.chargeId || chargeId),
      paymentIntentId: String(data.paymentIntentId || ''),
      status:
        data.status === 'processing' ||
        data.status === 'succeeded' ||
        data.status === 'payment_failed' ||
        data.status === 'canceled' ||
        data.status === 'expired'
          ? data.status
          : 'requires_action',
      verified: Boolean(data.verified),
      webhookConfirmed: Boolean(data.webhookConfirmed),
      lastEventType: data.lastEventType ? String(data.lastEventType) : undefined,
      lastEventId: data.lastEventId ? String(data.lastEventId) : undefined,
      confirmedAtIso: data.confirmedAtIso || null,
      expiresAtIso: data.expiresAtIso || null,
      lastCheckedAtIso: data.lastCheckedAtIso || null,
      autoCheckIntervalSeconds: Number(data.autoCheckIntervalSeconds || 10),
      message: String(data.message || ''),
      payment: data.payment,
    };
  },

  async listPixCharges(schoolId?: string): Promise<PixTrackedChargeSummary[]> {
    const idToken = await getAuthenticatedIdToken();
    const qs = new URLSearchParams();
    if (schoolId) {
      qs.set('schoolId', schoolId);
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    const res = await fetch(`/api/stripe/pix/charges${suffix}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
      cache: 'no-store',
    });

    const data = (await res.json().catch(() => ({}))) as {
      error?: string;
      charges?: PixTrackedChargeSummary[];
    };

    if (!res.ok) {
      throw new Error(
        data.error || 'Não foi possível consultar as cobranças Pix em andamento.'
      );
    }

    return Array.isArray(data.charges) ? data.charges : [];
  },

  subscribePixChargeStream(
    chargeId: string,
    callbacks: {
      onStatus: (status: StripePixStatusResult) => void;
      onError?: (err: Error) => void;
    }
  ): () => void {
    const controller = new AbortController();
    let stopped = false;

    const connect = async () => {
      try {
        const idToken = await getAuthenticatedIdToken();
        if (stopped) return;

        const res = await fetch(
          `/api/stripe/pix/stream/${encodeURIComponent(chargeId)}`,
          {
            method: 'GET',
            headers: {
              Authorization: `Bearer ${idToken}`,
              Accept: 'text/event-stream',
            },
            cache: 'no-store',
            signal: controller.signal,
          }
        );

        if (!res.ok || !res.body) {
          throw new Error(`HTTP ${res.status}`);
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!stopped) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const frames = buffer.split('\n\n');
          buffer = frames.pop() || '';

          for (const frame of frames) {
            const dataLine = frame
              .split('\n')
              .find((line) => line.startsWith('data:'));
            if (!dataLine) continue;
            try {
              const parsed = JSON.parse(
                dataLine.slice(5).trim()
              ) as StripePixStatusResult;
              callbacks.onStatus(parsed);
            } catch {
              // Ignore heartbeat/partial non-JSON lines
            }
          }
        }
      } catch (err) {
        if (stopped || (err instanceof Error && err.name === 'AbortError')) {
          return;
        }
        callbacks.onError?.(
          err instanceof Error
            ? err
            : new Error('Conexão em tempo real Pix interrompida.')
        );
      }
    };

    void connect();

    return () => {
      stopped = true;
      controller.abort();
    };
  },

  async verifyPixReceipt(params: {
    fileName: string;
    mimeType: string;
    fileBase64: string;
    expectedAmountCents?: number;
    expectedBeneficiary?: string;
    expectedPixKey?: string;
    expectedTxId?: string;
    manualDateInput?: string;
    manualTxIdInput?: string;
  }): Promise<PixReceiptVerificationResult> {
    const idToken = await getAuthenticatedIdToken();
    const res = await fetch('/api/pix/verify-receipt', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(params),
    });

    const data = (await res.json().catch(() => ({}))) as Partial<PixReceiptVerificationResult> & {
      error?: string;
    };

    if (!res.ok && res.status !== 422) {
      throw new Error(
        data.error || 'Não foi possível validar o comprovante Pix anexado.'
      );
    }

    return {
      verified: Boolean(data.verified),
      autoReleased24h: Boolean(data.autoReleased24h),
      provisionalHours: Number(data.provisionalHours || 0),
      receiptFileName: String(data.receiptFileName || params.fileName),
      transactionDateIso: String(data.transactionDateIso || ''),
      transactionDateLabel: String(data.transactionDateLabel || ''),
      transactionId: String(data.transactionId || ''),
      amountCents: typeof data.amountCents === 'number' ? data.amountCents : null,
      beneficiaryFound: String(data.beneficiaryFound || ''),
      dateCheckPassed: Boolean(data.dateCheckPassed),
      txIdCheckPassed: Boolean(data.txIdCheckPassed),
      amountCheckPassed: data.amountCheckPassed !== false,
      verificationSource:
        data.verificationSource === 'gemini_vision' ||
        data.verificationSource === 'manual_receipt_fields'
          ? data.verificationSource
          : 'text_parser',
      summary: String(data.summary || ''),
      bankConfirmationCode: String(data.bankConfirmationCode || ''),
      needsManualFields: Boolean(data.needsManualFields),
      errorReason: data.errorReason ? String(data.errorReason) : undefined,
    };
  },
};



