import {
  FollowUpReminder,
  FollowUpReminderChannel,
  FollowUpReminderStatus,
  SchoolWhatsAppChannelConfig,
  StructuredMessageCategory,
  Student,
  WhatsAppAutomationConfig,
  WhatsAppConnectionMode,
  WhatsAppDispatchLog,
  WhatsAppDispatchStatus,
  WhatsAppTriggerSource,
} from '../types';
import { PushNotificationService } from './pushNotificationService';

const CONFIG_KEY = 'eduradar_whatsapp_config_v1';
const LOGS_KEY = 'eduradar_whatsapp_logs_v1';
const REMINDERS_KEY = 'eduradar_followup_reminders_v1';
const CHANNEL_CONFIG_KEY = 'eduradar_whatsapp_channel_v1';

let activeSchoolId: string | null = null;
let activeSchoolName: string | null = null;

function scopedKey(base: string): string {
  return activeSchoolId ? `${base}__${activeSchoolId}` : `${base}__unauth`;
}

export const DEFAULT_RED_TEMPLATE = `🚨 *ALERTA DE FREQUÊNCIA ESCOLAR — {{escola}}*

Olá, *{{responsavel}}*. Identificamos que o(a) estudante *{{aluno}}* ({{turma}}) atingiu o nível *Semáforo Vermelho* (Risco Crítico de Evasão), com *{{frequencia}}%* de frequência e *{{faltas}} faltas acumuladas*.

Pedimos que entre em contato urgente com a coordenação pedagógica ou responda esta mensagem informando o motivo das ausências para evitarmos o acionamento da Rede de Proteção (FICAI / Conselho Tutelar).`;

export const DEFAULT_FOLLOWUP_TEMPLATE = `📋 *ACOMPANHAMENTO PREVENTIVO 24H — {{escola}}*

Olá, *{{responsavel}}*. Completaram-se *{{horas}}h* desde a falta não justificada do(a) estudante *{{aluno}}* ({{turma}}) registrada em *{{data_falta}}*.

Nossa equipe escolar está realizando acompanhamento proativo. Caso haja atestado médico, imprevisto de transporte ou situação familiar, por favor responda esta mensagem para registrarmos a justificativa.`;

export const DEFAULT_WHATSAPP_CONFIG: WhatsAppAutomationConfig = {
  autoSendOnRedAlert: true,
  includeSecondaryContact: true,
  includePedemeiaWarning: true,
  cooldownHours: 24,
  schoolSenderName: 'EDURADAR - Gestão e controle educacional',
  messageTemplateRed: DEFAULT_RED_TEMPLATE,
  autoSchedule24hFollowUp: true,
  followUpDelayHours: 24,
  followUpChannel: 'whatsapp_and_team',
  followUpAssigneeRole: 'Orientação Pedagógica / Busca Ativa',
  followUpTemplate: DEFAULT_FOLLOWUP_TEMPLATE,
  autoReplyJustifyEnabled: true,
};

export const DEFAULT_CHANNEL_CONFIG: SchoolWhatsAppChannelConfig = {
  schoolId: 'local-school',
  connectionMode: 'whatsapp_web_mirror',
  mirrorPhone: '',
  mirrorDeviceName: 'Celular Secretaria / Direção',
  mirrorSessionStatus: 'awaiting_qr',
  mirrorConnectedAtIso: '',
  businessVerifiedName: '',
  businessPhoneNumber: '',
  businessPhoneNumberId: '',
  wabaId: '',
  apiVersion: 'v21.0',
  activeAgentName: 'Orientação Pedagógica',
  activeAgentRole: 'Busca Ativa Escolar',
};

export interface StructuredAgentCategoryMeta {
  id: StructuredMessageCategory;
  label: string;
  shortTag: string;
  description: string;
}

export const STRUCTURED_AGENT_CATEGORIES: StructuredAgentCategoryMeta[] = [
  {
    id: 'aviso_faltas',
    label: 'Aviso de Faltas & Frequência',
    shortTag: 'Frequência',
    description: 'Informa o percentual atualizado, total de ausências e solicita justificativa.',
  },
  {
    id: 'busca_ativa_convocacao',
    label: 'Convocação Busca Ativa',
    shortTag: 'Busca Ativa',
    description: 'Convida o responsável para atendimento presencial com a coordenação.',
  },
  {
    id: 'visita_domiciliar',
    label: 'Aviso de Visita Domiciliar',
    shortTag: 'Visita',
    description: 'Comunica agenda de visita da equipe de assistência e orientação familiar.',
  },
  {
    id: 'pe_de_meia',
    label: 'Alerta Pé-de-Meia (80%)',
    shortTag: 'Pé-de-Meia',
    description: 'Alerta preventivo sobre a frequência mínima de 80% (Lei 14.818/24).',
  },
  {
    id: 'justificativa_documentos',
    label: 'Solicitação de Atestado / Docs',
    shortTag: 'Atestado',
    description: 'Solicita envio ou entrega presencial de atestado médico ou comprovante.',
  },
  {
    id: 'elogio_retorno',
    label: 'Boas-Vindas & Retorno',
    shortTag: 'Retorno',
    description: 'Reforço positivo pelo retorno do estudante às aulas e engajamento familiar.',
  },
];

