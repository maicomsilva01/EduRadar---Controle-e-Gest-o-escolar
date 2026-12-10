import {
  AttendanceRecord,
  BackupCsvDataset,
  BackupExportFormat,
  BackupFrequency,
  BuscaAtivaCase,
  BuscaRecurringTask,
  Classroom,
  CloudSyncIntervalMinutes,
  SchoolBackupHistoryEntry,
  SchoolBackupScheduleConfig,
  SchoolCloudSyncLogEntry,
  SchoolCloudSyncPolicy,
  SchoolExportBundle,
  Student,
  UserSessionProfile,
} from '../types';
import { StorageService } from './storageService';
import { PushNotificationService } from './pushNotificationService';
import { WhatsappAutomationService } from './whatsappAutomationService';
import { AuthRbacService } from './authRbacService';
import { SchoolRosterSyncService } from './schoolRosterSyncService';

const SCHEDULE_KEY_BASE = 'eduradar_backup_schedule_v1';
const HISTORY_KEY_BASE = 'eduradar_backup_history_v1';
const CLOUD_SYNC_POLICY_KEY_BASE = 'eduradar_cloud_sync_policy_v1';
const CLOUD_SYNC_HISTORY_KEY_BASE = 'eduradar_cloud_sync_history_v1';
const MAX_HISTORY_ENTRIES = 30;
const MAX_CLOUD_SYNC_HISTORY_ENTRIES = 40;

export const CLOUD_SYNC_INTERVAL_OPTIONS: Array<{
  minutes: CloudSyncIntervalMinutes;
  shortLabel: string;
  label: string;
  description: string;
}> = [
  {
    minutes: 15,
    shortLabel: '15 min',
    label: 'A cada 15 minutos',
    description: 'Paridade quase imediata para períodos de matrícula ou chamadas simultâneas.',
  },
  {
    minutes: 30,
    shortLabel: '30 min',
    label: 'A cada 30 minutos',
    description: 'Frequência recomendada para coordenações com múltiplos operadores ativos.',
  },
  {
    minutes: 60,
    shortLabel: '1 hora',
    label: 'A cada 1 hora',
    description: 'Equilíbrio entre atualização contínua com a nuvem e leveza operacional.',
  },
  {
    minutes: 120,
    shortLabel: '2 horas',
    label: 'A cada 2 horas',
    description: 'Sincronização regular entre turnos escolares sem sobrecarga de rede.',
  },
  {
    minutes: 240,
    shortLabel: '4 horas',
    label: 'A cada 4 horas',
    description: 'Fechamento automático por turno letivo (manhã, tarde e noite).',
  },
  {
    minutes: 720,
    shortLabel: '12 horas',
    label: 'A cada 12 horas',
    description: 'Consolidação duas vezes ao dia para secretarias com menor volume.',
  },
  {
    minutes: 1440,
    shortLabel: '24 horas',
    label: 'A cada 24 horas',
    description: 'Reconciliação diária completa ao final do expediente escolar.',
  },
];

export const BACKUP_FREQUENCY_META: Record<
  BackupFrequency,
  { label: string; days: number; description: string }
> = {
  daily: {
    label: 'Diário (24h)',
    days: 1,
    description: 'Ideal para escolas com registro diário intenso de chamadas e Busca Ativa.',
  },
  weekly: {
    label: 'Semanal (7 dias)',
    days: 7,
    description: 'Equilíbrio recomendado para rotina semanal da secretaria e coordenação.',
  },
  biweekly: {
    label: 'Quinzenal (15 dias)',
    days: 15,
    description: 'Fechamento quinzenal com histórico completo dos ciclos de frequência.',
  },
  monthly: {
    label: 'Mensal (30 dias)',
    days: 30,
    description: 'Fechamento mensal alinhado ao relatório da direção e prestação de contas.',
  },
};

export const CSV_DATASET_META: Record<
  BackupCsvDataset,
  { label: string; shortLabel: string; description: string }
> = {
  consolidated: {
    label: 'Planilha Consolidada da Escola',
    shortLabel: 'Consolidado',
    description:
      'Estudantes, turma, turno, frequência %, faltas, semáforo LDB, risco preditivo e situação na Busca Ativa.',
  },
  students: {
    label: 'Cadastro Completo de Estudantes',
    shortLabel: 'Estudantes',
    description:
      'Dados cadastrais, RA, responsáveis, telefones, endereços e indicadores individuais de frequência.',
  },
  classrooms: {
    label: 'Estrutura de Séries & Turmas',
    shortLabel: 'Turmas',
    description:
      'Relação das turmas A–H, etapas, turnos, professores regentes, total de alunos e média de presença.',
  },
  attendanceLogs: {
    label: 'Registros Individuais de Chamada',
    shortLabel: 'Chamadas',
    description:
      'Histórico detalhado de presenças, faltas, atrasos, justificativas e autor de cada lançamento.',
  },
  buscaCases: {
    label: 'Casos de Busca Ativa Escolar',
    shortLabel: 'Busca Ativa',
    description:
      'Prontuários no Kanban, etapas, causas de ausência, contatos realizados, visitas e protocolos FICAI.',
  },
  buscaRecurringTasks: {
    label: 'Reavaliações Periódicas Programadas',
    shortLabel: 'Reavaliações',
    description:
      'Rotinas recorrentes de acompanhamento da equipe, intervalos, status e ciclos executados.',
  },
};

type StoreListener = () => void;
const listeners: Set<StoreListener> = new Set();

function notifyListeners(): void {
  listeners.forEach((fn) => fn());
}

