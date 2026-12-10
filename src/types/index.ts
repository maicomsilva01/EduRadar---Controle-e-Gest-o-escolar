export type AttendanceStatus = 'present' | 'absent' | 'justified' | 'late';

export type AlertLevel = 'green' | 'yellow' | 'orange' | 'red';

export type EducationStage = 'ef1' | 'ef2' | 'em';

export type GradeLevel =
  | '1º Ano EF'
  | '2º Ano EF'
  | '3º Ano EF'
  | '4º Ano EF'
  | '5º Ano EF'
  | '6º Ano EF'
  | '7º Ano EF'
  | '8º Ano EF'
  | '9º Ano EF'
  | '1ª Série EM'
  | '2ª Série EM'
  | '3ª Série EM'
  | '1º Ano EM'
  | '2º Ano EM'
  | '3º Ano EM';

export type AttendanceMode = 'daily' | 'period';

export interface AttendanceRecord {
  id: string;
  classId?: string;
  studentId: string;
  date: string; // YYYY-MM-DD
  period?: number; // 1 to 5 for high school
  subject?: string;
  status: AttendanceStatus;
  justificationReason?: string;
  justificationAttachmentName?: string;
  recordedBy: string;
  synced: boolean;
}

export interface AttendanceSessionRecordEntry {
  studentId: string;
  status: AttendanceStatus;
  justificationReason?: string;
  justificationAttachmentName?: string;
}

export interface AttendanceSessionDoc {
  id: string;
  schoolId: string;
  classId: string;
  date: string;
  period: number; // 0 = daily, 1..10 = period
  subject: string;
  recordedBy: string;
  recordedByUid?: string;
  recordedByEmail?: string;
  isMakeUpDay: boolean;
  records: AttendanceSessionRecordEntry[];
}

export interface Student {
  id: string;
  name: string;
  ra: string; // Registro do Aluno
  classId: string;
  grade: GradeLevel;
  birthDate: string;
  guardianName: string;
  guardianRelationship: string;
  guardianPhone: string;
  guardianSecondaryPhone?: string;
  guardianSecondaryName?: string;
  whatsappOptIn?: boolean;
  preferredNotificationChannel?: 'whatsapp' | 'sms' | 'whatsapp_and_sms';
  address: {
    street: string;
    number: string;
    neighborhood: string;
    city: string;
    zipCode: string;
    lat: number;
    lng: number;
    referencePoint?: string;
  };
  academicAverage: number; // 0 to 10
  consecutiveAbsences: number;
  monthlyAbsences: number;
  totalAbsences: number;
  totalDays: number;
  attendanceRate: number; // percentage, e.g. 84.5
  alertLevel: AlertLevel;
  notes?: string;
  dropoutProbability: number; // 0 to 100%
  ageDistortion: boolean; // defasagem idade-série
}

export type KanbanColumnId = 'to_contact' | 'contact_attempt' | 'visit_scheduled' | 'external_referral' | 'recovered';

export type AbsenceCauseType =
  | 'child_labor'
  | 'transport_failure'
  | 'teenage_pregnancy'
  | 'family_illness_care'
  | 'bullying_mental_health'
  | 'extreme_vulnerability'
  | 'family_conflict'
  | 'academic_disengagement'
  | 'other';

export interface ContactAttempt {
  id: string;
  date: string;
  type: 'whatsapp' | 'call' | 'in_person' | 'letter';
  contactPerson: string;
  result: 'success' | 'no_answer' | 'invalid_number' | 'promised_return';
  notes: string;
  registeredBy: string;
}

export interface HomeVisit {
  id: string;
  scheduledDate: string;
  completedDate?: string;
  agentName: string;
  gpsCoords?: { lat: number; lng: number };
  validatedAddress?: string;
  placeId?: string;
  validationMethod?: 'device_gps' | 'address_autocomplete' | 'manual_coords';
  locationPrecision?: string;
  status: 'scheduled' | 'completed' | 'not_found' | 'rescheduled';
  familyReport: string;
  causeType: AbsenceCauseType;
  photoUrl?: string;
  agreedReturnDate?: string;
}

export interface BuscaAtivaCase {
  id: string;
  studentId: string;
  studentName: string;
  grade: GradeLevel;
  columnId: KanbanColumnId;
  openedAt: string;
  updatedAt: string;
  assignedTo: string;
  priority: 'high' | 'critical' | 'medium';
  primaryCause?: AbsenceCauseType;
  contactAttempts: ContactAttempt[];
  homeVisits: HomeVisit[];
  externalReferralOrg?: 'Conselho Tutelar' | 'CRAS' | 'CREAS' | 'UBS' | 'FICAI / Promotoria';
  externalReferralProtocol?: string;
  monitoringRemainingDays?: number; // for recovered students (30 days countdown)
  notes: string;
}

