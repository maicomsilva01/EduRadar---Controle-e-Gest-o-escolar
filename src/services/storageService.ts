import {
  Student,
  Classroom,
  BuscaAtivaCase,
  AttendanceRecord,
  AttendanceSessionDoc,
  NetworkSchool,
  KanbanColumnId,
  ContactAttempt,
  HomeVisit,
  WhatsAppDispatchLog,
  SchoolCalendarConfig,
  SchoolCalendarDateEvaluation,
  SchoolCalendarSummary,
  SchoolHoliday,
  SchoolAttendancePolicy,
  SchoolReportBranding,
  FicaiFooterConfig,
  BuscaRecurringTask,
  BuscaRecurringExecutionOutcome,
  BuscaRecurringExecutionLog,
  SchoolCalendarRemindersConfig,
  TeacherCalendarReminderRule,
  TeacherCalendarReminderDispatchLog,
  EmailDispatchTimeWindow,
  SchoolEmailDispatchPolicy,
  RemunerationEmailTemplate,
  RemunerationTemplateCategory,
  SchoolRemunerationTemplatesConfig,
} from '../types';
import { PushNotificationService } from './pushNotificationService';
import { WhatsappAutomationService } from './whatsappAutomationService';
import { SchoolRosterSyncService } from './schoolRosterSyncService';

export const DEFAULT_MIN_ATTENDANCE_RATE = 80;

export function clampAttendanceThreshold(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return DEFAULT_MIN_ATTENDANCE_RATE;
  return Number(Math.min(95, Math.max(50, num)).toFixed(1));
}

const KEYS = {
  STUDENTS: 'eduradar_students_v1',
  CLASSROOMS: 'eduradar_classrooms_v1',
  BUSCA_CASES: 'eduradar_busca_cases_v1',
  ATTENDANCE_LOGS: 'eduradar_attendance_logs_v1',
  ATTENDANCE_BASELINES: 'eduradar_attendance_baselines_v1',
  CALENDAR: 'eduradar_calendar_v1',
  CALENDAR_REMINDERS: 'eduradar_calendar_reminders_v1',
  REMUNERATION_TEMPLATES: 'eduradar_remuneration_templates_v1',
  ATTENDANCE_POLICY: 'eduradar_attendance_policy_v1',
  REPORT_BRANDING: 'eduradar_report_branding_v1',
  FICAI_FOOTER_CONFIG: 'eduradar_ficai_footer_v1',
  ROSTER_CUSTOMIZED: 'eduradar_roster_customized_v1',
  BUSCA_RECURRING_TASKS: 'eduradar_busca_recurring_tasks_v1',
  OFFLINE_QUEUE: 'eduradar_offline_queue_v1',
  OFFLINE_MODE: 'eduradar_offline_mode_v1',
  NETWORK_SCHOOLS: 'eduradar_network_schools_v1',
  NOTIFICATIONS: 'eduradar_notifications_v1',
};

function addDaysToDateIso(baseDate: Date, days: number): string {
  const dt = new Date(baseDate.getTime());
  dt.setDate(dt.getDate() + days);
  dt.setHours(9, 0, 0, 0);
  return dt.toISOString();
}

function ymdToDueIso(ymd: string): string {
  const parsed = parseDateYmd(ymd);
  if (!parsed) return addDaysToDateIso(new Date(), 7);
  parsed.setHours(9, 0, 0, 0);
  return parsed.toISOString();
}

function sortBuscaRecurringTasks(list: BuscaRecurringTask[]): BuscaRecurringTask[] {
  const statusRank: Record<BuscaRecurringTask['status'], number> = {
    active: 0,
    paused: 1,
    completed: 2,
    cancelled: 3,
  };
  return [...list].sort((a, b) => {
    const rankDiff = statusRank[a.status] - statusRank[b.status];
    if (rankDiff !== 0) return rankDiff;
    if (a.status === 'active' || a.status === 'paused') {
      return new Date(a.nextDueAtIso).getTime() - new Date(b.nextDueAtIso).getTime();
    }
    return new Date(b.updatedAtIso).getTime() - new Date(a.updatedAtIso).getTime();
  });
}

interface StudentBaselineStats {
  totalAbsences: number;
  totalDays: number;
  monthlyAbsences: number;
  consecutiveAbsences: number;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatDateYmd(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function parseDateYmd(ymd: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(y, m - 1, d, 12, 0, 0, 0);
  if (Number.isNaN(dt.getTime()) || dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) {
    return null;
  }
  return dt;
}

function addDaysYmd(ymd: string, deltaDays: number): string {
  const dt = parseDateYmd(ymd);
  if (!dt) return ymd;
  dt.setDate(dt.getDate() + deltaDays);
  return formatDateYmd(dt);
}

function computeEasterSundayYmd(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

export function getDefaultBrazilianHolidays(year: number): SchoolHoliday[] {
  const easter = computeEasterSundayYmd(year);
  const carnavalTue = addDaysYmd(easter, -47);
  const goodFriday = addDaysYmd(easter, -2);
  const corpusChristi = addDaysYmd(easter, 60);

  const list: Omit<SchoolHoliday, 'id'>[] = [
    { date: `${year}-01-01`, name: 'Confraternização Universal', type: 'national' },
    { date: carnavalTue, name: 'Carnaval', type: 'national' },
    { date: goodFriday, name: 'Sexta-feira Santa (Paixão de Cristo)', type: 'national' },
    { date: `${year}-04-21`, name: 'Tiradentes', type: 'national' },
    { date: `${year}-05-01`, name: 'Dia Mundial do Trabalho', type: 'national' },
    { date: corpusChristi, name: 'Corpus Christi', type: 'national' },
    { date: `${year}-09-07`, name: 'Independência do Brasil', type: 'national' },
    { date: `${year}-10-12`, name: 'Nossa Senhora Aparecida', type: 'national' },
    { date: `${year}-11-02`, name: 'Finados', type: 'national' },
    { date: `${year}-11-15`, name: 'Proclamação da República', type: 'national' },
    { date: `${year}-11-20`, name: 'Dia da Consciência Negra', type: 'national' },
    { date: `${year}-12-25`, name: 'Natal', type: 'national' },
  ];

  return list
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((h, idx) => ({
      ...h,
      id: `hol-${year}-${idx + 1}`,
    }));
}

export function createDefaultSchoolCalendar(
  academicYear = new Date().getFullYear(),
  schoolId = ''
): SchoolCalendarConfig {
  return {
    schoolId,
    academicYear,
    semesters: [
      {
        id: 'sem-1',
        name: '1º Semestre Letivo',
        startDate: `${academicYear}-02-02`,
        endDate: `${academicYear}-07-03`,
      },
      {
        id: 'sem-2',
        name: '2º Semestre Letivo',
        startDate: `${academicYear}-07-27`,
        endDate: `${academicYear}-12-18`,
      },
    ],
    weeklySchoolDays: [1, 2, 3, 4, 5],
    extraSchoolDays: [],
    holidays: getDefaultBrazilianHolidays(academicYear),
  };
}

function normalizeCalendarConfig(
  raw: Partial<SchoolCalendarConfig> | null | undefined,
  schoolIdFallback: string
): SchoolCalendarConfig {
  const year =
    typeof raw?.academicYear === 'number' && raw.academicYear >= 2020 && raw.academicYear <= 2040
      ? Math.round(raw.academicYear)
      : new Date().getFullYear();
  const base = createDefaultSchoolCalendar(year, raw?.schoolId || schoolIdFallback);
  return {
    schoolId: raw?.schoolId || schoolIdFallback,
    academicYear: year,
    semesters:
      Array.isArray(raw?.semesters) && raw.semesters.length > 0
        ? raw.semesters.filter((s) => s && s.startDate && s.endDate)
        : base.semesters,
    weeklySchoolDays:
      Array.isArray(raw?.weeklySchoolDays) && raw.weeklySchoolDays.length > 0
        ? Array.from(new Set(raw.weeklySchoolDays.filter((d) => d >= 0 && d <= 6))).sort((a, b) => a - b)
        : base.weeklySchoolDays,
    extraSchoolDays: Array.isArray(raw?.extraSchoolDays)
      ? Array.from(new Set(raw.extraSchoolDays.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))).sort()
      : [],
    holidays: Array.isArray(raw?.holidays)
      ? raw.holidays
          .filter((h) => h && /^\d{4}-\d{2}-\d{2}$/.test(h.date) && h.name)
          .sort((a, b) => a.date.localeCompare(b.date))
      : base.holidays,
    updatedByEmail: raw?.updatedByEmail,
    updatedAt: raw?.updatedAt,
  };
}

export function createDefaultEmailDispatchPolicy(): SchoolEmailDispatchPolicy {
  return {
    enforceTimeWindows: true,
    respectSchoolHolidays: true,
    timezone: 'America/Sao_Paulo',
    windows: [
      {
        id: 'win-matutino',
        label: 'Turno Matutino — Ponto e Chamada',
        enabled: true,
        startTime: '07:00',
        endTime: '08:30',
        daysOfWeek: [1, 2, 3, 4, 5],
        ruleTypes: ['attendance_clock', 'term_end'],
      },
      {
        id: 'win-vespertino',
        label: 'Turno Vespertino — Ponto e Chamada',
        enabled: true,
        startTime: '13:00',
        endTime: '14:30',
        daysOfWeek: [1, 2, 3, 4, 5],
        ruleTypes: ['attendance_clock', 'term_end'],
      },
      {
        id: 'win-fechamento',
        label: 'Fechamento de Bimestres — Fim de Expediente',
        enabled: false,
        startTime: '17:30',
        endTime: '19:00',
        daysOfWeek: [1, 2, 3, 4, 5],
        ruleTypes: ['term_end'],
      },
    ],
  };
}

export function normalizeEmailDispatchPolicy(
  raw: Partial<SchoolEmailDispatchPolicy> | null | undefined
): SchoolEmailDispatchPolicy {
  const defaults = createDefaultEmailDispatchPolicy();
  const hasExplicitWindows = Array.isArray(raw?.windows);
  const normalizedWindows: EmailDispatchTimeWindow[] = hasExplicitWindows
    ? (raw!.windows as EmailDispatchTimeWindow[])
        .filter((w): w is EmailDispatchTimeWindow => Boolean(w && typeof w === 'object'))
        .slice(0, 12)
        .map((w, idx) => {
          const startTime = /^\d{2}:\d{2}$/.test(String(w.startTime || ''))
            ? String(w.startTime)
            : '07:00';
          const rawEndTime = /^\d{2}:\d{2}$/.test(String(w.endTime || ''))
            ? String(w.endTime)
            : '08:30';
          const endTime = rawEndTime > startTime ? rawEndTime : startTime;
          const validDays =
            Array.isArray(w.daysOfWeek) && w.daysOfWeek.length > 0
              ? Array.from(
                  new Set(
                    w.daysOfWeek
                      .map(Number)
                      .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
                  )
                ).sort((a, b) => a - b)
              : [1, 2, 3, 4, 5];
          const validTypes = Array.isArray(w.ruleTypes)
            ? Array.from(
                new Set(
                  w.ruleTypes.filter(
                    (t): t is 'attendance_clock' | 'term_end' =>
                      t === 'attendance_clock' || t === 'term_end'
                  )
                )
              )
            : (['attendance_clock', 'term_end'] as ('attendance_clock' | 'term_end')[]);
          return {
            id: String(w.id || `win-${idx + 1}`).slice(0, 64),
            label: String(w.label || `Faixa ${idx + 1}`).trim().slice(0, 100) || `Faixa ${idx + 1}`,
            enabled: w.enabled !== false,
            startTime,
            endTime,
            daysOfWeek: validDays.length > 0 ? validDays : [1, 2, 3, 4, 5],
            ruleTypes: validTypes.length > 0 ? validTypes : ['attendance_clock', 'term_end'],
          };
        })
    : defaults.windows;

  const senderDisplayName =
    typeof raw?.senderDisplayName === 'string' && raw.senderDisplayName.trim()
      ? raw.senderDisplayName.trim().slice(0, 120)
      : undefined;
  const smtpReplyTo =
    typeof raw?.smtpReplyTo === 'string' && raw.smtpReplyTo.trim()
      ? raw.smtpReplyTo.trim().toLowerCase().slice(0, 160)
      : undefined;

  return {
    enforceTimeWindows: raw?.enforceTimeWindows !== false,
    respectSchoolHolidays: raw?.respectSchoolHolidays !== false,
    timezone:
      typeof raw?.timezone === 'string' && raw.timezone.trim().length >= 3
        ? raw.timezone.trim().slice(0, 64)
        : defaults.timezone,
    ...(senderDisplayName ? { senderDisplayName } : {}),
    ...(smtpReplyTo ? { smtpReplyTo } : {}),
    windows: normalizedWindows,
  };
}

export function createDefaultCalendarRemindersConfig(
  schoolId = ''
): SchoolCalendarRemindersConfig {
  return {
    schoolId,
    enabled: true,
    rules: [],
    recentDispatches: [],
    emailDispatchPolicy: createDefaultEmailDispatchPolicy(),
  };
}

export function normalizeCalendarRemindersConfig(
  raw: Partial<SchoolCalendarRemindersConfig> | null | undefined,
  schoolIdFallback: string
): SchoolCalendarRemindersConfig {
  const validRules: TeacherCalendarReminderRule[] = Array.isArray(raw?.rules)
    ? raw.rules
        .filter((r): r is TeacherCalendarReminderRule => Boolean(r && typeof r === 'object'))
        .slice(0, 20)
        .map((r, idx) => ({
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
                  new Set(r.customWeekdays.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))
                ).sort((a, b) => a - b)
              : [1, 2, 3, 4, 5],
          daysBeforeTermEnd: Math.min(
            30,
            Math.max(0, Math.round(Number(r.daysBeforeTermEnd ?? 3) || 0))
          ),
          subject: String(r.subject || '').trim().slice(0, 180),
          messageBody: String(r.messageBody || '').trim().slice(0, 2000),
          ...(typeof r.lastTriggeredKey === 'string' && r.lastTriggeredKey
            ? { lastTriggeredKey: r.lastTriggeredKey.slice(0, 64) }
            : {}),
          ...(typeof r.lastTriggeredAtIso === 'string' && r.lastTriggeredAtIso
            ? { lastTriggeredAtIso: r.lastTriggeredAtIso.slice(0, 40) }
            : {}),
        }))
    : [];