function computeEffectiveReminderStatus(reminder: FollowUpReminder): FollowUpReminderStatus {
  if (reminder.status === 'scheduled' && new Date(reminder.scheduledForIso).getTime() <= Date.now()) {
    return 'due';
  }
  return reminder.status;
}

function formatAbsenceDateBr(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return isoDate;
}

type StoreListener = () => void;
const listeners: Set<StoreListener> = new Set();

function notifyListeners() {
  listeners.forEach((fn) => fn());
}

export function formatBrazilianPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 11);
  if (digits.length === 0) return '';
  if (digits.length <= 2) return `(${digits}`;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7, 11)}`;
}

export function isValidBrazilianPhone(phone?: string): boolean {
  if (!phone) return false;
  const digits = phone.replace(/\D/g, '');
  return digits.length === 10 || digits.length === 11;
}

export function normalizeBrazilianWhatsAppDigits(phone?: string): string {
  const digits = (phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('55') && (digits.length === 12 || digits.length === 13)) {
    return digits;
  }
  return `55${digits}`;
}

export function buildWhatsAppWebUrl(
  phone: string,
  text: string,
  target: 'web' | 'wa_me' = 'web'
): string {
  const fullDigits = normalizeBrazilianWhatsAppDigits(phone);
  const encodedText = encodeURIComponent(text || '');
  if (!fullDigits) {
    return target === 'web'
      ? `https://web.whatsapp.com/`
      : `https://wa.me/?text=${encodedText}`;
  }
  if (target === 'wa_me') {
    return `https://wa.me/${fullDigits}?text=${encodedText}`;
  }
  return `https://web.whatsapp.com/send?phone=${fullDigits}&text=${encodedText}`;
}

function generateMockWamid(phone: string): string {
  const digits = phone.replace(/\D/g, '') || '5511999999999';
  const rand = Math.random().toString(36).substring(2, 10).toUpperCase();
  return `wamid.HBgMNT${digits.slice(-8)}UCABIY${rand}`;
}

