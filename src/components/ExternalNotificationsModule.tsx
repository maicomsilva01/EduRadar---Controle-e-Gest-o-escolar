import React, { useState, useEffect, useMemo } from 'react';
import {
  Phone,
  MessageSquare,
  CheckCircle2,
  AlertTriangle,
  Search,
  Edit3,
  Send,
  Settings,
  History,
  Users,
  Check,
  CheckCheck,
  Clock,
  XCircle,
  RotateCcw,
  ShieldAlert,
  Play,
  ArrowRight,
  Save,
  X,
  Plus,
  CalendarClock,
  BellRing,
  FastForward,
  CheckSquare,
  Loader2,
} from 'lucide-react';
import {
  Student,
  Classroom,
  UserSessionProfile,
  WhatsAppAutomationConfig,
  WhatsAppDispatchLog,
  WhatsAppDispatchStatus,
  FollowUpReminder,
  FollowUpReminderChannel,
  FollowUpReminderStatus,
} from '../types';
import { StorageService } from '../services/storageService';
import { SchoolRosterSyncService } from '../services/schoolRosterSyncService';
import {
  WhatsappAutomationService,
  formatBrazilianPhone,
  isValidBrazilianPhone,
} from '../services/whatsappAutomationService';
import { WhatsAppHubWorkspace } from './WhatsAppHubWorkspace';

interface ExternalNotificationsModuleProps {
  students: Student[];
  classrooms: Classroom[];
  userSession?: UserSessionProfile | null;
  initialSelectedStudentId?: string;
  onOpenBuscaCase?: (studentId: string) => void;
}

type SubView = 'whatsapp_hub' | 'contacts' | 'reminders' | 'automation' | 'logs';

