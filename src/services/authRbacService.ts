import {
  User,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
} from 'firebase/auth';
import {
  collection,
  doc,
  DocumentReference,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  serverTimestamp,
  Timestamp,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  OperationType,
  handleFirestoreError,
} from '../firebase';
import {
  DEFAULT_STRIPE_PAYMENT_LINK_URL,
  normalizeStripePaymentLinkUrl,
} from './stripePaymentService';
import {
  AdminInviteItem,
  BillingPaymentMethod,
  BillingPaymentRecord,
  DeveloperAdminStatus,
  DeveloperBillingConfig,
  IssuedAccessKeyRecord,
  IssuedKeyStatus,
  LicenseStatusInfo,
  ModulePermissionId,
  OperatorAccount,
  OperatorAuditAction,
  OperatorAuditLogItem,
  OperatorRoleCategory,
  PaymentGatewayType,
  PixKeyType,
  PixReceiptVerificationResult,
  PublicBillingPlan,
  RemunerationTemplateCategory,
  SchoolCalendarConfig,
  SchoolCalendarRemindersConfig,
  SchoolRecord,
  SchoolRemunerationTemplatesConfig,
  StripeVerifiedPaymentResult,
  UserSessionProfile,
} from '../types';

export const BOOTSTRAPPED_ADMIN_EMAIL = 'prof.maicom@gmail.com';
export const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
export const DEFAULT_EXPIRATION_DAYS = 30;
export const DEFAULT_MONTHLY_PRICE_CENTS = 1990;
// SHA-256 digests of the default developer ID & password (no plaintext credentials stored in client code)
const DEFAULT_DEV_ID_HASH = 'febd63dc713760ac239674ce9cbc76a199a25031d53c96b426a4ba1c42f3ba33';
const DEFAULT_DEV_PASSWORD_HASH = 'a861f1e4f1a72cdf46b81ea42354d3e3290325e137819554319af3051e3d7b7f';
const SESSION_VERIFY_KEY = 'eduradar_verified_auth_v2';
const ADMIN_LOCK_HINT_KEY = 'eduradar_single_admin_locked_v2';
const CODE_REGEX = /^[a-zA-Z0-9_-]{3,32}$/;

export const ALL_MODULES: {
  id: ModulePermissionId;
  label: string;
  description: string;
}[] = [
  {
    id: 'attendance',
    label: 'Chamada Rápida & QR',
    description: 'Registro diário, por tempos e chamada por QR Code com câmera.',
  },
  {
    id: 'alerts',
    label: 'Semáforo LDB',
    description: 'Monitoramento de níveis Verde, Amarelo, Laranja e Vermelho.',
  },
  {
    id: 'kanban',
    label: 'Busca Ativa CRM',
    description: 'Fluxo Kanban de contato familiar, visitas domiciliares e órgãos.',
  },
  {
    id: 'dashboards',
    label: 'Gestão & Rede',
    description: 'Dashboard estratégico da direção escolar: frequência, risco LDB e Busca Ativa.',
  },
  {
    id: 'monthly_report',
    label: 'Relatório da Direção (PDF)',
    description: 'Exportação mensal consolidada em PDF e CSV institucional.',
  },
  {
    id: 'external_notifications',
    label: 'WhatsApp Web & Portal dos Pais',
    description: 'Espelhamento WhatsApp Web, conta comercial, respostas dos pais e justificativa de faltas.',
  },
  {
    id: 'predictive',
    label: 'IA Preditiva & Rotas',
    description: 'Mapa georreferenciado de rotas de visita e análise preditiva.',
  },
  {
    id: 'ficai',
    label: 'FICAI Oficial',
    description: 'Geração de ofícios legais para Conselho Tutelar e Promotoria.',
  },
];

export const ROLE_PRESETS: Record<
  OperatorRoleCategory,
  {
    label: string;
    defaultTitle: string;
    defaultModules: ModulePermissionId[];
  }
> = {
  professor: {
    label: 'Professor(a) Regente',
    defaultTitle: 'Professor Regente',
    defaultModules: ['attendance', 'alerts'],
  },
  orientador: {
    label: 'Orientador(a) Pedagógico(a)',
    defaultTitle: 'Orientador Pedagógico',
    defaultModules: ['alerts', 'kanban', 'predictive'],
  },
  assistente_social: {
    label: 'Assistente Social / Busca Ativa',
    defaultTitle: 'Agente de Busca Ativa',
    defaultModules: ['alerts', 'kanban', 'predictive', 'ficai'],
  },
  secretaria: {
    label: 'Secretaria Escolar',
    defaultTitle: 'Secretaria Escolar',
    defaultModules: ['attendance', 'monthly_report'],
  },
  coordenador: {
    label: 'Coordenação Pedagógica',
    defaultTitle: 'Coordenador Pedagógico',
    defaultModules: [
      'attendance',
      'alerts',
      'kanban',
      'dashboards',
      'monthly_report',
      'predictive',
      'ficai',
    ],
  },
};

export const OPERATOR_ALLOWED_MODULES: ModulePermissionId[] = [
  'attendance',
  'alerts',
  'kanban',
  'dashboards',
  'monthly_report',
  'predictive',
  'ficai',
];

export const ADMIN_ALLOWED_MODULES: ModulePermissionId[] = [
  'attendance',
  'alerts',
  'kanban',
  'dashboards',
  'monthly_report',
  'external_notifications',
  'predictive',
  'ficai',
  'operators_admin',
];

function formatTimestamp(val: unknown): string | undefined {
  if (!val) return undefined;
  if (val instanceof Timestamp) {
    return val.toDate().toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  if (typeof val === 'string') return val;
  return undefined;
}

function getTimestampMillis(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  return 0;
}

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
}

function buildSchoolId(adminCode: string, uid: string): string {
  const cleanCode = adminCode
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '')
    .slice(0, 16);
  const cleanUid = uid.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8);
  return sanitizeId(`sch-${cleanCode || 'esc'}-${cleanUid}-${Date.now().toString(36).slice(-4)}`);
}