export interface Classroom {
  id: string;
  name: string;
  grade: GradeLevel;
  stage?: EducationStage;
  room?: string; // 'A'..'H' or ''
  shift: 'Matutino' | 'Vespertino' | 'Noturno' | 'Integral';
  totalStudents: number;
  currentAttendanceRate: number;
  leadTeacher: string;
  mode: AttendanceMode;
}

export interface ExtractedStudentDraft {
  tempId: string;
  selected: boolean;
  name: string;
  ra: string;
  birthDate: string;
  gradeHint: string;
  roomHint: string;
  shiftHint: string;
  targetClassId: string;
  guardianName: string;
  guardianRelationship: string;
  guardianPhone: string;
  neighborhood: string;
  street: string;
  notes: string;
}

export interface NetworkSchool {
  id: string;
  name: string;
  neighborhood: string;
  totalStudents: number;
  averageAttendance: number;
  criticalStudentsCount: number;
  activeBuscaCases: number;
  recoveryRate: number;
  lat: number;
  lng: number;
}

export type NotificationSeverity = 'critical' | 'orange' | 'yellow';

export interface PushNotificationItem {
  id: string;
  title: string;
  body: string;
  timestamp: string; // Formatted date & time
  isoDate: string; // ISO 8601 string for exact 30-day date math
  studentId: string;
  studentName: string;
  grade: GradeLevel;
  attendanceRate: number;
  totalAbsences: number;
  consecutiveAbsences?: number;
  read: boolean;
  severity: NotificationSeverity;
  priority: 'critical' | 'high' | 'info';
  channel: 'push_mobile' | 'in_app' | 'web_notification';
  actionTaken?: string;
  category?: 'student_risk' | 'calendar_teacher_reminder';
  reminderType?: TeacherCalendarReminderType;
}

export interface NotificationSettings {
  browserPushEnabled: boolean;
  soundEnabled: boolean;
  vibrateEnabled: boolean;
  alertOnCriticalOnly: boolean;
}

export type WhatsAppDispatchStatus = 'queued' | 'sent' | 'delivered' | 'read' | 'failed';

export type WhatsAppTriggerSource =
  | 'auto_red_alert'
  | 'simulation_test'
  | 'manual_dispatch'
  | 'followup_reminder_24h'
  | 'agent_structured_mirror'
  | 'agent_structured_official'
  | 'parent_justification_agent';

export type FollowUpReminderStatus = 'scheduled' | 'due' | 'completed' | 'cancelled';

export type FollowUpReminderChannel = 'team_alert' | 'whatsapp' | 'whatsapp_and_team';

export interface FollowUpReminder {
  id: string;
  studentId: string;
  studentName: string;
  grade: GradeLevel;
  guardianName: string;
  guardianPhone: string;
  absenceDate: string; // YYYY-MM-DD
  triggeredAtIso: string;
  scheduledForIso: string;
  delayHours: number;
  channel: FollowUpReminderChannel;
  assignedRole: string;
  status: FollowUpReminderStatus;
  notes: string;
  isAutomatic: boolean;
  completedAtIso?: string;
  completedBy?: string;
  dispatchedLogId?: string;
  attendanceRecordId?: string;
}

export interface WhatsAppAutomationConfig {
  autoSendOnRedAlert: boolean;
  includeSecondaryContact: boolean;
  includePedemeiaWarning: boolean;
  cooldownHours: number;
  schoolSenderName: string;
  messageTemplateRed: string;
  autoSchedule24hFollowUp: boolean;
  followUpDelayHours: number;
  followUpChannel: FollowUpReminderChannel;
  followUpAssigneeRole: string;
  followUpTemplate: string;
  autoReplyJustifyEnabled?: boolean;
}

export interface WhatsAppDispatchLog {
  id: string;
  studentId: string;
  studentName: string;
  grade: GradeLevel;
  guardianName: string;
  phoneNumber: string;
  recipientType: 'primary' | 'secondary';
  triggerSource: WhatsAppTriggerSource;
  alertLevelAtDispatch: AlertLevel;
  messagePreview: string;
  status: WhatsAppDispatchStatus;
  timestamp: string;
  isoDate: string;
  whatsappMessageId: string;
  latencyMs?: number;
  failureReason?: string;
  familyReply?: string;
  connectionMode?: WhatsAppConnectionMode;
  agentName?: string;
  structuredCategory?: StructuredMessageCategory;
  externalDispatchMode?: 'whatsapp_web_deep_link' | 'meta_cloud_api' | 'local_queue';
  parentJustificationMeta?: {
    absenceDate: string;
    reason: string;
    quickAction?: string;
    justifiedAttendance: boolean;
  };
}