  const validDispatches: TeacherCalendarReminderDispatchLog[] = Array.isArray(
    raw?.recentDispatches
  )
    ? raw.recentDispatches
        .filter((d): d is TeacherCalendarReminderDispatchLog => Boolean(d && typeof d === 'object'))
        .slice(0, 30)
        .map((d, idx) => ({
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
        }))
    : [];

  return {
    schoolId: String(raw?.schoolId || schoolIdFallback || ''),
    enabled: raw?.enabled !== false,
    rules: validRules,
    recentDispatches: validDispatches,
    emailDispatchPolicy: normalizeEmailDispatchPolicy(raw?.emailDispatchPolicy),
    updatedByEmail: typeof raw?.updatedByEmail === 'string' ? raw.updatedByEmail : undefined,
    updatedAt: typeof raw?.updatedAt === 'string' ? raw.updatedAt : undefined,
  };
}

const VALID_REMUNERATION_CATEGORIES: RemunerationTemplateCategory[] = [
  'fechamento_mensal',
  'regencia_hora_aula',
  'substituicao_aula',
  'fechamento_bimestral',
  'bonificacao_assiduidade',
  'aviso_ponto_folha',
];

export function createDefaultRemunerationTemplatesConfig(
  schoolId = ''
): SchoolRemunerationTemplatesConfig {
  return {
    schoolId,
    autoDispatchEnabled: true,
    templates: [
      {
        id: 'rem-tpl-fechamento-mensal',
        name: 'Consolidado Mensal de Remuneração Pedagógica',
        category: 'fechamento_mensal',
        enabled: true,
        isDefault: true,
        subjectTemplate:
          '[Remuneração Pedagógica] Fechamento {{periodo_letivo}} — {{professor_nome}} ({{escola_nome}})',
        bodyTemplate:
          'Prezado(a) Prof. {{professor_nome}},\n\nEncaminhamos o extrato automático de remuneração pedagógica referente ao {{periodo_letivo}} na unidade {{escola_nome}}.\n\n• Turma de referência: {{turma_nome}}\n• Aulas ministradas e validadas no diário: {{aulas_ministradas}}\n• Valor estimado de remuneração pedagógica: {{valor_estimado}}\n• Data de consolidação: {{data_referencia}}\n\nCaso identifique divergência no registro de frequência ou aulas dadas, procure {{coordenador_nome}} antes do fechamento da folha.\n\nAtenciosamente,\nDireção e Coordenação Pedagógica · {{escola_nome}}',
      },
      {
        id: 'rem-tpl-substituicao',
        name: 'Comprovante de Substituição de Aula Extra',
        category: 'substituicao_aula',
        enabled: true,
        isDefault: true,
        subjectTemplate:
          'Registro de Substituição ({{turma_nome}}) — {{professor_nome}} | {{periodo_letivo}}',
        bodyTemplate:
          'Olá, Prof. {{professor_nome}},\n\nConfirmamos o lançamento de aula(s) de substituição na turma {{turma_nome}} durante o {{periodo_letivo}} ({{data_referencia}}).\n\nResumo computado para pagamento adicional:\n- Quantidade de aulas lançadas: {{aulas_ministradas}}\n- Adicional pedagógico estimado: {{valor_estimado}}\n- Responsável pela validação: {{coordenador_nome}}\n\nEste registro integra automaticamente o demonstrativo mensal de {{escola_nome}}.',
      },
      {
        id: 'rem-tpl-bimestral',
        name: 'Fechamento Bimestral e Gratificação por Assiduidade',
        category: 'fechamento_bimestral',
        enabled: false,
        isDefault: true,
        subjectTemplate:
          'Fechamento Pedagógico e Bônus ({{periodo_letivo}}) — {{escola_nome}}',
        bodyTemplate:
          'Prezado(a) {{professor_nome}},\n\nO fechamento do {{periodo_letivo}} para a turma {{turma_nome}} foi concluído em {{data_referencia}}.\n\nCom base nas {{aulas_ministradas}} aulas ministradas e na entrega regular dos diários de frequência, o valor total apurado para o período é de {{valor_estimado}}.\n\nDúvidas administrativas podem ser alinhadas diretamente com {{coordenador_nome}}.\n\n{{escola_nome}}',
      },
    ],
  };
}

export function normalizeRemunerationTemplatesConfig(
  raw: Partial<SchoolRemunerationTemplatesConfig> | null | undefined,
  schoolIdFallback: string
): SchoolRemunerationTemplatesConfig {
  const defaults = createDefaultRemunerationTemplatesConfig(schoolIdFallback);
  const hasExplicitList = Array.isArray(raw?.templates);

  const normalizedTemplates: RemunerationEmailTemplate[] = hasExplicitList
    ? (raw!.templates as RemunerationEmailTemplate[])
        .filter((t): t is RemunerationEmailTemplate => Boolean(t && typeof t === 'object'))
        .slice(0, 20)
        .map((t, idx) => {
          const category = VALID_REMUNERATION_CATEGORIES.includes(
            t.category as RemunerationTemplateCategory
          )
            ? (t.category as RemunerationTemplateCategory)
            : 'fechamento_mensal';
          return {
            id: String(t.id || `rem-tpl-${idx + 1}`).slice(0, 64),
            name:
              String(t.name || `Template de Remuneração ${idx + 1}`)
                .trim()
                .slice(0, 120) || `Template de Remuneração ${idx + 1}`,
            category,
            enabled: t.enabled !== false,
            isDefault: Boolean(t.isDefault),
            subjectTemplate:
              String(t.subjectTemplate || '')
                .trim()
                .slice(0, 220) ||
              'Remuneração Pedagógica ({{periodo_letivo}}) — {{professor_nome}}',
            bodyTemplate:
              String(t.bodyTemplate || '')
                .trim()
                .slice(0, 4000) ||
              'Prezado(a) {{professor_nome}}, segue o informativo referente à turma {{turma_nome}} no período {{periodo_letivo}}.',
            ...(typeof t.updatedByEmail === 'string' && t.updatedByEmail
              ? { updatedByEmail: t.updatedByEmail.slice(0, 160) }
              : {}),
            ...(typeof t.updatedAtIso === 'string' && t.updatedAtIso
              ? { updatedAtIso: t.updatedAtIso.slice(0, 40) }
              : {}),
          };
        })
    : defaults.templates;

  return {
    schoolId: String(raw?.schoolId || schoolIdFallback || ''),
    autoDispatchEnabled: raw?.autoDispatchEnabled !== false,
    templates: normalizedTemplates,
    updatedByEmail: typeof raw?.updatedByEmail === 'string' ? raw.updatedByEmail : undefined,
    updatedAt: typeof raw?.updatedAt === 'string' ? raw.updatedAt : undefined,
  };
}

type Listener = () => void;
const listeners: Set<Listener> = new Set();

function notifyListeners() {
  listeners.forEach((fn) => fn());
}