export const WhatsappAutomationService = {
  setActiveSchool(schoolId: string | null, schoolName?: string): void {
    activeSchoolId = schoolId ? schoolId.replace(/[^a-zA-Z0-9_-]/g, '_') : null;
    activeSchoolName = schoolName?.trim() || null;
    notifyListeners();
  },

  subscribe(listener: StoreListener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  getConfig(): WhatsAppAutomationConfig {
    const fallbackConfig: WhatsAppAutomationConfig = activeSchoolName
      ? { ...DEFAULT_WHATSAPP_CONFIG, schoolSenderName: activeSchoolName }
      : DEFAULT_WHATSAPP_CONFIG;
    try {
      const raw = localStorage.getItem(scopedKey(CONFIG_KEY));
      if (!raw) return fallbackConfig;
      return { ...fallbackConfig, ...JSON.parse(raw) };
    } catch {
      return fallbackConfig;
    }
  },

  updateConfig(partial: Partial<WhatsAppAutomationConfig>): WhatsAppAutomationConfig {
    const next = { ...this.getConfig(), ...partial };
    try {
      localStorage.setItem(scopedKey(CONFIG_KEY), JSON.stringify(next));
    } catch (e) {
      console.error('Failed to save WhatsApp config', e);
    }
    notifyListeners();
    return next;
  },

  getChannelConfig(): SchoolWhatsAppChannelConfig {
    const base: SchoolWhatsAppChannelConfig = {
      ...DEFAULT_CHANNEL_CONFIG,
      schoolId: activeSchoolId || 'local-school',
      businessVerifiedName: activeSchoolName || DEFAULT_CHANNEL_CONFIG.businessVerifiedName,
    };
    try {
      const raw = localStorage.getItem(scopedKey(CHANNEL_CONFIG_KEY));
      if (!raw) return base;
      return { ...base, ...JSON.parse(raw) };
    } catch {
      return base;
    }
  },

  updateChannelConfig(
    partial: Partial<SchoolWhatsAppChannelConfig>
  ): SchoolWhatsAppChannelConfig {
    const next: SchoolWhatsAppChannelConfig = {
      ...this.getChannelConfig(),
      ...partial,
    };
    try {
      localStorage.setItem(scopedKey(CHANNEL_CONFIG_KEY), JSON.stringify(next));
    } catch (e) {
      console.error('Failed to save WhatsApp channel config', e);
    }
    notifyListeners();
    return next;
  },

  setChannelConfigFromRemote(remote: SchoolWhatsAppChannelConfig): void {
    try {
      localStorage.setItem(scopedKey(CHANNEL_CONFIG_KEY), JSON.stringify(remote));
    } catch (e) {
      console.error('Failed to sync remote WhatsApp channel config', e);
    }
    notifyListeners();
  },

  buildStructuredAgentMessage(params: {
    student: Student;
    category: StructuredMessageCategory;
    agentName: string;
    agentRole: string;
    schoolName: string;
    customContext?: string;
    useSecondaryGuardian?: boolean;
  }): string {
    const {
      student,
      category,
      agentName,
      agentRole,
      schoolName,
      customContext,
      useSecondaryGuardian,
    } = params;

    const rawGuardian =
      useSecondaryGuardian && student.guardianSecondaryName
        ? student.guardianSecondaryName
        : student.guardianName;
    const guardianFirst =
      rawGuardian.split('(')[0].trim().split(' ')[0] || rawGuardian || 'Responsável';
    const cleanSchool = schoolName.trim() || 'Coordenação Escolar';
    const cleanAgent = agentName.trim() || 'Agente Escolar';
    const cleanRole = agentRole.trim() || 'Orientação Educacional';
    const contextBlock = customContext?.trim()
      ? `\n\n📌 *Detalhe adicional:* ${customContext.trim()}`
      : '';

    const studentMeta = `• Estudante: *${student.name}* (${student.grade} · RA ${student.ra})\n• Frequência atual: *${student.attendanceRate.toFixed(
      1
    )}%* (${student.totalAbsences} faltas no ciclo / ${
      student.consecutiveAbsences
    } seguidas)`;

    switch (category) {
      case 'busca_ativa_convocacao':
        return `🏫 *COMUNICADO OFICIAL DE BUSCA ATIVA — ${cleanSchool}*\n\nOlá, *${guardianFirst}*. Aqui é *${cleanAgent}* (${cleanRole}).\n\nPrecisamos conversar com atenção sobre a frequência recente do(a) estudante:\n${studentMeta}\n\n📅 *Solicitação:* Pedimos seu comparecimento ou retorno por esta conversa para alinharmos o retorno seguro às aulas e evitarmos encaminhamento à Rede de Proteção (FICAI).${contextBlock}\n\nPor favor, confirme o melhor horário para falarmos hoje.\n_${cleanAgent} · ${cleanSchool}_`;

      case 'visita_domiciliar':
        return `🤝 *PROGRAMAÇÃO DE VISITA DOMICILIAR — ${cleanSchool}*\n\nOlá, *${guardianFirst}*. Aqui é *${cleanAgent}* (${cleanRole}).\n\nNossa equipe de acompanhamento estudantil está à disposição para apoiar a família de:\n${studentMeta}\n\n🏡 Gostaríamos de confirmar a disponibilidade para uma breve visita domiciliar de acolhimento e escuta ou atendimento na escola.${contextBlock}\n\nResponda por aqui para combinarmos o horário.\n_${cleanAgent} · ${cleanSchool}_`;

      case 'pe_de_meia':
        return `🎓 *ORIENTAÇÃO PROGRAMA PÉ-DE-MEIA — ${cleanSchool}*\n\nOlá, *${guardianFirst}*. Aqui é *${cleanAgent}* (${cleanRole}).\n\nAcompanhamos o cumprimento dos critérios de frequência mensal (mínimo de *80%*, Lei nº 14.818/24):\n${studentMeta}\n\n⚠️ É importante garantir a presença nas próximas aulas ou apresentar justificativa legal (atestado) para não haver bloqueio do benefício.${contextBlock}\n\nConte conosco para qualquer orientação!\n_${cleanAgent} · ${cleanSchool}_`;

      case 'justificativa_documentos':
        return `📄 *SOLICITAÇÃO DE JUSTIFICATIVA / DOCUMENTO — ${cleanSchool}*\n\nOlá, *${guardianFirst}*. Aqui é *${cleanAgent}* (${cleanRole}).\n\nIdentificamos faltas recentes em aberto para:\n${studentMeta}\n\n📝 Caso o(a) estudante tenha se ausentado por motivo de saúde ou força maior, pedimos que envie a foto do atestado ou entregue o documento na secretaria para abono.${contextBlock}\n\n_${cleanAgent} · ${cleanSchool}_`;

      case 'elogio_retorno':
        return `🌟 *ACOMPANHAMENTO POSITIVO & RETORNO — ${cleanSchool}*\n\nOlá, *${guardianFirst}*! Aqui é *${cleanAgent}* (${cleanRole}).\n\nGostaríamos de agradecer pela parceria da família e registrar a retomada da frequência de:\n${studentMeta}\n\nSeguimos à disposição para manter o vínculo e o bom desempenho escolar.${contextBlock}\n\n_${cleanAgent} · ${cleanSchool}_`;

      case 'aviso_faltas':
      default:
        return `📋 *COMUNICADO DE FREQUÊNCIA ESCOLAR — ${cleanSchool}*\n\nOlá, *${guardianFirst}*. Aqui é *${cleanAgent}* (${cleanRole}).\n\nCompartilhamos a atualização de frequência escolar:\n${studentMeta}\n\nPedimos a gentileza de confirmar se está tudo bem com o(a) estudante e, se houver justificativa para as ausências, responder esta mensagem.${contextBlock}\n\n_${cleanAgent} · ${cleanSchool}_`;
    }
  },

  resetDefaultTemplate(): WhatsAppAutomationConfig {
    return this.updateConfig({ messageTemplateRed: DEFAULT_RED_TEMPLATE });
  },

  resetDefaultFollowUpTemplate(): WhatsAppAutomationConfig {
    return this.updateConfig({ followUpTemplate: DEFAULT_FOLLOWUP_TEMPLATE });
  },

  getLogs(): WhatsAppDispatchLog[] {
    if (!activeSchoolId) return [];
    try {
      const raw = localStorage.getItem(scopedKey(LOGS_KEY));
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  },

  saveLogs(logs: WhatsAppDispatchLog[]): void {
    try {
      localStorage.setItem(scopedKey(LOGS_KEY), JSON.stringify(logs));
    } catch (e) {
      console.error('Failed to save WhatsApp logs', e);
    }
    notifyListeners();
  },

  clearLogs(): void {
    this.saveLogs([]);
  },

  formatMessage(student: Student, customConfig?: WhatsAppAutomationConfig): string {
    const config = customConfig || this.getConfig();
    const guardianFirst = student.guardianName.split('(')[0].trim().split(' ')[0] || student.guardianName;

    let rendered = config.messageTemplateRed
      .replace(/\{\{responsavel\}\}/g, guardianFirst)
      .replace(/\{\{aluno\}\}/g, student.name)
      .replace(/\{\{turma\}\}/g, student.grade)
      .replace(/\{\{frequencia\}\}/g, student.attendanceRate.toFixed(1))
      .replace(/\{\{faltas\}\}/g, String(student.totalAbsences))
      .replace(/\{\{consecutivas\}\}/g, String(student.consecutiveAbsences))
      .replace(/\{\{escola\}\}/g, config.schoolSenderName);

    if (config.includePedemeiaWarning && student.grade.includes('EM')) {
      rendered +=
        '\n\n⚠️ *Aviso Pé-de-Meia (Lei nº 14.818/24):* Frequência abaixo de 80% pode bloquear o recebimento do incentivo mensal.';
    }

    return rendered;
  },

  formatFollowUpMessage(
    student: Pick<Student, 'name' | 'grade' | 'guardianName' | 'attendanceRate' | 'totalAbsences'>,
    absenceDate: string,
    delayHours: number = 24,
    customConfig?: WhatsAppAutomationConfig
  ): string {
    const config = customConfig || this.getConfig();
    const guardianFirst = student.guardianName.split('(')[0].trim().split(' ')[0] || student.guardianName;
    const formattedDate = formatAbsenceDateBr(absenceDate);

    return (config.followUpTemplate || DEFAULT_FOLLOWUP_TEMPLATE)
      .replace(/\{\{responsavel\}\}/g, guardianFirst)
      .replace(/\{\{aluno\}\}/g, student.name)
      .replace(/\{\{turma\}\}/g, student.grade)
      .replace(/\{\{data_falta\}\}/g, formattedDate)
      .replace(/\{\{horas\}\}/g, String(delayHours))
      .replace(/\{\{frequencia\}\}/g, student.attendanceRate.toFixed(1))
      .replace(/\{\{faltas\}\}/g, String(student.totalAbsences))
      .replace(/\{\{escola\}\}/g, config.schoolSenderName);
  },

  getReminders(): FollowUpReminder[] {
    if (!activeSchoolId) return [];
    try {
      const raw = localStorage.getItem(scopedKey(REMINDERS_KEY));
      if (!raw) return [];
      const source: FollowUpReminder[] = JSON.parse(raw);
      if (!Array.isArray(source)) return [];

      const statusOrder: Record<FollowUpReminderStatus, number> = {
        due: 0,
        scheduled: 1,
        completed: 2,
        cancelled: 3,
      };

      return source
        .map((r) => ({
          ...r,
          status: computeEffectiveReminderStatus(r),
        }))
        .sort((a, b) => {
          const orderDiff = statusOrder[a.status] - statusOrder[b.status];
          if (orderDiff !== 0) return orderDiff;
          return new Date(a.scheduledForIso).getTime() - new Date(b.scheduledForIso).getTime();
        });
    } catch {
      return [];
    }
  },

  saveReminders(reminders: FollowUpReminder[]): void {
    try {
      localStorage.setItem(scopedKey(REMINDERS_KEY), JSON.stringify(reminders));
    } catch (e) {
      console.error('Failed to save follow-up reminders', e);
    }
    notifyListeners();
  },

  scheduleFollowUpReminder(
    student: Student,
    params?: {
      absenceDate?: string;
      delayHours?: number;
      channel?: FollowUpReminderChannel;
      assignedRole?: string;
      notes?: string;
      isAutomatic?: boolean;
      attendanceRecordId?: string;
      forceDuplicate?: boolean;
    }
  ): { reminder: FollowUpReminder; created: boolean } {
    const config = this.getConfig();
    const reminders = this.getReminders();
    const absenceDate = params?.absenceDate || new Date().toISOString().split('T')[0];

    if (!params?.forceDuplicate) {
      const existingActive = reminders.find(
        (r) =>
          r.studentId === student.id &&
          r.absenceDate === absenceDate &&
          (r.status === 'scheduled' || r.status === 'due')
      );
      if (existingActive) {
        return { reminder: existingActive, created: false };
      }
    }

    const delayHours = params?.delayHours ?? config.followUpDelayHours ?? 24;
    const now = Date.now();
    const scheduledForIso = new Date(now + delayHours * 3600 * 1000).toISOString();

    const reminder: FollowUpReminder = {
      id: `frem-${now}-${student.id}`,
      studentId: student.id,
      studentName: student.name,
      grade: student.grade,
      guardianName: student.guardianName,
      guardianPhone: student.guardianPhone,
      absenceDate,
      triggeredAtIso: new Date(now).toISOString(),
      scheduledForIso,
      delayHours,
      channel: params?.channel || config.followUpChannel || 'whatsapp_and_team',
      assignedRole:
        params?.assignedRole?.trim() ||
        config.followUpAssigneeRole ||
        'Orientação Pedagógica / Busca Ativa',
      status: delayHours <= 0 ? 'due' : 'scheduled',
      notes:
        params?.notes?.trim() ||
        `Acompanhamento automático ${delayHours}h após falta não justificada em ${formatAbsenceDateBr(absenceDate)}.`,
      isAutomatic: params?.isAutomatic ?? true,
      attendanceRecordId: params?.attendanceRecordId,
    };

    this.saveReminders([reminder, ...reminders]);
    return { reminder, created: true };
  },

  executeFollowUpReminder(
    reminderId: string,
    options?: {
      sendWhatsapp?: boolean;
      actorName?: string;
      customNotes?: string;
      studentOverride?: Student;
    }
  ): { reminder: FollowUpReminder | null; logs: WhatsAppDispatchLog[] } {
    const reminders = this.getReminders();
    const target = reminders.find((r) => r.id === reminderId);
    if (!target) return { reminder: null, logs: [] };

    const studentForDispatch: Student = options?.studentOverride || {
      id: target.studentId,
      name: target.studentName,
      ra: '',
      classId: '',
      grade: target.grade,
      birthDate: '',
      guardianName: target.guardianName,
      guardianRelationship: 'Responsável',
      guardianPhone: target.guardianPhone,
      whatsappOptIn: true,
      address: {
        street: '',
        number: '',
        neighborhood: '',
        city: '',
        zipCode: '',
        lat: 0,
        lng: 0,
      },
      academicAverage: 7,
      consecutiveAbsences: 1,
      monthlyAbsences: 1,
      totalAbsences: 1,
      totalDays: 100,
      attendanceRate: 90,
      alertLevel: 'yellow',
      dropoutProbability: 15,
      ageDistortion: false,
    };

    const shouldSendWhatsapp =
      options?.sendWhatsapp !== undefined
        ? options.sendWhatsapp
        : target.channel === 'whatsapp' || target.channel === 'whatsapp_and_team';

    let createdLogs: WhatsAppDispatchLog[] = [];
    if (shouldSendWhatsapp) {
      const followUpMessage = this.formatFollowUpMessage(
        studentForDispatch,
        target.absenceDate,
        target.delayHours
      );
      createdLogs = this.dispatchRedAlert(studentForDispatch, 'followup_reminder_24h', {
        customMessage: followUpMessage,
      });
    }

    if (target.channel === 'team_alert' || target.channel === 'whatsapp_and_team') {
      PushNotificationService.notifyFollowUpReminder(target, options?.studentOverride);
    }

    const updatedReminder: FollowUpReminder = {
      ...target,
      status: 'completed',
      completedAtIso: new Date().toISOString(),
      completedBy: options?.actorName || target.assignedRole,
      dispatchedLogId: createdLogs[0]?.id || target.dispatchedLogId,
      notes: options?.customNotes ? `${target.notes}\n[Ação] ${options.customNotes}` : target.notes,
    };

    const nextList = reminders.map((r) => (r.id === reminderId ? updatedReminder : r));
    this.saveReminders(nextList);

    return { reminder: updatedReminder, logs: createdLogs };
  },

  executeAllDueReminders(
    students: Student[],
    actorName: string = 'Equipe Escolar'
  ): { executedCount: number; whatsappSentCount: number } {
    const dueList = this.getReminders().filter((r) => r.status === 'due');
    let executedCount = 0;
    let whatsappSentCount = 0;

    dueList.forEach((rem) => {
      const studentObj = students.find((s) => s.id === rem.studentId);
      const res = this.executeFollowUpReminder(rem.id, {
        actorName,
        studentOverride: studentObj,
      });
      if (res.reminder) {
        executedCount += 1;
        whatsappSentCount += res.logs.filter((l) => l.status !== 'failed').length;
      }
    });

    return { executedCount, whatsappSentCount };
  },

  fastForwardReminderToDue(reminderId: string): FollowUpReminder | null {
    const reminders = this.getReminders();
    const target = reminders.find((r) => r.id === reminderId);
    if (!target) return null;

    const updated: FollowUpReminder = {
      ...target,
      scheduledForIso: new Date(Date.now() - 60 * 1000).toISOString(),
      status: 'due',
    };
    this.saveReminders(reminders.map((r) => (r.id === reminderId ? updated : r)));
    return updated;
  },

  rescheduleFollowUpReminder(reminderId: string, extraHours: number = 24): FollowUpReminder | null {
    const reminders = this.getReminders();
    const target = reminders.find((r) => r.id === reminderId);
    if (!target) return null;

    const updated: FollowUpReminder = {
      ...target,
      scheduledForIso: new Date(Date.now() + extraHours * 3600 * 1000).toISOString(),
      status: 'scheduled',
    };
    this.saveReminders(reminders.map((r) => (r.id === reminderId ? updated : r)));
    return updated;
  },

  cancelFollowUpReminder(reminderId: string): FollowUpReminder | null {
    const reminders = this.getReminders();
    const target = reminders.find((r) => r.id === reminderId);
    if (!target) return null;

    const updated: FollowUpReminder = {
      ...target,
      status: 'cancelled',
    };
    this.saveReminders(reminders.map((r) => (r.id === reminderId ? updated : r)));
    return updated;
  },

  completeRemindersByStudentDate(
    studentId: string,
    absenceDate: string,
    actorName: string,
    notes?: string
  ): number {
    const reminders = this.getReminders();
    let completedCount = 0;
    const nowIso = new Date().toISOString();
    const nextList = reminders.map((r) => {
      if (
        r.studentId === studentId &&
        (r.status === 'scheduled' || r.status === 'due') &&
        (r.absenceDate === absenceDate || !absenceDate)
      ) {
        completedCount += 1;
        return {
          ...r,
          status: 'completed' as FollowUpReminderStatus,
          completedAtIso: nowIso,
          completedBy: actorName,
          notes: notes ? `${r.notes}\n[Justificativa WhatsApp] ${notes}` : r.notes,
        };
      }
      return r;
    });
    if (completedCount > 0) {
      this.saveReminders(nextList);
    }
    return completedCount;
  },

  updateLogStatus(logId: string, status: WhatsAppDispatchStatus, familyReply?: string): void {
    const logs = this.getLogs();
    const updated = logs.map((l) =>
      l.id === logId
        ? {
            ...l,
            status,
            ...(familyReply !== undefined ? { familyReply } : {}),
          }
        : l
    );
    this.saveLogs(updated);
  },

  simulateFamilyReply(logId: string, replyText: string): void {
    this.updateLogStatus(logId, 'read', replyText);
  },

  dispatchRedAlert(
    student: Student,
    triggerSource: WhatsAppTriggerSource = 'auto_red_alert',
    options?: {
      customMessage?: string;
      forceEvenIfOptOut?: boolean;
      simulateProgression?: boolean;
    }
  ): WhatsAppDispatchLog[] {
    const config = this.getConfig();
    const logs = this.getLogs();
    const createdLogs: WhatsAppDispatchLog[] = [];
    const now = new Date();
    const timestamp = `${now.toLocaleDateString('pt-BR')} às ${now.toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
    })}`;
    const messagePreview = options?.customMessage || this.formatMessage(student, config);

    // 1. Check LGPD opt-in
    if (student.whatsappOptIn === false && !options?.forceEvenIfOptOut) {
      const blockedLog: WhatsAppDispatchLog = {
        id: `wlog-${Date.now()}-${student.id}-blocked`,
        studentId: student.id,
        studentName: student.name,
        grade: student.grade,
        guardianName: student.guardianName,
        phoneNumber: student.guardianPhone || 'Não informado',
        recipientType: 'primary',
        triggerSource,
        alertLevelAtDispatch: student.alertLevel,
        messagePreview,
        status: 'failed',
        timestamp,
        isoDate: now.toISOString(),
        whatsappMessageId: generateMockWamid(student.guardianPhone),
        failureReason: 'Responsável desativou o consentimento (Opt-out WhatsApp)',
      };
      this.saveLogs([blockedLog, ...logs]);
      return [blockedLog];
    }

    // 2. Primary contact dispatch
    const primaryValid = isValidBrazilianPhone(student.guardianPhone);
    const primaryId = `wlog-${Date.now()}-${student.id}-pri`;
    const primaryLog: WhatsAppDispatchLog = {
      id: primaryId,
      studentId: student.id,
      studentName: student.name,
      grade: student.grade,
      guardianName: student.guardianName,
      phoneNumber: student.guardianPhone || 'Sem telefone',
      recipientType: 'primary',
      triggerSource,
      alertLevelAtDispatch: student.alertLevel,
      messagePreview,
      status: primaryValid ? 'queued' : 'failed',
      timestamp,
      isoDate: now.toISOString(),
      whatsappMessageId: generateMockWamid(student.guardianPhone),
      latencyMs: primaryValid ? 240 + Math.floor(Math.random() * 260) : undefined,
      failureReason: primaryValid ? undefined : 'Telefone principal inválido ou incompleto',
    };
    createdLogs.push(primaryLog);

    // 3. Secondary contact dispatch if configured and populated
    if (config.includeSecondaryContact && student.guardianSecondaryPhone?.trim()) {
      const secValid = isValidBrazilianPhone(student.guardianSecondaryPhone);
      const secId = `wlog-${Date.now() + 1}-${student.id}-sec`;
      const secLog: WhatsAppDispatchLog = {
        id: secId,
        studentId: student.id,
        studentName: student.name,
        grade: student.grade,
        guardianName: student.guardianSecondaryName || `Contato Secundário (${student.name.split(' ')[0]})`,
        phoneNumber: student.guardianSecondaryPhone,
        recipientType: 'secondary',
        triggerSource,
        alertLevelAtDispatch: student.alertLevel,
        messagePreview,
        status: secValid ? 'queued' : 'failed',
        timestamp,
        isoDate: now.toISOString(),
        whatsappMessageId: generateMockWamid(student.guardianSecondaryPhone),
        latencyMs: secValid ? 290 + Math.floor(Math.random() * 240) : undefined,
        failureReason: secValid ? undefined : 'Telefone secundário inválido ou incompleto',
      };
      createdLogs.push(secLog);
    }

    this.saveLogs([...createdLogs, ...logs]);

    // 4. Simulate realistic WhatsApp Cloud API delivery lifecycle (queued -> sent -> delivered -> read)
    const shouldProgress = options?.simulateProgression !== false;
    if (shouldProgress) {
      createdLogs.forEach((created) => {
        if (created.status === 'failed') return;

        setTimeout(() => {
          this.updateLogStatus(created.id, 'sent');
        }, 450);

        setTimeout(() => {
          this.updateLogStatus(created.id, 'delivered');
        }, 1250);

        // Simulate 75% chance of read receipt during demo/simulation
        if (triggerSource === 'simulation_test' || triggerSource === 'followup_reminder_24h' || Math.random() > 0.2) {
          setTimeout(() => {
            this.updateLogStatus(created.id, 'read');
          }, 2400);
        }
      });
    }

    return createdLogs;
  },

  dispatchStructuredMessage(params: {
    student: Student;
    phoneNumber: string;
    guardianName: string;
    recipientType: 'primary' | 'secondary';
    message: string;
    connectionMode: WhatsAppConnectionMode;
    category: StructuredMessageCategory;
    agentName: string;
    externalDispatchMode: 'whatsapp_web_deep_link' | 'meta_cloud_api' | 'local_queue';
    whatsappMessageId?: string;
    latencyMs?: number;
    failureReason?: string;
  }): WhatsAppDispatchLog {
    const logs = this.getLogs();
    const now = new Date();
    const timestamp = `${now.toLocaleDateString('pt-BR')} às ${now.toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
    })}`;

    const triggerSource: WhatsAppTriggerSource =
      params.connectionMode === 'official_business_api'
        ? 'agent_structured_official'
        : 'agent_structured_mirror';

    const validPhone = isValidBrazilianPhone(params.phoneNumber);
    const initialStatus: WhatsAppDispatchStatus = params.failureReason
      ? 'failed'
      : !validPhone
      ? 'failed'
      : params.externalDispatchMode === 'whatsapp_web_deep_link'
      ? 'sent'
      : 'queued';

    const log: WhatsAppDispatchLog = {
      id: `wlog-${Date.now()}-${params.student.id}-${params.recipientType}`,
      studentId: params.student.id,
      studentName: params.student.name,
      grade: params.student.grade,
      guardianName: params.guardianName,
      phoneNumber: params.phoneNumber || 'Não informado',
      recipientType: params.recipientType,
      triggerSource,
      alertLevelAtDispatch: params.student.alertLevel,
      messagePreview: params.message,
      status: initialStatus,
      timestamp,
      isoDate: now.toISOString(),
      whatsappMessageId:
        params.whatsappMessageId || generateMockWamid(params.phoneNumber),
      latencyMs: params.latencyMs ?? (validPhone ? 220 : undefined),
      failureReason:
        params.failureReason ||
        (!validPhone ? 'Telefone inválido ou incompleto para WhatsApp' : undefined),
      connectionMode: params.connectionMode,
      agentName: params.agentName,
      structuredCategory: params.category,
      externalDispatchMode: params.externalDispatchMode,
    };

    this.saveLogs([log, ...logs]);

    if (initialStatus !== 'failed') {
      setTimeout(() => {
        this.updateLogStatus(log.id, 'sent');
      }, 400);
      setTimeout(() => {
        this.updateLogStatus(log.id, 'delivered');
      }, 1200);
    }

    return log;
  },

  buildParentJustificationAutoReply(params: {
    student: Student;
    guardianName: string;
    absenceDate: string;
    reason: string;
    schoolName: string;
    agentName: string;
    quickActionType?: 'atestado' | 'transporte' | 'atraso' | 'ligacao' | 'web_leve';
    updatedAttendanceRate?: number;
    updatedTotalAbsences?: number;
  }): string {
    const guardianFirst =
      params.guardianName.split('(')[0].trim().split(' ')[0] || params.guardianName || 'Responsável';
    const cleanSchool = params.schoolName.trim() || 'Secretaria Escolar';
    const cleanAgent = params.agentName.trim() || 'Agente de Atendimento WhatsApp';
    const formattedDate = formatAbsenceDateBr(params.absenceDate);
    const freq = (params.updatedAttendanceRate ?? params.student.attendanceRate).toFixed(1);
    const absences = params.updatedTotalAbsences ?? params.student.totalAbsences;

    if (params.quickActionType === 'ligacao') {
      return `📞 *CONFIRMAÇÃO DE SOLICITAÇÃO DE CONTATO — ${cleanSchool}*\n\nOlá, *${guardianFirst}*. Recebemos sua solicitação pelo WhatsApp referente ao(à) estudante *${params.student.name}* (${params.student.grade}).\n\nNossa coordenação pedagógica retornará a ligação em instantes para conversar com a família.\n_${cleanAgent} · ${cleanSchool}_`;
    }

    if (params.quickActionType === 'atraso') {
      return `⏱️ *AVISO DE CHEGADA REGISTRADO — ${cleanSchool}*\n\nOlá, *${guardianFirst}*. Registramos a comunicação de atraso de *${params.student.name}* (${params.student.grade}) para a data *${formattedDate}*.\n\nA portaria e a coordenação já estão cientes para acolher o(a) estudante na entrada.\n_${cleanAgent} · ${cleanSchool}_`;
    }

    return `✅ *JUSTIFICATIVA DE FALTA REGISTRADA — ${cleanSchool}*\n\nOlá, *${guardianFirst}*. Confirmamos o recebimento e o registro automático da justificativa do(a) estudante *${params.student.name}* (${params.student.grade}):\n\n• *Data da Ausência:* ${formattedDate}\n• *Motivo Registrado:* ${params.reason}\n• *Frequência Atualizada:* ${freq}% (${absences} falta(s) computada(s))\n\nO registro já foi integrado à ficha escolar e à Busca Ativa. Agradecemos pela parceria!\n_${cleanAgent} · ${cleanSchool}_`;
  },

  recordParentJustificationReply(params: {
    student: Student;
    phoneNumber: string;
    guardianName: string;
    recipientType: 'primary' | 'secondary';
    parentMessage: string;
    autoReplyMessage: string;
    connectionMode: WhatsAppConnectionMode;
    agentName: string;
    absenceDate: string;
    reason: string;
    quickAction?: string;
    justifiedAttendance: boolean;
    externalDispatchMode: 'whatsapp_web_deep_link' | 'meta_cloud_api' | 'local_queue';
    whatsappMessageId?: string;
  }): WhatsAppDispatchLog {
    const logs = this.getLogs();
    const now = new Date();
    const timestamp = `${now.toLocaleDateString('pt-BR')} às ${now.toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
    })}`;

    const log: WhatsAppDispatchLog = {
      id: `wlog-pjust-${Date.now()}-${params.student.id}`,
      studentId: params.student.id,
      studentName: params.student.name,
      grade: params.student.grade,
      guardianName: params.guardianName,
      phoneNumber: params.phoneNumber || 'WhatsApp',
      recipientType: params.recipientType,
      triggerSource: 'parent_justification_agent',
      alertLevelAtDispatch: params.student.alertLevel,
      messagePreview: params.autoReplyMessage,
      familyReply: params.parentMessage,
      status: params.externalDispatchMode === 'meta_cloud_api' ? 'delivered' : 'read',
      timestamp,
      isoDate: now.toISOString(),
      whatsappMessageId:
        params.whatsappMessageId || generateMockWamid(params.phoneNumber),
      latencyMs: 185,
      connectionMode: params.connectionMode,
      agentName: params.agentName,
      structuredCategory: 'justificativa_documentos',
      externalDispatchMode: params.externalDispatchMode,
      parentJustificationMeta: {
        absenceDate: params.absenceDate,
        reason: params.reason,
        quickAction: params.quickAction,
        justifiedAttendance: params.justifiedAttendance,
      },
    };

    this.saveLogs([log, ...logs]);
    return log;
  },

  resetToDefaults(): void {
    localStorage.removeItem(scopedKey(CONFIG_KEY));
    localStorage.removeItem(scopedKey(LOGS_KEY));
    localStorage.removeItem(scopedKey(REMINDERS_KEY));
    localStorage.removeItem(scopedKey(CHANNEL_CONFIG_KEY));
    notifyListeners();
  },
};