export async function sha256Hex(raw: string): Promise<string> {
  const encoded = new TextEncoder().encode(raw.trim());
  const hashBuffer = await crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function generatePasswordSalt(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function hashAdminLoginPassword(password: string, saltHex: string): Promise<string> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: enc.encode(`eduradar_admin_pwd_v1:${saltHex}`),
      iterations: 100000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return Array.from(new Uint8Array(derivedBits))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function timingSafeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function verifyAdminLoginPassword(
  candidatePassword: string,
  storedHash: string,
  storedSalt?: string
): Promise<boolean> {
  if (!candidatePassword || !storedHash) return false;
  if (storedSalt && /^[a-f0-9]{32}$/.test(storedSalt)) {
    const derived = await hashAdminLoginPassword(candidatePassword, storedSalt);
    return timingSafeHexEqual(derived, storedHash);
  }
  const shaHash = await sha256Hex(candidatePassword);
  return timingSafeHexEqual(shaHash, storedHash);
}

async function buildAdminCodeClaimHash(adminCode: string): Promise<string> {
  return sha256Hex(`admin_code:${adminCode.trim().toUpperCase()}`);
}

async function buildAdminEmailClaimHash(email: string): Promise<string> {
  return sha256Hex(`admin_email:${email.trim().toLowerCase()}`);
}

async function ensureAdminClaimsForSchool(params: {
  schoolId: string;
  adminUid: string;
  adminCode: string;
  adminEmail: string;
}): Promise<void> {
  const cleanSchoolId = sanitizeId(params.schoolId || '');
  const cleanUid = sanitizeId(params.adminUid || '');
  const normalizedCode = (params.adminCode || '').trim().toUpperCase();
  const normalizedEmail = (params.adminEmail || '').trim().toLowerCase();
  if (!cleanSchoolId || cleanSchoolId === 'legacy-lock' || !cleanUid) return;

  if (CODE_REGEX.test(normalizedCode)) {
    const codeHash = await buildAdminCodeClaimHash(normalizedCode);
    const codeRef = doc(db, 'adminCodeClaims', codeHash);
    const codeSnap = await getDoc(codeRef);
    if (!codeSnap.exists()) {
      await setDoc(codeRef, {
        claimHash: codeHash,
        claimType: 'admin_code',
        ownerUid: cleanUid,
        schoolId: cleanSchoolId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }

  if (normalizedEmail.includes('@') && normalizedEmail.length >= 5) {
    const emailHash = await buildAdminEmailClaimHash(normalizedEmail);
    const emailRef = doc(db, 'adminEmailClaims', emailHash);
    const emailSnap = await getDoc(emailRef);
    if (!emailSnap.exists()) {
      await setDoc(emailRef, {
        claimHash: emailHash,
        claimType: 'admin_email',
        ownerUid: cleanUid,
        schoolId: cleanSchoolId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }
}

async function commitDeleteRefsInBatches(refs: DocumentReference[]): Promise<void> {
  if (refs.length === 0) return;
  const deduped = new Map<string, DocumentReference>();
  for (const r of refs) {
    deduped.set(r.path, r);
  }
  const uniqueRefs = Array.from(deduped.values());
  const CHUNK_SIZE = 400;
  for (let i = 0; i < uniqueRefs.length; i += CHUNK_SIZE) {
    const chunk = uniqueRefs.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    chunk.forEach((ref) => batch.delete(ref));
    await batch.commit();
  }
}

async function computeCandidateKeyHashes(raw: string): Promise<{
  exactHash: string;
  upperHash: string;
}> {
  const trimmed = raw.trim();
  const exactHash = await sha256Hex(trimmed);
  const upper = trimmed.toUpperCase();
  const upperHash = upper === trimmed ? exactHash : await sha256Hex(upper);
  return { exactHash, upperHash };
}

type InviteMatchResult =
  | {
      status: 'valid';
      inviteRef: ReturnType<typeof doc>;
      inviteData: Record<string, unknown>;
      matchedKeyHash: string;
    }
  | {
      status: 'consumed' | 'expired' | 'wrong_email' | 'not_found';
    };

async function findMatchingPendingAdminInvite(
  rawKey: string,
  googleEmail: string
): Promise<InviteMatchResult> {
  const { exactHash, upperHash } = await computeCandidateKeyHashes(rawKey);
  const candidateRefs: Array<{ ref: ReturnType<typeof doc> }> = [
    { ref: doc(db, 'adminInvites', sanitizeId(`inv-${exactHash.slice(0, 20)}`)) },
  ];
  if (upperHash !== exactHash) {
    candidateRefs.push({
      ref: doc(db, 'adminInvites', sanitizeId(`inv-${upperHash.slice(0, 20)}`)),
    });
  }
  candidateRefs.push({ ref: doc(db, 'adminInvites', 'current') });

  let sawConsumed = false;
  let sawExpired = false;
  let sawWrongEmail = false;
  const emailHash = googleEmail ? await sha256Hex(googleEmail.trim().toLowerCase()) : '';

  for (const candidate of candidateRefs) {
    let snap;
    try {
      snap = await getDoc(candidate.ref);
    } catch {
      continue;
    }
    if (!snap.exists()) continue;

    const data = snap.data() as Record<string, unknown>;
    const storedHash = String(data.inviteKeyHash || '');
    if (storedHash !== exactHash && storedHash !== upperHash) {
      continue;
    }

    if (data.status !== 'pending') {
      sawConsumed = true;
      continue;
    }

    if (data.expiresAtIso) {
      const invExpMs = new Date(String(data.expiresAtIso)).getTime();
      if (!Number.isNaN(invExpMs) && invExpMs <= Date.now()) {
        sawExpired = true;
        continue;
      }
    }

    if (data.allowedEmailHash && emailHash && data.allowedEmailHash !== emailHash) {
      sawWrongEmail = true;
      continue;
    }

    return {
      status: 'valid',
      inviteRef: candidate.ref,
      inviteData: data,
      matchedKeyHash: storedHash,
    };
  }

  if (sawConsumed) return { status: 'consumed' };
  if (sawExpired) return { status: 'expired' };
  if (sawWrongEmail) return { status: 'wrong_email' };
  return { status: 'not_found' };
}

export function generateAdminCode(): string {
  const num = Math.floor(100 + Math.random() * 900);
  return `ADM-${num}`;
}

export function generateOperatorCode(): string {
  const num = Math.floor(1000 + Math.random() * 9000);
  return `OP-${num}`;
}

export function generateAccessKey(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const pick = (len: number) =>
    Array.from({ length: len }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join('');
  return `EDU-${pick(4)}-${pick(4)}`;
}

type SessionVerifyRole = 'admin' | 'operator' | 'developer' | 'renewal_pending' | 'registration_receipt';

function saveVerifiedSessionMarker(
  uid: string,
  role: SessionVerifyRole,
  schoolId?: string,
  operatorId?: string
) {
  try {
    sessionStorage.setItem(
      SESSION_VERIFY_KEY,
      JSON.stringify({
        uid,
        role,
        ...(schoolId ? { schoolId } : {}),
        ...(operatorId ? { operatorId } : {}),
      })
    );
  } catch {
    // Ignore storage errors
  }
}

function readVerifiedSessionMarker(): {
  uid: string;
  role: SessionVerifyRole;
  schoolId?: string;
  operatorId?: string;
} | null {
  try {
    const raw = sessionStorage.getItem(SESSION_VERIFY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      uid?: string;
      role?: SessionVerifyRole;
      schoolId?: string;
      operatorId?: string;
    };
    if (
      parsed.uid &&
      (parsed.role === 'admin' ||
        parsed.role === 'operator' ||
        parsed.role === 'developer' ||
        parsed.role === 'renewal_pending' ||
        parsed.role === 'registration_receipt')
    ) {
      return {
        uid: parsed.uid,
        role: parsed.role,
        schoolId: typeof parsed.schoolId === 'string' ? parsed.schoolId : undefined,
        operatorId: typeof parsed.operatorId === 'string' ? parsed.operatorId : undefined,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function clearVerifiedSessionMarker() {
  try {
    sessionStorage.removeItem(SESSION_VERIFY_KEY);
  } catch {
    // Ignore
  }
}

let activeAuthFlowsCount = 0;

async function runWithAuthFlowGuard<T>(fn: () => Promise<T>): Promise<T> {
  activeAuthFlowsCount += 1;
  try {
    return await fn();
  } finally {
    activeAuthFlowsCount = Math.max(0, activeAuthFlowsCount - 1);
  }
}

export function maskAccessKey(rawKey: string): string {
  return rawKey.trim().slice(0, 64);
}

export function detectCardBrand(digits: string): string {
  if (/^4/.test(digits)) return 'Visa';
  if (/^(5[1-5]|2[2-7])/.test(digits)) return 'Mastercard';
  if (/^(4011|4312|4389|5041|5066|509|6277|6362|6363|650|6516|6550)/.test(digits)) return 'Elo';
  if (/^3[47]/.test(digits)) return 'Amex';
  if (/^(606282|3841)/.test(digits)) return 'Hipercard';
  return 'Cartão Bancário';
}

export function generateBankConfirmationCode(method: BillingPaymentMethod): string {
  const prefix = method === 'pix' ? 'BKO-PIX' : method === 'debit_card' ? 'BKO-DEB' : 'BKO-CRD';
  const token = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `${prefix}-${token}`;
}

export function buildLicenseStatusInfo(
  lockData: Record<string, unknown>,
  explicitSchoolId?: string
): LicenseStatusInfo {
  let expiresAtIso =
    typeof lockData.licenseExpiresAtIso === 'string' && lockData.licenseExpiresAtIso.length >= 10
      ? lockData.licenseExpiresAtIso
      : '';

  if (!expiresAtIso) {
    const createdMs =
      lockData.createdAt instanceof Timestamp ? lockData.createdAt.toMillis() : Date.now();
    expiresAtIso = new Date(createdMs + THIRTY_DAYS_MS).toISOString();
  }

  const expiresMs = new Date(expiresAtIso).getTime();
  const diffMs = expiresMs - Date.now();
  const isExpired = Number.isNaN(expiresMs) || diffMs <= 0;
  const daysRemaining = isExpired ? 0 : Math.ceil(diffMs / (24 * 60 * 60 * 1000));

  const rawMethod = lockData.lastPaymentMethod;
  const lastPaymentMethod: LicenseStatusInfo['lastPaymentMethod'] =
    rawMethod === 'credit_card' ||
    rawMethod === 'credit_recurring' ||
    rawMethod === 'debit_card' ||
    rawMethod === 'pix'
      ? rawMethod
      : 'initial_key';

  return {
    schoolId:
      explicitSchoolId ||
      (typeof lockData.schoolId === 'string' && lockData.schoolId ? lockData.schoolId : undefined),
    adminCode: String(lockData.adminCode || 'ADM-001'),
    schoolName: String(lockData.schoolName || 'EDURADAR - Gestão e controle educacional'),
    licenseExpiresAtIso: expiresAtIso,
    daysRemaining,
    isExpired,
    keyBlocked: Boolean(lockData.keyBlocked),
    blockedReason:
      typeof lockData.blockedReason === 'string' && lockData.blockedReason
        ? lockData.blockedReason
        : undefined,
    recurringCreditEnabled: Boolean(lockData.recurringCreditEnabled),
    lastPaymentMethod,
    lastPaymentDateIso:
      typeof lockData.lastPaymentDateIso === 'string' && lockData.lastPaymentDateIso
        ? lockData.lastPaymentDateIso
        : undefined,
  };
}

function parseSchoolDoc(id: string, data: Record<string, unknown>, isLegacySingleLock = false): SchoolRecord {
  const lic = buildLicenseStatusInfo(data, id);
  return {
    id,
    schoolId: String(data.schoolId || id),
    schoolName: String(data.schoolName || 'EDURADAR - Gestão e controle educacional'),
    inepCode: String(data.inepCode || ''),
    cnpj: String(data.cnpj || ''),
    city: String(data.city || ''),
    state: String(data.state || ''),
    phone: String(data.phone || ''),
    contactEmail: String(data.contactEmail || data.adminEmail || ''),
    adminUid: String(data.adminUid || data.primaryAdminUid || ''),
    adminName: String(data.adminName || 'Administrador Escolar'),
    adminEmail: String(data.adminEmail || ''),
    adminCode: String(data.adminCode || 'ADM-001'),
    roleTitle: String(data.roleTitle || 'Diretor(a) Escolar'),
    licenseExpiresAtIso: lic.licenseExpiresAtIso,
    daysRemaining: lic.daysRemaining,
    isExpired: lic.isExpired,
    recurringCreditEnabled: Boolean(data.recurringCreditEnabled),
    lastPaymentMethod: lic.lastPaymentMethod,
    lastPaymentDateIso: String(data.lastPaymentDateIso || ''),
    lastPaymentId: String(data.lastPaymentId || ''),
    keyBlocked: Boolean(data.keyBlocked),
    blockedReason: String(data.blockedReason || ''),
    active: data.active !== undefined ? Boolean(data.active) : !lic.keyBlocked,
    studentsCount: Number(data.studentsCount || 0),
    classroomsCount: Number(data.classroomsCount || 0),
    operatorsCount: Number(data.operatorsCount || 0),
    criticalStudentsCount: Number(data.criticalStudentsCount || 0),
    activeBuscaCasesCount: Number(data.activeBuscaCasesCount || 0),
    averageAttendance: Number(data.averageAttendance || 0),
    lastActivityAtIso: String(data.lastActivityAtIso || ''),
    passwordConfigured: Boolean(data.passwordConfigured || data.loginPasswordHash),
    passwordUpdatedAtIso:
      typeof data.passwordUpdatedAtIso === 'string' ? data.passwordUpdatedAtIso : undefined,
    createdAt: formatTimestamp(data.createdAt) || 'Agora',
    updatedAt: formatTimestamp(data.updatedAt) || 'Agora',
    isLegacySingleLock,
  };
}

function parseOperatorDoc(id: string, data: Record<string, unknown>): OperatorAccount {
  return {
    id,
    schoolId: typeof data.schoolId === 'string' && data.schoolId ? data.schoolId : undefined,
    schoolName: typeof data.schoolName === 'string' && data.schoolName ? data.schoolName : undefined,
    name: String(data.name || ''),
    email: String(data.email || ''),
    operatorCode: String(data.operatorCode || ''),
    accessKeyHash: typeof data.accessKeyHash === 'string' ? data.accessKeyHash : '',
    accessKeyPlain:
      typeof data.accessKeyPlain === 'string' && data.accessKeyPlain
        ? data.accessKeyPlain
        : undefined,
    hasAccessKey: Boolean(data.accessKeyHash),
    phone: String(data.phone || ''),
    roleCategory: data.roleCategory as OperatorRoleCategory,
    roleTitle: String(data.roleTitle || ''),
    allowedModules: Array.isArray(data.allowedModules)
      ? Array.from(
          new Set(
            (data.allowedModules as string[]).map((m) =>
              m === 'family' ? 'external_notifications' : m
            )
          )
        ).filter((m): m is ModulePermissionId =>
          OPERATOR_ALLOWED_MODULES.includes(m as ModulePermissionId)
        )
      : ['attendance'],
    assignedClassIds: Array.isArray(data.assignedClassIds)
      ? (data.assignedClassIds as string[])
      : [],
    active: Boolean(data.active),
    linkedUid: String(data.linkedUid || ''),
    lastLoginAt: formatTimestamp(data.lastLoginAt),
    createdBy: String(data.createdBy || ''),
    createdByEmail: String(data.createdByEmail || ''),
    createdAt: formatTimestamp(data.createdAt),
    updatedAt: formatTimestamp(data.updatedAt),
  };
}

export function formatCurrencyBrl(cents: number): string {
  return (cents / 100).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });
}

// Preserved as harmless compatibility helpers (multi-school mode does not block new registrations)
export function getAdminLockHint(): boolean {
  return false;
}

export function setAdminLockHint(locked: boolean) {
  try {
    if (!locked) {
      localStorage.removeItem(ADMIN_LOCK_HINT_KEY);
    }
  } catch {
    // Ignore
  }
}

async function writeAuditLog(params: {
  schoolId?: string;
  action: OperatorAuditAction;
  actorUid: string;
  actorEmail: string;
  targetOperatorId: string;
  targetEmail: string;
  summary: string;
}) {
  const logId = sanitizeId(`log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
  const path = `operatorAuditLogs/${logId}`;
  try {
    const payload: Record<string, unknown> = {
      action: params.action,
      actorUid: sanitizeId(params.actorUid),
      actorEmail: params.actorEmail.trim().toLowerCase().slice(0, 160),
      targetOperatorId: params.targetOperatorId.slice(0, 128),
      targetEmail: params.targetEmail.trim().toLowerCase().slice(0, 160),
      summary: params.summary.trim().slice(0, 300),
      createdAt: serverTimestamp(),
    };
    if (params.schoolId) {
      payload.schoolId = sanitizeId(params.schoolId);
    }
    await setDoc(doc(db, 'operatorAuditLogs', logId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

async function findOperatorsByEmail(email: string): Promise<OperatorAccount[]> {
  const normalized = email.trim().toLowerCase();
  const path = 'operators';
  try {
    const q = query(collection(db, 'operators'), where('email', '==', normalized));
    const snap = await getDocs(q);
    return snap.docs.map((docSnap) =>
      parseOperatorDoc(docSnap.id, docSnap.data() as Record<string, unknown>)
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

async function findAdminOperatorsByEmail(
  adminUid: string,
  email: string,
  schoolId: string
): Promise<OperatorAccount[]> {
  const normalized = email.trim().toLowerCase();
  try {
    const q = query(
      collection(db, 'operators'),
      where('createdBy', '==', sanitizeId(adminUid)),
      where('schoolId', '==', sanitizeId(schoolId))
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => parseOperatorDoc(d.id, d.data() as Record<string, unknown>))
      .filter((op) => op.email.toLowerCase() === normalized);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'operators');
  }
}

async function findAdminOperatorsByCode(
  adminUid: string,
  operatorCode: string,
  schoolId: string
): Promise<OperatorAccount[]> {
  const normalizedCode = operatorCode.trim().toUpperCase();
  try {
    const q = query(
      collection(db, 'operators'),
      where('createdBy', '==', sanitizeId(adminUid)),
      where('schoolId', '==', sanitizeId(schoolId))
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => parseOperatorDoc(d.id, d.data() as Record<string, unknown>))
      .filter((op) => op.operatorCode.toUpperCase() === normalizedCode);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'operators');
  }
}

async function syncSchoolOperatorsCount(schoolId: string | undefined, adminUid: string): Promise<void> {
  if (!schoolId || schoolId === 'legacy-lock') return;
  try {
    const cleanSchoolId = sanitizeId(schoolId);
    const q = query(
      collection(db, 'operators'),
      where('createdBy', '==', sanitizeId(adminUid)),
      where('schoolId', '==', cleanSchoolId)
    );
    const snap = await getDocs(q);
    await updateDoc(doc(db, 'schools', cleanSchoolId), {
      operatorsCount: snap.size,
      lastActivityAtIso: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking counter update
  }
}

async function ensureOperatorSchoolMembership(params: {
  uid: string;
  email: string;
  schoolId?: string;
  operatorDocId: string;
  staleSchoolIds?: string[];
}): Promise<SchoolRecord | null> {
  const uid = sanitizeId(params.uid);
  const email = params.email.trim().toLowerCase().slice(0, 160);
  const cleanTargetSchoolId = params.schoolId ? sanitizeId(params.schoolId) : '';

  if (Array.isArray(params.staleSchoolIds) && params.staleSchoolIds.length > 0) {
    for (const staleId of params.staleSchoolIds) {
      const cleanStaleId = sanitizeId(staleId);
      if (cleanStaleId && cleanStaleId !== cleanTargetSchoolId && cleanStaleId !== 'legacy-lock') {
        try {
          await deleteDoc(doc(db, 'schools', cleanStaleId, 'members', uid));
        } catch {
          // Best-effort cleanup of prior school membership
        }
      }
    }
  }

  if (cleanTargetSchoolId) {
    const memberRef = doc(db, 'schools', cleanTargetSchoolId, 'members', uid);
    await setDoc(memberRef, {
      uid,
      schoolId: cleanTargetSchoolId,
      operatorDocId: sanitizeId(params.operatorDocId),
      email,
      updatedAt: serverTimestamp(),
    });
    const schoolSnap = await getDoc(doc(db, 'schools', cleanTargetSchoolId));
    if (schoolSnap.exists()) {
      return parseSchoolDoc(schoolSnap.id, schoolSnap.data() as Record<string, unknown>);
    }
  }
  return null;
}

export const AuthRbacService = {
  onAuthChanged(callback: (user: User | null) => void): () => void {
    return onAuthStateChanged(auth, callback);
  },

  /**
   * Authenticates the Application Developer privately requiring:
   * - Developer ID (maicomsilva)
   * - Developer Password
   * - Developer Google Email (prof.maicom@gmail.com)
   */
  async signInDeveloperPortal(params: {
    developerId: string;
    email: string;
    password: string;
  }): Promise<{
    ok: boolean;
    developerEmail?: string;
    status?: DeveloperAdminStatus;
    errorMessage?: string;
  }> {
    const cleanId = params.developerId.trim().toLowerCase();
    const cleanEmail = params.email.trim().toLowerCase();
    const cleanPassword = params.password.trim();

    if (cleanId.length < 3 || cleanId.length > 64) {
      return { ok: false, errorMessage: 'Informe o ID do Desenvolvedor.' };
    }
    if (!cleanEmail.includes('@')) {
      return { ok: false, errorMessage: 'Informe o e-mail do Desenvolvedor.' };
    }
    if (cleanEmail !== BOOTSTRAPPED_ADMIN_EMAIL) {
      return {
        ok: false,
        errorMessage: 'E-mail não autorizado para o console do desenvolvedor.',
      };
    }
    if (cleanPassword.length < 6 || cleanPassword.length > 64) {
      return { ok: false, errorMessage: 'Informe a senha do Desenvolvedor (mínimo 6 caracteres).' };
    }

    return runWithAuthFlowGuard(async () => {
      const result = await signInWithPopup(auth, googleProvider);
      const firebaseUser = result.user;
      const googleEmail = (firebaseUser.email || '').trim().toLowerCase();

      if (!firebaseUser.emailVerified || googleEmail !== BOOTSTRAPPED_ADMIN_EMAIL) {
        await signOut(auth);
        return {
          ok: false,
          errorMessage: `Acesso restrito ao desenvolvedor (${BOOTSTRAPPED_ADMIN_EMAIL}). A conta autenticada (${googleEmail || 'desconhecida'}) não tem permissão.`,
        };
      }

      const providedIdHash = await sha256Hex(cleanId);
      const providedPwHash = await sha256Hex(cleanPassword);
      const secretRef = doc(db, 'systemConfig', 'developerSecret');

      let secretSnap;
      try {
        secretSnap = await getDoc(secretRef);
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, 'systemConfig/developerSecret');
      }

      if (secretSnap.exists() && typeof secretSnap.data()?.developerIdHash === 'string') {
        const data = secretSnap.data();
        if (data.developerIdHash !== providedIdHash || data.secretKeyHash !== providedPwHash) {
          await signOut(auth);
          return {
            ok: false,
            errorMessage: 'ID ou Senha do Desenvolvedor inválidos. Acesso negado.',
          };
        }
      } else {
        if (providedIdHash !== DEFAULT_DEV_ID_HASH || providedPwHash !== DEFAULT_DEV_PASSWORD_HASH) {
          await signOut(auth);
          return {
            ok: false,
            errorMessage: 'Credenciais do Desenvolvedor inválidas (verifique ID, E-mail e Senha).',
          };
        }

        const existingData = secretSnap.exists() ? secretSnap.data() : null;
        try {
          if (existingData) {
            await setDoc(secretRef, {
              developerUid: sanitizeId(firebaseUser.uid),
              developerIdHash: providedIdHash,
              secretKeyHash: providedPwHash,
              createdAt:
                existingData.createdAt instanceof Timestamp
                  ? existingData.createdAt
                  : serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } else {
            await setDoc(secretRef, {
              developerUid: sanitizeId(firebaseUser.uid),
              developerIdHash: providedIdHash,
              secretKeyHash: providedPwHash,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, 'systemConfig/developerSecret');
        }
      }

      saveVerifiedSessionMarker(firebaseUser.uid, 'developer');
      const status = await this.getDeveloperAdminStatus();
      return {
        ok: true,
        developerEmail: googleEmail,
        status,
      };
    });
  },

  async updateDeveloperSecretKey(params: {
    currentSecretKey: string;
    newSecretKey: string;
  }): Promise<void> {
    const user = auth.currentUser;
    const email = (user?.email || '').trim().toLowerCase();
    if (!user || !user.emailVerified || email !== BOOTSTRAPPED_ADMIN_EMAIL) {
      throw new Error('Sessão de desenvolvedor inválida.');
    }

    const cleanCurrent = params.currentSecretKey.trim();
    const cleanNew = params.newSecretKey.trim();
    if (cleanNew.length < 6 || cleanNew.length > 64) {
      throw new Error('A nova Senha do Desenvolvedor deve ter entre 6 e 64 caracteres.');
    }

    const secretRef = doc(db, 'systemConfig', 'developerSecret');
    const secretSnap = await getDoc(secretRef);
    const currentHash = await sha256Hex(cleanCurrent);
    if (secretSnap.exists()) {
      if (secretSnap.data()?.secretKeyHash !== currentHash) {
        throw new Error('A senha atual informada não confere.');
      }
      await updateDoc(secretRef, {
        developerUid: sanitizeId(user.uid),
        developerIdHash: secretSnap.data()?.developerIdHash || DEFAULT_DEV_ID_HASH,
        secretKeyHash: await sha256Hex(cleanNew),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(secretRef, {
        developerUid: sanitizeId(user.uid),
        developerIdHash: DEFAULT_DEV_ID_HASH,
        secretKeyHash: await sha256Hex(cleanNew),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  },

  async getBillingConfig(): Promise<DeveloperBillingConfig | null> {
    if (!auth.currentUser || !auth.currentUser.emailVerified) {
      return null;
    }
    const callerEmail = (auth.currentUser.email || '').trim().toLowerCase();
    try {
      let snap = await getDoc(doc(db, 'billingCheckout', 'pix'));
      if (!snap.exists() && callerEmail === BOOTSTRAPPED_ADMIN_EMAIL) {
        snap = await getDoc(doc(db, 'systemConfig', 'billingConfig'));
      }
      if (!snap.exists()) return null;
      const d = snap.data();
      const rawLink = d.stripePaymentLinkUrl;
      const resolvedLink =
        typeof rawLink === 'string'
          ? normalizeStripePaymentLinkUrl(rawLink)
          : DEFAULT_STRIPE_PAYMENT_LINK_URL;
      return {
        pixKeyType: (d.pixKeyType as PixKeyType) || 'random',
        pixKey: String(d.pixKey || ''),
        beneficiaryName: String(d.beneficiaryName || 'Desenvolvedor EduRadar'),
        monthlyPriceCents: Number(d.monthlyPriceCents || DEFAULT_MONTHLY_PRICE_CENTS),
        defaultExpirationDays: Number(d.defaultExpirationDays || DEFAULT_EXPIRATION_DAYS),
        stripePaymentLinkUrl: resolvedLink,
        pixReminderInstruction:
          typeof d.pixReminderInstruction === 'string'
            ? d.pixReminderInstruction.trim().slice(0, 280)
            : '',
        updatedAt: formatTimestamp(d.updatedAt),
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, 'billingCheckout/pix');
    }
  },

  async verifyGoogleAndLoadPixConfig(
    expectedEmail?: string,
    expectedAdminCode?: string
  ): Promise<{
    billingConfig: DeveloperBillingConfig | null;
    verifiedEmail?: string;
    errorMessage?: string;
  }> {
    return runWithAuthFlowGuard(async () => {
      let firebaseUser = auth.currentUser;
      const targetEmail = (expectedEmail || '').trim().toLowerCase();
      if (firebaseUser && targetEmail && (firebaseUser.email || '').trim().toLowerCase() !== targetEmail) {
        await signOut(auth);
        firebaseUser = null;
      }
      if (!firebaseUser || !firebaseUser.emailVerified) {
        const result = await signInWithPopup(auth, googleProvider);
        firebaseUser = result.user;
      }
      const googleEmail = (firebaseUser.email || '').trim().toLowerCase();
      if (!firebaseUser.emailVerified) {
        await signOut(auth);
        return {
          billingConfig: null,
          errorMessage: 'Sua conta Google precisa estar com e-mail verificado.',
        };
      }
      if (targetEmail && targetEmail !== googleEmail) {
        await signOut(auth);
        return {
          billingConfig: null,
          errorMessage: `O e-mail autenticado (${googleEmail}) não confere com o informado (${targetEmail}).`,
        };
      }

      const normalizedCode = (expectedAdminCode || '').trim().toUpperCase();
      if (normalizedCode && !CODE_REGEX.test(normalizedCode)) {
        await signOut(auth);
        return {
          billingConfig: null,
          errorMessage:
            'O ID do Administrador deve ter 3 a 32 caracteres (letras, números, hífen ou underscore).',
        };
      }

      const uid = sanitizeId(firebaseUser.uid);
      const emailHash = await buildAdminEmailClaimHash(googleEmail);
      const codeHash = normalizedCode ? await buildAdminCodeClaimHash(normalizedCode) : '';

      try {
        const [adminSnap, ownedSchoolsSnap, emailClaimSnap, codeClaimSnap, lockSnap] =
          await Promise.all([
            getDoc(doc(db, 'admins', uid)),
            getDocs(query(collection(db, 'schools'), where('adminUid', '==', uid), limit(5))),
            getDoc(doc(db, 'adminEmailClaims', emailHash)),
            codeHash ? getDoc(doc(db, 'adminCodeClaims', codeHash)) : Promise.resolve(null),
            getDoc(doc(db, 'adminRegistry', 'lock')),
          ]);

        if (!ownedSchoolsSnap.empty) {
          const existingSchool = ownedSchoolsSnap.docs[0].data();
          await signOut(auth);
          return {
            billingConfig: null,
            errorMessage: `Este e-mail Google (${googleEmail}) já está registrado na conta de administrador da escola "${String(existingSchool.schoolName || '')}" (ID: ${String(existingSchool.adminCode || '')}). Não é permitido registrar outra conta administrativa com o mesmo e-mail.`,
          };
        }

        if (adminSnap.exists() || emailClaimSnap.exists()) {
          await signOut(auth);
          return {
            billingConfig: null,
            errorMessage: `Este e-mail Google (${googleEmail}) já está registrado em outra conta de administrador. Utilize outro e-mail Google ou acesse pela aba "Entrar (Login)".`,
          };
        }

        const lockSameCode =
          Boolean(normalizedCode) &&
          lockSnap.exists() &&
          String(lockSnap.data()?.adminCode || '').trim().toUpperCase() === normalizedCode;

        if ((codeClaimSnap && codeClaimSnap.exists()) || lockSameCode) {
          await signOut(auth);
          return {
            billingConfig: null,
            errorMessage: `O ID do Administrador "${normalizedCode}" já está registrado em outra conta de administrador. Informe um ID exclusivo (ex: ADM-002).`,
          };
        }
      } catch (error) {
        await signOut(auth);
        handleFirestoreError(error, OperationType.GET, `admins/${uid}`);
      }

      saveVerifiedSessionMarker(firebaseUser.uid, 'registration_receipt');
      const billingConfig = await this.getBillingConfig();
      return { billingConfig, verifiedEmail: googleEmail };
    });
  },

  async getPublicBillingPlan(): Promise<PublicBillingPlan> {
    try {
      const snap = await getDoc(doc(db, 'publicConfig', 'billingPlan'));
      if (!snap.exists()) {
        return {
          monthlyPriceCents: DEFAULT_MONTHLY_PRICE_CENTS,
          defaultExpirationDays: DEFAULT_EXPIRATION_DAYS,
          beneficiaryName: 'Desenvolvedor EduRadar',
          pixConfigured: false,
          stripePaymentLinkUrl: DEFAULT_STRIPE_PAYMENT_LINK_URL,
          existsInFirestore: false,
        };
      }
      const d = snap.data();
      const rawLink = d.stripePaymentLinkUrl;
      const resolvedLink =
        typeof rawLink === 'string'
          ? normalizeStripePaymentLinkUrl(rawLink)
          : DEFAULT_STRIPE_PAYMENT_LINK_URL;
      return {
        monthlyPriceCents: Number(d.monthlyPriceCents || DEFAULT_MONTHLY_PRICE_CENTS),
        defaultExpirationDays: Number(d.defaultExpirationDays || DEFAULT_EXPIRATION_DAYS),
        beneficiaryName: String(d.beneficiaryName || 'Desenvolvedor EduRadar'),
        pixConfigured: Boolean(d.pixConfigured),
        stripePaymentLinkUrl: resolvedLink,
        pixReminderInstruction:
          typeof d.pixReminderInstruction === 'string'
            ? d.pixReminderInstruction.trim().slice(0, 280)
            : '',
        updatedAt: formatTimestamp(d.updatedAt),
        existsInFirestore: true,
      };
    } catch {
      return {
        monthlyPriceCents: DEFAULT_MONTHLY_PRICE_CENTS,
        defaultExpirationDays: DEFAULT_EXPIRATION_DAYS,
        beneficiaryName: 'Desenvolvedor EduRadar',
        pixConfigured: false,
        stripePaymentLinkUrl: DEFAULT_STRIPE_PAYMENT_LINK_URL,
        pixReminderInstruction: '',
        existsInFirestore: false,
      };
    }
  },

  subscribePublicBillingPlan(onData: (plan: PublicBillingPlan) => void): () => void {
    return onSnapshot(
      doc(db, 'publicConfig', 'billingPlan'),
      (snap) => {
        if (!snap.exists()) {
          onData({
            monthlyPriceCents: DEFAULT_MONTHLY_PRICE_CENTS,
            defaultExpirationDays: DEFAULT_EXPIRATION_DAYS,
            beneficiaryName: 'Desenvolvedor EduRadar',
            pixConfigured: false,
            stripePaymentLinkUrl: DEFAULT_STRIPE_PAYMENT_LINK_URL,
            pixReminderInstruction: '',
            existsInFirestore: false,
          });
          return;
        }
        const d = snap.data();
        const rawLink = d.stripePaymentLinkUrl;
        const resolvedLink =
          typeof rawLink === 'string'
            ? normalizeStripePaymentLinkUrl(rawLink)
            : DEFAULT_STRIPE_PAYMENT_LINK_URL;
        onData({
          monthlyPriceCents: Number(d.monthlyPriceCents || DEFAULT_MONTHLY_PRICE_CENTS),
          defaultExpirationDays: Number(d.defaultExpirationDays || DEFAULT_EXPIRATION_DAYS),
          beneficiaryName: String(d.beneficiaryName || 'Desenvolvedor EduRadar'),
          pixConfigured: Boolean(d.pixConfigured),
          stripePaymentLinkUrl: resolvedLink,
          pixReminderInstruction:
            typeof d.pixReminderInstruction === 'string'
              ? d.pixReminderInstruction.trim().slice(0, 280)
              : '',
          updatedAt: formatTimestamp(d.updatedAt),
          existsInFirestore: true,
        });
      },
      () => {
        // Fallback silently to default plan
      }
    );
  },

  completeRegistrationReceiptLogin(uid: string, schoolId?: string): void {
    saveVerifiedSessionMarker(uid, 'admin', schoolId);
  },

  async saveDeveloperBillingConfig(params: {
    pixKeyType: PixKeyType;
    pixKey: string;
    beneficiaryName: string;
    monthlyPriceCents: number;
    defaultExpirationDays: number;
    stripePaymentLinkUrl?: string;
    pixReminderInstruction?: string;
  }): Promise<DeveloperAdminStatus> {
    const user = auth.currentUser;
    const email = (user?.email || '').trim().toLowerCase();
    if (!user || !user.emailVerified || email !== BOOTSTRAPPED_ADMIN_EMAIL) {
      throw new Error('Apenas o desenvolvedor pode configurar a Chave PIX e o plano.');
    }

    const cleanPixKey = params.pixKey.trim();
    const cleanBeneficiary = params.beneficiaryName.trim() || 'Desenvolvedor EduRadar';
    const priceCents = Math.round(params.monthlyPriceCents);
    const expDays = Math.round(params.defaultExpirationDays || DEFAULT_EXPIRATION_DAYS);

    if (cleanPixKey.length > 140) {
      throw new Error('A Chave PIX deve ter no máximo 140 caracteres.');
    }
    if (cleanBeneficiary.length < 2 || cleanBeneficiary.length > 120) {
      throw new Error('Informe o nome do beneficiário (2 a 120 caracteres).');
    }
    if (Number.isNaN(priceCents) || priceCents < 100 || priceCents > 5000000) {
      throw new Error('O valor mensal deve estar entre R$ 1,00 e R$ 50.000,00.');
    }
    if (Number.isNaN(expDays) || expDays < 1 || expDays > 365) {
      throw new Error('O prazo de expiração deve estar entre 1 e 365 dias.');
    }
    if (
      params.pixReminderInstruction !== undefined &&
      params.pixReminderInstruction.trim().length > 280
    ) {
      throw new Error('A instrução de lembrete deve ter no máximo 280 caracteres.');
    }

    const billingRef = doc(db, 'systemConfig', 'billingConfig');
    const checkoutPixRef = doc(db, 'billingCheckout', 'pix');
    const publicPlanRef = doc(db, 'publicConfig', 'billingPlan');
    const [existingBilling, existingCheckoutPix, existingPublic] = await Promise.all([
      getDoc(billingRef),
      getDoc(checkoutPixRef),
      getDoc(publicPlanRef),
    ]);

    let cleanPaymentLinkUrl = DEFAULT_STRIPE_PAYMENT_LINK_URL;
    if (params.stripePaymentLinkUrl !== undefined) {
      const trimmedLink = params.stripePaymentLinkUrl.trim();
      if (!trimmedLink) {
        cleanPaymentLinkUrl = '';
      } else {
        const normalizedLink = normalizeStripePaymentLinkUrl(trimmedLink);
        if (!normalizedLink) {
          throw new Error(
            'O Link de Pagamento Stripe deve começar com https://buy.stripe.com/ ou https://checkout.stripe.com/.'
          );
        }
        cleanPaymentLinkUrl = normalizedLink;
      }
    } else if (existingBilling.exists()) {
      const prevRaw = existingBilling.data()?.stripePaymentLinkUrl;
      cleanPaymentLinkUrl =
        typeof prevRaw === 'string'
          ? normalizeStripePaymentLinkUrl(prevRaw)
          : DEFAULT_STRIPE_PAYMENT_LINK_URL;
    }

    let cleanReminderInstruction = '';
    if (params.pixReminderInstruction !== undefined) {
      cleanReminderInstruction = params.pixReminderInstruction.trim().slice(0, 280);
    } else if (existingBilling.exists()) {
      const prevReminder = existingBilling.data()?.pixReminderInstruction;
      cleanReminderInstruction =
        typeof prevReminder === 'string' ? prevReminder.trim().slice(0, 280) : '';
    }

    const uid = sanitizeId(user.uid);
    const batch = writeBatch(db);

    const billingFields = {
      pixKeyType: params.pixKeyType,
      pixKey: cleanPixKey,
      beneficiaryName: cleanBeneficiary,
      monthlyPriceCents: priceCents,
      defaultExpirationDays: expDays,
      stripePaymentLinkUrl: cleanPaymentLinkUrl,
      pixReminderInstruction: cleanReminderInstruction,
      updatedByUid: uid,
      updatedAt: serverTimestamp(),
    };

    if (existingBilling.exists()) {
      batch.update(billingRef, billingFields);
    } else {
      batch.set(billingRef, {
        ...billingFields,
        createdAt: serverTimestamp(),
      });
    }

    if (existingCheckoutPix.exists()) {
      batch.update(checkoutPixRef, billingFields);
    } else {
      batch.set(checkoutPixRef, {
        ...billingFields,
        createdAt: serverTimestamp(),
      });
    }

    const publicPayload = {
      monthlyPriceCents: priceCents,
      defaultExpirationDays: expDays,
      beneficiaryName: cleanBeneficiary,
      pixConfigured: cleanPixKey.length > 0,
      stripePaymentLinkUrl: cleanPaymentLinkUrl,
      pixReminderInstruction: cleanReminderInstruction,
      updatedAt: serverTimestamp(),
    };
    if (existingPublic.exists()) {
      batch.update(publicPlanRef, publicPayload);
    } else {
      batch.set(publicPlanRef, publicPayload);
    }

    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'systemConfig/billingConfig');
    }

    await writeAuditLog({
      action: 'developer_billing_updated',
      actorUid: user.uid,
      actorEmail: email,
      targetOperatorId: 'billingConfig',
      targetEmail: '',
      summary: `Desenvolvedor atualizou mensalidade para ${formatCurrencyBrl(priceCents)}, expiração padrão de ${expDays} dias, PIX (${params.pixKeyType}) e Link Stripe.`,
    });

    return this.getDeveloperAdminStatus();
  },

  // =========================================================================
  // MULTI-SCHOOL REGISTRY & OPERATIONAL DATA (DEVELOPER & TENANT ISOLATION)
  // =========================================================================

  async listSchools(): Promise<SchoolRecord[]> {
    try {
      const [schoolsSnap, lockSnap] = await Promise.all([
        getDocs(query(collection(db, 'schools'), orderBy('createdAt', 'desc'), limit(200))),
        getDoc(doc(db, 'adminRegistry', 'lock')),
      ]);

      const schools: SchoolRecord[] = schoolsSnap.docs.map((d) =>
        parseSchoolDoc(d.id, d.data() as Record<string, unknown>, false)
      );

      // Backfill uniqueness claims for legacy schools when Developer inspects registry
      if (
        auth.currentUser?.emailVerified &&
        auth.currentUser.email?.trim().toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL
      ) {
        void Promise.all(
          schools.map((s) =>
            ensureAdminClaimsForSchool({
              schoolId: s.schoolId,
              adminUid: s.adminUid,
              adminCode: s.adminCode,
              adminEmail: s.adminEmail,
            }).catch(() => undefined)
          )
        );
      }

      // Include legacy singleton lock if not yet migrated into /schools
      if (lockSnap.exists()) {
        const ld = lockSnap.data() as Record<string, unknown>;
        const legacyUid = String(ld.primaryAdminUid || '');
        const alreadyInSchools = schools.some((s) => s.adminUid === legacyUid);
        if (!alreadyInSchools && legacyUid) {
          let adminData: Record<string, unknown> = {};
          try {
            const adminSnap = await getDoc(doc(db, 'admins', legacyUid));
            if (adminSnap.exists()) adminData = adminSnap.data();
          } catch {
            // Optional profile
          }
          schools.push(
            parseSchoolDoc(
              'legacy-lock',
              {
                ...ld,
                schoolId: 'legacy-lock',
                adminUid: legacyUid,
                adminName: adminData.displayName || 'Administrador Escolar',
                adminEmail: adminData.email || '',
                roleTitle: adminData.roleTitle || 'Diretor(a) Escolar',
                contactEmail: adminData.email || '',
              },
              true
            )
          );
        }
      }

      return schools;
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'schools');
    }
  },

  async listAllOperatorsForDeveloper(): Promise<OperatorAccount[]> {
    try {
      const q = query(collection(db, 'operators'), orderBy('createdAt', 'desc'), limit(300));
      const snap = await getDocs(q);
      return snap.docs.map((d) => parseOperatorDoc(d.id, d.data() as Record<string, unknown>));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'operators');
    }
  },

  async listAdminInvitesForDeveloper(): Promise<AdminInviteItem[]> {
    try {
      const q = query(collection(db, 'adminInvites'), orderBy('updatedAt', 'desc'), limit(100));
      const snap = await getDocs(q);
      return snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          inviteId: d.id,
          schoolNameHint: String(data.schoolNameHint || ''),
          inviteKeyPreview:
            typeof data.inviteKeyPreview === 'string' && data.inviteKeyPreview
              ? data.inviteKeyPreview
              : undefined,
          defaultAdminCode: String(data.defaultAdminCode || 'ADM-001'),
          restrictedToEmail: Boolean(data.allowedEmailHash),
          expiresAtIso: String(data.expiresAtIso || ''),
          status: data.status === 'consumed' ? 'consumed' : 'pending',
          consumedByUid: String(data.consumedByUid || ''),
          consumedSchoolId: String(data.consumedSchoolId || ''),
          updatedAt: formatTimestamp(data.updatedAt) || 'Agora',
        };
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'adminInvites');
    }
  },

  async createSchoolByDeveloper(params: {
    schoolName: string;
    adminName: string;
    adminEmail: string;
    adminCode: string;
    accessKey: string;
    roleTitle?: string;
    inepCode?: string;
    cnpj?: string;
    city?: string;
    state?: string;
    phone?: string;
    expirationDays?: number;
  }): Promise<{ school: SchoolRecord; accessKey: string }> {
    const user = auth.currentUser;
    const email = (user?.email || '').trim().toLowerCase();
    if (!user || !user.emailVerified || email !== BOOTSTRAPPED_ADMIN_EMAIL) {
      throw new Error('Apenas o desenvolvedor pode cadastrar escolas diretamente.');
    }

    const cleanSchool = params.schoolName.trim();
    const cleanAdminName = params.adminName.trim();
    const cleanAdminEmail = params.adminEmail.trim().toLowerCase();
    const normalizedCode = params.adminCode.trim().toUpperCase();
    const cleanKey = params.accessKey.trim() || generateAccessKey();
    const expDays = Math.min(365, Math.max(1, Math.round(params.expirationDays || DEFAULT_EXPIRATION_DAYS)));

    if (cleanSchool.length < 2 || cleanSchool.length > 120) {
      throw new Error('Informe o nome da escola (2 a 120 caracteres).');
    }
    if (cleanAdminName.length < 2 || cleanAdminName.length > 120) {
      throw new Error('Informe o nome do diretor/administrador da escola.');
    }
    if (!cleanAdminEmail.includes('@') || cleanAdminEmail.length < 5) {
      throw new Error('Informe um e-mail Google válido para o administrador da escola.');
    }
    if (!CODE_REGEX.test(normalizedCode)) {
      throw new Error('O ID Administrativo da escola deve ter 3 a 32 caracteres alfanuméricos.');
    }
    if (cleanKey.length < 6 || cleanKey.length > 64) {
      throw new Error('A Chave de Acesso deve ter entre 6 e 64 caracteres.');
    }

    const codeClaimHash = await buildAdminCodeClaimHash(normalizedCode);
    const emailClaimHash = await buildAdminEmailClaimHash(cleanAdminEmail);
    const [existingSchoolsSnap, codeClaimSnap, emailClaimSnap, lockSnap] = await Promise.all([
      getDocs(query(collection(db, 'schools'), limit(300))),
      getDoc(doc(db, 'adminCodeClaims', codeClaimHash)),
      getDoc(doc(db, 'adminEmailClaims', emailClaimHash)),
      getDoc(doc(db, 'adminRegistry', 'lock')),
    ]);

    const duplicateCodeSchool = existingSchoolsSnap.docs.find(
      (d) => String(d.data().adminCode || '').trim().toUpperCase() === normalizedCode
    );
    const lockDuplicateCode =
      lockSnap.exists() &&
      String(lockSnap.data()?.adminCode || '').trim().toUpperCase() === normalizedCode;
    if (duplicateCodeSchool || codeClaimSnap.exists() || lockDuplicateCode) {
      throw new Error(
        `Já existe uma conta de administrador registrada com o ID "${normalizedCode}". Informe outro ID Administrativo.`
      );
    }

    const duplicateEmailSchool = existingSchoolsSnap.docs.find(
      (d) => String(d.data().adminEmail || '').trim().toLowerCase() === cleanAdminEmail
    );
    if (duplicateEmailSchool || emailClaimSnap.exists()) {
      throw new Error(
        `Já existe uma conta de administrador registrada com o e-mail "${cleanAdminEmail}". Não é permitido repetir o mesmo e-mail em contas diferentes.`
      );
    }

    const syntheticAdminUid = sanitizeId(`pre-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`);
    const schoolId = buildSchoolId(normalizedCode, syntheticAdminUid);
    const accessKeyHash = await sha256Hex(cleanKey);
    const licenseExpiresAtIso = new Date(Date.now() + expDays * 24 * 60 * 60 * 1000).toISOString();
    const keyRecordId = sanitizeId(`key-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);

    // Also create a pending developer invite bound to that email & key so the school admin can log in seamlessly with Google
    const inviteId = sanitizeId(`inv-${accessKeyHash.slice(0, 20)}`);
    const allowedEmailHash = await sha256Hex(cleanAdminEmail);
    const uid = sanitizeId(user.uid);

    const batch = writeBatch(db);
    batch.set(doc(db, 'schools', schoolId), {
      schoolId,
      schoolName: cleanSchool.slice(0, 120),
      inepCode: (params.inepCode || '').trim().slice(0, 24),
      cnpj: (params.cnpj || '').trim().slice(0, 24),
      city: (params.city || '').trim().slice(0, 80),
      state: (params.state || '').trim().toUpperCase().slice(0, 4),
      phone: (params.phone || '').trim().slice(0, 24),
      contactEmail: cleanAdminEmail.slice(0, 160),
      adminUid: syntheticAdminUid,
      adminName: cleanAdminName.slice(0, 120),
      adminEmail: cleanAdminEmail.slice(0, 160),
      adminCode: normalizedCode,
      roleTitle: (() => {
        const cleanRole = (params.roleTitle || '').trim().slice(0, 80);
        return cleanRole.length >= 2 ? cleanRole : 'Diretor(a) Escolar';
      })(),
      accessKeyHash,
      inviteId,
      licenseExpiresAtIso,
      recurringCreditEnabled: false,
      lastPaymentMethod: 'initial_key',
      lastPaymentDateIso: '',
      lastPaymentId: '',
      keyBlocked: false,
      blockedReason: '',
      active: true,
      studentsCount: 0,
      classroomsCount: 0,
      operatorsCount: 0,
      criticalStudentsCount: 0,
      activeBuscaCasesCount: 0,
      averageAttendance: 0,
      lastActivityAtIso: new Date().toISOString(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'adminCodeClaims', codeClaimHash), {
      claimHash: codeClaimHash,
      claimType: 'admin_code',
      ownerUid: syntheticAdminUid,
      schoolId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'adminEmailClaims', emailClaimHash), {
      claimHash: emailClaimHash,
      claimType: 'admin_email',
      ownerUid: syntheticAdminUid,
      schoolId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'adminInvites', inviteId), {
      status: 'pending',
      schoolNameHint: cleanSchool.slice(0, 120),
      inviteKeyPreview: cleanKey.slice(0, 64),
      inviteKeyHash: accessKeyHash,
      allowedEmailHash,
      defaultAdminCode: normalizedCode,
      expiresAtIso: licenseExpiresAtIso,
      issuedByUid: uid,
      consumedByUid: '',
      consumedSchoolId: schoolId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'issuedAccessKeys', keyRecordId), {
      schoolId,
      keyPreview: maskAccessKey(cleanKey),
      keyHash: accessKeyHash,
      source: 'developer_manual',
      adminCode: normalizedCode,
      adminEmail: cleanAdminEmail.slice(0, 160),
      schoolName: cleanSchool.slice(0, 120),
      paymentId: '',
      bankConfirmationCode: '',
      status: 'active',
      blockedReason: '',
      expiresAtIso: licenseExpiresAtIso,
      createdByUid: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'schools', schoolId, 'settings', 'rosterMeta'), {
      schoolId,
      customized: true,
      updatedByUid: uid,
      updatedByEmail: email.slice(0, 160),
      updatedAt: serverTimestamp(),
    });

    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `schools/${schoolId}`);
    }

    await writeAuditLog({
      schoolId,
      action: 'developer_school_created',
      actorUid: user.uid,
      actorEmail: email,
      targetOperatorId: schoolId,
      targetEmail: cleanAdminEmail,
      summary: `Desenvolvedor registrou escola "${cleanSchool}" (ID: ${normalizedCode}) com acesso de ${expDays} dias.`,
    });

    const snap = await getDoc(doc(db, 'schools', schoolId));
    return {
      school: parseSchoolDoc(schoolId, (snap.data() || {}) as Record<string, unknown>),
      accessKey: cleanKey,
    };
  },

  async updateSchoolProfileByDeveloper(
    schoolId: string,
    updates: {
      schoolName?: string;
      inepCode?: string;
      cnpj?: string;
      city?: string;
      state?: string;
      phone?: string;
      contactEmail?: string;
      adminName?: string;
      roleTitle?: string;
      adminCode?: string;
      active?: boolean;
    }
  ): Promise<void> {
    const user = auth.currentUser;
    const email = (user?.email || '').trim().toLowerCase();
    if (!user || !user.emailVerified || email !== BOOTSTRAPPED_ADMIN_EMAIL) {
      throw new Error('Apenas o desenvolvedor pode editar o registro institucional da escola.');
    }

    if (schoolId === 'legacy-lock') {
      throw new Error('Esta escola legada será migrada para o registro completo no próximo login do diretor.');
    }

    const ref = doc(db, 'schools', sanitizeId(schoolId));
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      throw new Error('Registro da escola não encontrado.');
    }

    const patch: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (updates.schoolName !== undefined) {
      const cleanSchool = updates.schoolName.trim().slice(0, 120);
      if (cleanSchool.length < 2) {
        throw new Error('O nome da escola deve ter pelo menos 2 caracteres.');
      }
      patch.schoolName = cleanSchool;
    }
    if (updates.inepCode !== undefined) patch.inepCode = updates.inepCode.trim().slice(0, 24);
    if (updates.cnpj !== undefined) patch.cnpj = updates.cnpj.trim().slice(0, 24);
    if (updates.city !== undefined) patch.city = updates.city.trim().slice(0, 80);
    if (updates.state !== undefined) patch.state = updates.state.trim().toUpperCase().slice(0, 4);
    if (updates.phone !== undefined) patch.phone = updates.phone.trim().slice(0, 24);
    if (updates.contactEmail !== undefined) patch.contactEmail = updates.contactEmail.trim().toLowerCase().slice(0, 160);
    if (updates.adminName !== undefined) {
      const cleanAdmin = updates.adminName.trim().slice(0, 120);
      if (cleanAdmin.length < 2) {
        throw new Error('O nome do administrador deve ter pelo menos 2 caracteres.');
      }
      patch.adminName = cleanAdmin;
    }
    if (updates.roleTitle !== undefined) {
      const cleanRole = updates.roleTitle.trim().slice(0, 80);
      if (cleanRole.length < 2) {
        throw new Error('O cargo do administrador deve ter pelo menos 2 caracteres.');
      }
      patch.roleTitle = cleanRole;
    }
    if (updates.adminCode !== undefined) {
      const code = updates.adminCode.trim().toUpperCase();
      if (!CODE_REGEX.test(code)) {
        throw new Error('ID Administrativo inválido.');
      }
      patch.adminCode = code;
    }
    if (updates.active !== undefined) patch.active = Boolean(updates.active);

    const snapData = snap.data() || {};
    const adminUid = String(snapData.adminUid || '');
    const previousCode = String(snapData.adminCode || '').trim().toUpperCase();
    const cleanSchoolId = sanitizeId(schoolId);
    const nextCode = typeof patch.adminCode === 'string' ? patch.adminCode : previousCode;
    const codeChanged = Boolean(patch.adminCode && nextCode !== previousCode);

    if (codeChanged) {
      const newCodeHash = await buildAdminCodeClaimHash(nextCode);
      const [newClaimSnap, allSchoolsSnap, lockSnap] = await Promise.all([
        getDoc(doc(db, 'adminCodeClaims', newCodeHash)),
        getDocs(query(collection(db, 'schools'), limit(300))),
        getDoc(doc(db, 'adminRegistry', 'lock')),
      ]);
      const conflictingClaim =
        newClaimSnap.exists() && String(newClaimSnap.data()?.schoolId || '') !== cleanSchoolId;
      const conflictingSchool = allSchoolsSnap.docs.find(
        (d) =>
          d.id !== cleanSchoolId &&
          String(d.data().adminCode || '').trim().toUpperCase() === nextCode
      );
      const conflictingLock =
        lockSnap.exists() &&
        String(lockSnap.data()?.primaryAdminUid || '') !== adminUid &&
        String(lockSnap.data()?.adminCode || '').trim().toUpperCase() === nextCode;
      if (conflictingClaim || conflictingSchool || conflictingLock) {
        throw new Error(
          `Já existe outra conta de administrador utilizando o ID "${nextCode}". Escolha outro ID Administrativo.`
        );
      }
    }

    try {
      const batch = writeBatch(db);
      batch.update(ref, patch);

      if (codeChanged) {
        const newCodeHash = await buildAdminCodeClaimHash(nextCode);
        const newClaimRef = doc(db, 'adminCodeClaims', newCodeHash);
        const newClaimSnap = await getDoc(newClaimRef);
        const claimOwner = sanitizeId(adminUid || cleanSchoolId);
        if (previousCode) {
          const oldCodeHash = await buildAdminCodeClaimHash(previousCode);
          const oldClaimRef = doc(db, 'adminCodeClaims', oldCodeHash);
          const oldClaimSnap = await getDoc(oldClaimRef);
          if (oldClaimSnap.exists() && oldClaimSnap.data()?.schoolId === cleanSchoolId) {
            batch.delete(oldClaimRef);
          }
        }
        if (newClaimSnap.exists()) {
          batch.update(newClaimRef, {
            ownerUid: claimOwner,
            schoolId: cleanSchoolId,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(newClaimRef, {
            claimHash: newCodeHash,
            claimType: 'admin_code',
            ownerUid: claimOwner,
            schoolId: cleanSchoolId,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        if (adminUid.startsWith('pre-') && typeof snapData.inviteId === 'string' && snapData.inviteId) {
          const invRef = doc(db, 'adminInvites', sanitizeId(snapData.inviteId));
          const invSnap = await getDoc(invRef);
          if (invSnap.exists() && invSnap.data()?.status === 'pending') {
            batch.update(invRef, {
              defaultAdminCode: nextCode,
              updatedAt: serverTimestamp(),
            });
          }
        }
      }

      if (adminUid && !adminUid.startsWith('pre-')) {
        const adminRef = doc(db, 'admins', sanitizeId(adminUid));
        const adminSnap = await getDoc(adminRef);
        if (adminSnap.exists() && adminSnap.data()?.schoolId === cleanSchoolId) {
          const adminPatch: Record<string, unknown> = {
            updatedAt: serverTimestamp(),
          };
          if (patch.schoolName !== undefined) adminPatch.schoolName = patch.schoolName;
          if (patch.adminName !== undefined) adminPatch.displayName = patch.adminName;
          if (patch.roleTitle !== undefined) adminPatch.roleTitle = patch.roleTitle;
          if (patch.adminCode !== undefined) adminPatch.adminCode = patch.adminCode;
          if (Object.keys(adminPatch).length > 1) {
            batch.update(adminRef, adminPatch);
          }
        }
      }

      await batch.commit();
      await writeAuditLog({
        schoolId,
        action: 'developer_school_updated',
        actorUid: user.uid,
        actorEmail: email,
        targetOperatorId: schoolId,
        targetEmail: String(snapData.adminEmail || ''),
        summary: `Dados institucionais da escola "${String(patch.schoolName || snapData.schoolName || schoolId)}" atualizados pelo desenvolvedor.`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `schools/${schoolId}`);
    }
  },

  async updateSchoolAccessKeyByDeveloper(params: {
    schoolId: string;
    newAccessKey?: string;
    expirationDays?: number;
  }): Promise<{ accessKey: string }> {
    const user = auth.currentUser;
    const email = (user?.email || '').trim().toLowerCase();
    if (!user || !user.emailVerified || email !== BOOTSTRAPPED_ADMIN_EMAIL) {
      throw new Error('Apenas o desenvolvedor pode redefinir a chave de acesso da escola.');
    }

    if (params.schoolId === 'legacy-lock') {
      throw new Error('Esta escola legada será migrada no próximo login do diretor.');
    }

    const cleanSchoolId = sanitizeId(params.schoolId);
    const schoolRef = doc(db, 'schools', cleanSchoolId);
    const schoolSnap = await getDoc(schoolRef);
    if (!schoolSnap.exists()) {
      throw new Error('Registro da escola não encontrado.');
    }

    const schoolData = schoolSnap.data();
    const cleanKey = (params.newAccessKey || '').trim() || generateAccessKey();
    if (cleanKey.length < 6 || cleanKey.length > 64) {
      throw new Error('A Chave de Acesso deve ter entre 6 e 64 caracteres.');
    }

    const accessKeyHash = await sha256Hex(cleanKey);
    const inviteId = sanitizeId(`inv-${accessKeyHash.slice(0, 20)}`);
    const adminEmail = String(schoolData.adminEmail || '').trim().toLowerCase();
    const allowedEmailHash = adminEmail ? await sha256Hex(adminEmail) : '';
    const adminCode = String(schoolData.adminCode || 'ADM-001').toUpperCase();
    const schoolName = String(schoolData.schoolName || 'Escola EduRadar').slice(0, 120);
    const nextExpIso =
      params.expirationDays !== undefined
        ? new Date(
            Date.now() +
              Math.min(365, Math.max(1, Math.round(params.expirationDays))) * 24 * 60 * 60 * 1000
          ).toISOString()
        : typeof schoolData.licenseExpiresAtIso === 'string' &&
            schoolData.licenseExpiresAtIso.length >= 10 &&
            new Date(schoolData.licenseExpiresAtIso).getTime() > Date.now()
          ? schoolData.licenseExpiresAtIso
          : new Date(Date.now() + DEFAULT_EXPIRATION_DAYS * 24 * 60 * 60 * 1000).toISOString();

    const uid = sanitizeId(user.uid);
    const inviteRef = doc(db, 'adminInvites', inviteId);
    const existingInviteSnap = await getDoc(inviteRef);
    const keyRecordId = sanitizeId(`key-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);

    const batch = writeBatch(db);
    batch.update(schoolRef, {
      accessKeyHash,
      inviteId,
      licenseExpiresAtIso: nextExpIso,
      keyBlocked: false,
      blockedReason: '',
      active: true,
      updatedAt: serverTimestamp(),
    });

    if (existingInviteSnap.exists()) {
      batch.update(inviteRef, {
        status: 'pending',
        schoolNameHint: schoolName,
        inviteKeyPreview: cleanKey.slice(0, 64),
        inviteKeyHash: accessKeyHash,
        allowedEmailHash,
        defaultAdminCode: adminCode,
        expiresAtIso: nextExpIso,
        issuedByUid: uid,
        consumedByUid: '',
        consumedSchoolId: cleanSchoolId,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(inviteRef, {
        status: 'pending',
        schoolNameHint: schoolName,
        inviteKeyPreview: cleanKey.slice(0, 64),
        inviteKeyHash: accessKeyHash,
        allowedEmailHash,
        defaultAdminCode: adminCode,
        expiresAtIso: nextExpIso,
        issuedByUid: uid,
        consumedByUid: '',
        consumedSchoolId: cleanSchoolId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(doc(db, 'issuedAccessKeys', keyRecordId), {
      schoolId: cleanSchoolId,
      keyPreview: maskAccessKey(cleanKey),
      keyHash: accessKeyHash,
      source: 'developer_manual',
      adminCode,
      adminEmail: adminEmail.slice(0, 160),
      schoolName,
      paymentId: '',
      bankConfirmationCode: '',
      status: 'active',
      blockedReason: '',
      expiresAtIso: nextExpIso,
      createdByUid: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `schools/${cleanSchoolId}`);
    }

    await writeAuditLog({
      schoolId: cleanSchoolId,
      action: 'developer_school_updated',
      actorUid: user.uid,
      actorEmail: email,
      targetOperatorId: keyRecordId,
      targetEmail: adminEmail,
      summary: `Nova Chave de Acesso administrativa definida pelo desenvolvedor para "${schoolName}".`,
    });

    return { accessKey: cleanKey };
  },

  async deleteSchoolByDeveloper(schoolId: string): Promise<DeveloperAdminStatus> {
    const user = auth.currentUser;
    const email = (user?.email || '').trim().toLowerCase();
    if (!user || !user.emailVerified || email !== BOOTSTRAPPED_ADMIN_EMAIL) {
      throw new Error('Apenas o desenvolvedor pode excluir escolas.');
    }

    if (schoolId === 'legacy-lock') {
      return this.resetAdminOnboardingByDeveloper();
    }

    const cleanId = sanitizeId(schoolId);
    const schoolRef = doc(db, 'schools', cleanId);
    const snap = await getDoc(schoolRef);
    if (!snap.exists()) {
      throw new Error('Escola não encontrada.');
    }

    const data = snap.data();
    const adminUid = String(data.adminUid || '');
    const cleanAdminUid = adminUid && !adminUid.startsWith('pre-') ? sanitizeId(adminUid) : '';
    const schoolName = String(data.schoolName || cleanId);
    const adminEmail = String(data.adminEmail || '').trim().toLowerCase();
    const adminCode = String(data.adminCode || '').trim().toUpperCase();
    const schoolInviteId = typeof data.inviteId === 'string' && data.inviteId ? sanitizeId(data.inviteId) : '';
    const schoolAccessKeyHash = typeof data.accessKeyHash === 'string' ? data.accessKeyHash : '';
    const schoolLastPaymentId = typeof data.lastPaymentId === 'string' ? data.lastPaymentId : '';

    const candidateCodes = new Set<string>();
    if (CODE_REGEX.test(adminCode)) candidateCodes.add(adminCode);
    const candidateEmails = new Set<string>();
    if (adminEmail.includes('@') && adminEmail.length >= 5) candidateEmails.add(adminEmail);

    const checkinRefsToDelete: DocumentReference[] = [];
    const dependentRefsToDelete: DocumentReference[] = [];

    try {
      const [
        membersSnap,
        settingsSnap,
        classroomsSnap,
        studentsSnap,
        buscaTasksSnap,
        operatorsSnap,
        qrSessionsSnap,
        keysBySchoolSnap,
        invitesBySchoolSnap,
        currentInviteSnap,
        lockSnap,
        adminSnap,
        otherOwnedSnap,
      ] = await Promise.all([
        getDocs(collection(db, 'schools', cleanId, 'members')),
        getDocs(collection(db, 'schools', cleanId, 'settings')),
        getDocs(collection(db, 'schools', cleanId, 'classrooms')),
        getDocs(collection(db, 'schools', cleanId, 'students')),
        getDocs(collection(db, 'schools', cleanId, 'buscaRecurringTasks')),
        getDocs(query(collection(db, 'operators'), where('schoolId', '==', cleanId))),
        getDocs(query(collection(db, 'qrSessions'), where('schoolId', '==', cleanId))),
        getDocs(query(collection(db, 'issuedAccessKeys'), where('schoolId', '==', cleanId))),
        getDocs(query(collection(db, 'adminInvites'), where('consumedSchoolId', '==', cleanId))),
        getDoc(doc(db, 'adminInvites', 'current')),
        getDoc(doc(db, 'adminRegistry', 'lock')),
        cleanAdminUid ? getDoc(doc(db, 'admins', cleanAdminUid)) : Promise.resolve(null),
        cleanAdminUid
          ? getDocs(query(collection(db, 'schools'), where('adminUid', '==', cleanAdminUid), limit(20)))
          : Promise.resolve(null),
      ]);

      membersSnap.docs.forEach((d) => dependentRefsToDelete.push(d.ref));
      settingsSnap.docs.forEach((d) => dependentRefsToDelete.push(d.ref));
      classroomsSnap.docs.forEach((d) => dependentRefsToDelete.push(d.ref));
      studentsSnap.docs.forEach((d) => dependentRefsToDelete.push(d.ref));
      buscaTasksSnap.docs.forEach((d) => dependentRefsToDelete.push(d.ref));
      operatorsSnap.docs.forEach((d) => dependentRefsToDelete.push(d.ref));
      keysBySchoolSnap.docs.forEach((d) => dependentRefsToDelete.push(d.ref));

      // Collect QR checkins before deleting parent QR sessions
      if (!qrSessionsSnap.empty) {
        const checkinSnaps = await Promise.all(
          qrSessionsSnap.docs.map((qs) => getDocs(collection(db, 'qrSessions', qs.id, 'checkins')))
        );
        checkinSnaps.forEach((cs) => cs.docs.forEach((cd) => checkinRefsToDelete.push(cd.ref)));
        qrSessionsSnap.docs.forEach((qs) => dependentRefsToDelete.push(qs.ref));
      }

      // Collect all adminInvites & key hashes tied to this school or its deleted admin
      const revokedKeyHashes = new Set<string>();
      if (schoolAccessKeyHash) revokedKeyHashes.add(schoolAccessKeyHash);

      invitesBySchoolSnap.docs.forEach((d) => {
        dependentRefsToDelete.push(d.ref);
        const kh = d.data()?.inviteKeyHash;
        if (typeof kh === 'string' && kh) revokedKeyHashes.add(kh);
      });

      if (schoolInviteId) {
        const specificInvSnap = await getDoc(doc(db, 'adminInvites', schoolInviteId));
        if (specificInvSnap.exists()) {
          dependentRefsToDelete.push(specificInvSnap.ref);
          const kh = specificInvSnap.data()?.inviteKeyHash;
          if (typeof kh === 'string' && kh) revokedKeyHashes.add(kh);
        }
      }

      const remainingOwnedSchools = otherOwnedSnap
        ? otherOwnedSnap.docs.filter((d) => d.id !== cleanId)
        : [];

      if (currentInviteSnap.exists()) {
        const curInvData = currentInviteSnap.data();
        const matchesCurInvite =
          curInvData.consumedSchoolId === cleanId ||
          (cleanAdminUid &&
            remainingOwnedSchools.length === 0 &&
            curInvData.consumedByUid === cleanAdminUid);
        if (matchesCurInvite) {
          dependentRefsToDelete.push(currentInviteSnap.ref);
          const kh = curInvData.inviteKeyHash;
          if (typeof kh === 'string' && kh) revokedKeyHashes.add(kh);
        }
      }

      // Clean any pending email-bound invites for this admin email so deleted admin must register anew
      if (candidateEmails.size > 0 && remainingOwnedSchools.length === 0) {
        const emailHashes = await Promise.all(Array.from(candidateEmails).map((em) => sha256Hex(em)));
        const pendingByEmailSnaps = await Promise.all(
          emailHashes.map((eh) =>
            getDocs(query(collection(db, 'adminInvites'), where('allowedEmailHash', '==', eh)))
          )
        );
        pendingByEmailSnaps.forEach((ps) => {
          ps.docs.forEach((d) => {
            const invSchool = String(d.data()?.consumedSchoolId || '');
            if (!invSchool || invSchool === cleanId) {
              dependentRefsToDelete.push(d.ref);
              const kh = d.data()?.inviteKeyHash;
              if (typeof kh === 'string' && kh) revokedKeyHashes.add(kh);
            }
          });
        });
      }

      // Clean issuedAccessKeys matched by revoked keyHashes or lastPaymentId (when unlinked or pointing to cleanId)
      if (revokedKeyHashes.size > 0) {
        const keysByHashSnaps = await Promise.all(
          Array.from(revokedKeyHashes).map((kh) =>
            getDocs(query(collection(db, 'issuedAccessKeys'), where('keyHash', '==', kh)))
          )
        );
        keysByHashSnaps.forEach((ks) => {
          ks.docs.forEach((d) => {
            const kSchool = String(d.data()?.schoolId || '');
            if (!kSchool || kSchool === cleanId) {
              dependentRefsToDelete.push(d.ref);
            }
          });
        });
      }
      if (schoolLastPaymentId) {
        const keysByPaySnap = await getDocs(
          query(collection(db, 'issuedAccessKeys'), where('paymentId', '==', schoolLastPaymentId))
        );
        keysByPaySnap.docs.forEach((d) => {
          const kSchool = String(d.data()?.schoolId || '');
          if (!kSchool || kSchool === cleanId) {
            dependentRefsToDelete.push(d.ref);
          }
        });
      }

      // Clean legacy/untagged operators created by this admin if no other schools remain
      if (cleanAdminUid && remainingOwnedSchools.length === 0) {
        const opsByAdminSnap = await getDocs(
          query(collection(db, 'operators'), where('createdBy', '==', cleanAdminUid))
        );
        opsByAdminSnap.docs.forEach((d) => {
          const opSchool = String(d.data()?.schoolId || '');
          if (!opSchool || opSchool === cleanId) {
            dependentRefsToDelete.push(d.ref);
          }
        });
      }

      // Clean admins/{adminUid} record when no other schools belong to this admin
      if (adminSnap && adminSnap.exists()) {
        const aData = adminSnap.data();
        const aEmail = String(aData?.email || '').trim().toLowerCase();
        const aCode = String(aData?.adminCode || '').trim().toUpperCase();
        if (aEmail.includes('@') && aEmail.length >= 5) candidateEmails.add(aEmail);
        if (CODE_REGEX.test(aCode)) candidateCodes.add(aCode);

        if (remainingOwnedSchools.length === 0 || aData?.schoolId === cleanId) {
          if (remainingOwnedSchools.length === 0) {
            dependentRefsToDelete.push(adminSnap.ref);
          }
        }
      }

      // Clean legacy singleton adminRegistry/lock if it belongs to this deleted school/admin
      if (lockSnap.exists()) {
        const lockData = lockSnap.data();
        const lockCode = String(lockData?.adminCode || '').trim().toUpperCase();
        const lockUid = String(lockData?.primaryAdminUid || '');
        const lockMatches =
          (cleanAdminUid && lockUid === cleanAdminUid) ||
          (CODE_REGEX.test(adminCode) && lockCode === adminCode);
        if (lockMatches) {
          if (CODE_REGEX.test(lockCode)) candidateCodes.add(lockCode);
          dependentRefsToDelete.push(lockSnap.ref);
        }
      }

      // Clean uniqueness claims (adminCodeClaims / adminEmailClaims) owned by this school
      await Promise.all([
        ...Array.from(candidateCodes).map(async (code) => {
          const codeHash = await buildAdminCodeClaimHash(code);
          const codeClaimRef = doc(db, 'adminCodeClaims', codeHash);
          const codeClaimSnap = await getDoc(codeClaimRef);
          if (codeClaimSnap.exists()) {
            const cData = codeClaimSnap.data();
            if (
              cData?.schoolId === cleanId ||
              (!cData?.schoolId && cleanAdminUid && cData?.ownerUid === cleanAdminUid)
            ) {
              dependentRefsToDelete.push(codeClaimRef);
            }
          }
        }),
        ...Array.from(candidateEmails).map(async (em) => {
          const emailHash = await buildAdminEmailClaimHash(em);
          const emailClaimRef = doc(db, 'adminEmailClaims', emailHash);
          const emailClaimSnap = await getDoc(emailClaimRef);
          if (emailClaimSnap.exists()) {
            const eData = emailClaimSnap.data();
            if (
              eData?.schoolId === cleanId ||
              (!eData?.schoolId && cleanAdminUid && eData?.ownerUid === cleanAdminUid)
            ) {
              dependentRefsToDelete.push(emailClaimRef);
            }
          }
        }),
      ]);

      // Delete QR checkins first, then all dependent docs + school doc itself
      await commitDeleteRefsInBatches(checkinRefsToDelete);
      dependentRefsToDelete.push(schoolRef);
      await commitDeleteRefsInBatches(dependentRefsToDelete);

      // Update admins/{uid} pointer only if another school unexpectedly remained
      if (adminSnap && adminSnap.exists() && remainingOwnedSchools.length > 0 && adminSnap.data()?.schoolId === cleanId) {
        const nextSchool = remainingOwnedSchools[0];
        await updateDoc(adminSnap.ref, {
          schoolId: nextSchool.id,
          schoolName: String(nextSchool.data()?.schoolName || nextSchool.id).slice(0, 120),
          adminCode: String(nextSchool.data()?.adminCode || adminCode),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `schools/${cleanId}`);
    }

    setAdminLockHint(false);
    const activeMarker = readVerifiedSessionMarker();
    if (activeMarker?.schoolId === cleanId) {
      clearVerifiedSessionMarker();
    }

    await writeAuditLog({
      schoolId: cleanId,
      action: 'developer_school_deleted',
      actorUid: user.uid,
      actorEmail: email,
      targetOperatorId: cleanId,
      targetEmail: adminEmail,
      summary: `Desenvolvedor excluiu permanentemente a escola "${schoolName}" (${cleanId}), operadores, chaves e vínculo administrativo. Acesso liberado apenas mediante novo cadastro.`,
    });

    return this.getDeveloperAdminStatus();
  },

  async syncSchoolOperationalMetrics(
    schoolId: string | undefined,
    metrics: {
      studentsCount: number;
      classroomsCount: number;
      criticalStudentsCount: number;
      activeBuscaCasesCount: number;
      averageAttendance: number;
    }
  ): Promise<void> {
    if (!schoolId || schoolId === 'legacy-lock' || !auth.currentUser?.emailVerified) return;
    const cleanId = sanitizeId(schoolId);
    try {
      await updateDoc(doc(db, 'schools', cleanId), {
        studentsCount: Math.max(0, Math.round(metrics.studentsCount)),
        classroomsCount: Math.max(0, Math.round(metrics.classroomsCount)),
        criticalStudentsCount: Math.max(0, Math.round(metrics.criticalStudentsCount)),
        activeBuscaCasesCount: Math.max(0, Math.round(metrics.activeBuscaCasesCount)),
        averageAttendance: Math.min(100, Math.max(0, Number(metrics.averageAttendance.toFixed(1)))),
        lastActivityAtIso: new Date().toISOString(),
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Non-blocking metrics sync
    }
  },

  parseBillingPaymentDoc(id: string, data: Record<string, unknown>): BillingPaymentRecord & { _sortMs: number } {
    const rawCreatedAt = data.createdAt;
    const createdDate =
      rawCreatedAt instanceof Timestamp
        ? rawCreatedAt.toDate()
        : typeof data.periodStartIso === 'string' && data.periodStartIso
          ? new Date(data.periodStartIso)
          : new Date();
    const sortMs = Number.isNaN(createdDate.getTime()) ? 0 : createdDate.getTime();
    const createdAtIso =
      rawCreatedAt instanceof Timestamp
        ? rawCreatedAt.toDate().toISOString()
        : typeof data.periodStartIso === 'string' && data.periodStartIso
          ? data.periodStartIso
          : new Date().toISOString();

    return {
      id,
      schoolId: typeof data.schoolId === 'string' ? data.schoolId : undefined,
      payerUid: String(data.payerUid || ''),
      payerEmail: String(data.payerEmail || ''),
      adminCode: String(data.adminCode || ''),
      schoolName: String(data.schoolName || ''),
      amountCents: Number(data.amountCents || DEFAULT_MONTHLY_PRICE_CENTS),
      paymentMethod: data.paymentMethod as BillingPaymentMethod,
      recurringEnabled: Boolean(data.recurringEnabled),
      cardBrand: String(data.cardBrand || ''),
      cardHolder: String(data.cardHolder || ''),
      cardExpiry: String(data.cardExpiry || ''),
      cardLast4: String(data.cardLast4 || ''),
      pixKeyUsed: String(data.pixKeyUsed || ''),
      txId: String(data.txId || ''),
      bankConfirmationCode: String(data.bankConfirmationCode || data.txId || ''),
      generatedKeyId: String(data.generatedKeyId || ''),
      status: 'paid',
      periodStartIso: String(data.periodStartIso || ''),
      periodEndIso: String(data.periodEndIso || ''),
      createdAt: formatTimestamp(rawCreatedAt as Timestamp) || 'Agora',
      createdAtIso,
      paymentGateway: (data.paymentGateway as PaymentGatewayType) || undefined,
      stripePaymentIntentId:
        typeof data.stripePaymentIntentId === 'string' ? data.stripePaymentIntentId : undefined,
      stripeSubscriptionId:
        typeof data.stripeSubscriptionId === 'string' ? data.stripeSubscriptionId : undefined,
      stripeCustomerId:
        typeof data.stripeCustomerId === 'string' ? data.stripeCustomerId : undefined,
      receiptUrl: typeof data.receiptUrl === 'string' ? data.receiptUrl : undefined,
      invoiceId: typeof data.invoiceId === 'string' ? data.invoiceId : undefined,
      invoiceNumber: typeof data.invoiceNumber === 'string' ? data.invoiceNumber : undefined,
      hostedInvoiceUrl:
        typeof data.hostedInvoiceUrl === 'string' ? data.hostedInvoiceUrl : undefined,
      invoicePdf: typeof data.invoicePdf === 'string' ? data.invoicePdf : undefined,
      taxAmountCents: typeof data.taxAmountCents === 'number' ? data.taxAmountCents : undefined,
      receiptFileName: typeof data.receiptFileName === 'string' ? data.receiptFileName : undefined,
      receiptTransactionDateIso:
        typeof data.receiptTransactionDateIso === 'string' ? data.receiptTransactionDateIso : undefined,
      receiptTransactionDateLabel:
        typeof data.receiptTransactionDateLabel === 'string' ? data.receiptTransactionDateLabel : undefined,
      receiptAutoVerified:
        typeof data.receiptAutoVerified === 'boolean' ? data.receiptAutoVerified : undefined,
      receiptVerificationSummary:
        typeof data.receiptVerificationSummary === 'string' ? data.receiptVerificationSummary : undefined,
      provisional24hAccess:
        typeof data.provisional24hAccess === 'boolean' ? data.provisional24hAccess : undefined,
      developerReviewStatus:
        data.developerReviewStatus === 'pending_review' ||
        data.developerReviewStatus === 'approved' ||
        data.developerReviewStatus === 'blocked'
          ? data.developerReviewStatus
          : undefined,
      developerReviewedAtIso:
        typeof data.developerReviewedAtIso === 'string' ? data.developerReviewedAtIso : undefined,
      developerReviewNote:
        typeof data.developerReviewNote === 'string' ? data.developerReviewNote : undefined,
      _sortMs: sortMs,
    };
  },

  async listBillingPayments(): Promise<BillingPaymentRecord[]> {
    try {
      const q = query(
        collection(db, 'billingPayments'),
        orderBy('createdAt', 'desc'),
        limit(250)
      );
      const snap = await getDocs(q);
      return snap.docs.map((d) => {
        const { _sortMs: _, ...record } = this.parseBillingPaymentDoc(
          d.id,
          d.data() as Record<string, unknown>
        );
        return record;
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'billingPayments');
    }
  },

  subscribeBillingPayments(
    onData: (payments: BillingPaymentRecord[]) => void,
    onError?: (err: Error) => void
  ): () => void {
    const q = query(
      collection(db, 'billingPayments'),
      orderBy('createdAt', 'desc'),
      limit(250)
    );
    return onSnapshot(
      q,
      (snap) => {
        const rows: BillingPaymentRecord[] = snap.docs.map((d) => {
          const { _sortMs: _, ...record } = this.parseBillingPaymentDoc(
            d.id,
            d.data() as Record<string, unknown>
          );
          return record;
        });
        onData(rows);
      },
      (error) => {
        if (onError) {
          onError(error instanceof Error ? error : new Error(String(error)));
        }
      }
    );
  },

  async listAdminPixPayments(schoolId?: string): Promise<BillingPaymentRecord[]> {
    const currentUser = auth.currentUser;
    if (!currentUser || !currentUser.emailVerified) {
      return [];
    }
    try {
      const q = query(
        collection(db, 'billingPayments'),
        where('payerUid', '==', currentUser.uid),
        limit(250)
      );
      const snap = await getDocs(q);
      const cleanSchoolId = schoolId ? sanitizeId(schoolId) : '';
      return snap.docs
        .map((d) => this.parseBillingPaymentDoc(d.id, d.data() as Record<string, unknown>))
        .filter(
          (row) =>
            row.paymentMethod === 'pix' &&
            (!cleanSchoolId || !row.schoolId || row.schoolId === cleanSchoolId)
        )
        .sort((a, b) => b._sortMs - a._sortMs)
        .map(({ _sortMs: _, ...record }) => record);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'billingPayments');
    }
  },

  subscribeAdminPixPayments(
    schoolId: string | undefined,
    onData: (payments: BillingPaymentRecord[]) => void,
    onError?: (err: Error) => void
  ): () => void {
    const currentUser = auth.currentUser;
    if (!currentUser || !currentUser.emailVerified) {
      onData([]);
      return () => {};
    }
    const cleanSchoolId = schoolId ? sanitizeId(schoolId) : '';
    const q = query(
      collection(db, 'billingPayments'),
      where('payerUid', '==', currentUser.uid),
      limit(250)
    );
    return onSnapshot(
      q,
      (snap) => {
        const rows = snap.docs
          .map((d) => this.parseBillingPaymentDoc(d.id, d.data() as Record<string, unknown>))
          .filter(
            (row) =>
              row.paymentMethod === 'pix' &&
              (!cleanSchoolId || !row.schoolId || row.schoolId === cleanSchoolId)
          )
          .sort((a, b) => b._sortMs - a._sortMs)
          .map(({ _sortMs: _, ...record }) => record);
        onData(rows);
      },
      (error) => {
        console.error('Erro ao consultar histórico Pix:', error);
        if (onError) {
          onError(error instanceof Error ? error : new Error(String(error)));
        }
      }
    );
  },

  async listIssuedAccessKeys(): Promise<IssuedAccessKeyRecord[]> {
    try {
      const q = query(
        collection(db, 'issuedAccessKeys'),
        orderBy('createdAt', 'desc'),
        limit(120)
      );
      const snap = await getDocs(q);
      return snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          schoolId: typeof data.schoolId === 'string' ? data.schoolId : undefined,
          keyPreview: String(data.keyPreview || ''),
          source: data.source || 'developer_manual',
          adminCode: String(data.adminCode || 'ADM-001'),
          adminEmail: String(data.adminEmail || ''),
          schoolName: String(data.schoolName || ''),
          paymentId: String(data.paymentId || ''),
          bankConfirmationCode: String(data.bankConfirmationCode || ''),
          status: (data.status as IssuedKeyStatus) || 'active',
          blockedReason: String(data.blockedReason || ''),
          expiresAtIso: String(data.expiresAtIso || ''),
          createdByUid: String(data.createdByUid || ''),
          createdAt: formatTimestamp(data.createdAt) || 'Agora',
          updatedAt: formatTimestamp(data.updatedAt) || 'Agora',
        };
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'issuedAccessKeys');
    }
  },

  async listAllAuditLogs(): Promise<OperatorAuditLogItem[]> {
    try {
      const q = query(
        collection(db, 'operatorAuditLogs'),
        orderBy('createdAt', 'desc'),
        limit(100)
      );
      const snap = await getDocs(q);
      return snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          schoolId: typeof data.schoolId === 'string' ? data.schoolId : undefined,
          action: data.action as OperatorAuditAction,
          actorUid: String(data.actorUid || ''),
          actorEmail: String(data.actorEmail || ''),
          targetOperatorId: String(data.targetOperatorId || ''),
          targetEmail: String(data.targetEmail || ''),
          summary: String(data.summary || ''),
          createdAt: formatTimestamp(data.createdAt) || 'Agora',
        };
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'operatorAuditLogs');
    }
  },

  async setAccessKeyBlockStatusByDeveloper(params: {
    blocked: boolean;
    reason?: string;
    keyId?: string;
    schoolId?: string;
  }): Promise<DeveloperAdminStatus> {
    const user = auth.currentUser;
    const email = (user?.email || '').trim().toLowerCase();
    if (!user || !user.emailVerified || email !== BOOTSTRAPPED_ADMIN_EMAIL) {
      throw new Error('Apenas o desenvolvedor pode bloquear ou desbloquear chaves.');
    }

    const reasonClean = params.blocked
      ? (params.reason || 'Bloqueio preventivo por falta de pagamento mensal.').trim().slice(0, 240)
      : '';

    let targetSchoolId = params.schoolId;
    const batch = writeBatch(db);

    if (params.keyId) {
      const keyRef = doc(db, 'issuedAccessKeys', params.keyId);
      const keySnap = await getDoc(keyRef);
      if (keySnap.exists()) {
        const kData = keySnap.data();
        if (!targetSchoolId && typeof kData.schoolId === 'string' && kData.schoolId) {
          targetSchoolId = kData.schoolId;
        }
        const expMs = new Date(String(kData.expiresAtIso || '')).getTime();
        const isExpired = !Number.isNaN(expMs) && expMs <= Date.now();
        batch.update(keyRef, {
          status: params.blocked ? 'blocked_non_payment' : isExpired ? 'expired' : 'active',
          blockedReason: reasonClean,
          updatedAt: serverTimestamp(),
        });
      }
    }

    if (targetSchoolId && targetSchoolId !== 'legacy-lock') {
      const schoolRef = doc(db, 'schools', sanitizeId(targetSchoolId));
      const schoolSnap = await getDoc(schoolRef);
      if (schoolSnap.exists()) {
        batch.update(schoolRef, {
          keyBlocked: params.blocked,
          blockedReason: reasonClean,
          active: !params.blocked,
          updatedAt: serverTimestamp(),
        });
      }
    }

    const lockRef = doc(db, 'adminRegistry', 'lock');
    const lockSnap = await getDoc(lockRef);
    if (
      lockSnap.exists() &&
      (!targetSchoolId || targetSchoolId === 'legacy-lock')
    ) {
      const lockData = lockSnap.data();
      const existingExp =
        typeof lockData.licenseExpiresAtIso === 'string' && lockData.licenseExpiresAtIso.length >= 10
          ? lockData.licenseExpiresAtIso
          : new Date(Date.now() + THIRTY_DAYS_MS).toISOString();

      batch.update(lockRef, {
        licenseExpiresAtIso: existingExp,
        recurringCreditEnabled: Boolean(lockData.recurringCreditEnabled),
        lastPaymentMethod:
          lockData.lastPaymentMethod &&
          ['initial_key', 'credit_card', 'credit_recurring', 'debit_card', 'pix'].includes(
            String(lockData.lastPaymentMethod)
          )
            ? lockData.lastPaymentMethod
            : 'initial_key',
        lastPaymentDateIso:
          typeof lockData.lastPaymentDateIso === 'string' ? lockData.lastPaymentDateIso : '',
        lastPaymentId: typeof lockData.lastPaymentId === 'string' ? lockData.lastPaymentId : '',
        keyBlocked: params.blocked,
        blockedReason: reasonClean,
        updatedAt: serverTimestamp(),
      });
    }

    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, targetSchoolId ? `schools/${targetSchoolId}` : 'adminRegistry/lock');
    }

    await writeAuditLog({
      schoolId: targetSchoolId && targetSchoolId !== 'legacy-lock' ? targetSchoolId : undefined,
      action: params.blocked ? 'developer_key_blocked' : 'developer_key_unblocked',
      actorUid: user.uid,
      actorEmail: email,
      targetOperatorId: params.keyId || targetSchoolId || 'adminLock',
      targetEmail: '',
      summary: params.blocked
        ? `Chave bloqueada pelo desenvolvedor por falta de pagamento: ${reasonClean}`
        : 'Chave de acesso desbloqueada pelo desenvolvedor após regularização.',
    });

    return this.getDeveloperAdminStatus();
  },

  async reviewPixReceiptPaymentByDeveloper(params: {
    paymentId: string;
    keyId?: string;
    schoolId?: string;
    action: 'block_login' | 'unblock_login' | 'approve_full_cycle';
    reason?: string;
    extensionDays?: number;
  }): Promise<DeveloperAdminStatus> {
    const user = auth.currentUser;
    const email = (user?.email || '').trim().toLowerCase();
    if (!user || !user.emailVerified || email !== BOOTSTRAPPED_ADMIN_EMAIL) {
      throw new Error('Apenas o desenvolvedor pode revisar pagamentos e acionar bloqueio de login.');
    }

    const cleanPaymentId = sanitizeId(params.paymentId);
    const nowIso = new Date().toISOString();
    const isBlock = params.action === 'block_login';
    const isApproveExtend = params.action === 'approve_full_cycle';
    const cleanReason = isBlock
      ? (params.reason || 'Bloqueio de login acionado na conferência do comprovante Pix (aba Pagamento).')
          .trim()
          .slice(0, 240)
      : '';
    const reviewNote = isBlock
      ? cleanReason
      : isApproveExtend
        ? `Comprovante Pix conferido e licença estendida para +${Math.max(1, Math.round(params.extensionDays || 30))} dias.`
        : 'Login desbloqueado após conferência do desenvolvedor.';

    const payRef = doc(db, 'billingPayments', cleanPaymentId);
    const paySnap = await getDoc(payRef);
    const payData = paySnap.exists() ? paySnap.data() : null;

    let targetSchoolId =
      params.schoolId ||
      (payData && typeof payData.schoolId === 'string' ? payData.schoolId : '');
    const targetKeyId =
      params.keyId ||
      (payData && typeof payData.generatedKeyId === 'string' ? payData.generatedKeyId : '');

    const extendedIso = isApproveExtend
      ? new Date(Date.now() + Math.max(1, Math.round(params.extensionDays || 30)) * 24 * 60 * 60 * 1000).toISOString()
      : null;

    const batch = writeBatch(db);

    if (paySnap.exists()) {
      batch.update(payRef, {
        developerReviewStatus: isBlock ? 'blocked' : 'approved',
        developerReviewedAtIso: nowIso,
        developerReviewNote: reviewNote.slice(0, 240),
        ...(extendedIso ? { periodEndIso: extendedIso } : {}),
      });
    }

    if (targetKeyId) {
      const keyRef = doc(db, 'issuedAccessKeys', sanitizeId(targetKeyId));
      const keySnap = await getDoc(keyRef);
      if (keySnap.exists()) {
        const kData = keySnap.data();
        if (!targetSchoolId && typeof kData.schoolId === 'string' && kData.schoolId) {
          targetSchoolId = kData.schoolId;
        }
        const effectiveExpIso = extendedIso || String(kData.expiresAtIso || '');
        const expMs = new Date(effectiveExpIso).getTime();
        const isExpired = !Number.isNaN(expMs) && expMs <= Date.now();
        batch.update(keyRef, {
          status: isBlock ? 'blocked_non_payment' : isExpired ? 'expired' : 'active',
          blockedReason: cleanReason,
          ...(extendedIso ? { expiresAtIso: extendedIso } : {}),
          updatedAt: serverTimestamp(),
        });
      }
    }

    if (targetSchoolId && targetSchoolId !== 'legacy-lock') {
      const schoolRef = doc(db, 'schools', sanitizeId(targetSchoolId));
      const schoolSnap = await getDoc(schoolRef);
      if (schoolSnap.exists()) {
        batch.update(schoolRef, {
          keyBlocked: isBlock,
          blockedReason: cleanReason,
          active: !isBlock,
          ...(extendedIso ? { licenseExpiresAtIso: extendedIso } : {}),
          updatedAt: serverTimestamp(),
        });
      }
    }

    const lockRef = doc(db, 'adminRegistry', 'lock');
    const lockSnap = await getDoc(lockRef);
    if (lockSnap.exists() && (!targetSchoolId || targetSchoolId === 'legacy-lock')) {
      const lockData = lockSnap.data();
      const existingExp =
        extendedIso ||
        (typeof lockData.licenseExpiresAtIso === 'string' && lockData.licenseExpiresAtIso.length >= 10
          ? lockData.licenseExpiresAtIso
          : new Date(Date.now() + THIRTY_DAYS_MS).toISOString());

      batch.update(lockRef, {
        licenseExpiresAtIso: existingExp,
        recurringCreditEnabled: Boolean(lockData.recurringCreditEnabled),
        lastPaymentMethod:
          lockData.lastPaymentMethod &&
          ['initial_key', 'credit_card', 'credit_recurring', 'debit_card', 'pix'].includes(
            String(lockData.lastPaymentMethod)
          )
            ? lockData.lastPaymentMethod
            : 'pix',
        lastPaymentDateIso:
          typeof lockData.lastPaymentDateIso === 'string' ? lockData.lastPaymentDateIso : '',
        lastPaymentId: typeof lockData.lastPaymentId === 'string' ? lockData.lastPaymentId : cleanPaymentId,
        keyBlocked: isBlock,
        blockedReason: cleanReason,
        updatedAt: serverTimestamp(),
      });
    }

    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `billingPayments/${cleanPaymentId}`);
    }

    await writeAuditLog({
      schoolId: targetSchoolId && targetSchoolId !== 'legacy-lock' ? targetSchoolId : undefined,
      action: isBlock
        ? 'developer_key_blocked'
        : isApproveExtend
          ? 'developer_expiration_updated'
          : 'developer_key_unblocked',
      actorUid: user.uid,
      actorEmail: email,
      targetOperatorId: cleanPaymentId,
      targetEmail: payData && typeof payData.payerEmail === 'string' ? payData.payerEmail : '',
      summary: reviewNote,
    });

    return this.getDeveloperAdminStatus();
  },

  async updateLicenseExpirationByDeveloper(params: {
    daysFromNow: number;
    keyId?: string;
    schoolId?: string;
  }): Promise<DeveloperAdminStatus> {
    const user = auth.currentUser;
    const email = (user?.email || '').trim().toLowerCase();
    if (!user || !user.emailVerified || email !== BOOTSTRAPPED_ADMIN_EMAIL) {
      throw new Error('Apenas o desenvolvedor pode alterar o tempo de expiração.');
    }

    const days = Math.round(params.daysFromNow);
    const nextIso =
      days <= 0
        ? new Date(Date.now() - 60 * 60 * 1000).toISOString()
        : new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();

    let targetSchoolId = params.schoolId;
    const batch = writeBatch(db);

    if (params.keyId) {
      const keyRef = doc(db, 'issuedAccessKeys', params.keyId);
      const keySnap = await getDoc(keyRef);
      if (keySnap.exists()) {
        const kData = keySnap.data();
        if (!targetSchoolId && typeof kData.schoolId === 'string' && kData.schoolId) {
          targetSchoolId = kData.schoolId;
        }
        batch.update(keyRef, {
          expiresAtIso: nextIso,
          status: days <= 0 ? 'expired' : 'active',
          updatedAt: serverTimestamp(),
        });
      }
    }

    if (targetSchoolId && targetSchoolId !== 'legacy-lock') {
      const schoolRef = doc(db, 'schools', sanitizeId(targetSchoolId));
      const schoolSnap = await getDoc(schoolRef);
      if (schoolSnap.exists()) {
        batch.update(schoolRef, {
          licenseExpiresAtIso: nextIso,
          updatedAt: serverTimestamp(),
        });
      }
    }

    const lockRef = doc(db, 'adminRegistry', 'lock');
    const lockSnap = await getDoc(lockRef);
    if (lockSnap.exists() && (!targetSchoolId || targetSchoolId === 'legacy-lock')) {
      const lockData = lockSnap.data();
      batch.update(lockRef, {
        licenseExpiresAtIso: nextIso,
        recurringCreditEnabled: Boolean(lockData.recurringCreditEnabled),
        lastPaymentMethod:
          lockData.lastPaymentMethod &&
          ['initial_key', 'credit_card', 'credit_recurring', 'debit_card', 'pix'].includes(
            String(lockData.lastPaymentMethod)
          )
            ? lockData.lastPaymentMethod
            : 'initial_key',
        lastPaymentDateIso:
          typeof lockData.lastPaymentDateIso === 'string' ? lockData.lastPaymentDateIso : '',
        lastPaymentId: typeof lockData.lastPaymentId === 'string' ? lockData.lastPaymentId : '',
        keyBlocked: Boolean(lockData.keyBlocked),
        blockedReason: typeof lockData.blockedReason === 'string' ? lockData.blockedReason : '',
        updatedAt: serverTimestamp(),
      });
    }

    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, targetSchoolId ? `schools/${targetSchoolId}` : 'adminRegistry/lock');
    }

    await writeAuditLog({
      schoolId: targetSchoolId && targetSchoolId !== 'legacy-lock' ? targetSchoolId : undefined,
      action: 'developer_expiration_updated',
      actorUid: user.uid,
      actorEmail: email,
      targetOperatorId: params.keyId || targetSchoolId || 'adminLock',
      targetEmail: '',
      summary:
        days <= 0
          ? 'Desenvolvedor marcou a licença como expirada para teste/inadimplência.'
          : `Desenvolvedor ajustou prazo de expiração da licença para +${days} dia(s).`,
    });

    return this.getDeveloperAdminStatus();
  },

  async simulateLicenseExpirationByDeveloper(schoolId?: string): Promise<DeveloperAdminStatus> {
    return this.updateLicenseExpirationByDeveloper({ daysFromNow: 0, schoolId });
  },

  async getDeveloperAdminStatus(): Promise<DeveloperAdminStatus> {
    const secretRef = doc(db, 'systemConfig', 'developerSecret');
    const billingRef = doc(db, 'systemConfig', 'billingConfig');
    const checkoutPixRef = doc(db, 'billingCheckout', 'pix');
    const publicPlanRef = doc(db, 'publicConfig', 'billingPlan');
    const inviteRef = doc(db, 'adminInvites', 'current');
    const lockRef = doc(db, 'adminRegistry', 'lock');

    const legacyInviteRef = doc(db, 'systemConfig', 'adminInvite');
    const legacyLockRef = doc(db, 'systemConfig', 'adminLock');
    const legacyPublicPlanRef = doc(db, 'systemConfig', 'publicPlan');

    let secretSnap;
    let billingSnap;
    let checkoutPixSnap;
    let publicPlanSnap;
    let inviteSnap;
    let lockSnap;
    let schoolsList: SchoolRecord[] = [];
    let invitesList: AdminInviteItem[] = [];

    try {
      [secretSnap, billingSnap, checkoutPixSnap, publicPlanSnap, inviteSnap, lockSnap, schoolsList, invitesList] =
        await Promise.all([
          getDoc(secretRef),
          getDoc(billingRef),
          getDoc(checkoutPixRef),
          getDoc(publicPlanRef),
          getDoc(inviteRef),
          getDoc(lockRef),
          this.listSchools().catch(() => [] as SchoolRecord[]),
          this.listAdminInvitesForDeveloper().catch(() => [] as AdminInviteItem[]),
        ]);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, 'systemConfig/billingConfig');
    }

    // Migrate legacy operational docs if needed
    if (!lockSnap.exists()) {
      try {
        const legacyLockSnap = await getDoc(legacyLockRef);
        if (legacyLockSnap.exists()) {
          const ld = legacyLockSnap.data();
          await setDoc(lockRef, {
            configured: true,
            primaryAdminUid: ld.primaryAdminUid,
            adminCode: ld.adminCode,
            accessKeyHash: ld.accessKeyHash,
            schoolName: ld.schoolName || 'EDURADAR - Gestão e controle educacional',
            licenseExpiresAtIso:
              typeof ld.licenseExpiresAtIso === 'string' && ld.licenseExpiresAtIso.length >= 10
                ? ld.licenseExpiresAtIso
                : new Date(Date.now() + THIRTY_DAYS_MS).toISOString(),
            recurringCreditEnabled: Boolean(ld.recurringCreditEnabled),
            lastPaymentMethod: ld.lastPaymentMethod || 'initial_key',
            lastPaymentDateIso: typeof ld.lastPaymentDateIso === 'string' ? ld.lastPaymentDateIso : '',
            lastPaymentId: typeof ld.lastPaymentId === 'string' ? ld.lastPaymentId : '',
            keyBlocked: Boolean(ld.keyBlocked),
            blockedReason: typeof ld.blockedReason === 'string' ? ld.blockedReason : '',
            createdAt: ld.createdAt instanceof Timestamp ? ld.createdAt : serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          await deleteDoc(legacyLockRef);
          lockSnap = await getDoc(lockRef);
        }
      } catch {
        // Ignore silent migration error
      }
    }

    if (!inviteSnap.exists()) {
      try {
        const legacyInvSnap = await getDoc(legacyInviteRef);
        if (legacyInvSnap.exists()) {
          const id = legacyInvSnap.data();
          await setDoc(inviteRef, {
            status: id.status === 'consumed' ? 'consumed' : 'pending',
            inviteKeyHash: id.inviteKeyHash,
            allowedEmailHash: typeof id.allowedEmailHash === 'string' ? id.allowedEmailHash : '',
            defaultAdminCode: id.defaultAdminCode || 'ADM-001',
            expiresAtIso:
              typeof id.expiresAtIso === 'string' && id.expiresAtIso.length >= 10
                ? id.expiresAtIso
                : new Date(Date.now() + THIRTY_DAYS_MS).toISOString(),
            issuedByUid: id.issuedByUid,
            consumedByUid: typeof id.consumedByUid === 'string' ? id.consumedByUid : '',
            createdAt: id.createdAt instanceof Timestamp ? id.createdAt : serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          await deleteDoc(legacyInviteRef);
          inviteSnap = await getDoc(inviteRef);
        }
      } catch {
        // Ignore silent migration error
      }
    }

    const lockExists = lockSnap.exists();
    const inviteData = inviteSnap.exists() ? inviteSnap.data() : null;
    const lockData = lockExists ? lockSnap.data() : null;
    const licenseInfo = lockData ? buildLicenseStatusInfo(lockData) : null;
    const bData = billingSnap.exists() ? billingSnap.data() : null;

    const resolvedBackfillLink =
      bData && typeof bData.stripePaymentLinkUrl === 'string'
        ? normalizeStripePaymentLinkUrl(bData.stripePaymentLinkUrl)
        : DEFAULT_STRIPE_PAYMENT_LINK_URL;
    const resolvedBackfillReminder =
      bData && typeof bData.pixReminderInstruction === 'string'
        ? bData.pixReminderInstruction.trim().slice(0, 280)
        : '';

    if (bData && !checkoutPixSnap.exists()) {
      try {
        await setDoc(checkoutPixRef, {
          pixKeyType: (bData.pixKeyType as PixKeyType) || 'random',
          pixKey: String(bData.pixKey || ''),
          beneficiaryName: String(bData.beneficiaryName || 'Desenvolvedor EduRadar'),
          monthlyPriceCents: Number(bData.monthlyPriceCents || DEFAULT_MONTHLY_PRICE_CENTS),
          defaultExpirationDays: Number(bData.defaultExpirationDays || DEFAULT_EXPIRATION_DAYS),
          stripePaymentLinkUrl: resolvedBackfillLink,
          pixReminderInstruction: resolvedBackfillReminder,
          updatedByUid: String(bData.updatedByUid || sanitizeId(auth.currentUser?.uid || 'dev')),
          createdAt: bData.createdAt instanceof Timestamp ? bData.createdAt : serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Ignore backfill error
      }
    }

    if (bData && !publicPlanSnap.exists()) {
      try {
        await setDoc(publicPlanRef, {
          monthlyPriceCents: Number(bData.monthlyPriceCents || DEFAULT_MONTHLY_PRICE_CENTS),
          defaultExpirationDays: Number(bData.defaultExpirationDays || DEFAULT_EXPIRATION_DAYS),
          beneficiaryName: String(bData.beneficiaryName || 'Desenvolvedor EduRadar'),
          pixConfigured: String(bData.pixKey || '').trim().length > 0,
          stripePaymentLinkUrl: resolvedBackfillLink,
          pixReminderInstruction: resolvedBackfillReminder,
          updatedAt: serverTimestamp(),
        });
        const legacyPubSnap = await getDoc(legacyPublicPlanRef);
        if (legacyPubSnap.exists()) {
          await deleteDoc(legacyPublicPlanRef);
        }
      } catch {
        // Ignore backfill error
      }
    }

    const primarySchool = schoolsList[0];
    const activeSchoolsCount = schoolsList.filter(
      (s) => s.active && !s.keyBlocked && !s.isExpired
    ).length;
    const blockedSchoolsCount = schoolsList.filter((s) => s.keyBlocked || s.isExpired).length;
    const pendingInvitesCount = invitesList.filter((i) => i.status === 'pending').length;

    return {
      hasDeveloperSecret: secretSnap.exists(),
      inviteExists: inviteSnap.exists() || pendingInvitesCount > 0,
      inviteStatus: inviteData?.status as 'pending' | 'consumed' | undefined,
      inviteDefaultAdminCode: inviteData?.defaultAdminCode as string | undefined,
      inviteExpiresAtIso: inviteData?.expiresAtIso as string | undefined,
      inviteRestrictedToEmail: Boolean(inviteData?.allowedEmailHash),
      inviteUpdatedAt: formatTimestamp(inviteData?.updatedAt),
      adminLockExists: schoolsList.length > 0 || lockExists,
      lockedAdminCode: primarySchool?.adminCode || (lockData?.adminCode as string | undefined),
      lockedSchoolName: primarySchool?.schoolName || (lockData?.schoolName as string | undefined),
      lockedAt: primarySchool?.createdAt || formatTimestamp(lockData?.createdAt),
      licenseExpiresAtIso: primarySchool?.licenseExpiresAtIso || licenseInfo?.licenseExpiresAtIso,
      licenseExpired: primarySchool?.isExpired ?? licenseInfo?.isExpired,
      keyBlocked: primarySchool?.keyBlocked ?? licenseInfo?.keyBlocked,
      blockedReason: primarySchool?.blockedReason || licenseInfo?.blockedReason,
      recurringCreditEnabled: primarySchool?.recurringCreditEnabled ?? licenseInfo?.recurringCreditEnabled,
      totalSchools: schoolsList.length,
      activeSchoolsCount,
      blockedSchoolsCount,
      pendingInvitesCount,
      billingConfig: bData
        ? {
            pixKeyType: (bData.pixKeyType as PixKeyType) || 'random',
            pixKey: String(bData.pixKey || ''),
            beneficiaryName: String(bData.beneficiaryName || 'Desenvolvedor EduRadar'),
            monthlyPriceCents: Number(bData.monthlyPriceCents || DEFAULT_MONTHLY_PRICE_CENTS),
            defaultExpirationDays: Number(bData.defaultExpirationDays || DEFAULT_EXPIRATION_DAYS),
            stripePaymentLinkUrl: resolvedBackfillLink,
            pixReminderInstruction: resolvedBackfillReminder,
            updatedAt: formatTimestamp(bData.updatedAt),
          }
        : null,
    };
  },

  /**
   * Issues a pre-authorized invite key for a new School Administrator.
   * Uses a deterministic document ID so multiple schools can hold simultaneous pending invites.
   */
  async issueDeveloperAdminInvite(params: {
    accessKey: string;
    defaultAdminCode: string;
    allowedEmail?: string;
    expirationDays?: number;
    schoolNameHint?: string;
  }): Promise<DeveloperAdminStatus> {
    const user = auth.currentUser;
    const email = (user?.email || '').trim().toLowerCase();
    if (!user || !user.emailVerified || email !== BOOTSTRAPPED_ADMIN_EMAIL) {
      throw new Error('Sessão de desenvolvedor inválida ou expirada. Autentique-se novamente.');
    }

    const cleanKey = params.accessKey.trim();
    const normalizedCode = params.defaultAdminCode.trim().toUpperCase();
    const normalizedAllowedEmail = (params.allowedEmail || '').trim().toLowerCase();
    const cleanSchoolHint = (params.schoolNameHint || '').trim().slice(0, 120);
    const expDays = Math.min(365, Math.max(1, Math.round(params.expirationDays || DEFAULT_EXPIRATION_DAYS)));

    if (cleanKey.length < 6 || cleanKey.length > 64) {
      throw new Error('A Chave de Acesso para o Administrador deve ter entre 6 e 64 caracteres.');
    }
    if (!CODE_REGEX.test(normalizedCode)) {
      throw new Error('O ID sugerido do Administrador deve ter 3 a 32 caracteres alfanuméricos.');
    }
    if (normalizedAllowedEmail && !normalizedAllowedEmail.includes('@')) {
      throw new Error('O e-mail autorizado informado para o administrador é inválido.');
    }

    const codeClaimHash = await buildAdminCodeClaimHash(normalizedCode);
    const emailClaimHash = normalizedAllowedEmail
      ? await buildAdminEmailClaimHash(normalizedAllowedEmail)
      : '';
    const [existingSchoolsSnap, codeClaimSnap, emailClaimSnap, lockSnap] = await Promise.all([
      getDocs(query(collection(db, 'schools'), limit(300))),
      getDoc(doc(db, 'adminCodeClaims', codeClaimHash)),
      emailClaimHash ? getDoc(doc(db, 'adminEmailClaims', emailClaimHash)) : Promise.resolve(null),
      getDoc(doc(db, 'adminRegistry', 'lock')),
    ]);

    const codeTakenInSchools = existingSchoolsSnap.docs.some(
      (d) => String(d.data().adminCode || '').trim().toUpperCase() === normalizedCode
    );
    const codeTakenInLock =
      lockSnap.exists() &&
      String(lockSnap.data()?.adminCode || '').trim().toUpperCase() === normalizedCode;
    if (codeTakenInSchools || codeClaimSnap.exists() || codeTakenInLock) {
      throw new Error(
        `O ID do Administrador "${normalizedCode}" já está em uso por outra escola/conta cadastrada. Escolha um ID exclusivo.`
      );
    }

    if (normalizedAllowedEmail) {
      const emailTakenInSchools = existingSchoolsSnap.docs.some(
        (d) => String(d.data().adminEmail || '').trim().toLowerCase() === normalizedAllowedEmail
      );
      if (emailTakenInSchools || (emailClaimSnap && emailClaimSnap.exists())) {
        throw new Error(
          `O e-mail "${normalizedAllowedEmail}" já está registrado em outra conta de administrador. Não é permitido repetir o mesmo e-mail.`
        );
      }
    }

    const inviteKeyHash = await sha256Hex(cleanKey);
    const allowedEmailHash = normalizedAllowedEmail ? await sha256Hex(normalizedAllowedEmail) : '';
    const expiresAtIso = new Date(Date.now() + expDays * 24 * 60 * 60 * 1000).toISOString();
    const inviteId = sanitizeId(`inv-${inviteKeyHash.slice(0, 20)}`);
    const inviteRef = doc(db, 'adminInvites', inviteId);
    const existingInvite = await getDoc(inviteRef);
    const uid = sanitizeId(user.uid);
    const keyRecordId = sanitizeId(`key-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);

    const batch = writeBatch(db);
    if (existingInvite.exists()) {
      batch.update(inviteRef, {
        status: 'pending',
        schoolNameHint: cleanSchoolHint,
        inviteKeyPreview: cleanKey.slice(0, 64),
        inviteKeyHash,
        allowedEmailHash,
        defaultAdminCode: normalizedCode,
        expiresAtIso,
        issuedByUid: uid,
        consumedByUid: '',
        consumedSchoolId: '',
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(inviteRef, {
        status: 'pending',
        schoolNameHint: cleanSchoolHint,
        inviteKeyPreview: cleanKey.slice(0, 64),
        inviteKeyHash,
        allowedEmailHash,
        defaultAdminCode: normalizedCode,
        expiresAtIso,
        issuedByUid: uid,
        consumedByUid: '',
        consumedSchoolId: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(doc(db, 'issuedAccessKeys', keyRecordId), {
      keyPreview: maskAccessKey(cleanKey),
      keyHash: inviteKeyHash,
      source: 'developer_manual',
      adminCode: normalizedCode,
      adminEmail: normalizedAllowedEmail,
      schoolName: cleanSchoolHint || 'Aguardando cadastro escolar',
      paymentId: '',
      bankConfirmationCode: '',
      status: 'active',
      blockedReason: '',
      expiresAtIso,
      createdByUid: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `adminInvites/${inviteId}`);
    }

    await writeAuditLog({
      action: 'developer_invite_created',
      actorUid: user.uid,
      actorEmail: email,
      targetOperatorId: keyRecordId,
      targetEmail: normalizedAllowedEmail,
      summary: `Chave de ativação (${expDays} dias · ID: ${normalizedCode}${cleanSchoolHint ? ` · ${cleanSchoolHint}` : ''}) gerada pelo desenvolvedor.`,
    });

    return this.getDeveloperAdminStatus();
  },

  async resetAdminOnboardingByDeveloper(): Promise<DeveloperAdminStatus> {
    const user = auth.currentUser;
    const email = (user?.email || '').trim().toLowerCase();
    if (!user || !user.emailVerified || email !== BOOTSTRAPPED_ADMIN_EMAIL) {
      throw new Error('Apenas o desenvolvedor da aplicação pode resetar o vínculo legado.');
    }

    const lockRef = doc(db, 'adminRegistry', 'lock');
    const inviteRef = doc(db, 'adminInvites', 'current');
    const legacyLockRef = doc(db, 'systemConfig', 'adminLock');
    const legacyInviteRef = doc(db, 'systemConfig', 'adminInvite');

    try {
      const lockSnap = await getDoc(lockRef);
      if (lockSnap.exists()) {
        const ld = lockSnap.data();
        const primaryAdminUid = ld.primaryAdminUid;
        const legacyCode = String(ld.adminCode || '').trim().toUpperCase();
        let legacyEmail = '';
        if (typeof primaryAdminUid === 'string' && primaryAdminUid) {
          const adminSnap = await getDoc(doc(db, 'admins', primaryAdminUid));
          if (adminSnap.exists()) {
            legacyEmail = String(adminSnap.data()?.email || '').trim().toLowerCase();
            await deleteDoc(doc(db, 'admins', primaryAdminUid));
          }
        }
        if (CODE_REGEX.test(legacyCode)) {
          const codeHash = await buildAdminCodeClaimHash(legacyCode);
          const codeClaimRef = doc(db, 'adminCodeClaims', codeHash);
          const codeClaimSnap = await getDoc(codeClaimRef);
          if (codeClaimSnap.exists() && codeClaimSnap.data()?.ownerUid === primaryAdminUid) {
            await deleteDoc(codeClaimRef);
          }
        }
        if (legacyEmail.includes('@')) {
          const emailHash = await buildAdminEmailClaimHash(legacyEmail);
          const emailClaimRef = doc(db, 'adminEmailClaims', emailHash);
          const emailClaimSnap = await getDoc(emailClaimRef);
          if (emailClaimSnap.exists() && emailClaimSnap.data()?.ownerUid === primaryAdminUid) {
            await deleteDoc(emailClaimRef);
          }
        }
        await deleteDoc(lockRef);
      }
      const legacyLockSnap = await getDoc(legacyLockRef);
      if (legacyLockSnap.exists()) {
        const primaryAdminUid = legacyLockSnap.data().primaryAdminUid;
        if (typeof primaryAdminUid === 'string' && primaryAdminUid) {
          await deleteDoc(doc(db, 'admins', primaryAdminUid));
        }
        await deleteDoc(legacyLockRef);
      }
      const inviteSnap = await getDoc(inviteRef);
      if (inviteSnap.exists()) {
        await deleteDoc(inviteRef);
      }
      const legacyInvSnap = await getDoc(legacyInviteRef);
      if (legacyInvSnap.exists()) {
        await deleteDoc(legacyInviteRef);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, 'adminRegistry/lock');
    }

    setAdminLockHint(false);

    await writeAuditLog({
      action: 'developer_admin_reset',
      actorUid: user.uid,
      actorEmail: email,
      targetOperatorId: 'adminLock',
      targetEmail: '',
      summary: 'Desenvolvedor revogou o registro legado anterior.',
    });

    return this.getDeveloperAdminStatus();
  },

  /**
   * Registers a new School + Administrator via Payment + Bank Confirmation.
   * Multiple independent schools can register simultaneously.
   */
  async registerAdminWithPaymentAndBankConfirmation(params: {
    displayName: string;
    email: string;
    adminCode: string;
    roleTitle: string;
    schoolName: string;
    inepCode?: string;
    cnpj?: string;
    city?: string;
    state?: string;
    phone?: string;
    paymentMethod: BillingPaymentMethod;
    cardNumber?: string;
    cardHolder?: string;
    cardExpiry?: string;
    cardCvv?: string;
    recurringCreditEnabled?: boolean;
    pixTxId?: string;
    pixKeyUsedOverride?: string;
    stripeVerified?: StripeVerifiedPaymentResult;
    pixReceiptVerification?: PixReceiptVerificationResult;
    loginPassword?: string;
  }): Promise<{
    session: UserSessionProfile | null;
    generatedAccessKey?: string;
    bankConfirmationCode?: string;
    payment?: BillingPaymentRecord;
    errorMessage?: string;
  }> {
    const cleanName = params.displayName.trim();
    const normalizedEmail = params.email.trim().toLowerCase();
    const normalizedCode = params.adminCode.trim().toUpperCase();
    const rawRoleTitle = params.roleTitle.trim();
    const cleanRoleTitle = rawRoleTitle || 'Administrador Geral / Direção';
    const rawSchool = params.schoolName.trim();
    const cleanSchool = rawSchool || 'Nova Escola EduRadar';

    if (cleanName.length < 2 || cleanName.length > 120) {
      return { session: null, errorMessage: 'Informe o nome completo do administrador (2 a 120 caracteres).' };
    }
    if (cleanSchool.length < 2 || cleanSchool.length > 120) {
      return { session: null, errorMessage: 'Informe o nome completo da escola (2 a 120 caracteres).' };
    }
    if (cleanRoleTitle.length < 2 || cleanRoleTitle.length > 80) {
      return { session: null, errorMessage: 'Informe o cargo administrativo (2 a 80 caracteres).' };
    }
    if (!normalizedEmail.includes('@') || normalizedEmail.length < 5 || normalizedEmail.length > 160) {
      return { session: null, errorMessage: 'Informe um e-mail Google válido para o administrador.' };
    }
    if (!CODE_REGEX.test(normalizedCode)) {
      return {
        session: null,
        errorMessage: 'O ID do Administrador deve ter 3 a 32 caracteres (letras, números, hífen ou underscore).',
      };
    }

    let cardBrand = '';
    let cardHolderClean = '';
    let cardExpiryClean = '';
    let cardLast4 = '';
    let txId = '';
    let recurringEnabled = false;
    let finalMethod: BillingPaymentMethod = params.paymentMethod;

    if (params.paymentMethod === 'stripe_card' || params.paymentMethod === 'stripe_subscription') {
      const sv = params.stripeVerified;
      if (!sv || !sv.verified || !sv.paymentIntentId) {
        return {
          session: null,
          errorMessage: 'Confirme o pagamento seguro no checkout Stripe antes de concluir o cadastro.',
        };
      }
      cardBrand = (sv.cardBrand || 'STRIPE').slice(0, 32);
      cardHolderClean = (sv.cardHolder || cleanName).trim().toUpperCase().slice(0, 80);
      cardExpiryClean = (sv.cardExpiry || '').slice(0, 8);
      cardLast4 = (sv.cardLast4 || '').slice(0, 4);
      txId = (sv.txId || sv.paymentIntentId).slice(0, 64);
      recurringEnabled = Boolean(
        params.recurringCreditEnabled || sv.recurring || params.paymentMethod === 'stripe_subscription'
      );
      finalMethod = recurringEnabled ? 'stripe_subscription' : 'stripe_card';
    } else if (params.paymentMethod !== 'pix') {
      const digits = (params.cardNumber || '').replace(/\D/g, '');
      cardHolderClean = (params.cardHolder || '').trim().toUpperCase().slice(0, 80);
      cardExpiryClean = (params.cardExpiry || '').trim();
      const cvv = (params.cardCvv || '').replace(/\D/g, '');

      if (digits.length < 12 || digits.length > 19) {
        return { session: null, errorMessage: 'Informe um número de cartão válido (mínimo 12 dígitos).' };
      }
      if (cardHolderClean.length < 3) {
        return { session: null, errorMessage: 'Informe o nome impresso no cartão.' };
      }
      if (!/^\d{2}\/\d{2}$/.test(cardExpiryClean)) {
        return { session: null, errorMessage: 'Informe a validade do cartão no formato MM/AA.' };
      }
      if (cvv.length < 3 || cvv.length > 4) {
        return { session: null, errorMessage: 'Informe o CVV com 3 ou 4 dígitos.' };
      }

      cardBrand = detectCardBrand(digits);
      cardLast4 = digits.slice(-4);
      txId = `CRD-${Date.now().toString(36).toUpperCase()}-${cardLast4}`;
      if (params.paymentMethod === 'credit_card' || params.paymentMethod === 'credit_recurring') {
        recurringEnabled = Boolean(params.recurringCreditEnabled || params.paymentMethod === 'credit_recurring');
        finalMethod = recurringEnabled ? 'credit_recurring' : 'credit_card';
      } else {
        finalMethod = 'debit_card';
        recurringEnabled = false;
      }
    }

    return runWithAuthFlowGuard(async () => {
      let firebaseUser = auth.currentUser;
      if (
        firebaseUser &&
        (firebaseUser.email || '').trim().toLowerCase() !== normalizedEmail
      ) {
        await signOut(auth);
        firebaseUser = null;
      }
      if (
        !firebaseUser ||
        !firebaseUser.emailVerified ||
        (firebaseUser.email || '').trim().toLowerCase() !== normalizedEmail
      ) {
        const result = await signInWithPopup(auth, googleProvider);
        firebaseUser = result.user;
      }
      const googleEmail = (firebaseUser.email || '').trim().toLowerCase();

      if (!firebaseUser.emailVerified) {
        await signOut(auth);
        return { session: null, errorMessage: 'Sua conta Google precisa estar com e-mail verificado.' };
      }
      if (googleEmail !== normalizedEmail) {
        await signOut(auth);
        return {
          session: null,
          errorMessage: `O e-mail Google autenticado (${googleEmail}) não confere com o informado (${normalizedEmail}).`,
        };
      }

      const uid = sanitizeId(firebaseUser.uid);
      const adminRef = doc(db, 'admins', uid);
      const codeClaimHash = await buildAdminCodeClaimHash(normalizedCode);
      const emailClaimHash = await buildAdminEmailClaimHash(googleEmail);
      const [
        existingAdminSnap,
        billingConfig,
        publicPlan,
        ownedSchoolsSnap,
        codeClaimSnap,
        emailClaimSnap,
        lockSnap,
      ] = await Promise.all([
        getDoc(adminRef),
        this.getBillingConfig(),
        this.getPublicBillingPlan(),
        getDocs(query(collection(db, 'schools'), where('adminUid', '==', uid), limit(50))),
        getDoc(doc(db, 'adminCodeClaims', codeClaimHash)),
        getDoc(doc(db, 'adminEmailClaims', emailClaimHash)),
        getDoc(doc(db, 'adminRegistry', 'lock')),
      ]);

      if (!ownedSchoolsSnap.empty) {
        const existingSchool = ownedSchoolsSnap.docs[0].data();
        await signOut(auth);
        return {
          session: null,
          errorMessage: `Este e-mail Google (${googleEmail}) já está registrado na conta de administrador da escola "${String(existingSchool.schoolName || '')}" (ID: ${String(existingSchool.adminCode || '')}). Não é permitido registrar outra conta administrativa com o mesmo e-mail.`,
        };
      }

      if (existingAdminSnap.exists() || emailClaimSnap.exists()) {
        await signOut(auth);
        return {
          session: null,
          errorMessage: `Este e-mail Google (${googleEmail}) já está registrado em outra conta de administrador. Utilize outro e-mail Google ou acesse pela aba "Entrar (Login)".`,
        };
      }

      const lockSameCode =
        lockSnap.exists() &&
        String(lockSnap.data()?.adminCode || '').trim().toUpperCase() === normalizedCode;
      if (codeClaimSnap.exists() || lockSameCode) {
        await signOut(auth);
        return {
          session: null,
          errorMessage: `O ID do Administrador "${normalizedCode}" já está registrado em outra conta de administrador. Informe um ID exclusivo (ex: ADM-002).`,
        };
      }

      let pixKeyUsed = '';
      const receiptAuto = params.pixReceiptVerification?.verified ? params.pixReceiptVerification : null;
      if (finalMethod === 'pix') {
        if (!receiptAuto && !params.stripeVerified?.verified) {
          await signOut(auth);
          return {
            session: null,
            errorMessage:
              'Anexe e valide o comprovante do Pix para liberar a chave de acesso provisória por 24 horas.',
          };
        }
        const effectivePixKey = (
          params.stripeVerified?.pixKeyUsed ||
          params.pixKeyUsedOverride ||
          billingConfig?.pixKey ||
          ''
        ).trim();
        if (!effectivePixKey) {
          await signOut(auth);
          return {
            session: null,
            errorMessage:
              'A Chave PIX ainda não foi configurada pelo desenvolvedor. Solicite o cadastro no Painel do Desenvolvedor.',
          };
        }
        pixKeyUsed = effectivePixKey.slice(0, 140);
        const rawTx = (receiptAuto?.transactionId || params.pixTxId || '').trim();
        txId = rawTx.length >= 4 ? rawTx.slice(0, 64) : `PIX-${Date.now().toString(36).toUpperCase()}`;
      }

      const amountCents =
        billingConfig?.monthlyPriceCents || publicPlan.monthlyPriceCents || DEFAULT_MONTHLY_PRICE_CENTS;
      const expDays =
        billingConfig?.defaultExpirationDays ||
        publicPlan.defaultExpirationDays ||
        DEFAULT_EXPIRATION_DAYS;
      const is24hProvisional = Boolean(receiptAuto);
      const periodStartIso = new Date().toISOString();
      const periodEndIso = is24hProvisional
        ? new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
        : new Date(Date.now() + expDays * 24 * 60 * 60 * 1000).toISOString();
      const paymentDateIso = new Date().toISOString();

      const schoolId = buildSchoolId(normalizedCode, uid);
      const generatedAccessKey = generateAccessKey();
      const accessKeyHash = await sha256Hex(generatedAccessKey);
      const bankConfirmationCode =
        receiptAuto?.bankConfirmationCode ||
        params.stripeVerified?.bankConfirmationCode ||
        generateBankConfirmationCode(finalMethod);
      const paymentId = sanitizeId(`pay-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
      const generatedKeyId = sanitizeId(`key-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
      const paymentGateway: PaymentGatewayType = receiptAuto
        ? 'pix_receipt_auto'
        : params.stripeVerified
          ? 'stripe'
          : finalMethod === 'pix'
            ? 'pix_manual'
            : 'card_direct';

      const paymentPayload = {
        schoolId,
        payerUid: uid,
        payerEmail: googleEmail.slice(0, 160),
        adminCode: normalizedCode,
        schoolName: cleanSchool.slice(0, 120),
        amountCents,
        paymentMethod: finalMethod,
        recurringEnabled,
        cardBrand,
        cardHolder: cardHolderClean,
        cardExpiry: cardExpiryClean,
        cardLast4,
        pixKeyUsed,
        txId,
        bankConfirmationCode,
        generatedKeyId,
        status: 'paid' as const,
        periodStartIso,
        periodEndIso,
        paymentGateway,
        ...(receiptAuto
          ? {
              receiptFileName: receiptAuto.receiptFileName.slice(0, 180),
              receiptTransactionDateIso: receiptAuto.transactionDateIso.slice(0, 40),
              receiptTransactionDateLabel: receiptAuto.transactionDateLabel.slice(0, 40),
              receiptAutoVerified: true,
              receiptVerificationSummary: receiptAuto.summary.slice(0, 300),
              provisional24hAccess: true,
              developerReviewStatus: 'pending_review' as const,
            }
          : {}),
        ...(params.stripeVerified
          ? {
              stripePaymentIntentId: params.stripeVerified.paymentIntentId.slice(0, 128),
              stripeSubscriptionId: (params.stripeVerified.subscriptionId || '').slice(0, 128),
              stripeCustomerId: (params.stripeVerified.customerId || '').slice(0, 128),
              receiptUrl: (params.stripeVerified.receiptUrl || '').slice(0, 512),
              invoiceId: (params.stripeVerified.invoiceId || '').slice(0, 128),
              invoiceNumber: (params.stripeVerified.invoiceNumber || '').slice(0, 64),
              hostedInvoiceUrl: (params.stripeVerified.hostedInvoiceUrl || '').slice(0, 512),
              invoicePdf: (params.stripeVerified.invoicePdf || '').slice(0, 512),
              taxAmountCents: Number(params.stripeVerified.taxAmountCents || 0),
            }
          : {}),
        createdAt: serverTimestamp(),
      };

      const batch = writeBatch(db);
      batch.set(doc(db, 'billingPayments', paymentId), paymentPayload);
      batch.set(doc(db, 'issuedAccessKeys', generatedKeyId), {
        schoolId,
        keyPreview: maskAccessKey(generatedAccessKey),
        keyHash: accessKeyHash,
        source: 'auto_payment_registration',
        adminCode: normalizedCode,
        adminEmail: googleEmail.slice(0, 160),
        schoolName: cleanSchool.slice(0, 120),
        paymentId,
        bankConfirmationCode,
        status: 'active',
        blockedReason: '',
        expiresAtIso: periodEndIso,
        createdByUid: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const optionalPassword = params.loginPassword || '';
      const hasInitialPassword = optionalPassword.trim().length >= 6 && optionalPassword.length <= 64;
      const initialPasswordSalt = hasInitialPassword ? generatePasswordSalt() : '';
      const initialPasswordHash = hasInitialPassword
        ? await hashAdminLoginPassword(optionalPassword, initialPasswordSalt)
        : '';

      batch.set(doc(db, 'schools', schoolId), {
        schoolId,
        schoolName: cleanSchool.slice(0, 120),
        inepCode: (params.inepCode || '').trim().slice(0, 24),
        cnpj: (params.cnpj || '').trim().slice(0, 24),
        city: (params.city || '').trim().slice(0, 80),
        state: (params.state || '').trim().toUpperCase().slice(0, 4),
        phone: (params.phone || '').trim().slice(0, 24),
        contactEmail: googleEmail.slice(0, 160),
        adminUid: uid,
        adminName: cleanName.slice(0, 120),
        adminEmail: googleEmail.slice(0, 160),
        adminCode: normalizedCode,
        roleTitle: cleanRoleTitle.slice(0, 80),
        accessKeyHash,
        ...(hasInitialPassword
          ? {
              loginPasswordHash: initialPasswordHash,
              loginPasswordSalt: initialPasswordSalt,
              passwordConfigured: true,
              passwordUpdatedAtIso: paymentDateIso,
            }
          : {
              passwordConfigured: false,
            }),
        inviteId: '',
        licenseExpiresAtIso: periodEndIso,
        recurringCreditEnabled: recurringEnabled,
        lastPaymentMethod: finalMethod,
        lastPaymentDateIso: paymentDateIso,
        lastPaymentId: paymentId,
        keyBlocked: false,
        blockedReason: '',
        active: true,
        studentsCount: 0,
        classroomsCount: 0,
        operatorsCount: 0,
        criticalStudentsCount: 0,
        activeBuscaCasesCount: 0,
        averageAttendance: 0,
        lastActivityAtIso: paymentDateIso,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(doc(db, 'adminCodeClaims', codeClaimHash), {
        claimHash: codeClaimHash,
        claimType: 'admin_code',
        ownerUid: uid,
        schoolId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(doc(db, 'adminEmailClaims', emailClaimHash), {
        claimHash: emailClaimHash,
        claimType: 'admin_email',
        ownerUid: uid,
        schoolId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(adminRef, {
        uid,
        email: googleEmail.slice(0, 160),
        adminCode: normalizedCode,
        displayName: cleanName.slice(0, 120),
        roleTitle: cleanRoleTitle.slice(0, 80),
        schoolId,
        schoolName: cleanSchool.slice(0, 120),
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(doc(db, 'schools', schoolId, 'settings', 'rosterMeta'), {
        schoolId,
        customized: true,
        updatedByUid: uid,
        updatedByEmail: googleEmail.slice(0, 160),
        updatedAt: serverTimestamp(),
      });

      try {
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, `schools/${schoolId}`);
      }

      saveVerifiedSessionMarker(firebaseUser.uid, 'registration_receipt', schoolId);

      await writeAuditLog({
        schoolId,
        action: 'admin_registered',
        actorUid: firebaseUser.uid,
        actorEmail: googleEmail,
        targetOperatorId: generatedKeyId,
        targetEmail: googleEmail,
        summary: receiptAuto
          ? `Escola "${cleanSchool}" cadastrada via comprovante Pix conferido (Data ${receiptAuto.transactionDateLabel} · ID ${txId}); chave ${maskAccessKey(generatedAccessKey)} ativa por 24h.`
          : `Escola "${cleanSchool}" cadastrada (${bankConfirmationCode}); chave ${maskAccessKey(generatedAccessKey)} gerada automaticamente (${expDays}d).`,
      });

      const licenseInfo: LicenseStatusInfo = {
        schoolId,
        adminCode: normalizedCode,
        schoolName: cleanSchool.slice(0, 120),
        licenseExpiresAtIso: periodEndIso,
        daysRemaining: is24hProvisional ? 1 : expDays,
        isExpired: false,
        keyBlocked: false,
        recurringCreditEnabled: recurringEnabled,
        lastPaymentMethod: finalMethod,
        lastPaymentDateIso: paymentDateIso,
      };

      return {
        session: {
          uid: firebaseUser.uid,
          email: googleEmail,
          schoolId,
          schoolName: cleanSchool.slice(0, 120),
          adminCode: normalizedCode,
          displayName: cleanName,
          photoURL: firebaseUser.photoURL || undefined,
          role: 'admin',
          roleTitle: cleanRoleTitle,
          allowedModules: ADMIN_ALLOWED_MODULES,
          assignedClassIds: [],
          licenseInfo,
        },
        generatedAccessKey,
        bankConfirmationCode,
        payment: {
          id: paymentId,
          schoolId,
          payerUid: uid,
          payerEmail: googleEmail,
          adminCode: normalizedCode,
          schoolName: cleanSchool.slice(0, 120),
          amountCents,
          paymentMethod: finalMethod,
          recurringEnabled,
          cardBrand,
          cardHolder: cardHolderClean,
          cardExpiry: cardExpiryClean,
          cardLast4,
          pixKeyUsed,
          txId,
          bankConfirmationCode,
          generatedKeyId,
          status: 'paid',
          periodStartIso,
          periodEndIso,
          createdAt: 'Agora',
          paymentGateway,
          stripePaymentIntentId: params.stripeVerified?.paymentIntentId || undefined,
          stripeSubscriptionId: params.stripeVerified?.subscriptionId || undefined,
          stripeCustomerId: params.stripeVerified?.customerId || undefined,
          receiptUrl: params.stripeVerified?.receiptUrl || undefined,
          invoiceId: params.stripeVerified?.invoiceId || undefined,
          invoiceNumber: params.stripeVerified?.invoiceNumber || undefined,
          hostedInvoiceUrl: params.stripeVerified?.hostedInvoiceUrl || undefined,
          invoicePdf: params.stripeVerified?.invoicePdf || undefined,
          taxAmountCents: params.stripeVerified?.taxAmountCents,
          receiptFileName: receiptAuto?.receiptFileName,
          receiptTransactionDateIso: receiptAuto?.transactionDateIso,
          receiptTransactionDateLabel: receiptAuto?.transactionDateLabel,
          receiptAutoVerified: receiptAuto ? true : undefined,
          receiptVerificationSummary: receiptAuto?.summary,
          provisional24hAccess: is24hProvisional || undefined,
          developerReviewStatus: receiptAuto ? 'pending_review' : undefined,
        },
      };
    });
  },

  /**
   * Registers a new School + Administrator redeeming a Developer's pre-issued Access Key.
   * Supports multiple schools redeeming their respective invite keys simultaneously.
   */
  async registerSingleAdmin(params: {
    developerKey: string;
    displayName: string;
    email: string;
    adminCode: string;
    roleTitle: string;
    schoolName: string;
    inepCode?: string;
    cnpj?: string;
    city?: string;
    state?: string;
    phone?: string;
    personalLoginKey?: string;
    loginPassword?: string;
  }): Promise<{ session: UserSessionProfile | null; errorMessage?: string }> {
    const cleanDeveloperKey = params.developerKey.trim();
    const cleanName = params.displayName.trim();
    const normalizedEmail = params.email.trim().toLowerCase();
    const normalizedCode = params.adminCode.trim().toUpperCase();
    const cleanRoleTitle = params.roleTitle.trim() || 'Administrador Geral / Direção';
    const cleanSchool = params.schoolName.trim() || 'Nova Escola EduRadar';
    const rawPassword = params.loginPassword ?? params.personalLoginKey ?? '';

    if (cleanDeveloperKey.length < 6 || cleanDeveloperKey.length > 64) {
      return {
        session: null,
        errorMessage: 'Informe a Chave de Acesso gerada pelo desenvolvedor (mínimo 6 caracteres).',
      };
    }
    if (cleanName.length < 2 || cleanName.length > 120) {
      return { session: null, errorMessage: 'Informe o nome completo do administrador (2 a 120 caracteres).' };
    }
    if (cleanSchool.length < 2 || cleanSchool.length > 120) {
      return { session: null, errorMessage: 'Informe o nome completo da escola (2 a 120 caracteres).' };
    }
    if (cleanRoleTitle.length < 2 || cleanRoleTitle.length > 80) {
      return { session: null, errorMessage: 'Informe o cargo administrativo (2 a 80 caracteres).' };
    }
    if (!normalizedEmail.includes('@') || normalizedEmail.length < 5 || normalizedEmail.length > 160) {
      return { session: null, errorMessage: 'Informe um e-mail Google válido para o administrador.' };
    }
    if (!CODE_REGEX.test(normalizedCode)) {
      return {
        session: null,
        errorMessage: 'O ID do Administrador deve ter 3 a 32 caracteres (letras, números, hífen ou underscore).',
      };
    }
    if (rawPassword.trim().length < 6 || rawPassword.length > 64) {
      return {
        session: null,
        errorMessage: 'Cadastre uma Senha de Login com 6 a 64 caracteres.',
      };
    }

    return runWithAuthFlowGuard(async () => {
      let firebaseUser = auth.currentUser;
      if (
        firebaseUser &&
        (firebaseUser.email || '').trim().toLowerCase() !== normalizedEmail
      ) {
        await signOut(auth);
        firebaseUser = null;
      }
      if (
        !firebaseUser ||
        !firebaseUser.emailVerified ||
        (firebaseUser.email || '').trim().toLowerCase() !== normalizedEmail
      ) {
        const result = await signInWithPopup(auth, googleProvider);
        firebaseUser = result.user;
      }
      const googleEmail = (firebaseUser.email || '').trim().toLowerCase();

      if (!firebaseUser.emailVerified) {
        await signOut(auth);
        return {
          session: null,
          errorMessage: 'Sua conta Google precisa estar com e-mail verificado para cadastrar o Administrador.',
        };
      }

      if (googleEmail !== normalizedEmail) {
        await signOut(auth);
        return {
          session: null,
          errorMessage: `O e-mail autenticado no Google (${googleEmail}) não corresponde ao e-mail informado (${normalizedEmail}).`,
        };
      }

      const inviteMatch = await findMatchingPendingAdminInvite(cleanDeveloperKey, googleEmail);
      if (inviteMatch.status !== 'valid') {
        await signOut(auth);
        const errorMap: Record<'consumed' | 'expired' | 'wrong_email' | 'not_found', string> = {
          consumed:
            'Esta chave de cadastro emitida pelo desenvolvedor já foi utilizada. Se a escola já foi ativada, utilize a aba "Entrar (Login)".',
          expired:
            'A Chave de Acesso gerada pelo desenvolvedor expirou. Realize o pagamento de cadastro ou solicite nova chave.',
          wrong_email:
            'Esta chave do desenvolvedor foi vinculada exclusivamente a outro e-mail de administrador.',
          not_found:
            'Chave prévia não encontrada no servidor. Verifique a chave ou utilize o cadastro com Pagamento e Confirmação Bancária.',
        };
        return {
          session: null,
          errorMessage: errorMap[inviteMatch.status],
        };
      }

      const { inviteRef, inviteData, matchedKeyHash } = inviteMatch;

      const uid = sanitizeId(firebaseUser.uid);
      const adminRef = doc(db, 'admins', uid);
      const codeClaimHash = await buildAdminCodeClaimHash(normalizedCode);
      const emailClaimHash = await buildAdminEmailClaimHash(googleEmail);
      const codeClaimRef = doc(db, 'adminCodeClaims', codeClaimHash);
      const emailClaimRef = doc(db, 'adminEmailClaims', emailClaimHash);

      let existingAdminSnap;
      let ownedSchoolsSnap;
      let codeClaimSnap;
      let emailClaimSnap;
      let lockSnap;
      try {
        [existingAdminSnap, ownedSchoolsSnap, codeClaimSnap, emailClaimSnap, lockSnap] =
          await Promise.all([
            getDoc(adminRef),
            getDocs(query(collection(db, 'schools'), where('adminUid', '==', uid), limit(50))),
            getDoc(codeClaimRef),
            getDoc(emailClaimRef),
            getDoc(doc(db, 'adminRegistry', 'lock')),
          ]);
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, `admins/${uid}`);
        throw error;
      }

      if (!ownedSchoolsSnap.empty) {
        const existingSchool = ownedSchoolsSnap.docs[0].data();
        await signOut(auth);
        return {
          session: null,
          errorMessage: `Este e-mail Google (${googleEmail}) já está registrado na conta de administrador da escola "${String(existingSchool.schoolName || '')}" (ID: ${String(existingSchool.adminCode || '')}). Não é permitido registrar o mesmo e-mail em outra conta de administrador.`,
        };
      }

      if (existingAdminSnap.exists()) {
        await signOut(auth);
        return {
          session: null,
          errorMessage: `Este e-mail Google (${googleEmail}) já possui uma conta de administrador registrada. Utilize a aba "Entrar (Login)" ou outro e-mail Google.`,
        };
      }

      const preCreatedSchoolId =
        typeof inviteData.consumedSchoolId === 'string' && inviteData.consumedSchoolId
          ? sanitizeId(inviteData.consumedSchoolId)
          : '';
      let targetSchoolId = preCreatedSchoolId || buildSchoolId(normalizedCode, uid);
      let existingPreSchoolSnap = null;
      if (preCreatedSchoolId) {
        try {
          const snap = await getDoc(doc(db, 'schools', preCreatedSchoolId));
          if (snap.exists()) {
            const preData = snap.data();
            const preAdminUid = String(preData.adminUid || '');
            if (!preAdminUid.startsWith('pre-') && preAdminUid !== uid) {
              await signOut(auth);
              return {
                session: null,
                errorMessage:
                  'Esta escola pré-cadastrada já foi reivindicada por outro administrador Google.',
              };
            }
            if (preAdminUid.startsWith('pre-')) {
              if (preData.adminEmail && String(preData.adminEmail).trim().toLowerCase() !== googleEmail) {
                await signOut(auth);
                return {
                  session: null,
                  errorMessage: `Esta chave pertence à escola pré-cadastrada para o e-mail ${String(preData.adminEmail)}.`,
                };
              }
              const preCode = String(preData.adminCode || '').trim().toUpperCase();
              if (preCode && preCode !== normalizedCode) {
                await signOut(auth);
                return {
                  session: null,
                  errorMessage: `Esta chave pertence à escola pré-cadastrada com o ID ${preCode}. Informe exatamente esse ID do Administrador.`,
                };
              }
              existingPreSchoolSnap = snap;
            } else {
              targetSchoolId = buildSchoolId(normalizedCode, uid);
            }
          } else {
            targetSchoolId = buildSchoolId(normalizedCode, uid);
          }
        } catch (error) {
          handleFirestoreError(error, OperationType.GET, `schools/${preCreatedSchoolId}`);
        }
      }

      const isClaimingOwnPreEmail =
        emailClaimSnap.exists() &&
        Boolean(existingPreSchoolSnap) &&
        String(emailClaimSnap.data()?.ownerUid || '').startsWith('pre-') &&
        String(emailClaimSnap.data()?.schoolId || '') === targetSchoolId;
      if (emailClaimSnap.exists() && !isClaimingOwnPreEmail) {
        await signOut(auth);
        return {
          session: null,
          errorMessage: `Este e-mail Google (${googleEmail}) já está registrado em outra conta de administrador. Não é permitido repetir o mesmo e-mail.`,
        };
      }

      const isClaimingOwnPreCode =
        codeClaimSnap.exists() &&
        Boolean(existingPreSchoolSnap) &&
        String(codeClaimSnap.data()?.ownerUid || '').startsWith('pre-') &&
        String(codeClaimSnap.data()?.schoolId || '') === targetSchoolId;
      const lockSameCode =
        !existingPreSchoolSnap &&
        lockSnap.exists() &&
        String(lockSnap.data()?.adminCode || '').trim().toUpperCase() === normalizedCode;
      if ((codeClaimSnap.exists() && !isClaimingOwnPreCode) || lockSameCode) {
        await signOut(auth);
        return {
          session: null,
          errorMessage: `O ID do Administrador "${normalizedCode}" já está registrado em outra conta de administrador. Informe um ID exclusivo.`,
        };
      }

      const accessKeyHash = matchedKeyHash;
      const nowIso = new Date().toISOString();
      const loginPasswordSalt = generatePasswordSalt();
      const loginPasswordHash = await hashAdminLoginPassword(rawPassword, loginPasswordSalt);
      const licenseExpiresAtIso =
        typeof inviteData.expiresAtIso === 'string' && inviteData.expiresAtIso.length >= 10
          ? inviteData.expiresAtIso
          : new Date(Date.now() + THIRTY_DAYS_MS).toISOString();

      const batch = writeBatch(db);

      batch.update(inviteRef, {
        status: 'consumed',
        consumedByUid: uid,
        consumedSchoolId: targetSchoolId,
        updatedAt: serverTimestamp(),
      });

      if (existingPreSchoolSnap) {
        const preData = existingPreSchoolSnap.data();
        batch.update(doc(db, 'schools', targetSchoolId), {
          schoolName: cleanSchool.slice(0, 120),
          inepCode: (params.inepCode || preData.inepCode || '').trim().slice(0, 24),
          cnpj: (params.cnpj || preData.cnpj || '').trim().slice(0, 24),
          city: (params.city || preData.city || '').trim().slice(0, 80),
          state: (params.state || preData.state || '').trim().toUpperCase().slice(0, 4),
          phone: (params.phone || preData.phone || '').trim().slice(0, 24),
          contactEmail: googleEmail.slice(0, 160),
          adminUid: uid,
          adminName: cleanName.slice(0, 120),
          adminEmail: googleEmail.slice(0, 160),
          roleTitle: cleanRoleTitle.slice(0, 80),
          accessKeyHash,
          loginPasswordHash,
          loginPasswordSalt,
          passwordConfigured: true,
          passwordUpdatedAtIso: nowIso,
          inviteId: inviteRef.id,
          licenseExpiresAtIso,
          lastActivityAtIso: nowIso,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(doc(db, 'schools', targetSchoolId), {
          schoolId: targetSchoolId,
          schoolName: cleanSchool.slice(0, 120),
          inepCode: (params.inepCode || '').trim().slice(0, 24),
          cnpj: (params.cnpj || '').trim().slice(0, 24),
          city: (params.city || '').trim().slice(0, 80),
          state: (params.state || '').trim().toUpperCase().slice(0, 4),
          phone: (params.phone || '').trim().slice(0, 24),
          contactEmail: googleEmail.slice(0, 160),
          adminUid: uid,
          adminName: cleanName.slice(0, 120),
          adminEmail: googleEmail.slice(0, 160),
          adminCode: normalizedCode,
          roleTitle: cleanRoleTitle.slice(0, 80),
          accessKeyHash,
          loginPasswordHash,
          loginPasswordSalt,
          passwordConfigured: true,
          passwordUpdatedAtIso: nowIso,
          inviteId: inviteRef.id,
          licenseExpiresAtIso,
          recurringCreditEnabled: false,
          lastPaymentMethod: 'initial_key',
          lastPaymentDateIso: '',
          lastPaymentId: '',
          keyBlocked: false,
          blockedReason: '',
          active: true,
          studentsCount: 0,
          classroomsCount: 0,
          operatorsCount: 0,
          criticalStudentsCount: 0,
          activeBuscaCasesCount: 0,
          averageAttendance: 0,
          lastActivityAtIso: nowIso,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      if (codeClaimSnap.exists()) {
        batch.update(codeClaimRef, {
          ownerUid: uid,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(codeClaimRef, {
          claimHash: codeClaimHash,
          claimType: 'admin_code',
          ownerUid: uid,
          schoolId: targetSchoolId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      if (emailClaimSnap.exists()) {
        batch.update(emailClaimRef, {
          ownerUid: uid,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(emailClaimRef, {
          claimHash: emailClaimHash,
          claimType: 'admin_email',
          ownerUid: uid,
          schoolId: targetSchoolId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      batch.set(adminRef, {
        uid,
        email: googleEmail.slice(0, 160),
        adminCode: normalizedCode,
        displayName: cleanName.slice(0, 120),
        roleTitle: cleanRoleTitle.slice(0, 80),
        schoolId: targetSchoolId,
        schoolName: cleanSchool.slice(0, 120),
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(doc(db, 'schools', targetSchoolId, 'settings', 'rosterMeta'), {
        schoolId: targetSchoolId,
        customized: true,
        updatedByUid: uid,
        updatedByEmail: googleEmail.slice(0, 160),
        updatedAt: serverTimestamp(),
      });

      try {
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, `schools/${targetSchoolId}`);
      }

      saveVerifiedSessionMarker(firebaseUser.uid, 'admin', targetSchoolId);

      await writeAuditLog({
        schoolId: targetSchoolId,
        action: 'admin_registered',
        actorUid: firebaseUser.uid,
        actorEmail: googleEmail,
        targetOperatorId: normalizedCode,
        targetEmail: googleEmail,
        summary: `Escola "${cleanSchool}" e administrador ${cleanName} (ID: ${normalizedCode}) cadastrados com chave prévia.`,
      });

      const daysRemaining = Math.max(
        1,
        Math.ceil((new Date(licenseExpiresAtIso).getTime() - Date.now()) / (24 * 60 * 60 * 1000))
      );

      return {
        session: {
          uid: firebaseUser.uid,
          email: googleEmail,
          schoolId: targetSchoolId,
          schoolName: cleanSchool.slice(0, 120),
          adminCode: normalizedCode,
          displayName: cleanName,
          photoURL: firebaseUser.photoURL || undefined,
          role: 'admin',
          roleTitle: cleanRoleTitle,
          allowedModules: ADMIN_ALLOWED_MODULES,
          assignedClassIds: [],
          licenseInfo: {
            schoolId: targetSchoolId,
            adminCode: normalizedCode,
            schoolName: cleanSchool.slice(0, 120),
            licenseExpiresAtIso,
            daysRemaining,
            isExpired: false,
            keyBlocked: false,
            recurringCreditEnabled: false,
            lastPaymentMethod: 'initial_key',
          },
        },
      };
    });
  },

  /**
   * Uses the post-payment released access key exclusively to authorize and set
   * the administrator's personal login password on /schools/{schoolId}.
   */
  async configureAdminPasswordWithAccessKey(params: {
    schoolId: string;
    accessKey: string;
    newPassword: string;
  }): Promise<{ ok: boolean; errorMessage?: string }> {
    const cleanSchoolId = sanitizeId(params.schoolId || '');
    const cleanAccessKey = params.accessKey.trim();
    const rawPassword = params.newPassword || '';

    if (!cleanSchoolId) {
      return { ok: false, errorMessage: 'Escola não identificada para configurar a senha.' };
    }
    if (cleanAccessKey.length < 6) {
      return { ok: false, errorMessage: 'Informe a Chave de Acesso liberada após o envio do comprovante.' };
    }
    if (rawPassword.trim().length < 6 || rawPassword.length > 64) {
      return { ok: false, errorMessage: 'A senha de login deve ter entre 6 e 64 caracteres.' };
    }

    const firebaseUser = auth.currentUser;
    if (!firebaseUser || !firebaseUser.emailVerified) {
      return {
        ok: false,
        errorMessage: 'Sessão Google expirada. Valide novamente sua conta Google para definir a senha.',
      };
    }

    const uid = sanitizeId(firebaseUser.uid);
    const googleEmail = (firebaseUser.email || '').trim().toLowerCase();
    const schoolRef = doc(db, 'schools', cleanSchoolId);

    try {
      const schoolSnap = await getDoc(schoolRef);
      if (!schoolSnap.exists()) {
        return { ok: false, errorMessage: 'Registro da escola não encontrado.' };
      }

      const schoolData = schoolSnap.data();
      if (String(schoolData.adminUid || '') !== uid) {
        return {
          ok: false,
          errorMessage: 'Acesso negado: esta conta Google não é a administradora desta escola.',
        };
      }

      const { exactHash, upperHash } = await computeCandidateKeyHashes(cleanAccessKey);
      const storedAccessKeyHash = String(schoolData.accessKeyHash || '');
      if (storedAccessKeyHash !== exactHash && storedAccessKeyHash !== upperHash) {
        return {
          ok: false,
          errorMessage: 'A Chave de Acesso informada não confere com a chave liberada para esta escola.',
        };
      }

      const nowIso = new Date().toISOString();
      const loginPasswordSalt = generatePasswordSalt();
      const loginPasswordHash = await hashAdminLoginPassword(rawPassword, loginPasswordSalt);

      await updateDoc(schoolRef, {
        loginPasswordHash,
        loginPasswordSalt,
        passwordConfigured: true,
        passwordUpdatedAtIso: nowIso,
        lastActivityAtIso: nowIso,
        updatedAt: serverTimestamp(),
      });

      await writeAuditLog({
        schoolId: cleanSchoolId,
        action: 'admin_password_updated',
        actorUid: firebaseUser.uid,
        actorEmail: googleEmail,
        targetOperatorId: String(schoolData.adminCode || ''),
        targetEmail: googleEmail,
        summary: `Senha de login do administrador configurada com uso da chave de ativação (${String(schoolData.schoolName || '')}).`,
      });

      return { ok: true };
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `schools/${cleanSchoolId}`);
    }
  },

  /**
   * Step 1 of "Esqueceu a senha?": verifies Google email ownership and locates
   * the registered school linked to that administrator's email.
   */
  async verifyAdminEmailForPasswordReset(params: {
    email: string;
    adminCode?: string;
  }): Promise<{
    ok: boolean;
    schoolId?: string;
    schoolName?: string;
    adminCode?: string;
    verifiedEmail?: string;
    errorMessage?: string;
  }> {
    const normalizedEmail = params.email.trim().toLowerCase();
    const optionalCode = (params.adminCode || '').trim().toUpperCase();

    if (!normalizedEmail.includes('@') || normalizedEmail.length < 5) {
      return { ok: false, errorMessage: 'Informe o e-mail cadastrado pelo administrador.' };
    }
    if (optionalCode && !CODE_REGEX.test(optionalCode)) {
      return { ok: false, errorMessage: 'O ID do Administrador informado é inválido.' };
    }

    return runWithAuthFlowGuard(async () => {
      let firebaseUser = auth.currentUser;
      if (
        firebaseUser &&
        (firebaseUser.email || '').trim().toLowerCase() !== normalizedEmail
      ) {
        await signOut(auth);
        firebaseUser = null;
      }
      if (
        !firebaseUser ||
        !firebaseUser.emailVerified ||
        (firebaseUser.email || '').trim().toLowerCase() !== normalizedEmail
      ) {
        const result = await signInWithPopup(auth, googleProvider);
        firebaseUser = result.user;
      }

      const googleEmail = (firebaseUser.email || '').trim().toLowerCase();
      if (!firebaseUser.emailVerified) {
        await signOut(auth);
        return { ok: false, errorMessage: 'Sua conta Google precisa estar com e-mail verificado.' };
      }
      if (googleEmail !== normalizedEmail) {
        await signOut(auth);
        return {
          ok: false,
          errorMessage: `O e-mail Google autenticado (${googleEmail}) não confere com o e-mail informado (${normalizedEmail}).`,
        };
      }

      const uid = sanitizeId(firebaseUser.uid);
      const ownedSchools: Array<{ id: string; data: Record<string, unknown> }> = [];

      try {
        const [adminSnap, ownedSnap] = await Promise.all([
          getDoc(doc(db, 'admins', uid)),
          getDocs(query(collection(db, 'schools'), where('adminUid', '==', uid), limit(20))),
        ]);
        ownedSnap.docs.forEach((d) => {
          ownedSchools.push({ id: d.id, data: d.data() as Record<string, unknown> });
        });
        if (ownedSchools.length === 0 && adminSnap.exists()) {
          const fallbackSchoolId = adminSnap.data()?.schoolId;
          if (typeof fallbackSchoolId === 'string' && fallbackSchoolId) {
            const sSnap = await getDoc(doc(db, 'schools', sanitizeId(fallbackSchoolId)));
            if (sSnap.exists() && sSnap.data()?.adminUid === uid) {
              ownedSchools.push({ id: sSnap.id, data: sSnap.data() as Record<string, unknown> });
            }
          }
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, `schools/reset-${uid}`);
      }

      const emailMatchedSchools = ownedSchools.filter(
        (s) => String(s.data.adminEmail || '').trim().toLowerCase() === googleEmail
      );

      if (emailMatchedSchools.length === 0) {
        await signOut(auth);
        return {
          ok: false,
          errorMessage: `Nenhuma escola cadastrada encontrada para o e-mail ${googleEmail}.`,
        };
      }

      const chosen = optionalCode
        ? emailMatchedSchools.find(
            (s) => String(s.data.adminCode || '').trim().toUpperCase() === optionalCode
          )
        : emailMatchedSchools[0];

      if (!chosen) {
        await signOut(auth);
        return {
          ok: false,
          errorMessage: `Nenhuma escola com o ID "${optionalCode}" foi encontrada para o e-mail ${googleEmail}.`,
        };
      }

      saveVerifiedSessionMarker(firebaseUser.uid, 'renewal_pending', chosen.id);
      return {
        ok: true,
        schoolId: chosen.id,
        schoolName: String(chosen.data.schoolName || 'Escola EduRadar'),
        adminCode: String(chosen.data.adminCode || 'ADM-001'),
        verifiedEmail: googleEmail,
      };
    });
  },

  /**
   * Step 2 of "Esqueceu a senha?": saves the newly formulated password on
   * /schools/{schoolId} after email ownership has been verified.
   */
  async resetAdminPasswordByEmail(params: {
    schoolId: string;
    email: string;
    newPassword: string;
  }): Promise<{ ok: boolean; adminCode?: string; errorMessage?: string }> {
    const cleanSchoolId = sanitizeId(params.schoolId || '');
    const normalizedEmail = params.email.trim().toLowerCase();
    const rawPassword = params.newPassword || '';

    if (!cleanSchoolId) {
      return { ok: false, errorMessage: 'Escola não selecionada para redefinição de senha.' };
    }
    if (rawPassword.trim().length < 6 || rawPassword.length > 64) {
      return { ok: false, errorMessage: 'A nova senha deve ter entre 6 e 64 caracteres.' };
    }

    return runWithAuthFlowGuard(async () => {
      const firebaseUser = auth.currentUser;
      const googleEmail = (firebaseUser?.email || '').trim().toLowerCase();
      if (!firebaseUser || !firebaseUser.emailVerified || googleEmail !== normalizedEmail) {
        return {
          ok: false,
          errorMessage: 'Verificação do e-mail Google expirada. Verifique seu e-mail novamente.',
        };
      }

      const uid = sanitizeId(firebaseUser.uid);
      const schoolRef = doc(db, 'schools', cleanSchoolId);
      let schoolData: Record<string, unknown> | null = null;

      try {
        const snap = await getDoc(schoolRef);
        if (snap.exists()) {
          schoolData = snap.data() as Record<string, unknown>;
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, `schools/${cleanSchoolId}`);
      }

      if (
        !schoolData ||
        String(schoolData.adminUid || '') !== uid ||
        String(schoolData.adminEmail || '').trim().toLowerCase() !== googleEmail
      ) {
        clearVerifiedSessionMarker();
        await signOut(auth);
        return {
          ok: false,
          errorMessage: 'O e-mail verificado não corresponde ao administrador titular desta escola.',
        };
      }

      const nowIso = new Date().toISOString();
      const loginPasswordSalt = generatePasswordSalt();
      const loginPasswordHash = await hashAdminLoginPassword(rawPassword, loginPasswordSalt);
      const adminCode = String(schoolData.adminCode || 'ADM-001');

      try {
        await updateDoc(schoolRef, {
          loginPasswordHash,
          loginPasswordSalt,
          passwordConfigured: true,
          passwordUpdatedAtIso: nowIso,
          lastActivityAtIso: nowIso,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `schools/${cleanSchoolId}`);
      }

      await writeAuditLog({
        schoolId: cleanSchoolId,
        action: 'admin_password_updated',
        actorUid: firebaseUser.uid,
        actorEmail: googleEmail,
        targetOperatorId: adminCode,
        targetEmail: googleEmail,
        summary: `Senha do administrador (${adminCode}) redefinida via verificação do e-mail cadastrado (${googleEmail}).`,
      });

      clearVerifiedSessionMarker();
      await signOut(auth);
      return { ok: true, adminCode };
    });
  },

  /**
   * Authenticates a registered School Administrator validating Google Email + Admin ID + Password
   * against their isolated /schools/{schoolId} record (falling back to legacy accessKeyHash only if no password was configured yet).
   */
  async signInSingleAdmin(params: {
    email: string;
    adminCode: string;
    password?: string;
    accessKey?: string;
  }): Promise<{
    session: UserSessionProfile | null;
    expiredLicense?: LicenseStatusInfo;
    billingConfig?: DeveloperBillingConfig | null;
    errorMessage?: string;
  }> {
    const normalizedEmail = params.email.trim().toLowerCase();
    const normalizedCode = params.adminCode.trim().toUpperCase();
    const rawCredential = params.password ?? params.accessKey ?? '';
    const cleanKey = rawCredential.trim();

    if (!normalizedEmail.includes('@')) {
      return { session: null, errorMessage: 'Informe o e-mail do Administrador cadastrado.' };
    }
    if (!CODE_REGEX.test(normalizedCode)) {
      return { session: null, errorMessage: 'Informe o ID do Administrador válido (ex: ADM-001).' };
    }
    if (cleanKey.length < 4) {
      return { session: null, errorMessage: 'Informe a Senha do Administrador.' };
    }

    return runWithAuthFlowGuard(async () => {
      let firebaseUser = auth.currentUser;
      if (
        firebaseUser &&
        (firebaseUser.email || '').trim().toLowerCase() !== normalizedEmail
      ) {
        await signOut(auth);
        firebaseUser = null;
      }
      if (
        !firebaseUser ||
        !firebaseUser.emailVerified ||
        (firebaseUser.email || '').trim().toLowerCase() !== normalizedEmail
      ) {
        const result = await signInWithPopup(auth, googleProvider);
        firebaseUser = result.user;
      }
      const googleEmail = (firebaseUser.email || '').trim().toLowerCase();

      if (!firebaseUser.emailVerified) {
        await signOut(auth);
        return {
          session: null,
          errorMessage: 'Sua conta Google precisa estar com e-mail verificado.',
        };
      }

      if (googleEmail !== normalizedEmail) {
        await signOut(auth);
        return {
          session: null,
          errorMessage: `O e-mail da conta Google (${googleEmail}) não confere com o e-mail informado (${normalizedEmail}).`,
        };
      }

      const uid = sanitizeId(firebaseUser.uid);
      const adminRef = doc(db, 'admins', uid);
      let adminSnapExists = false;
      let adminData: Record<string, unknown> = {};
      let schoolId = '';
      let schoolData: Record<string, unknown> | null = null;
      let freshlyClaimedViaInvite = false;
      const ownedSchools: Array<{ id: string; data: Record<string, unknown> }> = [];
      const { exactHash: candidateExactHash, upperHash: candidateUpperHash } =
        await computeCandidateKeyHashes(cleanKey);

      try {
        const [adminSnap, ownedSnap] = await Promise.all([
          getDoc(adminRef),
          getDocs(query(collection(db, 'schools'), where('adminUid', '==', uid), limit(50))),
        ]);
        adminSnapExists = adminSnap.exists();
        if (adminSnap.exists()) {
          adminData = adminSnap.data();
        }
        ownedSnap.docs.forEach((d) => {
          ownedSchools.push({ id: d.id, data: d.data() as Record<string, unknown> });
        });

        // Also check admins/{uid}.schoolId fallback if not yet present in ownedSchools
        if (
          typeof adminData.schoolId === 'string' &&
          adminData.schoolId &&
          !ownedSchools.some((s) => s.id === adminData.schoolId)
        ) {
          const fallbackSnap = await getDoc(doc(db, 'schools', sanitizeId(adminData.schoolId)));
          if (fallbackSnap.exists() && fallbackSnap.data()?.adminUid === uid) {
            ownedSchools.push({
              id: fallbackSnap.id,
              data: fallbackSnap.data() as Record<string, unknown>,
            });
          }
        }

        // Strict match by Admin ID + configured Password (or legacy Access Key if password not yet configured)
        const codeMatchedSchools = ownedSchools.filter(
          (s) => String(s.data.adminCode || '').toUpperCase() === normalizedCode
        );
        let exactCredentialMatched: { id: string; data: Record<string, unknown> } | undefined;
        for (const s of codeMatchedSchools) {
          const pwdHash = typeof s.data.loginPasswordHash === 'string' ? s.data.loginPasswordHash : '';
          const pwdSalt = typeof s.data.loginPasswordSalt === 'string' ? s.data.loginPasswordSalt : undefined;
          if (pwdHash) {
            if (await verifyAdminLoginPassword(rawCredential, pwdHash, pwdSalt)) {
              exactCredentialMatched = s;
              break;
            }
          } else {
            const sh = String(s.data.accessKeyHash || '');
            if (sh === candidateExactHash || sh === candidateUpperHash) {
              exactCredentialMatched = s;
              break;
            }
          }
        }

        if (exactCredentialMatched) {
          schoolId = exactCredentialMatched.id;
          schoolData = exactCredentialMatched.data;
        } else if (codeMatchedSchools.length > 0) {
          const firstHasConfiguredPassword = Boolean(codeMatchedSchools[0].data.loginPasswordHash);
          if (firstHasConfiguredPassword) {
            schoolId = codeMatchedSchools[0].id;
            schoolData = codeMatchedSchools[0].data;
          } else {
            const inviteMatch = await findMatchingPendingAdminInvite(cleanKey, googleEmail);
            if (inviteMatch.status === 'valid') {
              const inviteSchoolId =
                typeof inviteMatch.inviteData.consumedSchoolId === 'string' &&
                inviteMatch.inviteData.consumedSchoolId
                  ? sanitizeId(inviteMatch.inviteData.consumedSchoolId)
                  : '';
              if (inviteSchoolId) {
                const targetOwned = ownedSchools.find((s) => s.id === inviteSchoolId);
                if (targetOwned) {
                  schoolId = targetOwned.id;
                  schoolData = targetOwned.data;
                }
              }
            } else {
              let issuedMatchedSchool: { id: string; data: Record<string, unknown> } | undefined;
              if (codeMatchedSchools.length > 1) {
                try {
                  const keysSnap = await getDocs(
                    query(collection(db, 'issuedAccessKeys'), where('createdByUid', '==', uid), limit(50))
                  );
                  const activeIssued = keysSnap.docs.find((d) => {
                    const k = d.data();
                    const kh = String(k.keyHash || '');
                    const matchesHash = kh === candidateExactHash || kh === candidateUpperHash;
                    const isNotExpired =
                      !k.expiresAtIso || new Date(String(k.expiresAtIso)).getTime() > Date.now();
                    return (
                      matchesHash &&
                      k.status === 'active' &&
                      isNotExpired &&
                      typeof k.schoolId === 'string' &&
                      codeMatchedSchools.some((cs) => cs.id === k.schoolId)
                    );
                  });
                  if (activeIssued) {
                    const targetId = String(activeIssued.data().schoolId || '');
                    issuedMatchedSchool = codeMatchedSchools.find((cs) => cs.id === targetId);
                  }
                } catch {
                  // Non-blocking fallback
                }
              }
              const chosen = issuedMatchedSchool || codeMatchedSchools[0];
              schoolId = chosen.id;
              schoolData = chosen.data;
            }
          }
        }

        // Auto-migrate legacy singleton adminRegistry/lock ONLY when no owned school matched and lock's adminCode matches
        if (!schoolData && ownedSchools.length === 0) {
          const lockSnap = await getDoc(doc(db, 'adminRegistry', 'lock'));
          if (
            lockSnap.exists() &&
            lockSnap.data().primaryAdminUid === uid &&
            String(lockSnap.data().adminCode || 'ADM-001').toUpperCase() === normalizedCode
          ) {
            const ld = lockSnap.data();
            const migratedId = buildSchoolId(String(ld.adminCode || 'ADM-001'), uid);
            const legacyPayload = {
              schoolId: migratedId,
              schoolName: String(ld.schoolName || 'EDURADAR - Gestão e controle educacional').slice(0, 120),
              inepCode: '',
              cnpj: '',
              city: '',
              state: '',
              phone: '',
              contactEmail: googleEmail.slice(0, 160),
              adminUid: uid,
              adminName:
                (typeof adminData.displayName === 'string' && adminData.displayName) ||
                firebaseUser.displayName ||
                'Administrador Escolar',
              adminEmail: googleEmail.slice(0, 160),
              adminCode: String(ld.adminCode || 'ADM-001'),
              roleTitle:
                (typeof adminData.roleTitle === 'string' && adminData.roleTitle) ||
                'Administrador Geral / Direção',
              accessKeyHash: String(ld.accessKeyHash || ''),
              inviteId: '',
              licenseExpiresAtIso:
                typeof ld.licenseExpiresAtIso === 'string' && ld.licenseExpiresAtIso.length >= 10
                  ? ld.licenseExpiresAtIso
                  : new Date(Date.now() + THIRTY_DAYS_MS).toISOString(),
              recurringCreditEnabled: Boolean(ld.recurringCreditEnabled),
              lastPaymentMethod: ld.lastPaymentMethod || 'initial_key',
              lastPaymentDateIso: typeof ld.lastPaymentDateIso === 'string' ? ld.lastPaymentDateIso : '',
              lastPaymentId: typeof ld.lastPaymentId === 'string' ? ld.lastPaymentId : '',
              keyBlocked: Boolean(ld.keyBlocked),
              blockedReason: typeof ld.blockedReason === 'string' ? ld.blockedReason : '',
              active: !Boolean(ld.keyBlocked),
              studentsCount: 0,
              classroomsCount: 0,
              operatorsCount: 0,
              criticalStudentsCount: 0,
              activeBuscaCasesCount: 0,
              averageAttendance: 0,
              lastActivityAtIso: new Date().toISOString(),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            };
            const batch = writeBatch(db);
            batch.set(doc(db, 'schools', migratedId), legacyPayload);
            if (adminSnapExists) {
              batch.update(adminRef, {
                adminCode: legacyPayload.adminCode,
                schoolId: migratedId,
                schoolName: legacyPayload.schoolName,
                updatedAt: serverTimestamp(),
              });
            } else {
              batch.set(adminRef, {
                uid,
                email: googleEmail.slice(0, 160),
                adminCode: legacyPayload.adminCode,
                displayName: legacyPayload.adminName.slice(0, 120),
                roleTitle: legacyPayload.roleTitle.slice(0, 80),
                schoolId: migratedId,
                schoolName: legacyPayload.schoolName,
                createdBy: uid,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            }
            batch.set(doc(db, 'schools', migratedId, 'settings', 'rosterMeta'), {
              schoolId: migratedId,
              customized: true,
              updatedByUid: uid,
              updatedByEmail: googleEmail.slice(0, 160),
              updatedAt: serverTimestamp(),
            });
            const [migCodeHash, migEmailHash] = await Promise.all([
              buildAdminCodeClaimHash(legacyPayload.adminCode),
              buildAdminEmailClaimHash(googleEmail),
            ]);
            const [migCodeSnap, migEmailSnap] = await Promise.all([
              getDoc(doc(db, 'adminCodeClaims', migCodeHash)),
              getDoc(doc(db, 'adminEmailClaims', migEmailHash)),
            ]);
            if (!migCodeSnap.exists()) {
              batch.set(doc(db, 'adminCodeClaims', migCodeHash), {
                claimHash: migCodeHash,
                claimType: 'admin_code',
                ownerUid: uid,
                schoolId: migratedId,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            }
            if (!migEmailSnap.exists()) {
              batch.set(doc(db, 'adminEmailClaims', migEmailHash), {
                claimHash: migEmailHash,
                claimType: 'admin_email',
                ownerUid: uid,
                schoolId: migratedId,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            }
            await batch.commit();
            schoolId = migratedId;
            schoolData = legacyPayload;
          }
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, `admins/${uid}`);
      }

      // Case A: No existing owned school matches normalizedCode -> allow claiming a Developer pre-created school or pending invite key
      if (!schoolData || !schoolId) {
        if (ownedSchools.length > 0 || (adminSnapExists && typeof adminData.schoolId === 'string' && adminData.schoolId)) {
          const existingName = String(ownedSchools[0]?.data.schoolName || adminData.schoolName || '');
          const existingCode = String(ownedSchools[0]?.data.adminCode || adminData.adminCode || '');
          await signOut(auth);
          return {
            session: null,
            errorMessage: existingName
              ? `Esta conta Google (${googleEmail}) já está vinculada à escola "${existingName}" (ID: ${existingCode}). Não é permitido registrar outro ID ou nova conta de administrador com o mesmo e-mail.`
              : `Este e-mail Google (${googleEmail}) já está vinculado a outra conta de administrador.`,
          };
        }

        const inviteMatch = await findMatchingPendingAdminInvite(cleanKey, googleEmail);
        if (inviteMatch.status !== 'valid') {
          await signOut(auth);
          const errorMap: Record<'consumed' | 'expired' | 'wrong_email' | 'not_found', string> = {
            consumed:
              'Esta chave gerada pelo desenvolvedor já foi utilizada em outra ativação. Solicite uma nova chave ao desenvolvedor.',
            expired:
              'A Chave de Acesso gerada pelo desenvolvedor expirou. Solicite uma nova chave ou faça o cadastro com pagamento.',
            wrong_email:
              'Esta Chave de Acesso do desenvolvedor foi vinculada exclusivamente a outro e-mail Google.',
            not_found:
              'Nenhuma escola cadastrada encontrada para esta conta Google e a chave informada não corresponde a um convite ativo. Verifique os dados ou use "Cadastrar Nova Escola".',
          };
          return {
            session: null,
            errorMessage: errorMap[inviteMatch.status],
          };
        }

        const { inviteRef, inviteData, matchedKeyHash } = inviteMatch;
        const preCreatedSchoolId =
          typeof inviteData.consumedSchoolId === 'string' && inviteData.consumedSchoolId
            ? sanitizeId(inviteData.consumedSchoolId)
            : '';
        const licenseExpiresAtIso =
          typeof inviteData.expiresAtIso === 'string' && inviteData.expiresAtIso.length >= 10
            ? inviteData.expiresAtIso
            : new Date(Date.now() + THIRTY_DAYS_MS).toISOString();
        const nowIso = new Date().toISOString();

        const codeClaimHash = await buildAdminCodeClaimHash(normalizedCode);
        const emailClaimHash = await buildAdminEmailClaimHash(googleEmail);
        const codeClaimRef = doc(db, 'adminCodeClaims', codeClaimHash);
        const emailClaimRef = doc(db, 'adminEmailClaims', emailClaimHash);

        let preSchoolSnap = null;
        let codeClaimSnap;
        let emailClaimSnap;
        let lockSnap;
        try {
          [preSchoolSnap, codeClaimSnap, emailClaimSnap, lockSnap] = await Promise.all([
            preCreatedSchoolId ? getDoc(doc(db, 'schools', preCreatedSchoolId)) : Promise.resolve(null),
            getDoc(codeClaimRef),
            getDoc(emailClaimRef),
            getDoc(doc(db, 'adminRegistry', 'lock')),
          ]);
        } catch (error) {
          handleFirestoreError(error, OperationType.GET, `schools/${preCreatedSchoolId || uid}`);
          throw error;
        }

        if (preSchoolSnap && preSchoolSnap.exists()) {
          const preData = preSchoolSnap.data();
          const preAdminUid = String(preData.adminUid || '');
          if (!preAdminUid.startsWith('pre-') && preAdminUid !== uid) {
            await signOut(auth);
            return {
              session: null,
              errorMessage: 'Esta escola já está vinculada a outra conta Google de administrador.',
            };
          }
          if (preData.adminEmail && String(preData.adminEmail).toLowerCase() !== googleEmail) {
            await signOut(auth);
            return {
              session: null,
              errorMessage: `Esta escola pré-cadastrada está vinculada ao e-mail ${preData.adminEmail}.`,
            };
          }
          if (String(preData.adminCode || '').toUpperCase() !== normalizedCode) {
            await signOut(auth);
            return {
              session: null,
              errorMessage:
                'ID do Administrador incorreto. Verifique o ID cadastrado para sua escola pelo desenvolvedor.',
            };
          }

          const emailConflict =
            emailClaimSnap.exists() &&
            String(emailClaimSnap.data()?.schoolId || '') !== preCreatedSchoolId &&
            String(emailClaimSnap.data()?.ownerUid || '') !== uid;
          const codeConflict =
            codeClaimSnap.exists() &&
            String(codeClaimSnap.data()?.schoolId || '') !== preCreatedSchoolId &&
            String(codeClaimSnap.data()?.ownerUid || '') !== uid;
          if (emailConflict) {
            await signOut(auth);
            return {
              session: null,
              errorMessage: `Este e-mail Google (${googleEmail}) já está registrado em outra conta de administrador.`,
            };
          }
          if (codeConflict) {
            await signOut(auth);
            return {
              session: null,
              errorMessage: `O ID do Administrador "${normalizedCode}" já está registrado em outra conta de administrador.`,
            };
          }

          const targetSchoolName =
            String(preData.schoolName || inviteData.schoolNameHint || 'Escola EduRadar')
              .trim()
              .slice(0, 120) || 'Escola EduRadar';
          const fallbackPrevAdminName =
            ownedSchools.length === 0 && typeof adminData.displayName === 'string'
              ? adminData.displayName.trim()
              : '';
          const targetAdminName =
            String(preData.adminName || '').trim().slice(0, 120) ||
            fallbackPrevAdminName.slice(0, 120) ||
            (firebaseUser.displayName || '').trim().slice(0, 120) ||
            'Administrador Escolar';
          const targetRoleTitle =
            String(preData.roleTitle || '').trim().slice(0, 80) || 'Diretor(a) Escolar';

          const batch = writeBatch(db);
          batch.update(inviteRef, {
            status: 'consumed',
            consumedByUid: uid,
            consumedSchoolId: preCreatedSchoolId,
            updatedAt: serverTimestamp(),
          });
          if (preAdminUid.startsWith('pre-')) {
            batch.update(doc(db, 'schools', preCreatedSchoolId), {
              adminUid: uid,
              adminEmail: googleEmail.slice(0, 160),
              contactEmail: (String(preData.contactEmail || '') || googleEmail).slice(0, 160),
              accessKeyHash: matchedKeyHash,
              inviteId: inviteRef.id,
              licenseExpiresAtIso,
              lastActivityAtIso: nowIso,
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.update(doc(db, 'schools', preCreatedSchoolId), {
              accessKeyHash: matchedKeyHash,
              inviteId: inviteRef.id,
              licenseExpiresAtIso,
              keyBlocked: false,
              blockedReason: '',
              active: true,
              lastActivityAtIso: nowIso,
              updatedAt: serverTimestamp(),
            });
          }

          if (codeClaimSnap.exists() && String(codeClaimSnap.data()?.ownerUid || '').startsWith('pre-')) {
            batch.update(codeClaimRef, {
              ownerUid: uid,
              updatedAt: serverTimestamp(),
            });
          } else if (!codeClaimSnap.exists()) {
            batch.set(codeClaimRef, {
              claimHash: codeClaimHash,
              claimType: 'admin_code',
              ownerUid: uid,
              schoolId: preCreatedSchoolId,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }

          if (emailClaimSnap.exists() && String(emailClaimSnap.data()?.ownerUid || '').startsWith('pre-')) {
            batch.update(emailClaimRef, {
              ownerUid: uid,
              updatedAt: serverTimestamp(),
            });
          } else if (!emailClaimSnap.exists()) {
            batch.set(emailClaimRef, {
              claimHash: emailClaimHash,
              claimType: 'admin_email',
              ownerUid: uid,
              schoolId: preCreatedSchoolId,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }

          if (adminSnapExists) {
            batch.update(adminRef, {
              adminCode: normalizedCode,
              displayName: targetAdminName,
              roleTitle: targetRoleTitle,
              schoolId: preCreatedSchoolId,
              schoolName: targetSchoolName,
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.set(adminRef, {
              uid,
              email: googleEmail.slice(0, 160),
              adminCode: normalizedCode,
              displayName: targetAdminName,
              roleTitle: targetRoleTitle,
              schoolId: preCreatedSchoolId,
              schoolName: targetSchoolName,
              createdBy: uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }

          try {
            await batch.commit();
          } catch (error) {
            handleFirestoreError(error, OperationType.UPDATE, `schools/${preCreatedSchoolId}`);
          }

          schoolId = preCreatedSchoolId;
          schoolData = {
            ...preData,
            schoolName: targetSchoolName,
            adminName: targetAdminName,
            roleTitle: targetRoleTitle,
            adminUid: uid,
            adminEmail: googleEmail,
            adminCode: normalizedCode,
            accessKeyHash: matchedKeyHash,
            inviteId: inviteRef.id,
            licenseExpiresAtIso,
          };
          adminData = {
            ...adminData,
            displayName: targetAdminName,
            roleTitle: targetRoleTitle,
            schoolId: preCreatedSchoolId,
            schoolName: targetSchoolName,
          };
          freshlyClaimedViaInvite = true;
        } else {
          // Standalone Developer invite key issued from "Chaves & Convites": create the school automatically on first login
          const lockSameCode =
            lockSnap.exists() &&
            String(lockSnap.data()?.adminCode || '').trim().toUpperCase() === normalizedCode;
          if (emailClaimSnap.exists()) {
            await signOut(auth);
            return {
              session: null,
              errorMessage: `Este e-mail Google (${googleEmail}) já está registrado em outra conta de administrador.`,
            };
          }
          if (codeClaimSnap.exists() || lockSameCode) {
            await signOut(auth);
            return {
              session: null,
              errorMessage: `O ID do Administrador "${normalizedCode}" já está registrado em outra conta de administrador. Informe outro ID exclusivo.`,
            };
          }

          const targetSchoolId = buildSchoolId(normalizedCode, uid);
          const cleanSchoolHint =
            typeof inviteData.schoolNameHint === 'string' && inviteData.schoolNameHint.trim().length >= 2
              ? inviteData.schoolNameHint.trim().slice(0, 120)
              : 'Escola EduRadar';
          const fallbackPrevAdminName =
            ownedSchools.length === 0 && typeof adminData.displayName === 'string'
              ? adminData.displayName.trim()
              : '';
          const fallbackPrevRoleTitle =
            ownedSchools.length === 0 && typeof adminData.roleTitle === 'string'
              ? adminData.roleTitle.trim()
              : '';
          const targetAdminName = (
            fallbackPrevAdminName ||
            (firebaseUser.displayName || '').trim() ||
            'Administrador Escolar'
          ).slice(0, 120);
          const targetRoleTitle = (fallbackPrevRoleTitle || 'Diretor(a) Escolar').slice(0, 80);

          const newSchoolPayload = {
            schoolId: targetSchoolId,
            schoolName: cleanSchoolHint,
            inepCode: '',
            cnpj: '',
            city: '',
            state: '',
            phone: '',
            contactEmail: googleEmail.slice(0, 160),
            adminUid: uid,
            adminName: targetAdminName.length >= 2 ? targetAdminName : 'Administrador Escolar',
            adminEmail: googleEmail.slice(0, 160),
            adminCode: normalizedCode,
            roleTitle: targetRoleTitle.length >= 2 ? targetRoleTitle : 'Diretor(a) Escolar',
            accessKeyHash: matchedKeyHash,
            inviteId: inviteRef.id,
            licenseExpiresAtIso,
            recurringCreditEnabled: false,
            lastPaymentMethod: 'initial_key',
            lastPaymentDateIso: '',
            lastPaymentId: '',
            keyBlocked: false,
            blockedReason: '',
            active: true,
            studentsCount: 0,
            classroomsCount: 0,
            operatorsCount: 0,
            criticalStudentsCount: 0,
            activeBuscaCasesCount: 0,
            averageAttendance: 0,
            lastActivityAtIso: nowIso,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };

          const batch = writeBatch(db);
          batch.update(inviteRef, {
            status: 'consumed',
            consumedByUid: uid,
            consumedSchoolId: targetSchoolId,
            updatedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'schools', targetSchoolId), newSchoolPayload);
          batch.set(codeClaimRef, {
            claimHash: codeClaimHash,
            claimType: 'admin_code',
            ownerUid: uid,
            schoolId: targetSchoolId,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          batch.set(emailClaimRef, {
            claimHash: emailClaimHash,
            claimType: 'admin_email',
            ownerUid: uid,
            schoolId: targetSchoolId,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          if (adminSnapExists) {
            batch.update(adminRef, {
              adminCode: normalizedCode,
              displayName: newSchoolPayload.adminName,
              roleTitle: newSchoolPayload.roleTitle,
              schoolId: targetSchoolId,
              schoolName: cleanSchoolHint,
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.set(adminRef, {
              uid,
              email: googleEmail.slice(0, 160),
              adminCode: normalizedCode,
              displayName: newSchoolPayload.adminName,
              roleTitle: newSchoolPayload.roleTitle,
              schoolId: targetSchoolId,
              schoolName: cleanSchoolHint,
              createdBy: uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          batch.set(doc(db, 'schools', targetSchoolId, 'settings', 'rosterMeta'), {
            schoolId: targetSchoolId,
            customized: true,
            updatedByUid: uid,
            updatedByEmail: googleEmail.slice(0, 160),
            updatedAt: serverTimestamp(),
          });

          try {
            await batch.commit();
          } catch (error) {
            handleFirestoreError(error, OperationType.WRITE, `schools/${targetSchoolId}`);
          }

          schoolId = targetSchoolId;
          schoolData = newSchoolPayload;
          adminData = {
            ...adminData,
            displayName: newSchoolPayload.adminName,
            roleTitle: newSchoolPayload.roleTitle,
          };
          freshlyClaimedViaInvite = true;
        }
      } else {
        // Case B: Admin already owns an existing school record
        if (schoolData.adminUid !== uid) {
          await signOut(auth);
          return {
            session: null,
            errorMessage: 'Acesso negado: esta conta Google não é administradora da escola vinculada.',
          };
        }

        const existingCodeUpper = String(schoolData.adminCode || '').toUpperCase();
        if (existingCodeUpper !== normalizedCode) {
          await signOut(auth);
          return {
            session: null,
            errorMessage:
              'ID do Administrador incorreto. Verifique o identificador cadastrado para sua escola.',
          };
        }

        const storedPasswordHash =
          typeof schoolData.loginPasswordHash === 'string' ? schoolData.loginPasswordHash : '';
        const storedPasswordSalt =
          typeof schoolData.loginPasswordSalt === 'string' ? schoolData.loginPasswordSalt : undefined;
        const hasConfiguredPassword = Boolean(storedPasswordHash);

        let credentialMatched = false;
        const storedAccessHash = String(schoolData.accessKeyHash || '');

        if (hasConfiguredPassword) {
          credentialMatched = await verifyAdminLoginPassword(
            rawCredential,
            storedPasswordHash,
            storedPasswordSalt
          );
          if (!credentialMatched) {
            const typedAccessKeyInstead =
              storedAccessHash === candidateExactHash || storedAccessHash === candidateUpperHash;
            await signOut(auth);
            return {
              session: null,
              errorMessage: typedAccessKeyInstead
                ? 'Esta escola já possui uma senha pessoal cadastrada. No login, utilize sua Senha (a chave de acesso é usada apenas no cadastro/configuração). Se precisar, clique em "Esqueceu a senha?".'
                : 'Senha do Administrador incorreta. Verifique sua senha ou clique em "Esqueceu a senha?" para redefini-la.',
            };
          }
        } else {
          // Legacy fallback ONLY for schools registered before personal login passwords existed
          credentialMatched =
            storedAccessHash === candidateExactHash || storedAccessHash === candidateUpperHash;

          if (!credentialMatched) {
            const inviteMatch = await findMatchingPendingAdminInvite(cleanKey, googleEmail);
            if (inviteMatch.status === 'valid') {
              const inviteCodeUpper = String(inviteMatch.inviteData.defaultAdminCode || '').toUpperCase();
              const inviteSchoolId =
                typeof inviteMatch.inviteData.consumedSchoolId === 'string'
                  ? inviteMatch.inviteData.consumedSchoolId
                  : '';
              if (
                (inviteSchoolId && inviteSchoolId !== schoolId) ||
                (normalizedCode !== existingCodeUpper && normalizedCode !== inviteCodeUpper)
              ) {
                await signOut(auth);
                return {
                  session: null,
                  errorMessage:
                    'Esta Chave de Acesso pertence a outra unidade escolar ou o ID do Administrador não confere.',
                };
              }

              const nextExpIso =
                typeof inviteMatch.inviteData.expiresAtIso === 'string' &&
                inviteMatch.inviteData.expiresAtIso.length >= 10
                  ? inviteMatch.inviteData.expiresAtIso
                  : String(
                      schoolData.licenseExpiresAtIso ||
                        new Date(Date.now() + THIRTY_DAYS_MS).toISOString()
                    );
              const nowIso = new Date().toISOString();

              const batch = writeBatch(db);
              batch.update(inviteMatch.inviteRef, {
                status: 'consumed',
                consumedByUid: uid,
                consumedSchoolId: schoolId,
                updatedAt: serverTimestamp(),
              });
              batch.update(doc(db, 'schools', schoolId), {
                accessKeyHash: inviteMatch.matchedKeyHash,
                inviteId: inviteMatch.inviteRef.id,
                licenseExpiresAtIso: nextExpIso,
                keyBlocked: false,
                blockedReason: '',
                active: true,
                lastActivityAtIso: nowIso,
                updatedAt: serverTimestamp(),
              });
              const syncedAdminName =
                (typeof schoolData.adminName === 'string' && schoolData.adminName.trim()) ||
                (typeof adminData.displayName === 'string' && adminData.displayName.trim()) ||
                'Administrador Escolar';
              const syncedRoleTitle =
                (typeof schoolData.roleTitle === 'string' && schoolData.roleTitle.trim()) ||
                (typeof adminData.roleTitle === 'string' && adminData.roleTitle.trim()) ||
                'Diretor(a) Escolar';
              const syncedSchoolName = String(schoolData.schoolName || 'Escola EduRadar').slice(0, 120);

              if (adminSnapExists) {
                batch.update(adminRef, {
                  adminCode: normalizedCode,
                  displayName: syncedAdminName.slice(0, 120),
                  roleTitle: syncedRoleTitle.slice(0, 80),
                  schoolId,
                  schoolName: syncedSchoolName,
                  updatedAt: serverTimestamp(),
                });
              }

              try {
                await batch.commit();
              } catch (error) {
                handleFirestoreError(error, OperationType.UPDATE, `schools/${schoolId}`);
              }

              schoolData = {
                ...schoolData,
                adminCode: normalizedCode,
                accessKeyHash: inviteMatch.matchedKeyHash,
                inviteId: inviteMatch.inviteRef.id,
                licenseExpiresAtIso: nextExpIso,
                keyBlocked: false,
                blockedReason: '',
                active: true,
              };
              adminData = {
                ...adminData,
                adminCode: normalizedCode,
                displayName: syncedAdminName,
                roleTitle: syncedRoleTitle,
                schoolId,
                schoolName: syncedSchoolName,
              };
              credentialMatched = true;
            } else if (inviteMatch.status === 'expired') {
              await signOut(auth);
              return {
                session: null,
                errorMessage:
                  'A nova Chave de Acesso gerada pelo desenvolvedor expirou. Solicite uma nova chave.',
              };
            } else if (inviteMatch.status === 'wrong_email') {
              await signOut(auth);
              return {
                session: null,
                errorMessage:
                  'Esta Chave de Acesso foi vinculada exclusivamente a outro e-mail de administrador.',
              };
            }

            if (!credentialMatched && existingCodeUpper === normalizedCode) {
              try {
                const keysSnap = await getDocs(
                  query(collection(db, 'issuedAccessKeys'), where('createdByUid', '==', uid), limit(50))
                );
                const activeIssued = keysSnap.docs.find((d) => {
                  const k = d.data();
                  const kh = String(k.keyHash || '');
                  const matchesHash = kh === candidateExactHash || kh === candidateUpperHash;
                  const matchesSchool = !k.schoolId || k.schoolId === schoolId;
                  const isNotExpired =
                    !k.expiresAtIso || new Date(String(k.expiresAtIso)).getTime() > Date.now();
                  return matchesHash && matchesSchool && k.status === 'active' && isNotExpired;
                });
                if (activeIssued) {
                  credentialMatched = true;
                  const newHash = String(activeIssued.data().keyHash || candidateExactHash);
                  try {
                    await updateDoc(doc(db, 'schools', schoolId), {
                      accessKeyHash: newHash,
                      lastActivityAtIso: new Date().toISOString(),
                      updatedAt: serverTimestamp(),
                    });
                  } catch {
                    // Non-blocking sync
                  }
                }
              } catch {
                // Non-blocking fallback
              }
            }
          }

          if (!credentialMatched) {
            await signOut(auth);
            return {
              session: null,
              errorMessage:
                'Senha ou Chave de Acesso incorreta. Se desejar definir uma nova senha, clique em "Esqueceu a senha?".',
            };
          }
        }
      }

      const licenseInfo = buildLicenseStatusInfo(schoolData, schoolId);
      if (licenseInfo.keyBlocked) {
        await writeAuditLog({
          schoolId,
          action: 'payment_default_blocked',
          actorUid: firebaseUser.uid,
          actorEmail: googleEmail,
          targetOperatorId: normalizedCode,
          targetEmail: googleEmail,
          summary: `Tentativa de acesso da escola "${licenseInfo.schoolName}" bloqueada por falta de pagamento (${licenseInfo.blockedReason || 'Chave bloqueada pelo desenvolvedor'}).`,
        });
        saveVerifiedSessionMarker(firebaseUser.uid, 'renewal_pending');
        const billingConfig = await this.getBillingConfig();
        return {
          session: null,
          expiredLicense: licenseInfo,
          billingConfig,
        };
      }

      if (licenseInfo.isExpired) {
        await writeAuditLog({
          schoolId,
          action: 'payment_default_blocked',
          actorUid: firebaseUser.uid,
          actorEmail: googleEmail,
          targetOperatorId: normalizedCode,
          targetEmail: googleEmail,
          summary: `Acesso da escola "${licenseInfo.schoolName}" retido por vencimento da licença (ID: ${normalizedCode}).`,
        });
        saveVerifiedSessionMarker(firebaseUser.uid, 'renewal_pending');
        const billingConfig = await this.getBillingConfig();
        return {
          session: null,
          expiredLicense: licenseInfo,
          billingConfig,
        };
      }

      const resolvedAdminName =
        (typeof schoolData.adminName === 'string' && schoolData.adminName.trim()) ||
        (typeof adminData.displayName === 'string' && adminData.displayName.trim()) ||
        (firebaseUser.displayName || '').trim() ||
        'Administrador Escolar';
      const resolvedRoleTitle =
        (typeof schoolData.roleTitle === 'string' && schoolData.roleTitle.trim()) ||
        (typeof adminData.roleTitle === 'string' && adminData.roleTitle.trim()) ||
        'Diretor(a) Escolar';

      // Stamp lastActivityAtIso and keep admins/{uid} strictly synced to the logged-in school
      if (!freshlyClaimedViaInvite) {
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'schools', schoolId), {
            lastActivityAtIso: new Date().toISOString(),
            updatedAt: serverTimestamp(),
          });
          const needsAdminSync =
            adminData.schoolId !== schoolId ||
            adminData.adminCode !== normalizedCode ||
            adminData.displayName !== resolvedAdminName.slice(0, 120) ||
            adminData.roleTitle !== resolvedRoleTitle.slice(0, 80) ||
            adminData.schoolName !== licenseInfo.schoolName.slice(0, 120);

          if (adminSnapExists && needsAdminSync) {
            batch.update(adminRef, {
              adminCode: normalizedCode,
              displayName: resolvedAdminName.slice(0, 120),
              roleTitle: resolvedRoleTitle.slice(0, 80),
              schoolId,
              schoolName: licenseInfo.schoolName.slice(0, 120),
              updatedAt: serverTimestamp(),
            });
          } else if (!adminSnapExists) {
            batch.set(adminRef, {
              uid,
              email: googleEmail.slice(0, 160),
              adminCode: normalizedCode,
              displayName: resolvedAdminName.slice(0, 120),
              roleTitle: resolvedRoleTitle.slice(0, 80),
              schoolId,
              schoolName: licenseInfo.schoolName.slice(0, 120),
              createdBy: uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          await batch.commit();
        } catch {
          // Non-blocking sync
        }
      }

      // Ensure uniqueness claims exist for legacy schools on login
      void ensureAdminClaimsForSchool({
        schoolId,
        adminUid: uid,
        adminCode: normalizedCode,
        adminEmail: googleEmail,
      }).catch(() => undefined);

      saveVerifiedSessionMarker(firebaseUser.uid, 'admin', schoolId);

      await writeAuditLog({
        schoolId,
        action: freshlyClaimedViaInvite ? 'admin_registered' : 'admin_login',
        actorUid: firebaseUser.uid,
        actorEmail: googleEmail,
        targetOperatorId: normalizedCode,
        targetEmail: googleEmail,
        summary: freshlyClaimedViaInvite
          ? `Escola "${licenseInfo.schoolName}" ativada e vinculada ao administrador (ID: ${normalizedCode}) via chave do desenvolvedor.`
          : `Autenticação administrativa da escola "${licenseInfo.schoolName}" (ID: ${normalizedCode}) concluída.`,
      });

      return {
        session: {
          uid: firebaseUser.uid,
          email: googleEmail,
          schoolId,
          schoolName: licenseInfo.schoolName,
          adminCode: normalizedCode,
          displayName: resolvedAdminName,
          photoURL: firebaseUser.photoURL || undefined,
          role: 'admin',
          roleTitle: resolvedRoleTitle,
          allowedModules: ADMIN_ALLOWED_MODULES,
          assignedClassIds: [],
          licenseInfo,
        },
      };
    });
  },

  /**
   * Processes monthly renewal payment for the authenticated school administrator,
   * clears any non-payment block on /schools/{schoolId}, and extends the license.
   */
  async renewMonthlyLicense(params: {
    method: BillingPaymentMethod;
    cardNumber?: string;
    cardHolder?: string;
    cardExpiry?: string;
    cardCvv?: string;
    recurringCreditEnabled?: boolean;
    pixTxId?: string;
    pixKeyUsedOverride?: string;
    schoolId?: string;
    stripeVerified?: StripeVerifiedPaymentResult;
    pixReceiptVerification?: PixReceiptVerificationResult;
  }): Promise<{
    session: UserSessionProfile;
    payment: BillingPaymentRecord;
    licenseInfo: LicenseStatusInfo;
    generatedAccessKey: string;
    bankConfirmationCode: string;
  }> {
    const firebaseUser = auth.currentUser;
    if (!firebaseUser || !firebaseUser.emailVerified) {
      throw new Error('Autenticação administrativa expirada. Faça login novamente para renovar.');
    }

    const email = (firebaseUser.email || '').trim().toLowerCase();
    const uid = sanitizeId(firebaseUser.uid);

    const [adminSnap, billingConfig, publicPlan, lockSnap] = await Promise.all([
      getDoc(doc(db, 'admins', uid)),
      this.getBillingConfig(),
      this.getPublicBillingPlan(),
      getDoc(doc(db, 'adminRegistry', 'lock')),
    ]);

    const marker = readVerifiedSessionMarker();
    const adminData = adminSnap.exists() ? adminSnap.data() : {};
    let schoolId =
      params.schoolId ||
      (marker?.schoolId && marker.uid === firebaseUser.uid ? marker.schoolId : '') ||
      (typeof adminData.schoolId === 'string' ? adminData.schoolId : '');
    let schoolData: Record<string, unknown> | null = null;

    if (schoolId) {
      const sSnap = await getDoc(doc(db, 'schools', sanitizeId(schoolId)));
      if (sSnap.exists() && sSnap.data()?.adminUid === uid) {
        schoolData = sSnap.data();
      } else {
        schoolId = '';
      }
    }

    if (!schoolData) {
      const qSnap = await getDocs(
        query(collection(db, 'schools'), where('adminUid', '==', uid), limit(1))
      );
      if (!qSnap.empty) {
        schoolId = qSnap.docs[0].id;
        schoolData = qSnap.docs[0].data();
      }
    }

    if (!schoolData || !schoolId) {
      throw new Error('Registro da escola não encontrado para esta conta administrativa.');
    }

    if (schoolData.adminUid !== uid) {
      throw new Error('Apenas o Administrador da escola pode realizar o pagamento da licença mensal.');
    }

    const amountCents =
      billingConfig?.monthlyPriceCents || publicPlan.monthlyPriceCents || DEFAULT_MONTHLY_PRICE_CENTS;
    const expDays =
      billingConfig?.defaultExpirationDays ||
      publicPlan.defaultExpirationDays ||
      DEFAULT_EXPIRATION_DAYS;
    let cardBrand = '';
    let cardHolderClean = '';
    let cardExpiryClean = '';
    let cardLast4 = '';
    let pixKeyUsed = '';
    let txId = '';
    let recurringEnabled = false;
    let finalMethod: BillingPaymentMethod = params.method;
    const receiptAuto = params.pixReceiptVerification?.verified ? params.pixReceiptVerification : null;

    if (params.method === 'stripe_card' || params.method === 'stripe_subscription') {
      const sv = params.stripeVerified;
      if (!sv || !sv.verified || !sv.paymentIntentId) {
        throw new Error('Confirme o pagamento seguro no Stripe antes de renovar a licença.');
      }
      cardBrand = (sv.cardBrand || 'STRIPE').slice(0, 32);
      cardHolderClean = (sv.cardHolder || String(schoolData.adminName || email)).trim().toUpperCase().slice(0, 80);
      cardExpiryClean = (sv.cardExpiry || '').slice(0, 8);
      cardLast4 = (sv.cardLast4 || '').slice(0, 4);
      txId = (sv.txId || sv.paymentIntentId).slice(0, 64);
      recurringEnabled = Boolean(
        params.recurringCreditEnabled || sv.recurring || params.method === 'stripe_subscription'
      );
      finalMethod = recurringEnabled ? 'stripe_subscription' : 'stripe_card';
    } else if (params.method === 'pix') {
      const sv = params.stripeVerified;
      const effectivePixKey = (
        sv?.pixKeyUsed ||
        params.pixKeyUsedOverride ||
        billingConfig?.pixKey ||
        ''
      ).trim();

      if (sv && sv.verified && sv.paymentIntentId) {
        pixKeyUsed = (effectivePixKey || 'STRIPE_PIX').slice(0, 140);
        txId = (sv.txId || params.pixTxId || sv.paymentIntentId).slice(0, 64);
      } else {
        if (!receiptAuto) {
          throw new Error(
            'Anexe e valide o comprovante do Pix para liberar a chave de acesso provisória por 24 horas.'
          );
        }
        if (!effectivePixKey) {
          throw new Error(
            'Nenhuma Chave Pix configurada no servidor ou painel do desenvolvedor.'
          );
        }
        pixKeyUsed = effectivePixKey.slice(0, 140);
        const rawTx = (receiptAuto.transactionId || params.pixTxId || '').trim();
        txId =
          rawTx.length >= 4
            ? rawTx.slice(0, 64)
            : `PIX-${Date.now().toString(36).toUpperCase()}`;
      }
    } else {
      const digits = (params.cardNumber || '').replace(/\D/g, '');
      cardHolderClean = (params.cardHolder || '').trim().toUpperCase().slice(0, 80);
      cardExpiryClean = (params.cardExpiry || '').trim();
      const cvv = (params.cardCvv || '').replace(/\D/g, '');

      if (digits.length < 12 || digits.length > 19) {
        throw new Error('Informe um número de cartão válido (mínimo 12 dígitos).');
      }
      if (cardHolderClean.length < 3) {
        throw new Error('Informe o nome impresso no cartão.');
      }
      if (!/^\d{2}\/\d{2}$/.test(cardExpiryClean)) {
        throw new Error('Informe a validade no formato MM/AA.');
      }
      if (cvv.length < 3 || cvv.length > 4) {
        throw new Error('Informe o código de segurança (CVV) com 3 ou 4 dígitos.');
      }

      cardBrand = detectCardBrand(digits);
      cardLast4 = digits.slice(-4);
      txId = `CRD-${Date.now().toString(36).toUpperCase()}-${cardLast4}`;
      if (params.method === 'credit_card' || params.method === 'credit_recurring') {
        recurringEnabled = Boolean(params.recurringCreditEnabled || params.method === 'credit_recurring');
        finalMethod = recurringEnabled ? 'credit_recurring' : 'credit_card';
      } else {
        finalMethod = 'debit_card';
        recurringEnabled = false;
      }
    }

    const currentLicense = buildLicenseStatusInfo(schoolData, schoolId);
    const is24hProvisional = Boolean(receiptAuto);
    const currentExpMs = new Date(currentLicense.licenseExpiresAtIso).getTime();
    const baseMs = is24hProvisional
      ? Date.now()
      : Number.isNaN(currentExpMs)
        ? Date.now()
        : Math.max(Date.now(), currentExpMs);
    const periodStartIso = new Date(baseMs).toISOString();
    const periodEndIso = is24hProvisional
      ? new Date(baseMs + 24 * 60 * 60 * 1000).toISOString()
      : new Date(baseMs + expDays * 24 * 60 * 60 * 1000).toISOString();
    const paymentDateIso = new Date().toISOString();

    const bankConfirmationCode =
      receiptAuto?.bankConfirmationCode ||
      params.stripeVerified?.bankConfirmationCode ||
      generateBankConfirmationCode(finalMethod);
    const paymentId = sanitizeId(`pay-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
    const generatedKeyId = sanitizeId(`key-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
    const renewalKeyToken = generateAccessKey();
    const renewalKeyHash = await sha256Hex(renewalKeyToken);
    const paymentGateway: PaymentGatewayType = receiptAuto
      ? 'pix_receipt_auto'
      : params.stripeVerified
        ? 'stripe'
        : finalMethod === 'pix'
          ? 'pix_manual'
          : 'card_direct';

    const paymentPayload = {
      schoolId,
      payerUid: uid,
      payerEmail: email.slice(0, 160),
      adminCode: currentLicense.adminCode,
      schoolName: currentLicense.schoolName.slice(0, 120),
      amountCents,
      paymentMethod: finalMethod,
      recurringEnabled,
      cardBrand,
      cardHolder: cardHolderClean,
      cardExpiry: cardExpiryClean,
      cardLast4,
      pixKeyUsed,
      txId,
      bankConfirmationCode,
      generatedKeyId,
      status: 'paid' as const,
      periodStartIso,
      periodEndIso,
      paymentGateway,
      ...(receiptAuto
        ? {
            receiptFileName: receiptAuto.receiptFileName.slice(0, 180),
            receiptTransactionDateIso: receiptAuto.transactionDateIso.slice(0, 40),
            receiptTransactionDateLabel: receiptAuto.transactionDateLabel.slice(0, 40),
            receiptAutoVerified: true,
            receiptVerificationSummary: receiptAuto.summary.slice(0, 300),
            provisional24hAccess: true,
            developerReviewStatus: 'pending_review' as const,
          }
        : {}),
      ...(params.stripeVerified
        ? {
            stripePaymentIntentId: params.stripeVerified.paymentIntentId.slice(0, 128),
            stripeSubscriptionId: (params.stripeVerified.subscriptionId || '').slice(0, 128),
            stripeCustomerId: (params.stripeVerified.customerId || '').slice(0, 128),
            receiptUrl: (params.stripeVerified.receiptUrl || '').slice(0, 512),
            invoiceId: (params.stripeVerified.invoiceId || '').slice(0, 128),
            invoiceNumber: (params.stripeVerified.invoiceNumber || '').slice(0, 64),
            hostedInvoiceUrl: (params.stripeVerified.hostedInvoiceUrl || '').slice(0, 512),
            invoicePdf: (params.stripeVerified.invoicePdf || '').slice(0, 512),
            taxAmountCents: Number(params.stripeVerified.taxAmountCents || 0),
          }
        : {}),
      createdAt: serverTimestamp(),
    };

    const batch = writeBatch(db);
    batch.set(doc(db, 'billingPayments', paymentId), paymentPayload);
    batch.set(doc(db, 'issuedAccessKeys', generatedKeyId), {
      schoolId,
      keyPreview: maskAccessKey(renewalKeyToken),
      keyHash: renewalKeyHash,
      source: 'auto_payment_renewal',
      adminCode: currentLicense.adminCode,
      adminEmail: email.slice(0, 160),
      schoolName: currentLicense.schoolName.slice(0, 120),
      paymentId,
      bankConfirmationCode,
      status: 'active',
      blockedReason: '',
      expiresAtIso: periodEndIso,
      createdByUid: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'schools', schoolId), {
      licenseExpiresAtIso: periodEndIso,
      recurringCreditEnabled: recurringEnabled,
      lastPaymentMethod: finalMethod,
      lastPaymentDateIso: paymentDateIso,
      lastPaymentId: paymentId,
      keyBlocked: false,
      blockedReason: '',
      active: true,
      updatedAt: serverTimestamp(),
    });

    if (adminSnap.exists()) {
      const resolvedAdminName =
        (typeof schoolData.adminName === 'string' && schoolData.adminName.trim()) ||
        (typeof adminData.displayName === 'string' && adminData.displayName.trim()) ||
        (firebaseUser.displayName || '').trim() ||
        'Administrador Escolar';
      const resolvedRoleTitle =
        (typeof schoolData.roleTitle === 'string' && schoolData.roleTitle.trim()) ||
        (typeof adminData.roleTitle === 'string' && adminData.roleTitle.trim()) ||
        'Diretor(a) Escolar';
      batch.update(doc(db, 'admins', uid), {
        adminCode: currentLicense.adminCode,
        displayName: resolvedAdminName.slice(0, 120),
        roleTitle: resolvedRoleTitle.slice(0, 80),
        schoolId,
        schoolName: currentLicense.schoolName.slice(0, 120),
        updatedAt: serverTimestamp(),
      });
    }

    if (lockSnap.exists() && lockSnap.data()?.primaryAdminUid === uid) {
      batch.update(doc(db, 'adminRegistry', 'lock'), {
        licenseExpiresAtIso: periodEndIso,
        recurringCreditEnabled: recurringEnabled,
        lastPaymentMethod: finalMethod,
        lastPaymentDateIso: paymentDateIso,
        lastPaymentId: paymentId,
        keyBlocked: false,
        blockedReason: '',
        updatedAt: serverTimestamp(),
      });
    }

    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `billingPayments/${paymentId}`);
    }

    const updatedLicenseInfo: LicenseStatusInfo = {
      schoolId,
      adminCode: currentLicense.adminCode,
      schoolName: currentLicense.schoolName,
      licenseExpiresAtIso: periodEndIso,
      daysRemaining: Math.ceil((new Date(periodEndIso).getTime() - Date.now()) / (24 * 60 * 60 * 1000)),
      isExpired: false,
      keyBlocked: false,
      recurringCreditEnabled: recurringEnabled,
      lastPaymentMethod: finalMethod,
      lastPaymentDateIso: paymentDateIso,
    };

    saveVerifiedSessionMarker(firebaseUser.uid, 'admin', schoolId);

    const methodLabel =
      finalMethod === 'stripe_subscription'
        ? `Stripe Assinatura Mensal (${cardBrand || 'Stripe'} ${cardLast4 ? `****${cardLast4}` : ''})`
        : finalMethod === 'stripe_card'
          ? `Stripe Pagamento Único (${cardBrand || 'Stripe'} ${cardLast4 ? `****${cardLast4}` : ''})`
          : finalMethod === 'credit_recurring'
            ? 'Cartão de Crédito (Recorrência)'
            : finalMethod === 'credit_card'
              ? `Cartão de Crédito (${cardBrand || 'Cartão'} ****${cardLast4})`
              : finalMethod === 'debit_card'
                ? `Cartão de Débito (${cardBrand || 'Cartão'} ****${cardLast4})`
                : 'PIX';

    await writeAuditLog({
      schoolId,
      action: 'license_renewed',
      actorUid: firebaseUser.uid,
      actorEmail: email,
      targetOperatorId: paymentId,
      targetEmail: email,
      summary: receiptAuto
        ? `Comprovante Pix de "${currentLicense.schoolName}" conferido (Data ${receiptAuto.transactionDateLabel} · ID ${txId}). Chave liberada por 24h (${bankConfirmationCode}).`
        : `Renovação de "${currentLicense.schoolName}" confirmada (${bankConfirmationCode}) via ${methodLabel} · ${formatCurrencyBrl(amountCents)} (+${expDays}d).`,
    });

    return {
      session: {
        uid: firebaseUser.uid,
        email,
        schoolId,
        schoolName: currentLicense.schoolName,
        adminCode: currentLicense.adminCode,
        displayName:
          (typeof schoolData.adminName === 'string' && schoolData.adminName.trim()) ||
          (typeof adminData.displayName === 'string' && adminData.displayName.trim()) ||
          firebaseUser.displayName ||
          'Administrador Escolar',
        photoURL: firebaseUser.photoURL || undefined,
        role: 'admin',
        roleTitle:
          (typeof schoolData.roleTitle === 'string' && schoolData.roleTitle.trim()) ||
          (typeof adminData.roleTitle === 'string' && adminData.roleTitle.trim()) ||
          'Diretor(a) Escolar',
        allowedModules: ADMIN_ALLOWED_MODULES,
        assignedClassIds: [],
        licenseInfo: updatedLicenseInfo,
      },
      payment: {
        id: paymentId,
        schoolId,
        payerUid: uid,
        payerEmail: email,
        adminCode: currentLicense.adminCode,
        schoolName: currentLicense.schoolName,
        amountCents,
        paymentMethod: finalMethod,
        recurringEnabled,
        cardBrand,
        cardHolder: cardHolderClean,
        cardExpiry: cardExpiryClean,
        cardLast4,
        pixKeyUsed,
        txId,
        bankConfirmationCode,
        generatedKeyId,
        status: 'paid',
        periodStartIso,
        periodEndIso,
        createdAt: 'Agora',
        paymentGateway,
        stripePaymentIntentId: params.stripeVerified?.paymentIntentId || undefined,
        stripeSubscriptionId: params.stripeVerified?.subscriptionId || undefined,
        stripeCustomerId: params.stripeVerified?.customerId || undefined,
        receiptUrl: params.stripeVerified?.receiptUrl || undefined,
        invoiceId: params.stripeVerified?.invoiceId || undefined,
        invoiceNumber: params.stripeVerified?.invoiceNumber || undefined,
        hostedInvoiceUrl: params.stripeVerified?.hostedInvoiceUrl || undefined,
        invoicePdf: params.stripeVerified?.invoicePdf || undefined,
        taxAmountCents: params.stripeVerified?.taxAmountCents,
        receiptFileName: receiptAuto?.receiptFileName,
        receiptTransactionDateIso: receiptAuto?.transactionDateIso,
        receiptTransactionDateLabel: receiptAuto?.transactionDateLabel,
        receiptAutoVerified: receiptAuto ? true : undefined,
        receiptVerificationSummary: receiptAuto?.summary,
        provisional24hAccess: is24hProvisional || undefined,
        developerReviewStatus: receiptAuto ? 'pending_review' : undefined,
      },
      licenseInfo: updatedLicenseInfo,
      generatedAccessKey: renewalKeyToken,
      bankConfirmationCode,
    };
  },

  /**
   * Authenticates an Operator validating Email, Operator ID (operatorCode), Access Key,
   * their parent School's active unblocked license, and Google verification.
   */
  async signInRegisteredOperator(params: {
    email: string;
    operatorCode: string;
    accessKey: string;
  }): Promise<{ session: UserSessionProfile | null; errorMessage?: string }> {
    const normalizedEmail = params.email.trim().toLowerCase();
    const normalizedCode = params.operatorCode.trim().toUpperCase();
    const cleanKey = params.accessKey.trim();

    if (!normalizedEmail.includes('@')) {
      return { session: null, errorMessage: 'Informe o e-mail cadastrado pelo Administrador.' };
    }
    if (!CODE_REGEX.test(normalizedCode)) {
      return { session: null, errorMessage: 'Informe um ID do Operador válido (ex: OP-101).' };
    }
    if (cleanKey.length < 4) {
      return { session: null, errorMessage: 'Informe a Chave de Acesso fornecida pelo Administrador.' };
    }

    return runWithAuthFlowGuard(async () => {
      if (
        auth.currentUser &&
        (auth.currentUser.email || '').trim().toLowerCase() !== normalizedEmail
      ) {
        await signOut(auth);
      }
      const result = await signInWithPopup(auth, googleProvider);
      const firebaseUser = result.user;
      const googleEmail = (firebaseUser.email || '').trim().toLowerCase();

      if (!firebaseUser.emailVerified) {
        await signOut(auth);
        return {
          session: null,
          errorMessage: 'Sua conta Google precisa estar com e-mail verificado para acessar.',
        };
      }

      if (googleEmail !== normalizedEmail) {
        await signOut(auth);
        return {
          session: null,
          errorMessage: `O e-mail da conta Google (${googleEmail}) não corresponde ao e-mail de operador digitado (${normalizedEmail}).`,
        };
      }

      const candidates = await findOperatorsByEmail(googleEmail);
      if (candidates.length === 0) {
        await signOut(auth);
        return {
          session: null,
          errorMessage: `Acesso bloqueado: o e-mail ${googleEmail} não foi cadastrado como Operador pelo Administrador de nenhuma escola.`,
        };
      }

      const providedKeyHash = await sha256Hex(cleanKey);
      const codeMatches = candidates.filter(
        (c) => c.operatorCode.toUpperCase() === normalizedCode
      );
      if (codeMatches.length === 0) {
        await signOut(auth);
        return {
          session: null,
          errorMessage: 'ID do Operador incorreto para este e-mail cadastrado.',
        };
      }

      const opRecord =
        codeMatches.find((c) => c.active && c.accessKeyHash === providedKeyHash) ||
        codeMatches.find((c) => c.accessKeyHash === providedKeyHash) ||
        codeMatches.find((c) => c.active) ||
        codeMatches[0];

      if (!opRecord.active) {
        await signOut(auth);
        return {
          session: null,
          errorMessage: `O acesso de operador para ${googleEmail} está suspenso pelo Administrador da escola.`,
        };
      }

      if (!opRecord.operatorCode || !opRecord.accessKeyHash) {
        await signOut(auth);
        return {
          session: null,
          errorMessage:
            'Cadastro incompleto: solicite ao Administrador para definir o ID e a Chave de Acesso deste operador.',
        };
      }

      if (opRecord.accessKeyHash !== providedKeyHash) {
        await signOut(auth);
        return {
          session: null,
          errorMessage: 'Chave de Acesso inválida. Confirme a chave cadastrada pelo Administrador.',
        };
      }

      // Link UID on operator doc & create verified school member link
      const opPath = `operators/${opRecord.id}`;
      try {
        await updateDoc(doc(db, 'operators', opRecord.id), {
          linkedUid: sanitizeId(firebaseUser.uid),
          lastLoginAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, opPath);
      }

      const staleOtherSchoolIds = Array.from(
        new Set(
          candidates
            .filter((c) => c.schoolId && c.schoolId !== opRecord.schoolId && c.linkedUid === sanitizeId(firebaseUser.uid))
            .map((c) => c.schoolId as string)
        )
      );

      let schoolRecord: SchoolRecord | null = null;
      if (opRecord.schoolId) {
        try {
          schoolRecord = await ensureOperatorSchoolMembership({
            uid: firebaseUser.uid,
            email: googleEmail,
            schoolId: opRecord.schoolId,
            operatorDocId: opRecord.id,
            staleSchoolIds: staleOtherSchoolIds,
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, `schools/${opRecord.schoolId}/members/${firebaseUser.uid}`);
        }
      }

      // Check parent school license status (fallback to legacy lock for pre-migration operators)
      if (schoolRecord) {
        if (schoolRecord.keyBlocked || schoolRecord.isExpired || !schoolRecord.active) {
          await writeAuditLog({
            schoolId: schoolRecord.schoolId,
            action: 'payment_default_blocked',
            actorUid: firebaseUser.uid,
            actorEmail: googleEmail,
            targetOperatorId: normalizedCode,
            targetEmail: googleEmail,
            summary: schoolRecord.keyBlocked
              ? `Operador ${normalizedCode} impedido de entrar em "${schoolRecord.schoolName}": chave bloqueada.`
              : `Operador ${normalizedCode} impedido de entrar em "${schoolRecord.schoolName}": licença expirada.`,
          });
          await signOut(auth);
          return {
            session: null,
            errorMessage: schoolRecord.keyBlocked
              ? `Acesso bloqueado para a escola ${schoolRecord.schoolName} (${schoolRecord.blockedReason || 'Suspensão pelo desenvolvedor'}). Contate o Administrador.`
              : `A licença mensal da escola ${schoolRecord.schoolName} expirou. Solicite ao Administrador para realizar a renovação.`,
          };
        }
      } else {
        try {
          const lockSnap = await getDoc(doc(db, 'adminRegistry', 'lock'));
          if (lockSnap.exists()) {
            const licenseInfo = buildLicenseStatusInfo(lockSnap.data());
            if (licenseInfo.keyBlocked || licenseInfo.isExpired) {
              await signOut(auth);
              return {
                session: null,
                errorMessage: licenseInfo.keyBlocked
                  ? `Acesso bloqueado por falta de pagamento (${licenseInfo.blockedReason || 'Chave suspensa'}).`
                  : 'A licença mensal da instituição expirou. Solicite ao Administrador para renovar.',
              };
            }
          }
        } catch {
          // Ignore legacy fallback read error
        }
      }

      const resolvedSchoolName =
        schoolRecord?.schoolName || opRecord.schoolName || 'EDURADAR - Gestão e controle educacional';
      const resolvedSchoolId = schoolRecord?.schoolId || opRecord.schoolId;

      saveVerifiedSessionMarker(firebaseUser.uid, 'operator', resolvedSchoolId, opRecord.id);

      await writeAuditLog({
        schoolId: resolvedSchoolId,
        action: 'operator_login',
        actorUid: firebaseUser.uid,
        actorEmail: googleEmail,
        targetOperatorId: opRecord.id,
        targetEmail: opRecord.email,
        summary: `Login de operador realizado por ${opRecord.name} (ID: ${opRecord.operatorCode}) em "${resolvedSchoolName}".`,
      });

      return {
        session: {
          uid: firebaseUser.uid,
          email: googleEmail,
          schoolId: resolvedSchoolId,
          schoolName: resolvedSchoolName,
          displayName: opRecord.name,
          photoURL: firebaseUser.photoURL || undefined,
          role: 'operator',
          roleTitle: `${opRecord.roleTitle} (${opRecord.operatorCode})`,
          operatorRecord: opRecord,
          allowedModules: opRecord.allowedModules,
          assignedClassIds: opRecord.assignedClassIds,
        },
      };
    });
  },

  /**
   * Restores a verified session on page reload ONLY when sessionStorage holds the verified marker
   * from a prior credential-checked login in this session.
   */
  async resolveSession(
    firebaseUser: User
  ): Promise<{ session: UserSessionProfile | null; errorMessage?: string }> {
    if (activeAuthFlowsCount > 0) {
      return { session: null };
    }

    const marker = readVerifiedSessionMarker();
    if (!marker || marker.uid !== firebaseUser.uid || !firebaseUser.emailVerified) {
      await signOut(auth);
      return { session: null };
    }

    if (
      marker.role === 'developer' ||
      marker.role === 'renewal_pending' ||
      marker.role === 'registration_receipt'
    ) {
      return { session: null };
    }

    const email = (firebaseUser.email || '').trim().toLowerCase();
    const uid = sanitizeId(firebaseUser.uid);

    if (marker.role === 'admin') {
      try {
        const adminSnap = await getDoc(doc(db, 'admins', uid));
        const adminData = adminSnap.exists() ? adminSnap.data() : {};
        // Always prioritize this browser tab's verified session marker schoolId before admins/{uid}.schoolId
        let schoolId =
          (typeof marker.schoolId === 'string' && marker.schoolId) ||
          (typeof adminData.schoolId === 'string' && adminData.schoolId) ||
          '';
        let schoolData: Record<string, unknown> | null = null;

        if (schoolId) {
          const sSnap = await getDoc(doc(db, 'schools', sanitizeId(schoolId)));
          if (sSnap.exists() && sSnap.data()?.adminUid === uid) {
            schoolData = sSnap.data();
          } else {
            schoolId = '';
          }
        }
        if (!schoolData && typeof adminData.schoolId === 'string' && adminData.schoolId) {
          const fallbackSnap = await getDoc(doc(db, 'schools', sanitizeId(adminData.schoolId)));
          if (fallbackSnap.exists() && fallbackSnap.data()?.adminUid === uid) {
            schoolId = fallbackSnap.id;
            schoolData = fallbackSnap.data();
          }
        }
        if (!schoolData) {
          const qSnap = await getDocs(
            query(collection(db, 'schools'), where('adminUid', '==', uid), limit(1))
          );
          if (!qSnap.empty) {
            schoolId = qSnap.docs[0].id;
            schoolData = qSnap.docs[0].data();
          }
        }
        if (!schoolData) {
          const lockSnap = await getDoc(doc(db, 'adminRegistry', 'lock'));
          if (lockSnap.exists() && lockSnap.data().primaryAdminUid === uid) {
            schoolData = lockSnap.data();
          }
        }

        if (!schoolData || !schoolId) {
          clearVerifiedSessionMarker();
          await signOut(auth);
          return {
            session: null,
            errorMessage: marker.schoolId
              ? 'Esta escola foi excluída pelo desenvolvedor. Para acessar novamente, realize um novo cadastro.'
              : undefined,
          };
        }

        const licenseInfo = buildLicenseStatusInfo(schoolData, schoolId);
        if (licenseInfo.keyBlocked || licenseInfo.isExpired) {
          clearVerifiedSessionMarker();
          await signOut(auth);
          return {
            session: null,
            errorMessage: licenseInfo.keyBlocked
              ? 'Chave bloqueada por falta de pagamento. Faça login novamente na aba Administrador para regularizar.'
              : 'Sua licença expirou. Faça login novamente na aba Administrador para realizar a renovação mensal.',
          };
        }

        // Non-blocking legacy backfill of uniqueness claims
        void ensureAdminClaimsForSchool({
          schoolId,
          adminUid: uid,
          adminCode: String(schoolData.adminCode || adminData.adminCode || ''),
          adminEmail: email,
        }).catch(() => undefined);

        return {
          session: {
            uid: firebaseUser.uid,
            email,
            schoolId,
            schoolName: licenseInfo.schoolName,
            adminCode: String(schoolData.adminCode || adminData.adminCode || 'ADM-001'),
            displayName:
              (typeof schoolData.adminName === 'string' && schoolData.adminName.trim()) ||
              (typeof adminData.displayName === 'string' && adminData.displayName.trim()) ||
              firebaseUser.displayName ||
              'Administrador Escolar',
            photoURL: firebaseUser.photoURL || undefined,
            role: 'admin',
            roleTitle:
              (typeof schoolData.roleTitle === 'string' && schoolData.roleTitle.trim()) ||
              (typeof adminData.roleTitle === 'string' && adminData.roleTitle.trim()) ||
              'Diretor(a) Escolar',
            allowedModules: ADMIN_ALLOWED_MODULES,
            assignedClassIds: [],
            licenseInfo,
          },
        };
      } catch {
        clearVerifiedSessionMarker();
        await signOut(auth);
        return { session: null };
      }
    }

    // Operator restore
    const candidates = await findOperatorsByEmail(email);
    const opRecord = candidates.find(
      (c) =>
        c.active &&
        c.linkedUid === uid &&
        Boolean(c.schoolId) &&
        (!marker.operatorId || c.id === marker.operatorId) &&
        (!marker.schoolId || c.schoolId === marker.schoolId) &&
        Boolean(c.operatorCode) &&
        Boolean(c.accessKeyHash)
    );

    if (!opRecord) {
      clearVerifiedSessionMarker();
      await signOut(auth);
      return {
        session: null,
        errorMessage: marker.schoolId
          ? 'Seu vínculo de operador ou escola foi removido. Solicite acesso após novo cadastro escolar.'
          : undefined,
      };
    }

    let schoolRecord: SchoolRecord | null = null;
    if (opRecord.schoolId && opRecord.schoolId !== 'legacy-lock') {
      try {
        const sSnap = await getDoc(doc(db, 'schools', sanitizeId(opRecord.schoolId)));
        if (!sSnap.exists()) {
          clearVerifiedSessionMarker();
          await signOut(auth);
          return {
            session: null,
            errorMessage: 'Esta escola foi excluída pelo desenvolvedor. O acesso foi encerrado.',
          };
        }
        schoolRecord = parseSchoolDoc(sSnap.id, sSnap.data() as Record<string, unknown>);
        if (schoolRecord.keyBlocked || schoolRecord.isExpired || !schoolRecord.active) {
          clearVerifiedSessionMarker();
          await signOut(auth);
          return {
            session: null,
            errorMessage: schoolRecord.keyBlocked
              ? `Acesso suspenso para ${schoolRecord.schoolName}. Contate o Administrador.`
              : `A licença mensal de ${schoolRecord.schoolName} expirou. Contate o Administrador.`,
          };
        }
      } catch {
        clearVerifiedSessionMarker();
        await signOut(auth);
        return {
          session: null,
          errorMessage: 'Não foi possível validar o vínculo ativo desta escola. Faça login novamente.',
        };
      }
    }

    return {
      session: {
        uid: firebaseUser.uid,
        email,
        schoolId: schoolRecord?.schoolId || opRecord.schoolId,
        schoolName:
          schoolRecord?.schoolName || opRecord.schoolName || 'EDURADAR - Gestão e controle educacional',
        displayName: opRecord.name,
        photoURL: firebaseUser.photoURL || undefined,
        role: 'operator',
        roleTitle: `${opRecord.roleTitle} (${opRecord.operatorCode})`,
        operatorRecord: opRecord,
        allowedModules: opRecord.allowedModules,
        assignedClassIds: opRecord.assignedClassIds,
      },
    };
  },

  subscribeSchoolAvailability(
    schoolId: string | undefined,
    onInvalidated: (reason: string) => void
  ): () => void {
    if (!schoolId || schoolId === 'legacy-lock') {
      return () => {};
    }
    const cleanSchoolId = sanitizeId(schoolId);
    let invalidated = false;
    const triggerInvalidation = (reason: string) => {
      if (invalidated) return;
      invalidated = true;
      onInvalidated(reason);
    };

    return onSnapshot(
      doc(db, 'schools', cleanSchoolId),
      (snap) => {
        if (!snap.exists()) {
          triggerInvalidation(
            'Esta escola foi excluída pelo desenvolvedor. Para acessar novamente, realize um novo cadastro.'
          );
          return;
        }
        const data = snap.data();
        if (data?.keyBlocked === true || data?.active === false) {
          const reason =
            typeof data?.blockedReason === 'string' && data.blockedReason.trim()
              ? data.blockedReason.trim()
              : 'Acesso bloqueado para esta escola pelo desenvolvedor.';
          triggerInvalidation(reason);
        }
      },
      (error) => {
        const code = (error as { code?: string })?.code || '';
        if (code === 'permission-denied') {
          triggerInvalidation(
            'Esta escola foi excluída ou o acesso desta conta foi revogado pelo desenvolvedor.'
          );
        }
      }
    );
  },

  async logout(): Promise<void> {
    clearVerifiedSessionMarker();
    await signOut(auth);
  },

  subscribeOperators(
    adminSession: UserSessionProfile,
    onData: (operators: OperatorAccount[]) => void,
    onError: (err: Error) => void
  ): () => void {
    const path = 'operators';
    if (!adminSession.schoolId || adminSession.schoolId === 'legacy-lock') {
      onData([]);
      return () => {};
    }
    const q = query(
      collection(db, path),
      where('createdBy', '==', sanitizeId(adminSession.uid)),
      where('schoolId', '==', sanitizeId(adminSession.schoolId))
    );
    return onSnapshot(
      q,
      (snapshot) => {
        const list = snapshot.docs
          .map((d) => ({
            op: parseOperatorDoc(d.id, d.data() as Record<string, unknown>),
            ts: getTimestampMillis(d.data().createdAt),
          }))
          .sort((a, b) => b.ts - a.ts)
          .map((item) => item.op);
        onData(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, path);
        } catch (wrapped) {
          onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    );
  },

  subscribeAuditLogs(
    adminSession: UserSessionProfile,
    onData: (logs: OperatorAuditLogItem[]) => void,
    onError: (err: Error) => void
  ): () => void {
    const path = 'operatorAuditLogs';
    const q =
      adminSession.schoolId && adminSession.schoolId !== 'legacy-lock'
        ? query(
            collection(db, path),
            where('schoolId', '==', sanitizeId(adminSession.schoolId))
          )
        : query(
            collection(db, path),
            where('actorUid', '==', sanitizeId(adminSession.uid))
          );
    return onSnapshot(
      q,
      (snapshot) => {
        const list = snapshot.docs
          .map((d) => {
            const data = d.data();
            return {
              ts: getTimestampMillis(data.createdAt),
              item: {
                id: d.id,
                schoolId: typeof data.schoolId === 'string' ? data.schoolId : undefined,
                action: data.action as OperatorAuditAction,
                actorUid: String(data.actorUid || ''),
                actorEmail: String(data.actorEmail || ''),
                targetOperatorId: String(data.targetOperatorId || ''),
                targetEmail: String(data.targetEmail || ''),
                summary: String(data.summary || ''),
                createdAt: formatTimestamp(data.createdAt) || 'Agora',
              },
            };
          })
          .sort((a, b) => b.ts - a.ts)
          .slice(0, 40)
          .map((row) => row.item);
        onData(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, path);
        } catch (wrapped) {
          onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    );
  },

  async createOperator(
    adminSession: UserSessionProfile,
    payload: {
      name: string;
      email: string;
      operatorCode: string;
      accessKey: string;
      phone: string;
      roleCategory: OperatorRoleCategory;
      roleTitle: string;
      allowedModules: ModulePermissionId[];
      assignedClassIds: string[];
      active: boolean;
    }
  ): Promise<string> {
    const normalizedEmail = payload.email.trim().toLowerCase();
    const normalizedCode = payload.operatorCode.trim().toUpperCase();
    const cleanKey = payload.accessKey.trim();
    const cleanName = payload.name.trim();
    const cleanTitle = payload.roleTitle.trim();

    if (cleanName.length < 2 || cleanName.length > 120) {
      throw new Error('O nome do operador deve ter entre 2 e 120 caracteres.');
    }
    if (cleanTitle.length < 2 || cleanTitle.length > 80) {
      throw new Error('A função ou cargo do operador deve ter entre 2 e 80 caracteres.');
    }
    if (normalizedEmail.length < 5 || normalizedEmail.length > 160 || !normalizedEmail.includes('@')) {
      throw new Error('Informe um e-mail Google válido para o operador.');
    }
    if (!CODE_REGEX.test(normalizedCode)) {
      throw new Error('O ID do Operador deve ter entre 3 e 32 caracteres (letras, números, hífen ou underscore).');
    }
    if (cleanKey.length < 6 || cleanKey.length > 64) {
      throw new Error('A Chave de Acesso do operador deve ter entre 6 e 64 caracteres.');
    }
    if (payload.allowedModules.length === 0) {
      throw new Error('Selecione ao menos 1 módulo de acesso para o operador.');
    }

    if (!adminSession.schoolId || adminSession.schoolId === 'legacy-lock') {
      throw new Error('Sessão sem identificação de escola. Faça login novamente antes de cadastrar operadores.');
    }
    const cleanSchoolId = sanitizeId(adminSession.schoolId);

    const existingEmailOps = await findAdminOperatorsByEmail(adminSession.uid, normalizedEmail, cleanSchoolId);
    if (existingEmailOps.length > 0) {
      throw new Error(`Já existe um operador cadastrado nesta escola com o e-mail ${normalizedEmail}.`);
    }

    const existingCodeOps = await findAdminOperatorsByCode(adminSession.uid, normalizedCode, cleanSchoolId);
    if (existingCodeOps.length > 0) {
      throw new Error(`O ID ${normalizedCode} já está atribuído a outro operador desta escola.`);
    }

    const accessKeyHash = await sha256Hex(cleanKey);
    const operatorId = sanitizeId(`op-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
    const path = `operators/${operatorId}`;
    const filteredModules = payload.allowedModules.filter((m) => m !== 'operators_admin').slice(0, 12);

    const docPayload: Record<string, unknown> = {
      schoolId: cleanSchoolId,
      name: cleanName.slice(0, 120),
      email: normalizedEmail.slice(0, 160),
      operatorCode: normalizedCode,
      accessKeyHash,
      accessKeyPlain: cleanKey.slice(0, 64),
      phone: (payload.phone || '').trim().slice(0, 24),
      roleCategory: payload.roleCategory,
      roleTitle: cleanTitle.slice(0, 80),
      allowedModules: filteredModules.length > 0 ? filteredModules : ['attendance'],
      assignedClassIds: payload.assignedClassIds.slice(0, 20),
      active: payload.active,
      linkedUid: '',
      createdBy: sanitizeId(adminSession.uid),
      createdByEmail: adminSession.email.trim().toLowerCase().slice(0, 160),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (adminSession.schoolName) {
      docPayload.schoolName = adminSession.schoolName.trim().slice(0, 120);
    }

    try {
      await setDoc(doc(db, 'operators', operatorId), docPayload);
      await syncSchoolOperatorsCount(adminSession.schoolId, adminSession.uid);

      await writeAuditLog({
        schoolId: adminSession.schoolId,
        action: 'operator_created',
        actorUid: adminSession.uid,
        actorEmail: adminSession.email,
        targetOperatorId: operatorId,
        targetEmail: normalizedEmail,
        summary: `Operador ${cleanName} (ID: ${normalizedCode} · ${cleanTitle}) cadastrado por ${adminSession.email}.`,
      });

      return operatorId;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  },

  async updateOperator(
    adminSession: UserSessionProfile,
    operatorId: string,
    payload: {
      name: string;
      email: string;
      operatorCode: string;
      accessKey?: string;
      phone: string;
      roleCategory: OperatorRoleCategory;
      roleTitle: string;
      allowedModules: ModulePermissionId[];
      assignedClassIds: string[];
      active: boolean;
    }
  ): Promise<void> {
    const path = `operators/${operatorId}`;
    const normalizedEmail = payload.email.trim().toLowerCase();
    const normalizedCode = payload.operatorCode.trim().toUpperCase();
    const cleanKey = (payload.accessKey || '').trim();
    const cleanName = payload.name.trim();
    const cleanTitle = payload.roleTitle.trim();
    const filteredModules = payload.allowedModules.filter((m) => m !== 'operators_admin').slice(0, 12);

    if (cleanName.length < 2 || cleanName.length > 120) {
      throw new Error('O nome do operador deve ter entre 2 e 120 caracteres.');
    }
    if (cleanTitle.length < 2 || cleanTitle.length > 80) {
      throw new Error('A função ou cargo do operador deve ter entre 2 e 80 caracteres.');
    }
    if (normalizedEmail.length < 5 || normalizedEmail.length > 160 || !normalizedEmail.includes('@')) {
      throw new Error('Informe um e-mail Google válido para o operador.');
    }
    if (!CODE_REGEX.test(normalizedCode)) {
      throw new Error('O ID do Operador deve ter entre 3 e 32 caracteres (letras, números, hífen ou underscore).');
    }
    if (cleanKey.length > 0 && (cleanKey.length < 6 || cleanKey.length > 64)) {
      throw new Error('A nova Chave de Acesso deve ter entre 6 e 64 caracteres.');
    }
    if (filteredModules.length === 0) {
      throw new Error('Selecione ao menos 1 módulo de acesso para o operador.');
    }

    if (!adminSession.schoolId || adminSession.schoolId === 'legacy-lock') {
      throw new Error('Sessão sem identificação de escola. Faça login novamente antes de atualizar operadores.');
    }
    const cleanSchoolId = sanitizeId(adminSession.schoolId);

    const existingEmailOps = await findAdminOperatorsByEmail(adminSession.uid, normalizedEmail, cleanSchoolId);
    if (existingEmailOps.some((o) => o.id !== operatorId)) {
      throw new Error(`Outro operador desta escola já utiliza o e-mail ${normalizedEmail}.`);
    }

    const existingCodeOps = await findAdminOperatorsByCode(adminSession.uid, normalizedCode, cleanSchoolId);
    if (existingCodeOps.some((o) => o.id !== operatorId)) {
      throw new Error(`O ID ${normalizedCode} já pertence a outro operador desta escola.`);
    }

    const currentSnap = await getDoc(doc(db, 'operators', operatorId));
    const currentData = currentSnap.exists() ? currentSnap.data() : undefined;
    const oldLinkedUid = typeof currentData?.linkedUid === 'string' ? currentData.linkedUid : '';
    const oldEmail = typeof currentData?.email === 'string' ? currentData.email.trim().toLowerCase() : '';
    const credentialsChanged = oldEmail !== normalizedEmail || cleanKey.length > 0;

    let nextKeyHash: string | undefined;
    if (cleanKey.length > 0) {
      nextKeyHash = await sha256Hex(cleanKey);
    } else {
      const existingHash = currentData?.accessKeyHash;
      if (!existingHash || typeof existingHash !== 'string' || existingHash.length !== 64) {
        throw new Error('Defina uma Chave de Acesso (mín. 6 caracteres) para concluir o cadastro deste operador.');
      }
      nextKeyHash = existingHash;
    }

    const shouldUnlinkMember = Boolean(oldLinkedUid && (!payload.active || credentialsChanged));

    const updatePayload: Record<string, unknown> = {
      schoolId: cleanSchoolId,
      name: cleanName.slice(0, 120),
      email: normalizedEmail.slice(0, 160),
      operatorCode: normalizedCode,
      accessKeyHash: nextKeyHash,
      ...(cleanKey.length > 0 ? { accessKeyPlain: cleanKey.slice(0, 64) } : {}),
      phone: (payload.phone || '').trim().slice(0, 24),
      roleCategory: payload.roleCategory,
      roleTitle: cleanTitle.slice(0, 80),
      allowedModules: filteredModules,
      assignedClassIds: payload.assignedClassIds.slice(0, 20),
      active: payload.active,
      ...(shouldUnlinkMember ? { linkedUid: '' } : {}),
      updatedAt: serverTimestamp(),
    };
    if (adminSession.schoolName) {
      updatePayload.schoolName = adminSession.schoolName.trim().slice(0, 120);
    }

    try {
      await updateDoc(doc(db, 'operators', operatorId), updatePayload);
      if (shouldUnlinkMember && oldLinkedUid) {
        try {
          await deleteDoc(doc(db, 'schools', cleanSchoolId, 'members', sanitizeId(oldLinkedUid)));
        } catch {
          // Best-effort member revocation cleanup
        }
      }

      await writeAuditLog({
        schoolId: adminSession.schoolId,
        action: 'operator_updated',
        actorUid: adminSession.uid,
        actorEmail: adminSession.email,
        targetOperatorId: operatorId,
        targetEmail: normalizedEmail,
        summary: `Dados e credenciais de ${cleanName} (ID: ${normalizedCode}) atualizados.`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async toggleOperatorActive(
    adminSession: UserSessionProfile,
    operator: OperatorAccount
  ): Promise<void> {
    const path = `operators/${operator.id}`;
    const nextActive = !operator.active;
    try {
      const patch: Record<string, unknown> = {
        active: nextActive,
        updatedAt: serverTimestamp(),
      };
      if (!nextActive && operator.linkedUid) {
        patch.linkedUid = '';
      }
      await updateDoc(doc(db, 'operators', operator.id), patch);

      if (!nextActive && operator.linkedUid && adminSession.schoolId && adminSession.schoolId !== 'legacy-lock') {
        try {
          await deleteDoc(
            doc(
              db,
              'schools',
              sanitizeId(adminSession.schoolId),
              'members',
              sanitizeId(operator.linkedUid)
            )
          );
        } catch {
          // Best-effort member revocation cleanup
        }
      }

      await writeAuditLog({
        schoolId: adminSession.schoolId,
        action: 'operator_toggled',
        actorUid: adminSession.uid,
        actorEmail: adminSession.email,
        targetOperatorId: operator.id,
        targetEmail: operator.email,
        summary: `Acesso de ${operator.name} (${operator.operatorCode || operator.email}) ${nextActive ? 'reativado' : 'suspenso'}.`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async deleteOperator(
    adminSession: UserSessionProfile,
    operator: OperatorAccount
  ): Promise<void> {
    const path = `operators/${operator.id}`;
    try {
      await deleteDoc(doc(db, 'operators', operator.id));
      if (operator.linkedUid && adminSession.schoolId && adminSession.schoolId !== 'legacy-lock') {
        try {
          await deleteDoc(
            doc(
              db,
              'schools',
              sanitizeId(adminSession.schoolId),
              'members',
              sanitizeId(operator.linkedUid)
            )
          );
        } catch {
          // Best-effort member revocation cleanup
        }
      }
      await syncSchoolOperatorsCount(adminSession.schoolId, adminSession.uid);

      await writeAuditLog({
        schoolId: adminSession.schoolId,
        action: 'operator_deleted',
        actorUid: adminSession.uid,
        actorEmail: adminSession.email,
        targetOperatorId: operator.id,
        targetEmail: operator.email,
        summary: `Operador ${operator.name} (${operator.operatorCode || operator.email}) removido do sistema.`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  },

  async getSchoolCalendar(schoolId?: string): Promise<SchoolCalendarConfig | null> {
    if (!schoolId || schoolId === 'legacy-lock' || !auth.currentUser?.emailVerified) {
      return null;
    }
    const cleanId = sanitizeId(schoolId);
    const path = `schools/${cleanId}/settings/calendar`;
    try {
      const snap = await getDoc(doc(db, 'schools', cleanId, 'settings', 'calendar'));
      if (!snap.exists()) return null;
      const d = snap.data();
      return {
        schoolId: String(d.schoolId || cleanId),
        academicYear: Number(d.academicYear || new Date().getFullYear()),
        semesters: Array.isArray(d.semesters)
          ? d.semesters.map((s: Record<string, unknown>, idx: number) => ({
              id: String(s.id || `sem-${idx + 1}`),
              name: String(s.name || `${idx + 1}º Semestre Letivo`),
              startDate: String(s.startDate || ''),
              endDate: String(s.endDate || ''),
            }))
          : [],
        weeklySchoolDays: Array.isArray(d.weeklySchoolDays)
          ? d.weeklySchoolDays.map(Number)
          : [1, 2, 3, 4, 5],
        extraSchoolDays: Array.isArray(d.extraSchoolDays)
          ? d.extraSchoolDays.map(String)
          : [],
        holidays: Array.isArray(d.holidays)
          ? d.holidays.map((h: Record<string, unknown>, idx: number) => ({
              id: String(h.id || `hol-${idx + 1}`),
              date: String(h.date || ''),
              name: String(h.name || ''),
              type: (h.type as SchoolCalendarConfig['holidays'][number]['type']) || 'national',
            }))
          : [],
        updatedByEmail: typeof d.updatedByEmail === 'string' ? d.updatedByEmail : undefined,
        updatedAt: formatTimestamp(d.updatedAt),
      };
    } catch {
      return null;
    }
  },

  async saveSchoolCalendar(
    session: UserSessionProfile,
    calendar: SchoolCalendarConfig
  ): Promise<void> {
    const firebaseUser = auth.currentUser;
    if (!firebaseUser || !firebaseUser.emailVerified) {
      throw new Error('Autenticação expirada. Faça login novamente para salvar o calendário.');
    }
    const cleanSchoolId = sanitizeId(session.schoolId || calendar.schoolId || '');
    if (!cleanSchoolId || cleanSchoolId === 'legacy-lock') {
      return;
    }
    const calRef = doc(db, 'schools', cleanSchoolId, 'settings', 'calendar');
    const path = `schools/${cleanSchoolId}/settings/calendar`;

    const cleanSemesters = calendar.semesters.slice(0, 6).map((s, idx) => ({
      id: String(s.id || `sem-${idx + 1}`).slice(0, 40),
      name: String(s.name || `${idx + 1}º Semestre`).trim().slice(0, 80),
      startDate: String(s.startDate || '').slice(0, 10),
      endDate: String(s.endDate || '').slice(0, 10),
    }));
    const cleanWeeklyDays = calendar.weeklySchoolDays
      .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
      .slice(0, 7);
    const cleanExtraDays = calendar.extraSchoolDays
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
      .slice(0, 250);
    const cleanHolidays = calendar.holidays
      .filter((h) => /^\d{4}-\d{2}-\d{2}$/.test(h.date) && h.name.trim().length > 0)
      .slice(0, 250)
      .map((h, idx) => ({
        id: String(h.id || `hol-${idx + 1}`).slice(0, 48),
        date: h.date.slice(0, 10),
        name: h.name.trim().slice(0, 100),
        type: h.type,
      }));

    try {
      const existingSnap = await getDoc(calRef);
      const userEmail = (firebaseUser.email || session.email).trim().toLowerCase().slice(0, 160);
      const payload = {
        schoolId: cleanSchoolId,
        academicYear: Math.min(2040, Math.max(2020, Math.round(calendar.academicYear))),
        semesters: cleanSemesters,
        weeklySchoolDays: cleanWeeklyDays.length > 0 ? cleanWeeklyDays : [1, 2, 3, 4, 5],
        extraSchoolDays: cleanExtraDays,
        holidays: cleanHolidays,
        updatedByUid: sanitizeId(firebaseUser.uid),
        updatedByEmail: userEmail,
        createdAt:
          existingSnap.exists() && existingSnap.data()?.createdAt instanceof Timestamp
            ? existingSnap.data().createdAt
            : serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      await setDoc(calRef, payload);

      await writeAuditLog({
        schoolId: cleanSchoolId,
        action: 'school_calendar_updated',
        actorUid: firebaseUser.uid,
        actorEmail: userEmail,
        targetOperatorId: 'calendar',
        targetEmail: userEmail,
        summary: `Calendário letivo ${payload.academicYear} atualizado (${cleanSemesters.length} semestre(s), ${cleanHolidays.length} feriado(s)/recesso(s), ${cleanExtraDays.length} reposição(ões)).`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  },

  async getSchoolCalendarReminders(
    schoolId?: string
  ): Promise<SchoolCalendarRemindersConfig | null> {
    if (!schoolId || schoolId === 'legacy-lock' || !auth.currentUser?.emailVerified) {
      return null;
    }
    const cleanId = sanitizeId(schoolId);
    const path = `schools/${cleanId}/settings/calendarReminders`;
    try {
      const snap = await getDoc(doc(db, 'schools', cleanId, 'settings', 'calendarReminders'));
      if (!snap.exists()) return null;
      const d = snap.data();
      return {
        schoolId: String(d.schoolId || cleanId),
        enabled: d.enabled !== false,
        rules: Array.isArray(d.rules)
          ? (d.rules as SchoolCalendarRemindersConfig['rules'])
          : [],
        recentDispatches: Array.isArray(d.recentDispatches)
          ? (d.recentDispatches as SchoolCalendarRemindersConfig['recentDispatches'])
          : [],
        ...(d.emailDispatchPolicy && typeof d.emailDispatchPolicy === 'object'
          ? {
              emailDispatchPolicy:
                d.emailDispatchPolicy as SchoolCalendarRemindersConfig['emailDispatchPolicy'],
            }
          : {}),
        updatedByEmail: typeof d.updatedByEmail === 'string' ? d.updatedByEmail : undefined,
        updatedAt: formatTimestamp(d.updatedAt),
      };
    } catch {
      return null;
    }
  },

  async saveSchoolCalendarReminders(
    session: UserSessionProfile,
    config: SchoolCalendarRemindersConfig,
    options?: { skipAuditLog?: boolean }
  ): Promise<void> {
    const firebaseUser = auth.currentUser;
    if (!firebaseUser || !firebaseUser.emailVerified) {
      throw new Error('Autenticação expirada. Faça login novamente para salvar os lembretes.');
    }
    const cleanSchoolId = sanitizeId(session.schoolId || config.schoolId || '');
    if (!cleanSchoolId || cleanSchoolId === 'legacy-lock') {
      return;
    }
    const ref = doc(db, 'schools', cleanSchoolId, 'settings', 'calendarReminders');
    const path = `schools/${cleanSchoolId}/settings/calendarReminders`;

    const cleanRules = config.rules.slice(0, 20).map((r, idx) => ({
      id: String(r.id || `rem-rule-${idx + 1}`).slice(0, 64),
      title: String(r.title || 'Lembrete Docente').trim().slice(0, 120) || 'Lembrete Docente',
      type: r.type === 'term_end' ? 'term_end' : 'attendance_clock',
      channel:
        r.channel === 'email' || r.channel === 'push' || r.channel === 'email_and_push'
          ? r.channel
          : 'email_and_push',
      audience:
        r.audience === 'all_operators' || r.audience === 'selected'
          ? r.audience
          : 'all_professors',
      selectedOperatorIds: Array.isArray(r.selectedOperatorIds)
        ? r.selectedOperatorIds.map((id) => String(id).trim()).filter(Boolean).slice(0, 100)
        : [],
      enabled: r.enabled !== false,
      triggerTime: /^\d{2}:\d{2}$/.test(String(r.triggerTime || ''))
        ? String(r.triggerTime)
        : '07:15',
      clockScheduleMode:
        r.clockScheduleMode === 'weekdays_custom' ? 'weekdays_custom' : 'school_days_only',
      customWeekdays:
        Array.isArray(r.customWeekdays) && r.customWeekdays.length > 0
          ? Array.from(
              new Set(
                r.customWeekdays.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
              )
            ).sort((a, b) => a - b)
          : [1, 2, 3, 4, 5],
      daysBeforeTermEnd: Math.min(30, Math.max(0, Math.round(Number(r.daysBeforeTermEnd ?? 3) || 0))),
      subject: String(r.subject || '').trim().slice(0, 180),
      messageBody: String(r.messageBody || '').trim().slice(0, 2000),
      ...(r.lastTriggeredKey ? { lastTriggeredKey: String(r.lastTriggeredKey).slice(0, 64) } : {}),
      ...(r.lastTriggeredAtIso
        ? { lastTriggeredAtIso: String(r.lastTriggeredAtIso).slice(0, 40) }
        : {}),
    }));

    const cleanDispatches = config.recentDispatches.slice(0, 30).map((d, idx) => ({
      id: String(d.id || `rem-log-${idx + 1}`).slice(0, 64),
      ruleId: String(d.ruleId || '').slice(0, 64),
      ruleTitle: String(d.ruleTitle || 'Lembrete Docente').slice(0, 120),
      type: d.type === 'term_end' ? 'term_end' : 'attendance_clock',
      channel:
        d.channel === 'email' || d.channel === 'push' || d.channel === 'email_and_push'
          ? d.channel
          : 'push',
      triggerSource: d.triggerSource === 'manual' ? 'manual' : 'scheduled',
      targetDateKey: String(d.targetDateKey || '').slice(0, 64),
      recipientsCount: Math.max(0, Math.round(Number(d.recipientsCount ?? 0))),
      recipientEmailsPreview: String(d.recipientEmailsPreview || '').slice(0, 240),
      status: d.status === 'error' || d.status === 'partial' ? d.status : 'sent',
      statusDetail: String(d.statusDetail || '').slice(0, 240),
      dispatchedByEmail: String(d.dispatchedByEmail || '').slice(0, 160),
      dispatchedAtIso: String(d.dispatchedAtIso || new Date().toISOString()).slice(0, 40),
    }));

    const rawPolicy = config.emailDispatchPolicy;
    const cleanEmailPolicy = rawPolicy
      ? {
          enforceTimeWindows: rawPolicy.enforceTimeWindows !== false,
          respectSchoolHolidays: rawPolicy.respectSchoolHolidays !== false,
          timezone:
            typeof rawPolicy.timezone === 'string' && rawPolicy.timezone.trim().length >= 3
              ? rawPolicy.timezone.trim().slice(0, 64)
              : 'America/Sao_Paulo',
          ...(typeof rawPolicy.senderDisplayName === 'string' && rawPolicy.senderDisplayName.trim()
            ? { senderDisplayName: rawPolicy.senderDisplayName.trim().slice(0, 120) }
            : {}),
          ...(typeof rawPolicy.smtpReplyTo === 'string' && rawPolicy.smtpReplyTo.trim()
            ? { smtpReplyTo: rawPolicy.smtpReplyTo.trim().toLowerCase().slice(0, 160) }
            : {}),
          windows: Array.isArray(rawPolicy.windows)
            ? rawPolicy.windows.slice(0, 12).map((w, idx) => ({
                id: String(w.id || `win-${idx + 1}`).slice(0, 64),
                label: String(w.label || `Faixa ${idx + 1}`).trim().slice(0, 100) || `Faixa ${idx + 1}`,
                enabled: w.enabled !== false,
                startTime: /^\d{2}:\d{2}$/.test(String(w.startTime || ''))
                  ? String(w.startTime)
                  : '07:00',
                endTime: /^\d{2}:\d{2}$/.test(String(w.endTime || ''))
                  ? String(w.endTime)
                  : '08:30',
                daysOfWeek:
                  Array.isArray(w.daysOfWeek) && w.daysOfWeek.length > 0
                    ? Array.from(
                        new Set(
                          w.daysOfWeek
                            .map(Number)
                            .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
                        )
                      ).sort((a, b) => a - b)
                    : [1, 2, 3, 4, 5],
                ruleTypes:
                  Array.isArray(w.ruleTypes) && w.ruleTypes.length > 0
                    ? w.ruleTypes.filter(
                        (t): t is 'attendance_clock' | 'term_end' =>
                          t === 'attendance_clock' || t === 'term_end'
                      )
                    : (['attendance_clock', 'term_end'] as ('attendance_clock' | 'term_end')[]),
              }))
            : [],
        }
      : undefined;

    try {
      const existingSnap = await getDoc(ref);
      const userEmail = (firebaseUser.email || session.email).trim().toLowerCase().slice(0, 160);
      const payload = {
        schoolId: cleanSchoolId,
        enabled: config.enabled !== false,
        rules: cleanRules,
        recentDispatches: cleanDispatches,
        ...(cleanEmailPolicy ? { emailDispatchPolicy: cleanEmailPolicy } : {}),
        updatedByUid: sanitizeId(firebaseUser.uid),
        updatedByEmail: userEmail,
        createdAt:
          existingSnap.exists() && existingSnap.data()?.createdAt instanceof Timestamp
            ? existingSnap.data().createdAt
            : serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      await setDoc(ref, payload);

      if (!options?.skipAuditLog) {
        await writeAuditLog({
          schoolId: cleanSchoolId,
          action: 'school_calendar_updated',
          actorUid: firebaseUser.uid,
          actorEmail: userEmail,
          targetOperatorId: 'calendarReminders',
          targetEmail: userEmail,
          summary: `Lembretes automatizados para professores atualizados (${cleanRules.length} regra(s) · automação ${payload.enabled ? 'ativa' : 'pausada'}).`,
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  },

  async getSchoolRemunerationTemplates(
    schoolId?: string
  ): Promise<SchoolRemunerationTemplatesConfig | null> {
    if (!schoolId || schoolId === 'legacy-lock' || !auth.currentUser?.emailVerified) {
      return null;
    }
    const cleanId = sanitizeId(schoolId);
    try {
      const snap = await getDoc(doc(db, 'schools', cleanId, 'settings', 'remunerationTemplates'));
      if (!snap.exists()) return null;
      const d = snap.data();
      return {
        schoolId: String(d.schoolId || cleanId),
        autoDispatchEnabled: d.autoDispatchEnabled !== false,
        templates: Array.isArray(d.templates)
          ? (d.templates as SchoolRemunerationTemplatesConfig['templates'])
          : [],
        updatedByEmail: typeof d.updatedByEmail === 'string' ? d.updatedByEmail : undefined,
        updatedAt: formatTimestamp(d.updatedAt),
      };
    } catch {
      return null;
    }
  },

  async saveSchoolRemunerationTemplates(
    session: UserSessionProfile,
    config: SchoolRemunerationTemplatesConfig
  ): Promise<void> {
    const firebaseUser = auth.currentUser;
    if (!firebaseUser || !firebaseUser.emailVerified) {
      throw new Error(
        'Autenticação expirada. Faça login novamente para salvar os templates de remuneração.'
      );
    }
    const cleanSchoolId = sanitizeId(session.schoolId || config.schoolId || '');
    if (!cleanSchoolId || cleanSchoolId === 'legacy-lock') {
      return;
    }
    const ref = doc(db, 'schools', cleanSchoolId, 'settings', 'remunerationTemplates');
    const path = `schools/${cleanSchoolId}/settings/remunerationTemplates`;

    const validCategories: RemunerationTemplateCategory[] = [
      'fechamento_mensal',
      'regencia_hora_aula',
      'substituicao_aula',
      'fechamento_bimestral',
      'bonificacao_assiduidade',
      'aviso_ponto_folha',
    ];

    const cleanTemplates = (config.templates || []).slice(0, 20).map((t, idx) => ({
      id: String(t.id || `rem-tpl-${idx + 1}`).slice(0, 64),
      name:
        String(t.name || `Template ${idx + 1}`)
          .trim()
          .slice(0, 120) || `Template ${idx + 1}`,
      category: validCategories.includes(t.category)
        ? t.category
        : ('fechamento_mensal' as RemunerationTemplateCategory),
      enabled: t.enabled !== false,
      isDefault: Boolean(t.isDefault),
      subjectTemplate: String(t.subjectTemplate || '').trim().slice(0, 220),
      bodyTemplate: String(t.bodyTemplate || '').trim().slice(0, 4000),
      ...(t.updatedByEmail
        ? { updatedByEmail: String(t.updatedByEmail).trim().toLowerCase().slice(0, 160) }
        : {}),
      ...(t.updatedAtIso
        ? { updatedAtIso: String(t.updatedAtIso).slice(0, 40) }
        : {}),
    }));

    try {
      const existingSnap = await getDoc(ref);
      const userEmail = (firebaseUser.email || session.email).trim().toLowerCase().slice(0, 160);
      const payload = {
        schoolId: cleanSchoolId,
        autoDispatchEnabled: config.autoDispatchEnabled !== false,
        templates: cleanTemplates,
        updatedByUid: sanitizeId(firebaseUser.uid),
        updatedByEmail: userEmail,
        createdAt:
          existingSnap.exists() && existingSnap.data()?.createdAt instanceof Timestamp
            ? existingSnap.data().createdAt
            : serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      await setDoc(ref, payload);

      await writeAuditLog({
        schoolId: cleanSchoolId,
        action: 'school_settings_updated',
        actorUid: firebaseUser.uid,
        actorEmail: userEmail,
        targetOperatorId: 'remunerationTemplates',
        targetEmail: userEmail,
        summary: `Templates de remuneração pedagógica atualizados (${cleanTemplates.length} template(s) · disparos automáticos ${payload.autoDispatchEnabled ? 'ativos' : 'pausados'}).`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  },

  async logSchoolRosterUpdated(
    session: UserSessionProfile,
    targetId: string,
    summary: string
  ): Promise<void> {
    if (session.role !== 'admin') return;
    const firebaseUser = auth.currentUser;
    const cleanSchoolId = sanitizeId(session.schoolId || '');
    if (!firebaseUser || !cleanSchoolId || cleanSchoolId === 'legacy-lock') return;

    const userEmail = (firebaseUser.email || session.email || 'admin@escola.local')
      .trim()
      .toLowerCase()
      .slice(0, 160);

    try {
      await writeAuditLog({
        schoolId: cleanSchoolId,
        action: 'school_roster_updated',
        actorUid: firebaseUser.uid,
        actorEmail: userEmail,
        targetOperatorId: sanitizeId(targetId || 'structure'),
        targetEmail: userEmail,
        summary: summary.trim().slice(0, 300),
      });
    } catch (error) {
      console.warn('Falha não-crítica ao registrar auditoria de estrutura escolar:', error);
    }
  },

  async logSchoolSettingsUpdated(
    session: UserSessionProfile,
    summary: string
  ): Promise<void> {
    if (session.role !== 'admin') return;
    const firebaseUser = auth.currentUser;
    const cleanSchoolId = sanitizeId(session.schoolId || '');
    if (!firebaseUser || !cleanSchoolId || cleanSchoolId === 'legacy-lock') return;

    const userEmail = (firebaseUser.email || session.email || 'admin@escola.local')
      .trim()
      .toLowerCase()
      .slice(0, 160);

    try {
      await writeAuditLog({
        schoolId: cleanSchoolId,
        action: 'school_settings_updated',
        actorUid: firebaseUser.uid,
        actorEmail: userEmail,
        targetOperatorId: 'attendancePolicy',
        targetEmail: userEmail,
        summary: summary.trim().slice(0, 300),
      });
    } catch (error) {
      console.warn('Falha não-crítica ao registrar auditoria de configuração:', error);
    }
  },

  async getOwnSchoolProfile(schoolId?: string): Promise<SchoolRecord | null> {
    if (!schoolId || schoolId === 'legacy-lock' || !auth.currentUser?.emailVerified) {
      return null;
    }
    const cleanId = sanitizeId(schoolId);
    try {
      const snap = await getDoc(doc(db, 'schools', cleanId));
      if (!snap.exists()) return null;
      return parseSchoolDoc(snap.id, snap.data() as Record<string, unknown>);
    } catch {
      return null;
    }
  },

  async updateOwnSchoolProfile(
    adminSession: UserSessionProfile,
    updates: {
      schoolName: string;
      inepCode?: string;
      cnpj?: string;
      city?: string;
      state?: string;
      phone?: string;
      contactEmail?: string;
      adminName?: string;
      roleTitle?: string;
    }
  ): Promise<UserSessionProfile> {
    const firebaseUser = auth.currentUser;
    if (!firebaseUser || !firebaseUser.emailVerified || adminSession.role !== 'admin') {
      throw new Error('Autenticação administrativa necessária para atualizar os dados da escola.');
    }

    const cleanSchoolId = sanitizeId(adminSession.schoolId || '');
    if (!cleanSchoolId || cleanSchoolId === 'legacy-lock') {
      throw new Error('Identificador de escola não encontrado na sessão atual.');
    }

    const uid = sanitizeId(firebaseUser.uid);
    const schoolRef = doc(db, 'schools', cleanSchoolId);
    const schoolSnap = await getDoc(schoolRef);
    if (!schoolSnap.exists()) {
      throw new Error('Registro institucional da escola não encontrado.');
    }
    const currentData = schoolSnap.data();
    if (currentData.adminUid !== uid) {
      throw new Error('Acesso negado: você só pode editar os dados da sua própria unidade escolar.');
    }

    const cleanSchoolName = updates.schoolName.trim().slice(0, 120);
    if (cleanSchoolName.length < 2) {
      throw new Error('Informe o nome oficial da escola (mínimo 2 caracteres).');
    }

    const cleanAdminName = (updates.adminName ?? adminSession.displayName ?? '').trim().slice(0, 120);
    if (cleanAdminName.length < 2) {
      throw new Error('Informe o nome do administrador responsável (mínimo 2 caracteres).');
    }

    const cleanRoleTitle = (updates.roleTitle ?? adminSession.roleTitle ?? '').trim().slice(0, 80);
    if (cleanRoleTitle.length < 2) {
      throw new Error('Informe o cargo administrativo (mínimo 2 caracteres).');
    }

    const patch: Record<string, unknown> = {
      schoolName: cleanSchoolName,
      inepCode: (updates.inepCode ?? String(currentData.inepCode || '')).trim().slice(0, 24),
      cnpj: (updates.cnpj ?? String(currentData.cnpj || '')).trim().slice(0, 24),
      city: (updates.city ?? String(currentData.city || '')).trim().slice(0, 80),
      state: (updates.state ?? String(currentData.state || '')).trim().toUpperCase().slice(0, 4),
      phone: (updates.phone ?? String(currentData.phone || '')).trim().slice(0, 24),
      contactEmail: (updates.contactEmail ?? String(currentData.contactEmail || adminSession.email))
        .trim()
        .toLowerCase()
        .slice(0, 160),
      adminName: cleanAdminName,
      roleTitle: cleanRoleTitle,
      lastActivityAtIso: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    };

    const adminRef = doc(db, 'admins', uid);
    const adminSnap = await getDoc(adminRef);
    const batch = writeBatch(db);
    batch.update(schoolRef, patch);
    if (adminSnap.exists() && adminSnap.data()?.schoolId === cleanSchoolId) {
      batch.update(adminRef, {
        displayName: cleanAdminName,
        roleTitle: cleanRoleTitle,
        schoolName: cleanSchoolName,
        updatedAt: serverTimestamp(),
      });
    }

    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `schools/${cleanSchoolId}`);
    }

    await writeAuditLog({
      schoolId: cleanSchoolId,
      action: 'school_settings_updated',
      actorUid: firebaseUser.uid,
      actorEmail: (firebaseUser.email || adminSession.email).toLowerCase(),
      targetOperatorId: cleanSchoolId,
      targetEmail: String(patch.contactEmail || adminSession.email),
      summary: `Dados institucionais da escola atualizados pelo administrador para "${cleanSchoolName}".`,
    });

    return {
      ...adminSession,
      schoolName: cleanSchoolName,
      displayName: cleanAdminName,
      roleTitle: cleanRoleTitle,
      licenseInfo: adminSession.licenseInfo
        ? {
            ...adminSession.licenseInfo,
            schoolName: cleanSchoolName,
          }
        : undefined,
    };
  },
};

