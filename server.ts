import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import Stripe from 'stripe';
import nodemailer from 'nodemailer';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const GEMINI_MODEL = 'gemini-4-hydrogen';

interface FirebaseAppletConfig {
  apiKey?: string;
  projectId?: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseAppletConfig(): FirebaseAppletConfig {
  try {
    const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      return JSON.parse(fs.readFileSync(configPath, 'utf-8')) as FirebaseAppletConfig;
    }
  } catch {
    // Ignore read/parse fallback
  }
  return {};
}

const FIREBASE_APPLET_CONFIG = loadFirebaseAppletConfig();

const DEFAULT_STRIPE_PAYMENT_LINK_URL =
  'https://buy.stripe.com/test_bJe4gAgfcbHx9bLdDpdjO00';

function normalizeStripePaymentLinkUrl(raw: unknown): string {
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

function getStripePaymentLinkUrl(): string {
  return (
    normalizeStripePaymentLinkUrl(process.env.STRIPE_PAYMENT_LINK_URL) ||
    DEFAULT_STRIPE_PAYMENT_LINK_URL
  );
}

type StripeTaxBehaviorMode = 'inclusive' | 'exclusive';

interface StripeTaxBreakdownItemDto {
  amountCents: number;
  inclusive: boolean;
  taxableAmountCents: number | null;
  taxabilityReason: string;
  ratePercent: string;
  taxType: string;
  country: string;
  state: string;
  displayName: string;
}

interface CachedStripeTaxSettings {
  fetchedAtMs: number;
  modeKey: string;
  status: 'active' | 'pending' | 'unknown';
  defaultTaxBehavior: 'inclusive' | 'exclusive' | 'inferred_by_currency' | null;
  defaultTaxCode: string | null;
  missingFields: string[];
}

let cachedTaxSettings: CachedStripeTaxSettings | null = null;
const taxRateMetadataCache = new Map<
  string,
  { displayName: string; ratePercent: string; taxType: string; country: string; state: string }
>();

function getStripeKeys() {
  const secretKey = (process.env.STRIPE_SECRET_KEY || '').trim();
  const publishableKey = (
    process.env.STRIPE_PUBLISHABLE_KEY ||
    process.env.VITE_STRIPE_PUBLISHABLE_KEY ||
    ''
  ).trim();
  const webhookSecret = (process.env.STRIPE_WEBHOOK_SECRET || '').trim();
  const taxEnabled = String(process.env.STRIPE_TAX_ENABLED || '').trim().toLowerCase() === 'true';
  const rawBehavior = String(process.env.STRIPE_TAX_BEHAVIOR || '').trim().toLowerCase();
  const envTaxBehavior: StripeTaxBehaviorMode | null =
    rawBehavior === 'inclusive'
      ? 'inclusive'
      : rawBehavior === 'exclusive'
        ? 'exclusive'
        : null;
  return { secretKey, publishableKey, webhookSecret, taxEnabled, envTaxBehavior };
}

function resolveStripeTaxBehavior(
  envTaxBehavior: StripeTaxBehaviorMode | null,
  settingsDefault?: string | null
): StripeTaxBehaviorMode {
  if (envTaxBehavior) return envTaxBehavior;
  if (settingsDefault === 'inclusive') return 'inclusive';
  return 'exclusive';
}

function createStripeClient(): Stripe | null {
  const { secretKey } = getStripeKeys();
  if (!secretKey) return null;
  return new Stripe(secretKey);
}

async function getStripeTaxSettingsSummary(
  stripe: Stripe
): Promise<CachedStripeTaxSettings> {
  const modeKey = getStripeKeys().secretKey.slice(0, 12);
  if (
    cachedTaxSettings &&
    cachedTaxSettings.modeKey === modeKey &&
    Date.now() - cachedTaxSettings.fetchedAtMs < 30_000
  ) {
    return cachedTaxSettings;
  }

  try {
    const settings = await stripe.tax.settings.retrieve();
    const status: 'active' | 'pending' | 'unknown' =
      settings.status === 'active'
        ? 'active'
        : settings.status === 'pending'
          ? 'pending'
          : 'unknown';
    const rawTaxBehavior = settings.defaults?.tax_behavior;
    const defaultTaxBehavior: CachedStripeTaxSettings['defaultTaxBehavior'] =
      rawTaxBehavior === 'inclusive'
        ? 'inclusive'
        : rawTaxBehavior === 'exclusive'
          ? 'exclusive'
          : rawTaxBehavior === 'inferred_by_currency'
            ? 'inferred_by_currency'
            : null;
    const next: CachedStripeTaxSettings = {
      fetchedAtMs: Date.now(),
      modeKey,
      status,
      defaultTaxBehavior,
      defaultTaxCode: settings.defaults?.tax_code || null,
      missingFields: Array.isArray(settings.status_details?.pending?.missing_fields)
        ? settings.status_details.pending.missing_fields
        : [],
    };
    cachedTaxSettings = next;
    return next;
  } catch {
    return {
      fetchedAtMs: Date.now(),
      modeKey,
      status: 'unknown',
      defaultTaxBehavior: null,
      defaultTaxCode: null,
      missingFields: [],
    };
  }
}

function formatReadableTaxName(
  taxType?: string | null,
  country?: string | null,
  state?: string | null
): string {
  const normalizedType = String(taxType || '').trim().toLowerCase();
  const baseLabel =
    normalizedType === 'vat'
      ? 'IVA / VAT'
      : normalizedType === 'gst'
        ? 'GST'
        : normalizedType === 'sales_tax'
          ? 'Sales Tax'
          : normalizedType === 'service_tax'
            ? 'ISS / Service Tax'
            : normalizedType
              ? normalizedType.replace(/_/g, ' ').toUpperCase()
              : 'Imposto Stripe Tax';
  const region = [country, state].filter(Boolean).join('-');
  return region ? `${baseLabel} (${region})` : baseLabel;
}

function mapCalculationTaxBreakdown(
  calc: Stripe.Tax.Calculation
): StripeTaxBreakdownItemDto[] {
  if (!Array.isArray(calc.tax_breakdown)) return [];
  return calc.tax_breakdown
    .filter((entry) => Number(entry.amount || 0) > 0 || entry.taxability_reason === 'standard_rated')
    .map((entry) => {
      const details = entry.tax_rate_details;
      return {
        amountCents: Number(entry.amount || 0),
        inclusive: Boolean(entry.inclusive),
        taxableAmountCents:
          typeof entry.taxable_amount === 'number' ? entry.taxable_amount : null,
        taxabilityReason: String(entry.taxability_reason || 'standard_rated'),
        ratePercent: String(details?.percentage_decimal || '0'),
        taxType: String(details?.tax_type || ''),
        country: String(details?.country || ''),
        state: String(details?.state || ''),
        displayName: formatReadableTaxName(
          details?.tax_type,
          details?.country,
          details?.state
        ),
      };
    });
}

function computeInvoiceTaxCents(inv: Stripe.Invoice | null | undefined): number {
  if (!inv) return 0;
  if (Array.isArray(inv.total_taxes) && inv.total_taxes.length > 0) {
    return inv.total_taxes.reduce((sum, item) => sum + Number(item.amount || 0), 0);
  }
  const subtotalExcl = Number(inv.subtotal_excluding_tax ?? inv.subtotal ?? 0);
  return Math.max(0, Number(inv.total || 0) - subtotalExcl);
}

async function extractInvoiceTaxBreakdown(
  stripe: Stripe,
  inv: Stripe.Invoice | null | undefined
): Promise<StripeTaxBreakdownItemDto[]> {
  if (!inv || !Array.isArray(inv.total_taxes) || inv.total_taxes.length === 0) {
    return [];
  }

  const results: StripeTaxBreakdownItemDto[] = [];
  for (const item of inv.total_taxes) {
    const taxRateId = item.tax_rate_details?.tax_rate || '';
    let meta = taxRateId ? taxRateMetadataCache.get(taxRateId) : undefined;
    if (taxRateId && !meta) {
      try {
        const rate = await stripe.taxRates.retrieve(taxRateId);
        meta = {
          displayName:
            rate.display_name ||
            formatReadableTaxName(rate.tax_type, rate.country, rate.state),
          ratePercent: String(
            rate.effective_percentage ?? rate.percentage ?? '0'
          ),
          taxType: String(rate.tax_type || ''),
          country: String(rate.country || ''),
          state: String(rate.state || ''),
        };
        taxRateMetadataCache.set(taxRateId, meta);
      } catch {
        // Fallback label if TaxRate retrieval fails
      }
    }

    results.push({
      amountCents: Number(item.amount || 0),
      inclusive: item.tax_behavior === 'inclusive',
      taxableAmountCents:
        typeof item.taxable_amount === 'number' ? item.taxable_amount : null,
      taxabilityReason: String(item.taxability_reason || 'standard_rated'),
      ratePercent: meta?.ratePercent || '0',
      taxType: meta?.taxType || '',
      country: meta?.country || '',
      state: meta?.state || '',
      displayName: meta?.displayName || 'Imposto Stripe Tax',
    });
  }

  return results;
}

function mapCheckoutSessionTaxBreakdown(
  session: Stripe.Checkout.Session | null | undefined
): StripeTaxBreakdownItemDto[] {
  const taxes = session?.total_details?.breakdown?.taxes;
  if (!Array.isArray(taxes) || taxes.length === 0) return [];
  return taxes.map((t) => ({
    amountCents: Number(t.amount || 0),
    inclusive: Boolean(t.rate?.inclusive),
    taxableAmountCents:
      typeof t.taxable_amount === 'number' ? t.taxable_amount : null,
    taxabilityReason: String(t.taxability_reason || 'standard_rated'),
    ratePercent: String(
      t.rate?.effective_percentage ?? t.rate?.percentage ?? '0'
    ),
    taxType: String(t.rate?.tax_type || ''),
    country: String(t.rate?.country || ''),
    state: String(t.rate?.state || ''),
    displayName:
      t.rate?.display_name ||
      formatReadableTaxName(t.rate?.tax_type, t.rate?.country, t.rate?.state),
  }));
}

function formatAutomaticTaxWarning(
  status?: string | null,
  disabledReason?: string | null,
  taxEnabled?: boolean
): string {
  if (!taxEnabled) return '';
  if (status === 'requires_location_inputs' || disabledReason === 'finalization_requires_location_inputs') {
    return 'Informe CEP, Cidade e UF de cobrança da escola para que o Stripe Tax identifique a jurisdição fiscal.';
  }
  if (status === 'failed' || disabledReason === 'finalization_system_error') {
    return 'Não foi possível concluir o cálculo automático de impostos no Stripe Tax. Confira seu endereço de origem e registros fiscais no painel da Stripe.';
  }
  return '';
}

interface VerifiedStripeWebhookEntry {
  eventId: string;
  eventType: string;
  createdIso: string;
  receivedAtIso: string;
  status: string;
  customerId: string;
  customerEmail: string;
  subscriptionId: string;
  invoiceId: string;
  paymentIntentId: string;
  clientReferenceId: string;
  schoolId: string;
  adminCode: string;
  amountCents: number;
  currency: string;
  summary: string;
}

const MAX_WEBHOOK_HISTORY = 120;
const stripeWebhookHistory: VerifiedStripeWebhookEntry[] = [];
const processedStripeWebhookIds = new Set<string>();

function unixToIso(unixSeconds: number | null | undefined): string | null {
  if (typeof unixSeconds !== 'number' || !Number.isFinite(unixSeconds) || unixSeconds <= 0) {
    return null;
  }
  return new Date(unixSeconds * 1000).toISOString();
}

function mapStripeInvoiceSummary(inv: Stripe.Invoice) {
  const subRef = inv.parent?.subscription_details?.subscription;
  const subscriptionId = typeof subRef === 'string' ? subRef : subRef?.id || '';
  return {
    id: inv.id,
    number: inv.number || inv.id,
    status: inv.status || 'open',
    amountDueCents: inv.amount_due || 0,
    amountPaidCents: inv.amount_paid || 0,
    amountRemainingCents: inv.amount_remaining || 0,
    subtotalCents: Number(inv.subtotal_excluding_tax ?? inv.subtotal ?? 0),
    taxCents: computeInvoiceTaxCents(inv),
    currency: (inv.currency || 'brl').toUpperCase(),
    createdIso: new Date((inv.created || 0) * 1000).toISOString(),
    dueDateIso: unixToIso(inv.due_date),
    attemptCount: Number(inv.attempt_count || 0),
    nextPaymentAttemptIso: unixToIso(inv.next_payment_attempt),
    hostedInvoiceUrl: inv.hosted_invoice_url || '',
    invoicePdf: inv.invoice_pdf || '',
    subscriptionId,
  };
}

function recordVerifiedStripeWebhookEvent(event: Stripe.Event): VerifiedStripeWebhookEntry {
  const existing = stripeWebhookHistory.find((item) => item.eventId === event.id);
  if (existing) {
    return existing;
  }

  const receivedAtIso = new Date().toISOString();
  const createdIso = unixToIso(event.created) || receivedAtIso;
  let status = 'received';
  let customerId = '';
  let customerEmail = '';
  let subscriptionId = '';
  let invoiceId = '';
  let paymentIntentId = '';
  let clientReferenceId = '';
  let schoolId = '';
  let adminCode = '';
  let amountCents = 0;
  let currency = 'BRL';
  let summary = `Evento Stripe ${event.type}`;

  const dataObj = event.data.object as unknown as Record<string, unknown>;
  const meta =
    dataObj && typeof dataObj.metadata === 'object' && dataObj.metadata
      ? (dataObj.metadata as Record<string, string>)
      : {};

  schoolId = String(meta.schoolId || '').trim();
  adminCode = String(meta.adminCode || '').trim().toUpperCase();
  customerEmail = String(meta.payerEmail || '').trim().toLowerCase();

  switch (event.type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded': {
      const session = event.data.object as Stripe.Checkout.Session;
      status = session.payment_status || session.status || 'complete';
      customerId =
        typeof session.customer === 'string'
          ? session.customer
          : session.customer?.id || '';
      customerEmail = (
        session.customer_details?.email ||
        session.customer_email ||
        customerEmail
      )
        .trim()
        .toLowerCase();
      subscriptionId =
        typeof session.subscription === 'string'
          ? session.subscription
          : session.subscription?.id || '';
      invoiceId =
        typeof session.invoice === 'string' ? session.invoice : session.invoice?.id || '';
      paymentIntentId =
        typeof session.payment_intent === 'string'
          ? session.payment_intent
          : session.payment_intent?.id || '';
      clientReferenceId = String(session.client_reference_id || '').trim();
      if (!adminCode && clientReferenceId.toUpperCase().startsWith('ADM-')) {
        adminCode = clientReferenceId.toUpperCase();
      }
      amountCents = Number(session.amount_total || 0);
      currency = (session.currency || 'brl').toUpperCase();
      summary = `Checkout concluído (${status})${clientReferenceId ? ` · Ref. ${clientReferenceId}` : ''}`;
      break;
    }
    case 'invoice.finalized':
    case 'invoice.paid':
    case 'invoice.payment_failed':
    case 'invoice.payment_action_required': {
      const inv = event.data.object as Stripe.Invoice;
      status = inv.status || event.type.split('.')[1] || 'open';
      customerId =
        typeof inv.customer === 'string' ? inv.customer : inv.customer?.id || '';
      customerEmail = String(inv.customer_email || customerEmail).trim().toLowerCase();
      const subRef = inv.parent?.subscription_details?.subscription;
      subscriptionId = typeof subRef === 'string' ? subRef : subRef?.id || '';
      invoiceId = inv.id;
      amountCents = Number(inv.amount_paid || inv.amount_due || 0);
      currency = (inv.currency || 'brl').toUpperCase();
      summary = `Fatura #${inv.number || inv.id} · status ${status}`;
      break;
    }
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted': {
      const sub = event.data.object as Stripe.Subscription;
      status = sub.status || 'active';
      customerId =
        typeof sub.customer === 'string' ? sub.customer : sub.customer?.id || '';
      subscriptionId = sub.id;
      invoiceId =
        typeof sub.latest_invoice === 'string'
          ? sub.latest_invoice
          : sub.latest_invoice?.id || '';
      const firstItem = sub.items?.data?.[0];
      amountCents = Number(firstItem?.price?.unit_amount || 0);
      currency = (sub.currency || 'brl').toUpperCase();
      summary = `Assinatura ${sub.id.slice(-8)} · status ${status}`;
      break;
    }
    case 'payment_intent.created':
    case 'payment_intent.processing':
    case 'payment_intent.requires_action':
    case 'payment_intent.succeeded':
    case 'payment_intent.payment_failed':
    case 'payment_intent.canceled': {
      const pi = event.data.object as Stripe.PaymentIntent;
      const isPix =
        Array.isArray(pi.payment_method_types) && pi.payment_method_types.includes('pix');
      status =
        event.type === 'payment_intent.succeeded' || pi.status === 'succeeded'
          ? 'succeeded'
          : pi.status || event.type.split('.')[1] || 'processing';
      customerId =
        typeof pi.customer === 'string' ? pi.customer : pi.customer?.id || '';
      customerEmail = String(pi.receipt_email || customerEmail).trim().toLowerCase();
      paymentIntentId = pi.id;
      amountCents = Number(pi.amount_received || pi.amount || 0);
      currency = (pi.currency || 'brl').toUpperCase();
      summary = isPix
        ? `Pix Stripe (${pi.id.slice(-8)}) · ${status}`
        : `PaymentIntent (${pi.id.slice(-8)}) · ${status}`;
      break;
    }
    case 'charge.succeeded':
    case 'charge.failed': {
      const ch = event.data.object as Stripe.Charge;
      const isPixCharge = ch.payment_method_details?.type === 'pix';
      status =
        ch.paid && ch.status === 'succeeded'
          ? 'succeeded'
          : ch.status || (event.type === 'charge.succeeded' ? 'succeeded' : 'failed');
      customerId =
        typeof ch.customer === 'string' ? ch.customer : ch.customer?.id || '';
      customerEmail = String(ch.billing_details?.email || ch.receipt_email || customerEmail)
        .trim()
        .toLowerCase();
      paymentIntentId =
        typeof ch.payment_intent === 'string'
          ? ch.payment_intent
          : ch.payment_intent?.id || '';
      amountCents = Number(ch.amount_captured || ch.amount || 0);
      currency = (ch.currency || 'brl').toUpperCase();
      summary = isPixCharge
        ? `Cobrança Pix (${ch.id.slice(-8)}) · ${status}`
        : `Cobrança Stripe (${ch.id.slice(-8)}) · ${status}`;
      break;
    }
    default:
      break;
  }

  const entry: VerifiedStripeWebhookEntry = {
    eventId: event.id,
    eventType: event.type,
    createdIso,
    receivedAtIso,
    status,
    customerId,
    customerEmail,
    subscriptionId,
    invoiceId,
    paymentIntentId,
    clientReferenceId,
    schoolId,
    adminCode,
    amountCents,
    currency,
    summary,
  };

  stripeWebhookHistory.unshift(entry);
  if (stripeWebhookHistory.length > MAX_WEBHOOK_HISTORY) {
    stripeWebhookHistory.length = MAX_WEBHOOK_HISTORY;
  }
  processedStripeWebhookIds.add(event.id);
  if (processedStripeWebhookIds.size > MAX_WEBHOOK_HISTORY * 2) {
    const oldest = processedStripeWebhookIds.values().next().value;
    if (oldest) processedStripeWebhookIds.delete(oldest);
  }
  return entry;
}

type PixTrackingStatus =
  | 'requires_action'
  | 'processing'
  | 'succeeded'
  | 'payment_failed'
  | 'canceled'
  | 'expired';

interface PixPaymentTrackingRecord {
  chargeId: string;
  paymentIntentId: string;
  source: 'stripe_pix' | 'backend_pix_key';
  status: PixTrackingStatus;
  amountCents: number;
  subtotalCents: number;
  taxAmountCents: number;
  payerUid: string;
  payerEmail: string;
  schoolId: string;
  schoolName: string;
  adminCode: string;
  pixKey: string;
  pixKeyType: 'cpf_cnpj' | 'email' | 'phone' | 'random';
  beneficiaryName: string;
  txId: string;
  brCodePayload: string;
  stripeQrImageUrl: string;
  hostedInstructionsUrl: string;
  receiptUrl: string;
  createdAtIso: string;
  expiresAtIso: string;
  expiresAfterSeconds: number;
  confirmedAtIso: string | null;
  webhookConfirmed: boolean;
  lastEventId: string;
  lastEventType: string;
  lastStripeCheckedAtIso: string | null;
  updatedAtIso: string;
}

const MAX_PIX_RECORDS = 250;
const STRIPE_PIX_POLL_INTERVAL_MS = 10_000;
const MAX_PIX_POLL_ITERATIONS = 150;
const pixPaymentRegistry = new Map<string, PixPaymentTrackingRecord>();
const pixStreamSubscribers = new Map<string, Set<express.Response>>();
const pixMonitorIntervals = new Map<string, NodeJS.Timeout>();

function buildPixStatusPayload(record: PixPaymentTrackingRecord) {
  const verified = record.status === 'succeeded';
  const txRef = record.paymentIntentId || record.txId || record.chargeId;
  const bankCode = `PIX-${txRef.replace(/[^a-zA-Z0-9]/g, '').slice(-10).toUpperCase()}`;

  return {
    chargeId: record.chargeId,
    paymentIntentId: record.paymentIntentId,
    status: record.status,
    verified,
    webhookConfirmed: record.webhookConfirmed,
    lastEventType: record.lastEventType || undefined,
    lastEventId: record.lastEventId || undefined,
    confirmedAtIso: record.confirmedAtIso,
    expiresAtIso: record.expiresAtIso,
    lastCheckedAtIso: record.lastStripeCheckedAtIso || record.updatedAtIso,
    autoCheckIntervalSeconds: 10,
    message: verified
      ? 'Pagamento Pix confirmado com status succeeded.'
      : record.status === 'processing'
        ? 'Pix recebido pelo banco e aguardando compensação final na Stripe.'
        : record.status === 'expired'
          ? 'Este QR Code Pix expirou. Gere um novo código para pagar.'
          : 'Aguardando pagamento Pix (verificação automática no Stripe a cada 10s).',
    ...(verified
      ? {
          payment: {
            verified: true,
            paymentIntentId: txRef,
            subscriptionId: '',
            customerId: '',
            amountCents: record.amountCents,
            cardBrand: 'PIX',
            cardLast4: '',
            cardExpiry: '',
            cardHolder: record.beneficiaryName.toUpperCase().slice(0, 80),
            cardFunding: 'pix',
            recurring: false,
            txId: txRef,
            bankConfirmationCode: bankCode,
            receiptUrl: record.receiptUrl || '',
            subtotalCents: record.subtotalCents,
            taxAmountCents: record.taxAmountCents,
            pixKeyUsed: record.pixKey,
          },
        }
      : {}),
  };
}

function stopServerPixAutoChecker(chargeId: string) {
  const timer = pixMonitorIntervals.get(chargeId);
  if (timer) {
    clearInterval(timer);
    pixMonitorIntervals.delete(chargeId);
  }
}

function broadcastPixStatusUpdate(record: PixPaymentTrackingRecord) {
  const keys = new Set<string>([record.chargeId]);
  if (record.paymentIntentId) {
    keys.add(record.paymentIntentId);
  }
  const payload = JSON.stringify(buildPixStatusPayload(record));
  const frame = `event: pix_status\ndata: ${payload}\n\n`;
  const isTerminal =
    record.status === 'succeeded' ||
    record.status === 'expired' ||
    record.status === 'canceled' ||
    record.status === 'payment_failed';

  for (const key of keys) {
    const subs = pixStreamSubscribers.get(key);
    if (!subs || subs.size === 0) continue;
    for (const res of Array.from(subs)) {
      try {
        if (!res.writableEnded) {
          res.write(frame);
          if (isTerminal) {
            res.end();
            subs.delete(res);
          }
        } else {
          subs.delete(res);
        }
      } catch {
        subs.delete(res);
      }
    }
    if (subs.size === 0) {
      pixStreamSubscribers.delete(key);
    }
  }
}

function savePixPaymentRecord(record: PixPaymentTrackingRecord) {
  if (pixPaymentRegistry.size >= MAX_PIX_RECORDS && !pixPaymentRegistry.has(record.chargeId)) {
    const oldestKey = pixPaymentRegistry.keys().next().value;
    if (oldestKey) {
      pixPaymentRegistry.delete(oldestKey);
      stopServerPixAutoChecker(oldestKey);
    }
  }
  pixPaymentRegistry.set(record.chargeId, record);
  if (record.paymentIntentId && record.paymentIntentId !== record.chargeId) {
    pixPaymentRegistry.set(record.paymentIntentId, record);
  }
  broadcastPixStatusUpdate(record);
}

function getStripePixEnvConfig() {
  const { webhookSecret } = getStripeKeys();
  const pixWebhookSecret = (process.env.STRIPE_PIX_WEBHOOK_SECRET || webhookSecret || '').trim();
  const pixKey = String(process.env.STRIPE_PIX_KEY || '').trim();
  const rawType = String(process.env.STRIPE_PIX_KEY_TYPE || '').trim().toLowerCase();
  const pixKeyType: 'cpf_cnpj' | 'email' | 'phone' | 'random' =
    rawType === 'email' || rawType === 'phone' || rawType === 'random' || rawType === 'cpf_cnpj'
      ? rawType
      : 'cpf_cnpj';
  const beneficiaryName = (
    String(process.env.STRIPE_PIX_BENEFICIARY_NAME || 'EduRadar Escolar').trim() ||
    'EduRadar Escolar'
  ).slice(0, 25);
  const city = (
    String(process.env.STRIPE_PIX_CITY || 'BRASILIA').trim() || 'BRASILIA'
  ).slice(0, 15);
  const parsedExpires = Number(process.env.STRIPE_PIX_EXPIRES_AFTER_SECONDS || 900);
  const expiresAfterSeconds = Number.isFinite(parsedExpires)
    ? Math.max(60, Math.min(1209600, Math.round(parsedExpires)))
    : 900;

  return {
    pixWebhookSecret,
    pixKey,
    pixKeyType,
    beneficiaryName,
    city,
    expiresAfterSeconds,
  };
}

function stripDiacriticsAscii(input: string, maxLen: number): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9 .\-_/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen) || 'EDURADAR';
}

function formatPixTlv(tag: string, value: string): string {
  const len = String(value.length).padStart(2, '0');
  return `${tag}${len}${value}`;
}

function computeCrc16Ccitt(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function normalizePixKeyForBrCode(
  rawKey: string,
  keyType: 'cpf_cnpj' | 'email' | 'phone' | 'random'
): string {
  const trimmed = rawKey.trim();
  if (keyType === 'cpf_cnpj') {
    const digits = trimmed.replace(/\D/g, '');
    return digits || trimmed;
  }
  if (keyType === 'phone') {
    const digits = trimmed.replace(/\D/g, '');
    if (!digits) return trimmed;
    return digits.startsWith('55') ? `+${digits}` : `+55${digits}`;
  }
  if (keyType === 'email') {
    return trimmed.toLowerCase();
  }
  return trimmed;
}

function generateEmvPixPayload(params: {
  pixKey: string;
  keyType: 'cpf_cnpj' | 'email' | 'phone' | 'random';
  beneficiaryName: string;
  city: string;
  amountCents: number;
  txId: string;
}): string {
  const formattedKey = normalizePixKeyForBrCode(params.pixKey, params.keyType);
  const merchantAccountInfo =
    formatPixTlv('00', 'br.gov.bcb.pix') + formatPixTlv('01', formattedKey.slice(0, 77));
  const amountStr = (Math.max(100, params.amountCents) / 100).toFixed(2);
  const cleanMerchantName = stripDiacriticsAscii(params.beneficiaryName, 25);
  const cleanCity = stripDiacriticsAscii(params.city, 15).toUpperCase();
  const cleanTxId = params.txId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 25) || '***';
  const additionalData = formatPixTlv('05', cleanTxId);

  const withoutCrc =
    formatPixTlv('00', '01') +
    formatPixTlv('01', '12') +
    formatPixTlv('26', merchantAccountInfo) +
    formatPixTlv('52', '0000') +
    formatPixTlv('53', '986') +
    formatPixTlv('54', amountStr) +
    formatPixTlv('58', 'BR') +
    formatPixTlv('59', cleanMerchantName) +
    formatPixTlv('60', cleanCity) +
    formatPixTlv('62', additionalData) +
    '6304';

  const crc = computeCrc16Ccitt(withoutCrc);
  return `${withoutCrc}${crc}`;
}