export const ExternalNotificationsModule: React.FC<ExternalNotificationsModuleProps> = ({
  students,
  classrooms,
  userSession,
  initialSelectedStudentId,
  onOpenBuscaCase,
}) => {
  const [subView, setSubView] = useState<SubView>('whatsapp_hub');
  const [hubSelectedStudentId, setHubSelectedStudentId] = useState<string | undefined>(
    initialSelectedStudentId
  );
  const [config, setConfig] = useState<WhatsAppAutomationConfig>(() =>
    WhatsappAutomationService.getConfig()
  );
  const [logs, setLogs] = useState<WhatsAppDispatchLog[]>(() =>
    WhatsappAutomationService.getLogs()
  );
  const [reminders, setReminders] = useState<FollowUpReminder[]>(() =>
    WhatsappAutomationService.getReminders()
  );
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  // Filters for Contacts view
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [gradeFilter, setGradeFilter] = useState<string>('all');
  const [alertFilter, setAlertFilter] = useState<'all' | 'red' | 'missing_secondary' | 'opt_out'>('all');

  // Filters & Modal State for 24h Follow-Up Reminders
  const [reminderStatusFilter, setReminderStatusFilter] = useState<'all' | FollowUpReminderStatus>('all');
  const [reminderSearchQuery, setReminderSearchQuery] = useState<string>('');
  const [showScheduleModal, setShowScheduleModal] = useState<boolean>(false);
  const [schedStudentId, setSchedStudentId] = useState<string>(students[0]?.id || '');
  const [schedAbsenceDate, setSchedAbsenceDate] = useState<string>(() => new Date().toISOString().split('T')[0]);
  const [schedDelayHours, setSchedDelayHours] = useState<number>(() => config.followUpDelayHours || 24);
  const [schedChannel, setSchedChannel] = useState<FollowUpReminderChannel>(
    () => config.followUpChannel || 'whatsapp_and_team'
  );
  const [schedAssignedRole, setSchedAssignedRole] = useState<string>(
    () => config.followUpAssigneeRole || 'Orientação Pedagógica / Busca Ativa'
  );
  const [schedNotes, setSchedNotes] = useState<string>('');

  // Edit Contact Modal State
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);
  const [editGuardianName, setEditGuardianName] = useState<string>('');
  const [editGuardianRelationship, setEditGuardianRelationship] = useState<string>('Mãe');
  const [editPrimaryPhone, setEditPrimaryPhone] = useState<string>('');
  const [editSecondaryName, setEditSecondaryName] = useState<string>('');
  const [editSecondaryPhone, setEditSecondaryPhone] = useState<string>('');
  const [editOptIn, setEditOptIn] = useState<boolean>(true);
  const [editChannel, setEditChannel] = useState<'whatsapp' | 'sms' | 'whatsapp_and_sms'>('whatsapp');
  const [formError, setFormError] = useState<string | null>(null);
  const [savingContact, setSavingContact] = useState<boolean>(false);

  // Simulation Modal / Drawer State
  const [simTargetStudentId, setSimTargetStudentId] = useState<string>(
    students.find((s) => s.alertLevel !== 'red')?.id || students[0]?.id || ''
  );
  const [simMode, setSimMode] = useState<'sandbox' | 'real_transition'>('sandbox');
  const [activeSimulatedLogs, setActiveSimulatedLogs] = useState<WhatsAppDispatchLog[]>([]);
  const [toastMessage, setToastMessage] = useState<{ text: string; type: 'success' | 'warning' } | null>(null);

  // Logs Filter
  const [logStatusFilter, setLogStatusFilter] = useState<'all' | WhatsAppDispatchStatus>('all');
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);

  useEffect(() => {
    const unsub = WhatsappAutomationService.subscribe(() => {
      setConfig(WhatsappAutomationService.getConfig());
      setLogs(WhatsappAutomationService.getLogs());
      setReminders(WhatsappAutomationService.getReminders());
    });
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
      setReminders(WhatsappAutomationService.getReminders());
    }, 30000);
    return () => {
      unsub();
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (students.length === 0) {
      if (schedStudentId !== '') setSchedStudentId('');
      if (simTargetStudentId !== '') setSimTargetStudentId('');
      return;
    }
    if (!students.some((s) => s.id === schedStudentId)) {
      setSchedStudentId(students[0]?.id || '');
    }
    if (!students.some((s) => s.id === simTargetStudentId)) {
      setSimTargetStudentId(
        students.find((s) => s.alertLevel !== 'red')?.id || students[0]?.id || ''
      );
    }
  }, [students, schedStudentId, simTargetStudentId]);

  useEffect(() => {
    if (initialSelectedStudentId) {
      setHubSelectedStudentId(initialSelectedStudentId);
      setSubView('whatsapp_hub');
    }
  }, [initialSelectedStudentId]);

  // Keep activeSimulatedLogs synced with latest status ticks (queued -> sent -> delivered -> read)
  const syncedSimulatedLogs = useMemo(() => {
    if (activeSimulatedLogs.length === 0) return [];
    const logMap = new Map(logs.map((l) => [l.id, l]));
    return activeSimulatedLogs.map((sim) => logMap.get(sim.id) || sim);
  }, [activeSimulatedLogs, logs]);

  const showToast = (text: string, type: 'success' | 'warning' = 'success') => {
    setToastMessage({ text, type });
    setTimeout(() => setToastMessage(null), 4500);
  };

  // Summary metrics
  const validPrimaryContactsCount = students.filter((s) => isValidBrazilianPhone(s.guardianPhone)).length;
  const secondaryConfiguredCount = students.filter((s) => isValidBrazilianPhone(s.guardianSecondaryPhone)).length;
  const dueRemindersCount = reminders.filter((r) => r.status === 'due').length;
  const scheduledRemindersCount = reminders.filter((r) => r.status === 'scheduled').length;
  const activeRemindersCount = dueRemindersCount + scheduledRemindersCount;
  const deliveredOrReadCount = logs.filter((l) => l.status === 'delivered' || l.status === 'read').length;
  const deliveryRate = logs.length > 0 ? Math.round((deliveredOrReadCount / logs.length) * 100) : 100;

  // Filtered students
  const filteredStudents = useMemo(() => {
    return students.filter((s) => {
      if (gradeFilter !== 'all' && s.grade !== gradeFilter) return false;
      if (alertFilter === 'red' && s.alertLevel !== 'red') return false;
      if (alertFilter === 'missing_secondary' && isValidBrazilianPhone(s.guardianSecondaryPhone)) return false;
      if (alertFilter === 'opt_out' && s.whatsappOptIn !== false) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          s.name.toLowerCase().includes(q) ||
          s.ra.toLowerCase().includes(q) ||
          s.guardianName.toLowerCase().includes(q) ||
          s.guardianPhone.toLowerCase().includes(q) ||
          (s.guardianSecondaryPhone || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [students, gradeFilter, alertFilter, searchQuery]);

  // Filtered 24h follow-up reminders
  const filteredReminders = useMemo(() => {
    return reminders.filter((r) => {
      if (reminderStatusFilter !== 'all' && r.status !== reminderStatusFilter) return false;
      if (reminderSearchQuery.trim()) {
        const q = reminderSearchQuery.toLowerCase();
        return (
          r.studentName.toLowerCase().includes(q) ||
          r.grade.toLowerCase().includes(q) ||
          r.guardianName.toLowerCase().includes(q) ||
          r.assignedRole.toLowerCase().includes(q) ||
          r.notes.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [reminders, reminderStatusFilter, reminderSearchQuery]);

  // Filtered logs
  const filteredLogs = useMemo(() => {
    return logs.filter((l) => {
      if (logStatusFilter !== 'all' && l.status !== logStatusFilter) return false;
      return true;
    });
  }, [logs, logStatusFilter]);

  const openEditModal = (student: Student) => {
    setEditingStudent(student);
    setEditGuardianName(student.guardianName);
    setEditGuardianRelationship(student.guardianRelationship || 'Mãe');
    setEditPrimaryPhone(student.guardianPhone || '');
    setEditSecondaryName(student.guardianSecondaryName || '');
    setEditSecondaryPhone(student.guardianSecondaryPhone || '');
    setEditOptIn(student.whatsappOptIn !== false);
    setEditChannel(student.preferredNotificationChannel || 'whatsapp');
    setFormError(null);
  };

  const handleSaveContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStudent || savingContact) return;

    if (!editGuardianName.trim()) {
      setFormError('Informe o nome completo do responsável principal.');
      return;
    }
    if (!isValidBrazilianPhone(editPrimaryPhone)) {
      setFormError('Informe um número de telefone válido com DDD (10 ou 11 dígitos).');
      return;
    }
    if (editSecondaryPhone.trim() && !isValidBrazilianPhone(editSecondaryPhone)) {
      setFormError('O telefone secundário informado é inválido. Use DDD + número ou deixe em branco.');
      return;
    }

    setFormError(null);
    setSavingContact(true);
    try {
      const formattedPrimary = formatBrazilianPhone(editPrimaryPhone);
      const formattedSecondary = editSecondaryPhone.trim()
        ? formatBrazilianPhone(editSecondaryPhone)
        : undefined;

      const updated = StorageService.updateStudentContact(editingStudent.id, {
        guardianName: editGuardianName.trim(),
        guardianRelationship: editGuardianRelationship,
        guardianPhone: formattedPrimary,
        guardianSecondaryName: editSecondaryName.trim() || undefined,
        guardianSecondaryPhone: formattedSecondary,
        whatsappOptIn: editOptIn,
        preferredNotificationChannel: editChannel,
      });

      if (userSession?.schoolId && userSession.schoolId !== 'legacy-lock') {
        if (userSession.role === 'admin' && updated) {
          await SchoolRosterSyncService.saveStudents(userSession.schoolId, [updated]);
        } else {
          await SchoolRosterSyncService.updateStudentContactForOperator(
            userSession.schoolId,
            editingStudent.id,
            {
              guardianName: editGuardianName.trim(),
              guardianRelationship: editGuardianRelationship,
              guardianPhone: formattedPrimary,
              guardianSecondaryName: editSecondaryName.trim() || undefined,
              guardianSecondaryPhone: formattedSecondary,
              whatsappOptIn: editOptIn,
              preferredNotificationChannel: editChannel,
            }
          );
        }
      }

      showToast(`Contato de ${editingStudent.name} salvo e sincronizado (${formattedPrimary}).`);
      setEditingStudent(null);
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : 'Erro ao sincronizar os contatos do estudante na nuvem.'
      );
    } finally {
      setSavingContact(false);
    }
  };

  const handleRunSimulation = (targetId?: string, overrideMode?: 'sandbox' | 'real_transition') => {
    const idToUse = targetId || simTargetStudentId || students[0]?.id || '';
    if (!idToUse) return;
    const modeToUse = overrideMode || simMode;
    const mutateStats = modeToUse === 'real_transition';

    const result = StorageService.simulateRedAlertTransition(idToUse, mutateStats);
    if (!result) return;

    setSimTargetStudentId(idToUse);
    setActiveSimulatedLogs(result.logs);

    const hasFailed = result.logs.some((l) => l.status === 'failed');
    if (hasFailed && result.logs.every((l) => l.status === 'failed')) {
      showToast(
        `Alerta bloqueado/falhou para ${result.student.name}: ${result.logs[0].failureReason}`,
        'warning'
      );
    } else {
      showToast(
        mutateStats
          ? `Semáforo Vermelho ativado para ${result.student.name}! Alerta WhatsApp enviado para ${result.student.guardianPhone} e Caso de Busca Ativa aberto.`
          : `Simulação executada: alerta WhatsApp disparado para ${result.student.guardianPhone} (${result.student.guardianName}).`
      );
    }
  };

  const handleInsertVariable = (token: string) => {
    WhatsappAutomationService.updateConfig({
      messageTemplateRed: `${config.messageTemplateRed}${config.messageTemplateRed.endsWith(' ') ? '' : ' '}${token}`,
    });
  };

  const handleInsertFollowUpVariable = (token: string) => {
    WhatsappAutomationService.updateConfig({
      followUpTemplate: `${config.followUpTemplate}${config.followUpTemplate.endsWith(' ') ? '' : ' '}${token}`,
    });
  };

  const handleCreateManualReminder = (e: React.FormEvent) => {
    e.preventDefault();
    const targetStudent = students.find((s) => s.id === schedStudentId);
    if (!targetStudent) return;

    const result = WhatsappAutomationService.scheduleFollowUpReminder(targetStudent, {
      absenceDate: schedAbsenceDate,
      delayHours: schedDelayHours,
      channel: schedChannel,
      assignedRole: schedAssignedRole,
      notes: schedNotes || undefined,
      isAutomatic: false,
      forceDuplicate: true,
    });

    showToast(
      `Lembrete de acompanhamento (${result.reminder.delayHours}h) agendado para ${targetStudent.name}.`
    );
    setShowScheduleModal(false);
    setSchedNotes('');
  };

  const handleExecuteReminder = (reminder: FollowUpReminder) => {
    const studentObj = students.find((s) => s.id === reminder.studentId);
    const res = WhatsappAutomationService.executeFollowUpReminder(reminder.id, {
      actorName: 'Equipe Escolar',
      studentOverride: studentObj,
    });
    if (res.reminder) {
      const sentOk = res.logs.filter((l) => l.status !== 'failed').length;
      showToast(
        sentOk > 0
          ? `Lembrete de 24h executado para ${reminder.studentName}: alerta enviado à equipe e WhatsApp disparado ao responsável.`
          : `Lembrete de 24h concluído e registrado para acompanhamento de ${reminder.studentName}.`
      );
    }
  };

  const handleExecuteAllDue = () => {
    const res = WhatsappAutomationService.executeAllDueReminders(students, 'Equipe Escolar');
    if (res.executedCount > 0) {
      showToast(
        `${res.executedCount} lembrete(s) vencido(s) executado(s) (${res.whatsappSentCount} disparo(s) via WhatsApp).`
      );
    }
  };

  const formatCountdownText = (reminder: FollowUpReminder) => {
    const targetMs = new Date(reminder.scheduledForIso).getTime();
    const diffMs = targetMs - nowMs;
    const absMinutes = Math.max(1, Math.round(Math.abs(diffMs) / 60000));
    const hrs = Math.floor(absMinutes / 60);
    const mins = absMinutes % 60;

    if (reminder.status === 'completed') {
      const completedDate = reminder.completedAtIso ? new Date(reminder.completedAtIso) : new Date(targetMs);
      return `Concluído em ${completedDate.toLocaleDateString('pt-BR')} às ${completedDate.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
    }
    if (reminder.status === 'cancelled') {
      return 'Cancelado pela equipe';
    }
    if (diffMs <= 0) {
      return hrs > 0 ? `Pronto há ${hrs}h ${mins}m` : `Pronto há ${mins}m`;
    }
    return hrs > 0 ? `Dispara em ${hrs}h ${mins}m` : `Dispara em ${mins}m`;
  };

  const formatAbsenceDate = (isoDate: string) => {
    const parts = isoDate.split('-');
    return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : isoDate;
  };

  const getChannelLabel = (channel: FollowUpReminderChannel) => {
    switch (channel) {
      case 'whatsapp_and_team':
        return 'WhatsApp + Alerta Equipe';
      case 'whatsapp':
        return 'Somente WhatsApp';
      default:
        return 'Alerta Interno da Equipe';
    }
  };

  const selectedSimStudent = students.find((s) => s.id === simTargetStudentId) || students[0];
  const renderedPreviewText = selectedSimStudent
    ? WhatsappAutomationService.formatMessage(selectedSimStudent, config)
    : '';

  const renderStatusIndicator = (status: WhatsAppDispatchStatus) => {
    switch (status) {
      case 'read':
        return (
          <span className="inline-flex items-center gap-1 text-sky-700 font-medium">
            <CheckCheck className="w-3.5 h-3.5 text-sky-500" />
            <span>Lida</span>
          </span>
        );
      case 'delivered':
        return (
          <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
            <CheckCheck className="w-3.5 h-3.5 text-emerald-600" />
            <span>Entregue</span>
          </span>
        );
      case 'sent':
        return (
          <span className="inline-flex items-center gap-1 text-slate-700 font-medium">
            <Check className="w-3.5 h-3.5 text-slate-500" />
            <span>Enviada</span>
          </span>
        );
      case 'queued':
        return (
          <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
            <Clock className="w-3.5 h-3.5 text-amber-600" />
            <span>Na Fila</span>
          </span>
        );
      case 'failed':
      default:
        return (
          <span className="inline-flex items-center gap-1 text-rose-700 font-medium">
            <XCircle className="w-3.5 h-3.5 text-rose-600" />
            <span>Falha</span>
          </span>
        );
    }
  };

  const getAlertLabel = (level: Student['alertLevel']) => {
    switch (level) {
      case 'red':
        return { label: 'Vermelho (Crítico)', color: 'text-rose-700' };
      case 'orange':
        return { label: 'Laranja (Risco)', color: 'text-orange-700' };
      case 'yellow':
        return { label: 'Amarelo (Atenção)', color: 'text-amber-700' };
      default:
        return { label: 'Verde (Normal)', color: 'text-emerald-700' };
    }
  };

  return (
    <div className="space-y-6">
      {/* Feedback Toast */}
      {toastMessage && (
        <div
          className={`rounded-xl p-4 flex items-center justify-between gap-3 border shadow-xs ${
            toastMessage.type === 'warning'
              ? 'bg-amber-50 border-amber-200 text-amber-900'
              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
        >
          <div className="flex items-center gap-3">
            {toastMessage.type === 'warning' ? (
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
            ) : (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            )}
            <p className="text-sm font-medium">{toastMessage.text}</p>
          </div>
          <button
            onClick={() => setToastMessage(null)}
            className="text-xs opacity-70 hover:opacity-100 p-1"
            aria-label="Fechar aviso"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Top Header & Navigation Subtabs */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              Configuração de Notificações Externas & WhatsApp
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Defina os telefones dos responsáveis de cada estudante e configure os alertas automatizados para o Semáforo Vermelho de evasão.
            </p>
          </div>

          {/* Segmented Sub-View Switch */}
          <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-lg self-start lg:self-auto">
            <button
              onClick={() => setSubView('whatsapp_hub')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                subView === 'whatsapp_hub'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>WhatsApp Web &amp; Comercial</span>
            </button>
            <button
              onClick={() => setSubView('contacts')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                subView === 'contacts'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>Contatos por Aluno</span>
            </button>
            <button
              onClick={() => setSubView('reminders')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                subView === 'reminders'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <CalendarClock className="w-3.5 h-3.5" />
              <span>
                Lembretes 24h ({activeRemindersCount})
              </span>
            </button>
            <button
              onClick={() => setSubView('automation')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                subView === 'automation'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Settings className="w-3.5 h-3.5" />
              <span>Automação & Simulador</span>
            </button>
            <button
              onClick={() => setSubView('logs')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                subView === 'logs'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>Histórico de Disparos ({logs.length})</span>
            </button>
          </div>
        </div>

        {/* 4-Column Flat KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 pt-4 border-t border-slate-100">
          <div>
            <span className="text-xs font-medium text-slate-500 block">Telefones Principais Válidos</span>
            <div className="flex items-baseline gap-2 mt-1">
              <span className="text-xl font-bold font-mono tabular-nums text-slate-900">
                {validPrimaryContactsCount}/{students.length}
              </span>
              <span className="text-xs text-slate-500 font-mono tabular-nums">
                ({secondaryConfiguredCount} secundários)
              </span>
            </div>
          </div>

          <div>
            <span className="text-xs font-medium text-slate-500 block">Gatilho Semáforo Vermelho</span>
            <div className="flex items-center gap-2 mt-1">
              <span
                className={`text-sm font-bold ${
                  config.autoSendOnRedAlert ? 'text-emerald-700' : 'text-slate-600'
                }`}
              >
                {config.autoSendOnRedAlert ? 'Ativo na Chamada' : 'Pausado (Manual)'}
              </span>
            </div>
          </div>

          <div>
            <span className="text-xs font-medium text-slate-500 block">Lembretes 24h (Falta s/ Justif.)</span>
            <div className="flex items-baseline gap-2 mt-1">
              <span
                className={`text-xl font-bold font-mono tabular-nums ${
                  dueRemindersCount > 0 ? 'text-rose-700' : 'text-slate-900'
                }`}
              >
                {activeRemindersCount}
              </span>
              <span className="text-xs text-slate-500 font-mono tabular-nums">
                {dueRemindersCount} prontos · {scheduledRemindersCount} agendados
              </span>
            </div>
          </div>

          <div>
            <span className="text-xs font-medium text-slate-500 block">Taxa de Entrega WhatsApp</span>
            <div className="flex items-baseline gap-2 mt-1">
              <span className="text-xl font-bold font-mono tabular-nums text-emerald-700">
                {deliveryRate}%
              </span>
              <span className="text-xs text-slate-500 font-mono tabular-nums">
                {logs.length} envios registrados
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* ================= VIEW 0: WHATSAPP WEB MIRROR & OFFICIAL BUSINESS HUB ================= */}
      {subView === 'whatsapp_hub' && (
        <WhatsAppHubWorkspace
          students={students}
          classrooms={classrooms}
          logs={logs}
          userSession={userSession}
          initialSelectedStudentId={hubSelectedStudentId}
          onEditStudentContact={openEditModal}
          onOpenBuscaCase={onOpenBuscaCase}
          onNotify={showToast}
        />
      )}

      {/* ================= VIEW 1: GUARDIAN CONTACTS TABLE ================= */}
      {subView === 'contacts' && (
        <div className="space-y-4">
          {/* Search & Filters Bar */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar aluno, RA, responsável ou telefone..."
                className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg pl-9 pr-3 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={gradeFilter}
                onChange={(e) => setGradeFilter(e.target.value)}
                className="text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800 focus:outline-none"
              >
                <option value="all">Todas as Turmas / Séries</option>
                {Array.from(new Set(classrooms.map((c) => c.grade))).map((grade) => (
                  <option key={grade} value={grade}>
                    {grade}
                  </option>
                ))}
              </select>

              <select
                value={alertFilter}
                onChange={(e) =>
                  setAlertFilter(e.target.value as 'all' | 'red' | 'missing_secondary' | 'opt_out')
                }
                className="text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800 focus:outline-none"
              >
                <option value="all">Todos os Contatos</option>
                <option value="red">Somente Semáforo Vermelho</option>
                <option value="missing_secondary">Sem Telefone Secundário</option>
                <option value="opt_out">Com Opt-out (Desativado)</option>
              </select>
            </div>
          </div>

          {/* Students Guardian Contact Grid */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 text-[11px] font-bold text-slate-600 uppercase tracking-wider border-b border-slate-200">
                    <th className="py-3 px-4">Estudante & Turma</th>
                    <th className="py-3 px-4">Responsável Principal</th>
                    <th className="py-3 px-4">WhatsApp Principal</th>
                    <th className="py-3 px-4">Contato Secundário</th>
                    <th className="py-3 px-4">Canal & LGPD</th>
                    <th className="py-3 px-4 text-right">Ações & Simulação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filteredStudents.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-500">
                        Nenhum estudante encontrado para os filtros aplicados.
                      </td>
                    </tr>
                  ) : (
                    filteredStudents.map((std) => {
                      const alertMeta = getAlertLabel(std.alertLevel);
                      const validPhone = isValidBrazilianPhone(std.guardianPhone);
                      const optIn = std.whatsappOptIn !== false;

                      return (
                        <tr key={std.id} className="hover:bg-slate-50/70 transition-colors">
                          {/* Student */}
                          <td className="py-3 px-4">
                            <div className="font-semibold text-slate-900">{std.name}</div>
                            <div className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1.5">
                              <span>{std.grade}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">Freq: {std.attendanceRate}%</span>
                              <span aria-hidden="true">·</span>
                              <span className={`font-semibold ${alertMeta.color}`}>{alertMeta.label}</span>
                            </div>
                          </td>

                          {/* Primary Guardian */}
                          <td className="py-3 px-4">
                            <div className="font-medium text-slate-800">{std.guardianName}</div>
                            <div className="text-[11px] text-slate-500">{std.guardianRelationship}</div>
                          </td>

                          {/* Primary Phone */}
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="flex items-center gap-1.5 font-mono tabular-nums font-semibold text-slate-900">
                              <Phone className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                              <span>{std.guardianPhone || 'Não informado'}</span>
                            </div>
                            {!validPhone && (
                              <span className="text-[11px] text-rose-600 font-medium">
                                Número inválido para envio
                              </span>
                            )}
                          </td>

                          {/* Secondary Phone */}
                          <td className="py-3 px-4 whitespace-nowrap">
                            {std.guardianSecondaryPhone ? (
                              <div>
                                <div className="font-mono tabular-nums text-slate-800 font-medium">
                                  {std.guardianSecondaryPhone}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {std.guardianSecondaryName || 'Contato de Emergência'}
                                </div>
                              </div>
                            ) : (
                              <button
                                onClick={() => openEditModal(std)}
                                className="text-[11px] text-slate-500 hover:text-emerald-700 font-medium inline-flex items-center gap-1"
                              >
                                <Plus className="w-3 h-3" />
                                <span>Adicionar secundário</span>
                              </button>
                            )}
                          </td>

                          {/* Channel & Opt-in */}
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="text-slate-700 font-medium">
                              {std.preferredNotificationChannel === 'sms'
                                ? 'Somente SMS'
                                : std.preferredNotificationChannel === 'whatsapp_and_sms'
                                ? 'WhatsApp + SMS'
                                : 'WhatsApp Oficial'}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {optIn ? (
                                <span className="text-emerald-700 font-medium">Autorizado (LGPD)</span>
                              ) : (
                                <span className="text-rose-600 font-medium">Envio Pausado (Opt-out)</span>
                              )}
                            </div>
                          </td>

                          {/* Actions */}
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                onClick={() => openEditModal(std)}
                                className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors inline-flex items-center gap-1"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                <span>Editar</span>
                              </button>

                              <button
                                onClick={() => {
                                  setHubSelectedStudentId(std.id);
                                  setSubView('whatsapp_hub');
                                }}
                                title="Atender no WhatsApp Web Espelhado ou Conta Comercial Oficial com Agente"
                                className="px-2.5 py-1.5 text-xs font-semibold text-white bg-[#075e54] hover:bg-[#064e46] rounded-lg transition-colors inline-flex items-center gap-1"
                              >
                                <MessageSquare className="w-3.5 h-3.5" />
                                <span>WhatsApp</span>
                              </button>

                              <button
                                onClick={() => {
                                  setSubView('automation');
                                  setSimMode('sandbox');
                                  handleRunSimulation(std.id, 'sandbox');
                                }}
                                title="Simular disparo de Semáforo Vermelho para este número"
                                className="px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors inline-flex items-center gap-1"
                              >
                                <Send className="w-3.5 h-3.5" />
                                <span>Simular Alerta</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================= VIEW 1B: 24H PROACTIVE FOLLOW-UP REMINDERS ================= */}
      {subView === 'reminders' && (
        <div className="space-y-4">
          {/* Operational Summary & Quick Rule Status */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <BellRing className="w-4 h-4 text-emerald-600 shrink-0" />
                <h3 className="text-sm font-bold text-slate-900">
                  Agendamento Automático de Acompanhamento Pós-Falta Não Justificada
                </h3>
              </div>
              <p className="text-xs text-slate-500">
                Regra ativa:{' '}
                <span className="font-semibold text-slate-800">
                  {config.autoSchedule24hFollowUp
                    ? `Agendar automaticamente ${config.followUpDelayHours}h após falta não justificada`
                    : 'Agendamento automático pausado (apenas manual)'}
                </span>
                <span aria-hidden="true"> · </span>
                <span>Canal: {getChannelLabel(config.followUpChannel)}</span>
                <span aria-hidden="true"> · </span>
                <span>Equipe: {config.followUpAssigneeRole}</span>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {dueRemindersCount > 0 && (
                <button
                  onClick={handleExecuteAllDue}
                  className="px-3 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shadow-xs"
                >
                  <CheckSquare className="w-3.5 h-3.5" />
                  <span>Executar Prontos ({dueRemindersCount})</span>
                </button>
              )}
              <button
                onClick={() => {
                  setSchedDelayHours(config.followUpDelayHours || 24);
                  setSchedChannel(config.followUpChannel || 'whatsapp_and_team');
                  setSchedAssignedRole(config.followUpAssigneeRole || 'Orientação Pedagógica / Busca Ativa');
                  setShowScheduleModal(true);
                }}
                className="px-3 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shadow-xs"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Agendar Lembrete 24h</span>
              </button>
            </div>
          </div>

          {/* Search & Status Filters */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-lg">
              {(
                [
                  { id: 'all', label: `Todos (${reminders.length})` },
                  { id: 'due', label: `Prontos p/ Ação (${dueRemindersCount})` },
                  { id: 'scheduled', label: `Em Contagem (${scheduledRemindersCount})` },
                  { id: 'completed', label: 'Concluídos' },
                  { id: 'cancelled', label: 'Cancelados' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setReminderStatusFilter(tab.id)}
                  className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    reminderStatusFilter === tab.id
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={reminderSearchQuery}
                onChange={(e) => setReminderSearchQuery(e.target.value)}
                placeholder="Buscar estudante, responsável ou equipe..."
                className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg pl-9 pr-3 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          </div>

          {/* 24h Reminders Data Grid */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 text-[11px] font-bold text-slate-600 uppercase tracking-wider border-b border-slate-200">
                    <th className="py-3 px-4">Estudante & Data da Falta</th>
                    <th className="py-3 px-4">Contagem / Prazo</th>
                    <th className="py-3 px-4">Canal & Equipe Atribuída</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filteredReminders.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-12 px-4 text-center space-y-3">
                        <div className="text-slate-500 text-xs">
                          Nenhum lembrete de acompanhamento encontrado para o filtro selecionado.
                        </div>
                        <button
                          onClick={() => setShowScheduleModal(true)}
                          className="px-3.5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg inline-flex items-center gap-1.5"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Agendar Lembrete 24h</span>
                        </button>
                      </td>
                    </tr>
                  ) : (
                    filteredReminders.map((rem) => {
                      const dueDateObj = new Date(rem.scheduledForIso);
                      const dueFormatted = `${dueDateObj.toLocaleDateString('pt-BR')} às ${dueDateObj.toLocaleTimeString('pt-BR', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}`;

                      return (
                        <tr key={rem.id} className="hover:bg-slate-50/70 transition-colors">
                          {/* Student & Absence Info */}
                          <td className="py-3 px-4">
                            <div className="font-semibold text-slate-900">{rem.studentName}</div>
                            <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-1.5">
                              <span>{rem.grade}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                Falta em {formatAbsenceDate(rem.absenceDate)}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>{rem.isAutomatic ? 'Automático (Chamada)' : 'Agendamento Manual'}</span>
                            </div>
                            {rem.notes && (
                              <div className="text-[11px] text-slate-600 mt-1 line-clamp-1">
                                {rem.notes}
                              </div>
                            )}
                          </td>

                          {/* Countdown / Scheduled Timestamp */}
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="font-mono tabular-nums font-semibold text-slate-800">
                              {dueFormatted}
                            </div>
                            <div
                              className={`text-[11px] font-mono tabular-nums mt-0.5 ${
                                rem.status === 'due'
                                  ? 'text-rose-700 font-semibold'
                                  : rem.status === 'scheduled'
                                  ? 'text-amber-700 font-medium'
                                  : 'text-slate-500'
                              }`}
                            >
                              {formatCountdownText(rem)}
                            </div>
                          </td>

                          {/* Channel & Assigned Team */}
                          <td className="py-3 px-4">
                            <div className="font-medium text-slate-800">{rem.assignedRole}</div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {getChannelLabel(rem.channel)}
                              <span aria-hidden="true"> · </span>
                              <span className="font-mono tabular-nums">{rem.guardianPhone}</span>
                            </div>
                          </td>

                          {/* Status */}
                          <td className="py-3 px-4 whitespace-nowrap">
                            {rem.status === 'due' && (
                              <span className="inline-flex items-center gap-1.5 text-rose-700 font-semibold">
                                <BellRing className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                                <span>Pronto p/ Ação (24h+)</span>
                              </span>
                            )}
                            {rem.status === 'scheduled' && (
                              <span className="inline-flex items-center gap-1.5 text-amber-700 font-medium">
                                <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                <span>Agendado ({rem.delayHours}h)</span>
                              </span>
                            )}
                            {rem.status === 'completed' && (
                              <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                <span>Concluído</span>
                              </span>
                            )}
                            {rem.status === 'cancelled' && (
                              <span className="inline-flex items-center gap-1.5 text-slate-500 font-medium">
                                <XCircle className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                <span>Cancelado</span>
                              </span>
                            )}
                          </td>

                          {/* Row Actions */}
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {(rem.status === 'due' || rem.status === 'scheduled') && (
                                <>
                                  <button
                                    onClick={() => handleExecuteReminder(rem)}
                                    className="px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors inline-flex items-center gap-1 whitespace-nowrap"
                                  >
                                    <Send className="w-3 h-3" />
                                    <span>Executar Agora</span>
                                  </button>

                                  {rem.status === 'scheduled' && (
                                    <button
                                      onClick={() => {
                                        WhatsappAutomationService.fastForwardReminderToDue(rem.id);
                                        showToast(
                                          `Contagem de 24h simulada como vencida para ${rem.studentName}.`
                                        );
                                      }}
                                      title="Simular passagem das 24h para testar disparo imediato"
                                      className="px-2.5 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition-colors inline-flex items-center gap-1 whitespace-nowrap"
                                    >
                                      <FastForward className="w-3 h-3" />
                                      <span>Simular 24h</span>
                                    </button>
                                  )}

                                  <button
                                    onClick={() => {
                                      WhatsappAutomationService.rescheduleFollowUpReminder(rem.id, 24);
                                      showToast(
                                        `Lembrete de ${rem.studentName} reagendado para +24h.`
                                      );
                                    }}
                                    className="px-2 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
                                  >
                                    +24h
                                  </button>

                                  <button
                                    onClick={() => {
                                      WhatsappAutomationService.cancelFollowUpReminder(rem.id);
                                      showToast(`Lembrete de ${rem.studentName} cancelado.`, 'warning');
                                    }}
                                    className="px-2 py-1.5 text-xs font-medium text-slate-500 hover:text-rose-700 rounded-lg transition-colors whitespace-nowrap"
                                  >
                                    Cancelar
                                  </button>
                                </>
                              )}

                              {(rem.status === 'completed' || rem.status === 'cancelled') &&
                                onOpenBuscaCase && (
                                  <button
                                    onClick={() => onOpenBuscaCase(rem.studentId)}
                                    className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
                                  >
                                    <span>Busca Ativa</span>
                                    <ArrowRight className="w-3 h-3" />
                                  </button>
                                )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================= VIEW 2: AUTOMATION RULES & LIVE WHATSAPP SIMULATOR ================= */}
      {subView === 'automation' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Rules & Message Template Editor */}
          <div className="lg:col-span-7 space-y-6">
            <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Regras de Disparo Automático (Semáforo Vermelho)
                </h3>
                <p className="text-xs text-slate-500">
                  Executado automaticamente sempre que a chamada diária leva um aluno a ≥ 20% de faltas ou frequência &lt; 80%.
                </p>
              </div>
              <button
                onClick={() => {
                  WhatsappAutomationService.resetDefaultTemplate();
                  showToast('Template padrão restaurado com sucesso.');
                }}
                className="text-xs font-medium text-slate-600 hover:text-slate-900 inline-flex items-center gap-1 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Restaurar Modelo</span>
              </button>
            </div>

            {/* Toggle Switches */}
            <div className="space-y-3">
              <label className="flex items-start justify-between gap-4 p-3 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer">
                <div>
                  <span className="text-xs font-semibold text-slate-900 block">
                    Disparo automático ao atingir Semáforo Vermelho
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Envia alerta via API Oficial do WhatsApp imediatamente após salvar a chamada escolar.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={config.autoSendOnRedAlert}
                  onChange={(e) =>
                    WhatsappAutomationService.updateConfig({ autoSendOnRedAlert: e.target.checked })
                  }
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
              </label>

              <label className="flex items-start justify-between gap-4 p-3 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer">
                <div>
                  <span className="text-xs font-semibold text-slate-900 block">
                    Notificar telefone secundário em cópia
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Caso o aluno possua segundo contato cadastrado (ex: avó, pai), dispara o alerta para ambos simultaneamente.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={config.includeSecondaryContact}
                  onChange={(e) =>
                    WhatsappAutomationService.updateConfig({ includeSecondaryContact: e.target.checked })
                  }
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
              </label>

              <label className="flex items-start justify-between gap-4 p-3 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer">
                <div>
                  <span className="text-xs font-semibold text-slate-900 block">
                    Anexar aviso de risco no Programa Pé-de-Meia (Ensino Médio)
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Inclui alerta legal automático sobre a exigência de 80% de frequência mensal (Lei nº 14.818/24).
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={config.includePedemeiaWarning}
                  onChange={(e) =>
                    WhatsappAutomationService.updateConfig({ includePedemeiaWarning: e.target.checked })
                  }
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
              </label>
            </div>

            {/* Sender Name & Cooldown */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nome da Unidade Remetente
                </label>
                <input
                  type="text"
                  value={config.schoolSenderName}
                  onChange={(e) =>
                    WhatsappAutomationService.updateConfig({ schoolSenderName: e.target.value })
                  }
                  className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Intervalo Mínimo Entre Disparos (Cooldown)
                </label>
                <select
                  value={config.cooldownHours}
                  onChange={(e) =>
                    WhatsappAutomationService.updateConfig({ cooldownHours: Number(e.target.value) })
                  }
                  className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  <option value={12}>12 horas por família</option>
                  <option value={24}>24 horas por família (Recomendado)</option>
                  <option value={48}>48 horas por família</option>
                  <option value={72}>72 horas por família</option>
                </select>
              </div>
            </div>

            {/* Template Editor */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-700">
                  Modelo de Mensagem Automática (Semáforo Vermelho)
                </label>
                <div className="flex flex-wrap items-center gap-1">
                  {['{{responsavel}}', '{{aluno}}', '{{turma}}', '{{frequencia}}', '{{faltas}}'].map(
                    (token) => (
                      <button
                        key={token}
                        type="button"
                        onClick={() => handleInsertVariable(token)}
                        className="px-2 py-0.5 text-[11px] font-mono bg-slate-100 hover:bg-slate-200 text-slate-700 rounded border border-slate-200 transition-colors"
                      >
                        {token}
                      </button>
                    )
                  )}
                </div>
              </div>

              <textarea
                rows={6}
                value={config.messageTemplateRed}
                onChange={(e) =>
                  WhatsappAutomationService.updateConfig({ messageTemplateRed: e.target.value })
                }
                className="w-full text-xs font-mono leading-relaxed bg-slate-50 border border-slate-200 rounded-lg p-3 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          </div>

            {/* Second Rules Block: Proactive 24h Follow-Up after Unjustified Absence */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-5">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Lembretes Automáticos 24h Pós-Falta Não Justificada
                  </h3>
                  <p className="text-xs text-slate-500">
                    Agenda automaticamente um acompanhamento para a equipe escolar e família após ausência sem justificativa na chamada.
                  </p>
                </div>
                <button
                  onClick={() => {
                    WhatsappAutomationService.resetDefaultFollowUpTemplate();
                    showToast('Modelo de lembrete 24h restaurado.');
                  }}
                  className="text-xs font-medium text-slate-600 hover:text-slate-900 inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Restaurar Modelo 24h</span>
                </button>
              </div>

              <label className="flex items-start justify-between gap-4 p-3 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer">
                <div>
                  <span className="text-xs font-semibold text-slate-900 block">
                    Agendar lembrete automático após falta não justificada
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Sempre que um aluno for marcado como ausente (não justificado), cria um lembrete proativo programado para 24h depois.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={config.autoSchedule24hFollowUp}
                  onChange={(e) =>
                    WhatsappAutomationService.updateConfig({
                      autoSchedule24hFollowUp: e.target.checked,
                    })
                  }
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Prazo Após a Falta
                  </label>
                  <select
                    value={config.followUpDelayHours}
                    onChange={(e) =>
                      WhatsappAutomationService.updateConfig({
                        followUpDelayHours: Number(e.target.value),
                      })
                    }
                    className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    <option value={12}>12 horas após falta</option>
                    <option value={24}>24 horas após falta (Padrão)</option>
                    <option value={36}>36 horas após falta</option>
                    <option value={48}>48 horas após falta</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Canal do Lembrete
                  </label>
                  <select
                    value={config.followUpChannel}
                    onChange={(e) =>
                      WhatsappAutomationService.updateConfig({
                        followUpChannel: e.target.value as FollowUpReminderChannel,
                      })
                    }
                    className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    <option value="whatsapp_and_team">WhatsApp + Alerta Equipe</option>
                    <option value="team_alert">Somente Alerta Equipe</option>
                    <option value="whatsapp">Somente WhatsApp</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Equipe / Setor Responsável
                  </label>
                  <input
                    type="text"
                    value={config.followUpAssigneeRole}
                    onChange={(e) =>
                      WhatsappAutomationService.updateConfig({
                        followUpAssigneeRole: e.target.value,
                      })
                    }
                    className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-slate-700">
                    Mensagem de Acompanhamento Preventivo (24h)
                  </label>
                  <div className="flex flex-wrap items-center gap-1">
                    {['{{responsavel}}', '{{aluno}}', '{{turma}}', '{{data_falta}}', '{{horas}}'].map(
                      (token) => (
                        <button
                          key={token}
                          type="button"
                          onClick={() => handleInsertFollowUpVariable(token)}
                          className="px-2 py-0.5 text-[11px] font-mono bg-slate-100 hover:bg-slate-200 text-slate-700 rounded border border-slate-200 transition-colors"
                        >
                          {token}
                        </button>
                      )
                    )}
                  </div>
                </div>
                <textarea
                  rows={4}
                  value={config.followUpTemplate}
                  onChange={(e) =>
                    WhatsappAutomationService.updateConfig({ followUpTemplate: e.target.value })
                  }
                  className="w-full text-xs font-mono leading-relaxed bg-slate-50 border border-slate-200 rounded-lg p-3 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            </div>
          </div>

          {/* Right Column: Live Simulation Console + WhatsApp Preview */}
          <div className="lg:col-span-5 space-y-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Simulador de Disparo no Semáforo Vermelho
                </h3>
                <p className="text-xs text-slate-500">
                  Teste a entrega real da mensagem personalizada para o telefone configurado do responsável.
                </p>
              </div>

              {/* Select Student to Simulate */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-700">
                  Selecionar Estudante para Teste
                </label>
                <select
                  value={simTargetStudentId}
                  onChange={(e) => setSimTargetStudentId(e.target.value)}
                  className="w-full text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800"
                >
                  {students.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.grade}) · {s.guardianPhone}
                    </option>
                  ))}
                </select>
              </div>

              {/* Simulation Mode Toggle */}
              <div className="grid grid-cols-2 gap-1 bg-slate-100 p-1 rounded-lg">
                <button
                  type="button"
                  onClick={() => setSimMode('sandbox')}
                  className={`py-1.5 px-2 text-xs font-semibold rounded-md transition-colors ${
                    simMode === 'sandbox'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Teste Sandbox (Sem Faltas)
                </button>
                <button
                  type="button"
                  onClick={() => setSimMode('real_transition')}
                  className={`py-1.5 px-2 text-xs font-semibold rounded-md transition-colors ${
                    simMode === 'real_transition'
                      ? 'bg-white text-rose-700 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Ativar Semáforo Vermelho
                </button>
              </div>

              {selectedSimStudent && (
                <div className="text-xs text-slate-600 space-y-1 pt-1">
                  <div className="flex items-center justify-between">
                    <span>Destinatário principal:</span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900">
                      {selectedSimStudent.guardianPhone}
                    </span>
                  </div>
                  {config.includeSecondaryContact && selectedSimStudent.guardianSecondaryPhone && (
                    <div className="flex items-center justify-between">
                      <span>Cópia secundária:</span>
                      <span className="font-mono tabular-nums font-semibold text-slate-900">
                        {selectedSimStudent.guardianSecondaryPhone}
                      </span>
                    </div>
                  )}
                  <div className="flex items-center justify-between">
                    <span>Modo de execução:</span>
                    <span className="font-medium text-slate-800">
                      {simMode === 'real_transition'
                        ? 'Altera aluno p/ Vermelho + Busca Ativa + Push'
                        : 'Apenas simulação de envio WhatsApp'}
                    </span>
                  </div>
                </div>
              )}

              <button
                onClick={() => handleRunSimulation()}
                className={`w-full py-2.5 px-4 text-xs font-semibold text-white rounded-lg transition-colors flex items-center justify-center gap-2 shadow-xs ${
                  simMode === 'real_transition'
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                <Play className="w-3.5 h-3.5" />
                <span>
                  {simMode === 'real_transition'
                    ? 'Simular Entrada em Semáforo Vermelho e Enviar'
                    : 'Simular Envio de Alerta WhatsApp Agora'}
                </span>
              </button>
            </div>

            {/* Live WhatsApp Phone Preview */}
            <div className="bg-slate-900 rounded-2xl p-3 border border-slate-800 shadow-md">
              <div className="bg-[#e5ddd5] rounded-xl overflow-hidden flex flex-col">
                {/* WhatsApp Top Bar */}
                <div className="bg-[#075e54] text-white px-3.5 py-2.5 flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-full bg-white/20 flex items-center justify-center font-bold text-xs">
                      ER
                    </div>
                    <div>
                      <div className="text-xs font-bold leading-tight">
                        {config.schoolSenderName}
                      </div>
                      <div className="text-[11px] text-emerald-100 font-mono tabular-nums">
                        Para: {selectedSimStudent?.guardianPhone}
                      </div>
                    </div>
                  </div>
                  <MessageSquare className="w-4 h-4 text-emerald-200" />
                </div>

                {/* Message Preview Bubble */}
                <div className="p-3.5 space-y-2.5 max-h-72 overflow-y-auto">
                  <div className="bg-white rounded-lg rounded-tl-none p-3 shadow-2xs text-xs text-slate-900 whitespace-pre-wrap leading-relaxed">
                    {renderedPreviewText}
                    <div className="flex items-center justify-end gap-1 mt-1.5 text-[10px] text-slate-500 font-mono tabular-nums">
                      <span>
                        {new Date().toLocaleTimeString('pt-BR', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                      <CheckCheck className="w-3.5 h-3.5 text-sky-500" />
                    </div>
                  </div>

                  {/* Live Delivery Pipeline Feedback for Current Simulation */}
                  {syncedSimulatedLogs.length > 0 && (
                    <div className="bg-white/95 border border-slate-200 rounded-lg p-2.5 space-y-2">
                      <div className="text-[11px] font-bold text-slate-700">
                        Telemetria do Disparo Simulado:
                      </div>
                      {syncedSimulatedLogs.map((sLog) => (
                        <div
                          key={sLog.id}
                          className="flex items-center justify-between text-[11px] border-t border-slate-100 pt-1.5"
                        >
                          <div className="font-mono tabular-nums text-slate-700">
                            {sLog.phoneNumber} ({sLog.recipientType === 'primary' ? 'Principal' : 'Secundário'})
                          </div>
                          <div>{renderStatusIndicator(sLog.status)}</div>
                        </div>
                      ))}

                      {syncedSimulatedLogs[0] &&
                        syncedSimulatedLogs[0].status !== 'failed' &&
                        !syncedSimulatedLogs[0].familyReply && (
                          <button
                            onClick={() => {
                              WhatsappAutomationService.simulateFamilyReply(
                                syncedSimulatedLogs[0].id,
                                'Recebido! Vamos comparecer à escola amanhã às 08h para conversar com a coordenação.'
                              );
                              showToast('Resposta simulada do responsável registrada na auditoria.');
                            }}
                            className="w-full mt-1 py-1.5 px-2 text-[11px] font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded transition-colors"
                          >
                            Simular Resposta do Responsável no WhatsApp
                          </button>
                        )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================= VIEW 3: DISPATCH HISTORY & AUDIT LOGS ================= */}
      {subView === 'logs' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-lg">
              {(
                [
                  { id: 'all', label: 'Todos' },
                  { id: 'read', label: 'Lidas' },
                  { id: 'delivered', label: 'Entregues' },
                  { id: 'sent', label: 'Enviadas' },
                  { id: 'failed', label: 'Falhas' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setLogStatusFilter(tab.id)}
                  className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors ${
                    logStatusFilter === tab.id
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <button
              onClick={() => {
                WhatsappAutomationService.clearLogs();
                showToast('Histórico de disparos limpo.');
              }}
              className="text-xs font-medium text-slate-600 hover:text-rose-700 self-end sm:self-auto"
            >
              Limpar Histórico
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 text-[11px] font-bold text-slate-600 uppercase tracking-wider border-b border-slate-200">
                    <th className="py-3 px-4">Data / Hora</th>
                    <th className="py-3 px-4">Estudante</th>
                    <th className="py-3 px-4">Responsável & Telefone</th>
                    <th className="py-3 px-4">Gatilho</th>
                    <th className="py-3 px-4">Entrega API</th>
                    <th className="py-3 px-4 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filteredLogs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-500">
                        Nenhum disparo registrado para o filtro selecionado.
                      </td>
                    </tr>
                  ) : (
                    filteredLogs.map((log) => {
                      const isExpanded = expandedLogId === log.id;
                      return (
                        <React.Fragment key={log.id}>
                          <tr className="hover:bg-slate-50/70 transition-colors">
                            <td className="py-3 px-4 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                              {log.timestamp}
                            </td>
                            <td className="py-3 px-4">
                              <div className="font-semibold text-slate-900">{log.studentName}</div>
                              <div className="text-[11px] text-slate-500">{log.grade}</div>
                            </td>
                            <td className="py-3 px-4">
                              <div className="font-medium text-slate-800">{log.guardianName}</div>
                              <div className="text-[11px] font-mono tabular-nums text-slate-600">
                                {log.phoneNumber} ·{' '}
                                {log.recipientType === 'primary' ? 'Principal' : 'Secundário'}
                              </div>
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap text-slate-700">
                              {log.triggerSource === 'auto_red_alert'
                                ? 'Automático · Semáforo Vermelho'
                                : log.triggerSource === 'followup_reminder_24h'
                                ? 'Lembrete 24h · Falta s/ Justif.'
                                : log.triggerSource === 'agent_structured_mirror'
                                ? 'WhatsApp Web Espelhado · Agente'
                                : log.triggerSource === 'agent_structured_official'
                                ? 'Conta Comercial Oficial · Agente'
                                : log.triggerSource === 'simulation_test'
                                ? 'Simulação Sandbox'
                                : 'Disparo Manual'}
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <div>{renderStatusIndicator(log.status)}</div>
                              {log.failureReason && (
                                <div className="text-[11px] text-rose-600 mt-0.5">
                                  {log.failureReason}
                                </div>
                              )}
                              {log.familyReply && (
                                <div className="text-[11px] text-emerald-700 font-medium mt-0.5">
                                  Resposta recebida da família
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-2">
                                <button
                                  onClick={() => setExpandedLogId(isExpanded ? null : log.id)}
                                  className="text-xs font-medium text-slate-700 hover:text-slate-900 underline"
                                >
                                  {isExpanded ? 'Ocultar' : 'Ver Mensagem'}
                                </button>
                                {onOpenBuscaCase && (
                                  <button
                                    onClick={() => onOpenBuscaCase(log.studentId)}
                                    className="px-2 py-1 text-[11px] font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 rounded border border-rose-200 inline-flex items-center gap-1"
                                  >
                                    <span>Busca Ativa</span>
                                    <ArrowRight className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr className="bg-slate-50/70">
                              <td colSpan={6} className="px-4 py-3 space-y-2">
                                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 font-mono">
                                  <span>ID Meta API: {log.whatsappMessageId}</span>
                                  {log.latencyMs && <span>Latência: {log.latencyMs}ms</span>}
                                </div>
                                <div className="bg-white border border-slate-200 rounded-lg p-3 text-xs text-slate-800 whitespace-pre-wrap">
                                  {log.messagePreview}
                                </div>
                                {log.familyReply && (
                                  <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-xs text-emerald-900">
                                    <span className="font-bold">Resposta do Responsável: </span>
                                    {log.familyReply}
                                  </div>
                                )}
                                <div className="flex items-center justify-end gap-2">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setHubSelectedStudentId(log.studentId);
                                      setSubView('whatsapp_hub');
                                    }}
                                    className="text-xs font-semibold text-emerald-700 hover:text-emerald-800"
                                  >
                                    Abrir no WhatsApp Web &amp; Justificativa →
                                  </button>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================= EDIT GUARDIAN CONTACT MODAL ================= */}
      {editingStudent && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-xl border border-slate-200 space-y-4">
            <div className="flex items-start justify-between pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Configurar Contatos do Responsável
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {editingStudent.name} · {editingStudent.grade} · RA {editingStudent.ra}
                </p>
              </div>
              <button
                onClick={() => setEditingStudent(null)}
                className="text-slate-400 hover:text-slate-600 p-1"
                aria-label="Fechar modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {formError && (
              <div className="bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-lg p-3 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleSaveContact} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Nome do Responsável Principal
                  </label>
                  <input
                    type="text"
                    value={editGuardianName}
                    onChange={(e) => setEditGuardianName(e.target.value)}
                    placeholder="Ex: Maria Aparecida da Silva"
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    required
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Parentesco</label>
                  <select
                    value={editGuardianRelationship}
                    onChange={(e) => setEditGuardianRelationship(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none"
                  >
                    <option value="Mãe">Mãe</option>
                    <option value="Pai">Pai</option>
                    <option value="Avó / Avô">Avó / Avô</option>
                    <option value="Tia / Tio">Tia / Tio</option>
                    <option value="Responsável Legal">Responsável Legal</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Telefone / WhatsApp Principal (com DDD)
                </label>
                <input
                  type="tel"
                  value={editPrimaryPhone}
                  onChange={(e) => setEditPrimaryPhone(formatBrazilianPhone(e.target.value))}
                  placeholder="(11) 99999-9999"
                  className="w-full font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  required
                />
              </div>

              <div className="pt-2 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Contato Secundário (Opcional)
                  </label>
                  <input
                    type="text"
                    value={editSecondaryName}
                    onChange={(e) => setEditSecondaryName(e.target.value)}
                    placeholder="Ex: José (Pai / Trabalho)"
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Telefone Secundário (com DDD)
                  </label>
                  <input
                    type="tel"
                    value={editSecondaryPhone}
                    onChange={(e) => setEditSecondaryPhone(formatBrazilianPhone(e.target.value))}
                    placeholder="(11) 98888-8888"
                    className="w-full font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Canal Preferencial de Envio
                  </label>
                  <select
                    value={editChannel}
                    onChange={(e) =>
                      setEditChannel(e.target.value as 'whatsapp' | 'sms' | 'whatsapp_and_sms')
                    }
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
                  >
                    <option value="whatsapp">WhatsApp Oficial</option>
                    <option value="whatsapp_and_sms">WhatsApp + SMS Redundante</option>
                    <option value="sms">Somente SMS</option>
                  </select>
                </div>

                <div className="flex items-end pb-1">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editOptIn}
                      onChange={(e) => setEditOptIn(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                    <span className="font-medium text-slate-700">
                      Família autorizou alertas WhatsApp (LGPD)
                    </span>
                  </label>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingStudent(null)}
                  className="px-4 py-2 font-medium text-slate-600 hover:text-slate-900"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingContact}
                  className="px-4 py-2 font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 rounded-lg shadow-xs inline-flex items-center gap-1.5"
                >
                  {savingContact ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>{savingContact ? 'Salvando...' : 'Salvar Contatos'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================= SCHEDULE 24H FOLLOW-UP MODAL ================= */}
      {showScheduleModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-xl border border-slate-200 space-y-4">
            <div className="flex items-start justify-between pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Agendar Lembrete de Acompanhamento (24h)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Programe um retorno proativo da equipe escolar após falta não justificada.
                </p>
              </div>
              <button
                onClick={() => setShowScheduleModal(false)}
                className="text-slate-400 hover:text-slate-600 p-1"
                aria-label="Fechar modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateManualReminder} className="space-y-4 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Estudante
                </label>
                <select
                  value={schedStudentId}
                  onChange={(e) => setSchedStudentId(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  {students.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.grade}) · {s.guardianPhone}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Data da Falta Não Justificada
                  </label>
                  <input
                    type="date"
                    value={schedAbsenceDate}
                    onChange={(e) => setSchedAbsenceDate(e.target.value)}
                    className="w-full font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    required
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Prazo para Disparo
                  </label>
                  <select
                    value={schedDelayHours}
                    onChange={(e) => setSchedDelayHours(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none"
                  >
                    <option value={24}>24 horas (Padrão)</option>
                    <option value={12}>12 horas</option>
                    <option value={36}>36 horas</option>
                    <option value={48}>48 horas</option>
                    <option value={0}>Imediato (Pronto p/ Ação)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Canal de Notificação
                  </label>
                  <select
                    value={schedChannel}
                    onChange={(e) => setSchedChannel(e.target.value as FollowUpReminderChannel)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none"
                  >
                    <option value="whatsapp_and_team">WhatsApp + Alerta Equipe</option>
                    <option value="team_alert">Somente Alerta Equipe</option>
                    <option value="whatsapp">Somente WhatsApp</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Equipe / Responsável Atribuído
                  </label>
                  <input
                    type="text"
                    value={schedAssignedRole}
                    onChange={(e) => setSchedAssignedRole(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Observações de Acompanhamento (Opcional)
                </label>
                <textarea
                  rows={2}
                  value={schedNotes}
                  onChange={(e) => setSchedNotes(e.target.value)}
                  placeholder="Ex: Verificar se houve problema de transporte escolar ou motivo médico."
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowScheduleModal(false)}
                  className="px-4 py-2 font-medium text-slate-600 hover:text-slate-900"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg shadow-xs inline-flex items-center gap-1.5"
                >
                  <CalendarClock className="w-3.5 h-3.5" />
                  <span>Confirmar Agendamento</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
