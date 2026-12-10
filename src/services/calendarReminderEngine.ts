import { auth } from '../firebase';
import {
  EmailDispatchTimeWindow,
  OperatorAccount,
  SchoolCalendarConfig,
  SchoolCalendarRemindersConfig,
  SchoolEmailDispatchPolicy,
  SchoolSemester,
  TeacherCalendarReminderDispatchLog,
  TeacherCalendarReminderRule,
  TeacherCalendarReminderType,
  UserSessionProfile,
} from '../types';
import { AuthRbacService } from './authRbacService';
import { PushNotificationService } from './pushNotificationService';
import { StorageService, createDefaultEmailDispatchPolicy } from './storageService';

export interface CalendarEmailProviderStatus {
  configured: boolean;
  provider: 'smtp' | 'resend' | 'none';
  source?: 'school_custom' | 'env_smtp' | 'env_resend' | 'none';
  senderConfigured: boolean;
}

export interface AdminSmtpStatus extends CalendarEmailProviderStatus {
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser?: string;
  smtpUserMasked: string;
  fromAddress: string;
  fromEmailExact: string;
  hasSavedPassword?: boolean;
  updatedAtIso?: string;
  updatedByEmail?: string;
}

export interface AdminSmtpOverridePayload {
  smtpHost?: string;
  smtpPort?: number;
  smtpSecure?: boolean;
  smtpUser?: string;
  smtpPass?: string;
  smtpFrom?: string;
}

export interface TermEndMatch {
  semester: SchoolSemester;
  endDateFormatted: string;
  diffDays: number;
  isDueInWindow: boolean;
}

const WEEKDAY_EN_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function getZonedClockInfo(
  dt: Date = new Date(),
  timezone = 'America/Sao_Paulo'
): { ymd: string; hhMm: string; dow: number } {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone || 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
      hour12: false,
    }).formatToParts(dt);
    const map: Record<string, string> = {};
    for (const p of parts) {
      if (p.type !== 'literal') map[p.type] = p.value;
    }
    const hourNum = Number(map.hour || '0');
    const hh = String(hourNum === 24 ? 0 : hourNum).padStart(2, '0');
    const mm = String(map.minute || '00').padStart(2, '0');
    const ymd = `${map.year}-${map.month}-${map.day}`;
    const dow = WEEKDAY_EN_MAP[map.weekday || ''] ?? dt.getDay();
    if (/^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
      return { ymd, hhMm: `${hh}:${mm}`, dow };
    }
  } catch {
    // Fallback to browser local clock if timezone string is unsupported
  }
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  return { ymd: `${y}-${m}-${d}`, hhMm: `${hh}:${mm}`, dow: dt.getDay() };
}

export function findMatchingEmailWindows(
  policy: SchoolEmailDispatchPolicy | undefined,
  ruleType: TeacherCalendarReminderType,
  hhMm: string,
  dow: number
): EmailDispatchTimeWindow[] {
  const resolved = policy || createDefaultEmailDispatchPolicy();
  return (resolved.windows || []).filter((win) => {
    if (!win.enabled) return false;
    if (!win.ruleTypes.includes(ruleType)) return false;
    if (!win.daysOfWeek.includes(dow)) return false;
    return hhMm >= win.startTime && hhMm <= win.endTime;
  });
}

export function isTriggerTimeCompatibleWithWindows(
  policy: SchoolEmailDispatchPolicy | undefined,
  ruleType: TeacherCalendarReminderType,
  triggerTime: string
): boolean {
  const resolved = policy || createDefaultEmailDispatchPolicy();
  if (!resolved.enforceTimeWindows) return true;
  return (resolved.windows || []).some(
    (win) =>
      win.enabled &&
      win.ruleTypes.includes(ruleType) &&
      triggerTime >= win.startTime &&
      triggerTime <= win.endTime
  );
}