export type ModulePermissionId =
  | 'attendance'
  | 'alerts'
  | 'kanban'
  | 'dashboards'
  | 'monthly_report'
  | 'external_notifications'
  | 'predictive'
  | 'ficai'
  | 'operators_admin';

export type OperatorRoleCategory =
  | 'professor'
  | 'orientador'
  | 'assistente_social'
  | 'secretaria'
  | 'coordenador';

export interface OperatorAccount {
  id: string;
  schoolId?: string;
  schoolName?: string;
  name: string;
  email: string;
  operatorCode: string;
  accessKeyHash?: string;
  accessKeyPlain?: string;
  hasAccessKey?: boolean;
  phone: string;
  roleCategory: OperatorRoleCategory;
  roleTitle: string;
  allowedModules: ModulePermissionId[];
  assignedClassIds: string[];
  active: boolean;
  linkedUid: string;
  lastLoginAt?: string;
  createdBy: string;
  createdByEmail: string;
  createdAt?: string;
  updatedAt?: string;
}

export type OperatorAuditAction =
  | 'developer_invite_created'
  | 'developer_admin_reset'
  | 'developer_billing_updated'
  | 'developer_key_blocked'
  | 'developer_key_unblocked'
  | 'developer_expiration_updated'
  | 'developer_school_created'
  | 'developer_school_updated'
  | 'developer_school_deleted'
  | 'payment_default_blocked'
  | 'license_renewed'
  | 'admin_registered'
  | 'operator_created'
  | 'operator_updated'
  | 'operator_toggled'
  | 'operator_deleted'
  | 'operator_login'
  | 'admin_login'
  | 'admin_password_updated'
  | 'school_calendar_updated'
  | 'school_roster_updated'
  | 'school_settings_updated';

export type PixKeyType = 'cpf_cnpj' | 'email' | 'phone' | 'random';

export type BillingPaymentMethod =
  | 'credit_card'
  | 'credit_recurring'
  | 'debit_card'
  | 'pix'
  | 'stripe_card'
  | 'stripe_subscription';

export type PaymentGatewayType = 'stripe' | 'pix_manual' | 'pix_receipt_auto' | 'card_direct';

export interface PixReceiptVerificationResult {
  verified: boolean;
  autoReleased24h: boolean;
  provisionalHours: number;
  receiptFileName: string;
  transactionDateIso: string;
  transactionDateLabel: string;
  transactionId: string;
  amountCents: number | null;
  beneficiaryFound: string;
  dateCheckPassed: boolean;
  txIdCheckPassed: boolean;
  amountCheckPassed: boolean;
  verificationSource: 'gemini_vision' | 'text_parser' | 'manual_receipt_fields';
  summary: string;
  bankConfirmationCode: string;
  needsManualFields?: boolean;
  errorReason?: string;
}

export type StripeTaxBehavior = 'inclusive' | 'exclusive';