export function subscribeToStore(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

let activeSchoolId: string | null = null;
let rawRemoteSchoolId: string | null = null;
function scopedKey(base: string): string {
  return activeSchoolId ? `${base}__${activeSchoolId}` : `${base}__unauth`;
}

let legacyCleanupDone = false;
function clearLegacyUnscopedStorageKeys(): void {
  if (legacyCleanupDone) return;
  legacyCleanupDone = true;
  try {
    const legacyBaseKeys = [
      ...Object.values(KEYS),
      'eduradar_whatsapp_logs_v1',
      'eduradar_whatsapp_templates_v1',
      'eduradar_whatsapp_reminders_v1',
      'eduradar_whatsapp_channel_v1',
      'eduradar_notifications_v1',
    ];
    legacyBaseKeys.forEach((k) => {
      localStorage.removeItem(k);
    });
  } catch {
    // Ignore storage cleanup errors
  }
}

// Helpers
function getItem<T>(key: string, defaultValue: T): T {
  try {
    const raw = localStorage.getItem(scopedKey(key));
    return raw ? JSON.parse(raw) : defaultValue;
  } catch {
    return defaultValue;
  }
}

function setItem<T>(key: string, value: T): void {
  try {
    localStorage.setItem(scopedKey(key), JSON.stringify(value));
  } catch (e) {
    console.error('Storage error', e);
  }
}

const WEEKDAY_NAMES_PT = [
  'Domingo',
  'Segunda-feira',
  'Terça-feira',
  'Quarta-feira',
  'Quinta-feira',
  'Sexta-feira',
  'Sábado',
];

export const StorageService = {
  setActiveSchool(schoolId: string | null, schoolName?: string): void {
    clearLegacyUnscopedStorageKeys();
    rawRemoteSchoolId = schoolId && schoolId !== 'legacy-lock' ? schoolId : null;
    activeSchoolId = schoolId ? schoolId.replace(/[^a-zA-Z0-9_-]/g, '_') : null;
    PushNotificationService.setActiveSchool(activeSchoolId);
    WhatsappAutomationService.setActiveSchool(activeSchoolId, schoolName);
    notifyListeners();
  },

  getActiveSchoolId(): string | null {
    return activeSchoolId;
  },

  isRosterCustomized(): boolean {
    if (!activeSchoolId) return true;
    if (activeSchoolId !== 'legacy-lock') return true;
    return getItem<boolean>(KEYS.ROSTER_CUSTOMIZED, true);
  },

  getSchoolCalendar(): SchoolCalendarConfig {
    const stored = getItem<Partial<SchoolCalendarConfig> | null>(KEYS.CALENDAR, null);
    return normalizeCalendarConfig(stored, activeSchoolId || '');
  },

  getSchoolCalendarReminders(schoolIdOverride?: string): SchoolCalendarRemindersConfig {
    const stored = getItem<Partial<SchoolCalendarRemindersConfig> | null>(
      KEYS.CALENDAR_REMINDERS,
      null
    );
    return normalizeCalendarRemindersConfig(
      stored,
      schoolIdOverride || activeSchoolId || ''
    );
  },

  setSchoolCalendarRemindersFromRemote(
    config: SchoolCalendarRemindersConfig
  ): SchoolCalendarRemindersConfig {
    const normalized = normalizeCalendarRemindersConfig(
      config,
      activeSchoolId || config.schoolId || ''
    );
    setItem(KEYS.CALENDAR_REMINDERS, normalized);
    notifyListeners();
    return normalized;
  },

  saveSchoolCalendarReminders(
    config: SchoolCalendarRemindersConfig
  ): SchoolCalendarRemindersConfig {
    const normalized = normalizeCalendarRemindersConfig(
      config,
      activeSchoolId || config.schoolId || ''
    );
    setItem(KEYS.CALENDAR_REMINDERS, normalized);
    notifyListeners();
    return normalized;
  },

  getSchoolRemunerationTemplates(schoolIdOverride?: string): SchoolRemunerationTemplatesConfig {
    const stored = getItem<Partial<SchoolRemunerationTemplatesConfig> | null>(
      KEYS.REMUNERATION_TEMPLATES,
      null
    );
    return normalizeRemunerationTemplatesConfig(
      stored,
      schoolIdOverride || activeSchoolId || ''
    );
  },

  setSchoolRemunerationTemplatesFromRemote(
    config: SchoolRemunerationTemplatesConfig
  ): SchoolRemunerationTemplatesConfig {
    const normalized = normalizeRemunerationTemplatesConfig(
      config,
      activeSchoolId || config.schoolId || ''
    );
    setItem(KEYS.REMUNERATION_TEMPLATES, normalized);
    notifyListeners();
    return normalized;
  },

  saveSchoolRemunerationTemplates(
    config: SchoolRemunerationTemplatesConfig
  ): SchoolRemunerationTemplatesConfig {
    const normalized = normalizeRemunerationTemplatesConfig(
      config,
      activeSchoolId || config.schoolId || ''
    );
    setItem(KEYS.REMUNERATION_TEMPLATES, normalized);
    notifyListeners();
    return normalized;
  },

  setSchoolCalendarFromRemote(config: SchoolCalendarConfig): {
    calendar: SchoolCalendarConfig;
    summary: SchoolCalendarSummary;
  } {
    const normalized = normalizeCalendarConfig(config, activeSchoolId || config.schoolId || '');
    setItem(KEYS.CALENDAR, normalized);
    const recalc = this.recalculateAllStudentsAttendance(normalized);
    this.reconcileBuscaCasesForRoster(this.getStudents());
    notifyListeners();
    return recalc;
  },

  getAttendancePolicy(): SchoolAttendancePolicy {
    const stored = getItem<Partial<SchoolAttendancePolicy> | null>(KEYS.ATTENDANCE_POLICY, null);
    return {
      schoolId: stored?.schoolId || activeSchoolId || '',
      minAttendanceRate:
        stored && stored.minAttendanceRate !== undefined
          ? clampAttendanceThreshold(stored.minAttendanceRate)
          : DEFAULT_MIN_ATTENDANCE_RATE,
      updatedByEmail: stored?.updatedByEmail,
      updatedAt: stored?.updatedAt,
    };
  },

  getAttendanceThresholds(customMinRate?: number): {
    minAttendanceRate: number;
    orangeThresholdRate: number;
    maxAbsencePercentBeforeRed: number;
    maxAbsencePercentBeforeOrange: number;
  } {
    const minRate =
      customMinRate !== undefined
        ? clampAttendanceThreshold(customMinRate)
        : this.getAttendancePolicy().minAttendanceRate;
    const orangeThresholdRate = Number(Math.min(99, minRate + 5).toFixed(1));
    return {
      minAttendanceRate: minRate,
      orangeThresholdRate,
      maxAbsencePercentBeforeRed: Number((100 - minRate).toFixed(1)),
      maxAbsencePercentBeforeOrange: Number((100 - orangeThresholdRate).toFixed(1)),
    };
  },

  previewAlertDistribution(customMinRate: number): {
    green: number;
    yellow: number;
    orange: number;
    red: number;
    total: number;
  } {
    const { minAttendanceRate, orangeThresholdRate } = this.getAttendanceThresholds(customMinRate);
    const summary = this.computeCalendarSummary();
    const totalYearDays = Math.max(1, summary.totalSchoolDays || 200);
    const redAbsThreshold = Math.max(
      4,
      Math.round(totalYearDays * ((100 - minAttendanceRate) / 100) * 0.5)
    );
    const orangeAbsThreshold = Math.max(
      3,
      Math.round(totalYearDays * ((100 - orangeThresholdRate) / 100) * 0.5)
    );

    const students = this.getStudents();
    let green = 0;
    let yellow = 0;
    let orange = 0;
    let red = 0;

    students.forEach((std) => {
      if (std.attendanceRate < minAttendanceRate || std.totalAbsences >= redAbsThreshold) {
        red += 1;
      } else if (
        std.attendanceRate < orangeThresholdRate ||
        std.totalAbsences >= orangeAbsThreshold
      ) {
        orange += 1;
      } else if (std.consecutiveAbsences >= 3 || std.monthlyAbsences >= 5) {
        yellow += 1;
      } else {
        green += 1;
      }
    });

    return { green, yellow, orange, red, total: students.length };
  },

  setAttendancePolicy(
    minAttendanceRate: number,
    schoolId?: string,
    updatedByEmail?: string
  ): {
    policy: SchoolAttendancePolicy;
    criticalCount: number;
  } {
    const policy: SchoolAttendancePolicy = {
      schoolId: schoolId || activeSchoolId || '',
      minAttendanceRate: clampAttendanceThreshold(minAttendanceRate),
      updatedByEmail,
      updatedAt: new Date().toISOString(),
    };
    setItem(KEYS.ATTENDANCE_POLICY, policy);
    this.recalculateAllStudentsAttendance();
    const updatedStudents = this.getStudents();
    this.reconcileBuscaCasesForRoster(updatedStudents);
    notifyListeners();
    return {
      policy,
      criticalCount: updatedStudents.filter((s) => s.alertLevel === 'red').length,
    };
  },

  setAttendancePolicyFromRemote(remote: SchoolAttendancePolicy): void {
    const sanitizedRemote = (remote.schoolId || '').replace(/[^a-zA-Z0-9_-]/g, '_');
    if (activeSchoolId && sanitizedRemote && sanitizedRemote !== activeSchoolId) return;

    const current = this.getAttendancePolicy();
    const nextRate = clampAttendanceThreshold(remote.minAttendanceRate);
    const normalized: SchoolAttendancePolicy = {
      schoolId: remote.schoolId || activeSchoolId || '',
      minAttendanceRate: nextRate,
      updatedByEmail: remote.updatedByEmail,
      updatedAt: remote.updatedAt,
    };
    setItem(KEYS.ATTENDANCE_POLICY, normalized);
    if (current.minAttendanceRate !== nextRate) {
      this.recalculateAllStudentsAttendance();
      this.reconcileBuscaCasesForRoster(this.getStudents());
    }
    notifyListeners();
  },

  getReportBranding(fallbackSchoolName?: string): SchoolReportBranding {
    const stored = getItem<Partial<SchoolReportBranding> | null>(KEYS.REPORT_BRANDING, null);
    return {
      schoolId: stored?.schoolId || activeSchoolId || '',
      headerMode: stored?.headerMode === 'timbre_banner' ? 'timbre_banner' : 'logo_and_data',
      logoDataUrl: typeof stored?.logoDataUrl === 'string' ? stored.logoDataUrl : '',
      schoolName:
        typeof stored?.schoolName === 'string' && stored.schoolName.trim()
          ? stored.schoolName
          : fallbackSchoolName || '',
      maintainerOrg: typeof stored?.maintainerOrg === 'string' ? stored.maintainerOrg : '',
      cnpjOrInep: typeof stored?.cnpjOrInep === 'string' ? stored.cnpjOrInep : '',
      address: typeof stored?.address === 'string' ? stored.address : '',
      phone: typeof stored?.phone === 'string' ? stored.phone : '',
      contactEmail: typeof stored?.contactEmail === 'string' ? stored.contactEmail : '',
      directorName: typeof stored?.directorName === 'string' ? stored.directorName : '',
      viceDirectorName:
        typeof stored?.viceDirectorName === 'string' ? stored.viceDirectorName : '',
      coordinatorName:
        typeof stored?.coordinatorName === 'string' ? stored.coordinatorName : '',
      updatedByEmail: stored?.updatedByEmail,
      updatedAt: stored?.updatedAt,
    };
  },

  setReportBranding(
    branding: Omit<SchoolReportBranding, 'schoolId' | 'updatedAt'> & { schoolId?: string }
  ): SchoolReportBranding {
    const normalized: SchoolReportBranding = {
      schoolId: branding.schoolId || activeSchoolId || '',
      headerMode: branding.headerMode === 'timbre_banner' ? 'timbre_banner' : 'logo_and_data',
      logoDataUrl: (branding.logoDataUrl || '').slice(0, 350000),
      schoolName: (branding.schoolName || '').trim().slice(0, 140),
      maintainerOrg: (branding.maintainerOrg || '').trim().slice(0, 140),
      cnpjOrInep: (branding.cnpjOrInep || '').trim().slice(0, 40),
      address: (branding.address || '').trim().slice(0, 180),
      phone: (branding.phone || '').trim().slice(0, 32),
      contactEmail: (branding.contactEmail || '').trim().slice(0, 160),
      directorName: (branding.directorName || '').trim().slice(0, 120),
      viceDirectorName: (branding.viceDirectorName || '').trim().slice(0, 120),
      coordinatorName: (branding.coordinatorName || '').trim().slice(0, 120),
      updatedByEmail: branding.updatedByEmail,
      updatedAt: new Date().toISOString(),
    };
    setItem(KEYS.REPORT_BRANDING, normalized);
    notifyListeners();
    return normalized;
  },

  setReportBrandingFromRemote(remote: SchoolReportBranding): void {
    const sanitizedRemote = (remote.schoolId || '').replace(/[^a-zA-Z0-9_-]/g, '_');
    if (activeSchoolId && sanitizedRemote && sanitizedRemote !== activeSchoolId) return;
    setItem(KEYS.REPORT_BRANDING, {
      ...remote,
      schoolId: remote.schoolId || activeSchoolId || '',
    });
    notifyListeners();
  },

  getFicaiFooterConfig(): FicaiFooterConfig {
    const stored = getItem<Partial<FicaiFooterConfig> | null>(KEYS.FICAI_FOOTER_CONFIG, null);
    return {
      footerText:
        typeof stored?.footerText === 'string'
          ? stored.footerText
          : 'Instrumento oficial de comunicação intersetorial · Busca Ativa Escolar e Rede de Proteção à Infância e Juventude.',
      footerNote: typeof stored?.footerNote === 'string' ? stored.footerNote : '',
      alignment:
        stored?.alignment === 'left' || stored?.alignment === 'between'
          ? stored.alignment
          : 'center',
      showTimestamp: stored?.showTimestamp !== false,
      updatedAt: stored?.updatedAt,
    };
  },

  setFicaiFooterConfig(
    config: Omit<FicaiFooterConfig, 'updatedAt'>
  ): FicaiFooterConfig {
    const normalized: FicaiFooterConfig = {
      footerText: (config.footerText || '').trim().slice(0, 240),
      footerNote: (config.footerNote || '').trim().slice(0, 240),
      alignment:
        config.alignment === 'left' || config.alignment === 'between'
          ? config.alignment
          : 'center',
      showTimestamp: Boolean(config.showTimestamp),
      updatedAt: new Date().toISOString(),
    };
    setItem(KEYS.FICAI_FOOTER_CONFIG, normalized);
    notifyListeners();
    return normalized;
  },

  saveSchoolCalendar(config: SchoolCalendarConfig): {
    calendar: SchoolCalendarConfig;
    summary: SchoolCalendarSummary;
    averageAttendance: number;
    criticalCount: number;
    attentionCount: number;
  } {
    const normalized = normalizeCalendarConfig(config, activeSchoolId || config.schoolId || '');
    setItem(KEYS.CALENDAR, normalized);
    const recalc = this.recalculateAllStudentsAttendance(normalized);
    const students = this.getStudents();
    this.reconcileBuscaCasesForRoster(students);
    const averageAttendance =
      students.length > 0
        ? Number((students.reduce((acc, s) => acc + s.attendanceRate, 0) / students.length).toFixed(1))
        : 0;
    const criticalCount = students.filter((s) => s.alertLevel === 'red').length;
    const attentionCount = students.filter(
      (s) => s.alertLevel === 'orange' || s.alertLevel === 'yellow'
    ).length;
    notifyListeners();
    return {
      ...recalc,
      averageAttendance,
      criticalCount,
      attentionCount,
    };
  },

  evaluateCalendarDate(
    dateStr: string,
    calendarOverride?: SchoolCalendarConfig
  ): SchoolCalendarDateEvaluation {
    const cal = calendarOverride || this.getSchoolCalendar();
    const parsed = parseDateYmd(dateStr);
    if (!parsed) {
      return {
        date: dateStr,
        isSchoolDay: false,
        isExtraSchoolDay: false,
        isHoliday: false,
        inSemester: false,
        reason: 'Data inválida para o calendário escolar.',
      };
    }

    const matchingSemester = cal.semesters.find(
      (s) => s.startDate && s.endDate && dateStr >= s.startDate && dateStr <= s.endDate
    );
    const holiday = cal.holidays.find((h) => h.date === dateStr);
    const isExtra = cal.extraSchoolDays.includes(dateStr);
    const dayOfWeek = parsed.getDay();
    const isRegularWeekday = cal.weeklySchoolDays.includes(dayOfWeek);

    if (holiday) {
      return {
        date: dateStr,
        isSchoolDay: false,
        isExtraSchoolDay: isExtra,
        isHoliday: true,
        holidayName: holiday.name,
        holidayType: holiday.type,
        inSemester: Boolean(matchingSemester),
        semesterName: matchingSemester?.name,
        reason: `Dia não letivo: ${holiday.name}`,
      };
    }

    if (isExtra) {
      return {
        date: dateStr,
        isSchoolDay: true,
        isExtraSchoolDay: true,
        isHoliday: false,
        inSemester: Boolean(matchingSemester),
        semesterName: matchingSemester?.name,
        reason: matchingSemester
          ? `Dia letivo de reposição/extra (${matchingSemester.name}).`
          : 'Dia letivo extra marcado manualmente no calendário.',
      };
    }

    if (!matchingSemester) {
      return {
        date: dateStr,
        isSchoolDay: false,
        isExtraSchoolDay: false,
        isHoliday: false,
        inSemester: false,
        reason: 'Data fora dos períodos semestrais letivos cadastrados.',
      };
    }

    if (!isRegularWeekday) {
      return {
        date: dateStr,
        isSchoolDay: false,
        isExtraSchoolDay: false,
        isHoliday: false,
        inSemester: true,
        semesterName: matchingSemester.name,
        reason: `${WEEKDAY_NAMES_PT[dayOfWeek]} não está configurado como dia letivo semanal.`,
      };
    }

    return {
      date: dateStr,
      isSchoolDay: true,
      isExtraSchoolDay: false,
      isHoliday: false,
      inSemester: true,
      semesterName: matchingSemester.name,
      reason: `Dia letivo válido (${matchingSemester.name}).`,
    };
  },

  computeCalendarSummary(
    calendarOverride?: SchoolCalendarConfig,
    referenceDateStr?: string
  ): SchoolCalendarSummary {
    const cal = calendarOverride || this.getSchoolCalendar();
    const todayStr = referenceDateStr || formatDateYmd(new Date());
    const holidayDates = new Set(cal.holidays.map((h) => h.date));
    const extraDates = new Set(cal.extraSchoolDays);
    const weeklySet = new Set(cal.weeklySchoolDays);
    const countedYearDates = new Set<string>();
    let elapsedSchoolDays = 0;
    let holidaysOnSchoolDaysCount = 0;

    const semesterSummaries = cal.semesters.map((sem) => {
      const start = parseDateYmd(sem.startDate);
      const end = parseDateYmd(sem.endDate);
      if (!start || !end || start > end) {
        return {
          id: sem.id,
          name: sem.name,
          startDate: sem.startDate,
          endDate: sem.endDate,
          schoolDays: 0,
          holidaysCount: 0,
        };
      }

      let semSchoolDays = 0;
      let semHolidays = 0;
      const cursor = new Date(start.getTime());
      let guard = 0;

      while (cursor <= end && guard < 400) {
        guard += 1;
        const ymd = formatDateYmd(cursor);
        const dow = cursor.getDay();
        const isHoliday = holidayDates.has(ymd);
        const isScheduledDay = weeklySet.has(dow) || extraDates.has(ymd);

        if (isHoliday) {
          semHolidays += 1;
          if (weeklySet.has(dow)) {
            holidaysOnSchoolDaysCount += 1;
          }
        } else if (isScheduledDay) {
          semSchoolDays += 1;
          if (!countedYearDates.has(ymd)) {
            countedYearDates.add(ymd);
            if (ymd <= todayStr) {
              elapsedSchoolDays += 1;
            }
          }
        }

        cursor.setDate(cursor.getDate() + 1);
      }

      return {
        id: sem.id,
        name: sem.name,
        startDate: sem.startDate,
        endDate: sem.endDate,
        schoolDays: semSchoolDays,
        holidaysCount: semHolidays,
      };
    });

    // Include manual extraSchoolDays that fall outside semester ranges
    cal.extraSchoolDays.forEach((ymd) => {
      if (holidayDates.has(ymd) || countedYearDates.has(ymd)) return;
      if (!ymd.startsWith(`${cal.academicYear}-`)) return;
      countedYearDates.add(ymd);
      if (ymd <= todayStr) {
        elapsedSchoolDays += 1;
      }
    });

    const totalSchoolDays = countedYearDates.size;
    const remainingSchoolDays = Math.max(0, totalSchoolDays - elapsedSchoolDays);
    const maxAllowedAbsencesLdb = Math.floor(totalSchoolDays * 0.25);

    return {
      academicYear: cal.academicYear,
      totalSchoolDays,
      elapsedSchoolDays,
      remainingSchoolDays,
      holidaysCount: cal.holidays.length,
      holidaysOnSchoolDaysCount,
      extraSchoolDaysCount: cal.extraSchoolDays.length,
      meetsLdb200Days: totalSchoolDays >= 200,
      maxAllowedAbsencesLdb,
      semesterSummaries,
    };
  },

  getMonthSchoolDaysBreakdown(
    year: number,
    monthIndex0: number,
    calendarOverride?: SchoolCalendarConfig
  ): {
    schoolDays: number;
    elapsedSchoolDays: number;
    holidaysCount: number;
    extraDaysCount: number;
  } {
    const cal = calendarOverride || this.getSchoolCalendar();
    const daysInMonth = new Date(year, monthIndex0 + 1, 0, 12, 0, 0, 0).getDate();
    const todayStr = formatDateYmd(new Date());
    let schoolDays = 0;
    let elapsedSchoolDays = 0;
    let holidaysCount = 0;
    let extraDaysCount = 0;

    for (let d = 1; d <= daysInMonth; d += 1) {
      const ymd = `${year}-${pad2(monthIndex0 + 1)}-${pad2(d)}`;
      const ev = this.evaluateCalendarDate(ymd, cal);
      if (ev.isHoliday) holidaysCount += 1;
      if (ev.isExtraSchoolDay && !ev.isHoliday) extraDaysCount += 1;
      if (ev.isSchoolDay) {
        schoolDays += 1;
        if (ymd <= todayStr) {
          elapsedSchoolDays += 1;
        }
      }
    }

    return { schoolDays, elapsedSchoolDays, holidaysCount, extraDaysCount };
  },

  getAttendanceLogsCalendarImpact(calendarOverride?: SchoolCalendarConfig): {
    totalLogs: number;
    validLogsCount: number;
    excludedLogsCount: number;
    countsByDate: Record<string, number>;
    excludedDates: string[];
  } {
    const cal = calendarOverride || this.getSchoolCalendar();
    const logs = getItem<AttendanceRecord[]>(KEYS.ATTENDANCE_LOGS, []);
    const countsByDate: Record<string, number> = {};
    const excludedDatesSet = new Set<string>();
    let validLogsCount = 0;
    let excludedLogsCount = 0;

    logs.forEach((l) => {
      countsByDate[l.date] = (countsByDate[l.date] || 0) + 1;
      const ev = this.evaluateCalendarDate(l.date, cal);
      if (ev.isSchoolDay) {
        validLogsCount += 1;
      } else {
        excludedLogsCount += 1;
        excludedDatesSet.add(l.date);
      }
    });

    return {
      totalLogs: logs.length,
      validLogsCount,
      excludedLogsCount,
      countsByDate,
      excludedDates: Array.from(excludedDatesSet).sort(),
    };
  },

  computeOperationalMetrics(): {
    studentsCount: number;
    classroomsCount: number;
    criticalStudentsCount: number;
    activeBuscaCasesCount: number;
    averageAttendance: number;
  } {
    const students = this.getStudents();
    const classrooms = this.getClassrooms();
    const cases = this.getBuscaCases();
    const avg =
      students.length > 0
        ? Number(
            (
              students.reduce((acc, s) => acc + s.attendanceRate, 0) / students.length
            ).toFixed(1)
          )
        : 0;
    return {
      studentsCount: students.length,
      classroomsCount: classrooms.length,
      criticalStudentsCount: students.filter((s) => s.alertLevel === 'red').length,
      activeBuscaCasesCount: cases.filter((c) => c.columnId !== 'recovered').length,
      averageAttendance: avg,
    };
  },

  getStudents(): Student[] {
    if (!activeSchoolId) return [];
    return getItem<Student[]>(KEYS.STUDENTS, []);
  },

  getClassrooms(): Classroom[] {
    if (!activeSchoolId) return [];
    return getItem<Classroom[]>(KEYS.CLASSROOMS, []);
  },

  reconcileClassroomTotals(
    classrooms: Classroom[],
    students: Student[]
  ): Classroom[] {
    return classrooms.map((c) => {
      const enrolled = students.filter((s) => s.classId === c.id);
      if (enrolled.length === 0) {
        return { ...c, totalStudents: 0 };
      }
      const avg = Number(
        (
          enrolled.reduce((acc, s) => acc + s.attendanceRate, 0) /
          enrolled.length
        ).toFixed(1)
      );
      return {
        ...c,
        totalStudents: enrolled.length,
        currentAttendanceRate: avg,
      };
    });
  },

  reconcileBuscaCasesForRoster(students: Student[]): void {
    const existingCases = this.getBuscaCases();
    const studentMap = new Map(students.map((s) => [s.id, s]));
    const filteredCases = existingCases.filter((c) => studentMap.has(c.studentId));

    const today = new Date().toISOString().split('T')[0];
    students.forEach((std) => {
      if (std.alertLevel === 'red') {
        const already = filteredCases.find((c) => c.studentId === std.id);
        if (!already) {
          filteredCases.unshift({
            id: `case-${Date.now()}-${std.id}`,
            studentId: std.id,
            studentName: std.name,
            grade: std.grade,
            columnId: 'to_contact',
            openedAt: today,
            updatedAt: today,
            assignedTo: 'Assistente Social em Triagem',
            priority: 'critical',
            contactAttempts: [],
            homeVisits: [],
            notes: `Caso aberto automaticamente pelo Semáforo Vermelho (${std.attendanceRate}% de frequência).`,
          });
        }
      }
    });

    setItem(KEYS.BUSCA_CASES, filteredCases);
  },

  applyRemoteSchoolRoster(payload: {
    schoolId: string;
    classrooms: Classroom[];
    students: Student[];
    customized: boolean;
  }): void {
    const sanitizedRemote = payload.schoolId.replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!activeSchoolId || sanitizedRemote !== activeSchoolId) return;

    setItem(KEYS.ROSTER_CUSTOMIZED, true);
    const syncedClassrooms = this.reconcileClassroomTotals(payload.classrooms, payload.students);
    setItem(KEYS.CLASSROOMS, syncedClassrooms);
    setItem(KEYS.STUDENTS, payload.students);

    const baselines = getItem<Record<string, StudentBaselineStats>>(KEYS.ATTENDANCE_BASELINES, {});
    let baselinesChanged = false;
    payload.students.forEach((s) => {
      if (!baselines[s.id]) {
        baselines[s.id] = {
          totalAbsences: s.totalAbsences,
          totalDays: s.totalDays,
          monthlyAbsences: s.monthlyAbsences,
          consecutiveAbsences: s.consecutiveAbsences,
        };
        baselinesChanged = true;
      }
    });
    if (baselinesChanged) {
      setItem(KEYS.ATTENDANCE_BASELINES, baselines);
    }

    this.reconcileBuscaCasesForRoster(payload.students);
    notifyListeners();
  },

  upsertClassrooms(incoming: Classroom[]): {
    allClassrooms: Classroom[];
    savedClassrooms: Classroom[];
  } {
    setItem(KEYS.ROSTER_CUSTOMIZED, true);
    const current = [...this.getClassrooms()];
    const students = this.getStudents();
    const map = new Map(current.map((c) => [c.id, c]));
    incoming.forEach((c) => map.set(c.id, c));
    const merged = this.reconcileClassroomTotals(Array.from(map.values()), students);
    setItem(KEYS.CLASSROOMS, merged);
    const savedIds = new Set(incoming.map((c) => c.id));
    notifyListeners();
    return {
      allClassrooms: merged,
      savedClassrooms: merged.filter((c) => savedIds.has(c.id)),
    };
  },

  deleteClassroom(
    classId: string,
    deleteStudentsInClass = true
  ): {
    removedStudentIds: string[];
  } {
    setItem(KEYS.ROSTER_CUSTOMIZED, true);
    const currentClasses = this.getClassrooms().filter((c) => c.id !== classId);
    const currentStudents = this.getStudents();
    const removedStudentIds = deleteStudentsInClass
      ? currentStudents.filter((s) => s.classId === classId).map((s) => s.id)
      : [];
    const nextStudents = deleteStudentsInClass
      ? currentStudents.filter((s) => s.classId !== classId)
      : currentStudents;

    const syncedClasses = this.reconcileClassroomTotals(currentClasses, nextStudents);
    setItem(KEYS.CLASSROOMS, syncedClasses);
    setItem(KEYS.STUDENTS, nextStudents);
    this.reconcileBuscaCasesForRoster(nextStudents);
    notifyListeners();
    return { removedStudentIds };
  },

  upsertStudents(incoming: Student[]): {
    allStudents: Student[];
    updatedClassrooms: Classroom[];
    savedStudents: Student[];
  } {
    setItem(KEYS.ROSTER_CUSTOMIZED, true);
    const currentStudents = [...this.getStudents()];
    const map = new Map(currentStudents.map((s) => [s.id, s]));
    incoming.forEach((s) => map.set(s.id, s));

    const allStudents = Array.from(map.values());
    const classrooms = this.reconcileClassroomTotals(this.getClassrooms(), allStudents);

    const baselines = getItem<Record<string, StudentBaselineStats>>(KEYS.ATTENDANCE_BASELINES, {});
    incoming.forEach((s) => {
      baselines[s.id] = {
        totalAbsences: s.totalAbsences,
        totalDays: s.totalDays,
        monthlyAbsences: s.monthlyAbsences,
        consecutiveAbsences: s.consecutiveAbsences,
      };
    });
    setItem(KEYS.ATTENDANCE_BASELINES, baselines);
    setItem(KEYS.STUDENTS, allStudents);
    setItem(KEYS.CLASSROOMS, classrooms);
    this.reconcileBuscaCasesForRoster(allStudents);

    const savedIds = new Set(incoming.map((s) => s.id));
    notifyListeners();
    return {
      allStudents,
      updatedClassrooms: classrooms,
      savedStudents: allStudents.filter((s) => savedIds.has(s.id)),
    };
  },

  deleteStudent(studentId: string): { updatedClassrooms: Classroom[] } {
    setItem(KEYS.ROSTER_CUSTOMIZED, true);
    const nextStudents = this.getStudents().filter((s) => s.id !== studentId);
    const updatedClassrooms = this.reconcileClassroomTotals(this.getClassrooms(), nextStudents);
    setItem(KEYS.STUDENTS, nextStudents);
    setItem(KEYS.CLASSROOMS, updatedClassrooms);
    this.reconcileBuscaCasesForRoster(nextStudents);
    notifyListeners();
    return { updatedClassrooms };
  },

  clearDemoRoster(): void {
    setItem(KEYS.ROSTER_CUSTOMIZED, true);
    setItem(KEYS.CLASSROOMS, []);
    setItem(KEYS.STUDENTS, []);
    setItem(KEYS.BUSCA_CASES, []);
    setItem(KEYS.BUSCA_RECURRING_TASKS, []);
    setItem(KEYS.ATTENDANCE_LOGS, []);
    setItem(KEYS.ATTENDANCE_BASELINES, {});
    notifyListeners();
  },

  getBuscaCases(): BuscaAtivaCase[] {
    if (!activeSchoolId) return [];
    return getItem<BuscaAtivaCase[]>(KEYS.BUSCA_CASES, []);
  },

  getNetworkSchools(): NetworkSchool[] {
    if (!activeSchoolId) return [];
    return getItem<NetworkSchool[]>(KEYS.NETWORK_SCHOOLS, []);
  },

  getAttendanceLogs(): AttendanceRecord[] {
    if (!activeSchoolId) return [];
    return getItem<AttendanceRecord[]>(KEYS.ATTENDANCE_LOGS, []);
  },

  setAttendanceSessionsFromRemote(schoolId: string, sessions: AttendanceSessionDoc[]): void {
    const sanitizedRemote = schoolId.replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!activeSchoolId || sanitizedRemote !== activeSchoolId) return;

    const remoteLogs: AttendanceRecord[] = [];
    const remoteSessionKeys = new Set<string>();
    const makeUpDatesToEnsure: string[] = [];

    sessions.forEach((sess) => {
      const periodKey = sess.period > 0 ? sess.period : 0;
      if (sess.isMakeUpDay && sess.date) {
        makeUpDatesToEnsure.push(sess.date);
      }
      sess.records.forEach((rec) => {
        if (!rec.studentId) return;
        remoteSessionKeys.add(`${rec.studentId}__${sess.date}__${periodKey}`);
        remoteLogs.push({
          id: `${sess.id}-${rec.studentId}`,
          classId: sess.classId,
          studentId: rec.studentId,
          date: sess.date,
          period: periodKey > 0 ? periodKey : undefined,
          subject: sess.subject || undefined,
          status: rec.status,
          justificationReason: rec.justificationReason,
          justificationAttachmentName: rec.justificationAttachmentName,
          recordedBy: sess.recordedBy || 'Docente',
          synced: true,
        });
      });
    });

    const localLogs = this.getAttendanceLogs();
    const preservedUnsynced = localLogs.filter((l) => {
      if (l.synced) return false;
      const key = `${l.studentId}__${l.date}__${l.period ?? 0}`;
      return !remoteSessionKeys.has(key);
    });

    setItem(KEYS.ATTENDANCE_LOGS, [...remoteLogs, ...preservedUnsynced]);

    if (makeUpDatesToEnsure.length > 0) {
      const cal = this.getSchoolCalendar();
      const missingDates = makeUpDatesToEnsure.filter(
        (d) => !cal.extraSchoolDays.includes(d)
      );
      if (missingDates.length > 0) {
        setItem(KEYS.CALENDAR, {
          ...cal,
          extraSchoolDays: Array.from(new Set([...cal.extraSchoolDays, ...missingDates])).sort(),
        });
      }
    }

    this.recalculateAllStudentsAttendance();
    notifyListeners();
  },

  isOfflineMode(): boolean {
    return getItem<boolean>(KEYS.OFFLINE_MODE, false);
  },

  setOfflineMode(active: boolean): void {
    setItem(KEYS.OFFLINE_MODE, active);
    if (!active) {
      // Auto sync queued items
      this.syncOfflineQueue();
    }
    notifyListeners();
  },

  getOfflineQueueCount(): number {
    const q = getItem<any[]>(KEYS.OFFLINE_QUEUE, []);
    return q.length;
  },

  syncOfflineQueue(): { syncedCount: number } {
    const queue = getItem<any[]>(KEYS.OFFLINE_QUEUE, []);
    if (queue.length === 0) return { syncedCount: 0 };
    
    // Process items in queue
    const count = queue.length;
    setItem(KEYS.OFFLINE_QUEUE, []);
    notifyListeners();
    return { syncedCount: count };
  },

  updateStudentContact(
    studentId: string,
    contact: {
      guardianName: string;
      guardianRelationship: string;
      guardianPhone: string;
      guardianSecondaryName?: string;
      guardianSecondaryPhone?: string;
      whatsappOptIn: boolean;
      preferredNotificationChannel: 'whatsapp' | 'sms' | 'whatsapp_and_sms';
    }
  ): Student | null {
    const students = this.getStudents();
    let updatedTarget: Student | null = null;
    const updatedStudents = students.map((s) => {
      if (s.id === studentId) {
        updatedTarget = {
          ...s,
          guardianName: contact.guardianName,
          guardianRelationship: contact.guardianRelationship,
          guardianPhone: contact.guardianPhone,
          guardianSecondaryName: contact.guardianSecondaryName,
          guardianSecondaryPhone: contact.guardianSecondaryPhone,
          whatsappOptIn: contact.whatsappOptIn,
          preferredNotificationChannel: contact.preferredNotificationChannel,
        };
        return updatedTarget;
      }
      return s;
    });
    setItem(KEYS.STUDENTS, updatedStudents);
    notifyListeners();
    return updatedTarget;
  },

  updateStudentAddressCoordinates(
    studentId: string,
    addressUpdate: Partial<Student['address']>
  ): Student | null {
    const students = this.getStudents();
    let updatedTarget: Student | null = null;
    const updatedStudents = students.map((s) => {
      if (s.id === studentId) {
        updatedTarget = {
          ...s,
          address: {
            ...s.address,
            ...addressUpdate,
          },
        };
        return updatedTarget;
      }
      return s;
    });
    setItem(KEYS.STUDENTS, updatedStudents);
    notifyListeners();
    return updatedTarget;
  },

  updateStudentProfile(
    studentId: string,
    profileUpdate: {
      name?: string;
      ra?: string;
      grade?: Student['grade'];
      birthDate?: string;
      guardianName?: string;
      guardianRelationship?: string;
      guardianPhone?: string;
      guardianSecondaryName?: string;
      guardianSecondaryPhone?: string;
      address?: Partial<Student['address']>;
    }
  ): Student | null {
    const students = this.getStudents();
    let updatedTarget: Student | null = null;
    const updatedStudents = students.map((s) => {
      if (s.id === studentId) {
        updatedTarget = {
          ...s,
          name: profileUpdate.name !== undefined ? profileUpdate.name.trim() || s.name : s.name,
          ra: profileUpdate.ra !== undefined ? profileUpdate.ra.trim() || s.ra : s.ra,
          grade: profileUpdate.grade ?? s.grade,
          birthDate: profileUpdate.birthDate !== undefined ? profileUpdate.birthDate || s.birthDate : s.birthDate,
          guardianName:
            profileUpdate.guardianName !== undefined
              ? profileUpdate.guardianName.trim()
              : s.guardianName,
          guardianRelationship:
            profileUpdate.guardianRelationship !== undefined
              ? profileUpdate.guardianRelationship.trim()
              : s.guardianRelationship,
          guardianPhone:
            profileUpdate.guardianPhone !== undefined
              ? profileUpdate.guardianPhone.trim()
              : s.guardianPhone,
          guardianSecondaryName:
            profileUpdate.guardianSecondaryName !== undefined
              ? profileUpdate.guardianSecondaryName.trim()
              : s.guardianSecondaryName,
          guardianSecondaryPhone:
            profileUpdate.guardianSecondaryPhone !== undefined
              ? profileUpdate.guardianSecondaryPhone.trim()
              : s.guardianSecondaryPhone,
          address: {
            ...s.address,
            ...(profileUpdate.address || {}),
          },
        };
        return updatedTarget;
      }
      return s;
    });
    setItem(KEYS.STUDENTS, updatedStudents);

    if (updatedTarget) {
      const buscaCases = getItem<BuscaAtivaCase[]>(KEYS.BUSCA_CASES, []);
      let changedCases = false;
      const nextCases = buscaCases.map((c) => {
        if (c.studentId === studentId && updatedTarget) {
          if (c.studentName !== updatedTarget.name || c.grade !== updatedTarget.grade) {
            changedCases = true;
            return {
              ...c,
              studentName: updatedTarget.name,
              grade: updatedTarget.grade,
              updatedAt: new Date().toISOString().split('T')[0],
            };
          }
        }
        return c;
      });
      if (changedCases) {
        setItem(KEYS.BUSCA_CASES, nextCases);
      }
    }

    notifyListeners();
    return updatedTarget;
  },

  recalculateAllStudentsAttendance(calendarOverride?: SchoolCalendarConfig): {
    calendar: SchoolCalendarConfig;
    summary: SchoolCalendarSummary;
  } {
    const cal = calendarOverride || this.getSchoolCalendar();
    const summary = this.computeCalendarSummary(cal);
    const students = this.getStudents();
    const logs = getItem<AttendanceRecord[]>(KEYS.ATTENDANCE_LOGS, []);

    let baselines = getItem<Record<string, StudentBaselineStats> | null>(
      KEYS.ATTENDANCE_BASELINES,
      null
    );
    if (!baselines) {
      baselines = {};
      students.forEach((s) => {
        baselines![s.id] = {
          totalAbsences: s.totalAbsences,
          totalDays: s.totalDays,
          monthlyAbsences: s.monthlyAbsences,
          consecutiveAbsences: s.consecutiveAbsences,
        };
      });
      setItem(KEYS.ATTENDANCE_BASELINES, baselines);
    }

    const { minAttendanceRate, orangeThresholdRate } = this.getAttendanceThresholds();
    const totalYearDays = Math.max(1, summary.totalSchoolDays || 200);
    const redAbsThreshold = Math.max(
      4,
      Math.round(totalYearDays * ((100 - minAttendanceRate) / 100) * 0.5)
    );
    const orangeAbsThreshold = Math.max(
      3,
      Math.round(totalYearDays * ((100 - orangeThresholdRate) / 100) * 0.5)
    );

    const evalCache = new Map<string, boolean>();
    const isDateValidSchoolDay = (dateStr: string): boolean => {
      if (evalCache.has(dateStr)) return evalCache.get(dateStr)!;
      const ev = this.evaluateCalendarDate(dateStr, cal);
      const ok = ev.isSchoolDay || (cal.extraSchoolDays.includes(dateStr) && !ev.isHoliday);
      evalCache.set(dateStr, ok);
      return ok;
    };

    const validLogs = logs.filter((l) => isDateValidSchoolDay(l.date));
    const logsByStudent = new Map<string, AttendanceRecord[]>();
    validLogs.forEach((l) => {
      const arr = logsByStudent.get(l.studentId) || [];
      arr.push(l);
      logsByStudent.set(l.studentId, arr);
    });

    const updatedStudents = students.map((std) => {
      const base = baselines![std.id] || {
        totalAbsences: std.totalAbsences,
        totalDays: std.totalDays,
        monthlyAbsences: std.monthlyAbsences,
        consecutiveAbsences: std.consecutiveAbsences,
      };
      const stdLogs = (logsByStudent.get(std.id) || []).sort((a, b) =>
        a.date.localeCompare(b.date)
      );

      let totalDays = base.totalDays;
      let totalAbs = base.totalAbsences;
      let monthlyAbs = base.monthlyAbsences;
      let consecutive = base.consecutiveAbsences;

      stdLogs.forEach((rec) => {
        totalDays += 1;
        if (rec.status === 'absent') {
          totalAbs += 1;
          monthlyAbs += 1;
          consecutive += 1;
        } else {
          consecutive = 0;
        }
      });

      const attendanceRate =
        totalDays > 0
          ? Number((((totalDays - totalAbs) / totalDays) * 100).toFixed(1))
          : 100;

      let alertLevel: 'green' | 'yellow' | 'orange' | 'red' = 'green';
      if (attendanceRate < minAttendanceRate || totalAbs >= redAbsThreshold) {
        alertLevel = 'red';
      } else if (attendanceRate < orangeThresholdRate || totalAbs >= orangeAbsThreshold) {
        alertLevel = 'orange';
      } else if (consecutive >= 3 || monthlyAbs >= 5) {
        alertLevel = 'yellow';
      }

      let dropoutProbability = Math.round(
        (100 - attendanceRate) * 1.5 +
          (10 - std.academicAverage) * 4 +
          (std.ageDistortion ? 15 : 0)
      );
      dropoutProbability = Math.min(96, Math.max(4, dropoutProbability));

      return {
        ...std,
        consecutiveAbsences: consecutive,
        monthlyAbsences: monthlyAbs,
        totalAbsences: totalAbs,
        totalDays,
        attendanceRate,
        alertLevel,
        dropoutProbability,
      };
    });

    setItem(KEYS.STUDENTS, updatedStudents);

    const classrooms = this.getClassrooms();
    const updatedClassrooms = classrooms.map((c) => {
      const classStudents = updatedStudents.filter((s) => s.classId === c.id);
      if (classStudents.length === 0) return c;
      const avg = Number(
        (
          classStudents.reduce((acc, s) => acc + s.attendanceRate, 0) /
          classStudents.length
        ).toFixed(1)
      );
      return { ...c, currentAttendanceRate: avg };
    });
    setItem(KEYS.CLASSROOMS, updatedClassrooms);

    return {
      calendar: cal,
      summary,
    };
  },

  // Save full roll call for a class on a date
  saveClassAttendance(
    classId: string,
    date: string,
    periodNumber: number | undefined,
    subject: string | undefined,
    records: { studentId: string; status: 'present' | 'absent' | 'justified' | 'late'; justificationReason?: string; justificationAttachmentName?: string }[],
    recordedBy: string = 'Prof. Carlos Eduardo',
    options?: { allowNonSchoolDay?: boolean }
  ): {
    synced: boolean;
    newlyCriticalCount: number;
    whatsappDispatchedCount: number;
    followUpScheduledCount: number;
    skippedNonSchoolDay?: boolean;
    nonSchoolDayReason?: string;
    remoteSyncPromise?: Promise<void>;
  } {
    let calendar = this.getSchoolCalendar();
    let calendarUpdatedWithMakeUp = false;
    const dateEval = this.evaluateCalendarDate(date, calendar);

    if (!dateEval.isSchoolDay) {
      if (!options?.allowNonSchoolDay) {
        return {
          synced: false,
          newlyCriticalCount: 0,
          whatsappDispatchedCount: 0,
          followUpScheduledCount: 0,
          skippedNonSchoolDay: true,
          nonSchoolDayReason: dateEval.reason,
        };
      }
      if (!dateEval.isHoliday && !calendar.extraSchoolDays.includes(date)) {
        calendar = {
          ...calendar,
          extraSchoolDays: [...calendar.extraSchoolDays, date].sort(),
        };
        calendarUpdatedWithMakeUp = true;
        setItem(KEYS.CALENDAR, calendar);
      }
    }

    const isOffline = this.isOfflineMode();
    const students = this.getStudents();
    const buscaCases = this.getBuscaCases();

    // Ensure baseline snapshot exists before first attendance log batch
    let baselines = getItem<Record<string, StudentBaselineStats> | null>(
      KEYS.ATTENDANCE_BASELINES,
      null
    );
    if (!baselines) {
      baselines = {};
      students.forEach((s) => {
        baselines![s.id] = {
          totalAbsences: s.totalAbsences,
          totalDays: s.totalDays,
          monthlyAbsences: s.monthlyAbsences,
          consecutiveAbsences: s.consecutiveAbsences,
        };
      });
      setItem(KEYS.ATTENDANCE_BASELINES, baselines);
    }

    const newAttendanceLogs: AttendanceRecord[] = records.map((r) => ({
      id: `rec-${Date.now()}-${r.studentId}`,
      classId,
      studentId: r.studentId,
      date,
      period: periodNumber,
      subject,
      status: r.status,
      justificationReason: r.status === 'justified' ? r.justificationReason : undefined,
      justificationAttachmentName:
        r.status === 'justified' ? r.justificationAttachmentName : undefined,
      recordedBy,
      synced: !isOffline,
    }));

    const existingLogs = getItem<AttendanceRecord[]>(KEYS.ATTENDANCE_LOGS, []);
    const incomingStudentIds = new Set(records.map((r) => r.studentId));
    const filteredExisting = existingLogs.filter(
      (l) =>
        !(
          incomingStudentIds.has(l.studentId) &&
          l.date === date &&
          (l.period ?? 0) === (periodNumber ?? 0)
        )
    );
    setItem(KEYS.ATTENDANCE_LOGS, [...filteredExisting, ...newAttendanceLogs]);

    if (isOffline) {
      const existingQueue = getItem<any[]>(KEYS.OFFLINE_QUEUE, []);
      existingQueue.push({
        type: 'attendance_batch',
        classId,
        date,
        count: newAttendanceLogs.length,
        timestamp: new Date().toISOString(),
      });
      setItem(KEYS.OFFLINE_QUEUE, existingQueue);
    }

    // Store previous alert levels to detect transitions to critical risk
    const previousAlertLevelMap = new Map(students.map((s) => [s.id, s.alertLevel]));

    // Recalculate attendance using school's exact calendar rules
    this.recalculateAllStudentsAttendance(calendar);
    const updatedStudents = this.getStudents();

    // Detect new transitions into RED / Risco Crítico to trigger push notification
    const newlyCriticalStudents: Student[] = [];
    updatedStudents.forEach((updatedStd) => {
      const priorLevel = previousAlertLevelMap.get(updatedStd.id);
      if (updatedStd.alertLevel === 'red' && priorLevel !== 'red') {
        newlyCriticalStudents.push(updatedStd);
      }
    });

    // Auto-create Busca Ativa cases for students who transitioned to RED alert
    updatedStudents.forEach((std) => {
      if (std.alertLevel === 'red') {
        const existing = buscaCases.find((c) => c.studentId === std.id);
        if (!existing) {
          const newCase: BuscaAtivaCase = {
            id: `case-${Date.now()}-${std.id}`,
            studentId: std.id,
            studentName: std.name,
            grade: std.grade,
            columnId: 'to_contact',
            openedAt: new Date().toISOString().split('T')[0],
            updatedAt: new Date().toISOString().split('T')[0],
            assignedTo: 'Assistente Social em Triagem',
            priority: 'critical',
            contactAttempts: [],
            homeVisits: [],
            notes: `Disparo automático pelo semáforo vermelho: frequência caiu para ${std.attendanceRate}%.`,
          };
          buscaCases.unshift(newCase);
        }
      }
    });

    setItem(KEYS.BUSCA_CASES, buscaCases);

    // Dispatch Push Notifications and Automated WhatsApp Alerts for each newly critical student
    let whatsappDispatchedCount = 0;
    const whatsappConfig = WhatsappAutomationService.getConfig();

    if (newlyCriticalStudents.length > 0) {
      newlyCriticalStudents.forEach((critStd) => {
        PushNotificationService.notifyCriticalRisk(
          critStd,
          `${critStd.name} (${critStd.grade}) atingiu ${critStd.totalAbsences} faltas e entrou em Risco Crítico de evasão (${critStd.attendanceRate}% freq).`
        );

        if (whatsappConfig.autoSendOnRedAlert) {
          const logs = WhatsappAutomationService.dispatchRedAlert(critStd, 'auto_red_alert');
          whatsappDispatchedCount += logs.filter((l) => l.status !== 'failed').length;

          // Register the automated WhatsApp dispatch on the student's Busca Ativa case
          const targetCase = buscaCases.find((c) => c.studentId === critStd.id);
          if (targetCase && logs.length > 0) {
            const successLog = logs.find((l) => l.status !== 'failed') || logs[0];
            targetCase.contactAttempts.unshift({
              id: `att-wa-${Date.now()}-${critStd.id}`,
              date: new Date().toISOString().split('T')[0],
              type: 'whatsapp',
              contactPerson: `${critStd.guardianName} (${critStd.guardianPhone})`,
              result: successLog.status === 'failed' ? 'invalid_number' : 'success',
              notes:
                successLog.status === 'failed'
                  ? `Disparo automático de Semáforo Vermelho falhou: ${successLog.failureReason}`
                  : `Alerta automático de Semáforo Vermelho enviado via WhatsApp Oficial (${successLog.whatsappMessageId}).`,
              registeredBy: 'Automação EduRadar (WhatsApp API)',
            });
          }
        }
      });
      setItem(KEYS.BUSCA_CASES, buscaCases);
    }

    // Auto-schedule 24h proactive follow-up reminders for unjustified absences (status === 'absent')
    let followUpScheduledCount = 0;
    if (whatsappConfig.autoSchedule24hFollowUp) {
      records.forEach((rec) => {
        if (rec.status !== 'absent') return;
        const targetStd = updatedStudents.find((s) => s.id === rec.studentId);
        if (!targetStd) return;
        const attLog = newAttendanceLogs.find((l) => l.studentId === rec.studentId);
        const res = WhatsappAutomationService.scheduleFollowUpReminder(targetStd, {
          absenceDate: date,
          delayHours: whatsappConfig.followUpDelayHours || 24,
          channel: whatsappConfig.followUpChannel,
          assignedRole: whatsappConfig.followUpAssigneeRole,
          isAutomatic: true,
          attendanceRecordId: attLog?.id,
          notes: `Falta não justificada registrada por ${recordedBy}${subject ? ` (${subject})` : ''}.`,
        });
        if (res.created) {
          followUpScheduledCount += 1;
        }
      });
    }

    notifyListeners();
    const targetSchoolId = rawRemoteSchoolId || activeSchoolId;
    let remoteSyncPromise: Promise<void> | undefined;
    if (targetSchoolId && !isOffline) {
      const sanitizedClassStudents = updatedStudents.filter((s) => s.classId === classId);
      const sanitizedClassrooms = this.getClassrooms().filter((c) => c.id === classId);
      remoteSyncPromise = (async () => {
        await SchoolRosterSyncService.saveAttendanceSession(targetSchoolId, {
          classId,
          date,
          period: periodNumber ?? 0,
          subject: subject || '',
          recordedBy,
          isMakeUpDay: Boolean(options?.allowNonSchoolDay),
          records: records.map((r) => ({
            studentId: r.studentId,
            status: r.status,
            ...(r.status === 'justified' && r.justificationReason
              ? { justificationReason: r.justificationReason }
              : {}),
            ...(r.status === 'justified' && r.justificationAttachmentName
              ? { justificationAttachmentName: r.justificationAttachmentName }
              : {}),
          })),
        });
        if (calendarUpdatedWithMakeUp) {
          try {
            await SchoolRosterSyncService.saveSchoolCalendar(targetSchoolId, calendar);
          } catch {
            // Operators cannot mutate school calendar settings; isMakeUpDay on attendanceSession handles preservation
          }
        }
        await SchoolRosterSyncService.syncAttendanceStats(
          targetSchoolId,
          sanitizedClassStudents.length > 0 ? sanitizedClassStudents : updatedStudents,
          sanitizedClassrooms.length > 0 ? sanitizedClassrooms : this.getClassrooms()
        );
      })();
    }
    return {
      synced: !isOffline,
      newlyCriticalCount: newlyCriticalStudents.length,
      whatsappDispatchedCount,
      followUpScheduledCount,
      remoteSyncPromise,
    };
  },

  // Simulate a student reaching Red Alert (Semáforo Vermelho) and fire automated WhatsApp + Busca Ativa + Push
  simulateRedAlertTransition(
    studentId: string,
    mutateStudentStats: boolean
  ): { student: Student; logs: WhatsAppDispatchLog[] } | null {
    const students = this.getStudents();
    const target = students.find((s) => s.id === studentId);
    if (!target) return null;

    let effectiveStudent: Student = target;

    if (mutateStudentStats) {
      const { minAttendanceRate } = this.getAttendanceThresholds();
      const buscaCases = this.getBuscaCases();
      const targetAbsences = Math.max(target.totalAbsences, 22);
      const totalDays = Math.max(target.totalDays, 100);
      const attendanceRate = Number((((totalDays - targetAbsences) / totalDays) * 100).toFixed(1));

      effectiveStudent = {
        ...target,
        totalAbsences: targetAbsences,
        consecutiveAbsences: Math.max(target.consecutiveAbsences, 5),
        monthlyAbsences: Math.max(target.monthlyAbsences, 8),
        attendanceRate: Math.min(attendanceRate, Math.max(40, minAttendanceRate - 2)),
        alertLevel: 'red',
        dropoutProbability: Math.max(target.dropoutProbability, 76),
      };

      const updatedStudents = students.map((s) => (s.id === studentId ? effectiveStudent : s));
      setItem(KEYS.STUDENTS, updatedStudents);

      // Ensure Busca Ativa case exists
      let existingCase = buscaCases.find((c) => c.studentId === studentId);
      if (!existingCase) {
        existingCase = {
          id: `case-${Date.now()}-${effectiveStudent.id}`,
          studentId: effectiveStudent.id,
          studentName: effectiveStudent.name,
          grade: effectiveStudent.grade,
          columnId: 'to_contact',
          openedAt: new Date().toISOString().split('T')[0],
          updatedAt: new Date().toISOString().split('T')[0],
          assignedTo: 'Assistente Social em Triagem',
          priority: 'critical',
          contactAttempts: [],
          homeVisits: [],
          notes: `Simulação de transição para Semáforo Vermelho: frequência em ${effectiveStudent.attendanceRate}%.`,
        };
        buscaCases.unshift(existingCase);
      }

      PushNotificationService.notifyCriticalRisk(
        effectiveStudent,
        `${effectiveStudent.name} (${effectiveStudent.grade}) entrou em Semáforo Vermelho (${effectiveStudent.attendanceRate}% freq) e disparou alerta WhatsApp.`
      );

      const logs = WhatsappAutomationService.dispatchRedAlert(
        effectiveStudent,
        'auto_red_alert'
      );

      if (logs.length > 0) {
        const primaryLog = logs[0];
        existingCase.contactAttempts.unshift({
          id: `att-wa-${Date.now()}`,
          date: new Date().toISOString().split('T')[0],
          type: 'whatsapp',
          contactPerson: `${effectiveStudent.guardianName} (${effectiveStudent.guardianPhone})`,
          result: primaryLog.status === 'failed' ? 'invalid_number' : 'success',
          notes:
            primaryLog.status === 'failed'
              ? `Disparo automático falhou: ${primaryLog.failureReason}`
              : `Alerta automático de Semáforo Vermelho enviado para ${primaryLog.phoneNumber}.`,
          registeredBy: 'Automação EduRadar (WhatsApp API)',
        });
      }

      setItem(KEYS.BUSCA_CASES, buscaCases);
      notifyListeners();
      return { student: effectiveStudent, logs };
    } else {
      const { minAttendanceRate } = this.getAttendanceThresholds();
      // Sandbox simulation without altering student's real attendance records
      const simulatedSnapshot: Student = {
        ...target,
        alertLevel: 'red',
        attendanceRate: Math.min(target.attendanceRate, Math.max(40, minAttendanceRate - 2.5)),
        totalAbsences: Math.max(target.totalAbsences, 22),
      };
      const logs = WhatsappAutomationService.dispatchRedAlert(
        simulatedSnapshot,
        'simulation_test'
      );
      return { student: simulatedSnapshot, logs };
    }
  },

  // Move a case in the Busca Ativa Kanban
  moveBuscaCase(caseId: string, targetColumn: KanbanColumnId): void {
    const cases = this.getBuscaCases();
    const updated = cases.map((c) => {
      if (c.id === caseId) {
        return {
          ...c,
          columnId: targetColumn,
          updatedAt: new Date().toISOString().split('T')[0],
          monitoringRemainingDays: targetColumn === 'recovered' ? 30 : c.monitoringRemainingDays,
        };
      }
      return c;
    });
    setItem(KEYS.BUSCA_CASES, updated);
    notifyListeners();
  },

  // Add Contact Attempt to a Busca Ativa Case
  addContactAttempt(caseId: string, attempt: Omit<ContactAttempt, 'id'>): void {
    const cases = this.getBuscaCases();
    const updated = cases.map((c) => {
      if (c.id === caseId) {
        const newAttempt: ContactAttempt = {
          ...attempt,
          id: `att-${Date.now()}`,
        };
        const nextCol = c.columnId === 'to_contact' ? 'contact_attempt' : c.columnId;
        return {
          ...c,
          columnId: nextCol,
          updatedAt: new Date().toISOString().split('T')[0],
          contactAttempts: [newAttempt, ...c.contactAttempts],
        };
      }
      return c;
    });
    setItem(KEYS.BUSCA_CASES, updated);
    notifyListeners();
  },

  // Add Home Visit to a Busca Ativa Case
  addHomeVisit(caseId: string, visit: Omit<HomeVisit, 'id'>): void {
    const cases = this.getBuscaCases();
    const updated = cases.map((c) => {
      if (c.id === caseId) {
        const newVisit: HomeVisit = {
          ...visit,
          id: `vis-${Date.now()}`,
        };
        return {
          ...c,
          columnId: 'visit_scheduled',
          primaryCause: visit.causeType || c.primaryCause,
          updatedAt: new Date().toISOString().split('T')[0],
          homeVisits: [newVisit, ...c.homeVisits],
        };
      }
      return c;
    });
    setItem(KEYS.BUSCA_CASES, updated);
    notifyListeners();
  },

  // Set External Referral (Conselho Tutelar, CRAS, FICAI)
  setExternalReferral(caseId: string, org: 'Conselho Tutelar' | 'CRAS' | 'CREAS' | 'UBS' | 'FICAI / Promotoria', protocol: string, notes: string): void {
    const cases = this.getBuscaCases();
    const updated = cases.map((c) => {
      if (c.id === caseId) {
        return {
          ...c,
          columnId: 'external_referral',
          externalReferralOrg: org,
          externalReferralProtocol: protocol,
          updatedAt: new Date().toISOString().split('T')[0],
          notes: `${c.notes}\n[${new Date().toLocaleDateString('pt-BR')}] Encaminhado para ${org}. Protocolo: ${protocol}. Obs: ${notes}`,
        };
      }
      return c;
    });
    setItem(KEYS.BUSCA_CASES, updated);
    notifyListeners();
  },

  // Log a WhatsApp structured agent contact attempt into an existing (or optional new) Busca Ativa case
  logWhatsappAgentContactAttempt(
    studentId: string,
    params: {
      contactPerson: string;
      notes: string;
      registeredBy: string;
      result?: ContactAttempt['result'];
      createCaseIfMissing?: boolean;
    }
  ): BuscaAtivaCase | null {
    const cases = this.getBuscaCases();
    const today = new Date().toISOString().split('T')[0];
    const existingIdx = cases.findIndex((c) => c.studentId === studentId);
    const attempt: ContactAttempt = {
      id: `att-wa-${Date.now()}`,
      date: today,
      type: 'whatsapp',
      contactPerson: params.contactPerson,
      result: params.result || 'success',
      notes: params.notes,
      registeredBy: params.registeredBy,
    };

    if (existingIdx >= 0) {
      const target = cases[existingIdx];
      const nextCol: KanbanColumnId =
        target.columnId === 'to_contact' ? 'contact_attempt' : target.columnId;
      const updatedCase: BuscaAtivaCase = {
        ...target,
        columnId: nextCol,
        updatedAt: today,
        contactAttempts: [attempt, ...target.contactAttempts],
      };
      const updatedList = cases.map((c, idx) => (idx === existingIdx ? updatedCase : c));
      setItem(KEYS.BUSCA_CASES, updatedList);
      notifyListeners();
      return updatedCase;
    }

    if (!params.createCaseIfMissing) {
      return null;
    }

    const student = this.getStudents().find((s) => s.id === studentId);
    if (!student) return null;

    const createdCase: BuscaAtivaCase = {
      id: `case-wa-${Date.now()}`,
      studentId: student.id,
      studentName: student.name,
      grade: student.grade,
      columnId: 'contact_attempt',
      openedAt: today,
      updatedAt: today,
      assignedTo: params.registeredBy,
      priority:
        student.alertLevel === 'red'
          ? 'critical'
          : student.alertLevel === 'orange'
          ? 'high'
          : 'medium',
      contactAttempts: [attempt],
      homeVisits: [],
      notes: 'Caso aberto automaticamente a partir do atendimento estruturado via WhatsApp.',
    };
    setItem(KEYS.BUSCA_CASES, [createdCase, ...cases]);
    notifyListeners();
    return createdCase;
  },

  // Justify an absence directly from a parent WhatsApp response (Portal dos Pais Web Leve integration)
  justifyAbsenceFromParentReply(params: {
    studentId: string;
    date: string;
    reason: string;
    notes?: string;
    parentMessage: string;
    registeredBy: string;
    justifyAttendance?: boolean;
  }): { student: Student | null; buscaCase: BuscaAtivaCase | null } {
    const students = this.getStudents();
    const targetStudent = students.find((s) => s.id === params.studentId);
    if (!targetStudent) {
      return { student: null, buscaCase: null };
    }

    const shouldJustifyAttendance = params.justifyAttendance !== false;
    const isOffline = this.isOfflineMode();

    if (shouldJustifyAttendance) {
      // Ensure baseline snapshot exists before modifying attendance logs
      let baselines = getItem<Record<string, StudentBaselineStats> | null>(
        KEYS.ATTENDANCE_BASELINES,
        null
      );
      if (!baselines) {
        baselines = {};
        students.forEach((s) => {
          baselines![s.id] = {
            totalAbsences: s.totalAbsences,
            totalDays: s.totalDays,
            monthlyAbsences: s.monthlyAbsences,
            consecutiveAbsences: s.consecutiveAbsences,
          };
        });
        setItem(KEYS.ATTENDANCE_BASELINES, baselines);
      }

      const existingLogs = getItem<AttendanceRecord[]>(KEYS.ATTENDANCE_LOGS, []);
      const cleanReason = `${params.reason}${params.notes?.trim() ? ` — ${params.notes.trim()}` : ''}`;
      let updatedExisting = false;

      const nextLogs = existingLogs.map((rec) => {
        if (rec.studentId === params.studentId && rec.date === params.date && rec.status === 'absent') {
          updatedExisting = true;
          return {
            ...rec,
            status: 'justified' as const,
            justificationReason: `[WhatsApp Pais] ${cleanReason}`,
            recordedBy: params.registeredBy,
            synced: !isOffline,
          };
        }
        return rec;
      });

      if (!updatedExisting) {
        nextLogs.push({
          id: `rec-wa-${Date.now()}-${params.studentId}`,
          studentId: params.studentId,
          date: params.date,
          status: 'justified',
          justificationReason: `[WhatsApp Pais] ${cleanReason}`,
          recordedBy: params.registeredBy,
          synced: !isOffline,
        });
      }

      setItem(KEYS.ATTENDANCE_LOGS, nextLogs);
      this.recalculateAllStudentsAttendance();

      WhatsappAutomationService.completeRemindersByStudentDate(
        params.studentId,
        params.date,
        params.registeredBy,
        cleanReason
      );
    }

    const buscaCase = this.logWhatsappAgentContactAttempt(params.studentId, {
      contactPerson: `${targetStudent.guardianName} (${targetStudent.guardianPhone || 'WhatsApp'})`,
      notes: shouldJustifyAttendance
        ? `[Portal dos Pais · WhatsApp] Falta de ${params.date} justificada (${params.reason}): "${params.parentMessage}"`
        : `[Portal dos Pais · WhatsApp] Retorno do responsável (${params.reason}): "${params.parentMessage}"`,
      registeredBy: params.registeredBy,
      result: 'promised_return',
      createCaseIfMissing: false,
    });

    const refreshedStudents = this.getStudents();
    const updatedStudent = refreshedStudents.find((s) => s.id === params.studentId) || null;

    notifyListeners();
    if (shouldJustifyAttendance && activeSchoolId && this.isRosterCustomized()) {
      void SchoolRosterSyncService.syncAttendanceStats(
        activeSchoolId,
        refreshedStudents,
        this.getClassrooms()
      );
    }

    return { student: updatedStudent, buscaCase };
  },

  // =========================================================================
  // BUSCA ATIVA — RECURRING REEVALUATION TASKS & REMINDERS
  // =========================================================================

  getBuscaRecurringTasks(): BuscaRecurringTask[] {
    if (!activeSchoolId) return [];
    try {
      const raw = localStorage.getItem(scopedKey(KEYS.BUSCA_RECURRING_TASKS));
      if (raw !== null) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return sortBuscaRecurringTasks(parsed);
        }
      }
    } catch {
      // ignore storage errors
    }
    return [];
  },

  setBuscaRecurringTasksFromRemote(remoteTasks: BuscaRecurringTask[]): void {
    if (!activeSchoolId) return;
    const sorted = sortBuscaRecurringTasks(remoteTasks);
    setItem(KEYS.BUSCA_RECURRING_TASKS, sorted);
    notifyListeners();
  },

  createBuscaRecurringTask(params: {
    caseId: string;
    title: string;
    instructions?: string;
    intervalDays: number;
    firstDueDateYmd?: string;
    assignedTo: string;
    createdBy: string;
    createdByUid?: string;
    priority?: 'critical' | 'high' | 'medium';
    notifyPush?: boolean;
    maxCycles?: number | null;
  }): BuscaRecurringTask | null {
    const buscaCase = this.getBuscaCases().find((c) => c.id === params.caseId);
    if (!buscaCase) return null;

    const now = new Date();
    const nowIso = now.toISOString();
    const intervalDays = Math.min(180, Math.max(1, Math.round(Number(params.intervalDays) || 7)));
    const nextDueAtIso = params.firstDueDateYmd
      ? ymdToDueIso(params.firstDueDateYmd)
      : addDaysToDateIso(now, intervalDays);

    const newTask: BuscaRecurringTask = {
      id: `rec-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
      schoolId: activeSchoolId || undefined,
      caseId: buscaCase.id,
      studentId: buscaCase.studentId,
      studentName: buscaCase.studentName,
      grade: buscaCase.grade,
      title: params.title.trim() || 'Reavaliar caso de Busca Ativa',
      instructions: (params.instructions || '').trim(),
      intervalDays,
      nextDueAtIso,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
      createdBy: params.createdBy.trim() || 'Operador',
      createdByUid: params.createdByUid,
      assignedTo: params.assignedTo.trim() || buscaCase.assignedTo || 'Equipe Busca Ativa',
      priority: params.priority || buscaCase.priority || 'high',
      status: 'active',
      notifyPush: params.notifyPush !== false,
      completedCycles: 0,
      maxCycles:
        typeof params.maxCycles === 'number' && params.maxCycles >= 1
          ? Math.min(200, Math.round(params.maxCycles))
          : null,
      executions: [],
    };

    const current = this.getBuscaRecurringTasks();
    const next = sortBuscaRecurringTasks([newTask, ...current]);
    setItem(KEYS.BUSCA_RECURRING_TASKS, next);
    notifyListeners();

    if (activeSchoolId) {
      void SchoolRosterSyncService.saveBuscaRecurringTask(activeSchoolId, newTask);
    }

    return newTask;
  },

  updateBuscaRecurringTask(
    taskId: string,
    patch: Partial<
      Pick<
        BuscaRecurringTask,
        | 'title'
        | 'instructions'
        | 'intervalDays'
        | 'nextDueAtIso'
        | 'assignedTo'
        | 'priority'
        | 'notifyPush'
        | 'maxCycles'
        | 'status'
      >
    >
  ): BuscaRecurringTask | null {
    const tasks = this.getBuscaRecurringTasks();
    let updatedTask: BuscaRecurringTask | null = null;
    const nowIso = new Date().toISOString();

    const next = tasks.map((t) => {
      if (t.id !== taskId) return t;
      const intervalDays =
        patch.intervalDays !== undefined
          ? Math.min(180, Math.max(1, Math.round(Number(patch.intervalDays) || t.intervalDays)))
          : t.intervalDays;
      updatedTask = {
        ...t,
        ...patch,
        intervalDays,
        updatedAtIso: nowIso,
      };
      return updatedTask;
    });

    if (!updatedTask) return null;

    setItem(KEYS.BUSCA_RECURRING_TASKS, sortBuscaRecurringTasks(next));
    notifyListeners();

    if (activeSchoolId) {
      void SchoolRosterSyncService.saveBuscaRecurringTask(activeSchoolId, updatedTask);
    }

    return updatedTask;
  },

  rescheduleBuscaRecurringTask(
    taskId: string,
    newDueDateYmd: string,
    newIntervalDays?: number
  ): BuscaRecurringTask | null {
    return this.updateBuscaRecurringTask(taskId, {
      nextDueAtIso: ymdToDueIso(newDueDateYmd),
      ...(newIntervalDays ? { intervalDays: newIntervalDays } : {}),
    });
  },

  togglePauseBuscaRecurringTask(taskId: string): BuscaRecurringTask | null {
    const target = this.getBuscaRecurringTasks().find((t) => t.id === taskId);
    if (!target) return null;
    if (target.status === 'completed' || target.status === 'cancelled') return target;
    const nextStatus = target.status === 'active' ? 'paused' : 'active';
    return this.updateBuscaRecurringTask(taskId, { status: nextStatus });
  },

  triggerBuscaRecurringTaskDueNow(taskId: string): BuscaRecurringTask | null {
    const pastIso = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const updated = this.updateBuscaRecurringTask(taskId, {
      status: 'active',
      nextDueAtIso: pastIso,
      notifyPush: true,
    });
    if (updated) {
      this.checkAndNotifyDueBuscaRecurringTasks();
    }
    return updated;
  },

  completeBuscaRecurringCycle(
    taskId: string,
    params: {
      outcome: BuscaRecurringExecutionOutcome;
      notes: string;
      executedBy: string;
      nextColumnId?: KanbanColumnId;
      customNextIntervalDays?: number;
      finishSeries?: boolean;
    }
  ): { task: BuscaRecurringTask | null; nextDueAtIso?: string } {
    const tasks = this.getBuscaRecurringTasks();
    const target = tasks.find((t) => t.id === taskId);
    if (!target) return { task: null };

    const now = new Date();
    const nowIso = now.toISOString();
    const student = this.getStudents().find((s) => s.id === target.studentId);
    const nextCycleNumber = target.completedCycles + 1;
    const intervalToUse = params.customNextIntervalDays
      ? Math.min(180, Math.max(1, Math.round(params.customNextIntervalDays)))
      : target.intervalDays;

    const reachedLimit =
      typeof target.maxCycles === 'number' &&
      target.maxCycles > 0 &&
      nextCycleNumber >= target.maxCycles;
    const shouldFinish = Boolean(
      params.finishSeries || params.outcome === 'recovered' || reachedLimit
    );

    const nextDueAtIso = shouldFinish
      ? target.nextDueAtIso
      : addDaysToDateIso(now, intervalToUse);

    const outcomeLabels: Record<BuscaRecurringExecutionOutcome, string> = {
      improved: 'Melhora na frequência',
      stable: 'Quadro estável (manter monitoramento)',
      worsened: 'Piora / novas faltas detectadas',
      escalated: 'Encaminhamento à rede acionado',
      recovered: 'Vínculo recuperado',
    };

    const executionLog: BuscaRecurringExecutionLog = {
      id: `exec-${Date.now()}`,
      cycleNumber: nextCycleNumber,
      executedAtIso: nowIso,
      executedBy: params.executedBy || 'Operador',
      outcome: params.outcome,
      notes: params.notes.trim() || outcomeLabels[params.outcome],
      attendanceRateSnapshot: student?.attendanceRate ?? 0,
      nextDueAtIso: shouldFinish ? undefined : nextDueAtIso,
    };

    const updatedTask: BuscaRecurringTask = {
      ...target,
      intervalDays: intervalToUse,
      nextDueAtIso,
      lastExecutedAtIso: nowIso,
      updatedAtIso: nowIso,
      status: shouldFinish ? 'completed' : 'active',
      completedCycles: nextCycleNumber,
      executions: [executionLog, ...target.executions].slice(0, 50),
    };

    const nextTasks = tasks.map((t) => (t.id === taskId ? updatedTask : t));
    setItem(KEYS.BUSCA_RECURRING_TASKS, sortBuscaRecurringTasks(nextTasks));

    // Record structured reevaluation entry in the parent Busca Ativa case
    const cases = this.getBuscaCases();
    const todayYmd = nowIso.split('T')[0];
    const resolvedColumn: KanbanColumnId | undefined =
      params.nextColumnId || (params.outcome === 'recovered' ? 'recovered' : undefined);

    const updatedCases = cases.map((c) => {
      if (c.id !== target.caseId) return c;
      const attempt: ContactAttempt = {
        id: `att-rec-${Date.now()}`,
        date: `${now.toLocaleDateString('pt-BR')} ${now.toLocaleTimeString('pt-BR', {
          hour: '2-digit',
          minute: '2-digit',
        })}`,
        type: 'in_person',
        contactPerson: `Reavaliação Periódica (Ciclo #${nextCycleNumber})`,
        result:
          params.outcome === 'recovered' || params.outcome === 'improved'
            ? 'success'
            : params.outcome === 'stable'
            ? 'promised_return'
            : 'no_answer',
        notes: `[${outcomeLabels[params.outcome]}] ${executionLog.notes}${
          shouldFinish
            ? ' · Série de reavaliações concluída.'
            : ` · Próxima reavaliação agendada para ${new Date(nextDueAtIso).toLocaleDateString('pt-BR')}.`
        }`,
        registeredBy: params.executedBy || 'Operador',
      };

      const nextCol = resolvedColumn || c.columnId;
      return {
        ...c,
        columnId: nextCol,
        updatedAt: todayYmd,
        monitoringRemainingDays:
          nextCol === 'recovered' ? 30 : c.monitoringRemainingDays,
        contactAttempts: [attempt, ...c.contactAttempts],
      };
    });

    setItem(KEYS.BUSCA_CASES, updatedCases);
    notifyListeners();

    if (activeSchoolId) {
      void SchoolRosterSyncService.saveBuscaRecurringTask(activeSchoolId, updatedTask);
    }

    return {
      task: updatedTask,
      nextDueAtIso: shouldFinish ? undefined : nextDueAtIso,
    };
  },

  deleteOrCancelBuscaRecurringTask(taskId: string, hardDelete = false): void {
    const tasks = this.getBuscaRecurringTasks();
    if (hardDelete) {
      const next = tasks.filter((t) => t.id !== taskId);
      setItem(KEYS.BUSCA_RECURRING_TASKS, sortBuscaRecurringTasks(next));
      notifyListeners();
      if (activeSchoolId) {
        void SchoolRosterSyncService.deleteBuscaRecurringTask(activeSchoolId, taskId);
      }
      return;
    }

    this.updateBuscaRecurringTask(taskId, { status: 'cancelled' });
  },

  checkAndNotifyDueBuscaRecurringTasks(studentsList?: Student[]): number {
    const tasks = this.getBuscaRecurringTasks();
    const students = studentsList || this.getStudents();
    const studentMap = new Map(students.map((s) => [s.id, s]));
    const nowMs = Date.now();
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    let notifiedCount = 0;
    const changedTasks: BuscaRecurringTask[] = [];

    const nextTasks = tasks.map((task) => {
      if (task.status !== 'active' || !task.notifyPush) return task;
      const dueMs = new Date(task.nextDueAtIso).getTime();
      if (Number.isNaN(dueMs) || dueMs > nowMs) return task;
      if (task.lastNotifiedDueIso === task.nextDueAtIso) return task;

      const isOverdue = dueMs < startOfToday.getTime();
      const student = studentMap.get(task.studentId);
      PushNotificationService.notifyBuscaReevaluationDue(task, student, isOverdue);
      notifiedCount++;

      const updated: BuscaRecurringTask = {
        ...task,
        lastNotifiedDueIso: task.nextDueAtIso,
        updatedAtIso: new Date().toISOString(),
      };
      changedTasks.push(updated);
      return updated;
    });

    if (changedTasks.length > 0) {
      setItem(KEYS.BUSCA_RECURRING_TASKS, sortBuscaRecurringTasks(nextTasks));
      notifyListeners();
      if (activeSchoolId) {
        changedTasks.forEach((t) => {
          void SchoolRosterSyncService.saveBuscaRecurringTask(activeSchoolId!, t);
        });
      }
    }

    return notifiedCount;
  },

  // Reset to original mock data for fresh demos
  resetToDefaults(): void {
    localStorage.removeItem(scopedKey(KEYS.STUDENTS));
    localStorage.removeItem(scopedKey(KEYS.CLASSROOMS));
    localStorage.removeItem(scopedKey(KEYS.BUSCA_CASES));
    localStorage.removeItem(scopedKey(KEYS.BUSCA_RECURRING_TASKS));
    localStorage.removeItem(scopedKey(KEYS.ATTENDANCE_LOGS));
    localStorage.removeItem(scopedKey(KEYS.ATTENDANCE_BASELINES));
    localStorage.removeItem(scopedKey(KEYS.CALENDAR));
    localStorage.removeItem(scopedKey(KEYS.ROSTER_CUSTOMIZED));
    localStorage.removeItem(scopedKey(KEYS.OFFLINE_QUEUE));
    localStorage.removeItem(scopedKey(KEYS.OFFLINE_MODE));
    localStorage.removeItem(scopedKey(KEYS.NETWORK_SCHOOLS));
    WhatsappAutomationService.resetToDefaults();
    notifyListeners();
  },
};