function toLocalYmd(dt: Date): string {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function toLocalHhMm(dt: Date): string {
  const h = String(dt.getHours()).padStart(2, '0');
  const m = String(dt.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

export function formatYmdPtBr(ymd: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd || '—';
  const [y, m, d] = ymd.split('-');
  return `${d}/${m}/${y}`;
}

export function resolveReminderRecipients(
  rule: TeacherCalendarReminderRule,
  operators: OperatorAccount[]
): OperatorAccount[] {
  const activeWithEmail = operators.filter(
    (op) => op.active !== false && Boolean((op.email || '').trim())
  );
  if (rule.audience === 'all_operators') {
    return activeWithEmail;
  }
  if (rule.audience === 'selected') {
    const selectedSet = new Set(rule.selectedOperatorIds || []);
    return activeWithEmail.filter((op) => selectedSet.has(op.id));
  }
  // default: all_professors
  return activeWithEmail.filter((op) => op.roleCategory === 'professor');
}

export function isOperatorTargetedByRule(
  rule: TeacherCalendarReminderRule,
  session: UserSessionProfile,
  operators: OperatorAccount[]
): boolean {
  if (rule.audience === 'all_operators') return true;
  const sessionEmail = (session.email || '').trim().toLowerCase();
  const opRecord =
    session.operatorRecord ||
    operators.find((o) => (o.email || '').trim().toLowerCase() === sessionEmail);

  if (rule.audience === 'selected') {
    if (!opRecord) return false;
    return (rule.selectedOperatorIds || []).includes(opRecord.id);
  }
  // all_professors
  if (opRecord) {
    return opRecord.roleCategory === 'professor';
  }
  return (session.roleTitle || '').toLowerCase().includes('professor');
}

export function getUpcomingTermEndMatches(
  calendar: SchoolCalendarConfig,
  daysBeforeTermEnd: number,
  referenceDate: Date = new Date()
): TermEndMatch[] {
  const todayYmd = toLocalYmd(referenceDate);
  const todayMidnight = new Date(`${todayYmd}T12:00:00`).getTime();
  const windowDays = Math.min(30, Math.max(0, Math.round(daysBeforeTermEnd || 0)));

  return [...(calendar.semesters || [])]
    .filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s.endDate || ''))
    .sort((a, b) => a.endDate.localeCompare(b.endDate))
    .map((semester) => {
      const endMidnight = new Date(`${semester.endDate}T12:00:00`).getTime();
      const diffDays = Math.round((endMidnight - todayMidnight) / (24 * 60 * 60 * 1000));
      return {
        semester,
        endDateFormatted: formatYmdPtBr(semester.endDate),
        diffDays,
        isDueInWindow: diffDays >= 0 && diffDays <= windowDays,
      };
    });
}

export function formatReminderTemplate(
  template: string,
  vars: {
    schoolName: string;
    ruleTitle: string;
    dateLabel: string;
    timeLabel: string;
    semesterName?: string;
    termEndDateLabel?: string;
    daysRemaining?: number;
  }
): string {
  return template
    .replace(/\{escola\}/gi, vars.schoolName || 'Unidade Escolar')
    .replace(/\{regra\}/gi, vars.ruleTitle || 'Lembrete Escolar')
    .replace(/\{data\}/gi, vars.dateLabel)
    .replace(/\{horario\}/gi, vars.timeLabel)
    .replace(/\{bimestre\}/gi, vars.semesterName || 'Bimestre / Período Letivo')
    .replace(/\{data_encerramento\}/gi, vars.termEndDateLabel || vars.dateLabel)
    .replace(
      /\{dias_restantes\}/gi,
      vars.daysRemaining !== undefined ? String(vars.daysRemaining) : '0'
    );
}

export async function fetchCalendarEmailStatus(
  schoolId?: string
): Promise<CalendarEmailProviderStatus> {
  try {
    const qs = schoolId ? `?schoolId=${encodeURIComponent(schoolId)}` : '';
    const res = await fetch(`/api/calendar/email-status${qs}`);
    if (!res.ok) {
      return { configured: false, provider: 'none', source: 'none', senderConfigured: false };
    }
    return (await res.json()) as CalendarEmailProviderStatus;
  } catch {
    return { configured: false, provider: 'none', source: 'none', senderConfigured: false };
  }
}

export async function fetchAdminSmtpStatus(schoolId?: string): Promise<AdminSmtpStatus> {
  const fallback: AdminSmtpStatus = {
    configured: false,
    provider: 'none',
    source: 'none',
    senderConfigured: false,
    smtpHost: '',
    smtpPort: 587,
    smtpSecure: false,
    smtpUser: '',
    smtpUserMasked: '',
    fromAddress: '',
    fromEmailExact: '',
    hasSavedPassword: false,
    updatedAtIso: '',
    updatedByEmail: '',
  };
  try {
    const idToken = await auth.currentUser?.getIdToken().catch(() => null);
    if (!idToken) return fallback;
    const qs = schoolId ? `?schoolId=${encodeURIComponent(schoolId)}` : '';
    const res = await fetch(`/api/admin/smtp-status${qs}`, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!res.ok) return fallback;
    return { ...fallback, ...((await res.json()) as Partial<AdminSmtpStatus>) };
  } catch {
    return fallback;
  }
}

export async function saveAdminSmtpConfig(params: {
  schoolId: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPass?: string;
  smtpFrom?: string;
}): Promise<{ ok: boolean; message: string; status: AdminSmtpStatus }> {
  const idToken = await auth.currentUser?.getIdToken().catch(() => null);
  if (!idToken) {
    throw new Error('Autenticação expirada. Faça login novamente para salvar o SMTP.');
  }
  const res = await fetch('/api/admin/smtp-config', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(params),
  });
  const payload = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    message?: string;
    error?: string;
    status?: AdminSmtpStatus;
  };
  if (!res.ok || !payload.status) {
    throw new Error(payload.error || 'Falha ao salvar as credenciais SMTP da escola.');
  }
  return {
    ok: Boolean(payload.ok),
    message: payload.message || 'Credenciais SMTP salvas com sucesso.',
    status: payload.status,
  };
}