function sanitizeSchoolId(raw?: string | null): string {
  if (!raw) return '';
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function slugifySchoolName(raw?: string | null): string {
  const base = (raw || 'escola')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  return base || 'escola';
}

function buildTimestampSlug(date = new Date()): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}-${hh}${min}`;
}

function computeNextDueIso(frequency: BackupFrequency, fromIso?: string): string {
  const baseMs = fromIso ? Date.parse(fromIso) : Date.now();
  const safeBaseMs = Number.isNaN(baseMs) ? Date.now() : baseMs;
  const days = BACKUP_FREQUENCY_META[frequency]?.days ?? 7;
  return new Date(safeBaseMs + days * 24 * 60 * 60 * 1000).toISOString();
}

function scheduleStorageKey(cleanSchoolId: string): string {
  return `${SCHEDULE_KEY_BASE}__${cleanSchoolId}`;
}

function historyStorageKey(cleanSchoolId: string): string {
  return `${HISTORY_KEY_BASE}__${cleanSchoolId}`;
}

function cloudSyncPolicyStorageKey(cleanSchoolId: string): string {
  return `${CLOUD_SYNC_POLICY_KEY_BASE}__${cleanSchoolId}`;
}

function cloudSyncHistoryStorageKey(cleanSchoolId: string): string {
  return `${CLOUD_SYNC_HISTORY_KEY_BASE}__${cleanSchoolId}`;
}

function computeNextCloudSyncIso(intervalMinutes: CloudSyncIntervalMinutes, fromIso?: string): string {
  const baseMs = fromIso ? Date.parse(fromIso) : Date.now();
  const safeBaseMs = Number.isNaN(baseMs) ? Date.now() : baseMs;
  return new Date(safeBaseMs + intervalMinutes * 60 * 1000).toISOString();
}

export function formatSyncIntervalLabel(minutes: CloudSyncIntervalMinutes): string {
  return CLOUD_SYNC_INTERVAL_OPTIONS.find((opt) => opt.minutes === minutes)?.label || `A cada ${minutes} min`;
}

function requireScopedAdminSchool(session: UserSessionProfile | null | undefined): {
  cleanSchoolId: string;
  schoolName: string;
  adminEmail: string;
  adminCode: string;
} {
  if (!session || session.role !== 'admin') {
    throw new Error(
      'Apenas o administrador autenticado da unidade escolar pode exportar backups locais.'
    );
  }
  const cleanSchoolId = sanitizeSchoolId(session.schoolId);
  if (!cleanSchoolId || cleanSchoolId === 'legacy-lock') {
    throw new Error(
      'Sessão sem unidade escolar vinculada. Acesse com o perfil administrativo da sua escola.'
    );
  }
  const activeStoreSchoolId = StorageService.getActiveSchoolId();
  if (!activeStoreSchoolId || activeStoreSchoolId !== cleanSchoolId) {
    throw new Error(
      'Isolamento escolar ativo: o contexto local não corresponde à escola autenticada na sessão.'
    );
  }
  return {
    cleanSchoolId,
    schoolName: (session.schoolName || session.licenseInfo?.schoolName || 'Unidade Escolar').trim(),
    adminEmail: (session.email || '').trim().toLowerCase(),
    adminCode: (session.adminCode || session.licenseInfo?.adminCode || 'ADM').trim(),
  };
}

function escapeCsvCell(raw: unknown): string {
  if (raw === null || raw === undefined) return '""';
  let str = String(raw).replace(/\r\n/g, ' ').replace(/[\r\n]+/g, ' ');
  // Prevent spreadsheet formula injection while keeping regular negative numbers intact
  if (/^[=+@\t]/.test(str) || (/^-/.test(str) && !/^-\d+(\.\d+)?$/.test(str))) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

function toCsvDocument(headers: string[], rows: unknown[][]): string {
  const headerLine = headers.map(escapeCsvCell).join(';');
  const bodyLines = rows.map((row) => row.map(escapeCsvCell).join(';'));
  return `\uFEFF${[headerLine, ...bodyLines].join('\r\n')}`;
}

function triggerBrowserDownload(content: string, fileName: string, mimeType: string): number {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1500);
  return blob.size;
}

function translateAlertLevel(level: Student['alertLevel']): string {
  switch (level) {
    case 'red':
      return 'Vermelho (Crítico)';
    case 'orange':
      return 'Laranja (Risco)';
    case 'yellow':
      return 'Amarelo (Atenção)';
    case 'green':
    default:
      return 'Verde (Regular)';
  }
}

function translateAttendanceStatus(status: AttendanceRecord['status']): string {
  switch (status) {
    case 'present':
      return 'Presente';
    case 'absent':
      return 'Falta';
    case 'justified':
      return 'Falta Justificada';
    case 'late':
      return 'Atraso';
    default:
      return status;
  }
}

function translateKanbanColumn(col: BuscaAtivaCase['columnId']): string {
  switch (col) {
    case 'to_contact':
      return '1. A Contatar';
    case 'contact_attempt':
      return '2. Em Contato Familiar';
    case 'visit_scheduled':
      return '3. Visita Domiciliar';
    case 'external_referral':
      return '4. Rede / Conselho / FICAI';
    case 'recovered':
      return '5. Vínculo Recuperado';
    default:
      return col;
  }
}

function buildCsvPayload(params: {
  dataset: BackupCsvDataset;
  schoolId: string;
  schoolName: string;
  classrooms: Classroom[];
  students: Student[];
  attendanceLogs: AttendanceRecord[];
  buscaCases: BuscaAtivaCase[];
  buscaRecurringTasks: BuscaRecurringTask[];
}): string {
  const {
    dataset,
    schoolId,
    schoolName,
    classrooms,
    students,
    attendanceLogs,
    buscaCases,
    buscaRecurringTasks,
  } = params;

  const classMap = new Map(classrooms.map((c) => [c.id, c]));
  const studentMap = new Map(students.map((s) => [s.id, s]));
  const caseByStudentMap = new Map(buscaCases.map((c) => [c.studentId, c]));

  switch (dataset) {
    case 'classrooms': {
      const headers = [
        'ID Escola',
        'Unidade Escolar',
        'ID Turma',
        'Turma',
        'Série',
        'Etapa',
        'Sala',
        'Turno',
        'Modo de Chamada',
        'Professor Regente',
        'Total de Alunos',
        'Frequência Média (%)',
      ];
      const rows = classrooms.map((c) => [
        schoolId,
        schoolName,
        c.id,
        c.name,
        c.grade,
        c.stage || '',
        c.room || '',
        c.shift,
        c.mode === 'period' ? 'Por Tempos' : 'Diária',
        c.leadTeacher,
        c.totalStudents,
        c.currentAttendanceRate.toFixed(1),
      ]);
      return toCsvDocument(headers, rows);
    }

    case 'students': {
      const headers = [
        'ID Escola',
        'Unidade Escolar',
        'ID Estudante',
        'RA',
        'Nome Completo',
        'Série',
        'Turma',
        'Data Nascimento',
        'Frequência (%)',
        'Semáforo LDB',
        'Faltas Totais',
        'Faltas Mensais',
        'Faltas Seguidas',
        'Dias Letivos',
        'Média Acadêmica',
        'Risco de Evasão (%)',
        'Distorção Idade-Série',
        'Responsável Principal',
        'Parentesco',
        'Telefone Principal',
        'Responsável Secundário',
        'Telefone Secundário',
        'Opt-in WhatsApp',
        'Endereço',
        'Número',
        'Bairro',
        'Cidade',
        'CEP',
      ];
      const rows = students.map((s) => {
        const cls = classMap.get(s.classId);
        return [
          schoolId,
          schoolName,
          s.id,
          s.ra,
          s.name,
          s.grade,
          cls?.name || s.classId,
          s.birthDate,
          s.attendanceRate.toFixed(1),
          translateAlertLevel(s.alertLevel),
          s.totalAbsences,
          s.monthlyAbsences,
          s.consecutiveAbsences,
          s.totalDays,
          s.academicAverage.toFixed(1),
          s.dropoutProbability,
          s.ageDistortion ? 'Sim' : 'Não',
          s.guardianName,
          s.guardianRelationship,
          s.guardianPhone,
          s.guardianSecondaryName || '',
          s.guardianSecondaryPhone || '',
          s.whatsappOptIn === false ? 'Não' : 'Sim',
          s.address.street,
          s.address.number,
          s.address.neighborhood,
          s.address.city,
          s.address.zipCode,
        ];
      });
      return toCsvDocument(headers, rows);
    }

    case 'attendanceLogs': {
      const headers = [
        'ID Escola',
        'Unidade Escolar',
        'ID Registro',
        'Data',
        'ID Estudante',
        'RA',
        'Estudante',
        'Série',
        'Turma',
        'Status',
        'Tempo/Aula',
        'Disciplina',
        'Motivo / Justificativa',
        'Registrado Por',
        'Sincronizado',
      ];
      const rows = attendanceLogs.map((log) => {
        const st = studentMap.get(log.studentId);
        const cls = st ? classMap.get(st.classId) : undefined;
        return [
          schoolId,
          schoolName,
          log.id,
          log.date,
          log.studentId,
          st?.ra || '',
          st?.name || 'Estudante não localizado',
          st?.grade || '',
          cls?.name || st?.classId || '',
          translateAttendanceStatus(log.status),
          log.period ?? '',
          log.subject || '',
          log.justificationReason || '',
          log.recordedBy,
          log.synced ? 'Sim' : 'Pendente',
        ];
      });
      return toCsvDocument(headers, rows);
    }

    case 'buscaCases': {
      const headers = [
        'ID Escola',
        'Unidade Escolar',
        'ID Caso',
        'ID Estudante',
        'Estudante',
        'Série',
        'Etapa Kanban',
        'Prioridade',
        'Abertura',
        'Última Atualização',
        'Responsável Técnico',
        'Causa Principal',
        'Tentativas de Contato',
        'Visitas Domiciliares',
        'Órgão Encaminhamento',
        'Protocolo',
        'Dias Monitoramento',
        'Observações',
      ];
      const rows = buscaCases.map((c) => [
        schoolId,
        schoolName,
        c.id,
        c.studentId,
        c.studentName,
        c.grade,
        translateKanbanColumn(c.columnId),
        c.priority,
        c.openedAt,
        c.updatedAt,
        c.assignedTo,
        c.primaryCause || '',
        c.contactAttempts.length,
        c.homeVisits.length,
        c.externalReferralOrg || '',
        c.externalReferralProtocol || '',
        c.monitoringRemainingDays ?? '',
        c.notes,
      ]);
      return toCsvDocument(headers, rows);
    }

    case 'buscaRecurringTasks': {
      const headers = [
        'ID Escola',
        'Unidade Escolar',
        'ID Tarefa',
        'ID Caso',
        'Estudante',
        'Série',
        'Título da Rotina',
        'Intervalo (dias)',
        'Status',
        'Prioridade',
        'Responsável',
        'Próximo Vencimento',
        'Última Execução',
        'Ciclos Concluídos',
        'Máximo de Ciclos',
      ];
      const rows = buscaRecurringTasks.map((t) => [
        schoolId,
        schoolName,
        t.id,
        t.caseId,
        t.studentName,
        t.grade,
        t.title,
        t.intervalDays,
        t.status,
        t.priority,
        t.assignedTo,
        t.nextDueAtIso,
        t.lastExecutedAtIso || '',
        t.completedCycles,
        t.maxCycles ?? '',
      ]);
      return toCsvDocument(headers, rows);
    }

    case 'consolidated':
    default: {
      const headers = [
        'ID Escola',
        'Unidade Escolar',
        'RA',
        'Estudante',
        'Série',
        'Turma',
        'Turno',
        'Professor Regente',
        'Frequência (%)',
        'Semáforo LDB',
        'Faltas Totais',
        'Faltas Mensais',
        'Faltas Seguidas',
        'Risco Evasão (%)',
        'Responsável',
        'Telefone Responsável',
        'Bairro',
        'Etapa Busca Ativa',
        'Contatos Busca Ativa',
        'Visitas Domiciliares',
        'Encaminhamento Externo',
        'Protocolo',
      ];
      const rows = students.map((s) => {
        const cls = classMap.get(s.classId);
        const bc = caseByStudentMap.get(s.id);
        return [
          schoolId,
          schoolName,
          s.ra,
          s.name,
          s.grade,
          cls?.name || s.classId,
          cls?.shift || '',
          cls?.leadTeacher || '',
          s.attendanceRate.toFixed(1),
          translateAlertLevel(s.alertLevel),
          s.totalAbsences,
          s.monthlyAbsences,
          s.consecutiveAbsences,
          s.dropoutProbability,
          s.guardianName,
          s.guardianPhone,
          s.address.neighborhood,
          bc ? translateKanbanColumn(bc.columnId) : 'Sem caso ativo',
          bc ? bc.contactAttempts.length : 0,
          bc ? bc.homeVisits.length : 0,
          bc?.externalReferralOrg || '',
          bc?.externalReferralProtocol || '',
        ];
      });
      return toCsvDocument(headers, rows);
    }
  }
}

export const SchoolBackupExportService = {
  subscribe(listener: StoreListener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  getSchedule(schoolId?: string | null): SchoolBackupScheduleConfig {
    const cleanSchoolId = sanitizeSchoolId(schoolId || StorageService.getActiveSchoolId());
    const defaults: SchoolBackupScheduleConfig = {
      schoolId: cleanSchoolId,
      enabled: false,
      frequency: 'weekly',
      preferredFormat: 'json',
      preferredCsvDataset: 'consolidated',
      autoDownloadOnDue: false,
      includeLogsAndComms: true,
    };
    if (!cleanSchoolId || cleanSchoolId === 'legacy-lock') {
      return defaults;
    }
    try {
      const raw = localStorage.getItem(scheduleStorageKey(cleanSchoolId));
      if (!raw) return defaults;
      const parsed = JSON.parse(raw) as Partial<SchoolBackupScheduleConfig>;
      const frequency: BackupFrequency =
        parsed.frequency && parsed.frequency in BACKUP_FREQUENCY_META
          ? parsed.frequency
          : 'weekly';
      const preferredFormat: BackupExportFormat =
        parsed.preferredFormat === 'csv' ? 'csv' : 'json';
      const preferredCsvDataset: BackupCsvDataset =
        parsed.preferredCsvDataset && parsed.preferredCsvDataset in CSV_DATASET_META
          ? parsed.preferredCsvDataset
          : 'consolidated';
      return {
        schoolId: cleanSchoolId,
        enabled: Boolean(parsed.enabled),
        frequency,
        preferredFormat,
        preferredCsvDataset,
        autoDownloadOnDue: Boolean(parsed.autoDownloadOnDue),
        includeLogsAndComms: parsed.includeLogsAndComms !== false,
        lastBackupAtIso: parsed.lastBackupAtIso,
        nextDueAtIso: parsed.nextDueAtIso,
        updatedByEmail: parsed.updatedByEmail,
        updatedAtIso: parsed.updatedAtIso,
      };
    } catch {
      return defaults;
    }
  },

  saveSchedule(
    session: UserSessionProfile,
    patch: Partial<
      Pick<
        SchoolBackupScheduleConfig,
        | 'enabled'
        | 'frequency'
        | 'preferredFormat'
        | 'preferredCsvDataset'
        | 'autoDownloadOnDue'
        | 'includeLogsAndComms'
      >
    >
  ): SchoolBackupScheduleConfig {
    const { cleanSchoolId, adminEmail } = requireScopedAdminSchool(session);
    const current = this.getSchedule(cleanSchoolId);
    const frequency = patch.frequency ?? current.frequency;
    const enabled = patch.enabled ?? current.enabled;
    const nowIso = new Date().toISOString();

    let nextDueAtIso = current.nextDueAtIso;
    if (enabled) {
      const candidateFromLast = current.lastBackupAtIso
        ? computeNextDueIso(frequency, current.lastBackupAtIso)
        : computeNextDueIso(frequency, nowIso);
      const candidateMs = Date.parse(candidateFromLast);
      if (
        !current.enabled ||
        patch.frequency !== undefined ||
        !nextDueAtIso ||
        Number.isNaN(Date.parse(nextDueAtIso))
      ) {
        nextDueAtIso =
          !Number.isNaN(candidateMs) && candidateMs > Date.now()
            ? candidateFromLast
            : computeNextDueIso(frequency, nowIso);
      }
    }

    const updated: SchoolBackupScheduleConfig = {
      schoolId: cleanSchoolId,
      enabled,
      frequency,
      preferredFormat: patch.preferredFormat ?? current.preferredFormat,
      preferredCsvDataset: patch.preferredCsvDataset ?? current.preferredCsvDataset,
      autoDownloadOnDue: patch.autoDownloadOnDue ?? current.autoDownloadOnDue,
      includeLogsAndComms: patch.includeLogsAndComms ?? current.includeLogsAndComms,
      lastBackupAtIso: current.lastBackupAtIso,
      nextDueAtIso,
      updatedByEmail: adminEmail,
      updatedAtIso: nowIso,
    };

    try {
      localStorage.setItem(scheduleStorageKey(cleanSchoolId), JSON.stringify(updated));
    } catch (e) {
      console.error('Erro ao salvar agendamento de backup escolar:', e);
    }

    notifyListeners();

    void AuthRbacService.logSchoolSettingsUpdated(
      session,
      enabled
        ? `Backup periódico configurado (${BACKUP_FREQUENCY_META[frequency].label}, formato ${updated.preferredFormat.toUpperCase()}).`
        : 'Agendamento automático de backup periódico pausado pelo administrador.'
    );

    return updated;
  },

  postponeDueBackup(session: UserSessionProfile, hours = 24): SchoolBackupScheduleConfig {
    const { cleanSchoolId, adminEmail } = requireScopedAdminSchool(session);
    const current = this.getSchedule(cleanSchoolId);
    const nextDueAtIso = new Date(Date.now() + hours * 3600 * 1000).toISOString();
    const updated: SchoolBackupScheduleConfig = {
      ...current,
      nextDueAtIso,
      updatedByEmail: adminEmail,
      updatedAtIso: new Date().toISOString(),
    };
    try {
      localStorage.setItem(scheduleStorageKey(cleanSchoolId), JSON.stringify(updated));
    } catch (e) {
      console.error('Erro ao adiar backup periódico:', e);
    }
    notifyListeners();
    return updated;
  },

  getHistory(schoolId?: string | null): SchoolBackupHistoryEntry[] {
    const cleanSchoolId = sanitizeSchoolId(schoolId || StorageService.getActiveSchoolId());
    if (!cleanSchoolId || cleanSchoolId === 'legacy-lock') return [];
    try {
      const raw = localStorage.getItem(historyStorageKey(cleanSchoolId));
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (item): item is SchoolBackupHistoryEntry =>
          Boolean(item && typeof item.id === 'string' && sanitizeSchoolId(item.schoolId) === cleanSchoolId)
      );
    } catch {
      return [];
    }
  },

  clearHistory(session: UserSessionProfile): void {
    const { cleanSchoolId } = requireScopedAdminSchool(session);
    try {
      localStorage.removeItem(historyStorageKey(cleanSchoolId));
    } catch {
      // ignore
    }
    notifyListeners();
  },

  appendHistoryEntry(cleanSchoolId: string, entry: SchoolBackupHistoryEntry): void {
    const current = this.getHistory(cleanSchoolId);
    const next = [entry, ...current].slice(0, MAX_HISTORY_ENTRIES);
    try {
      localStorage.setItem(historyStorageKey(cleanSchoolId), JSON.stringify(next));
    } catch (e) {
      console.error('Erro ao registrar histórico de backup:', e);
    }
    notifyListeners();
  },

  markCycleCompleted(
    cleanSchoolId: string,
    adminEmail: string,
    completedAtIso: string
  ): SchoolBackupScheduleConfig {
    const current = this.getSchedule(cleanSchoolId);
    const nextDueAtIso = computeNextDueIso(current.frequency, completedAtIso);
    const updated: SchoolBackupScheduleConfig = {
      ...current,
      lastBackupAtIso: completedAtIso,
      nextDueAtIso: current.enabled ? nextDueAtIso : current.nextDueAtIso,
      updatedByEmail: adminEmail,
      updatedAtIso: completedAtIso,
    };
    try {
      localStorage.setItem(scheduleStorageKey(cleanSchoolId), JSON.stringify(updated));
    } catch (e) {
      console.error('Erro ao atualizar ciclo de backup:', e);
    }
    notifyListeners();
    return updated;
  },

  getLiveScopeCounts(session: UserSessionProfile | null | undefined): {
    classroomsCount: number;
    studentsCount: number;
    attendanceLogsCount: number;
    buscaCasesCount: number;
    buscaRecurringTasksCount: number;
    holidaysCount: number;
    pushNotificationsCount: number;
    whatsappLogsCount: number;
    whatsappRemindersCount: number;
  } {
    if (!session || session.role !== 'admin' || !session.schoolId || session.schoolId === 'legacy-lock') {
      return {
        classroomsCount: 0,
        studentsCount: 0,
        attendanceLogsCount: 0,
        buscaCasesCount: 0,
        buscaRecurringTasksCount: 0,
        holidaysCount: 0,
        pushNotificationsCount: 0,
        whatsappLogsCount: 0,
        whatsappRemindersCount: 0,
      };
    }
    const classrooms = StorageService.getClassrooms();
    const students = StorageService.getStudents();
    const attendanceLogs = StorageService.getAttendanceLogs();
    const buscaCases = StorageService.getBuscaCases();
    const buscaRecurringTasks = StorageService.getBuscaRecurringTasks();
    const schoolCalendar = StorageService.getSchoolCalendar();
    const pushNotifications = PushNotificationService.getNotifications();
    const whatsappLogs = WhatsappAutomationService.getLogs();
    const whatsappReminders = WhatsappAutomationService.getReminders();

    return {
      classroomsCount: classrooms.length,
      studentsCount: students.length,
      attendanceLogsCount: attendanceLogs.length,
      buscaCasesCount: buscaCases.length,
      buscaRecurringTasksCount: buscaRecurringTasks.length,
      holidaysCount: schoolCalendar.holidays.length,
      pushNotificationsCount: pushNotifications.length,
      whatsappLogsCount: whatsappLogs.length,
      whatsappRemindersCount: whatsappReminders.length,
    };
  },

  buildSchoolExportBundle(
    session: UserSessionProfile,
    options?: { includeLogsAndComms?: boolean }
  ): SchoolExportBundle {
    const { cleanSchoolId, schoolName, adminEmail, adminCode } = requireScopedAdminSchool(session);
    const includeLogsAndComms = options?.includeLogsAndComms !== false;
    const exportedAtIso = new Date().toISOString();

    const classrooms = StorageService.getClassrooms();
    const students = StorageService.getStudents();
    const attendanceLogs = StorageService.getAttendanceLogs();
    const buscaCases = StorageService.getBuscaCases();
    const buscaRecurringTasks = StorageService.getBuscaRecurringTasks();
    const schoolCalendar = StorageService.getSchoolCalendar();
    const attendancePolicy = StorageService.getAttendancePolicy();
    const reportBranding = StorageService.getReportBranding(schoolName);
    const ficaiFooterConfig = StorageService.getFicaiFooterConfig();

    const pushNotifications = includeLogsAndComms ? PushNotificationService.getNotifications() : [];
    const whatsappLogs = includeLogsAndComms ? WhatsappAutomationService.getLogs() : [];
    const whatsappReminders = includeLogsAndComms ? WhatsappAutomationService.getReminders() : [];

    return {
      schemaVersion: 'eduradar-school-backup-v1',
      exportedAtIso,
      school: {
        schoolId: cleanSchoolId,
        schoolName,
        adminCode,
        adminEmail,
      },
      summary: {
        classroomsCount: classrooms.length,
        studentsCount: students.length,
        attendanceLogsCount: attendanceLogs.length,
        buscaCasesCount: buscaCases.length,
        buscaRecurringTasksCount: buscaRecurringTasks.length,
        holidaysCount: schoolCalendar.holidays.length,
        pushNotificationsCount: pushNotifications.length,
        whatsappLogsCount: whatsappLogs.length,
        whatsappRemindersCount: whatsappReminders.length,
      },
      data: {
        classrooms,
        students,
        attendanceLogs,
        buscaCases,
        buscaRecurringTasks,
        schoolCalendar,
        attendancePolicy,
        reportBranding,
        ficaiFooterConfig,
        ...(includeLogsAndComms
          ? {
              communicationsAndLogs: {
                pushNotifications,
                whatsappLogs,
                whatsappReminders,
                whatsappConfig: WhatsappAutomationService.getConfig(),
                whatsappChannelConfig: WhatsappAutomationService.getChannelConfig(),
              },
            }
          : {}),
      },
    };
  },

  exportSchoolJson(
    session: UserSessionProfile,
    options?: {
      includeLogsAndComms?: boolean;
      trigger?: 'manual' | 'scheduled';
      advanceScheduleCycle?: boolean;
    }
  ): SchoolBackupHistoryEntry {
    const { cleanSchoolId, schoolName, adminEmail } = requireScopedAdminSchool(session);
    const trigger = options?.trigger || 'manual';
    const now = new Date();
    const nowIso = now.toISOString();

    if (trigger === 'scheduled' || options?.advanceScheduleCycle) {
      this.markCycleCompleted(cleanSchoolId, adminEmail, nowIso);
    }

    const bundle = this.buildSchoolExportBundle(session, {
      includeLogsAndComms: options?.includeLogsAndComms,
    });
    const jsonString = JSON.stringify(bundle, null, 2);
    const fileName = `eduradar-backup-${slugifySchoolName(schoolName)}-${buildTimestampSlug(now)}.json`;
    const sizeBytes = triggerBrowserDownload(
      jsonString,
      fileName,
      'application/json;charset=utf-8'
    );

    const entry: SchoolBackupHistoryEntry = {
      id: `bkp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      schoolId: cleanSchoolId,
      schoolName,
      format: 'json',
      dataset: 'full_json',
      trigger,
      fileName,
      sizeBytes,
      studentsCount: bundle.summary.studentsCount,
      classroomsCount: bundle.summary.classroomsCount,
      attendanceLogsCount: bundle.summary.attendanceLogsCount,
      buscaCasesCount: bundle.summary.buscaCasesCount,
      createdByEmail: adminEmail,
      createdAtIso: nowIso,
    };

    this.appendHistoryEntry(cleanSchoolId, entry);

    void AuthRbacService.logSchoolSettingsUpdated(
      session,
      `Backup JSON (${trigger === 'scheduled' ? 'periódico' : 'manual'}) gerado: ${fileName} (${bundle.summary.studentsCount} alunos, ${bundle.summary.classroomsCount} turmas).`
    );

    return entry;
  },

  exportSchoolCsv(
    session: UserSessionProfile,
    dataset: BackupCsvDataset,
    options?: {
      trigger?: 'manual' | 'scheduled';
      advanceScheduleCycle?: boolean;
    }
  ): SchoolBackupHistoryEntry {
    const { cleanSchoolId, schoolName, adminEmail } = requireScopedAdminSchool(session);
    const trigger = options?.trigger || 'manual';
    const now = new Date();
    const nowIso = now.toISOString();

    if (trigger === 'scheduled' || options?.advanceScheduleCycle) {
      this.markCycleCompleted(cleanSchoolId, adminEmail, nowIso);
    }

    const classrooms = StorageService.getClassrooms();
    const students = StorageService.getStudents();
    const attendanceLogs = StorageService.getAttendanceLogs();
    const buscaCases = StorageService.getBuscaCases();
    const buscaRecurringTasks = StorageService.getBuscaRecurringTasks();

    const csvString = buildCsvPayload({
      dataset,
      schoolId: cleanSchoolId,
      schoolName,
      classrooms,
      students,
      attendanceLogs,
      buscaCases,
      buscaRecurringTasks,
    });

    const datasetSlug = dataset.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
    const fileName = `eduradar-${datasetSlug}-${slugifySchoolName(schoolName)}-${buildTimestampSlug(now)}.csv`;
    const sizeBytes = triggerBrowserDownload(csvString, fileName, 'text/csv;charset=utf-8');

    const entry: SchoolBackupHistoryEntry = {
      id: `bkp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      schoolId: cleanSchoolId,
      schoolName,
      format: 'csv',
      dataset,
      trigger,
      fileName,
      sizeBytes,
      studentsCount: students.length,
      classroomsCount: classrooms.length,
      attendanceLogsCount: attendanceLogs.length,
      buscaCasesCount: buscaCases.length,
      createdByEmail: adminEmail,
      createdAtIso: nowIso,
    };

    this.appendHistoryEntry(cleanSchoolId, entry);

    void AuthRbacService.logSchoolSettingsUpdated(
      session,
      `Exportação CSV (${CSV_DATASET_META[dataset].shortLabel}, ${
        trigger === 'scheduled' ? 'periódico' : 'manual'
      }) gerada: ${fileName}.`
    );

    return entry;
  },

  evaluateDueBackup(session: UserSessionProfile | null | undefined): {
    isDue: boolean;
    schedule: SchoolBackupScheduleConfig | null;
    overdueDays: number;
    schoolName: string;
  } {
    if (!session || session.role !== 'admin') {
      return { isDue: false, schedule: null, overdueDays: 0, schoolName: '' };
    }
    const cleanSchoolId = sanitizeSchoolId(session.schoolId);
    if (!cleanSchoolId || cleanSchoolId === 'legacy-lock') {
      return { isDue: false, schedule: null, overdueDays: 0, schoolName: '' };
    }
    const activeStoreSchoolId = StorageService.getActiveSchoolId();
    if (!activeStoreSchoolId || activeStoreSchoolId !== cleanSchoolId) {
      return { isDue: false, schedule: null, overdueDays: 0, schoolName: '' };
    }
    const schedule = this.getSchedule(cleanSchoolId);
    const schoolName = (session.schoolName || session.licenseInfo?.schoolName || 'Unidade Escolar').trim();
    if (!schedule.enabled || !schedule.nextDueAtIso) {
      return { isDue: false, schedule, overdueDays: 0, schoolName };
    }
    const dueMs = Date.parse(schedule.nextDueAtIso);
    if (Number.isNaN(dueMs) || dueMs > Date.now()) {
      return { isDue: false, schedule, overdueDays: 0, schoolName };
    }
    const overdueDays = Math.max(0, Math.floor((Date.now() - dueMs) / (24 * 60 * 60 * 1000)));
    return { isDue: true, schedule, overdueDays, schoolName };
  },

  executeScheduledBackup(session: UserSessionProfile): SchoolBackupHistoryEntry {
    const { cleanSchoolId } = requireScopedAdminSchool(session);
    const schedule = this.getSchedule(cleanSchoolId);
    if (schedule.preferredFormat === 'csv') {
      return this.exportSchoolCsv(session, schedule.preferredCsvDataset, {
        trigger: 'scheduled',
        advanceScheduleCycle: true,
      });
    }
    return this.exportSchoolJson(session, {
      includeLogsAndComms: schedule.includeLogsAndComms,
      trigger: 'scheduled',
      advanceScheduleCycle: true,
    });
  },

  // =========================================================================
  // CLOUD-TO-LOCAL SYNC INTERVAL POLICY & AUTOMATED RECONCILIATION
  // =========================================================================

  getDefaultCloudSyncPolicy(cleanSchoolId: string): SchoolCloudSyncPolicy {
    return {
      schoolId: cleanSchoolId,
      enabled: true,
      intervalMinutes: 60,
      reconcileLocalFromCloud: true,
      autoLocalBackupDownload: false,
      autoBackupFormat: 'json',
      autoBackupCsvDataset: 'consolidated',
      includeLogsAndComms: true,
      lastSyncedAtIso: '',
      nextSyncAtIso: '',
      lastSyncStatus: 'idle',
      lastSyncSummary: '',
    };
  },

  getCloudSyncPolicy(schoolId?: string | null): SchoolCloudSyncPolicy {
    const cleanSchoolId = sanitizeSchoolId(schoolId || StorageService.getActiveSchoolId());
    if (!cleanSchoolId || cleanSchoolId === 'legacy-lock') {
      return this.getDefaultCloudSyncPolicy('');
    }
    try {
      const raw = localStorage.getItem(cloudSyncPolicyStorageKey(cleanSchoolId));
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<SchoolCloudSyncPolicy>;
        if (!parsed.schoolId || sanitizeSchoolId(parsed.schoolId) === cleanSchoolId) {
          const validIntervals: CloudSyncIntervalMinutes[] = [15, 30, 60, 120, 240, 720, 1440];
          const intervalMinutes = validIntervals.includes(
            Number(parsed.intervalMinutes) as CloudSyncIntervalMinutes
          )
            ? (Number(parsed.intervalMinutes) as CloudSyncIntervalMinutes)
            : 60;
          return {
            ...this.getDefaultCloudSyncPolicy(cleanSchoolId),
            ...parsed,
            schoolId: cleanSchoolId,
            intervalMinutes,
          };
        }
      }
    } catch {
      // ignore storage errors
    }
    return this.getDefaultCloudSyncPolicy(cleanSchoolId);
  },

  applyRemoteCloudSyncPolicy(remote: SchoolCloudSyncPolicy): void {
    const cleanRemote = sanitizeSchoolId(remote.schoolId);
    const activeStoreSchoolId = StorageService.getActiveSchoolId();
    if (!cleanRemote || cleanRemote === 'legacy-lock') return;
    if (activeStoreSchoolId && cleanRemote !== activeStoreSchoolId) return;

    const normalized: SchoolCloudSyncPolicy = {
      ...this.getDefaultCloudSyncPolicy(cleanRemote),
      ...remote,
      schoolId: cleanRemote,
    };
    try {
      localStorage.setItem(cloudSyncPolicyStorageKey(cleanRemote), JSON.stringify(normalized));
    } catch (e) {
      console.error('Erro ao salvar política de sincronização remota:', e);
    }
    notifyListeners();
  },

  async saveCloudSyncPolicy(
    session: UserSessionProfile,
    patch: Partial<
      Pick<
        SchoolCloudSyncPolicy,
        | 'enabled'
        | 'intervalMinutes'
        | 'reconcileLocalFromCloud'
        | 'autoLocalBackupDownload'
        | 'autoBackupFormat'
        | 'autoBackupCsvDataset'
        | 'includeLogsAndComms'
      >
    >
  ): Promise<SchoolCloudSyncPolicy> {
    const { cleanSchoolId, adminEmail } = requireScopedAdminSchool(session);
    const current = this.getCloudSyncPolicy(cleanSchoolId);
    const nowIso = new Date().toISOString();
    const intervalMinutes = patch.intervalMinutes ?? current.intervalMinutes;
    const enabled = patch.enabled ?? current.enabled;

    const nextSyncAtIso = enabled
      ? current.lastSyncedAtIso
        ? (() => {
            const candidate = computeNextCloudSyncIso(intervalMinutes, current.lastSyncedAtIso);
            const candidateMs = Date.parse(candidate);
            return !Number.isNaN(candidateMs) && candidateMs > Date.now()
              ? candidate
              : computeNextCloudSyncIso(intervalMinutes, nowIso);
          })()
        : computeNextCloudSyncIso(intervalMinutes, nowIso)
      : '';

    const draft: SchoolCloudSyncPolicy = {
      schoolId: cleanSchoolId,
      enabled,
      intervalMinutes,
      reconcileLocalFromCloud: patch.reconcileLocalFromCloud ?? current.reconcileLocalFromCloud,
      autoLocalBackupDownload: patch.autoLocalBackupDownload ?? current.autoLocalBackupDownload,
      autoBackupFormat: patch.autoBackupFormat ?? current.autoBackupFormat,
      autoBackupCsvDataset: patch.autoBackupCsvDataset ?? current.autoBackupCsvDataset,
      includeLogsAndComms: patch.includeLogsAndComms ?? current.includeLogsAndComms,
      lastSyncedAtIso: current.lastSyncedAtIso,
      nextSyncAtIso,
      lastSyncStatus: current.lastSyncStatus,
      lastSyncSummary: current.lastSyncSummary,
      updatedByEmail: adminEmail,
      updatedAt: nowIso,
    };

    try {
      localStorage.setItem(cloudSyncPolicyStorageKey(cleanSchoolId), JSON.stringify(draft));
    } catch (e) {
      console.error('Erro ao salvar cache local da política de sincronização:', e);
    }
    notifyListeners();

    const savedRemote = await SchoolRosterSyncService.saveCloudSyncPolicy(cleanSchoolId, draft);
    const finalPolicy = savedRemote ? { ...draft, ...savedRemote } : draft;
    try {
      localStorage.setItem(cloudSyncPolicyStorageKey(cleanSchoolId), JSON.stringify(finalPolicy));
    } catch {
      // ignore
    }
    notifyListeners();

    void AuthRbacService.logSchoolSettingsUpdated(
      session,
      enabled
        ? `Sincronização automática com a nuvem configurada (${formatSyncIntervalLabel(intervalMinutes)}${
            finalPolicy.autoLocalBackupDownload
              ? `, backup local ${finalPolicy.autoBackupFormat.toUpperCase()} automático`
              : ''
          }).`
        : 'Sincronização automática por intervalo pausada pelo administrador.'
    );

    return finalPolicy;
  },

  getCloudSyncHistory(schoolId?: string | null): SchoolCloudSyncLogEntry[] {
    const cleanSchoolId = sanitizeSchoolId(schoolId || StorageService.getActiveSchoolId());
    if (!cleanSchoolId || cleanSchoolId === 'legacy-lock') return [];
    try {
      const raw = localStorage.getItem(cloudSyncHistoryStorageKey(cleanSchoolId));
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (item): item is SchoolCloudSyncLogEntry =>
          Boolean(
            item &&
              typeof item.id === 'string' &&
              sanitizeSchoolId(item.schoolId) === cleanSchoolId
          )
      );
    } catch {
      return [];
    }
  },

  appendCloudSyncHistoryEntry(cleanSchoolId: string, entry: SchoolCloudSyncLogEntry): void {
    const current = this.getCloudSyncHistory(cleanSchoolId);
    const next = [entry, ...current].slice(0, MAX_CLOUD_SYNC_HISTORY_ENTRIES);
    try {
      localStorage.setItem(cloudSyncHistoryStorageKey(cleanSchoolId), JSON.stringify(next));
    } catch (e) {
      console.error('Erro ao registrar histórico de sincronização:', e);
    }
    notifyListeners();
  },

  clearCloudSyncHistory(session: UserSessionProfile): void {
    const { cleanSchoolId } = requireScopedAdminSchool(session);
    try {
      localStorage.removeItem(cloudSyncHistoryStorageKey(cleanSchoolId));
    } catch {
      // ignore
    }
    notifyListeners();
  },

  async executeCloudSyncAndAutoBackup(
    session: UserSessionProfile,
    options?: {
      trigger?: 'manual' | 'interval';
      policyOverride?: Partial<SchoolCloudSyncPolicy>;
    }
  ): Promise<{
    entry: SchoolCloudSyncLogEntry;
    policy: SchoolCloudSyncPolicy;
  }> {
    const { cleanSchoolId, schoolName, adminEmail } = requireScopedAdminSchool(session);
    const trigger = options?.trigger || 'manual';
    const currentPolicy = this.getCloudSyncPolicy(cleanSchoolId);
    const policyToRun: SchoolCloudSyncPolicy = {
      ...currentPolicy,
      ...(options?.policyOverride || {}),
      schoolId: cleanSchoolId,
    };

    const startedMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const completedAt = new Date();
    const completedAtIso = completedAt.toISOString();

    try {
      const snapshot = await SchoolRosterSyncService.reconcileSchoolFromCloud(cleanSchoolId);

      // Guard strictly that the active browser store still points to the same school before applying
      const activeStoreId = StorageService.getActiveSchoolId();
      if (!activeStoreId || activeStoreId !== cleanSchoolId) {
        throw new Error(
          'Troca de escola detectada durante a sincronização. Operação cancelada para preservar o isolamento.'
        );
      }

      if (policyToRun.reconcileLocalFromCloud) {
        StorageService.applyRemoteSchoolRoster({
          schoolId: cleanSchoolId,
          classrooms: snapshot.classrooms,
          students: snapshot.students,
          customized: snapshot.customized,
        });
        if (snapshot.calendar) {
          StorageService.setSchoolCalendarFromRemote(snapshot.calendar);
        }
        if (snapshot.attendancePolicy) {
          StorageService.setAttendancePolicyFromRemote(snapshot.attendancePolicy);
        }
        if (snapshot.reportBranding) {
          StorageService.setReportBrandingFromRemote(snapshot.reportBranding);
        }
        if (snapshot.whatsappChannel) {
          WhatsappAutomationService.setChannelConfigFromRemote(snapshot.whatsappChannel);
        }
        StorageService.setBuscaRecurringTasksFromRemote(snapshot.buscaRecurringTasks);
      }

      let autoBackupFileName: string | undefined;
      if (policyToRun.autoLocalBackupDownload) {
        const backupTrigger: 'manual' | 'scheduled' =
          trigger === 'manual' ? 'manual' : 'scheduled';
        const backupEntry =
          policyToRun.autoBackupFormat === 'csv'
            ? this.exportSchoolCsv(session, policyToRun.autoBackupCsvDataset, {
                trigger: backupTrigger,
                advanceScheduleCycle: false,
              })
            : this.exportSchoolJson(session, {
                includeLogsAndComms: policyToRun.includeLogsAndComms,
                trigger: backupTrigger,
                advanceScheduleCycle: false,
              });
        autoBackupFileName = backupEntry.fileName;
      }

      const durationMs = Math.max(
        1,
        Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedMs)
      );

      const nextSyncAtIso = policyToRun.enabled
        ? computeNextCloudSyncIso(policyToRun.intervalMinutes, completedAtIso)
        : '';

      const summary = `${snapshot.classrooms.length} turma(s), ${snapshot.students.length} aluno(s) e ${
        snapshot.buscaRecurringTasks.length
      } tarefa(s) reconciliados com a nuvem${
        autoBackupFileName ? ` · Backup local ${autoBackupFileName}` : ''
      }.`.slice(0, 240);

      const updatedPolicy: SchoolCloudSyncPolicy = {
        ...policyToRun,
        lastSyncedAtIso: completedAtIso,
        nextSyncAtIso,
        lastSyncStatus: 'success',
        lastSyncSummary: summary,
        updatedByEmail: adminEmail,
        updatedAt: completedAtIso,
      };

      try {
        localStorage.setItem(cloudSyncPolicyStorageKey(cleanSchoolId), JSON.stringify(updatedPolicy));
      } catch {
        // ignore
      }
      notifyListeners();

      await SchoolRosterSyncService.saveCloudSyncPolicy(cleanSchoolId, updatedPolicy);

      const entry: SchoolCloudSyncLogEntry = {
        id: `sync-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        schoolId: cleanSchoolId,
        schoolName,
        trigger,
        status: 'success',
        intervalMinutes: policyToRun.intervalMinutes,
        classroomsCount: snapshot.classrooms.length,
        studentsCount: snapshot.students.length,
        recurringTasksCount: snapshot.buscaRecurringTasks.length,
        localCacheRefreshed: policyToRun.reconcileLocalFromCloud,
        autoBackupFileName,
        durationMs,
        summary,
        triggeredByEmail: adminEmail,
        createdAtIso: completedAtIso,
      };

      this.appendCloudSyncHistoryEntry(cleanSchoolId, entry);

      void AuthRbacService.logSchoolSettingsUpdated(
        session,
        `Sincronização ${trigger === 'manual' ? 'manual' : 'automática'} concluída (${snapshot.students.length} alunos, ${snapshot.classrooms.length} turmas).`
      );

      return { entry, policy: updatedPolicy };
    } catch (err) {
      const durationMs = Math.max(
        1,
        Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedMs)
      );
      const rawMsg =
        err instanceof Error && err.message
          ? err.message
          : 'Falha ao consultar a última versão na nuvem.';
      const cleanSummary = `Erro na sincronização: ${rawMsg}`.slice(0, 240);
      const nextSyncAtIso = policyToRun.enabled
        ? computeNextCloudSyncIso(policyToRun.intervalMinutes, completedAtIso)
        : '';

      const updatedPolicy: SchoolCloudSyncPolicy = {
        ...policyToRun,
        nextSyncAtIso,
        lastSyncStatus: 'error',
        lastSyncSummary: cleanSummary,
        updatedByEmail: adminEmail,
        updatedAt: completedAtIso,
      };
      try {
        localStorage.setItem(cloudSyncPolicyStorageKey(cleanSchoolId), JSON.stringify(updatedPolicy));
      } catch {
        // ignore
      }

      const entry: SchoolCloudSyncLogEntry = {
        id: `sync-err-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        schoolId: cleanSchoolId,
        schoolName,
        trigger,
        status: 'error',
        intervalMinutes: policyToRun.intervalMinutes,
        classroomsCount: StorageService.getClassrooms().length,
        studentsCount: StorageService.getStudents().length,
        recurringTasksCount: StorageService.getBuscaRecurringTasks().length,
        localCacheRefreshed: false,
        durationMs,
        summary: cleanSummary,
        triggeredByEmail: adminEmail,
        createdAtIso: completedAtIso,
      };
      this.appendCloudSyncHistoryEntry(cleanSchoolId, entry);
      notifyListeners();

      return { entry, policy: updatedPolicy };
    }
  },
};

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