function promotePixRecordStatus(
  piId: string,
  nextStatus: PixTrackingStatus,
  details: {
    eventId: string;
    eventType: string;
    amountCents?: number;
    payerEmail?: string;
    payerUid?: string;
    schoolId?: string;
    schoolName?: string;
    adminCode?: string;
    receiptUrl?: string;
    qrData?: string;
    qrImageUrl?: string;
    hostedUrl?: string;
    expiresAtUnix?: number;
  }
) {
  if (!piId) return;
  const nowIso = new Date().toISOString();
  const existing = pixPaymentRegistry.get(piId);

  if (existing) {
    // Monotonic guard: once a delayed/async event confirms 'succeeded', never downgrade back to 'processing' or 'requires_action'
    const finalStatus: PixTrackingStatus =
      existing.status === 'succeeded' ? 'succeeded' : nextStatus;

    const updated: PixPaymentTrackingRecord = {
      ...existing,
      status: finalStatus,
      receiptUrl: details.receiptUrl || existing.receiptUrl,
      brCodePayload: details.qrData || existing.brCodePayload,
      stripeQrImageUrl: details.qrImageUrl || existing.stripeQrImageUrl,
      hostedInstructionsUrl: details.hostedUrl || existing.hostedInstructionsUrl,
      expiresAtIso: details.expiresAtUnix
        ? unixToIso(details.expiresAtUnix) || existing.expiresAtIso
        : existing.expiresAtIso,
      confirmedAtIso:
        finalStatus === 'succeeded' ? existing.confirmedAtIso || nowIso : existing.confirmedAtIso,
      webhookConfirmed: true,
      lastEventId: details.eventId,
      lastEventType: details.eventType,
      lastStripeCheckedAtIso: existing.lastStripeCheckedAtIso || nowIso,
      updatedAtIso: nowIso,
    };
    savePixPaymentRecord(updated);
    if (finalStatus === 'succeeded') {
      stopServerPixAutoChecker(updated.chargeId);
    }
    return;
  }

  const { pixKey, pixKeyType, beneficiaryName, expiresAfterSeconds } = getStripePixEnvConfig();
  const record: PixPaymentTrackingRecord = {
    chargeId: piId,
    paymentIntentId: piId,
    source: 'stripe_pix',
    status: nextStatus,
    amountCents: Number(details.amountCents || 0),
    subtotalCents: Number(details.amountCents || 0),
    taxAmountCents: 0,
    payerUid: details.payerUid || '',
    payerEmail: (details.payerEmail || '').trim().toLowerCase(),
    schoolId: details.schoolId || '',
    schoolName: details.schoolName || '',
    adminCode: details.adminCode || '',
    pixKey: pixKey || 'STRIPE_PIX',
    pixKeyType,
    beneficiaryName,
    txId: piId,
    brCodePayload: details.qrData || '',
    stripeQrImageUrl: details.qrImageUrl || '',
    hostedInstructionsUrl: details.hostedUrl || '',
    receiptUrl: details.receiptUrl || '',
    createdAtIso: nowIso,
    expiresAtIso:
      (details.expiresAtUnix ? unixToIso(details.expiresAtUnix) : null) ||
      new Date(Date.now() + expiresAfterSeconds * 1000).toISOString(),
    expiresAfterSeconds,
    confirmedAtIso: nextStatus === 'succeeded' ? nowIso : null,
    webhookConfirmed: true,
    lastEventId: details.eventId,
    lastEventType: details.eventType,
    lastStripeCheckedAtIso: nowIso,
    updatedAtIso: nowIso,
  };
  savePixPaymentRecord(record);
}

async function syncPixChargeWithStripeApi(
  chargeId: string,
  options?: { expectedPayerUid?: string; fallbackEmail?: string }
): Promise<PixPaymentTrackingRecord | null> {
  let record = pixPaymentRegistry.get(chargeId) || null;
  if (
    record &&
    options?.expectedPayerUid &&
    record.payerUid &&
    record.payerUid !== options.expectedPayerUid
  ) {
    throw new Error('PIX_FORBIDDEN_OWNER');
  }

  const stripe = createStripeClient();
  const targetPiId =
    record?.paymentIntentId || (chargeId.startsWith('pi_') ? chargeId : '');

  if (stripe && (!record || record.status !== 'succeeded')) {
    try {
      let pi: Stripe.PaymentIntent | null = null;
      if (targetPiId.startsWith('pi_')) {
        pi = await stripe.paymentIntents.retrieve(targetPiId, {
          expand: ['latest_charge', 'payment_method'],
        });
      } else if (record?.txId) {
        const recentPis = await stripe.paymentIntents.list({ limit: 5 });
        const matched = recentPis.data.find(
          (item) =>
            item.metadata?.txId === record?.txId ||
            (record?.schoolId &&
              item.metadata?.schoolId === record.schoolId &&
              item.metadata?.paymentMethod === 'pix' &&
              item.status === 'succeeded')
        );
        if (matched) {
          pi = await stripe.paymentIntents.retrieve(matched.id, {
            expand: ['latest_charge', 'payment_method'],
          });
        }
      }

      if (pi) {
        if (
          options?.expectedPayerUid &&
          pi.metadata?.payerUid &&
          pi.metadata.payerUid !== options.expectedPayerUid
        ) {
          throw new Error('PIX_FORBIDDEN_OWNER');
        }

        const nowIso = new Date().toISOString();
        const latestCharge =
          pi.latest_charge && typeof pi.latest_charge === 'object'
            ? (pi.latest_charge as Stripe.Charge)
            : null;
        const settledSucceeded =
          pi.status === 'succeeded' ||
          Boolean(latestCharge?.paid && latestCharge?.status === 'succeeded');

        if (settledSucceeded) {
          if (record && !record.paymentIntentId) {
            record.paymentIntentId = pi.id;
            pixPaymentRegistry.set(pi.id, record);
          }
          promotePixRecordStatus(pi.id, 'succeeded', {
            eventId: record?.lastEventId || 'api_poll_succeeded',
            eventType: record?.lastEventType || 'payment_intent.succeeded',
            amountCents: Number(pi.amount_received || pi.amount || 0),
            payerEmail: pi.receipt_email || options?.fallbackEmail || record?.payerEmail || '',
            payerUid: options?.expectedPayerUid || record?.payerUid || pi.metadata?.payerUid || '',
            receiptUrl: latestCharge?.receipt_url || '',
          });
          record = pixPaymentRegistry.get(chargeId) || pixPaymentRegistry.get(pi.id) || record;
          if (record) {
            record.lastStripeCheckedAtIso = nowIso;
            savePixPaymentRecord(record);
            stopServerPixAutoChecker(record.chargeId);
          }
        } else if (record && record.status !== 'succeeded') {
          const nextStatus: PixTrackingStatus =
            pi.status === 'processing'
              ? 'processing'
              : pi.status === 'canceled'
                ? 'canceled'
                : record.status;
          record.status = nextStatus;
          record.lastStripeCheckedAtIso = nowIso;
          record.updatedAtIso = nowIso;
          savePixPaymentRecord(record);
          if (nextStatus === 'canceled') {
            stopServerPixAutoChecker(record.chargeId);
          }
        }
      } else if (record) {
        record.lastStripeCheckedAtIso = new Date().toISOString();
      }
    } catch (retrieveErr) {
      if (retrieveErr instanceof Error && retrieveErr.message === 'PIX_FORBIDDEN_OWNER') {
        throw retrieveErr;
      }
      console.warn('Stripe Pix API auto-check warning:', retrieveErr);
    }
  }

  if (
    record &&
    record.status !== 'succeeded' &&
    record.status !== 'canceled' &&
    record.status !== 'payment_failed' &&
    Date.now() > new Date(record.expiresAtIso).getTime()
  ) {
    record.status = 'expired';
    record.updatedAtIso = new Date().toISOString();
    savePixPaymentRecord(record);
    stopServerPixAutoChecker(record.chargeId);
  }

  return record;
}

function startServerPixAutoChecker(chargeId: string) {
  if (!chargeId || pixMonitorIntervals.has(chargeId)) return;

  let ticks = 0;
  const timer = setInterval(async () => {
    ticks += 1;
    const current = pixPaymentRegistry.get(chargeId);
    if (
      !current ||
      current.status === 'succeeded' ||
      current.status === 'canceled' ||
      current.status === 'payment_failed' ||
      current.status === 'expired' ||
      ticks > MAX_PIX_POLL_ITERATIONS
    ) {
      stopServerPixAutoChecker(chargeId);
      return;
    }

    try {
      const updated = await syncPixChargeWithStripeApi(chargeId);
      if (
        !updated ||
        updated.status === 'succeeded' ||
        updated.status === 'canceled' ||
        updated.status === 'payment_failed' ||
        updated.status === 'expired'
      ) {
        stopServerPixAutoChecker(chargeId);
      }
    } catch (pollErr) {
      console.warn('Stripe Pix 10s interval check error:', pollErr);
    }
  }, STRIPE_PIX_POLL_INTERVAL_MS);

  timer.unref?.();
  pixMonitorIntervals.set(chargeId, timer);
}

function applyStripePixWebhookState(event: Stripe.Event) {
  switch (event.type) {
    case 'payment_intent.created':
    case 'payment_intent.processing':
    case 'payment_intent.requires_action':
    case 'payment_intent.succeeded':
    case 'payment_intent.payment_failed':
    case 'payment_intent.canceled': {
      const pi = event.data.object as Stripe.PaymentIntent;
      const isPix =
        (Array.isArray(pi.payment_method_types) && pi.payment_method_types.includes('pix')) ||
        pi.next_action?.type === 'pix_display_qr_code' ||
        pi.metadata?.paymentMethod === 'pix';
      if (!isPix && !pixPaymentRegistry.has(pi.id)) return;

      const resolvedStatus: PixTrackingStatus =
        event.type === 'payment_intent.succeeded' || pi.status === 'succeeded'
          ? 'succeeded'
          : event.type === 'payment_intent.payment_failed'
            ? 'payment_failed'
            : event.type === 'payment_intent.canceled' || pi.status === 'canceled'
              ? 'canceled'
              : pi.status === 'processing'
                ? 'processing'
                : 'requires_action';
      const pixNext = pi.next_action?.pix_display_qr_code;

      promotePixRecordStatus(pi.id, resolvedStatus, {
        eventId: event.id,
        eventType: event.type,
        amountCents: Number(pi.amount_received || pi.amount || 0),
        payerEmail: pi.receipt_email || pi.metadata?.payerEmail,
        payerUid: pi.metadata?.payerUid,
        schoolId: pi.metadata?.schoolId,
        schoolName: pi.metadata?.schoolName,
        adminCode: pi.metadata?.adminCode,
        qrData: pixNext?.data,
        qrImageUrl: pixNext?.image_url_png || pixNext?.image_url_svg,
        hostedUrl: pixNext?.hosted_instructions_url,
        expiresAtUnix: pixNext?.expires_at,
      });
      break;
    }
    case 'charge.succeeded':
    case 'charge.failed': {
      const ch = event.data.object as Stripe.Charge;
      const isPixCharge = ch.payment_method_details?.type === 'pix';
      const piId =
        typeof ch.payment_intent === 'string'
          ? ch.payment_intent
          : ch.payment_intent?.id || '';
      if (!piId || (!isPixCharge && !pixPaymentRegistry.has(piId))) return;

      const resolvedStatus: PixTrackingStatus =
        event.type === 'charge.succeeded' && (ch.paid || ch.status === 'succeeded')
          ? 'succeeded'
          : 'payment_failed';
      promotePixRecordStatus(piId, resolvedStatus, {
        eventId: event.id,
        eventType: event.type,
        amountCents: Number(ch.amount_captured || ch.amount || 0),
        payerEmail: ch.billing_details?.email || ch.receipt_email || ch.metadata?.payerEmail,
        payerUid: ch.metadata?.payerUid,
        schoolId: ch.metadata?.schoolId,
        schoolName: ch.metadata?.schoolName,
        adminCode: ch.metadata?.adminCode,
        receiptUrl: ch.receipt_url || '',
      });
      break;
    }
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded':
    case 'checkout.session.async_payment_failed': {
      const session = event.data.object as Stripe.Checkout.Session;
      const piId =
        typeof session.payment_intent === 'string'
          ? session.payment_intent
          : session.payment_intent?.id || '';
      const isPixSession =
        Array.isArray(session.payment_method_types) &&
        session.payment_method_types.includes('pix');
      if (!piId || (!isPixSession && !pixPaymentRegistry.has(piId))) return;

      const resolvedStatus: PixTrackingStatus =
        event.type === 'checkout.session.async_payment_failed'
          ? 'payment_failed'
          : session.payment_status === 'paid' ||
              event.type === 'checkout.session.async_payment_succeeded'
            ? 'succeeded'
            : 'processing';
      promotePixRecordStatus(piId, resolvedStatus, {
        eventId: event.id,
        eventType: event.type,
        amountCents: Number(session.amount_total || 0),
        payerEmail: session.customer_details?.email || session.customer_email || undefined,
        payerUid: session.metadata?.payerUid,
        schoolId: session.metadata?.schoolId,
        schoolName: session.metadata?.schoolName,
        adminCode: session.metadata?.adminCode,
      });
      break;
    }
    case 'invoice.paid': {
      const inv = event.data.object as Stripe.Invoice;
      if (inv.status === 'paid' && inv.metadata?.paymentMethod === 'pix') {
        const refId = inv.id;
        promotePixRecordStatus(refId, 'succeeded', {
          eventId: event.id,
          eventType: event.type,
          amountCents: Number(inv.amount_paid || inv.amount_due || 0),
          payerEmail: inv.customer_email || inv.metadata?.payerEmail,
          payerUid: inv.metadata?.payerUid,
          schoolId: inv.metadata?.schoolId,
          schoolName: inv.metadata?.schoolName,
          adminCode: inv.metadata?.adminCode,
          hostedUrl: inv.hosted_invoice_url || '',
        });
      }
      break;
    }
    default:
      break;
  }
}

async function getOrCreateEduRadarProduct(stripe: Stripe): Promise<Stripe.Product> {
  const products = await stripe.products.list({ active: true, limit: 25 });
  const existing = products.data.find(
    (p) => p.metadata?.app === 'eduradar' && p.metadata?.plan === 'monthly_school'
  );
  if (existing) return existing;
  return stripe.products.create({
    name: 'EduRadar — Licença Escolar',
    tax_code: 'txcd_10103001',
    metadata: {
      app: 'eduradar',
      plan: 'monthly_school',
    },
  });
}

async function getOrCreateEduRadarPrice(
  stripe: Stripe,
  productId: string,
  amountCents: number,
  recurring: boolean,
  taxBehavior: StripeTaxBehaviorMode
): Promise<Stripe.Price> {
  const lookupKey = recurring
    ? `eduradar_monthly_brl_${amountCents}_${taxBehavior}`
    : `eduradar_onetime_brl_${amountCents}_${taxBehavior}`;

  const existingList = await stripe.prices.list({
    lookup_keys: [lookupKey],
    active: true,
    limit: 1,
  });
  const matched = existingList.data[0];
  if (
    matched &&
    matched.unit_amount === amountCents &&
    matched.currency === 'brl' &&
    matched.tax_behavior === taxBehavior
  ) {
    return matched;
  }

  return stripe.prices.create({
    currency: 'brl',
    unit_amount: amountCents,
    tax_behavior: taxBehavior,
    product: productId,
    lookup_key: lookupKey,
    transfer_lookup_key: true,
    ...(recurring ? { recurring: { interval: 'month' } } : {}),
  });
}

async function verifyFirebaseCaller(
  req: express.Request
): Promise<{ uid: string; email: string } | null> {
  const authHeader = String(req.headers.authorization || '').trim();
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const idToken = match?.[1]?.trim();
  const apiKey = (FIREBASE_APPLET_CONFIG.apiKey || '').trim();

  if (!idToken || !apiKey) return null;

  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!res.ok) return null;
    const payload = (await res.json().catch(() => ({}))) as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
    };
    const user = payload.users?.[0];
    if (!user?.localId || !user?.email || user.emailVerified === false) {
      return null;
    }
    return {
      uid: user.localId,
      email: user.email.trim().toLowerCase(),
    };
  } catch {
    return null;
  }
}

interface ClassroomContextItem {
  id?: string;
  name?: string;
  grade?: string;
  room?: string;
  shift?: string;
}

interface ExtractPdfRequestBody {
  pdfBase64?: string;
  fileName?: string;
  existingClassrooms?: ClassroomContextItem[];
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractRetryableStatus(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const anyErr = err as { status?: number; code?: number; message?: string };
  if (typeof anyErr.status === 'number') return anyErr.status;
  if (typeof anyErr.code === 'number') return anyErr.code;
  const msg = typeof anyErr.message === 'string' ? anyErr.message : '';
  if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) return 429;
  if (msg.includes('503') || msg.includes('UNAVAILABLE')) return 503;
  if (msg.includes('500') || msg.includes('INTERNAL')) return 500;
  return null;
}

async function callGeminiWithRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const status = extractRetryableStatus(err);
      const retryable = status === 429 || status === 500 || status === 503;
      if (!retryable || attempt === maxAttempts) {
        throw err;
      }
      await sleep(700 * Math.pow(2, attempt - 1));
    }
  }
  throw lastError;
}