export async function deleteAdminSmtpConfig(schoolId: string): Promise<{
  ok: boolean;
  message: string;
  status: AdminSmtpStatus;
}> {
  const idToken = await auth.currentUser?.getIdToken().catch(() => null);
  if (!idToken) {
    throw new Error('Autenticação expirada. Faça login novamente.');
  }
  const res = await fetch(`/api/admin/smtp-config?schoolId=${encodeURIComponent(schoolId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${idToken}` },
  });
  const payload = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    message?: string;
    error?: string;
    status?: AdminSmtpStatus;
  };
  if (!res.ok || !payload.status) {
    throw new Error(payload.error || 'Falha ao reverter as credenciais SMTP personalizadas.');
  }
  return {
    ok: Boolean(payload.ok),
    message: payload.message || 'Configuração SMTP revertida para o padrão do servidor (.env).',
    status: payload.status,
  };
}

export async function verifyOrTestAdminSmtp(params: {
  schoolId: string;
  schoolName?: string;
  mode: 'verify' | 'send_test';
  testEmail?: string;
  senderDisplayName?: string;
  replyTo?: string;
  smtpOverride?: AdminSmtpOverridePayload;
}): Promise<{ ok: boolean; message: string; provider?: string; sentTo?: string }> {
  const idToken = await auth.currentUser?.getIdToken().catch(() => null);
  if (!idToken) {
    throw new Error('Autenticação expirada. Faça login novamente para testar o SMTP.');
  }
  const res = await fetch('/api/admin/smtp-verify-test', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(params),
  });
  const payload = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    message?: string;
    error?: string;
    provider?: string;
    sentTo?: string;
  };
  if (!res.ok) {
    throw new Error(payload.error || 'Falha ao validar o serviço SMTP configurado.');
  }
  return {
    ok: Boolean(payload.ok),
    message: payload.message || 'Operação SMTP concluída.',
    provider: payload.provider,
    sentTo: payload.sentTo,
  };
}