export interface StripeTaxBreakdownItem {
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

export interface StripeTaxCalculationResult {
  calculationId: string;
  taxEnabled: boolean;
  taxApplied: boolean;
  taxBehavior: StripeTaxBehavior;
  automaticTaxStatus:
    | 'complete'
    | 'requires_location_inputs'
    | 'failed'
    | 'disabled'
    | 'unknown';
  taxSettingsStatus?: 'active' | 'pending' | 'unknown';
  subtotalCents: number;
  taxAmountCents: number;
  totalCents: number;
  taxBreakdown: StripeTaxBreakdownItem[];
  taxWarning: string;
  expiresAtIso?: string | null;
}

export interface StripePublicConfig {
  configured: boolean;
  linkVerificationReady?: boolean;
  publishableKey: string;
  mode: 'live' | 'test' | 'unconfigured';
  webhookConfigured: boolean;
  taxEnabled?: boolean;
  taxBehavior?: StripeTaxBehavior;
  taxSettingsStatus?: 'active' | 'pending' | 'unknown';
  taxMissingFields?: string[];
  paymentLinkUrl?: string;
}

export interface StripeBillingAddress {
  line1?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
}

export interface StripeInvoiceSummary {
  id: string;
  number: string;
  status: string;
  amountDueCents: number;
  amountPaidCents: number;
  amountRemainingCents?: number;
  subtotalCents: number;
  taxCents: number;
  currency: string;
  createdIso: string;
  dueDateIso?: string | null;
  attemptCount?: number;
  nextPaymentAttemptIso?: string | null;
  hostedInvoiceUrl: string;
  invoicePdf: string;
  subscriptionId: string;
}

export interface StripeSubscriptionSummary {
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
}

export interface StripeWebhookEventSummary {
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

export interface StripeIntegrationOverview {
  configured: boolean;
  linkVerificationReady: boolean;
  publishableKey: string;
  mode: 'live' | 'test' | 'unconfigured';
  webhookConfigured: boolean;
  webhookEndpointPath: string;
  customerId: string;
  pendingCount: number;
  pendingTotalCents: number;
  pendingInvoices: StripeInvoiceSummary[];
  invoices: StripeInvoiceSummary[];
  subscriptions: StripeSubscriptionSummary[];
  webhookEvents: StripeWebhookEventSummary[];
  lastWebhookReceivedAtIso: string | null;
}

export interface StripeSubscriptionVerifyResponse {
  verified: boolean;
  subscriptionStatus: string;
  subscriptionId: string;
  customerId: string;
  currentPeriodEndIso: string | null;
  webhookConfirmed: boolean;
  latestWebhookEvent?: StripeWebhookEventSummary | null;
  pendingInvoiceId?: string;
  pendingInvoiceUrl?: string;
  message: string;
  payment?: StripeVerifiedPaymentResult;
}

export interface StripeVerifiedPaymentResult {
  verified: boolean;
  paymentIntentId: string;
  subscriptionId: string;
  customerId: string;
  amountCents: number;
  cardBrand: string;
  cardLast4: string;
  cardExpiry: string;
  cardHolder: string;
  cardFunding: string;
  recurring: boolean;
  txId: string;
  bankConfirmationCode: string;
  receiptUrl: string;
  invoiceId?: string;
  invoiceNumber?: string;
  hostedInvoiceUrl?: string;
  invoicePdf?: string;
  subtotalCents?: number;
  taxAmountCents?: number;
  taxBehavior?: StripeTaxBehavior;
  automaticTaxStatus?: string;
  taxBreakdown?: StripeTaxBreakdownItem[];
  pixKeyUsed?: string;
}

export interface StripePixBackendConfig {
  configured: boolean;
  pixKey: string;
  pixKeyType: PixKeyType;
  beneficiaryName: string;
  city: string;
  expiresAfterSeconds: number;
  stripePixSupported: boolean;
  pixWebhookPath: string;
  pixWebhookConfigured: boolean;
}

export interface StripePixChargeResult {
  chargeId: string;
  paymentIntentId: string;
  source: 'stripe_pix' | 'backend_pix_key';
  status: 'requires_action' | 'processing' | 'succeeded' | 'payment_failed' | 'canceled' | 'expired';
  amountCents: number;
  subtotalCents: number;
  taxAmountCents: number;
  pixKey: string;
  pixKeyType: PixKeyType;
  beneficiaryName: string;
  txId: string;
  brCodePayload: string;
  stripeQrImageUrl?: string;
  hostedInstructionsUrl?: string;
  expiresAtIso: string;
  expiresAfterSeconds: number;
  createdAtIso: string;
  message?: string;
}

export interface StripePixStatusResult {
  chargeId: string;
  paymentIntentId: string;
  status: 'requires_action' | 'processing' | 'succeeded' | 'payment_failed' | 'canceled' | 'expired';
  verified: boolean;
  webhookConfirmed: boolean;
  lastEventType?: string;
  lastEventId?: string;
  confirmedAtIso?: string | null;
  expiresAtIso?: string | null;
  lastCheckedAtIso?: string | null;
  autoCheckIntervalSeconds?: number;
  message: string;
  payment?: StripeVerifiedPaymentResult;
}

export interface PixTrackedChargeSummary {
  chargeId: string;
  paymentIntentId: string;
  status: 'requires_action' | 'processing' | 'succeeded' | 'payment_failed' | 'canceled' | 'expired';
  amountCents: number;
  schoolId: string;
  schoolName: string;
  adminCode: string;
  txId: string;
  createdAtIso: string;
  expiresAtIso: string;
  confirmedAtIso: string | null;
}

export interface DeveloperBillingConfig {
  pixKeyType: PixKeyType;
  pixKey: string;
  beneficiaryName: string;
  monthlyPriceCents: number;
  defaultExpirationDays: number;
  stripePaymentLinkUrl?: string;
  pixReminderInstruction?: string;
  updatedAt?: string;
}

export interface PublicBillingPlan {
  monthlyPriceCents: number;
  defaultExpirationDays: number;
  beneficiaryName: string;
  pixConfigured: boolean;
  stripePaymentLinkUrl?: string;
  pixReminderInstruction?: string;
  updatedAt?: string;
  existsInFirestore?: boolean;
}

export interface BillingPaymentRecord {
  id: string;
  schoolId?: string;
  payerUid: string;
  payerEmail: string;
  adminCode: string;
  schoolName: string;
  amountCents: number;
  paymentMethod: BillingPaymentMethod;
  recurringEnabled: boolean;
  cardBrand: string;
  cardHolder: string;
  cardExpiry: string;
  cardLast4: string;
  pixKeyUsed: string;
  txId: string;
  bankConfirmationCode: string;
  generatedKeyId: string;
  status: 'paid';
  periodStartIso: string;
  periodEndIso: string;
  createdAt: string;
  createdAtIso?: string;
  paymentGateway?: PaymentGatewayType;
  stripePaymentIntentId?: string;
  stripeSubscriptionId?: string;
  stripeCustomerId?: string;
  receiptUrl?: string;
  invoiceId?: string;
  invoiceNumber?: string;
  hostedInvoiceUrl?: string;
  invoicePdf?: string;
  taxAmountCents?: number;
  receiptFileName?: string;
  receiptTransactionDateIso?: string;
  receiptTransactionDateLabel?: string;
  receiptAutoVerified?: boolean;
  receiptVerificationSummary?: string;
  provisional24hAccess?: boolean;
  developerReviewStatus?: 'pending_review' | 'approved' | 'blocked';
  developerReviewedAtIso?: string;
  developerReviewNote?: string;
}

export type IssuedKeySource =
  | 'developer_manual'
  | 'auto_payment_registration'
  | 'auto_payment_renewal';

export type IssuedKeyStatus =
  | 'active'
  | 'expired'
  | 'blocked_non_payment'
  | 'revoked';

export interface IssuedAccessKeyRecord {
  id: string;
  schoolId?: string;
  keyPreview: string;
  source: IssuedKeySource;
  adminCode: string;
  adminEmail: string;
  schoolName: string;
  paymentId: string;
  bankConfirmationCode: string;
  status: IssuedKeyStatus;
  blockedReason: string;
  expiresAtIso: string;
  createdByUid: string;
  createdAt: string;
  updatedAt: string;
}

export interface LicenseStatusInfo {
  schoolId?: string;
  adminCode: string;
  schoolName: string;
  licenseExpiresAtIso: string;
  daysRemaining: number;
  isExpired: boolean;
  keyBlocked: boolean;
  blockedReason?: string;
  recurringCreditEnabled: boolean;
  lastPaymentMethod: 'initial_key' | BillingPaymentMethod;
  lastPaymentDateIso?: string;
}

export interface SchoolRecord {
  id: string;
  schoolId: string;
  schoolName: string;
  inepCode: string;
  cnpj: string;
  city: string;
  state: string;
  phone: string;
  contactEmail: string;
  adminUid: string;
  adminName: string;
  adminEmail: string;
  adminCode: string;
  roleTitle: string;
  licenseExpiresAtIso: string;
  daysRemaining: number;
  isExpired: boolean;
  recurringCreditEnabled: boolean;
  lastPaymentMethod: 'initial_key' | BillingPaymentMethod;
  lastPaymentDateIso: string;
  lastPaymentId: string;
  keyBlocked: boolean;
  blockedReason: string;
  active: boolean;
  studentsCount: number;
  classroomsCount: number;
  operatorsCount: number;
  criticalStudentsCount: number;
  activeBuscaCasesCount: number;
  averageAttendance: number;
  lastActivityAtIso: string;
  passwordConfigured?: boolean;
  passwordUpdatedAtIso?: string;
  createdAt: string;
  updatedAt: string;
  isLegacySingleLock?: boolean;
}

export interface AdminInviteItem {
  id: string;
  inviteId: string;
  schoolNameHint: string;
  inviteKeyPreview?: string;
  defaultAdminCode: string;
  restrictedToEmail: boolean;
  expiresAtIso: string;
  status: 'pending' | 'consumed';
  consumedByUid: string;
  consumedSchoolId: string;
  updatedAt: string;
}

export interface DeveloperAdminStatus {
  hasDeveloperSecret: boolean;
  inviteExists: boolean;
  inviteStatus?: 'pending' | 'consumed';
  inviteDefaultAdminCode?: string;
  inviteExpiresAtIso?: string;
  inviteRestrictedToEmail?: boolean;
  inviteUpdatedAt?: string;
  adminLockExists: boolean;
  lockedAdminCode?: string;
  lockedSchoolName?: string;
  lockedAt?: string;
  licenseExpiresAtIso?: string;
  licenseExpired?: boolean;
  keyBlocked?: boolean;
  blockedReason?: string;
  recurringCreditEnabled?: boolean;
  totalSchools?: number;
  activeSchoolsCount?: number;
  blockedSchoolsCount?: number;
  pendingInvitesCount?: number;
  billingConfig: DeveloperBillingConfig | null;
}

export interface OperatorAuditLogItem {
  id: string;
  schoolId?: string;
  action: OperatorAuditAction;
  actorUid: string;
  actorEmail: string;
  targetOperatorId: string;
  targetEmail: string;
  summary: string;
  createdAt: string;
}

export interface UserSessionProfile {
  uid: string;
  email: string;
  schoolId?: string;
  schoolName?: string;
  adminCode?: string;
  displayName: string;
  photoURL?: string;
  role: 'admin' | 'operator';
  roleTitle: string;
  operatorRecord?: OperatorAccount;
  allowedModules: ModulePermissionId[];
  assignedClassIds: string[];
  licenseInfo?: LicenseStatusInfo;
}

export interface ClassroomQrSession {
  id: string;
  schoolId?: string;
  classId: string;
  className: string;
  date: string;
  period: number;
  subject: string;
  token: string;
  active: boolean;
  expiresAtIso: string;
  createdByUid: string;
  createdByEmail: string;
  createdByName: string;
  createdAt?: string;
  updatedAt?: string;
  hasPendingWrites?: boolean;
}

export interface QrAttendanceCheckin {
  id: string;
  sessionId: string;
  classId: string;
  studentId: string;
  studentName: string;
  studentRa: string;
  scannedByMode: 'camera_scan' | 'student_self_checkin' | 'teacher_scan';
  recordedByUid: string;
  recordedByEmail: string;
  checkedInAt: string;
}

export type SchoolHolidayType =
  | 'national'
  | 'state'
  | 'municipal'
  | 'recess'
  | 'pedagogical';

export interface SchoolHoliday {
  id: string;
  date: string; // YYYY-MM-DD
  name: string;
  type: SchoolHolidayType;
}

export interface SchoolSemester {
  id: string;
  name: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
}

export interface SchoolCalendarConfig {
  schoolId: string;
  academicYear: number;
  semesters: SchoolSemester[];
  weeklySchoolDays: number[]; // 0 (Dom) - 6 (Sáb)
  extraSchoolDays: string[]; // YYYY-MM-DD (reposições / sábados letivos)
  holidays: SchoolHoliday[];
  updatedByEmail?: string;
  updatedAt?: string;
}

export interface SchoolCalendarDateEvaluation {
  date: string;
  isSchoolDay: boolean;
  isExtraSchoolDay: boolean;
  isHoliday: boolean;
  holidayName?: string;
  holidayType?: SchoolHolidayType;
  inSemester: boolean;
  semesterName?: string;
  reason: string;
}

export interface SchoolCalendarSummary {
  academicYear: number;
  totalSchoolDays: number;
  elapsedSchoolDays: number;
  remainingSchoolDays: number;
  holidaysCount: number;
  holidaysOnSchoolDaysCount: number;
  extraSchoolDaysCount: number;
  meetsLdb200Days: boolean;
  maxAllowedAbsencesLdb: number;
  semesterSummaries: {
    id: string;
    name: string;
    startDate: string;
    endDate: string;
    schoolDays: number;
    holidaysCount: number;
  }[];
}

export type ImportedCalendarEventCategory =
  | 'letivo'
  | 'feriado'
  | 'recesso'
  | 'pedagogico'
  | 'avaliacao'
  | 'conselho'
  | 'reposicao'
  | 'evento';

export interface ImportedCalendarEvent {
  id: string;
  date: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD
  title: string;
  category: ImportedCalendarEventCategory;
  description: string;
  impactsSchoolDay: boolean;
  monthNumber: number;
}

export interface ImportedCalendarPdfResult {
  fileName: string;
  importedAtIso: string;
  academicYear: number;
  schoolNameDetected: string;
  overviewSummary: string;
  semesters: SchoolSemester[];
  weeklySchoolDays: number[];
  holidays: SchoolHoliday[];
  extraSchoolDays: string[];
  organizedEvents: ImportedCalendarEvent[];
  warnings: string[];
}

export interface SchoolAttendancePolicy {
  schoolId: string;
  minAttendanceRate: number; // 50 to 95 (default 80)
  updatedByEmail?: string;
  updatedAt?: string;
}

export type ReportHeaderMode = 'logo_and_data' | 'timbre_banner';

export interface SchoolReportBranding {
  schoolId: string;
  headerMode: ReportHeaderMode;
  logoDataUrl: string;
  schoolName: string;
  maintainerOrg: string;
  cnpjOrInep: string;
  address: string;
  phone: string;
  contactEmail: string;
  directorName: string;
  viceDirectorName: string;
  coordinatorName: string;
  updatedByEmail?: string;
  updatedAt?: string;
}

export interface FicaiFooterConfig {
  footerText: string;
  footerNote: string;
  alignment: 'center' | 'left' | 'between';
  showTimestamp: boolean;
  updatedAt?: string;
}

export type WhatsAppConnectionMode = 'whatsapp_web_mirror' | 'official_business_api';

export type WhatsAppMirrorSessionStatus = 'connected' | 'awaiting_qr' | 'disconnected';

export type StructuredMessageCategory =
  | 'aviso_faltas'
  | 'busca_ativa_convocacao'
  | 'visita_domiciliar'
  | 'pe_de_meia'
  | 'justificativa_documentos'
  | 'elogio_retorno';

export interface SchoolWhatsAppChannelConfig {
  schoolId: string;
  connectionMode: WhatsAppConnectionMode;
  mirrorPhone: string;
  mirrorDeviceName: string;
  mirrorSessionStatus: WhatsAppMirrorSessionStatus;
  mirrorConnectedAtIso: string;
  businessVerifiedName: string;
  businessPhoneNumber: string;
  businessPhoneNumberId: string;
  wabaId: string;
  apiVersion: string;
  activeAgentName: string;
  activeAgentRole: string;
  updatedByEmail?: string;
  updatedAt?: string;
}

export type BuscaRecurringTaskStatus = 'active' | 'paused' | 'completed' | 'cancelled';

export type BuscaRecurringExecutionOutcome =
  | 'improved'
  | 'stable'
  | 'worsened'
  | 'escalated'
  | 'recovered';

export interface BuscaRecurringExecutionLog {
  id: string;
  cycleNumber: number;
  executedAtIso: string;
  executedBy: string;
  outcome: BuscaRecurringExecutionOutcome;
  notes: string;
  attendanceRateSnapshot: number;
  nextDueAtIso?: string;
}

export interface BuscaRecurringTask {
  id: string;
  schoolId?: string;
  caseId: string;
  studentId: string;
  studentName: string;
  grade: GradeLevel;
  title: string;
  instructions: string;
  intervalDays: number;
  nextDueAtIso: string;
  lastExecutedAtIso?: string;
  lastNotifiedDueIso?: string;
  createdAtIso: string;
  updatedAtIso: string;
  createdBy: string;
  createdByUid?: string;
  assignedTo: string;
  priority: 'critical' | 'high' | 'medium';
  status: BuscaRecurringTaskStatus;
  notifyPush: boolean;
  completedCycles: number;
  maxCycles?: number | null;
  executions: BuscaRecurringExecutionLog[];
}

export type BackupFrequency = 'daily' | 'weekly' | 'biweekly' | 'monthly';

export type BackupExportFormat = 'json' | 'csv';

export type BackupCsvDataset =
  | 'consolidated'
  | 'students'
  | 'classrooms'
  | 'attendanceLogs'
  | 'buscaCases'
  | 'buscaRecurringTasks';

export interface SchoolBackupScheduleConfig {
  schoolId: string;
  enabled: boolean;
  frequency: BackupFrequency;
  preferredFormat: BackupExportFormat;
  preferredCsvDataset: BackupCsvDataset;
  autoDownloadOnDue: boolean;
  includeLogsAndComms: boolean;
  lastBackupAtIso?: string;
  nextDueAtIso?: string;
  updatedByEmail?: string;
  updatedAtIso?: string;
}

export interface SchoolBackupHistoryEntry {
  id: string;
  schoolId: string;
  schoolName: string;
  format: BackupExportFormat;
  dataset: 'full_json' | BackupCsvDataset;
  trigger: 'manual' | 'scheduled';
  fileName: string;
  sizeBytes: number;
  studentsCount: number;
  classroomsCount: number;
  attendanceLogsCount: number;
  buscaCasesCount: number;
  createdByEmail: string;
  createdAtIso: string;
}

export interface SchoolExportBundle {
  schemaVersion: 'eduradar-school-backup-v1';
  exportedAtIso: string;
  school: {
    schoolId: string;
    schoolName: string;
    adminCode: string;
    adminEmail: string;
  };
  summary: {
    classroomsCount: number;
    studentsCount: number;
    attendanceLogsCount: number;
    buscaCasesCount: number;
    buscaRecurringTasksCount: number;
    holidaysCount: number;
    pushNotificationsCount: number;
    whatsappLogsCount: number;
    whatsappRemindersCount: number;
  };
  data: {
    classrooms: Classroom[];
    students: Student[];
    attendanceLogs: AttendanceRecord[];
    buscaCases: BuscaAtivaCase[];
    buscaRecurringTasks: BuscaRecurringTask[];
    schoolCalendar: SchoolCalendarConfig;
    attendancePolicy: SchoolAttendancePolicy;
    reportBranding: SchoolReportBranding;
    ficaiFooterConfig: FicaiFooterConfig;
    communicationsAndLogs?: {
      pushNotifications: PushNotificationItem[];
      whatsappLogs: WhatsAppDispatchLog[];
      whatsappReminders: FollowUpReminder[];
      whatsappConfig: WhatsAppAutomationConfig;
      whatsappChannelConfig: SchoolWhatsAppChannelConfig;
    };
  };
}

export type CloudSyncIntervalMinutes = 15 | 30 | 60 | 120 | 240 | 720 | 1440;

export interface SchoolCloudSyncPolicy {
  schoolId: string;
  enabled: boolean;
  intervalMinutes: CloudSyncIntervalMinutes;
  reconcileLocalFromCloud: boolean;
  autoLocalBackupDownload: boolean;
  autoBackupFormat: BackupExportFormat;
  autoBackupCsvDataset: BackupCsvDataset;
  includeLogsAndComms: boolean;
  lastSyncedAtIso: string;
  nextSyncAtIso: string;
  lastSyncStatus: 'idle' | 'success' | 'error';
  lastSyncSummary: string;
  updatedByEmail?: string;
  updatedAt?: string;
}

export interface SchoolCloudSyncLogEntry {
  id: string;
  schoolId: string;
  schoolName: string;
  trigger: 'manual' | 'interval';
  status: 'success' | 'error';
  intervalMinutes: CloudSyncIntervalMinutes;
  classroomsCount: number;
  studentsCount: number;
  recurringTasksCount: number;
  localCacheRefreshed: boolean;
  autoBackupFileName?: string;
  durationMs: number;
  summary: string;
  triggeredByEmail: string;
  createdAtIso: string;
}

export type TeacherCalendarReminderType = 'attendance_clock' | 'term_end';

export type TeacherReminderChannel = 'email' | 'push' | 'email_and_push';

export type TeacherReminderAudience = 'all_professors' | 'all_operators' | 'selected';

export type TeacherReminderClockScheduleMode = 'school_days_only' | 'weekdays_custom';

export interface TeacherCalendarReminderRule {
  id: string;
  title: string;
  type: TeacherCalendarReminderType;
  channel: TeacherReminderChannel;
  audience: TeacherReminderAudience;
  selectedOperatorIds: string[];
  enabled: boolean;
  triggerTime: string; // HH:MM
  clockScheduleMode: TeacherReminderClockScheduleMode;
  customWeekdays: number[]; // 0..6
  daysBeforeTermEnd: number; // 0..30
  subject: string;
  messageBody: string;
  lastTriggeredKey?: string;
  lastTriggeredAtIso?: string;
}

export interface TeacherCalendarReminderDispatchLog {
  id: string;
  ruleId: string;
  ruleTitle: string;
  type: TeacherCalendarReminderType;
  channel: TeacherReminderChannel;
  triggerSource: 'scheduled' | 'manual';
  targetDateKey: string;
  recipientsCount: number;
  recipientEmailsPreview: string;
  status: 'sent' | 'partial' | 'error';
  statusDetail: string;
  dispatchedByEmail: string;
  dispatchedAtIso: string;
}

export interface EmailDispatchTimeWindow {
  id: string;
  label: string;
  enabled: boolean;
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  daysOfWeek: number[]; // 0..6
  ruleTypes: TeacherCalendarReminderType[];
}

export interface SchoolEmailDispatchPolicy {
  enforceTimeWindows: boolean;
  respectSchoolHolidays: boolean;
  timezone: string;
  senderDisplayName?: string;
  smtpReplyTo?: string;
  windows: EmailDispatchTimeWindow[];
}

export interface SchoolCalendarRemindersConfig {
  schoolId: string;
  enabled: boolean;
  rules: TeacherCalendarReminderRule[];
  recentDispatches: TeacherCalendarReminderDispatchLog[];
  emailDispatchPolicy?: SchoolEmailDispatchPolicy;
  updatedByEmail?: string;
  updatedAt?: string;
}

export type RemunerationTemplateCategory =
  | 'fechamento_mensal'
  | 'regencia_hora_aula'
  | 'substituicao_aula'
  | 'fechamento_bimestral'
  | 'bonificacao_assiduidade'
  | 'aviso_ponto_folha';

export interface RemunerationEmailTemplate {
  id: string;
  name: string;
  category: RemunerationTemplateCategory;
  enabled: boolean;
  isDefault?: boolean;
  subjectTemplate: string;
  bodyTemplate: string;
  updatedByEmail?: string;
  updatedAtIso?: string;
}

export interface SchoolRemunerationTemplatesConfig {
  schoolId: string;
  autoDispatchEnabled: boolean;
  templates: RemunerationEmailTemplate[];
  updatedByEmail?: string;
  updatedAt?: string;
}