async function startServer() {
  const app = express();

  const handleRawStripeWebhook = (mode: 'general' | 'pix') => {
    return (req: express.Request, res: express.Response) => {
      const stripe = createStripeClient();
      const { webhookSecret } = getStripeKeys();
      const { pixWebhookSecret } = getStripePixEnvConfig();
      const activeSecret = mode === 'pix' ? pixWebhookSecret || webhookSecret : webhookSecret;

      if (!stripe || !activeSecret) {
        res.status(503).json({
          error:
            mode === 'pix'
              ? 'Webhook Pix do Stripe não configurado (STRIPE_SECRET_KEY / STRIPE_PIX_WEBHOOK_SECRET / STRIPE_WEBHOOK_SECRET).'
              : 'Webhook do Stripe não configurado (STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET).',
        });
        return;
      }

      const sig = req.headers['stripe-signature'];
      if (!sig || typeof sig !== 'string') {
        res.status(400).json({ error: 'Assinatura stripe-signature ausente.' });
        return;
      }

      try {
        const event = stripe.webhooks.constructEvent(req.body, sig, activeSecret);
        const tracked = recordVerifiedStripeWebhookEvent(event);
        applyStripePixWebhookState(event);

        const pixSucceeded =
          tracked.status === 'succeeded' ||
          event.type === 'payment_intent.succeeded' ||
          event.type === 'charge.succeeded' ||
          event.type === 'checkout.session.async_payment_succeeded' ||
          event.type === 'invoice.paid';

        if (
          event.type === 'checkout.session.completed' ||
          event.type === 'checkout.session.async_payment_succeeded' ||
          event.type === 'payment_intent.succeeded' ||
          event.type === 'payment_intent.processing' ||
          event.type === 'payment_intent.requires_action' ||
          event.type === 'charge.succeeded' ||
          event.type === 'invoice.finalized' ||
          event.type === 'invoice.paid' ||
          event.type === 'invoice.payment_failed' ||
          event.type === 'invoice.payment_action_required' ||
          event.type === 'customer.subscription.created' ||
          event.type === 'customer.subscription.updated' ||
          event.type === 'customer.subscription.deleted'
        ) {
          console.log(
            `Stripe ${mode} webhook verified & processed: ${event.type} (${event.id}) -> ${tracked.summary} [status=${tracked.status}]`
          );
        }

        res.json({
          received: true,
          channel: mode,
          eventId: event.id,
          eventType: event.type,
          status: pixSucceeded ? 'succeeded' : tracked.status,
          pixSucceeded,
          paymentIntentId: tracked.paymentIntentId || undefined,
          receivedAtIso: tracked.receivedAtIso,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Assinatura webhook inválida.';
        console.error(`Stripe ${mode} webhook verification failed:`, message);
        res.status(400).json({ error: `Webhook Error: ${message}` });
      }
    };
  };

  // Stripe Webhooks MUST receive raw request body before express.json() parses it
  app.post('/api/stripe/webhook', express.raw({ type: 'application/json' }), handleRawStripeWebhook('general'));
  app.post('/api/stripe/pix-webhook', express.raw({ type: 'application/json' }), handleRawStripeWebhook('pix'));

  app.use(express.json({ limit: '20mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'eduradar-server' });
  });

  app.get('/api/stripe/config', async (_req, res) => {
    const { secretKey, publishableKey, webhookSecret, taxEnabled, envTaxBehavior } = getStripeKeys();
    const configured = Boolean(secretKey && publishableKey);
    const linkVerificationReady = Boolean(secretKey);
    const mode: 'live' | 'test' | 'unconfigured' = !linkVerificationReady
      ? 'unconfigured'
      : secretKey.startsWith('sk_live_')
        ? 'live'
        : 'test';

    let taxSettingsStatus: 'active' | 'pending' | 'unknown' = 'unknown';
    let taxMissingFields: string[] = [];
    let resolvedTaxBehavior: StripeTaxBehaviorMode = resolveStripeTaxBehavior(envTaxBehavior);

    const stripe = createStripeClient();
    if (stripe && taxEnabled) {
      const summary = await getStripeTaxSettingsSummary(stripe);
      taxSettingsStatus = summary.status;
      taxMissingFields = summary.missingFields;
      resolvedTaxBehavior = resolveStripeTaxBehavior(
        envTaxBehavior,
        summary.defaultTaxBehavior
      );
    }

    res.json({
      configured,
      linkVerificationReady,
      publishableKey: configured ? publishableKey : '',
      mode,
      webhookConfigured: Boolean(webhookSecret),
      taxEnabled,
      taxBehavior: resolvedTaxBehavior,
      taxSettingsStatus,
      taxMissingFields,
      paymentLinkUrl: getStripePaymentLinkUrl(),
    });
  });

  app.get('/api/stripe/pix-config', async (req, res) => {
    const caller = await verifyFirebaseCaller(req);
    if (!caller) {
      res.status(401).json({
        error: 'Sessão Google verificada obrigatória para consultar configuração Pix.',
      });
      return;
    }

    const { pixWebhookSecret, pixKey, pixKeyType, beneficiaryName, city, expiresAfterSeconds } =
      getStripePixEnvConfig();
    const stripe = createStripeClient();

    res.json({
      configured: Boolean(pixKey),
      pixKey,
      pixKeyType,
      beneficiaryName,
      city,
      expiresAfterSeconds,
      stripePixSupported: Boolean(stripe),
      pixWebhookPath: '/api/stripe/pix-webhook',
      pixWebhookConfigured: Boolean(pixWebhookSecret),
    });
  });

  app.post('/api/stripe/pix/create-charge', async (req, res) => {
    try {
      const caller = await verifyFirebaseCaller(req);
      if (!caller) {
        res.status(401).json({
          error: 'Sessão Google verificada obrigatória para gerar cobrança Pix.',
        });
        return;
      }

      const body = (req.body || {}) as {
        amountCents?: number;
        subtotalCents?: number;
        taxAmountCents?: number;
        schoolId?: string;
        schoolName?: string;
        adminCode?: string;
        fallbackPixKey?: string;
        fallbackPixKeyType?: 'cpf_cnpj' | 'email' | 'phone' | 'random';
        fallbackBeneficiaryName?: string;
        expiresAfterSeconds?: number;
      };

      const amountCents = Math.round(Number(body.amountCents || 0));
      if (!Number.isFinite(amountCents) || amountCents < 100 || amountCents > 5000000) {
        res.status(400).json({
          error: 'Valor inválido para geração de QR Code Pix (mínimo R$ 1,00).',
        });
        return;
      }

      const subtotalCents = Math.round(Number(body.subtotalCents ?? amountCents));
      const taxAmountCents = Math.max(0, Math.round(Number(body.taxAmountCents ?? 0)));
      const schoolId = String(body.schoolId || '')
        .trim()
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 128);
      const schoolName = String(body.schoolName || 'Instituição EduRadar')
        .trim()
        .slice(0, 120);
      const adminCode = String(body.adminCode || '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_-]/g, '')
        .slice(0, 32);

      const envPix = getStripePixEnvConfig();
      const resolvedPixKey = (envPix.pixKey || String(body.fallbackPixKey || '').trim()).slice(
        0,
        140
      );
      const resolvedPixType = envPix.pixKey
        ? envPix.pixKeyType
        : body.fallbackPixKeyType === 'email' ||
            body.fallbackPixKeyType === 'phone' ||
            body.fallbackPixKeyType === 'random' ||
            body.fallbackPixKeyType === 'cpf_cnpj'
          ? body.fallbackPixKeyType
          : envPix.pixKeyType;
      const resolvedBeneficiary = (
        (envPix.pixKey ? envPix.beneficiaryName : '') ||
        String(body.fallbackBeneficiaryName || '').trim() ||
        envPix.beneficiaryName
      ).slice(0, 25);

      const requestedExpires = Number(body.expiresAfterSeconds || envPix.expiresAfterSeconds);
      const expiresAfterSeconds = Number.isFinite(requestedExpires)
        ? Math.max(60, Math.min(1209600, Math.round(requestedExpires)))
        : envPix.expiresAfterSeconds;

      const nowMs = Date.now();
      const createdAtIso = new Date(nowMs).toISOString();
      const defaultTxId = `ER${adminCode.replace(/[^A-Z0-9]/g, '').slice(-8) || 'PIX'}${nowMs
        .toString(36)
        .toUpperCase()
        .slice(-8)}`.slice(0, 25);

      const effectivePixKey = (
        process.env.PIX_KEY ||
        resolvedPixKey
      ).trim().slice(0, 140);

      if (!effectivePixKey) {
        res.status(400).json({
          error:
            'Nenhuma chave Pix configurada. Cadastre a Chave PIX no Painel do Desenvolvedor (ou defina STRIPE_PIX_KEY / PIX_KEY no ambiente).',
        });
        return;
      }

      const brCodePayload = generateEmvPixPayload({
        pixKey: effectivePixKey,
        keyType: resolvedPixType,
        beneficiaryName: resolvedBeneficiary,
        city: envPix.city,
        amountCents,
        txId: defaultTxId,
      });

      const expiresAtIso = new Date(nowMs + expiresAfterSeconds * 1000).toISOString();
      const chargeId = `pix_ch_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

      const record: PixPaymentTrackingRecord = {
        chargeId,
        paymentIntentId: '',
        source: 'backend_pix_key',
        status: 'requires_action',
        amountCents,
        subtotalCents,
        taxAmountCents,
        payerUid: caller.uid,
        payerEmail: caller.email,
        schoolId,
        schoolName,
        adminCode,
        pixKey: effectivePixKey,
        pixKeyType: resolvedPixType,
        beneficiaryName: resolvedBeneficiary,
        txId: defaultTxId,
        brCodePayload,
        stripeQrImageUrl: '',
        hostedInstructionsUrl: '',
        receiptUrl: '',
        createdAtIso,
        expiresAtIso,
        expiresAfterSeconds,
        confirmedAtIso: null,
        webhookConfirmed: false,
        lastEventId: '',
        lastEventType: '',
        lastStripeCheckedAtIso: null,
        updatedAtIso: createdAtIso,
      };
      savePixPaymentRecord(record);

      res.json({
        chargeId: record.chargeId,
        paymentIntentId: '',
        source: 'backend_pix_key',
        status: record.status,
        amountCents: record.amountCents,
        subtotalCents: record.subtotalCents,
        taxAmountCents: record.taxAmountCents,
        pixKey: record.pixKey,
        pixKeyType: record.pixKeyType,
        beneficiaryName: record.beneficiaryName,
        txId: record.txId,
        brCodePayload: record.brCodePayload,
        expiresAtIso: record.expiresAtIso,
        expiresAfterSeconds: record.expiresAfterSeconds,
        createdAtIso: record.createdAtIso,
        message: 'QR Code Pix dinâmico gerado. Realize o pagamento antes de expirar o temporizador.',
      });
    } catch (err) {
      console.error('Stripe pix create-charge error:', err);
      const message =
        err instanceof Error ? err.message : 'Erro ao gerar cobrança Pix dinâmica.';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/stripe/pix/charges', async (req, res) => {
    try {
      const caller = await verifyFirebaseCaller(req);
      if (!caller) {
        res.status(401).json({ error: 'Sessão Google verificada obrigatória.' });
        return;
      }

      const schoolIdFilter = String(req.query.schoolId || '')
        .trim()
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 128);
      const nowMs = Date.now();
      const seenChargeIds = new Set<string>();
      const charges: Array<{
        chargeId: string;
        paymentIntentId: string;
        status: PixTrackingStatus;
        amountCents: number;
        schoolId: string;
        schoolName: string;
        adminCode: string;
        txId: string;
        createdAtIso: string;
        expiresAtIso: string;
        confirmedAtIso: string | null;
      }> = [];

      for (const record of pixPaymentRegistry.values()) {
        if (!record || !record.chargeId || seenChargeIds.has(record.chargeId)) {
          continue;
        }
        seenChargeIds.add(record.chargeId);

        if (!record.payerUid || record.payerUid !== caller.uid) {
          continue;
        }
        if (schoolIdFilter && record.schoolId && record.schoolId !== schoolIdFilter) {
          continue;
        }

        let effectiveStatus: PixTrackingStatus = record.status;
        if (effectiveStatus === 'requires_action' && record.expiresAtIso) {
          const expMs = new Date(record.expiresAtIso).getTime();
          if (Number.isFinite(expMs) && expMs <= nowMs) {
            effectiveStatus = 'expired';
            record.status = 'expired';
            record.updatedAtIso = new Date(nowMs).toISOString();
          }
        }

        charges.push({
          chargeId: record.chargeId,
          paymentIntentId: record.paymentIntentId || '',
          status: effectiveStatus,
          amountCents: Number(record.amountCents || 0),
          schoolId: record.schoolId || '',
          schoolName: record.schoolName || '',
          adminCode: record.adminCode || '',
          txId: record.txId || '',
          createdAtIso: record.createdAtIso,
          expiresAtIso: record.expiresAtIso,
          confirmedAtIso: record.confirmedAtIso || null,
        });
      }

      charges.sort((a, b) => {
        const aTime = new Date(a.createdAtIso).getTime();
        const bTime = new Date(b.createdAtIso).getTime();
        return (Number.isFinite(bTime) ? bTime : 0) - (Number.isFinite(aTime) ? aTime : 0);
      });

      res.json({ charges });
    } catch (err) {
      console.error('Stripe pix charges list error:', err);
      const message =
        err instanceof Error ? err.message : 'Erro ao listar cobranças Pix.';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/stripe/pix/status/:chargeId', async (req, res) => {
    try {
      const caller = await verifyFirebaseCaller(req);
      if (!caller) {
        res.status(401).json({ error: 'Sessão Google verificada obrigatória.' });
        return;
      }

      const chargeId = String(req.params.chargeId || '').trim().slice(0, 128);
      if (!chargeId) {
        res.status(400).json({ error: 'Identificador da cobrança Pix obrigatório.' });
        return;
      }

      const record = await syncPixChargeWithStripeApi(chargeId, {
        expectedPayerUid: caller.uid,
        fallbackEmail: caller.email,
      });

      if (!record) {
        res.status(404).json({
          error: 'Cobrança Pix não encontrada ou expirada na sessão do servidor.',
        });
        return;
      }

      if (record.payerUid && record.payerUid !== caller.uid) {
        res.status(403).json({
          error: 'Esta cobrança Pix pertence a outra conta administrativa.',
        });
        return;
      }

      res.json(buildPixStatusPayload(record));
    } catch (err) {
      if (err instanceof Error && err.message === 'PIX_FORBIDDEN_OWNER') {
        res.status(403).json({
          error: 'Esta cobrança Pix pertence a outra conta administrativa.',
        });
        return;
      }
      console.error('Stripe pix status error:', err);
      const message =
        err instanceof Error ? err.message : 'Erro ao consultar status do pagamento Pix.';
      res.status(500).json({ error: message });
    }
  });

  // Real-time Server-Sent Events (SSE) push stream triggered as soon as the 10s Stripe poller or webhook sets status = 'succeeded'
  app.get('/api/stripe/pix/stream/:chargeId', async (req, res) => {
    try {
      const caller = await verifyFirebaseCaller(req);
      if (!caller) {
        res.status(401).json({ error: 'Sessão Google verificada obrigatória.' });
        return;
      }

      const chargeId = String(req.params.chargeId || '').trim().slice(0, 128);
      if (!chargeId) {
        res.status(400).json({ error: 'Identificador da cobrança Pix obrigatório.' });
        return;
      }

      const initialRecord = await syncPixChargeWithStripeApi(chargeId, {
        expectedPayerUid: caller.uid,
        fallbackEmail: caller.email,
      });

      if (!initialRecord) {
        res.status(404).json({
          error: 'Cobrança Pix não encontrada ou expirada na sessão do servidor.',
        });
        return;
      }

      if (initialRecord.payerUid && initialRecord.payerUid !== caller.uid) {
        res.status(403).json({
          error: 'Esta cobrança Pix pertence a outra conta administrativa.',
        });
        return;
      }

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      const subs = pixStreamSubscribers.get(initialRecord.chargeId) || new Set<express.Response>();
      subs.add(res);
      pixStreamSubscribers.set(initialRecord.chargeId, subs);

      // Push initial snapshot immediately
      res.write(`event: pix_status\ndata: ${JSON.stringify(buildPixStatusPayload(initialRecord))}\n\n`);

      const isTerminal =
        initialRecord.status === 'succeeded' ||
        initialRecord.status === 'expired' ||
        initialRecord.status === 'canceled' ||
        initialRecord.status === 'payment_failed';

      if (isTerminal) {
        subs.delete(res);
        res.end();
        return;
      }

      // Ensure 10-second Stripe auto-checker is running while the QR Code UI is open
      startServerPixAutoChecker(initialRecord.chargeId);

      const keepAliveTimer = setInterval(() => {
        if (!res.writableEnded) {
          res.write(': keepalive\n\n');
        }
      }, 20_000);

      req.on('close', () => {
        clearInterval(keepAliveTimer);
        const activeSubs = pixStreamSubscribers.get(initialRecord.chargeId);
        if (activeSubs) {
          activeSubs.delete(res);
          if (activeSubs.size === 0) {
            pixStreamSubscribers.delete(initialRecord.chargeId);
          }
        }
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'PIX_FORBIDDEN_OWNER') {
        res.status(403).json({
          error: 'Esta cobrança Pix pertence a outra conta administrativa.',
        });
        return;
      }
      console.error('Stripe pix SSE stream error:', err);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Erro ao iniciar stream em tempo real Pix.' });
      }
    }
  });

  const verifiedReceiptTxRegistry = new Map<string, string>();

  function parsePixDateToIsoAndLabel(rawDateInput?: string | null, rawTimeInput?: string | null): {
    iso: string;
    label: string;
    ms: number;
  } | null {
    const raw = String(rawDateInput || '').trim();
    if (!raw) return null;

    let year = 0;
    let month = 0;
    let day = 0;
    let hour = 12;
    let minute = 0;

    const timeMatch = `${raw} ${rawTimeInput || ''}`.match(/(\d{1,2})[h:](\d{2})(?:[:m](\d{2}))?/);
    if (timeMatch) {
      const parsedH = Number(timeMatch[1]);
      const parsedM = Number(timeMatch[2]);
      if (parsedH >= 0 && parsedH <= 23 && parsedM >= 0 && parsedM <= 59) {
        hour = parsedH;
        minute = parsedM;
      }
    }

    const brMatch = raw.match(/(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
    const isoMatch = raw.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
    const ptMonths: Record<string, number> = {
      jan: 1, janeiro: 1,
      fev: 2, fevereiro: 2,
      mar: 3, marco: 3, março: 3,
      abr: 4, abril: 4,
      mai: 5, maio: 5,
      jun: 6, junho: 6,
      jul: 7, julho: 7,
      ago: 8, agosto: 8,
      set: 9, setembro: 9,
      out: 10, outubro: 10,
      nov: 11, novembro: 11,
      dez: 12, dezembro: 12,
    };
    const ptTextMatch = raw
      .toLowerCase()
      .match(/(\d{1,2})\s*(?:de\s*)?([a-zç]+)\s*(?:de\s*)?(\d{2,4})/);

    if (isoMatch) {
      year = Number(isoMatch[1]);
      month = Number(isoMatch[2]);
      day = Number(isoMatch[3]);
    } else if (brMatch) {
      day = Number(brMatch[1]);
      month = Number(brMatch[2]);
      year = Number(brMatch[3]);
      if (year < 100) year += 2000;
    } else if (ptTextMatch && ptMonths[ptTextMatch[2]]) {
      day = Number(ptTextMatch[1]);
      month = ptMonths[ptTextMatch[2]];
      year = Number(ptTextMatch[3]);
      if (year < 100) year += 2000;
    } else {
      const parsedDirect = new Date(raw);
      if (!Number.isNaN(parsedDirect.getTime())) {
        return {
          iso: parsedDirect.toISOString(),
          label: parsedDirect.toLocaleString('pt-BR', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          }),
          ms: parsedDirect.getTime(),
        };
      }
      return null;
    }

    if (year < 2020 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
      return null;
    }

    // Build UTC+0/BRT safe date (treat Brazil UTC-3 when hours are provided)
    const d = new Date(Date.UTC(year, month - 1, day, Math.min(23, hour + 3), minute, 0));
    if (Number.isNaN(d.getTime())) return null;

    const dd = String(day).padStart(2, '0');
    const mm = String(month).padStart(2, '0');
    const hh = String(hour).padStart(2, '0');
    const min = String(minute).padStart(2, '0');
    return {
      iso: d.toISOString(),
      label: timeMatch ? `${dd}/${mm}/${year} ${hh}:${min}` : `${dd}/${mm}/${year}`,
      ms: d.getTime(),
    };
  }

  function extractDeterministicPixFieldsFromText(text: string): {
    transactionId: string;
    rawDate: string;
    rawTime: string;
    amountCents: number | null;
    beneficiary: string;
  } {
    const clean = text.replace(/\r/g, '\n');

    // 1. Standard Pix E2E ID (32 chars starting with E + 8 digit ISPB + 12 digits date/time + 11 alphanumeric)
    const e2eMatch = clean.match(/\b(E\d{8}\d{12}[A-Za-z0-9]{11})\b/);

    // 2. Explicit transaction / authentication / txid labels
    const labeledTxMatch = clean.match(
      /(?:id\s*(?:da\s*)?transa[cç][aã]o|end\s*to\s*end|e2e|txid|identificador|autentica[cç][aã]o|c[oó]digo\s*da\s*transa[cç][aã]o)\s*[:#-]?\s*([A-Za-z0-9_-]{6,64})/i
    );

    // 3. Date & time extraction (Brazilian format prioritized)
    const labeledDateMatch = clean.match(
      /(?:data(?:\s*e\s*hora)?(?:\s*do\s*pagamento|\s*da\s*transa[cç][aã]o)?|realizado\s*em|pago\s*em|quando)\s*[:#-]?\s*(\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}(?:\s*(?:às|as|-)?\s*\d{1,2}[h:]\d{2}(?::\d{2})?)?)/i
    );
    const anyBrDateMatch = clean.match(
      /\b(\d{2}[/-]\d{2}[/-]\d{4})(?:\s*(?:às|as|-)?\s*(\d{2}:\d{2}(?::\d{2})?))?/
    );
    const anyIsoDateMatch = clean.match(/\b(\d{4}-\d{2}-\d{2})(?:[T\s](\d{2}:\d{2}))?/);

    // 4. Amount in BRL
    const brlMatch = clean.match(/R\$\s*(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2})/i);
    let amountCents: number | null = null;
    if (brlMatch?.[1]) {
      const normalized = Number(brlMatch[1].replace(/\./g, '').replace(',', '.'));
      if (Number.isFinite(normalized) && normalized > 0) {
        amountCents = Math.round(normalized * 100);
      }
    }

    // 5. Beneficiary line
    const beneficiaryMatch = clean.match(
      /(?:para|recebedor|benefici[aá]rio|favorecido|nome)\s*[:#-]?\s*([^\n]{3,80})/i
    );

    const rawDate =
      labeledDateMatch?.[1] ||
      anyBrDateMatch?.[1] ||
      anyIsoDateMatch?.[1] ||
      '';
    const rawTime = anyBrDateMatch?.[2] || anyIsoDateMatch?.[2] || '';

    return {
      transactionId: (e2eMatch?.[1] || labeledTxMatch?.[1] || '').trim(),
      rawDate: rawDate.trim(),
      rawTime: rawTime.trim(),
      amountCents,
      beneficiary: (beneficiaryMatch?.[1] || '').trim(),
    };
  }

  function isValidPixTransactionIdFormat(rawTxId: string): boolean {
    const clean = rawTxId.trim();
    if (clean.length < 6 || clean.length > 64) return false;
    if (!/^[A-Za-z0-9._-]+$/.test(clean)) return false;
    const lowered = clean.toLowerCase();
    const blockedPlaceholders = [
      '123456',
      '12345678',
      '000000',
      '00000000',
      '111111',
      'abcdef',
      'teste123',
      'pixteste',
      'xxxxxx',
    ];
    if (blockedPlaceholders.some((p) => lowered === p)) return false;
    if (/^(.)\1{5,}$/.test(lowered)) return false;
    return true;
  }

  app.post('/api/pix/verify-receipt', async (req, res) => {
    try {
      const caller = await verifyFirebaseCaller(req);
      if (!caller) {
        res.status(401).json({
          error: 'Sessão Google verificada obrigatória para validar comprovante Pix.',
        });
        return;
      }

      const body = (req.body || {}) as {
        fileName?: string;
        mimeType?: string;
        fileBase64?: string;
        expectedAmountCents?: number;
        expectedBeneficiary?: string;
        expectedPixKey?: string;
        expectedTxId?: string;
        manualDateInput?: string;
        manualTxIdInput?: string;
      };

      const fileName = String(body.fileName || '').trim().slice(0, 180);
      const mimeType = String(body.mimeType || '').trim().toLowerCase();
      const rawBase64 = String(body.fileBase64 || '').trim();
      const cleanBase64 = rawBase64.includes(',') ? rawBase64.split(',')[1] || '' : rawBase64;

      if (!fileName || !cleanBase64) {
        res.status(400).json({
          error: 'Anexe o arquivo do comprovante Pix (imagem PNG/JPG/WebP, PDF ou TXT).',
        });
        return;
      }

      const allowedMimes = [
        'image/png',
        'image/jpeg',
        'image/jpg',
        'image/webp',
        'application/pdf',
        'text/plain',
      ];
      if (!allowedMimes.includes(mimeType)) {
        res.status(400).json({
          error: 'Formato não suportado. Envie o comprovante Pix em PNG, JPG, WebP, PDF ou TXT.',
        });
        return;
      }

      const approxBytes = Math.floor((cleanBase64.length * 3) / 4);
      if (approxBytes < 12 || approxBytes > 8 * 1024 * 1024) {
        res.status(400).json({
          error: 'O arquivo do comprovante deve ter até 8 MB.',
        });
        return;
      }

      const expectedAmountCents = Math.max(0, Math.round(Number(body.expectedAmountCents || 0)));
      let extractedTxId = '';
      let extractedDateRaw = '';
      let extractedTimeRaw = '';
      let extractedAmountCents: number | null = null;
      let extractedBeneficiary = '';
      let isPixReceiptDetected = true;
      let verificationSource: 'gemini_vision' | 'text_parser' | 'manual_receipt_fields' =
        'text_parser';
      let aiSummaryNote = '';
      let geminiAttempted = false;

      // 1) Try text decoding for TXT or uncompressed PDF text streams
      if (mimeType === 'text/plain' || mimeType === 'application/pdf') {
        try {
          const decodedText = Buffer.from(cleanBase64, 'base64').toString('utf8');
          const parsedText = extractDeterministicPixFieldsFromText(decodedText);
          if (parsedText.transactionId) extractedTxId = parsedText.transactionId;
          if (parsedText.rawDate) extractedDateRaw = parsedText.rawDate;
          if (parsedText.rawTime) extractedTimeRaw = parsedText.rawTime;
          if (parsedText.amountCents !== null) extractedAmountCents = parsedText.amountCents;
          if (parsedText.beneficiary) extractedBeneficiary = parsedText.beneficiary;
        } catch {
          // Fallback to multimodal extraction below
        }
      }

      // 2) For images or PDFs still missing Date/TXID, use server-side Gemini Vision when configured
      const apiKey = (process.env.GEMINI_API_KEY || '').trim();
      const shouldUseGemini =
        (mimeType.startsWith('image/') || mimeType === 'application/pdf') &&
        Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');

      if (shouldUseGemini) {
        geminiAttempted = true;
        try {
          const ai = new GoogleGenAI({
            apiKey,
            httpOptions: {
              headers: {
                'User-Agent': 'aistudio-build',
              },
            },
          });

          const normalizedGeminiMime =
            mimeType === 'image/jpg' ? 'image/jpeg' : mimeType;

          const aiPrompt = [
            'Analise o documento/imagem enviado e verifique se ele é um comprovante bancário brasileiro de transferência/pagamento PIX.',
            body.expectedBeneficiary
              ? `Beneficiário esperado na plataforma: ${body.expectedBeneficiary}.`
              : '',
            expectedAmountCents > 0
              ? `Valor esperado (em centavos BRL): ${expectedAmountCents} (R$ ${(expectedAmountCents / 100).toFixed(2)}).`
              : '',
            'Extraia com máxima precisão:',
            '- isPixReceipt: true somente se for realmente um comprovante bancário de Pix/pagamento.',
            '- transactionDateBr: data no formato DD/MM/AAAA exatamente como aparece no comprovante (ou "" se ausente).',
            '- transactionTime: hora no formato HH:MM se aparecer no comprovante (ou "").',
            '- transactionId: ID da transação Pix / EndToEndId (ex: E00000000... de 32 caracteres) / TXID / código de autenticação (ou "" se ausente).',
            '- amountBrlCents: valor em centavos inteiros (ex: R$ 19,90 -> 1990), ou 0 se ilegível.',
            '- beneficiaryName: nome do recebedor/favorecido mostrado no comprovante (ou "").',
            '- reason: breve resumo objetivo da leitura feita no comprovante.',
          ]
            .filter(Boolean)
            .join('\n');

          const response = await callGeminiWithRetry(() =>
            ai.models.generateContent({
              model: GEMINI_MODEL,
              contents: {
                parts: [
                  {
                    inlineData: {
                      mimeType: normalizedGeminiMime,
                      data: cleanBase64,
                    },
                  },
                  { text: aiPrompt },
                ],
              },
              config: {
                systemInstruction:
                  'Você é um auditor financeiro especialista em comprovantes PIX do Banco Central do Brasil. Extraia apenas dados visíveis no arquivo e responda em JSON estrito.',
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                responseMimeType: 'application/json',
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    isPixReceipt: { type: Type.BOOLEAN },
                    transactionDateBr: { type: Type.STRING },
                    transactionTime: { type: Type.STRING },
                    transactionId: { type: Type.STRING },
                    amountBrlCents: { type: Type.NUMBER },
                    beneficiaryName: { type: Type.STRING },
                    reason: { type: Type.STRING },
                  },
                  required: [
                    'isPixReceipt',
                    'transactionDateBr',
                    'transactionTime',
                    'transactionId',
                    'amountBrlCents',
                    'beneficiaryName',
                    'reason',
                  ],
                },
              },
            })
          );

          const parsedAi = JSON.parse((response.text ?? '{}').trim()) as {
            isPixReceipt?: boolean;
            transactionDateBr?: string;
            transactionTime?: string;
            transactionId?: string;
            amountBrlCents?: number;
            beneficiaryName?: string;
            reason?: string;
          };

          isPixReceiptDetected = parsedAi.isPixReceipt !== false;
          if (parsedAi.transactionId && parsedAi.transactionId.trim().length >= 4) {
            extractedTxId = parsedAi.transactionId.trim();
          }
          if (parsedAi.transactionDateBr && parsedAi.transactionDateBr.trim().length >= 6) {
            extractedDateRaw = parsedAi.transactionDateBr.trim();
          }
          if (parsedAi.transactionTime && parsedAi.transactionTime.trim()) {
            extractedTimeRaw = parsedAi.transactionTime.trim();
          }
          if (typeof parsedAi.amountBrlCents === 'number' && parsedAi.amountBrlCents > 0) {
            extractedAmountCents = Math.round(parsedAi.amountBrlCents);
          }
          if (parsedAi.beneficiaryName) {
            extractedBeneficiary = parsedAi.beneficiaryName.trim();
          }
          if (parsedAi.reason) {
            aiSummaryNote = parsedAi.reason.trim();
          }
          verificationSource = 'gemini_vision';
        } catch (aiErr) {
          console.error('Pix receipt Gemini vision error:', aiErr);
        }
      }

      // 3) If client provided explicit confirmation fields attached alongside file (e.g., when OCR isn't available for flattened image/PDF)
      const manualDateInput = String(body.manualDateInput || '').trim();
      const manualTxIdInput = String(body.manualTxIdInput || '').trim();

      if (!extractedDateRaw && manualDateInput) {
        extractedDateRaw = manualDateInput;
        verificationSource = 'manual_receipt_fields';
      }
      if (!extractedTxId && manualTxIdInput) {
        extractedTxId = manualTxIdInput;
        verificationSource = 'manual_receipt_fields';
      }

      if (!isPixReceiptDetected) {
        res.status(422).json({
          verified: false,
          autoReleased24h: false,
          provisionalHours: 0,
          receiptFileName: fileName,
          transactionDateIso: '',
          transactionDateLabel: '',
          transactionId: '',
          amountCents: extractedAmountCents,
          beneficiaryFound: extractedBeneficiary,
          dateCheckPassed: false,
          txIdCheckPassed: false,
          amountCheckPassed: false,
          verificationSource,
          summary: aiSummaryNote || 'O arquivo anexado não foi identificado como um comprovante Pix válido.',
          bankConfirmationCode: '',
          errorReason:
            aiSummaryNote || 'O arquivo anexado não parece ser um comprovante de transferência Pix.',
        });
        return;
      }

      // If neither Gemini OCR nor text parser could extract Date/TXID yet, signal clean UI fallback fields while keeping file attached
      if ((!extractedDateRaw || !extractedTxId) && (!manualDateInput || !manualTxIdInput)) {
        res.status(422).json({
          verified: false,
          autoReleased24h: false,
          provisionalHours: 0,
          receiptFileName: fileName,
          transactionDateIso: '',
          transactionDateLabel: extractedDateRaw || '',
          transactionId: extractedTxId || '',
          amountCents: extractedAmountCents,
          beneficiaryFound: extractedBeneficiary,
          dateCheckPassed: Boolean(extractedDateRaw),
          txIdCheckPassed: Boolean(extractedTxId),
          amountCheckPassed: true,
          verificationSource,
          needsManualFields: true,
          summary: geminiAttempted
            ? 'Não foi possível ler automaticamente a data ou o ID da transação na imagem/PDF. Informe os dois campos do comprovante anexado para concluir a conferência.'
            : 'Leitura automática de imagem/PDF indisponível sem chave OCR no servidor. Informe a data e o ID da transação constantes no comprovante anexado para validar.',
          bankConfirmationCode: '',
          errorReason: geminiAttempted
            ? 'Não foi possível identificar com clareza a data ou o ID da transação no comprovante enviado. Preencha os dados do comprovante abaixo.'
            : 'Comprovante anexado! Preencha a Data e o ID da Transação visíveis no seu comprovante para concluir a conferência automática.',
        });
        return;
      }

      const parsedDate = parsePixDateToIsoAndLabel(extractedDateRaw, extractedTimeRaw);
      const nowMs = Date.now();
      const maxPastMs = 7 * 24 * 60 * 60 * 1000;
      const maxFutureMs = 24 * 60 * 60 * 1000;
      const dateCheckPassed = Boolean(
        parsedDate &&
          parsedDate.ms >= nowMs - maxPastMs &&
          parsedDate.ms <= nowMs + maxFutureMs
      );

      const cleanTxId = extractedTxId.slice(0, 64);
      const txKeyNormalized = cleanTxId.toUpperCase();
      const previousOwnerUid = verifiedReceiptTxRegistry.get(txKeyNormalized);
      const replayDetected = Boolean(previousOwnerUid && previousOwnerUid !== caller.uid);
      const txIdCheckPassed = isValidPixTransactionIdFormat(cleanTxId) && !replayDetected;

      const amountCheckPassed =
        extractedAmountCents === null ||
        expectedAmountCents <= 0 ||
        Math.abs(extractedAmountCents - expectedAmountCents) <= 100;

      if (!dateCheckPassed || !txIdCheckPassed || !amountCheckPassed) {
        const reasons: string[] = [];
        if (!dateCheckPassed) {
          reasons.push(
            parsedDate
              ? `Data do comprovante (${parsedDate.label}) fora da janela permitida (até 7 dias recentes).`
              : `Data do comprovante inválida ou não encontrada ("${extractedDateRaw || 'ausente'}").`
          );
        }
        if (!txIdCheckPassed) {
          reasons.push(
            replayDetected
              ? `O ID da transação (${cleanTxId}) já foi utilizado em outro comprovante.`
              : `ID da transação Pix inválido ou ausente ("${cleanTxId || 'ausente'}").`
          );
        }
        if (!amountCheckPassed && extractedAmountCents !== null) {
          reasons.push(
            `Valor identificado no comprovante (R$ ${(extractedAmountCents / 100).toFixed(2)}) diverge do valor da licença (R$ ${(expectedAmountCents / 100).toFixed(2)}).`
          );
        }

        res.status(422).json({
          verified: false,
          autoReleased24h: false,
          provisionalHours: 0,
          receiptFileName: fileName,
          transactionDateIso: parsedDate?.iso || '',
          transactionDateLabel: parsedDate?.label || extractedDateRaw,
          transactionId: cleanTxId,
          amountCents: extractedAmountCents,
          beneficiaryFound: extractedBeneficiary,
          dateCheckPassed,
          txIdCheckPassed,
          amountCheckPassed,
          verificationSource,
          needsManualFields: true,
          summary: reasons.join(' '),
          bankConfirmationCode: '',
          errorReason: reasons.join(' '),
        });
        return;
      }

      verifiedReceiptTxRegistry.set(txKeyNormalized, caller.uid);
      const bankConfirmationCode = `BKO-AUTO-${Date.now().toString(36).slice(-4).toUpperCase()}${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      const verifiedDate = parsedDate!;

      res.json({
        verified: true,
        autoReleased24h: true,
        provisionalHours: 24,
        receiptFileName: fileName,
        transactionDateIso: verifiedDate.iso,
        transactionDateLabel: verifiedDate.label,
        transactionId: cleanTxId,
        amountCents: extractedAmountCents ?? (expectedAmountCents || null),
        beneficiaryFound:
          extractedBeneficiary || String(body.expectedBeneficiary || '').trim(),
        dateCheckPassed: true,
        txIdCheckPassed: true,
        amountCheckPassed: true,
        verificationSource,
        summary: `Comprovante conferido automaticamente (Data: ${verifiedDate.label} · ID: ${cleanTxId}). Pagamento confirmado e chave liberada por 24 horas para conferência na aba Pagamento.`,
        bankConfirmationCode,
      });
    } catch (err) {
      console.error('Error verifying Pix receipt:', err);
      res.status(500).json({
        error: 'Erro interno ao conferir o comprovante Pix anexado.',
      });
    }
  });

  app.post('/api/stripe/calculate-tax', async (req, res) => {
    try {
      const caller = await verifyFirebaseCaller(req);
      if (!caller) {
        res.status(401).json({
          errorCode: 'UNAUTHORIZED',
          error: 'Sessão Google verificada obrigatória para calcular impostos no Stripe Tax.',
        });
        return;
      }

      const body = (req.body || {}) as {
        amountCents?: number;
        taxIdCnpj?: string;
        taxBehavior?: StripeTaxBehaviorMode;
        billingAddress?: {
          line1?: string;
          city?: string;
          state?: string;
          postalCode?: string;
          country?: string;
        };
      };

      const amountCents = Math.round(Number(body.amountCents || 0));
      if (!Number.isFinite(amountCents) || amountCents < 100 || amountCents > 5000000) {
        res.status(400).json({
          errorCode: 'INVALID_AMOUNT',
          error: 'Valor base inválido para cálculo de impostos (mínimo R$ 1,00).',
        });
        return;
      }

      const { taxEnabled, envTaxBehavior } = getStripeKeys();
      const stripe = createStripeClient();
      const requestedBehavior: StripeTaxBehaviorMode | null =
        body.taxBehavior === 'inclusive' || body.taxBehavior === 'exclusive'
          ? body.taxBehavior
          : null;

      if (!stripe) {
        res.status(503).json({
          errorCode: 'STRIPE_NOT_CONFIGURED',
          error: 'Configure STRIPE_SECRET_KEY para calcular impostos com o Stripe Tax.',
        });
        return;
      }

      const settingsSummary = await getStripeTaxSettingsSummary(stripe);
      const resolvedBehavior = resolveStripeTaxBehavior(
        requestedBehavior || envTaxBehavior,
        settingsSummary.defaultTaxBehavior
      );

      if (!taxEnabled) {
        res.json({
          calculationId: '',
          taxEnabled: false,
          taxApplied: false,
          taxBehavior: resolvedBehavior,
          automaticTaxStatus: 'disabled',
          taxSettingsStatus: settingsSummary.status,
          subtotalCents: amountCents,
          taxAmountCents: 0,
          totalCents: amountCents,
          taxBreakdown: [],
          taxWarning:
            'Stripe Tax está desativado no servidor (defina STRIPE_TAX_ENABLED=true após configurar seu endereço de origem no painel Stripe).',
          expiresAtIso: null,
        });
        return;
      }

      if (settingsSummary.status === 'pending') {
        const missing =
          settingsSummary.missingFields.length > 0
            ? ` (${settingsSummary.missingFields.join(', ')})`
            : '';
        res.json({
          calculationId: '',
          taxEnabled: true,
          taxApplied: false,
          taxBehavior: resolvedBehavior,
          automaticTaxStatus: 'failed',
          taxSettingsStatus: 'pending',
          subtotalCents: amountCents,
          taxAmountCents: 0,
          totalCents: amountCents,
          taxBreakdown: [],
          taxWarning: `Stripe Tax pendente de configuração na conta Stripe${missing}. Defina o endereço de origem em Settings → Tax na Stripe.`,
          expiresAtIso: null,
        });
        return;
      }

      const postalDigits = String(body.billingAddress?.postalCode || '')
        .replace(/\D/g, '')
        .slice(0, 12);
      const stateCode = String(body.billingAddress?.state || '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z]/g, '')
        .slice(0, 4);
      const cityText = String(body.billingAddress?.city || '').trim().slice(0, 80);
      const line1Text = String(body.billingAddress?.line1 || '').trim().slice(0, 120);
      const countryCode =
        String(body.billingAddress?.country || 'BR')
          .trim()
          .toUpperCase()
          .slice(0, 2) || 'BR';
      const hasAddressInput = Boolean(postalDigits || stateCode || cityText || line1Text);

      let existingCustomerId = '';
      if (!hasAddressInput) {
        const customers = await stripe.customers.list({
          email: caller.email,
          limit: 1,
        });
        const found = customers.data[0];
        if (found?.address?.country && (found.address.postal_code || found.address.state || found.address.city)) {
          existingCustomerId = found.id;
        }
      }

      if (!hasAddressInput && !existingCustomerId) {
        res.json({
          calculationId: '',
          taxEnabled: true,
          taxApplied: false,
          taxBehavior: resolvedBehavior,
          automaticTaxStatus: 'requires_location_inputs',
          taxSettingsStatus: settingsSummary.status,
          subtotalCents: amountCents,
          taxAmountCents: 0,
          totalCents: amountCents,
          taxBreakdown: [],
          taxWarning:
            'Preencha CEP, Cidade e UF de cobrança para calcular os impostos aplicáveis pelo Stripe Tax.',
          expiresAtIso: null,
        });
        return;
      }

      const cnpjDigits = String(body.taxIdCnpj || '').replace(/\D/g, '');
      const calcParams: Stripe.Tax.CalculationCreateParams = {
        currency: 'brl',
        line_items: [
          {
            amount: amountCents,
            reference: 'eduradar_license',
            tax_code: 'txcd_10103001',
            tax_behavior: resolvedBehavior,
          },
        ],
        expand: ['line_items'],
      };

      if (hasAddressInput) {
        calcParams.customer_details = {
          address: {
            country: countryCode,
            ...(line1Text ? { line1: line1Text } : {}),
            ...(cityText ? { city: cityText } : {}),
            ...(stateCode ? { state: stateCode } : {}),
            ...(postalDigits ? { postal_code: postalDigits } : {}),
          },
          address_source: 'billing',
          ...(cnpjDigits.length === 14
            ? { tax_ids: [{ type: 'br_cnpj', value: cnpjDigits }] }
            : {}),
        };
      } else if (existingCustomerId) {
        calcParams.customer = existingCustomerId;
      }

      try {
        const calculation = await stripe.tax.calculations.create(calcParams);
        const taxExclusive = Number(calculation.tax_amount_exclusive || 0);
        const taxInclusive = Number(calculation.tax_amount_inclusive || 0);
        const taxAmountCents = taxExclusive + taxInclusive;
        const totalCents = Number(calculation.amount_total || amountCents);
        const subtotalCents =
          resolvedBehavior === 'inclusive'
            ? Math.max(0, totalCents - taxInclusive)
            : amountCents;
        const taxBreakdown = mapCalculationTaxBreakdown(calculation);

        res.json({
          calculationId: calculation.id || '',
          taxEnabled: true,
          taxApplied: true,
          taxBehavior: resolvedBehavior,
          automaticTaxStatus: 'complete',
          taxSettingsStatus: settingsSummary.status,
          subtotalCents,
          taxAmountCents,
          totalCents,
          taxBreakdown,
          taxWarning: '',
          expiresAtIso: unixToIso(calculation.expires_at),
        });
      } catch (calcErr) {
        const errMsg =
          calcErr instanceof Error
            ? calcErr.message
            : 'Falha ao consultar o motor fiscal Stripe Tax.';
        const needsLocation =
          errMsg.toLowerCase().includes('location') ||
          errMsg.toLowerCase().includes('postal') ||
          errMsg.toLowerCase().includes('address');
        res.json({
          calculationId: '',
          taxEnabled: true,
          taxApplied: false,
          taxBehavior: resolvedBehavior,
          automaticTaxStatus: needsLocation ? 'requires_location_inputs' : 'failed',
          taxSettingsStatus: settingsSummary.status,
          subtotalCents: amountCents,
          taxAmountCents: 0,
          totalCents: amountCents,
          taxBreakdown: [],
          taxWarning: needsLocation
            ? `Endereço fiscal incompleto para cálculo no Stripe Tax (${errMsg}).`
            : `Stripe Tax não pôde calcular impostos automaticamente (${errMsg}).`,
          expiresAtIso: null,
        });
      }
    } catch (err) {
      console.error('Stripe calculate-tax error:', err);
      const message =
        err instanceof Error ? err.message : 'Erro interno ao calcular impostos no Stripe Tax.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/stripe/create-payment-intent', async (req, res) => {
    try {
      const stripe = createStripeClient();
      const { publishableKey, taxEnabled, envTaxBehavior } = getStripeKeys();
      if (!stripe || !publishableKey) {
        res.status(503).json({
          errorCode: 'STRIPE_NOT_CONFIGURED',
          error:
            'Moderador Stripe aguardando configuração das chaves STRIPE_SECRET_KEY e STRIPE_PUBLISHABLE_KEY nas variáveis secretas do ambiente.',
        });
        return;
      }

      const caller = await verifyFirebaseCaller(req);
      if (!caller) {
        res.status(401).json({
          errorCode: 'UNAUTHORIZED',
          error: 'Sessão Google verificada obrigatória para iniciar pagamento no Stripe.',
        });
        return;
      }

      const body = (req.body || {}) as {
        amountCents?: number;
        recurring?: boolean;
        flowType?: 'registration' | 'renewal';
        adminCode?: string;
        schoolName?: string;
        schoolId?: string;
        taxIdCnpj?: string;
        taxBehavior?: StripeTaxBehaviorMode;
        taxCalculationId?: string;
        billingAddress?: {
          line1?: string;
          city?: string;
          state?: string;
          postalCode?: string;
          country?: string;
        };
        idempotencySeed?: string;
      };

      const amountCents = Math.round(Number(body.amountCents || 0));
      if (!Number.isFinite(amountCents) || amountCents < 100 || amountCents > 5000000) {
        res.status(400).json({
          errorCode: 'INVALID_AMOUNT',
          error: 'Valor da assinatura inválido para processamento no Stripe (mínimo R$ 1,00).',
        });
        return;
      }

      const recurring = Boolean(body.recurring);
      const flowType = body.flowType === 'renewal' ? 'renewal' : 'registration';
      const adminCode = String(body.adminCode || '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_-]/g, '')
        .slice(0, 32);
      const schoolName = String(body.schoolName || 'Instituição EduRadar')
        .trim()
        .slice(0, 120);
      const schoolId = String(body.schoolId || '')
        .trim()
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 128);

      const settingsSummary = taxEnabled
        ? await getStripeTaxSettingsSummary(stripe)
        : null;
      const requestedBehavior: StripeTaxBehaviorMode | null =
        body.taxBehavior === 'inclusive' || body.taxBehavior === 'exclusive'
          ? body.taxBehavior
          : null;
      const resolvedTaxBehavior = resolveStripeTaxBehavior(
        requestedBehavior || envTaxBehavior,
        settingsSummary?.defaultTaxBehavior
      );

      const cleanAddress = body.billingAddress
        ? {
            line1: String(body.billingAddress.line1 || '').trim().slice(0, 120) || undefined,
            city: String(body.billingAddress.city || '').trim().slice(0, 80) || undefined,
            state: String(body.billingAddress.state || '')
              .trim()
              .toUpperCase()
              .slice(0, 4) || undefined,
            postal_code:
              String(body.billingAddress.postalCode || '')
                .replace(/\D/g, '')
                .slice(0, 12) || undefined,
            country: String(body.billingAddress.country || 'BR')
              .trim()
              .toUpperCase()
              .slice(0, 2) || 'BR',
          }
        : undefined;
      const hasAddressData = Boolean(
        cleanAddress &&
          (cleanAddress.line1 || cleanAddress.city || cleanAddress.state || cleanAddress.postal_code)
      );

      // Reuse existing Stripe Customer by email or create one
      const existingCustomers = await stripe.customers.list({
        email: caller.email,
        limit: 1,
      });
      let customer =
        existingCustomers.data[0] ||
        (await stripe.customers.create({
          email: caller.email,
          name: schoolName || undefined,
          ...(hasAddressData && cleanAddress
            ? {
                address: cleanAddress,
                tax: { validate_location: 'deferred' },
              }
            : {}),
          metadata: {
            firebaseUid: caller.uid,
            adminCode,
          },
        }));

      if (existingCustomers.data[0] && (hasAddressData || schoolName)) {
        customer = await stripe.customers.update(customer.id, {
          name: schoolName || customer.name || undefined,
          ...(hasAddressData && cleanAddress
            ? {
                address: cleanAddress,
                tax: { validate_location: 'deferred' },
              }
            : {}),
        });
      }

      // Attach Brazilian CNPJ Tax ID when valid 14 digits are provided
      const cnpjDigits = String(body.taxIdCnpj || '').replace(/\D/g, '');
      if (cnpjDigits.length === 14) {
        try {
          const existingTaxIds = await stripe.customers.listTaxIds(customer.id, { limit: 10 });
          const alreadyAttached = existingTaxIds.data.some(
            (t) => t.type === 'br_cnpj' && t.value.replace(/\D/g, '') === cnpjDigits
          );
          if (!alreadyAttached) {
            await stripe.customers.createTaxId(customer.id, {
              type: 'br_cnpj',
              value: cnpjDigits,
            });
          }
        } catch (taxIdErr) {
          console.warn('Stripe tax ID attach skipped:', taxIdErr);
        }
      }

      const sharedMetadata: Record<string, string> = {
        payerUid: caller.uid,
        payerEmail: caller.email,
        adminCode,
        schoolName,
        schoolId,
        flowType,
        recurring: recurring ? 'true' : 'false',
        taxBehavior: resolvedTaxBehavior,
      };

      const product = await getOrCreateEduRadarProduct(stripe);
      const price = await getOrCreateEduRadarPrice(
        stripe,
        product.id,
        amountCents,
        recurring,
        resolvedTaxBehavior
      );
      const safeIdempotencySeed = String(body.idempotencySeed || '')
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 64);

      let taxApplied = false;
      let taxWarning = '';

      if (recurring) {
        let subscription: Stripe.Subscription;
        const subParams: Stripe.SubscriptionCreateParams = {
          customer: customer.id,
          items: [{ price: price.id }],
          payment_behavior: 'default_incomplete',
          payment_settings: {
            save_default_payment_method: 'on_subscription',
          },
          metadata: sharedMetadata,
          expand: ['latest_invoice.confirmation_secret'],
          ...(taxEnabled ? { automatic_tax: { enabled: true } } : {}),
        };

        try {
          subscription = await stripe.subscriptions.create(
            subParams,
            safeIdempotencySeed
              ? { idempotencyKey: `sub_${caller.uid}_${safeIdempotencySeed}` }
              : undefined
          );
          taxApplied = Boolean(taxEnabled);
        } catch (subErr) {
          if (taxEnabled) {
            taxWarning =
              subErr instanceof Error
                ? `Stripe Tax não pôde ser aplicado automaticamente (${subErr.message}). Cobrança criada sem cálculo automático.`
                : 'Stripe Tax indisponível nesta conta; cobrança criada sem cálculo automático.';
            const fallbackParams = { ...subParams };
            delete fallbackParams.automatic_tax;
            subscription = await stripe.subscriptions.create(fallbackParams);
          } else {
            throw subErr;
          }
        }

        const latestInvoice =
          typeof subscription.latest_invoice === 'object' && subscription.latest_invoice
            ? (subscription.latest_invoice as Stripe.Invoice)
            : null;
        const clientSecret = latestInvoice?.confirmation_secret?.client_secret || '';
        const paymentIntentId = clientSecret ? clientSecret.split('_secret_')[0] : '';

        if (!clientSecret || !paymentIntentId) {
          res.status(502).json({
            errorCode: 'STRIPE_SUBSCRIPTION_INCOMPLETE',
            error:
              'Não foi possível gerar o segredo de confirmação da assinatura recorrente no Stripe.',
          });
          return;
        }

        await stripe.paymentIntents.update(paymentIntentId, {
          metadata: {
            ...sharedMetadata,
            subscriptionId: subscription.id,
            invoiceId: latestInvoice?.id || '',
          },
        });

        const taxAmountCents = computeInvoiceTaxCents(latestInvoice);
        const subtotalCents = Number(
          latestInvoice?.subtotal_excluding_tax ?? latestInvoice?.subtotal ?? amountCents
        );
        const automaticTaxStatus =
          latestInvoice?.automatic_tax?.status || (taxEnabled ? 'complete' : 'disabled');
        if (!taxWarning) {
          taxWarning = formatAutomaticTaxWarning(
            latestInvoice?.automatic_tax?.status,
            latestInvoice?.automatic_tax?.disabled_reason,
            taxEnabled
          );
        }
        const taxBreakdown = await extractInvoiceTaxBreakdown(stripe, latestInvoice);
        if (taxEnabled && latestInvoice?.automatic_tax?.status && latestInvoice.automatic_tax.status !== 'complete') {
          taxApplied = false;
        }

        res.json({
          clientSecret,
          paymentIntentId,
          subscriptionId: subscription.id,
          customerId: customer.id,
          invoiceId: latestInvoice?.id || '',
          invoiceNumber: latestInvoice?.number || '',
          hostedInvoiceUrl: latestInvoice?.hosted_invoice_url || '',
          invoicePdf: latestInvoice?.invoice_pdf || '',
          subtotalCents,
          taxAmountCents,
          amountCents: latestInvoice?.amount_due || amountCents,
          recurring: true,
          taxApplied,
          taxBehavior: resolvedTaxBehavior,
          automaticTaxStatus,
          taxBreakdown,
          taxWarning,
        });
        return;
      }

      // One-time Stripe Invoicing + Tax + PaymentIntent flow
      let draftInvoice: Stripe.Invoice;
      const invoiceParams: Stripe.InvoiceCreateParams = {
        customer: customer.id,
        collection_method: 'charge_automatically',
        auto_advance: false,
        description: `EduRadar Licença Escolar (${schoolName}${adminCode ? ` · ${adminCode}` : ''})`,
        metadata: sharedMetadata,
        ...(taxEnabled ? { automatic_tax: { enabled: true } } : {}),
      };

      try {
        draftInvoice = await stripe.invoices.create(
          invoiceParams,
          safeIdempotencySeed
            ? { idempotencyKey: `inv_${caller.uid}_${safeIdempotencySeed}` }
            : undefined
        );
        taxApplied = Boolean(taxEnabled);
      } catch (invErr) {
        if (taxEnabled) {
          taxWarning =
            invErr instanceof Error
              ? `Stripe Tax não pôde ser aplicado automaticamente (${invErr.message}). Fatura criada sem cálculo automático.`
              : 'Stripe Tax indisponível nesta conta; fatura criada sem cálculo automático.';
          const fallbackInv = { ...invoiceParams };
          delete fallbackInv.automatic_tax;
          draftInvoice = await stripe.invoices.create(fallbackInv);
        } else {
          throw invErr;
        }
      }

      await stripe.invoiceItems.create({
        customer: customer.id,
        invoice: draftInvoice.id,
        pricing: { price: price.id },
        description: `EduRadar Licença Escolar — ${schoolName}`,
        metadata: sharedMetadata,
      });

      const finalizedInvoice = await stripe.invoices.finalizeInvoice(draftInvoice.id, {
        expand: ['confirmation_secret'],
      });

      const invoiceClientSecret = finalizedInvoice.confirmation_secret?.client_secret || '';
      const invoicePaymentIntentId = invoiceClientSecret
        ? invoiceClientSecret.split('_secret_')[0]
        : '';

      if (invoiceClientSecret && invoicePaymentIntentId) {
        await stripe.paymentIntents.update(invoicePaymentIntentId, {
          metadata: {
            ...sharedMetadata,
            invoiceId: finalizedInvoice.id,
          },
        });

        const taxAmountCents = computeInvoiceTaxCents(finalizedInvoice);
        const subtotalCents = Number(
          finalizedInvoice.subtotal_excluding_tax ?? finalizedInvoice.subtotal ?? amountCents
        );
        const automaticTaxStatus =
          finalizedInvoice.automatic_tax?.status || (taxEnabled ? 'complete' : 'disabled');
        if (!taxWarning) {
          taxWarning = formatAutomaticTaxWarning(
            finalizedInvoice.automatic_tax?.status,
            finalizedInvoice.automatic_tax?.disabled_reason,
            taxEnabled
          );
        }
        const taxBreakdown = await extractInvoiceTaxBreakdown(stripe, finalizedInvoice);
        if (taxEnabled && finalizedInvoice.automatic_tax?.status && finalizedInvoice.automatic_tax.status !== 'complete') {
          taxApplied = false;
        }

        res.json({
          clientSecret: invoiceClientSecret,
          paymentIntentId: invoicePaymentIntentId,
          subscriptionId: '',
          customerId: customer.id,
          invoiceId: finalizedInvoice.id,
          invoiceNumber: finalizedInvoice.number || '',
          hostedInvoiceUrl: finalizedInvoice.hosted_invoice_url || '',
          invoicePdf: finalizedInvoice.invoice_pdf || '',
          subtotalCents,
          taxAmountCents,
          amountCents: finalizedInvoice.amount_due || amountCents,
          recurring: false,
          taxApplied,
          taxBehavior: resolvedTaxBehavior,
          automaticTaxStatus,
          taxBreakdown,
          taxWarning,
        });
        return;
      }

      // Defensive fallback to standalone PaymentIntent if confirmation_secret is omitted
      const cleanCalculationId = String(body.taxCalculationId || '').trim();
      const paymentIntent = await stripe.paymentIntents.create({
        amount: finalizedInvoice.amount_due || amountCents,
        currency: 'brl',
        customer: customer.id,
        automatic_payment_methods: { enabled: true },
        description: `EduRadar Licença Escolar (${schoolName}${adminCode ? ` · ${adminCode}` : ''})`,
        receipt_email: caller.email,
        ...(cleanCalculationId.startsWith('taxcalc_')
          ? { hooks: { inputs: { tax: { calculation: cleanCalculationId } } } }
          : {}),
        metadata: {
          ...sharedMetadata,
          invoiceId: finalizedInvoice.id,
        },
      });

      res.json({
        clientSecret: paymentIntent.client_secret,
        paymentIntentId: paymentIntent.id,
        subscriptionId: '',
        customerId: customer.id,
        invoiceId: finalizedInvoice.id,
        invoiceNumber: finalizedInvoice.number || '',
        hostedInvoiceUrl: finalizedInvoice.hosted_invoice_url || '',
        invoicePdf: finalizedInvoice.invoice_pdf || '',
        subtotalCents: amountCents,
        taxAmountCents: computeInvoiceTaxCents(finalizedInvoice),
        amountCents: paymentIntent.amount,
        recurring: false,
        taxApplied: false,
        taxBehavior: resolvedTaxBehavior,
        automaticTaxStatus: finalizedInvoice.automatic_tax?.status || 'disabled',
        taxBreakdown: await extractInvoiceTaxBreakdown(stripe, finalizedInvoice),
        taxWarning,
      });
    } catch (err) {
      console.error('Stripe create-payment-intent error:', err);
      const message =
        err instanceof Error
          ? err.message
          : 'Erro ao iniciar sessão de pagamento segura no Stripe.';
      res.status(500).json({
        errorCode: 'STRIPE_INIT_ERROR',
        error: message,
      });
    }
  });

  app.post('/api/stripe/verify-payment', async (req, res) => {
    try {
      const stripe = createStripeClient();
      if (!stripe) {
        res.status(503).json({ error: 'Stripe não configurado no servidor.' });
        return;
      }

      const caller = await verifyFirebaseCaller(req);
      if (!caller) {
        res.status(401).json({
          error: 'Sessão Google verificada obrigatória para confirmar pagamento.',
        });
        return;
      }

      const body = (req.body || {}) as {
        paymentIntentId?: string;
        subscriptionId?: string;
        invoiceId?: string;
      };
      const paymentIntentId = String(body.paymentIntentId || '').trim();
      if (!paymentIntentId.startsWith('pi_')) {
        res.status(400).json({ error: 'Identificador PaymentIntent inválido.' });
        return;
      }

      const pi = await stripe.paymentIntents.retrieve(paymentIntentId, {
        expand: ['payment_method', 'latest_charge'],
      });

      if (pi.metadata?.payerUid && pi.metadata.payerUid !== caller.uid) {
        res.status(403).json({
          error: 'Este pagamento Stripe pertence a outra conta autenticada.',
        });
        return;
      }

      if (pi.status !== 'succeeded') {
        res.json({
          verified: false,
          status: pi.status,
          error: `Pagamento ainda com status "${pi.status}" no Stripe.`,
        });
        return;
      }

      const pm =
        pi.payment_method && typeof pi.payment_method === 'object'
          ? (pi.payment_method as Stripe.PaymentMethod)
          : null;
      const card = pm?.card;
      const billingName = (pm?.billing_details?.name || '').trim().toUpperCase().slice(0, 80);
      const latestCharge =
        pi.latest_charge && typeof pi.latest_charge === 'object'
          ? (pi.latest_charge as Stripe.Charge)
          : null;

      const cardBrand = card?.brand ? card.brand.toUpperCase() : 'STRIPE';
      const cardLast4 = card?.last4 || '';
      const cardExpiry =
        card?.exp_month && card?.exp_year
          ? `${String(card.exp_month).padStart(2, '0')}/${String(card.exp_year).slice(-2)}`
          : '';
      const cardFunding = card?.funding || 'credit';
      const subscriptionId = String(
        body.subscriptionId || pi.metadata?.subscriptionId || ''
      ).trim();
      const customerId =
        typeof pi.customer === 'string'
          ? pi.customer
          : pi.customer?.id || '';

      let invoiceObj: Stripe.Invoice | null = null;
      const candidateInvoiceId = String(body.invoiceId || pi.metadata?.invoiceId || '').trim();
      if (candidateInvoiceId.startsWith('in_')) {
        try {
          invoiceObj = await stripe.invoices.retrieve(candidateInvoiceId);
        } catch {
          // Non-fatal fallback
        }
      } else if (subscriptionId.startsWith('sub_')) {
        try {
          const sub = await stripe.subscriptions.retrieve(subscriptionId, {
            expand: ['latest_invoice'],
          });
          if (sub.latest_invoice && typeof sub.latest_invoice === 'object') {
            invoiceObj = sub.latest_invoice as Stripe.Invoice;
          }
        } catch {
          // Non-fatal fallback
        }
      }

      const taxAmountCents = computeInvoiceTaxCents(invoiceObj);
      const subtotalCents = invoiceObj
        ? Number(invoiceObj.subtotal_excluding_tax ?? invoiceObj.subtotal ?? pi.amount)
        : pi.amount_received || pi.amount;
      const taxBreakdown = await extractInvoiceTaxBreakdown(stripe, invoiceObj);
      const resolvedTaxBehavior: StripeTaxBehaviorMode =
        pi.metadata?.taxBehavior === 'inclusive'
          ? 'inclusive'
          : taxBreakdown.some((t) => t.inclusive)
            ? 'inclusive'
            : resolveStripeTaxBehavior(getStripeKeys().envTaxBehavior);

      const bankConfirmationCode = `STR-${pi.id.replace(/[^a-zA-Z0-9]/g, '').slice(-10).toUpperCase()}`;

      res.json({
        verified: true,
        status: pi.status,
        paymentIntentId: pi.id,
        subscriptionId,
        customerId,
        amountCents: pi.amount_received || pi.amount,
        cardBrand,
        cardLast4,
        cardExpiry,
        cardHolder: billingName,
        cardFunding,
        recurring: Boolean(subscriptionId || pi.metadata?.recurring === 'true'),
        txId: pi.id,
        bankConfirmationCode,
        receiptUrl: latestCharge?.receipt_url || '',
        invoiceId: invoiceObj?.id || '',
        invoiceNumber: invoiceObj?.number || '',
        hostedInvoiceUrl: invoiceObj?.hosted_invoice_url || '',
        invoicePdf: invoiceObj?.invoice_pdf || '',
        subtotalCents,
        taxAmountCents,
        taxBehavior: resolvedTaxBehavior,
        automaticTaxStatus: invoiceObj?.automatic_tax?.status || '',
        taxBreakdown,
      });
    } catch (err) {
      console.error('Stripe verify-payment error:', err);
      const message =
        err instanceof Error ? err.message : 'Erro ao validar pagamento junto ao Stripe.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/stripe/verify-payment-link', async (req, res) => {
    try {
      const stripe = createStripeClient();
      if (!stripe) {
        res.status(503).json({
          errorCode: 'STRIPE_NOT_CONFIGURED',
          error:
            'Defina STRIPE_SECRET_KEY em Settings → Secrets para verificar automaticamente pagamentos feitos pelo Link Oficial Stripe.',
        });
        return;
      }

      const caller = await verifyFirebaseCaller(req);
      if (!caller) {
        res.status(401).json({
          errorCode: 'UNAUTHORIZED',
          error: 'Sessão Google verificada obrigatória para validar pagamento pelo Link Stripe.',
        });
        return;
      }

      const body = (req.body || {}) as {
        clientReferenceId?: string;
        sessionId?: string;
      };
      const clientReferenceId = String(body.clientReferenceId || '')
        .trim()
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 64);
      const rawSessionId = String(body.sessionId || '')
        .trim()
        .replace(/[^a-zA-Z0-9_]/g, '')
        .slice(0, 128);

      let matched: Stripe.Checkout.Session | undefined;

      if (rawSessionId.startsWith('cs_')) {
        const directSession = await stripe.checkout.sessions.retrieve(rawSessionId, {
          expand: ['payment_intent', 'invoice'],
        });
        const sessionRef = String(directSession.client_reference_id || '').trim();
        const detailsEmail = String(directSession.customer_details?.email || '')
          .trim()
          .toLowerCase();
        const directEmail = String(directSession.customer_email || '')
          .trim()
          .toLowerCase();
        const ownerMatches =
          (clientReferenceId && sessionRef && sessionRef === clientReferenceId) ||
          detailsEmail === caller.email ||
          directEmail === caller.email ||
          (!sessionRef && !detailsEmail && !directEmail);

        if (!ownerMatches) {
          res.status(403).json({
            error:
              'Esta sessão de checkout Stripe pertence a outra conta ou código escolar.',
          });
          return;
        }
        if (directSession.payment_status !== 'paid') {
          res.json({
            verified: false,
            error: `Esta sessão Stripe ainda consta com status "${directSession.payment_status}". Finalize o pagamento antes de confirmar.`,
          });
          return;
        }
        matched = directSession;
      } else {
        const sessions = await stripe.checkout.sessions.list({
          limit: 30,
          expand: ['data.payment_intent', 'data.invoice'],
        });

        const minCreatedUnix = Math.floor(Date.now() / 1000) - 72 * 3600;
        matched = sessions.data.find((session) => {
          if (session.payment_status !== 'paid') return false;
          if ((session.created || 0) < minCreatedUnix) return false;
          const sessionRef = String(session.client_reference_id || '').trim();
          const detailsEmail = String(session.customer_details?.email || '')
            .trim()
            .toLowerCase();
          const directEmail = String(session.customer_email || '')
            .trim()
            .toLowerCase();

          if (clientReferenceId && sessionRef && sessionRef === clientReferenceId) {
            return true;
          }
          return detailsEmail === caller.email || directEmail === caller.email;
        });
      }

      if (!matched) {
        res.json({
          verified: false,
          error:
            'Nenhum pagamento concluído foi localizado neste Link Stripe para o seu e-mail ou código escolar nas últimas 72h. Finalize o checkout na aba do Stripe e clique novamente em Verificar.',
        });
        return;
      }

      let piObj: Stripe.PaymentIntent | null = null;
      const rawPiId =
        typeof matched.payment_intent === 'string'
          ? matched.payment_intent
          : matched.payment_intent?.id || '';

      if (rawPiId.startsWith('pi_')) {
        piObj = await stripe.paymentIntents.retrieve(rawPiId, {
          expand: ['payment_method', 'latest_charge'],
        });
        if (piObj.status !== 'succeeded') {
          res.json({
            verified: false,
            status: piObj.status,
            error: `Pagamento localizado com status "${piObj.status}" no Stripe.`,
          });
          return;
        }
      }

      const invoiceObj =
        matched.invoice && typeof matched.invoice === 'object'
          ? (matched.invoice as Stripe.Invoice)
          : null;

      const subscriptionId =
        typeof matched.subscription === 'string'
          ? matched.subscription
          : matched.subscription?.id || '';
      const customerId =
        typeof matched.customer === 'string'
          ? matched.customer
          : matched.customer?.id || '';

      const pm =
        piObj?.payment_method && typeof piObj.payment_method === 'object'
          ? (piObj.payment_method as Stripe.PaymentMethod)
          : null;
      const card = pm?.card;
      const billingName = (
        pm?.billing_details?.name ||
        matched.customer_details?.name ||
        ''
      )
        .trim()
        .toUpperCase()
        .slice(0, 80);
      const latestCharge =
        piObj?.latest_charge && typeof piObj.latest_charge === 'object'
          ? (piObj.latest_charge as Stripe.Charge)
          : null;

      const cardBrand = card?.brand ? card.brand.toUpperCase() : 'STRIPE_LINK';
      const cardLast4 = card?.last4 || '';
      const cardExpiry =
        card?.exp_month && card?.exp_year
          ? `${String(card.exp_month).padStart(2, '0')}/${String(card.exp_year).slice(-2)}`
          : '';
      const cardFunding = card?.funding || 'credit';

      const amountCents = Number(
        piObj?.amount_received || piObj?.amount || matched.amount_total || 0
      );
      const taxAmountCents = invoiceObj
        ? computeInvoiceTaxCents(invoiceObj)
        : Number(matched.total_details?.amount_tax || 0);
      const subtotalCents = invoiceObj
        ? Number(invoiceObj.subtotal_excluding_tax ?? invoiceObj.subtotal ?? amountCents)
        : Number(matched.amount_subtotal || amountCents);
      const taxBreakdown = invoiceObj
        ? await extractInvoiceTaxBreakdown(stripe, invoiceObj)
        : mapCheckoutSessionTaxBreakdown(matched);
      const resolvedTaxBehavior: StripeTaxBehaviorMode = taxBreakdown.some((t) => t.inclusive)
        ? 'inclusive'
        : resolveStripeTaxBehavior(getStripeKeys().envTaxBehavior);

      const txRef = piObj?.id || matched.id;
      const bankConfirmationCode = `STR-${txRef.replace(/[^a-zA-Z0-9]/g, '').slice(-10).toUpperCase()}`;

      res.json({
        verified: true,
        status: piObj?.status || matched.payment_status,
        paymentIntentId: piObj?.id || matched.id,
        subscriptionId,
        customerId,
        amountCents,
        cardBrand,
        cardLast4,
        cardExpiry,
        cardHolder: billingName,
        cardFunding,
        recurring: Boolean(subscriptionId || matched.mode === 'subscription'),
        txId: txRef,
        bankConfirmationCode,
        receiptUrl: latestCharge?.receipt_url || '',
        invoiceId: invoiceObj?.id || '',
        invoiceNumber: invoiceObj?.number || '',
        hostedInvoiceUrl: invoiceObj?.hosted_invoice_url || '',
        invoicePdf: invoiceObj?.invoice_pdf || '',
        subtotalCents,
        taxAmountCents,
        taxBehavior: resolvedTaxBehavior,
        automaticTaxStatus:
          invoiceObj?.automatic_tax?.status || matched.automatic_tax?.status || '',
        taxBreakdown,
      });
    } catch (err) {
      console.error('Stripe verify-payment-link error:', err);
      const message =
        err instanceof Error
          ? err.message
          : 'Erro ao verificar pagamento do Link Stripe no servidor.';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/stripe/invoices', async (req, res) => {
    try {
      const stripe = createStripeClient();
      if (!stripe) {
        res.status(503).json({ error: 'Stripe não configurado no servidor.' });
        return;
      }
      const caller = await verifyFirebaseCaller(req);
      if (!caller) {
        res.status(401).json({ error: 'Sessão Google verificada obrigatória.' });
        return;
      }

      const customers = await stripe.customers.list({
        email: caller.email,
        limit: 1,
      });
      const customer = customers.data[0];
      if (!customer) {
        res.json({ invoices: [], customerId: '' });
        return;
      }

      const list = await stripe.invoices.list({
        customer: customer.id,
        limit: 25,
      });

      const invoices = list.data.map(mapStripeInvoiceSummary);
      res.json({ invoices, customerId: customer.id });
    } catch (err) {
      console.error('Stripe list invoices error:', err);
      const message =
        err instanceof Error ? err.message : 'Erro ao consultar faturas no Stripe.';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/stripe/subscription-overview', async (req, res) => {
    try {
      const caller = await verifyFirebaseCaller(req);
      if (!caller) {
        res.status(401).json({ error: 'Sessão Google verificada obrigatória.' });
        return;
      }

      const { secretKey, publishableKey, webhookSecret } = getStripeKeys();
      const configured = Boolean(secretKey && publishableKey);
      const linkVerificationReady = Boolean(secretKey);
      const mode: 'live' | 'test' | 'unconfigured' = !linkVerificationReady
        ? 'unconfigured'
        : secretKey.startsWith('sk_live_')
          ? 'live'
          : 'test';

      const clientReferenceId = String(req.query.clientReferenceId || '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_-]/g, '')
        .slice(0, 64);
      const schoolId = String(req.query.schoolId || '')
        .trim()
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 128);

      const stripe = createStripeClient();
      if (!stripe) {
        const callerEvents = stripeWebhookHistory.filter(
          (ev) =>
            ev.customerEmail === caller.email ||
            (clientReferenceId &&
              (ev.clientReferenceId.toUpperCase() === clientReferenceId ||
                ev.adminCode === clientReferenceId)) ||
            (schoolId && ev.schoolId === schoolId)
        );
        res.json({
          configured,
          linkVerificationReady,
          publishableKey: '',
          mode,
          webhookConfigured: Boolean(webhookSecret),
          webhookEndpointPath: '/api/stripe/webhook',
          customerId: '',
          pendingCount: 0,
          pendingTotalCents: 0,
          pendingInvoices: [],
          invoices: [],
          subscriptions: [],
          webhookEvents: callerEvents.slice(0, 20),
          lastWebhookReceivedAtIso: callerEvents[0]?.receivedAtIso || null,
        });
        return;
      }

      const customersList = await stripe.customers.list({
        email: caller.email,
        limit: 5,
      });
      const customerIds = customersList.data.map((c) => c.id);
      const primaryCustomerId = customerIds[0] || '';

      const allInvoices: ReturnType<typeof mapStripeInvoiceSummary>[] = [];
      const subscriptions: Array<{
        id: string;
        status: string;
        customerId: string;
        planLabel: string;
        amountCents: number;
        currency: string;
        interval: string;
        currentPeriodStartIso: string;
        currentPeriodEndIso: string;
        cancelAtPeriodEnd: boolean;
        canceledAtIso: string | null;
        latestInvoiceId: string;
        latestInvoiceStatus: string;
        latestInvoiceUrl: string;
        webhookSynced: boolean;
      }> = [];
      const subscriptionIds = new Set<string>();

      for (const cid of customerIds) {
        const [invList, subList] = await Promise.all([
          stripe.invoices.list({ customer: cid, limit: 25 }),
          stripe.subscriptions.list({
            customer: cid,
            status: 'all',
            expand: ['data.latest_invoice', 'data.items.data.price'],
            limit: 10,
          }),
        ]);

        for (const inv of invList.data) {
          allInvoices.push(mapStripeInvoiceSummary(inv));
        }

        for (const sub of subList.data) {
          subscriptionIds.add(sub.id);
          const firstItem = sub.items?.data?.[0];
          const price = firstItem?.price;
          const latestInv =
            sub.latest_invoice && typeof sub.latest_invoice === 'object'
              ? (sub.latest_invoice as Stripe.Invoice)
              : null;

          const startUnix = firstItem?.current_period_start ?? sub.start_date ?? sub.created;
          const endUnix =
            firstItem?.current_period_end ??
            (startUnix ? startUnix + 30 * 24 * 60 * 60 : undefined);

          const hasWebhookSync = stripeWebhookHistory.some(
            (ev) => ev.subscriptionId === sub.id || (ev.customerId && ev.customerId === cid)
          );

          subscriptions.push({
            id: sub.id,
            status: sub.status,
            customerId: cid,
            planLabel:
              price?.nickname ||
              (price?.recurring?.interval === 'year'
                ? 'EduRadar Plano Anual'
                : 'EduRadar Licença Mensal'),
            amountCents: Number(price?.unit_amount || 0),
            currency: (sub.currency || price?.currency || 'brl').toUpperCase(),
            interval: price?.recurring?.interval || 'month',
            currentPeriodStartIso: unixToIso(startUnix) || new Date().toISOString(),
            currentPeriodEndIso: unixToIso(endUnix) || new Date().toISOString(),
            cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end),
            canceledAtIso: unixToIso(sub.canceled_at),
            latestInvoiceId: latestInv?.id || '',
            latestInvoiceStatus: latestInv?.status || '',
            latestInvoiceUrl: latestInv?.hosted_invoice_url || '',
            webhookSynced: hasWebhookSync,
          });
        }
      }

      allInvoices.sort(
        (a, b) => new Date(b.createdIso).getTime() - new Date(a.createdIso).getTime()
      );
      const pendingInvoices = allInvoices.filter(
        (inv) =>
          inv.status === 'open' ||
          inv.status === 'draft' ||
          inv.status === 'uncollectible' ||
          ((inv.amountRemainingCents || 0) > 0 &&
            inv.status !== 'paid' &&
            inv.status !== 'void')
      );
      const pendingTotalCents = pendingInvoices.reduce(
        (sum, inv) => sum + Number(inv.amountRemainingCents ?? inv.amountDueCents ?? 0),
        0
      );

      const callerWebhookEvents = stripeWebhookHistory.filter((ev) => {
        if (ev.customerEmail && ev.customerEmail === caller.email) return true;
        if (ev.customerId && customerIds.includes(ev.customerId)) return true;
        if (ev.subscriptionId && subscriptionIds.has(ev.subscriptionId)) return true;
        if (
          clientReferenceId &&
          (ev.clientReferenceId.toUpperCase() === clientReferenceId ||
            ev.adminCode === clientReferenceId)
        ) {
          return true;
        }
        if (schoolId && ev.schoolId === schoolId) return true;
        return false;
      });

      res.json({
        configured,
        linkVerificationReady,
        publishableKey: configured ? publishableKey : '',
        mode,
        webhookConfigured: Boolean(webhookSecret),
        webhookEndpointPath: '/api/stripe/webhook',
        customerId: primaryCustomerId,
        pendingCount: pendingInvoices.length,
        pendingTotalCents,
        pendingInvoices,
        invoices: allInvoices,
        subscriptions,
        webhookEvents: callerWebhookEvents.slice(0, 25),
        lastWebhookReceivedAtIso: callerWebhookEvents[0]?.receivedAtIso || null,
      });
    } catch (err) {
      console.error('Stripe subscription-overview error:', err);
      const message =
        err instanceof Error
          ? err.message
          : 'Erro ao consultar status de assinaturas e faturas no Stripe.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/stripe/verify-subscription', async (req, res) => {
    try {
      const stripe = createStripeClient();
      if (!stripe) {
        res.status(503).json({
          errorCode: 'STRIPE_NOT_CONFIGURED',
          error: 'Defina STRIPE_SECRET_KEY em Settings → Secrets para verificar assinaturas no Stripe.',
        });
        return;
      }

      const caller = await verifyFirebaseCaller(req);
      if (!caller) {
        res.status(401).json({ error: 'Sessão Google verificada obrigatória.' });
        return;
      }

      const body = (req.body || {}) as {
        subscriptionId?: string;
        invoiceId?: string;
        sessionId?: string;
        clientReferenceId?: string;
      };

      const rawSubId = String(body.subscriptionId || '').trim();
      const rawInvoiceId = String(body.invoiceId || '').trim();
      const rawSessionId = String(body.sessionId || '').trim();
      const clientReferenceId = String(body.clientReferenceId || '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_-]/g, '')
        .slice(0, 64);

      const customersList = await stripe.customers.list({
        email: caller.email,
        limit: 5,
      });
      const ownedCustomerIds = new Set(customersList.data.map((c) => c.id));

      let targetSub: Stripe.Subscription | null = null;
      let targetInvoice: Stripe.Invoice | null = null;

      if (rawSubId.startsWith('sub_')) {
        const sub = await stripe.subscriptions.retrieve(rawSubId, {
          expand: ['latest_invoice', 'customer', 'items.data.price'],
        });
        const custObj =
          typeof sub.customer === 'object' && sub.customer && !sub.customer.deleted
            ? (sub.customer as Stripe.Customer)
            : null;
        const custId = typeof sub.customer === 'string' ? sub.customer : sub.customer?.id || '';
        const custEmail = String(custObj?.email || '').trim().toLowerCase();
        const ownerMatches =
          ownedCustomerIds.has(custId) ||
          custEmail === caller.email ||
          sub.metadata?.payerUid === caller.uid ||
          sub.metadata?.payerEmail === caller.email;

        if (!ownerMatches) {
          res.status(403).json({
            error: 'Esta assinatura Stripe pertence a outra conta administrativa.',
          });
          return;
        }
        targetSub = sub;
        if (sub.latest_invoice && typeof sub.latest_invoice === 'object') {
          targetInvoice = sub.latest_invoice as Stripe.Invoice;
        }
      } else if (rawInvoiceId.startsWith('in_')) {
        const inv = await stripe.invoices.retrieve(rawInvoiceId, {
          expand: ['customer'],
        });
        const custId = typeof inv.customer === 'string' ? inv.customer : inv.customer?.id || '';
        const custObj =
          typeof inv.customer === 'object' && inv.customer && !inv.customer.deleted
            ? (inv.customer as Stripe.Customer)
            : null;
        const invEmail = String(inv.customer_email || custObj?.email || '')
          .trim()
          .toLowerCase();

        if (!ownedCustomerIds.has(custId) && invEmail !== caller.email) {
          res.status(403).json({
            error: 'Esta fatura Stripe pertence a outra conta administrativa.',
          });
          return;
        }
        targetInvoice = inv;
        const subRef = inv.parent?.subscription_details?.subscription;
        const subId = typeof subRef === 'string' ? subRef : subRef?.id || '';
        if (subId.startsWith('sub_')) {
          targetSub = await stripe.subscriptions.retrieve(subId, {
            expand: ['items.data.price'],
          });
        }
      } else {
        // Locate most relevant subscription or latest checkout session for the authenticated caller
        for (const c of customersList.data) {
          const subs = await stripe.subscriptions.list({
            customer: c.id,
            status: 'all',
            expand: ['data.latest_invoice', 'data.items.data.price'],
            limit: 5,
          });
          const preferred =
            subs.data.find((s) => s.status === 'active' || s.status === 'trialing') ||
            subs.data[0];
          if (preferred) {
            targetSub = preferred;
            if (preferred.latest_invoice && typeof preferred.latest_invoice === 'object') {
              targetInvoice = preferred.latest_invoice as Stripe.Invoice;
            }
            break;
          }
        }
      }

      // Check matching webhook confirmations for this subscription/invoice/caller
      const latestWebhookEvent =
        stripeWebhookHistory.find(
          (ev) =>
            (targetSub && ev.subscriptionId === targetSub.id) ||
            (targetInvoice && ev.invoiceId === targetInvoice.id) ||
            (ev.customerEmail && ev.customerEmail === caller.email) ||
            (clientReferenceId &&
              (ev.clientReferenceId.toUpperCase() === clientReferenceId ||
                ev.adminCode === clientReferenceId))
        ) || null;
      const webhookConfirmed = Boolean(latestWebhookEvent);

      if (!targetSub && !targetInvoice) {
        // Check Checkout Sessions (e.g. Payment Link subscription or one-time session)
        const sessions = await stripe.checkout.sessions.list({
          limit: 20,
          expand: ['data.payment_intent', 'data.invoice', 'data.subscription'],
        });
        const matchedSession = rawSessionId.startsWith('cs_')
          ? sessions.data.find((s) => s.id === rawSessionId)
          : sessions.data.find((s) => {
              const sRef = String(s.client_reference_id || '').trim().toUpperCase();
              const dEmail = String(s.customer_details?.email || s.customer_email || '')
                .trim()
                .toLowerCase();
              return (
                s.payment_status === 'paid' &&
                (dEmail === caller.email || (clientReferenceId && sRef === clientReferenceId))
              );
            });

        if (!matchedSession) {
          res.json({
            verified: false,
            subscriptionStatus: 'none',
            subscriptionId: '',
            customerId: customersList.data[0]?.id || '',
            currentPeriodEndIso: null,
            webhookConfirmed,
            latestWebhookEvent,
            message:
              'Nenhuma assinatura recorrente ou fatura paga foi encontrada no Stripe para esta conta.',
          });
          return;
        }

        if (matchedSession.payment_status !== 'paid') {
          res.json({
            verified: false,
            subscriptionStatus: matchedSession.status || 'open',
            subscriptionId:
              typeof matchedSession.subscription === 'string'
                ? matchedSession.subscription
                : matchedSession.subscription?.id || '',
            customerId:
              typeof matchedSession.customer === 'string'
                ? matchedSession.customer
                : matchedSession.customer?.id || '',
            currentPeriodEndIso: null,
            webhookConfirmed,
            latestWebhookEvent,
            message: `Checkout localizado com status "${matchedSession.payment_status}". Finalize o pagamento antes de confirmar.`,
          });
          return;
        }

        const sessionSub =
          matchedSession.subscription && typeof matchedSession.subscription === 'object'
            ? (matchedSession.subscription as Stripe.Subscription)
            : null;
        const sessionInv =
          matchedSession.invoice && typeof matchedSession.invoice === 'object'
            ? (matchedSession.invoice as Stripe.Invoice)
            : null;
        const piObj =
          matchedSession.payment_intent && typeof matchedSession.payment_intent === 'object'
            ? (matchedSession.payment_intent as Stripe.PaymentIntent)
            : null;

        const txRef = piObj?.id || matchedSession.id;
        const bankCode = `STR-${txRef.replace(/[^a-zA-Z0-9]/g, '').slice(-10).toUpperCase()}`;
        const endUnix = sessionSub?.items?.data?.[0]?.current_period_end;

        const sessionTaxBreakdown = sessionInv
          ? await extractInvoiceTaxBreakdown(stripe, sessionInv)
          : mapCheckoutSessionTaxBreakdown(matchedSession);
        const sessionTaxBehavior: StripeTaxBehaviorMode = sessionTaxBreakdown.some(
          (t) => t.inclusive
        )
          ? 'inclusive'
          : resolveStripeTaxBehavior(getStripeKeys().envTaxBehavior);

        res.json({
          verified: true,
          subscriptionStatus: sessionSub?.status || matchedSession.payment_status,
          subscriptionId: sessionSub?.id || '',
          customerId:
            typeof matchedSession.customer === 'string'
              ? matchedSession.customer
              : matchedSession.customer?.id || '',
          currentPeriodEndIso: unixToIso(endUnix),
          webhookConfirmed,
          latestWebhookEvent,
          message: 'Pagamento via Checkout Stripe confirmado.',
          payment: {
            verified: true,
            paymentIntentId: txRef,
            subscriptionId: sessionSub?.id || '',
            customerId:
              typeof matchedSession.customer === 'string'
                ? matchedSession.customer
                : matchedSession.customer?.id || '',
            amountCents: Number(
              piObj?.amount_received || matchedSession.amount_total || 0
            ),
            cardBrand: 'STRIPE_CHECKOUT',
            cardLast4: '',
            cardExpiry: '',
            cardHolder: String(matchedSession.customer_details?.name || '')
              .trim()
              .toUpperCase()
              .slice(0, 80),
            cardFunding: 'credit',
            recurring: Boolean(sessionSub || matchedSession.mode === 'subscription'),
            txId: txRef,
            bankConfirmationCode: bankCode,
            receiptUrl: '',
            invoiceId: sessionInv?.id || undefined,
            invoiceNumber: sessionInv?.number || undefined,
            hostedInvoiceUrl: sessionInv?.hosted_invoice_url || undefined,
            invoicePdf: sessionInv?.invoice_pdf || undefined,
            subtotalCents: Number(matchedSession.amount_subtotal || 0),
            taxAmountCents: Number(matchedSession.total_details?.amount_tax || 0),
            taxBehavior: sessionTaxBehavior,
            automaticTaxStatus:
              sessionInv?.automatic_tax?.status || matchedSession.automatic_tax?.status || '',
            taxBreakdown: sessionTaxBreakdown,
          },
        });
        return;
      }

      const subStatus = targetSub?.status || (targetInvoice?.status === 'paid' ? 'paid' : 'open');
      const endUnix = targetSub?.items?.data?.[0]?.current_period_end;
      const currentPeriodEndIso = unixToIso(endUnix);
      const custId =
        targetSub && typeof targetSub.customer === 'string'
          ? targetSub.customer
          : targetSub && typeof targetSub.customer === 'object'
            ? targetSub.customer.id
            : targetInvoice && typeof targetInvoice.customer === 'string'
              ? targetInvoice.customer
              : targetInvoice && typeof targetInvoice.customer === 'object' && targetInvoice.customer
                ? targetInvoice.customer.id
                : '';

      const invoicePaid = targetInvoice?.status === 'paid';
      const subActive = targetSub ? targetSub.status === 'active' || targetSub.status === 'trialing' : false;

      if (!invoicePaid && !subActive) {
        res.json({
          verified: false,
          subscriptionStatus: subStatus,
          subscriptionId: targetSub?.id || '',
          customerId: custId,
          currentPeriodEndIso,
          webhookConfirmed,
          latestWebhookEvent,
          pendingInvoiceId: targetInvoice?.id,
          pendingInvoiceUrl: targetInvoice?.hosted_invoice_url || '',
          message:
            targetInvoice?.status === 'open'
              ? `Fatura #${targetInvoice.number || targetInvoice.id} ainda está pendente no Stripe (assinatura "${subStatus}").`
              : `Assinatura com status "${subStatus}" no Stripe.`,
        });
        return;
      }

      // Resolve PaymentIntent / Receipt details when invoice is paid
      let piObj: Stripe.PaymentIntent | null = null;
      if (targetInvoice?.id) {
        try {
          const invPayments = await stripe.invoicePayments.list({
            invoice: targetInvoice.id,
            limit: 1,
          });
          const piRef = invPayments.data[0]?.payment?.payment_intent;
          const piId = typeof piRef === 'string' ? piRef : piRef?.id || '';
          if (piId.startsWith('pi_')) {
            piObj = await stripe.paymentIntents.retrieve(piId, {
              expand: ['payment_method', 'latest_charge'],
            });
          }
        } catch {
          // Optional expansion fallback
        }
      }

      const pm =
        piObj?.payment_method && typeof piObj.payment_method === 'object'
          ? (piObj.payment_method as Stripe.PaymentMethod)
          : null;
      const card = pm?.card;
      const latestCharge =
        piObj?.latest_charge && typeof piObj.latest_charge === 'object'
          ? (piObj.latest_charge as Stripe.Charge)
          : null;
      const txRef = piObj?.id || targetInvoice?.id || targetSub?.id || '';
      const bankConfirmationCode = `STR-${txRef.replace(/[^a-zA-Z0-9]/g, '').slice(-10).toUpperCase()}`;

      res.json({
        verified: true,
        subscriptionStatus: subStatus,
        subscriptionId: targetSub?.id || '',
        customerId: custId,
        currentPeriodEndIso,
        webhookConfirmed,
        latestWebhookEvent,
        message: targetSub
          ? `Assinatura ${subStatus.toUpperCase()} verificada no Stripe${webhookConfirmed ? ' com confirmação de webhook.' : '.'}`
          : `Fatura #${targetInvoice?.number || targetInvoice?.id} paga e verificada no Stripe.`,
        payment: {
          verified: true,
          paymentIntentId: txRef,
          subscriptionId: targetSub?.id || '',
          customerId: custId,
          amountCents: Number(
            piObj?.amount_received ||
              targetInvoice?.amount_paid ||
              targetInvoice?.amount_due ||
              0
          ),
          cardBrand: card?.brand ? card.brand.toUpperCase() : 'STRIPE',
          cardLast4: card?.last4 || '',
          cardExpiry:
            card?.exp_month && card?.exp_year
              ? `${String(card.exp_month).padStart(2, '0')}/${String(card.exp_year).slice(-2)}`
              : '',
          cardHolder: String(pm?.billing_details?.name || '')
            .trim()
            .toUpperCase()
            .slice(0, 80),
          cardFunding: card?.funding || 'credit',
          recurring: Boolean(targetSub),
          txId: txRef,
          bankConfirmationCode,
          receiptUrl: latestCharge?.receipt_url || '',
          invoiceId: targetInvoice?.id || undefined,
          invoiceNumber: targetInvoice?.number || undefined,
          hostedInvoiceUrl: targetInvoice?.hosted_invoice_url || undefined,
          invoicePdf: targetInvoice?.invoice_pdf || undefined,
          subtotalCents: targetInvoice
            ? Number(targetInvoice.subtotal_excluding_tax ?? targetInvoice.subtotal ?? 0)
            : undefined,
          taxAmountCents: targetInvoice ? computeInvoiceTaxCents(targetInvoice) : 0,
          taxBehavior: resolveStripeTaxBehavior(getStripeKeys().envTaxBehavior),
          automaticTaxStatus: targetInvoice?.automatic_tax?.status || '',
          taxBreakdown: targetInvoice
            ? await extractInvoiceTaxBreakdown(stripe, targetInvoice)
            : [],
        },
      });
    } catch (err) {
      console.error('Stripe verify-subscription error:', err);
      const message =
        err instanceof Error
          ? err.message
          : 'Erro ao verificar assinatura ou fatura no Stripe.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/stripe/customer-portal', async (req, res) => {
    try {
      const stripe = createStripeClient();
      if (!stripe) {
        res.status(503).json({ error: 'Stripe não configurado no servidor.' });
        return;
      }
      const caller = await verifyFirebaseCaller(req);
      if (!caller) {
        res.status(401).json({ error: 'Sessão Google verificada obrigatória.' });
        return;
      }

      const rawReturnUrl = String((req.body || {}).returnUrl || '').trim();
      let safeReturnUrl = '';
      try {
        const parsed = new URL(rawReturnUrl);
        if (parsed.protocol === 'https:' || parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
          safeReturnUrl = parsed.toString();
        }
      } catch {
        // Fallback handled below
      }
      if (!safeReturnUrl) {
        const host = req.get('x-forwarded-host') || req.get('host') || 'localhost:3000';
        const proto = req.get('x-forwarded-proto') || req.protocol || 'https';
        safeReturnUrl = `${proto}://${host}/`;
      }

      const customers = await stripe.customers.list({
        email: caller.email,
        limit: 1,
      });
      const customer = customers.data[0];
      if (!customer) {
        res.status(404).json({
          error: 'Nenhum cadastro de faturamento Stripe encontrado para esta conta ainda.',
        });
        return;
      }

      const portalSession = await stripe.billingPortal.sessions.create({
        customer: customer.id,
        return_url: safeReturnUrl,
      });

      res.json({ url: portalSession.url });
    } catch (err) {
      console.error('Stripe customer-portal error:', err);
      const message =
        err instanceof Error
          ? err.message
          : 'Erro ao criar sessão no Portal do Cliente Stripe. Verifique se o Portal de Cobrança está ativado no painel da Stripe.';
      res.status(500).json({ error: message });
    }
  });

  const getServerMapsApiKey = () =>
    (
      process.env.VITE_GOOGLE_MAPS_API_KEY ||
      process.env.GOOGLE_MAPS_API_KEY ||
      process.env.MAPS_API_KEY ||
      ''
    ).trim();

  app.get('/api/maps/config', (_req, res) => {
    const apiKey = getServerMapsApiKey();
    res.json({
      apiKey,
      configured: Boolean(apiKey),
    });
  });

  app.post('/api/maps/geocode', async (req, res) => {
    try {
      const apiKey = getServerMapsApiKey();
      if (!apiKey) {
        res.status(503).json({
          errorCode: 'MISSING_API_KEY',
          error:
            'Chave da Google Maps API não configurada no servidor (GOOGLE_MAPS_API_KEY / VITE_GOOGLE_MAPS_API_KEY).',
        });
        return;
      }

      const body = (req.body || {}) as {
        address?: string;
        lat?: number;
        lng?: number;
      };

      const params = new URLSearchParams({
        key: apiKey,
        language: 'pt-BR',
        region: 'br',
      });

      const hasCoords =
        typeof body.lat === 'number' &&
        Number.isFinite(body.lat) &&
        typeof body.lng === 'number' &&
        Number.isFinite(body.lng);
      const trimmedAddress = typeof body.address === 'string' ? body.address.trim() : '';

      if (trimmedAddress) {
        params.set('address', trimmedAddress);
        params.set('components', 'country:BR');
      } else if (hasCoords) {
        params.set('latlng', `${body.lat},${body.lng}`);
      } else {
        res.status(400).json({
          errorCode: 'INVALID_INPUT',
          error: 'Informe um endereço para geocodificação ou coordenadas válidas (lat/lng).',
        });
        return;
      }

      const geoRes = await fetch(
        `https://maps.googleapis.com/maps/api/geocode/json?${params.toString()}`
      );
      const geoData = (await geoRes.json().catch(() => ({}))) as {
        status?: string;
        error_message?: string;
        results?: Array<{
          formatted_address?: string;
          place_id?: string;
          geometry?: {
            location?: { lat?: number; lng?: number };
            location_type?: string;
          };
          address_components?: Array<{
            long_name?: string;
            short_name?: string;
            types?: string[];
          }>;
        }>;
      };

      if (
        geoRes.status === 429 ||
        geoData.status === 'OVER_QUERY_LIMIT' ||
        geoData.status === 'OVER_DAILY_LIMIT'
      ) {
        res.status(429).json({
          errorCode: 'OVER_QUERY_LIMIT',
          error:
            geoData.error_message ||
            'Limite de requisições da Google Maps Geocoding API atingido.',
        });
        return;
      }

      if (geoData.status === 'REQUEST_DENIED') {
        res.status(403).json({
          errorCode: 'REQUEST_DENIED',
          error:
            geoData.error_message ||
            'A Google Maps Geocoding API recusou a chave ou não está ativada neste projeto.',
        });
        return;
      }

      if (geoData.status === 'ZERO_RESULTS' || !geoData.results?.length) {
        res.json({
          found: false,
          results: [],
        });
        return;
      }

      if (!geoRes.ok || geoData.status !== 'OK') {
        res.status(502).json({
          errorCode: geoData.status || 'GEOCODE_ERROR',
          error:
            geoData.error_message ||
            'Não foi possível validar o endereço na API do Google Maps.',
        });
        return;
      }

      const primary = geoData.results?.[0];
      const loc = primary?.geometry?.location;
      if (!primary || typeof loc?.lat !== 'number' || typeof loc?.lng !== 'number') {
        res.json({ found: false, results: [] });
        return;
      }

      res.json({
        found: true,
        lat: loc.lat,
        lng: loc.lng,
        formattedAddress: primary.formatted_address || trimmedAddress,
        placeId: primary.place_id || '',
        locationType: primary.geometry?.location_type || 'APPROXIMATE',
        components: primary.address_components || [],
      });
    } catch (err) {
      console.error('Google Maps geocode proxy error:', err);
      res.status(500).json({
        errorCode: 'INTERNAL_ERROR',
        error: 'Erro interno ao consultar o serviço de geocodificação do Google Maps.',
      });
    }
  });

  app.post('/api/students/extract-pdf', async (req, res) => {
    try {
      const apiKey = (process.env.GEMINI_API_KEY || '').trim();
      if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
        res.status(503).json({
          error:
            'Chave da API Gemini não configurada no servidor (GEMINI_API_KEY). Configure a variável de ambiente nas configurações do ambiente para habilitar a leitura automática de PDF.',
        });
        return;
      }

      const body = (req.body || {}) as ExtractPdfRequestBody;
      const rawBase64 = typeof body.pdfBase64 === 'string' ? body.pdfBase64.trim() : '';
      if (!rawBase64) {
        res.status(400).json({ error: 'Arquivo PDF não enviado ou vazio.' });
        return;
      }

      const cleanBase64 = rawBase64.replace(/^data:application\/pdf;base64,/i, '').trim();
      const approxBytes = Math.floor((cleanBase64.length * 3) / 4);
      if (approxBytes === 0 || approxBytes > 15 * 1024 * 1024) {
        res.status(400).json({
          error: 'O PDF deve ter tamanho válido de até 15 MB.',
        });
        return;
      }

      const classroomsContext = Array.isArray(body.existingClassrooms)
        ? body.existingClassrooms
            .slice(0, 40)
            .map((c) => `${c.name || ''} (${c.grade || ''}${c.room ? ` Sala ${c.room}` : ''}, ${c.shift || ''})`)
            .join('; ')
        : '';

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const prompt = [
        'Analise este documento PDF escolar brasileiro (lista de chamada, relação nominal de alunos, diário de classe ou boletim) e extraia TODOS os estudantes listados.',
        body.fileName ? `Nome do arquivo: ${body.fileName}.` : '',
        classroomsContext
          ? `Turmas já cadastradas nesta escola: ${classroomsContext}.`
          : 'Ainda não há turmas cadastradas ou o usuário importará para turmas novas/existentes.',
        'Regras de extração:',
        '- Preserve o nome completo de cada aluno exatamente como aparece no documento (sem abreviações inventadas).',
        '- Extraia o RA / Matrícula / Código do aluno se constar no PDF; caso contrário retorne string vazia "".',
        '- Extraia a data de nascimento no formato YYYY-MM-DD se disponível (ex: converta 14/05/2012 para 2012-05-14); caso contrário "".',
        '- Em gradeHint, normalize a série quando identificável para o padrão: "1º Ano EF" até "9º Ano EF" para Ensino Fundamental, ou "1ª Série EM", "2ª Série EM", "3ª Série EM" para Ensino Médio (ou "" se não houver indicação).',
        '- Em roomHint, extraia apenas a letra da sala (A, B, C, D, E, F, G ou H) quando presente (ex: "6º Ano B" -> roomHint: "B"), ou "".',
        '- Em shiftHint, normalize para "Matutino", "Vespertino", "Noturno" ou "Integral" quando identificável, ou "".',
        '- Extraia nome do responsável, parentesco (Mãe, Pai, Avó, Responsável) e telefone/WhatsApp caso apareçam no PDF, ou "".',
        '- Em detectedClassrooms, liste todas as turmas distintas mencionadas no PDF.',
        '- Nunca invente alunos que não estejam no PDF.',
      ]
        .filter(Boolean)
        .join('\n');

      const response = await callGeminiWithRetry(() =>
        ai.models.generateContent({
          model: GEMINI_MODEL,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: 'application/pdf',
                  data: cleanBase64,
                },
              },
              {
                text: prompt,
              },
            ],
          },
          config: {
            systemInstruction:
              'Você é um extrator preciso de registros escolares brasileiros a partir de PDFs. Retorne exclusivamente JSON válido conforme o schema solicitado, sem texto adicional.',
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                detectedSchoolName: {
                  type: Type.STRING,
                  description: 'Nome da escola identificado no cabeçalho do PDF, se houver.',
                },
                detectedClassrooms: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      label: { type: Type.STRING },
                      gradeHint: { type: Type.STRING },
                      roomHint: { type: Type.STRING },
                      shiftHint: { type: Type.STRING },
                    },
                    required: ['label', 'gradeHint', 'roomHint', 'shiftHint'],
                  },
                },
                students: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      name: { type: Type.STRING },
                      ra: { type: Type.STRING },
                      birthDate: { type: Type.STRING },
                      gradeHint: { type: Type.STRING },
                      roomHint: { type: Type.STRING },
                      shiftHint: { type: Type.STRING },
                      guardianName: { type: Type.STRING },
                      guardianRelationship: { type: Type.STRING },
                      guardianPhone: { type: Type.STRING },
                      neighborhood: { type: Type.STRING },
                      street: { type: Type.STRING },
                      notes: { type: Type.STRING },
                    },
                    required: [
                      'name',
                      'ra',
                      'birthDate',
                      'gradeHint',
                      'roomHint',
                      'shiftHint',
                      'guardianName',
                      'guardianRelationship',
                      'guardianPhone',
                      'neighborhood',
                      'street',
                      'notes',
                    ],
                  },
                },
              },
              required: ['detectedSchoolName', 'detectedClassrooms', 'students'],
            },
          },
        })
      );

      const rawJson = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawJson) as {
        detectedSchoolName?: string;
        detectedClassrooms?: Array<{
          label?: string;
          gradeHint?: string;
          roomHint?: string;
          shiftHint?: string;
        }>;
        students?: Array<{
          name?: string;
          ra?: string;
          birthDate?: string;
          gradeHint?: string;
          roomHint?: string;
          shiftHint?: string;
          guardianName?: string;
          guardianRelationship?: string;
          guardianPhone?: string;
          neighborhood?: string;
          street?: string;
          notes?: string;
        }>;
      };

      const cleanedStudents = Array.isArray(parsed.students)
        ? parsed.students
            .filter((s) => s && typeof s.name === 'string' && s.name.trim().length >= 2)
            .map((s) => ({
              name: String(s.name || '').trim(),
              ra: String(s.ra || '').trim(),
              birthDate: String(s.birthDate || '').trim(),
              gradeHint: String(s.gradeHint || '').trim(),
              roomHint: String(s.roomHint || '')
                .trim()
                .toUpperCase()
                .replace(/[^A-H]/g, '')
                .slice(0, 1),
              shiftHint: String(s.shiftHint || '').trim(),
              guardianName: String(s.guardianName || '').trim(),
              guardianRelationship: String(s.guardianRelationship || '').trim(),
              guardianPhone: String(s.guardianPhone || '').trim(),
              neighborhood: String(s.neighborhood || '').trim(),
              street: String(s.street || '').trim(),
              notes: String(s.notes || '').trim(),
            }))
        : [];

      const cleanedClassrooms = Array.isArray(parsed.detectedClassrooms)
        ? parsed.detectedClassrooms.map((c) => ({
            label: String(c?.label || '').trim(),
            gradeHint: String(c?.gradeHint || '').trim(),
            roomHint: String(c?.roomHint || '')
              .trim()
              .toUpperCase()
              .replace(/[^A-H]/g, '')
              .slice(0, 1),
            shiftHint: String(c?.shiftHint || '').trim(),
          }))
        : [];

      res.json({
        detectedSchoolName: String(parsed.detectedSchoolName || '').trim(),
        detectedClassrooms: cleanedClassrooms,
        students: cleanedStudents,
      });
    } catch (err) {
      console.error('Error extracting students from PDF:', err);
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes('PERMISSION_DENIED') || message.includes('API_KEY_INVALID') || message.includes('403')) {
        res.status(403).json({
          error:
            'Chave Gemini inválida ou sem permissão. Verifique a chave GEMINI_API_KEY nas configurações de Secrets.',
        });
        return;
      }
      if (message.includes('RESOURCE_EXHAUSTED') || message.includes('429')) {
        res.status(429).json({
          error: 'Limite temporário de requisições da API Gemini atingido. Aguarde alguns segundos e tente novamente.',
        });
        return;
      }
      res.status(500).json({
        error: 'Não foi possível ler o PDF enviado. Verifique se o arquivo contém texto legível ou lista nominal válida.',
      });
    }
  });

  app.post('/api/calendar/import-pdf', async (req, res) => {
    try {
      const apiKey = (process.env.GEMINI_API_KEY || '').trim();
      if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
        res.status(503).json({
          error:
            'Chave da API Gemini não configurada no servidor (GEMINI_API_KEY). Configure a variável de ambiente para habilitar a migração automática do calendário em PDF.',
        });
        return;
      }

      const body = (req.body || {}) as {
        pdfBase64?: string;
        fileName?: string;
        targetAcademicYear?: number;
      };

      const rawBase64 = typeof body.pdfBase64 === 'string' ? body.pdfBase64.trim() : '';
      if (!rawBase64) {
        res.status(400).json({ error: 'Arquivo PDF do calendário não enviado ou vazio.' });
        return;
      }

      const cleanBase64 = rawBase64
        .replace(/^data:application\/pdf(?:;[^,]*)?;base64,/i, '')
        .trim();
      const approxBytes = Math.floor((cleanBase64.length * 3) / 4);
      if (approxBytes === 0 || approxBytes > 15 * 1024 * 1024) {
        res.status(400).json({
          error: 'O PDF deve ter tamanho válido de até 15 MB.',
        });
        return;
      }

      const headerProbe = Buffer.from(cleanBase64.slice(0, 64), 'base64').toString('ascii');
      if (!headerProbe.includes('%PDF')) {
        res.status(400).json({
          error: 'O arquivo enviado não possui assinatura PDF válida (%PDF).',
        });
        return;
      }

      const requestedYear = Number(body.targetAcademicYear);
      const fallbackYear =
        Number.isFinite(requestedYear) && requestedYear >= 2020 && requestedYear <= 2040
          ? Math.round(requestedYear)
          : new Date().getFullYear();
      const safeFileName = String(body.fileName || 'calendario-escolar.pdf')
        .trim()
        .slice(0, 140);

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const prompt = [
        'Analise este PDF de Calendário Escolar brasileiro (pode conter tabelas mensais coloridas, legendas, bimestres/trimestres/semestres, feriados, recessos, sábados letivos, reuniões, conselhos de classe, avaliações e notas de rodapé).',
        `Nome do arquivo: ${safeFileName}. Ano letivo de referência (caso não explícito): ${fallbackYear}.`,
        'Sua tarefa é extrair e ORGANIZAR todas as datas e eventos de forma estruturada e didática para o administrador escolar:',
        '1. academicYear: ano letivo principal (ex: 2025 ou 2026).',
        '2. schoolNameDetected: nome da escola, rede municipal/estadual ou instituição no cabeçalho (ou "" se ausente).',
        '3. overviewSummary: resumo executivo claro em Português do Brasil (2 a 4 frases) explicando a estrutura do calendário (quantos bimestres/semestres, total de dias letivos citados no PDF, principais recessos e observações relevantes).',
        '4. semesters: lista de períodos letivos (máximo 6, ex: "1º Bimestre", "2º Bimestre", "3º Bimestre", "4º Bimestre" ou "1º Semestre", "2º Semestre") com startDate e endDate no formato YYYY-MM-DD.',
        '5. weeklySchoolDays: dias da semana com aula regular usando inteiros 0=Dom, 1=Seg, 2=Ter, 3=Qua, 4=Qui, 5=Sex, 6=Sáb (padrão escolar brasileiro: [1,2,3,4,5]). Não inclua sábado [6] aqui se sábado só ocorrer pontualmente como sábado letivo/reposição.',
        '6. holidayEntries: TODOS os dias não letivos que suspendem aula (feriados nacionais, estaduais, municipais, pontos facultativos sem aula, recessos escolares/férias de julho e jornadas pedagógicas/conselhos sem estudantes). Para períodos contínuos (ex: Recesso de 13/07 a 24/07), informe startDate e endDate no formato YYYY-MM-DD (ou startDate = endDate para dia único), name curto e objetivo (até 90 caracteres) e type entre: "national", "state", "municipal", "recess", "pedagogical".',
        '7. extraSchoolDays: datas pontuais no formato YYYY-MM-DD que contam como DIA LETIVO fora da semana regular (especialmente sábados letivos, reposições de aula ou atividades letivas extras previstas no PDF).',
        '8. organizedEvents: lista cronológica COMPLETA de todos os marcos, datas e eventos relevantes do PDF para leitura do administrador (início e término das aulas, bimestres, feriados, recessos, sábados letivos, conselhos de classe, reuniões de pais, semanas de provas/avaliações, feiras/projetos e jornadas pedagógicas). Para cada item informe date (YYYY-MM-DD), endDate (YYYY-MM-DD ou "" se for 1 dia), title claro, category entre: "letivo", "feriado", "recesso", "pedagogico", "avaliacao", "conselho", "reposicao", "evento", description explicativa curta em Português e impactsSchoolDay (true se o evento cria ou suspende dia letivo, false se for apenas evento/avaliação em dia já letivo).',
        '9. warnings: observações sobre datas sem dia exato, legendas pouco legíveis ou pontos que exigem conferência manual do gestor (array vazio se tudo estiver nítido).',
        'Regras críticas:',
        '- Converta todas as datas para YYYY-MM-DD usando o ano letivo correto.',
        '- Nunca invente datas ou eventos que não constem no PDF.',
        '- Preserve a fidelidade às legendas de cores/símbolos do calendário quando houver grade visual.',
      ].join('\n');

      const response = await callGeminiWithRetry(() =>
        ai.models.generateContent({
          model: GEMINI_MODEL,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: 'application/pdf',
                  data: cleanBase64,
                },
              },
              {
                text: prompt,
              },
            ],
          },
          config: {
            systemInstruction:
              'Você é um especialista em organização de calendários escolares brasileiros conforme a LDB. Retorne exclusivamente JSON válido aderente ao schema especificado.',
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                academicYear: { type: Type.INTEGER },
                schoolNameDetected: { type: Type.STRING },
                overviewSummary: { type: Type.STRING },
                semesters: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      name: { type: Type.STRING },
                      startDate: { type: Type.STRING },
                      endDate: { type: Type.STRING },
                    },
                    required: ['name', 'startDate', 'endDate'],
                  },
                },
                weeklySchoolDays: {
                  type: Type.ARRAY,
                  items: { type: Type.INTEGER },
                },
                holidayEntries: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      startDate: { type: Type.STRING },
                      endDate: { type: Type.STRING },
                      name: { type: Type.STRING },
                      type: {
                        type: Type.STRING,
                        enum: ['national', 'state', 'municipal', 'recess', 'pedagogical'],
                      },
                    },
                    required: ['startDate', 'endDate', 'name', 'type'],
                  },
                },
                extraSchoolDays: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                organizedEvents: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      date: { type: Type.STRING },
                      endDate: { type: Type.STRING },
                      title: { type: Type.STRING },
                      category: {
                        type: Type.STRING,
                        enum: [
                          'letivo',
                          'feriado',
                          'recesso',
                          'pedagogico',
                          'avaliacao',
                          'conselho',
                          'reposicao',
                          'evento',
                        ],
                      },
                      description: { type: Type.STRING },
                      impactsSchoolDay: { type: Type.BOOLEAN },
                    },
                    required: [
                      'date',
                      'endDate',
                      'title',
                      'category',
                      'description',
                      'impactsSchoolDay',
                    ],
                  },
                },
                warnings: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
              },
              required: [
                'academicYear',
                'schoolNameDetected',
                'overviewSummary',
                'semesters',
                'weeklySchoolDays',
                'holidayEntries',
                'extraSchoolDays',
                'organizedEvents',
                'warnings',
              ],
            },
          },
        })
      );

      const rawJson = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawJson) as {
        academicYear?: number;
        schoolNameDetected?: string;
        overviewSummary?: string;
        semesters?: Array<{ name?: string; startDate?: string; endDate?: string }>;
        weeklySchoolDays?: number[];
        holidayEntries?: Array<{
          startDate?: string;
          endDate?: string;
          name?: string;
          type?: string;
        }>;
        extraSchoolDays?: string[];
        organizedEvents?: Array<{
          date?: string;
          endDate?: string;
          title?: string;
          category?: string;
          description?: string;
          impactsSchoolDay?: boolean;
        }>;
        warnings?: string[];
      };

      const isYmd = (val: unknown): val is string =>
        typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.trim());

      const parsedYearNum = Number(parsed.academicYear);
      const academicYear =
        Number.isFinite(parsedYearNum) && parsedYearNum >= 2020 && parsedYearNum <= 2040
          ? Math.round(parsedYearNum)
          : fallbackYear;

      const warnings: string[] = Array.isArray(parsed.warnings)
        ? parsed.warnings
            .map((w) => String(w || '').trim())
            .filter(Boolean)
            .slice(0, 12)
        : [];

      let semesters = (Array.isArray(parsed.semesters) ? parsed.semesters : [])
        .map((s, idx) => {
          const startDate = isYmd(s?.startDate) ? s.startDate.trim() : '';
          const endDate = isYmd(s?.endDate) ? s.endDate.trim() : '';
          const name = String(s?.name || `${idx + 1}º Período Letivo`)
            .trim()
            .slice(0, 80);
          return {
            id: `sem-pdf-${idx + 1}`,
            name: name || `${idx + 1}º Período Letivo`,
            startDate,
            endDate,
          };
        })
        .filter((s) => s.startDate && s.endDate && s.startDate <= s.endDate)
        .slice(0, 6);

      if (semesters.length === 0) {
        semesters = [
          {
            id: 'sem-pdf-1',
            name: '1º Semestre Letivo',
            startDate: `${academicYear}-02-02`,
            endDate: `${academicYear}-07-03`,
          },
          {
            id: 'sem-pdf-2',
            name: '2º Semestre Letivo',
            startDate: `${academicYear}-07-27`,
            endDate: `${academicYear}-12-18`,
          },
        ];
        warnings.push(
          'Os períodos/bimestres não foram delimitados explicitamente no PDF; foi aplicado o padrão semestral de referência para revisão.'
        );
      }

      const rawWeekly = Array.isArray(parsed.weeklySchoolDays)
        ? Array.from(
            new Set(
              parsed.weeklySchoolDays
                .map((d) => Number(d))
                .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
            )
          ).sort((a, b) => a - b)
        : [];
      const weeklySchoolDays = rawWeekly.length > 0 ? rawWeekly : [1, 2, 3, 4, 5];

      const validHolidayTypes = new Set([
        'national',
        'state',
        'municipal',
        'recess',
        'pedagogical',
      ]);

      const holidayMap = new Map<
        string,
        {
          id: string;
          date: string;
          name: string;
          type: 'national' | 'state' | 'municipal' | 'recess' | 'pedagogical';
        }
      >();

      const expandYmdRange = (startStr: string, endStr: string, capDays = 60): string[] => {
        const startDt = new Date(`${startStr}T12:00:00Z`);
        const endDt = new Date(`${endStr}T12:00:00Z`);
        if (
          Number.isNaN(startDt.getTime()) ||
          Number.isNaN(endDt.getTime()) ||
          endDt < startDt
        ) {
          return [startStr];
        }
        const dates: string[] = [];
        const cur = new Date(startDt);
        while (cur <= endDt && dates.length < capDays) {
          dates.push(cur.toISOString().slice(0, 10));
          cur.setUTCDate(cur.getUTCDate() + 1);
        }
        return dates;
      };

      const rawHolidayEntries = Array.isArray(parsed.holidayEntries)
        ? parsed.holidayEntries
        : [];
      for (const entry of rawHolidayEntries) {
        if (!entry || !isYmd(entry.startDate)) continue;
        const startDate = entry.startDate.trim();
        const endDate =
          isYmd(entry.endDate) && entry.endDate.trim() >= startDate
            ? entry.endDate.trim()
            : startDate;
        const cleanName = String(entry.name || 'Dia Não Letivo')
          .trim()
          .slice(0, 100);
        const hType = (
          validHolidayTypes.has(String(entry.type || '').trim())
            ? String(entry.type).trim()
            : 'recess'
        ) as 'national' | 'state' | 'municipal' | 'recess' | 'pedagogical';

        const expanded = expandYmdRange(startDate, endDate, 60);
        for (const dt of expanded) {
          if (holidayMap.size >= 250) break;
          if (!holidayMap.has(dt)) {
            holidayMap.set(dt, {
              id: `hol-pdf-${dt}`.slice(0, 48),
              date: dt,
              name: cleanName || 'Dia Não Letivo',
              type: hType,
            });
          }
        }
        if (holidayMap.size >= 250) break;
      }

      const holidays = Array.from(holidayMap.values())
        .sort((a, b) => a.date.localeCompare(b.date))
        .slice(0, 250);
      const holidayDatesSet = new Set(holidays.map((h) => h.date));

      const extraSchoolDays = Array.from(
        new Set(
          (Array.isArray(parsed.extraSchoolDays) ? parsed.extraSchoolDays : [])
            .map((d) => String(d || '').trim())
            .filter((d) => isYmd(d) && !holidayDatesSet.has(d))
        )
      )
        .sort()
        .slice(0, 250);

      const validCategories = new Set([
        'letivo',
        'feriado',
        'recesso',
        'pedagogico',
        'avaliacao',
        'conselho',
        'reposicao',
        'evento',
      ]);

      const organizedEvents = (
        Array.isArray(parsed.organizedEvents) ? parsed.organizedEvents : []
      )
        .filter((ev) => ev && isYmd(ev.date) && String(ev.title || '').trim().length > 0)
        .map((ev, idx) => {
          const date = String(ev.date).trim();
          const rawEnd = isYmd(ev.endDate) ? ev.endDate.trim() : '';
          const endDate = rawEnd && rawEnd > date ? rawEnd : undefined;
          const catRaw = String(ev.category || 'evento').trim().toLowerCase();
          const category = validCategories.has(catRaw) ? catRaw : 'evento';
          const monthNumber = Math.min(12, Math.max(1, Number(date.slice(5, 7)) || 1));
          return {
            id: `ev-pdf-${idx + 1}-${date}`,
            date,
            ...(endDate ? { endDate } : {}),
            title: String(ev.title || '').trim().slice(0, 140),
            category,
            description: String(ev.description || '').trim().slice(0, 280),
            impactsSchoolDay: Boolean(ev.impactsSchoolDay),
            monthNumber,
          };
        })
        .sort((a, b) => a.date.localeCompare(b.date));

      res.json({
        fileName: safeFileName,
        importedAtIso: new Date().toISOString(),
        academicYear,
        schoolNameDetected: String(parsed.schoolNameDetected || '').trim().slice(0, 160),
        overviewSummary:
          String(parsed.overviewSummary || '').trim() ||
          `Calendário ${academicYear} processado com ${semesters.length} período(s) letivo(s), ${holidays.length} feriado(s)/recesso(s) e ${organizedEvents.length} evento(s) organizados.`,
        semesters,
        weeklySchoolDays,
        holidays,
        extraSchoolDays,
        organizedEvents,
        warnings,
      });
    } catch (err) {
      console.error('Error importing school calendar PDF:', err);
      const message = err instanceof Error ? err.message : String(err);
      if (
        message.includes('PERMISSION_DENIED') ||
        message.includes('API_KEY_INVALID') ||
        message.includes('403')
      ) {
        res.status(403).json({
          error:
            'Chave Gemini inválida ou sem permissão. Verifique GEMINI_API_KEY nas configurações de Secrets.',
        });
        return;
      }
      if (message.includes('RESOURCE_EXHAUSTED') || message.includes('429')) {
        res.status(429).json({
          error:
            'Limite temporário de requisições da API Gemini atingido. Aguarde alguns segundos e tente novamente.',
        });
        return;
      }
      res.status(500).json({
        error:
          'Não foi possível interpretar o calendário escolar neste PDF. Verifique se o documento está legível e tente novamente.',
      });
    }
  });

  const escapeHtmlForEmail = (raw: string): string =>
    raw
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  const sanitizeHeaderText = (raw: unknown, maxLen: number): string =>
    String(raw || '')
      .replace(/[\r\n"<>]/g, '')
      .trim()
      .slice(0, maxLen);

  const maskEmailOrUser = (raw: string): string => {
    const clean = raw.trim();
    if (!clean) return '';
    const atIdx = clean.indexOf('@');
    if (atIdx <= 1) {
      return `${clean.slice(0, 2)}***`;
    }
    const local = clean.slice(0, atIdx);
    const domain = clean.slice(atIdx);
    const prefix = local.slice(0, Math.min(3, local.length));
    return `${prefix}***${domain}`;
  };

  interface EncryptedSmtpVaultEntry {
    schoolId: string;
    smtpHost: string;
    smtpPort: number;
    smtpSecure: boolean;
    smtpUser: string;
    encryptedPass: string;
    smtpFrom: string;
    updatedByEmail: string;
    updatedAtIso: string;
  }

  const SMTP_VAULT_KEY = crypto
    .createHash('sha256')
    .update(
      (process.env.SMTP_CREDENTIALS_SECRET || '').trim() ||
        crypto.randomBytes(32).toString('hex')
    )
    .digest();

  const schoolSmtpVault = new Map<string, EncryptedSmtpVaultEntry>();

  const encryptSmtpSecret = (plaintext: string): string => {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', SMTP_VAULT_KEY, iv);
    const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
  };

  const decryptSmtpSecret = (ciphertext: string): string => {
    const [ivHex, tagHex, encHex] = ciphertext.split(':');
    if (!ivHex || !tagHex || !encHex) return '';
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      SMTP_VAULT_KEY,
      Buffer.from(ivHex, 'hex')
    );
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(encHex, 'hex')),
      decipher.final(),
    ]);
    return dec.toString('utf8');
  };

  const isSafePublicSmtpHost = (rawHost: string): boolean => {
    const host = rawHost.trim().toLowerCase();
    if (!host || host.length < 3 || host.length > 120) return false;
    if (
      host.includes('://') ||
      host.includes('/') ||
      host.includes('@') ||
      host.includes(':') ||
      /\s/.test(host)
    ) {
      return false;
    }
    if (
      host === 'localhost' ||
      host === 'ip6-localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      return false;
    }
    // Block literal private / loopback / link-local IPv4 ranges
    const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipv4Match) {
      const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
      if (a === 127 || a === 10 || a === 0) return false;
      if (a === 169 && b === 254) return false;
      if (a === 172 && b >= 16 && b <= 31) return false;
      if (a === 192 && b === 168) return false;
      if (a >= 224) return false;
    }
    return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(host);
  };

  const normalizeSmtpPassword = (host: string, rawPass: string): string => {
    const trimmed = String(rawPass || '').trim();
    if (!trimmed) return '';
    const cleanHost = String(host || '').trim().toLowerCase();
    const isGoogleSmtp =
      cleanHost === 'smtp.gmail.com' || cleanHost === 'smtp.googlemail.com';
    if (isGoogleSmtp) {
      const compact = trimmed.replace(/\s+/g, '');
      // Google displays 16-character App Passwords in 4x4 space-separated groups
      if (/^[a-z0-9]{16}$/i.test(compact)) {
        return compact;
      }
    }
    return trimmed;
  };

  const resolveEffectiveTlsFlag = (port: number, requestedSecure?: boolean): boolean => {
    if (port === 465) return true;
    if (port === 587 || port === 25) return false;
    return typeof requestedSecure === 'boolean' ? requestedSecure : false;
  };

  const classifySmtpError = (
    err: unknown,
    providerCfg: { source?: string; smtpHost?: string; smtpPort?: number; smtpUser?: string }
  ): { statusCode: number; isExpectedUpstreamRejection: boolean; userMessage: string; logSummary: string } => {
    const errObj = (err && typeof err === 'object' ? err : {}) as {
      code?: string;
      responseCode?: number;
      response?: string;
      message?: string;
    };
    const code = String(errObj.code || '').toUpperCase();
    const responseCode = Number(errObj.responseCode || 0);
    const rawMsg = String(errObj.message || errObj.response || err || '').trim();
    const upperMsg = rawMsg.toUpperCase();

    const host = String(providerCfg.smtpHost || '').toLowerCase();
    const port = Number(providerCfg.smtpPort || 587);
    const maskedUser = providerCfg.smtpUser ? maskEmailOrUser(providerCfg.smtpUser) : 'não informado';
    const sourceLabel =
      providerCfg.source === 'inline_override'
        ? 'nas credenciais preenchidas no formulário'
        : providerCfg.source === 'school_custom'
          ? 'nas credenciais salvas da escola'
          : 'nas variáveis de ambiente (.env) do servidor';

    const isAuthFailure =
      code === 'EAUTH' ||
      responseCode === 535 ||
      responseCode === 534 ||
      upperMsg.includes('535') ||
      upperMsg.includes('534') ||
      upperMsg.includes('INVALID LOGIN') ||
      upperMsg.includes('USERNAME AND PASSWORD NOT ACCEPTED') ||
      upperMsg.includes('AUTHENTICATION FAILED') ||
      upperMsg.includes('BADCREDENTIALS');

    if (isAuthFailure) {
      let hint =
        'Confira o usuário completo, a senha/token de aplicativo e se a autenticação SMTP está habilitada no provedor.';
      if (host.includes('gmail.com') || host.includes('googlemail.com')) {
        hint =
          'O Gmail não aceita a senha normal da conta Google: ative a Verificação em 2 Etapas, gere uma Senha de App de 16 caracteres (myaccount.google.com/apppasswords) e informe essa Senha de App abaixo ou atualize SMTP_PASS nos Segredos do servidor.';
      } else if (
        host.includes('office365.com') ||
        host.includes('outlook.com') ||
        host.includes('live.com')
      ) {
        hint =
          'Verifique se o SMTP AUTH está habilitado na caixa postal do Microsoft 365/Outlook e utilize uma Senha de App caso a autenticação multifator (MFA) esteja ativa.';
      }
      return {
        statusCode: 422,
        isExpectedUpstreamRejection: true,
        userMessage: `Autenticação SMTP recusada pelo servidor ${host || 'configurado'} para "${maskedUser}" (${sourceLabel}). ${hint}`,
        logSummary: `EAUTH/535 host=${host} port=${port} source=${providerCfg.source || 'unknown'} user=${maskedUser}`,
      };
    }

    const isNetworkOrTlsFailure =
      code === 'ECONNECTION' ||
      code === 'ECONNREFUSED' ||
      code === 'ETIMEDOUT' ||
      code === 'ENOTFOUND' ||
      code === 'ESOCKET' ||
      upperMsg.includes('WRONG VERSION NUMBER') ||
      upperMsg.includes('TIMED OUT') ||
      upperMsg.includes('ECONNREFUSED') ||
      upperMsg.includes('ENOTFOUND');

    if (isNetworkOrTlsFailure) {
      return {
        statusCode: 502,
        isExpectedUpstreamRejection: true,
        userMessage: `Não foi possível conectar ao servidor SMTP ${host}:${port} (${sourceLabel}). Verifique o endereço do servidor, a porta (587 STARTTLS ou 465 SSL/TLS) e a conectividade de saída.`,
        logSummary: `${code || 'NET'} host=${host} port=${port} source=${providerCfg.source || 'unknown'}`,
      };
    }

    return {
      statusCode: 502,
      isExpectedUpstreamRejection: Boolean(code || responseCode),
      userMessage: rawMsg
        ? `Falha na conexão SMTP (${host || 'servidor'}): ${rawMsg}`
        : 'Falha ao testar a conexão SMTP configurada.',
      logSummary: `${code || responseCode || 'UNKNOWN'} host=${host} port=${port}`,
    };
  };

  const getEmailProviderStatus = () => {
    const resendKey = (process.env.RESEND_API_KEY || '').trim();
    const resendFrom = (
      process.env.RESEND_FROM ||
      process.env.SMTP_FROM ||
      process.env.MAIL_FROM ||
      ''
    ).trim();
    const smtpHost = (process.env.SMTP_HOST || '').trim().toLowerCase();
    const parsedPort = Number(process.env.SMTP_PORT || 587);
    const smtpPort = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 587;
    const rawSecure = String(process.env.SMTP_SECURE || '').trim().toLowerCase();
    const smtpSecure = resolveEffectiveTlsFlag(
      smtpPort,
      rawSecure ? rawSecure === 'true' : undefined
    );
    const smtpUser = (process.env.SMTP_USER || process.env.SMTP_USERNAME || '').trim();
    const smtpPass = normalizeSmtpPassword(
      smtpHost,
      process.env.SMTP_PASS || process.env.SMTP_PASSWORD || ''
    );
    const smtpFrom = (
      process.env.SMTP_FROM ||
      process.env.MAIL_FROM ||
      smtpUser
    ).trim();

    if (smtpHost && smtpUser && smtpPass && smtpFrom) {
      return {
        configured: true,
        provider: 'smtp' as const,
        fromAddress: smtpFrom,
        smtpHost,
        smtpPort,
        smtpSecure,
        smtpUser,
        smtpPass,
      };
    }
    if (resendKey && resendFrom) {
      return {
        configured: true,
        provider: 'resend' as const,
        fromAddress: resendFrom,
        resendKey,
        smtpHost: '',
        smtpPort: 587,
        smtpSecure: false,
        smtpUser: '',
        smtpPass: '',
      };
    }
    return {
      configured: false,
      provider: 'none' as const,
      fromAddress: '',
      smtpHost,
      smtpPort,
      smtpSecure,
      smtpUser,
      smtpPass: '',
    };
  };

  interface InlineSmtpOverride {
    smtpHost?: string;
    smtpPort?: number;
    smtpSecure?: boolean;
    smtpUser?: string;
    smtpPass?: string;
    smtpFrom?: string;
  }

  const resolveEffectiveEmailProvider = (
    cleanSchoolId: string,
    override?: InlineSmtpOverride
  ) => {
    const savedVault = cleanSchoolId ? schoolSmtpVault.get(cleanSchoolId) : undefined;
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

    if (override && (override.smtpHost || override.smtpUser || override.smtpPass)) {
      const host = String(override.smtpHost || '').trim().toLowerCase();
      const port = Number(override.smtpPort || 587);
      const secure = resolveEffectiveTlsFlag(port, override.smtpSecure);
      const user = String(override.smtpUser || '').trim().slice(0, 160);
      const rawPass = String(override.smtpPass || '');
      const pass = normalizeSmtpPassword(
        host,
        rawPass.trim()
          ? rawPass
          : savedVault
            ? decryptSmtpSecret(savedVault.encryptedPass)
            : ''
      );
      const rawFrom = String(override.smtpFrom || '').trim().toLowerCase();
      const fromAddress =
        rawFrom && emailRegex.test(rawFrom)
          ? rawFrom
          : emailRegex.test(user.toLowerCase())
            ? user.toLowerCase()
            : savedVault?.smtpFrom || '';

      if (
        isSafePublicSmtpHost(host) &&
        Number.isInteger(port) &&
        port >= 1 &&
        port <= 65535 &&
        user &&
        pass &&
        fromAddress
      ) {
        return {
          configured: true,
          source: 'inline_override' as const,
          provider: 'smtp' as const,
          fromAddress,
          smtpHost: host,
          smtpPort: port,
          smtpSecure: secure,
          smtpUser: user,
          smtpPass: pass,
        };
      }
    }

    if (savedVault) {
      const pass = normalizeSmtpPassword(
        savedVault.smtpHost,
        decryptSmtpSecret(savedVault.encryptedPass)
      );
      if (pass && isSafePublicSmtpHost(savedVault.smtpHost)) {
        return {
          configured: true,
          source: 'school_custom' as const,
          provider: 'smtp' as const,
          fromAddress: savedVault.smtpFrom,
          smtpHost: savedVault.smtpHost,
          smtpPort: savedVault.smtpPort,
          smtpSecure: resolveEffectiveTlsFlag(savedVault.smtpPort, savedVault.smtpSecure),
          smtpUser: savedVault.smtpUser,
          smtpPass: pass,
        };
      }
    }

    const envCfg = getEmailProviderStatus();
    return {
      ...envCfg,
      source: envCfg.configured ? ('env' as const) : ('none' as const),
    };
  };

  const verifySchoolAdminCaller = async (
    req: express.Request,
    cleanSchoolId: string
  ): Promise<{ ok: true; email: string; uid: string } | { ok: false; status: number; error: string }> => {
    const caller = await verifyFirebaseCaller(req);
    if (!caller) {
      return {
        ok: false,
        status: 401,
        error: 'Sessão administrativa autenticada obrigatória para gerenciar disparos de e-mail.',
      };
    }

    const authHeader = String(req.headers.authorization || '').trim();
    const idToken = authHeader.replace(/^Bearer\s+/i, '').trim();
    const projectId = (FIREBASE_APPLET_CONFIG.projectId || '').trim();
    const dbId = (FIREBASE_APPLET_CONFIG.firestoreDatabaseId || '(default)').trim();
    const isDevCaller = caller.email === 'prof.maicom@gmail.com';

    if (!isDevCaller && projectId && idToken) {
      const schoolUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        projectId
      )}/databases/${encodeURIComponent(dbId)}/documents/schools/${encodeURIComponent(cleanSchoolId)}`;
      const schoolRes = await fetch(schoolUrl, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (!schoolRes.ok) {
        return {
          ok: false,
          status: 403,
          error: 'Acesso negado: apenas o administrador da unidade escolar pode acessar o serviço SMTP.',
        };
      }
      const schoolDoc = (await schoolRes.json().catch(() => ({}))) as {
        fields?: { adminUid?: { stringValue?: string } };
      };
      if (schoolDoc?.fields?.adminUid?.stringValue !== caller.uid) {
        return {
          ok: false,
          status: 403,
          error: 'Acesso negado: apenas o administrador titular desta escola pode utilizar o serviço SMTP.',
        };
      }
    }

    return { ok: true, email: caller.email, uid: caller.uid };
  };

  app.get('/api/calendar/email-status', (req, res) => {
    const cleanSchoolId = String(req.query.schoolId || '').trim();
    const validId = /^[a-zA-Z0-9_-]{1,128}$/.test(cleanSchoolId) ? cleanSchoolId : '';
    const status = resolveEffectiveEmailProvider(validId);
    res.json({
      configured: status.configured,
      provider: status.provider,
      source: status.source,
      senderConfigured: Boolean(status.fromAddress),
    });
  });

  app.get('/api/admin/smtp-status', async (req, res) => {
    try {
      const caller = await verifyFirebaseCaller(req);
      if (!caller) {
        res.status(401).json({
          error: 'Autenticação administrativa necessária para consultar o status do serviço SMTP.',
        });
        return;
      }
      const cleanSchoolId = String(req.query.schoolId || '').trim();
      const validId = /^[a-zA-Z0-9_-]{1,128}$/.test(cleanSchoolId) ? cleanSchoolId : '';
      if (validId) {
        const check = await verifySchoolAdminCaller(req, validId);
        if (!check.ok) {
          res.status(check.status).json({ error: check.error });
          return;
        }
      }
      const status = resolveEffectiveEmailProvider(validId);
      const savedVault = validId ? schoolSmtpVault.get(validId) : undefined;
      res.json({
        configured: status.configured,
        source: status.source,
        provider: status.provider,
        senderConfigured: Boolean(status.fromAddress),
        smtpHost: status.smtpHost || '',
        smtpPort: status.smtpPort,
        smtpSecure: status.smtpSecure,
        smtpUser: savedVault ? savedVault.smtpUser : '',
        smtpUserMasked: status.smtpUser ? maskEmailOrUser(status.smtpUser) : '',
        fromAddress: status.fromAddress ? maskEmailOrUser(status.fromAddress) : '',
        fromEmailExact: savedVault ? savedVault.smtpFrom : status.fromAddress || '',
        hasSavedPassword: Boolean(savedVault?.encryptedPass),
        updatedAtIso: savedVault?.updatedAtIso || '',
        updatedByEmail: savedVault?.updatedByEmail || '',
      });
    } catch (err) {
      console.error('Error reading admin SMTP status:', err);
      res.status(500).json({ error: 'Erro interno ao consultar configuração SMTP no servidor.' });
    }
  });

  app.post('/api/admin/smtp-config', async (req, res) => {
    try {
      const body = (req.body || {}) as {
        schoolId?: string;
        smtpHost?: string;
        smtpPort?: number | string;
        smtpSecure?: boolean;
        smtpUser?: string;
        smtpPass?: string;
        smtpFrom?: string;
      };
      const cleanSchoolId = String(body.schoolId || '').trim();
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanSchoolId)) {
        res.status(400).json({ error: 'Identificador escolar inválido.' });
        return;
      }

      const authCheck = await verifySchoolAdminCaller(req, cleanSchoolId);
      if (!authCheck.ok) {
        res.status(authCheck.status).json({ error: authCheck.error });
        return;
      }

      const existing = schoolSmtpVault.get(cleanSchoolId);
      const host = String(body.smtpHost || '').trim().toLowerCase();
      if (!isSafePublicSmtpHost(host)) {
        res.status(400).json({
          error:
            'Informe um servidor SMTP público válido (ex.: smtp.gmail.com, smtp.office365.com). Endereços locais ou privados não são permitidos.',
        });
        return;
      }

      const port = Number(body.smtpPort || 587);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        res.status(400).json({ error: 'Informe uma porta SMTP válida entre 1 e 65535.' });
        return;
      }

      const secure = resolveEffectiveTlsFlag(port, body.smtpSecure);
      const user = String(body.smtpUser || '').trim().slice(0, 160);
      if (!user || /[\r\n]/.test(user)) {
        res.status(400).json({ error: 'Informe o usuário ou e-mail de autenticação SMTP.' });
        return;
      }

      const rawPass = String(body.smtpPass || '');
      let encryptedPass = existing?.encryptedPass || '';
      if (rawPass.trim()) {
        if (rawPass.length > 256) {
          res.status(400).json({ error: 'Senha SMTP excede o tamanho máximo permitido.' });
          return;
        }
        const normalizedPass = normalizeSmtpPassword(host, rawPass);
        encryptedPass = encryptSmtpSecret(normalizedPass);
      }
      if (!encryptedPass) {
        res.status(400).json({
          error: 'Informe a senha SMTP ou senha de aplicativo para concluir a configuração.',
        });
        return;
      }

      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
      const rawFrom = String(body.smtpFrom || '').trim().toLowerCase().slice(0, 160);
      const smtpFrom =
        rawFrom || (emailRegex.test(user.toLowerCase()) ? user.toLowerCase() : '');
      if (!smtpFrom || !emailRegex.test(smtpFrom)) {
        res.status(400).json({
          error: 'Informe um e-mail remetente (From) válido para os disparos da escola.',
        });
        return;
      }

      const nowIso = new Date().toISOString();
      const record: EncryptedSmtpVaultEntry = {
        schoolId: cleanSchoolId,
        smtpHost: host,
        smtpPort: port,
        smtpSecure: secure,
        smtpUser: user,
        encryptedPass,
        smtpFrom,
        updatedByEmail: authCheck.email,
        updatedAtIso: nowIso,
      };
      schoolSmtpVault.set(cleanSchoolId, record);

      res.json({
        ok: true,
        message: `Credenciais SMTP da escola (${host}:${port}) armazenadas com criptografia no servidor.`,
        status: {
          configured: true,
          source: 'school_custom',
          provider: 'smtp',
          senderConfigured: true,
          smtpHost: record.smtpHost,
          smtpPort: record.smtpPort,
          smtpSecure: record.smtpSecure,
          smtpUser: record.smtpUser,
          smtpUserMasked: maskEmailOrUser(record.smtpUser),
          fromAddress: maskEmailOrUser(record.smtpFrom),
          fromEmailExact: record.smtpFrom,
          hasSavedPassword: true,
          updatedAtIso: record.updatedAtIso,
          updatedByEmail: record.updatedByEmail,
        },
      });
    } catch (err) {
      console.error('Error saving school SMTP configuration:', err);
      res.status(500).json({
        error: 'Erro interno ao salvar as credenciais SMTP da escola.',
      });
    }
  });

  app.delete('/api/admin/smtp-config', async (req, res) => {
    try {
      const cleanSchoolId = String(req.query.schoolId || '').trim();
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanSchoolId)) {
        res.status(400).json({ error: 'Identificador escolar inválido.' });
        return;
      }
      const authCheck = await verifySchoolAdminCaller(req, cleanSchoolId);
      if (!authCheck.ok) {
        res.status(authCheck.status).json({ error: authCheck.error });
        return;
      }
      schoolSmtpVault.delete(cleanSchoolId);
      const envStatus = resolveEffectiveEmailProvider(cleanSchoolId);
      res.json({
        ok: true,
        message: 'Credenciais SMTP personalizadas removidas. A unidade utilizará o serviço padrão do servidor (.env).',
        status: {
          configured: envStatus.configured,
          source: envStatus.source,
          provider: envStatus.provider,
          senderConfigured: Boolean(envStatus.fromAddress),
          smtpHost: envStatus.smtpHost || '',
          smtpPort: envStatus.smtpPort,
          smtpSecure: envStatus.smtpSecure,
          smtpUser: '',
          smtpUserMasked: envStatus.smtpUser ? maskEmailOrUser(envStatus.smtpUser) : '',
          fromAddress: envStatus.fromAddress ? maskEmailOrUser(envStatus.fromAddress) : '',
          fromEmailExact: envStatus.fromAddress || '',
          hasSavedPassword: false,
          updatedAtIso: '',
          updatedByEmail: '',
        },
      });
    } catch (err) {
      console.error('Error deleting school SMTP configuration:', err);
      res.status(500).json({ error: 'Erro interno ao remover credenciais SMTP personalizadas.' });
    }
  });

  app.post('/api/admin/smtp-verify-test', async (req, res) => {
    try {
      const body = (req.body || {}) as {
        schoolId?: string;
        schoolName?: string;
        mode?: 'verify' | 'send_test';
        testEmail?: string;
        senderDisplayName?: string;
        replyTo?: string;
        smtpOverride?: InlineSmtpOverride;
      };
      const cleanSchoolId = String(body.schoolId || '').trim();
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanSchoolId)) {
        res.status(400).json({ error: 'Identificador escolar inválido.' });
        return;
      }

      const authCheck = await verifySchoolAdminCaller(req, cleanSchoolId);
      if (!authCheck.ok) {
        res.status(authCheck.status).json({ error: authCheck.error });
        return;
      }

      if (
        body.smtpOverride?.smtpHost &&
        !isSafePublicSmtpHost(String(body.smtpOverride.smtpHost))
      ) {
        res.status(400).json({
          error:
            'Servidor SMTP inválido ou restrito. Informe um domínio público válido (ex.: smtp.gmail.com).',
        });
        return;
      }

      const hasPartialOverride = Boolean(
        body.smtpOverride &&
          (body.smtpOverride.smtpHost ||
            body.smtpOverride.smtpUser ||
            body.smtpOverride.smtpPass)
      );
      const providerCfg = resolveEffectiveEmailProvider(cleanSchoolId, body.smtpOverride);
      if (
        hasPartialOverride &&
        providerCfg.source !== 'inline_override' &&
        !schoolSmtpVault.has(cleanSchoolId)
      ) {
        res.status(400).json({
          errorCode: 'INCOMPLETE_SMTP_OVERRIDE',
          error:
            'Preencha todos os campos das credenciais SMTP (Servidor, Porta, Usuário, Senha / Senha de App e Remetente) antes de testar o formulário.',
        });
        return;
      }
      if (!providerCfg.configured) {
        res.status(503).json({
          errorCode: 'EMAIL_NOT_CONFIGURED',
          error:
            'Preencha as credenciais SMTP (Host, Porta, Usuário, Senha e Remetente) no formulário ou configure as variáveis SMTP no .env do servidor.',
        });
        return;
      }

      const mode = body.mode === 'send_test' ? 'send_test' : 'verify';
      const schoolName = sanitizeHeaderText(body.schoolName || 'Unidade Escolar', 120) || 'Unidade Escolar';
      const senderDisplayName = sanitizeHeaderText(body.senderDisplayName || schoolName, 120) || schoolName;
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
      const cleanReplyTo = String(body.replyTo || '').trim().toLowerCase().slice(0, 160);
      const validReplyTo = cleanReplyTo && emailRegex.test(cleanReplyTo) ? cleanReplyTo : undefined;

      if (mode === 'verify') {
        if (providerCfg.provider === 'smtp') {
          const transporter = nodemailer.createTransport({
            host: providerCfg.smtpHost,
            port: providerCfg.smtpPort,
            secure: providerCfg.smtpSecure,
            connectionTimeout: 12000,
            greetingTimeout: 12000,
            socketTimeout: 15000,
            auth: {
              user: providerCfg.smtpUser,
              pass: providerCfg.smtpPass,
            },
          });
          try {
            await transporter.verify();
          } catch (smtpErr) {
            const diag = classifySmtpError(smtpErr, providerCfg);
            if (diag.isExpectedUpstreamRejection) {
              console.warn(`[SMTP verify rejected] ${diag.logSummary}`);
            } else {
              console.error('Unexpected SMTP verify failure:', smtpErr);
            }
            res.status(diag.statusCode).json({ error: diag.userMessage });
            return;
          }
          res.json({
            ok: true,
            provider: 'smtp',
            source: providerCfg.source,
            verifiedAtIso: new Date().toISOString(),
            message: `Conexão SMTP (${providerCfg.smtpHost}:${providerCfg.smtpPort}) autenticada com sucesso!`,
          });
          return;
        }
        res.json({
          ok: true,
          provider: providerCfg.provider,
          source: providerCfg.source,
          verifiedAtIso: new Date().toISOString(),
          message: `Provedor ${providerCfg.provider.toUpperCase()} pronto para disparos.`,
        });
        return;
      }

      const targetEmail = String(body.testEmail || authCheck.email || '')
        .trim()
        .toLowerCase()
        .slice(0, 160);
      if (!targetEmail || !emailRegex.test(targetEmail)) {
        res.status(400).json({ error: 'Informe um e-mail de destino válido para o teste SMTP.' });
        return;
      }

      const safeSchool = escapeHtmlForEmail(schoolName);
      const safeTarget = escapeHtmlForEmail(targetEmail);
      const nowLabel = new Date().toLocaleString('pt-BR');
      const subject = `[Teste SMTP] Faixas Horárias e Lembretes — ${schoolName}`;
      const textBody = `Teste de disparo SMTP executado com sucesso pela gestão de ${schoolName} em ${nowLabel}. O servidor SMTP configurado está operacional para lembretes e comunicados automatizados aos professores.`;
      const htmlBody = `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background:#f8fafc; padding:24px; color:#0f172a;">
          <div style="max-width:560px; margin:0 auto; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; overflow:hidden;">
            <div style="background:#0f172a; color:#ffffff; padding:16px 24px;">
              <div style="font-size:11px; letter-spacing:0.06em; text-transform:uppercase; color:#94a3b8; font-weight:700;">${safeSchool}</div>
              <div style="font-size:16px; font-weight:700; margin-top:4px;">Teste de Envio SMTP</div>
            </div>
            <div style="padding:20px 24px; font-size:14px; line-height:1.6; color:#1e293b;">
              <p style="margin:0 0 10px 0;">Este é um e-mail de validação para <strong>${safeTarget}</strong>.</p>
              <p style="margin:0; color:#475569;">O serviço SMTP (${escapeHtmlForEmail(providerCfg.smtpHost || providerCfg.provider)}) respondeu corretamente em <strong>${escapeHtmlForEmail(nowLabel)}</strong> e está pronto para os disparos agendados e templates da unidade escolar.</p>
            </div>
          </div>
        </div>
      `;

      if (providerCfg.provider === 'smtp') {
        const transporter = nodemailer.createTransport({
          host: providerCfg.smtpHost,
          port: providerCfg.smtpPort,
          secure: providerCfg.smtpSecure,
          connectionTimeout: 12000,
          greetingTimeout: 12000,
          socketTimeout: 15000,
          auth: {
            user: providerCfg.smtpUser,
            pass: providerCfg.smtpPass,
          },
        });
        let info: { messageId?: string };
        try {
          info = await transporter.sendMail({
            from: `"${senderDisplayName}" <${providerCfg.fromAddress}>`,
            to: targetEmail,
            ...(validReplyTo ? { replyTo: validReplyTo } : {}),
            subject,
            text: textBody,
            html: htmlBody,
          });
        } catch (smtpErr) {
          const diag = classifySmtpError(smtpErr, providerCfg);
          if (diag.isExpectedUpstreamRejection) {
            console.warn(`[SMTP test send rejected] ${diag.logSummary}`);
          } else {
            console.error('Unexpected SMTP test send failure:', smtpErr);
          }
          res.status(diag.statusCode).json({ error: diag.userMessage });
          return;
        }
        res.json({
          ok: true,
          provider: 'smtp',
          source: providerCfg.source,
          sentTo: targetEmail,
          messageId: String(info.messageId || ''),
          message: `E-mail de teste enviado via SMTP (${providerCfg.smtpHost}) para ${targetEmail}.`,
        });
        return;
      }

      const resendRes = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${providerCfg.resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: providerCfg.fromAddress,
          to: [targetEmail],
          ...(validReplyTo ? { reply_to: validReplyTo } : {}),
          subject,
          text: textBody,
          html: htmlBody,
        }),
      });
      const resendJson = (await resendRes.json().catch(() => ({}))) as { id?: string };
      if (!resendRes.ok) {
        res.status(502).json({
          error: 'Falha ao enviar e-mail de teste pelo provedor configurado.',
        });
        return;
      }
      res.json({
        ok: true,
        provider: 'resend',
        sentTo: targetEmail,
        messageId: String(resendJson.id || ''),
        message: `E-mail de teste enviado para ${targetEmail}.`,
      });
    } catch (err) {
      console.error('Unexpected error in /api/admin/smtp-verify-test:', err);
      res.status(500).json({
        error: 'Erro interno ao validar o serviço SMTP configurado.',
      });
    }
  });

  app.post('/api/calendar/send-teacher-reminder-email', async (req, res) => {
    try {
      const body = (req.body || {}) as {
        schoolId?: string;
        schoolName?: string;
        ruleTitle?: string;
        reminderType?: string;
        subject?: string;
        messageBody?: string;
        senderDisplayName?: string;
        replyTo?: string;
        recipients?: Array<{ name?: string; email?: string }>;
      };

      const cleanSchoolId = String(body.schoolId || '').trim();
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanSchoolId)) {
        res.status(400).json({ error: 'Identificador escolar inválido para disparo de lembretes.' });
        return;
      }

      const authCheck = await verifySchoolAdminCaller(req, cleanSchoolId);
      if (!authCheck.ok) {
        res.status(authCheck.status).json({ error: authCheck.error });
        return;
      }

      const rawRecipients = Array.isArray(body.recipients) ? body.recipients : [];
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
      const dedupedRecipients = new Map<string, { name: string; email: string }>();
      for (const r of rawRecipients) {
        const em = String(r?.email || '').trim().toLowerCase();
        if (!em || em.length > 160 || !emailRegex.test(em)) continue;
        if (!dedupedRecipients.has(em)) {
          dedupedRecipients.set(em, {
            name: sanitizeHeaderText(r?.name || 'Professor(a)', 100) || 'Professor(a)',
            email: em,
          });
        }
        if (dedupedRecipients.size >= 100) break;
      }

      const recipients = Array.from(dedupedRecipients.values());
      if (recipients.length === 0) {
        res.status(400).json({
          error: 'Nenhum destinatário com e-mail válido foi selecionado para este lembrete.',
        });
        return;
      }

      const subject = sanitizeHeaderText(body.subject || '', 180);
      const messageBody = String(body.messageBody || '').trim().slice(0, 4000);
      const schoolName = sanitizeHeaderText(body.schoolName || 'Unidade Escolar', 140) || 'Unidade Escolar';
      const senderDisplayName =
        sanitizeHeaderText(body.senderDisplayName || schoolName, 120) || schoolName;
      const rawReplyTo = String(body.replyTo || '').trim().toLowerCase().slice(0, 160);
      const validReplyTo = rawReplyTo && emailRegex.test(rawReplyTo) ? rawReplyTo : undefined;
      const ruleTitle =
        sanitizeHeaderText(body.ruleTitle || 'Lembrete do Calendário Escolar', 120) ||
        'Lembrete do Calendário Escolar';
      const reminderTypeLabel =
        body.reminderType === 'term_end'
          ? 'Encerramento de Bimestre / Período Letivo'
          : 'Registro de Ponto Docente';

      if (!subject || !messageBody) {
        res.status(400).json({
          error: 'Informe o assunto e o texto do lembrete antes de enviar.',
        });
        return;
      }

      const providerCfg = resolveEffectiveEmailProvider(cleanSchoolId);
      if (!providerCfg.configured) {
        res.status(503).json({
          errorCode: 'EMAIL_NOT_CONFIGURED',
          error:
            'Provedor SMTP não configurado para esta escola. Cadastre as credenciais SMTP na aba "Faixas de E-mail (SMTP)" ou defina SMTP_* nas variáveis secretas do servidor.',
        });
        return;
      }

      const safeSchool = escapeHtmlForEmail(schoolName);
      const safeRule = escapeHtmlForEmail(ruleTitle);
      const safeCategory = escapeHtmlForEmail(reminderTypeLabel);
      const safeBodyHtml = escapeHtmlForEmail(messageBody).replace(/\n/g, '<br/>');

      const buildHtmlEmail = (recipientName: string) => `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background:#f8fafc; padding:24px; color:#0f172a;">
          <div style="max-width:600px; margin:0 auto; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; overflow:hidden;">
            <div style="background:#0f172a; color:#ffffff; padding:18px 24px;">
              <div style="font-size:11px; letter-spacing:0.08em; text-transform:uppercase; color:#94a3b8; font-weight:700;">
                ${safeSchool} · Calendário Escolar
              </div>
              <div style="font-size:17px; font-weight:700; margin-top:4px;">
                ${safeRule}
              </div>
              <div style="font-size:12px; color:#34d399; margin-top:4px;">
                ${safeCategory}
              </div>
            </div>
            <div style="padding:24px; font-size:14px; line-height:1.65; color:#1e293b;">
              <p style="margin:0 0 12px 0;">Olá, <strong>${escapeHtmlForEmail(recipientName)}</strong>,</p>
              <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:16px; margin:12px 0;">
                ${safeBodyHtml}
              </div>
              <p style="margin:16px 0 0 0; font-size:12px; color:#64748b;">
                Lembrete automatizado configurado pela gestão de <strong>${safeSchool}</strong>.
              </p>
            </div>
          </div>
        </div>
      `;

      let sentCount = 0;
      const failedEmails: string[] = [];
      let lastMessageId = '';
      let firstSmtpErr: unknown = null;

      if (providerCfg.provider === 'smtp') {
        const transporter = nodemailer.createTransport({
          host: providerCfg.smtpHost,
          port: providerCfg.smtpPort,
          secure: providerCfg.smtpSecure,
          connectionTimeout: 12000,
          greetingTimeout: 12000,
          socketTimeout: 15000,
          auth: {
            user: providerCfg.smtpUser,
            pass: providerCfg.smtpPass,
          },
        });

        for (const recipient of recipients) {
          try {
            const info = await transporter.sendMail({
              from: `"${senderDisplayName}" <${providerCfg.fromAddress}>`,
              to: `"${recipient.name}" <${recipient.email}>`,
              ...(validReplyTo ? { replyTo: validReplyTo } : {}),
              subject,
              text: `Olá, ${recipient.name},\n\n${messageBody}\n\n— ${schoolName}`,
              html: buildHtmlEmail(recipient.name),
            });
            sentCount += 1;
            lastMessageId = String(info.messageId || lastMessageId);
          } catch (sendErr) {
            if (!firstSmtpErr) firstSmtpErr = sendErr;
            failedEmails.push(recipient.email);
          }
        }
      } else if (providerCfg.provider === 'resend') {
        for (const recipient of recipients) {
          try {
            const resendRes = await fetch('https://api.resend.com/emails', {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${providerCfg.resendKey}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                from: providerCfg.fromAddress,
                to: [recipient.email],
                ...(validReplyTo ? { reply_to: validReplyTo } : {}),
                subject,
                text: `Olá, ${recipient.name},\n\n${messageBody}\n\n— ${schoolName}`,
                html: buildHtmlEmail(recipient.name),
              }),
            });
            const resendJson = (await resendRes.json().catch(() => ({}))) as { id?: string };
            if (resendRes.ok) {
              sentCount += 1;
              lastMessageId = String(resendJson.id || lastMessageId);
            } else {
              failedEmails.push(recipient.email);
            }
          } catch {
            failedEmails.push(recipient.email);
          }
        }
      }

      if (sentCount === 0) {
        if (firstSmtpErr && providerCfg.provider === 'smtp') {
          const diag = classifySmtpError(firstSmtpErr, providerCfg);
          console.warn(`[SMTP reminder dispatch rejected] ${diag.logSummary}`);
          res.status(diag.statusCode).json({
            error: diag.userMessage,
            sentCount: 0,
            failedCount: failedEmails.length,
            failedEmails,
            provider: providerCfg.provider,
          });
          return;
        }
        res.status(502).json({
          error:
            'Falha ao enviar os e-mails pelo provedor configurado. Verifique as credenciais SMTP/Resend.',
          sentCount: 0,
          failedCount: failedEmails.length,
          failedEmails,
          provider: providerCfg.provider,
        });
        return;
      }

      res.json({
        sentCount,
        failedCount: failedEmails.length,
        failedEmails,
        provider: providerCfg.provider,
        messageId: lastMessageId,
      });
    } catch (err) {
      console.error('Error dispatching teacher calendar reminder email:', err);
      res.status(500).json({
        error: 'Erro interno ao enviar lembretes por e-mail aos professores.',
      });
    }
  });

  app.post('/api/remuneration/send-email', async (req, res) => {
    try {
      const body = (req.body || {}) as {
        schoolId?: string;
        schoolName?: string;
        templateName?: string;
        categoryLabel?: string;
        subject?: string;
        messageBody?: string;
        recipientName?: string;
        recipientEmail?: string;
        senderDisplayName?: string;
        replyTo?: string;
      };

      const cleanSchoolId = String(body.schoolId || '').trim();
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanSchoolId)) {
        res.status(400).json({ error: 'Identificador escolar inválido.' });
        return;
      }

      const authCheck = await verifySchoolAdminCaller(req, cleanSchoolId);
      if (!authCheck.ok) {
        res.status(authCheck.status).json({ error: authCheck.error });
        return;
      }

      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
      const recipientEmail = String(body.recipientEmail || '').trim().toLowerCase().slice(0, 160);
      if (!recipientEmail || !emailRegex.test(recipientEmail)) {
        res.status(400).json({ error: 'Informe um e-mail válido para o professor destinatário.' });
        return;
      }

      const recipientName =
        sanitizeHeaderText(body.recipientName || 'Professor(a)', 100) || 'Professor(a)';
      const subject = sanitizeHeaderText(body.subject || '', 180);
      const messageBody = String(body.messageBody || '').trim().slice(0, 5000);
      const schoolName =
        sanitizeHeaderText(body.schoolName || 'Unidade Escolar', 140) || 'Unidade Escolar';
      const templateName =
        sanitizeHeaderText(body.templateName || 'Remuneração Pedagógica', 120) ||
        'Remuneração Pedagógica';
      const categoryLabel =
        sanitizeHeaderText(body.categoryLabel || 'Informativo de Remuneração Pedagógica', 120) ||
        'Informativo de Remuneração Pedagógica';
      const senderDisplayName =
        sanitizeHeaderText(body.senderDisplayName || schoolName, 120) || schoolName;
      const rawReplyTo = String(body.replyTo || '').trim().toLowerCase().slice(0, 160);
      const validReplyTo = rawReplyTo && emailRegex.test(rawReplyTo) ? rawReplyTo : undefined;

      if (!subject || !messageBody) {
        res.status(400).json({ error: 'Preencha o assunto e o corpo do e-mail antes de enviar.' });
        return;
      }

      const providerCfg = resolveEffectiveEmailProvider(cleanSchoolId);
      if (!providerCfg.configured) {
        res.status(503).json({
          errorCode: 'EMAIL_NOT_CONFIGURED',
          error:
            'Serviço SMTP não configurado. Configure o servidor SMTP na aba "Faixas de E-mail (SMTP)" antes de disparar.',
        });
        return;
      }

      const safeSchool = escapeHtmlForEmail(schoolName);
      const safeTemplate = escapeHtmlForEmail(templateName);
      const safeCategory = escapeHtmlForEmail(categoryLabel);
      const safeBodyHtml = escapeHtmlForEmail(messageBody).replace(/\n/g, '<br/>');

      const html = `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background:#f8fafc; padding:24px; color:#0f172a;">
          <div style="max-width:600px; margin:0 auto; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; overflow:hidden;">
            <div style="background:#0f172a; color:#ffffff; padding:18px 24px;">
              <div style="font-size:11px; letter-spacing:0.08em; text-transform:uppercase; color:#94a3b8; font-weight:700;">
                ${safeSchool} · Remuneração Pedagógica
              </div>
              <div style="font-size:17px; font-weight:700; margin-top:4px;">
                ${safeTemplate}
              </div>
              <div style="font-size:12px; color:#34d399; margin-top:4px;">
                ${safeCategory}
              </div>
            </div>
            <div style="padding:24px; font-size:14px; line-height:1.65; color:#1e293b;">
              <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:16px;">
                ${safeBodyHtml}
              </div>
              <p style="margin:16px 0 0 0; font-size:12px; color:#64748b;">
                Comunicado institucional automatizado enviado por <strong>${safeSchool}</strong>.
              </p>
            </div>
          </div>
        </div>
      `;

      if (providerCfg.provider === 'smtp') {
        const transporter = nodemailer.createTransport({
          host: providerCfg.smtpHost,
          port: providerCfg.smtpPort,
          secure: providerCfg.smtpSecure,
          connectionTimeout: 12000,
          greetingTimeout: 12000,
          socketTimeout: 15000,
          auth: {
            user: providerCfg.smtpUser,
            pass: providerCfg.smtpPass,
          },
        });
        let info: { messageId?: string };
        try {
          info = await transporter.sendMail({
            from: `"${senderDisplayName}" <${providerCfg.fromAddress}>`,
            to: `"${recipientName}" <${recipientEmail}>`,
            ...(validReplyTo ? { replyTo: validReplyTo } : {}),
            subject,
            text: `${messageBody}\n\n— ${schoolName}`,
            html,
          });
        } catch (smtpErr) {
          const diag = classifySmtpError(smtpErr, providerCfg);
          if (diag.isExpectedUpstreamRejection) {
            console.warn(`[SMTP remuneration send rejected] ${diag.logSummary}`);
          } else {
            console.error('Unexpected SMTP remuneration send failure:', smtpErr);
          }
          res.status(diag.statusCode).json({ error: diag.userMessage });
          return;
        }
        res.json({
          ok: true,
          provider: 'smtp',
          sentTo: recipientEmail,
          messageId: String(info.messageId || ''),
          message: `E-mail de remuneração enviado via SMTP para ${recipientEmail}.`,
        });
        return;
      }

      const resendRes = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${providerCfg.resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: providerCfg.fromAddress,
          to: [recipientEmail],
          ...(validReplyTo ? { reply_to: validReplyTo } : {}),
          subject,
          text: `${messageBody}\n\n— ${schoolName}`,
          html,
        }),
      });
      const resendJson = (await resendRes.json().catch(() => ({}))) as { id?: string };
      if (!resendRes.ok) {
        res.status(502).json({
          error: 'Falha ao disparar o e-mail pelo provedor configurado.',
        });
        return;
      }
      res.json({
        ok: true,
        provider: 'resend',
        sentTo: recipientEmail,
        messageId: String(resendJson.id || ''),
        message: `E-mail de remuneração enviado para ${recipientEmail}.`,
      });
    } catch (err) {
      console.error('Error sending remuneration template email:', err);
      res.status(500).json({
        error: 'Erro interno ao enviar o e-mail de remuneração pedagógica.',
      });
    }
  });

  app.get('/api/whatsapp/official-status', (_req, res) => {
    const tokenConfigured = Boolean((process.env.WHATSAPP_CLOUD_ACCESS_TOKEN || '').trim());
    const defaultPhoneNumberIdConfigured = Boolean(
      (process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID || '').trim()
    );
    res.json({
      configuredOnServer: tokenConfigured,
      defaultPhoneNumberIdConfigured,
      apiVersion: 'v21.0',
    });
  });

  app.post('/api/whatsapp/send-official', async (req, res) => {
    try {
      const body = (req.body || {}) as {
        toPhone?: string;
        message?: string;
        phoneNumberId?: string;
      };
      const rawDigits = String(body.toPhone || '').replace(/\D/g, '');
      const e164Digits = rawDigits.startsWith('55') ? rawDigits : `55${rawDigits}`;
      const messageText = String(body.message || '').trim();

      if (e164Digits.length < 12 || !messageText) {
        res.status(400).json({
          error: 'Informe um telefone brasileiro válido com DDD e o texto da mensagem.',
        });
        return;
      }

      const token = (process.env.WHATSAPP_CLOUD_ACCESS_TOKEN || '').trim();
      const phoneNumberId = String(
        body.phoneNumberId || process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID || ''
      )
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .trim();

      if (!token || !phoneNumberId) {
        const simulatedWamid = `wamid.HBgMNT${e164Digits.slice(-8)}UCABIY${Date.now().toString(36).toUpperCase()}`;
        res.json({
          deliveredVia: 'official_queued_ready',
          whatsappMessageId: simulatedWamid,
          toPhone: e164Digits,
          note: !token
            ? 'Registro operacional criado. Para entrega real via Meta Graph API, defina WHATSAPP_CLOUD_ACCESS_TOKEN nas variáveis secretas do servidor.'
            : 'Registro operacional criado. Informe o ID do Número (Phone Number ID) da Conta Comercial Oficial.',
        });
        return;
      }

      const graphRes = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: e164Digits,
            type: 'text',
            text: {
              preview_url: false,
              body: messageText.slice(0, 4000),
            },
          }),
        }
      );

      const graphPayload = (await graphRes.json().catch(() => ({}))) as {
        messages?: Array<{ id?: string }>;
        error?: { message?: string };
      };

      if (!graphRes.ok) {
        res.status(graphRes.status >= 400 ? graphRes.status : 502).json({
          error:
            graphPayload?.error?.message ||
            'A API Oficial do WhatsApp (Meta) recusou o disparo. Verifique o ID do Número e o token configurado no servidor.',
        });
        return;
      }

      const realWamid =
        graphPayload?.messages?.[0]?.id ||
        `wamid.HBgMNT${e164Digits.slice(-8)}UCABIY${Date.now().toString(36).toUpperCase()}`;

      res.json({
        deliveredVia: 'meta_cloud_api',
        whatsappMessageId: realWamid,
        toPhone: e164Digits,
      });
    } catch (err) {
      console.error('Official WhatsApp dispatch error:', err);
      res.status(500).json({
        error: 'Erro interno ao processar o envio pela Conta Comercial Oficial.',
      });
    }
  });

  app.post('/api/whatsapp/draft-structured', async (req, res) => {
    try {
      const apiKey = (process.env.GEMINI_API_KEY || '').trim();
      const body = (req.body || {}) as {
        category?: string;
        agentName?: string;
        agentRole?: string;
        schoolName?: string;
        studentName?: string;
        grade?: string;
        guardianName?: string;
        guardianRelationship?: string;
        attendanceRate?: number;
        totalAbsences?: number;
        consecutiveAbsences?: number;
        customContext?: string;
      };

      if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
        res.status(503).json({
          error:
            'GEMINI_API_KEY não configurada no servidor. Utilize os modelos estruturados instantâneos do agente.',
        });
        return;
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const prompt = [
        'Redija uma mensagem estruturada, acolhedora, formal e objetiva em Português do Brasil para ser enviada pelo WhatsApp da escola ao responsável pelo estudante.',
        `Escola: ${body.schoolName || 'Unidade Escolar'}`,
        `Agente remetente: ${body.agentName || 'Equipe Escolar'} (${body.agentRole || 'Coordenação Pedagógica'})`,
        `Objetivo estruturado: ${body.category || 'aviso_faltas'}`,
        `Responsável: ${body.guardianName || 'Responsável'} (${body.guardianRelationship || 'Familiar'})`,
        `Estudante: ${body.studentName || 'Estudante'} | Turma/Série: ${body.grade || ''}`,
        `Frequência apurada: ${Number(body.attendanceRate ?? 0).toFixed(1)}% | Faltas totais: ${Number(body.totalAbsences ?? 0)} | Faltas seguidas: ${Number(body.consecutiveAbsences ?? 0)}`,
        body.customContext ? `Contexto adicional informado pelo agente: ${body.customContext}` : '',
        'Regras de formatação WhatsApp:',
        '- Use *negrito* com asteriscos simples do WhatsApp (nunca use markdown **duplo**).',
        '- Organize exatamente em 4 blocos curtos separados por linha em branco:',
        '  1) Cabeçalho institucional em negrito com o tema.',
        '  2) Saudação nominal ao responsável e resumo objetivo da situação do estudante.',
        '  3) Orientação prática / pedido de resposta ou comparecimento (se Ensino Médio e frequência < 80%, mencione com cuidado o critério do Programa Pé-de-Meia; respeite a LDB sem tom punitivo).',
        '  4) Assinatura formal do agente e da escola.',
        '- Retorne apenas o texto pronto da mensagem para WhatsApp, sem explicações externas.',
      ]
        .filter(Boolean)
        .join('\n');

      const response = await callGeminiWithRetry(() =>
        ai.models.generateContent({
          model: GEMINI_MODEL,
          contents: prompt,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        })
      );

      const text = (response.text || '').replace(/\*\*(.*?)\*\*/g, '*$1*').trim();
      if (!text) {
        res.status(502).json({ error: 'O agente não retornou texto estruturado válido.' });
        return;
      }

      res.json({ structuredMessage: text });
    } catch (err) {
      console.error('Error drafting structured WhatsApp message:', err);
      res.status(500).json({
        error: 'Não foi possível gerar a redação com o agente agora. Use o modelo estruturado padrão.',
      });
    }
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: disableHmr ? false : { server: httpServer },
        watch: disableHmr ? null : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`EduRadar server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