export async function sendRemunerationTemplateEmail(params: {
  schoolId: string;
  schoolName?: string;
  templateName: string;
  categoryLabel: string;
  subject: string;
  messageBody: string;
  recipientName: string;
  recipientEmail: string;
  senderDisplayName?: string;
  replyTo?: string;
}): Promise<{ ok: boolean; message: string; provider?: string; sentTo?: string }> {
  const idToken = await auth.currentUser?.getIdToken().catch(() => null);
  if (!idToken) {
    throw new Error('Autenticação expirada. Faça login novamente para disparar o e-mail.');
  }
  const res = await fetch('/api/remuneration/send-email', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(params),
  });
  const payload = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    message?: string;
    error?: string;
    provider?: string;
    sentTo?: string;
  };
  if (!res.ok) {
    throw new Error(
      payload.error || 'Falha ao disparar o e-mail de remuneração pedagógica.'
    );
  }
  return {
    ok: Boolean(payload.ok),
    message: payload.message || `E-mail de remuneração enviado para ${params.recipientEmail}.`,
    provider: payload.provider,
    sentTo: payload.sentTo,
  };
}

export async function dispatchCalendarReminderRule(params: {
  rule: TeacherCalendarReminderRule;
  config: SchoolCalendarRemindersConfig;
  calendar: SchoolCalendarConfig;
  session: UserSessionProfile;
  operators: OperatorAccount[];
  triggerSource: 'scheduled' | 'manual';
  targetDateKey: string;
  semesterContext?: TermEndMatch;
}): Promise<{
  updatedConfig: SchoolCalendarRemindersConfig;
  dispatchLog: TeacherCalendarReminderDispatchLog;
}> {
  const {
    rule,
    config,
    calendar,
    session,
    operators,
    triggerSource,
    targetDateKey,
    semesterContext,
  } = params;

  const now = new Date();
  const schoolName = session.schoolName || 'Unidade Escolar';
  const recipients = resolveReminderRecipients(rule, operators);
  const nearestTerm =
    semesterContext ||
    getUpcomingTermEndMatches(calendar, rule.daysBeforeTermEnd, now).find((m) => m.diffDays >= 0) ||
    getUpcomingTermEndMatches(calendar, rule.daysBeforeTermEnd, now)[0];

  const vars = {
    schoolName,
    ruleTitle: rule.title,
    dateLabel: formatYmdPtBr(toLocalYmd(now)),
    timeLabel: rule.triggerTime || toLocalHhMm(now),
    semesterName: nearestTerm?.semester.name || 'Bimestre Atual',
    termEndDateLabel: nearestTerm?.endDateFormatted || formatYmdPtBr(toLocalYmd(now)),
    daysRemaining: nearestTerm ? Math.max(0, nearestTerm.diffDays) : rule.daysBeforeTermEnd,
  };

  const defaultSubject =
    rule.type === 'term_end'
      ? `Lembrete: Encerramento de ${vars.semesterName} em ${vars.termEndDateLabel} — ${schoolName}`
      : `Lembrete de Registro de Ponto Docente (${vars.dateLabel}) — ${schoolName}`;

  const defaultBody =
    rule.type === 'term_end'
      ? `Prezado(a) professor(a), o ${vars.semesterName} encerra em ${vars.termEndDateLabel} (faltam ${vars.daysRemaining} dia(s)). Conclua o lançamento de frequências, notas e fechamento pedagógico dentro do prazo do Calendário Escolar.`
      : `Prezado(a) professor(a), este é um lembrete automático de registro de ponto e lançamento da chamada diária referente ao dia letivo ${vars.dateLabel} (${vars.timeLabel}).`;

  const resolvedSubject = formatReminderTemplate(rule.subject.trim() || defaultSubject, vars);
  const resolvedBody = formatReminderTemplate(rule.messageBody.trim() || defaultBody, vars);

  const wantsPush = rule.channel === 'push' || rule.channel === 'email_and_push';
  const wantsEmail = rule.channel === 'email' || rule.channel === 'email_and_push';

  let pushDispatched = false;
  let emailSentCount = 0;
  let emailFailedCount = 0;
  let emailErrorDetail = '';

  if (wantsPush) {
    PushNotificationService.notifyTeacherCalendarReminder({
      title: resolvedSubject,
      body: resolvedBody,
      reminderType: rule.type,
      schoolName,
      actionTaken:
        recipients.length > 0
          ? `Push docente (${recipients.length} professor(es) no escopo)`
          : 'Notificação Push docente disparada',
      tag: `cal-rem-${rule.id}-${targetDateKey}`,
    });
    pushDispatched = true;
  }

  if (wantsEmail) {
    if (recipients.length === 0) {
      emailErrorDetail = 'Nenhum professor ativo com e-mail válido no público selecionado.';
    } else {
      const idToken = await auth.currentUser?.getIdToken().catch(() => null);
      if (!idToken) {
        emailErrorDetail = 'Token de autenticação indisponível para envio de e-mail.';
      } else {
        try {
          const emailPolicy = config.emailDispatchPolicy;
          const emailRes = await fetch('/api/calendar/send-teacher-reminder-email', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            body: JSON.stringify({
              schoolId: session.schoolId || config.schoolId,
              schoolName,
              ruleTitle: rule.title,
              reminderType: rule.type,
              subject: resolvedSubject,
              messageBody: resolvedBody,
              senderDisplayName: emailPolicy?.senderDisplayName || schoolName,
              replyTo: emailPolicy?.smtpReplyTo || '',
              recipients: recipients.map((r) => ({ name: r.name, email: r.email })),
            }),
          });
          const payload = (await emailRes.json().catch(() => ({}))) as {
            sentCount?: number;
            failedCount?: number;
            error?: string;
            provider?: string;
          };
          if (!emailRes.ok) {
            emailErrorDetail =
              payload.error || 'Falha ao enviar lembretes por e-mail no servidor.';
          } else {
            emailSentCount = Number(payload.sentCount || 0);
            emailFailedCount = Number(payload.failedCount || 0);
          }
        } catch (err) {
          emailErrorDetail =
            err instanceof Error ? err.message : 'Erro de rede ao enviar lembretes por e-mail.';
        }
      }
    }
  }

  let status: 'sent' | 'partial' | 'error' = 'sent';
  const details: string[] = [];

  if (wantsPush && pushDispatched) {
    details.push('Push entregue no app/navegador');
  }
  if (wantsEmail) {
    if (emailErrorDetail) {
      details.push(`E-mail: ${emailErrorDetail}`);
      status = wantsPush && pushDispatched ? 'partial' : 'error';
    } else if (emailFailedCount > 0) {
      details.push(
        `E-mail: ${emailSentCount} enviado(s), ${emailFailedCount} falha(s)`
      );
      status = emailSentCount > 0 ? 'partial' : 'error';
    } else {
      details.push(`E-mail enviado para ${emailSentCount} destinatário(s)`);
    }
  }

  const emailsPreview = recipients
    .slice(0, 3)
    .map((r) => r.email)
    .join(', ')
    .concat(recipients.length > 3 ? ` (+${recipients.length - 3})` : '');

  const dispatchLog: TeacherCalendarReminderDispatchLog = {
    id: `rem-log-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    ruleId: rule.id,
    ruleTitle: rule.title,
    type: rule.type,
    channel: rule.channel,
    triggerSource,
    targetDateKey,
    recipientsCount: recipients.length,
    recipientEmailsPreview: emailsPreview.slice(0, 240) || 'Equipe docente',
    status,
    statusDetail: details.join(' · ').slice(0, 240),
    dispatchedByEmail: session.email,
    dispatchedAtIso: now.toISOString(),
  };

  const nextRules = config.rules.map((r) =>
    r.id === rule.id
      ? {
          ...r,
          ...(triggerSource === 'scheduled' ? { lastTriggeredKey: targetDateKey } : {}),
          lastTriggeredAtIso: now.toISOString(),
        }
      : r
  );

  const nextConfig: SchoolCalendarRemindersConfig = {
    ...config,
    schoolId: session.schoolId || config.schoolId || '',
    rules: nextRules,
    recentDispatches: [dispatchLog, ...(config.recentDispatches || [])].slice(0, 30),
    updatedByEmail: session.email,
    updatedAt: now.toISOString(),
  };

  StorageService.saveSchoolCalendarReminders(nextConfig);

  if (
    session.role === 'admin' &&
    session.schoolId &&
    session.schoolId !== 'legacy-lock'
  ) {
    await AuthRbacService.saveSchoolCalendarReminders(session, nextConfig, {
      skipAuditLog: triggerSource === 'scheduled',
    });
  }

  return { updatedConfig: nextConfig, dispatchLog };
}

let evaluationInFlight = false;

function getTeacherSeenStorageKey(schoolId: string, uid: string): string {
  return `eduradar_teacher_cal_push_seen_v1_${schoolId}_${uid}`;
}

function readSeenKeys(storageKey: string): Record<string, string> {
  try {
    const raw = localStorage.getItem(storageKey);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function writeSeenKeys(storageKey: string, map: Record<string, string>): void {
  try {
    const entries = Object.entries(map).slice(-60);
    localStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Ignore quota errors
  }
}

export async function evaluateAndTriggerDueCalendarReminders(params: {
  session: UserSessionProfile;
  calendar: SchoolCalendarConfig;
  config: SchoolCalendarRemindersConfig;
  operators: OperatorAccount[];
  now?: Date;
}): Promise<void> {
  if (evaluationInFlight) return;
  const { session, calendar, config, operators } = params;
  if (!config.enabled || !Array.isArray(config.rules) || config.rules.length === 0) {
    return;
  }

  const now = params.now || new Date();
  const todayYmd = toLocalYmd(now);
  const currentHhMm = toLocalHhMm(now);
  const dow = now.getDay();

  evaluationInFlight = true;
  try {
    // Operator/Teacher session: deliver local push notifications directly when rules target them
    if (session.role === 'operator') {
      const seenKey = getTeacherSeenStorageKey(session.schoolId || 'default', session.uid);
      const seenMap = readSeenKeys(seenKey);
      let seenChanged = false;

      for (const rule of config.rules) {
        if (!rule.enabled) continue;
        if (rule.channel === 'email') continue;
        if (!isOperatorTargetedByRule(rule, session, operators)) continue;

        if (rule.type === 'attendance_clock') {
          const dayMatches =
            rule.clockScheduleMode === 'weekdays_custom'
              ? rule.customWeekdays.includes(dow)
              : StorageService.evaluateCalendarDate(todayYmd, calendar).isSchoolDay;
          if (!dayMatches) continue;
          if (currentHhMm < (rule.triggerTime || '07:15')) continue;

          const targetKey = `clock_${rule.id}_${todayYmd}`;
          if (seenMap[targetKey]) continue;

          const vars = {
            schoolName: session.schoolName || 'Unidade Escolar',
            ruleTitle: rule.title,
            dateLabel: formatYmdPtBr(todayYmd),
            timeLabel: rule.triggerTime || currentHhMm,
          };
          const title = formatReminderTemplate(
            rule.subject.trim() || `Registro de Ponto Docente (${vars.dateLabel})`,
            vars
          );
          const body = formatReminderTemplate(
            rule.messageBody.trim() ||
              `Lembrete do Calendário Escolar: registre seu ponto e a frequência da turma no dia letivo ${vars.dateLabel} (${vars.timeLabel}).`,
            vars
          );
          PushNotificationService.notifyTeacherCalendarReminder({
            title,
            body,
            reminderType: 'attendance_clock',
            schoolName: session.schoolName,
            tag: targetKey,
          });
          seenMap[targetKey] = now.toISOString();
          seenChanged = true;
        } else {
          // term_end
          if (currentHhMm < (rule.triggerTime || '08:00')) continue;
          const matches = getUpcomingTermEndMatches(
            calendar,
            rule.daysBeforeTermEnd,
            now
          ).filter((m) => m.isDueInWindow);

          for (const match of matches) {
            const targetKey = `term_${rule.id}_${match.semester.id}_${todayYmd}`;
            if (seenMap[targetKey]) continue;

            const vars = {
              schoolName: session.schoolName || 'Unidade Escolar',
              ruleTitle: rule.title,
              dateLabel: formatYmdPtBr(todayYmd),
              timeLabel: rule.triggerTime || currentHhMm,
              semesterName: match.semester.name,
              termEndDateLabel: match.endDateFormatted,
              daysRemaining: match.diffDays,
            };
            const title = formatReminderTemplate(
              rule.subject.trim() ||
                `Encerramento de ${vars.semesterName} (${vars.termEndDateLabel})`,
              vars
            );
            const body = formatReminderTemplate(
              rule.messageBody.trim() ||
                `Faltam ${vars.daysRemaining} dia(s) para o encerramento de ${vars.semesterName} (${vars.termEndDateLabel}). Finalize os lançamentos de frequência e notas.`,
              vars
            );
            PushNotificationService.notifyTeacherCalendarReminder({
              title,
              body,
              reminderType: 'term_end',
              schoolName: session.schoolName,
              tag: targetKey,
            });
            seenMap[targetKey] = now.toISOString();
            seenChanged = true;
          }
        }
      }

      if (seenChanged) {
        writeSeenKeys(seenKey, seenMap);
      }
      return;
    }

    // Administrator session: evaluate active rules, enforce SMTP time windows, send push + server email, and persist dispatch record
    const emailPolicy = config.emailDispatchPolicy || createDefaultEmailDispatchPolicy();
    const zonedNow = getZonedClockInfo(now, emailPolicy.timezone);
    const zonedYmd = zonedNow.ymd;
    const zonedHhMm = zonedNow.hhMm;
    const zonedDow = zonedNow.dow;
    const isSchoolDayInCal = StorageService.evaluateCalendarDate(zonedYmd, calendar).isSchoolDay;

    let workingConfig = config;
    for (const rule of workingConfig.rules) {
      if (!rule.enabled) continue;

      const usesEmail = rule.channel === 'email' || rule.channel === 'email_and_push';
      const matchingEmailWindows = usesEmail
        ? findMatchingEmailWindows(emailPolicy, rule.type, zonedHhMm, zonedDow)
        : [];
      const blockedByTimeWindow =
        usesEmail && emailPolicy.enforceTimeWindows && matchingEmailWindows.length === 0;
      const blockedByHolidayPolicy =
        usesEmail &&
        emailPolicy.respectSchoolHolidays &&
        rule.type === 'attendance_clock' &&
        !isSchoolDayInCal;

      if (blockedByTimeWindow || blockedByHolidayPolicy) {
        continue;
      }

      if (rule.type === 'attendance_clock') {
        const dayMatches =
          rule.clockScheduleMode === 'weekdays_custom'
            ? rule.customWeekdays.includes(zonedDow)
            : isSchoolDayInCal;
        if (!dayMatches) continue;
        if (zonedHhMm < (rule.triggerTime || '07:15')) continue;

        const targetKey = `clock_${zonedYmd}`;
        if (rule.lastTriggeredKey === targetKey) continue;

        const result = await dispatchCalendarReminderRule({
          rule,
          config: workingConfig,
          calendar,
          session,
          operators,
          triggerSource: 'scheduled',
          targetDateKey: targetKey,
        });
        workingConfig = result.updatedConfig;
      } else {
        if (zonedHhMm < (rule.triggerTime || '08:00')) continue;
        const matches = getUpcomingTermEndMatches(
          calendar,
          rule.daysBeforeTermEnd,
          now
        ).filter((m) => m.isDueInWindow);

        for (const match of matches) {
          const targetKey = `term_${match.semester.id}_${zonedYmd}`;
          const latestRule =
            workingConfig.rules.find((r) => r.id === rule.id) || rule;
          if (latestRule.lastTriggeredKey === targetKey) continue;

          const result = await dispatchCalendarReminderRule({
            rule: latestRule,
            config: workingConfig,
            calendar,
            session,
            operators,
            triggerSource: 'scheduled',
            targetDateKey: targetKey,
            semesterContext: match,
          });
          workingConfig = result.updatedConfig;
        }
      }
    }
  } catch (err) {
    console.warn('Erro ao avaliar lembretes automáticos do calendário:', err);
  } finally {
    evaluationInFlight = false;
  }
}
