import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Bell,
  BellRing,
  CalendarClock,
  CheckCircle2,
  Clock,
  Edit3,
  Loader2,
  Mail,
  Plus,
  Send,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  OperatorAccount,
  SchoolCalendarConfig,
  SchoolCalendarRemindersConfig,
  TeacherCalendarReminderRule,
  TeacherCalendarReminderType,
  TeacherReminderAudience,
  TeacherReminderChannel,
  TeacherReminderClockScheduleMode,
  UserSessionProfile,
} from '../types';
import {
  CalendarEmailProviderStatus,
  dispatchCalendarReminderRule,
  fetchCalendarEmailStatus,
  formatYmdPtBr,
  getUpcomingTermEndMatches,
  isTriggerTimeCompatibleWithWindows,
  resolveReminderRecipients,
} from '../services/calendarReminderEngine';
import { AuthRbacService } from '../services/authRbacService';
import { StorageService, subscribeToStore } from '../services/storageService';
import { PushNotificationService } from '../services/pushNotificationService';

interface SchoolCalendarRemindersPanelProps {
  adminSession: UserSessionProfile;
  calendar: SchoolCalendarConfig;
  operators: OperatorAccount[];
  onNotify?: (msg: string) => void;
  onOpenEmailWindows?: () => void;
}

const WEEKDAY_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

const CHANNEL_LABELS: Record<TeacherReminderChannel, string> = {
  email: 'E-mail',
  push: 'Notificação Push',
  email_and_push: 'E-mail + Push',
};

const AUDIENCE_LABELS: Record<TeacherReminderAudience, string> = {
  all_professors: 'Todos os Professores',
  all_operators: 'Toda a Equipe Ativa',
  selected: 'Professores Selecionados',
};

function createStarterDraft(
  type: TeacherCalendarReminderType,
  schoolName: string
): TeacherCalendarReminderRule {
  const id = `rem-${type === 'term_end' ? 'bim' : 'ponto'}-${Date.now().toString(36)}`;
  if (type === 'term_end') {
    return {
      id,
      title: 'Aviso de Encerramento de Bimestre',
      type: 'term_end',
      channel: 'email_and_push',
      audience: 'all_professors',
      selectedOperatorIds: [],
      enabled: true,
      triggerTime: '08:00',
      clockScheduleMode: 'school_days_only',
      customWeekdays: [1, 2, 3, 4, 5],
      daysBeforeTermEnd: 5,
      subject: `Encerramento de {bimestre} em {data_encerramento} — {escola}`,
      messageBody: `Prezado(a) professor(a), faltam {dias_restantes} dia(s) para o encerramento de {bimestre} ({data_encerramento}). Finalize o lançamento de chamadas, justificativas e médias no sistema antes do fechamento.`,
    };
  }
  return {
    id,
    title: `Lembrete de Registro de Ponto (${schoolName ? 'Matutino' : 'Diário'})`,
    type: 'attendance_clock',
    channel: 'email_and_push',
    audience: 'all_professors',
    selectedOperatorIds: [],
    enabled: true,
    triggerTime: '07:15',
    clockScheduleMode: 'school_days_only',
    customWeekdays: [1, 2, 3, 4, 5],
    daysBeforeTermEnd: 3,
    subject: `Lembrete de Registro de Ponto Docente ({data}) — {escola}`,
    messageBody: `Bom dia, professor(a)! Hoje ({data}) é dia letivo regular. Registre seu ponto e realize a chamada da turma até às {horario}.`,
  };
}

function formatDateTimePtBr(iso?: string): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const SchoolCalendarRemindersPanel: React.FC<SchoolCalendarRemindersPanelProps> = ({
  adminSession,
  calendar,
  operators,
  onNotify,
  onOpenEmailWindows,
}) => {
  const [config, setConfig] = useState<SchoolCalendarRemindersConfig>(() =>
    StorageService.getSchoolCalendarReminders(adminSession.schoolId)
  );
  const [emailStatus, setEmailStatus] = useState<CalendarEmailProviderStatus>({
    configured: false,
    provider: 'none',
    senderConfigured: false,
  });
  const [saving, setSaving] = useState<boolean>(false);
  const [sendingRuleId, setSendingRuleId] = useState<string | null>(null);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState<TeacherCalendarReminderRule | null>(null);
  const [isCreatingNew, setIsCreatingNew] = useState<boolean>(false);
  const [pushPerm, setPushPerm] = useState<string>(() =>
    PushNotificationService.getPermissionStatus()
  );

  // Sync with StorageService (including remote Firestore onSnapshot updates)
  useEffect(() => {
    const unsub = subscribeToStore(() => {
      setConfig(StorageService.getSchoolCalendarReminders(adminSession.schoolId));
    });
    return () => unsub();
  }, [adminSession.schoolId]);

  useEffect(() => {
    void fetchCalendarEmailStatus(adminSession.schoolId).then(setEmailStatus);
  }, [adminSession.schoolId]);

  const activeOperators = useMemo(
    () => operators.filter((op) => op.active !== false && Boolean((op.email || '').trim())),
    [operators]
  );

  const professorsCount = useMemo(
    () => activeOperators.filter((op) => op.roleCategory === 'professor').length,
    [activeOperators]
  );

  const upcomingTerms = useMemo(
    () => getUpcomingTermEndMatches(calendar, editingDraft?.daysBeforeTermEnd ?? 5),
    [calendar, editingDraft?.daysBeforeTermEnd]
  );

  const persistConfig = useCallback(
    async (next: SchoolCalendarRemindersConfig, toastMessage?: string) => {
      setSaving(true);
      setFeedbackError(null);
      try {
        const normalized = StorageService.saveSchoolCalendarReminders({
          ...next,
          schoolId: adminSession.schoolId || next.schoolId || '',
          updatedByEmail: adminSession.email,
        });
        setConfig(normalized);

        if (adminSession.schoolId && adminSession.schoolId !== 'legacy-lock') {
          await AuthRbacService.saveSchoolCalendarReminders(adminSession, normalized);
        }
        if (toastMessage) {
          setFeedbackSuccess(toastMessage);
          onNotify?.(toastMessage);
        }
      } catch (err) {
        setFeedbackError(
          err instanceof Error
            ? err.message
            : 'Não foi possível salvar os lembretes do calendário.'
        );
      } finally {
        setSaving(false);
      }
    },
    [adminSession, onNotify]
  );

  const handleToggleMasterEnabled = () => {
    const nextEnabled = !config.enabled;
    void persistConfig(
      { ...config, enabled: nextEnabled },
      nextEnabled
        ? 'Automação de lembretes para professores ativada.'
        : 'Automação de lembretes para professores pausada.'
    );
  };

  const handleStartNewRule = (type: TeacherCalendarReminderType) => {
    if (config.rules.length >= 20) {
      setFeedbackError('Limite de 20 regras de lembrete atingido para esta escola.');
      return;
    }
    setFeedbackError(null);
    setEditingDraft(createStarterDraft(type, adminSession.schoolName || ''));
    setIsCreatingNew(true);
  };

  const handleEditRule = (rule: TeacherCalendarReminderRule) => {
    setFeedbackError(null);
    setEditingDraft({ ...rule, selectedOperatorIds: [...(rule.selectedOperatorIds || [])] });
    setIsCreatingNew(false);
  };

  const handleSaveDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDraft) return;
    setFeedbackError(null);

    if (editingDraft.title.trim().length < 2) {
      setFeedbackError('Informe um título descritivo para o lembrete.');
      return;
    }
    if (editingDraft.audience === 'selected' && editingDraft.selectedOperatorIds.length === 0) {
      setFeedbackError('Selecione pelo menos 1 professor/operador destinatário.');
      return;
    }
    if (!editingDraft.subject.trim() || !editingDraft.messageBody.trim()) {
      setFeedbackError('Preencha o assunto e a mensagem do lembrete.');
      return;
    }

    const exists = config.rules.some((r) => r.id === editingDraft.id);
    const nextRules = exists
      ? config.rules.map((r) => (r.id === editingDraft.id ? editingDraft : r))
      : [...config.rules, editingDraft].slice(0, 20);

    await persistConfig(
      { ...config, rules: nextRules },
      exists
        ? `Regra "${editingDraft.title}" atualizada com sucesso.`
        : `Regra "${editingDraft.title}" criada e ativada.`
    );
    setEditingDraft(null);
    setIsCreatingNew(false);
  };

  const handleToggleRuleEnabled = (ruleId: string) => {
    const nextRules = config.rules.map((r) =>
      r.id === ruleId ? { ...r, enabled: !r.enabled } : r
    );
    void persistConfig({ ...config, rules: nextRules });
  };

  const handleDeleteRule = (rule: TeacherCalendarReminderRule) => {
    const nextRules = config.rules.filter((r) => r.id !== rule.id);
    void persistConfig(
      { ...config, rules: nextRules },
      `Regra "${rule.title}" removida.`
    );
  };

  const handleDispatchNow = async (rule: TeacherCalendarReminderRule) => {
    setSendingRuleId(rule.id);
    setFeedbackError(null);
    setFeedbackSuccess(null);

    try {
      const todayYmd = new Date().toISOString().slice(0, 10);
      const { updatedConfig, dispatchLog } = await dispatchCalendarReminderRule({
        rule,
        config,
        calendar,
        session: adminSession,
        operators,
        triggerSource: 'manual',
        targetDateKey: `manual_${todayYmd}`,
      });
      setConfig(updatedConfig);

      if (dispatchLog.status === 'error') {
        setFeedbackError(
          `Falha ao disparar "${rule.title}": ${dispatchLog.statusDetail}`
        );
      } else if (dispatchLog.status === 'partial') {
        setFeedbackSuccess(
          `Disparo parcial de "${rule.title}": ${dispatchLog.statusDetail}`
        );
      } else {
        const msg = `Lembrete "${rule.title}" enviado (${dispatchLog.statusDetail}).`;
        setFeedbackSuccess(msg);
        onNotify?.(msg);
      }
    } catch (err) {
      setFeedbackError(
        err instanceof Error ? err.message : 'Erro ao executar o disparo imediato.'
      );
    } finally {
      setSendingRuleId(null);
    }
  };

  const handleEnableBrowserPush = async () => {
    const res = await PushNotificationService.requestBrowserPermission();
    setPushPerm(res);
  };

  const toggleDraftWeekday = (dow: number) => {
    if (!editingDraft) return;
    const exists = editingDraft.customWeekdays.includes(dow);
    if (exists && editingDraft.customWeekdays.length <= 1) return;
    const next = exists
      ? editingDraft.customWeekdays.filter((d) => d !== dow)
      : [...editingDraft.customWeekdays, dow].sort((a, b) => a - b);
    setEditingDraft({ ...editingDraft, customWeekdays: next });
  };

  const toggleDraftOperator = (opId: string) => {
    if (!editingDraft) return;
    const exists = editingDraft.selectedOperatorIds.includes(opId);
    const next = exists
      ? editingDraft.selectedOperatorIds.filter((id) => id !== opId)
      : [...editingDraft.selectedOperatorIds, opId];
    setEditingDraft({ ...editingDraft, selectedOperatorIds: next });
  };

  const appendTemplateToken = (token: string) => {
    if (!editingDraft) return;
    setEditingDraft({
      ...editingDraft,
      messageBody: `${editingDraft.messageBody}${
        editingDraft.messageBody && !editingDraft.messageBody.endsWith(' ') ? ' ' : ''
      }${token}`,
    });
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
      {/* Header */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <CalendarClock className="w-5 h-5 text-emerald-600 shrink-0" />
            <h4 className="text-sm font-bold text-slate-900">
              Lembretes Automatizados para Professores — Ponto &amp; Bimestres
            </h4>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              · {professorsCount} professor(es) · {activeOperators.length} usuário(s) ativo(s)
            </span>
          </div>
          <p className="text-xs text-slate-500">
            Configure envios automáticos por E-mail e Notificação Push lembrando os docentes sobre o registro de ponto diário e prazos de encerramento de bimestres.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleToggleMasterEnabled}
            disabled={saving}
            className={`px-3 py-2 text-xs font-semibold rounded-lg border transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
              config.enabled
                ? 'bg-emerald-50 text-emerald-900 border-emerald-200 hover:bg-emerald-100'
                : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'
            }`}
          >
            <BellRing className="w-3.5 h-3.5" />
            <span>{config.enabled ? 'Automação Ativa' : 'Automação Pausada'}</span>
          </button>

          <button
            type="button"
            onClick={() => handleStartNewRule('attendance_clock')}
            className="px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Lembrete de Ponto</span>
          </button>

          <button
            type="button"
            onClick={() => handleStartNewRule('term_end')}
            className="px-3 py-2 text-xs font-semibold text-emerald-900 bg-emerald-100 hover:bg-emerald-200 rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Lembrete de Bimestre</span>
          </button>
        </div>
      </div>

      {/* Infrastructure Status Bar (Email Server + Web Push Permission) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
        <div className="bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Mail
              className={`w-4 h-4 shrink-0 ${
                emailStatus.configured ? 'text-emerald-600' : 'text-amber-600'
              }`}
            />
            <span className="text-slate-700 truncate">
              {emailStatus.configured
                ? `Envio de e-mail configurado (${emailStatus.provider.toUpperCase()}) · ${
                    config.emailDispatchPolicy?.enforceTimeWindows !== false
                      ? `${
                          (config.emailDispatchPolicy?.windows || []).filter((w) => w.enabled)
                            .length
                        } faixa(s) horária(s) ativa(s)`
                      : 'Sem restrição de faixa horária'
                  }`
                : 'E-mail aguarda SMTP_HOST/USER/PASS nas variáveis do servidor (.env)'}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onOpenEmailWindows && (
              <button
                type="button"
                onClick={onOpenEmailWindows}
                className="text-[11px] font-semibold text-slate-900 underline hover:text-emerald-700 whitespace-nowrap"
              >
                Configurar Faixas
              </button>
            )}
            <span
              className={`font-mono text-[11px] font-semibold ${
                emailStatus.configured ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              {emailStatus.configured ? 'Ativo' : 'Pendente'}
            </span>
          </div>
        </div>

        <div className="bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Bell
              className={`w-4 h-4 shrink-0 ${
                pushPerm === 'granted' ? 'text-emerald-600' : 'text-slate-600'
              }`}
            />
            <span className="text-slate-700 truncate">
              {pushPerm === 'granted'
                ? 'Notificação Push ativa no app e no navegador dos docentes logados'
                : 'Push in-app ativo · Permita Web Push para alertas em segundo plano'}
            </span>
          </div>
          {pushPerm !== 'granted' && pushPerm !== 'unsupported' ? (
            <button
              type="button"
              onClick={handleEnableBrowserPush}
              className="text-[11px] font-semibold text-slate-900 underline hover:text-emerald-700 shrink-0 whitespace-nowrap"
            >
              Ativar Web Push
            </button>
          ) : (
            <span className="font-mono text-[11px] font-semibold text-emerald-700 shrink-0">
              {pushPerm === 'granted' ? 'Concedido' : 'In-App'}
            </span>
          )}
        </div>
      </div>

      {/* Feedback Banners */}
      {feedbackError && (
        <div className="bg-rose-50 border border-rose-200 rounded-lg p-3 text-xs text-rose-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{feedbackError}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedbackError(null)}
            className="text-rose-700 hover:text-rose-900 p-0.5"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {feedbackSuccess && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-xs text-emerald-900 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{feedbackSuccess}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedbackSuccess(null)}
            className="text-emerald-700 hover:text-emerald-900 p-0.5"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Rule Builder / Editor Form */}
      {editingDraft && (
        <form
          onSubmit={handleSaveDraft}
          className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-4 text-xs"
        >
          <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
            <span className="text-sm font-bold text-slate-900">
              {isCreatingNew ? 'Novo Lembrete Automatizado' : `Editar: ${editingDraft.title}`}
            </span>
            <button
              type="button"
              onClick={() => {
                setEditingDraft(null);
                setIsCreatingNew(false);
              }}
              className="text-slate-500 hover:text-slate-900 p-1 rounded"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Nome da Regra
              </label>
              <input
                type="text"
                value={editingDraft.title}
                onChange={(e) =>
                  setEditingDraft({ ...editingDraft, title: e.target.value })
                }
                maxLength={120}
                required
                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Finalidade do Lembrete
              </label>
              <select
                value={editingDraft.type}
                onChange={(e) =>
                  setEditingDraft({
                    ...editingDraft,
                    type: e.target.value as TeacherCalendarReminderType,
                  })
                }
                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
              >
                <option value="attendance_clock">Registro de Ponto Docente</option>
                <option value="term_end">Encerramento de Bimestre / Período Letivo</option>
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Canal de Envio
              </label>
              <select
                value={editingDraft.channel}
                onChange={(e) =>
                  setEditingDraft({
                    ...editingDraft,
                    channel: e.target.value as TeacherReminderChannel,
                  })
                }
                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
              >
                <option value="email_and_push">E-mail + Notificação Push</option>
                <option value="email">Somente E-mail</option>
                <option value="push">Somente Notificação Push</option>
              </select>
            </div>
          </div>

          {/* Schedule Specific Controls */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Horário de Disparo
              </label>
              <input
                type="time"
                value={editingDraft.triggerTime}
                onChange={(e) =>
                  setEditingDraft({ ...editingDraft, triggerTime: e.target.value })
                }
                className="w-full font-mono bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
              />
              {editingDraft.channel !== 'push' &&
                !isTriggerTimeCompatibleWithWindows(
                  config.emailDispatchPolicy,
                  editingDraft.type,
                  editingDraft.triggerTime
                ) && (
                  <p className="text-[11px] text-amber-700 mt-1">
                    Fora das faixas horárias SMTP ativas — o disparo automático aguardará uma janela compatível.
                  </p>
                )}
            </div>

            {editingDraft.type === 'attendance_clock' ? (
              <div className="md:col-span-2 space-y-2">
                <label className="block font-semibold text-slate-700">
                  Regra de Dias para Registro de Ponto
                </label>
                <div className="flex flex-wrap gap-2">
                  <select
                    value={editingDraft.clockScheduleMode}
                    onChange={(e) =>
                      setEditingDraft({
                        ...editingDraft,
                        clockScheduleMode: e.target.value as TeacherReminderClockScheduleMode,
                      })
                    }
                    className="bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
                  >
                    <option value="school_days_only">
                      Somente em Dias Letivos do Calendário (ignora feriados/recessos)
                    </option>
                    <option value="weekdays_custom">
                      Dias da Semana Personalizados
                    </option>
                  </select>

                  {editingDraft.clockScheduleMode === 'weekdays_custom' && (
                    <div className="flex items-center gap-1">
                      {WEEKDAY_SHORT.map((lbl, dow) => {
                        const active = editingDraft.customWeekdays.includes(dow);
                        return (
                          <button
                            key={lbl}
                            type="button"
                            onClick={() => toggleDraftWeekday(dow)}
                            className={`px-2.5 py-2 rounded-lg border font-semibold transition-colors ${
                              active
                                ? 'bg-slate-900 text-white border-slate-900'
                                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            {lbl}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="md:col-span-2 space-y-1.5">
                <label className="block font-semibold text-slate-700">
                  Antecedência antes do Encerramento do Bimestre/Período
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={editingDraft.daysBeforeTermEnd}
                    onChange={(e) =>
                      setEditingDraft({
                        ...editingDraft,
                        daysBeforeTermEnd: Number(e.target.value),
                      })
                    }
                    className="bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900 font-medium"
                  >
                    <option value={0}>No próprio dia do encerramento</option>
                    <option value={1}>1 dia antes do encerramento</option>
                    <option value={2}>2 dias antes do encerramento</option>
                    <option value={3}>3 dias antes do encerramento</option>
                    <option value={5}>5 dias antes do encerramento</option>
                    <option value={7}>7 dias antes do encerramento</option>
                    <option value={10}>10 dias antes do encerramento</option>
                    <option value={15}>15 dias antes do encerramento</option>
                  </select>
                  <span className="text-[11px] text-slate-500">
                    Próximo(s) prazo(s):{' '}
                    {upcomingTerms.length > 0
                      ? upcomingTerms
                          .slice(0, 2)
                          .map((t) => `${t.semester.name} (${t.endDateFormatted})`)
                          .join(' · ')
                      : 'Cadastre os bimestres abaixo'}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Audience Selection */}
          <div className="space-y-2 pt-1">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <label className="font-semibold text-slate-700 flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-slate-500" />
                <span>Professores / Destinatários</span>
              </label>
              <span className="text-[11px] font-mono tabular-nums text-slate-600">
                {resolveReminderRecipients(editingDraft, operators).length} destinatário(s) selecionado(s)
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(['all_professors', 'all_operators', 'selected'] as TeacherReminderAudience[]).map(
                (aud) => (
                  <button
                    key={aud}
                    type="button"
                    onClick={() => setEditingDraft({ ...editingDraft, audience: aud })}
                    className={`px-3 py-2 rounded-lg border text-left font-medium transition-colors ${
                      editingDraft.audience === aud
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {AUDIENCE_LABELS[aud]}
                  </button>
                )
              )}
            </div>

            {editingDraft.audience === 'selected' && (
              <div className="bg-white border border-slate-200 rounded-lg p-3 max-h-44 overflow-y-auto space-y-1.5">
                {activeOperators.length === 0 ? (
                  <p className="text-slate-500 text-center py-2">
                    Nenhum professor ou operador ativo cadastrado ainda na aba Equipe.
                  </p>
                ) : (
                  activeOperators.map((op) => {
                    const checked = editingDraft.selectedOperatorIds.includes(op.id);
                    return (
                      <label
                        key={op.id}
                        className="flex items-center justify-between gap-2 py-1 px-2 rounded hover:bg-slate-50 cursor-pointer"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleDraftOperator(op.id)}
                            className="rounded text-emerald-600 focus:ring-emerald-500"
                          />
                          <span className="font-medium text-slate-900 truncate">{op.name}</span>
                          <span className="text-[11px] text-slate-500 truncate">
                            ({op.roleTitle})
                          </span>
                        </div>
                        <span className="font-mono text-[11px] text-slate-500 shrink-0">
                          {op.email}
                        </span>
                      </label>
                    );
                  })
                )}
              </div>
            )}
          </div>

          {/* Subject & Message */}
          <div className="space-y-2.5">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Assunto do E-mail / Título do Push
              </label>
              <input
                type="text"
                value={editingDraft.subject}
                onChange={(e) =>
                  setEditingDraft({ ...editingDraft, subject: e.target.value })
                }
                maxLength={180}
                required
                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
              />
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                <label className="font-semibold text-slate-700">
                  Mensagem do Lembrete
                </label>
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-[10px] text-slate-500 mr-1">Inserir variável:</span>
                  {[
                    '{escola}',
                    '{data}',
                    '{horario}',
                    '{bimestre}',
                    '{data_encerramento}',
                    '{dias_restantes}',
                  ].map((tok) => (
                    <button
                      key={tok}
                      type="button"
                      onClick={() => appendTemplateToken(tok)}
                      className="px-1.5 py-0.5 font-mono text-[10px] bg-white border border-slate-200 hover:border-slate-400 rounded text-slate-700"
                    >
                      {tok}
                    </button>
                  ))}
                </div>
              </div>
              <textarea
                rows={3}
                value={editingDraft.messageBody}
                onChange={(e) =>
                  setEditingDraft({ ...editingDraft, messageBody: e.target.value })
                }
                maxLength={2000}
                required
                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={() => {
                setEditingDraft(null);
                setIsCreatingNew(false);
              }}
              className="px-3.5 py-2 font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Salvar Regra de Lembrete</span>
            </button>
          </div>
        </form>
      )}

      {/* Configured Rules List */}
      {config.rules.length === 0 ? (
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-6 text-center space-y-2">
          <Clock className="w-7 h-7 text-slate-400 mx-auto" />
          <p className="text-xs font-semibold text-slate-800">
            Nenhum lembrete automatizado configurado ainda
          </p>
          <p className="text-xs text-slate-500 max-w-xl mx-auto">
            Crie regras de lembrete para notificar os professores sobre o registro diário de ponto em dias letivos e sobre a proximidade do encerramento de cada bimestre.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 text-[11px] font-bold text-slate-600 uppercase tracking-wider border-b border-slate-200">
                <th className="py-2.5 px-4">Regra</th>
                <th className="py-2.5 px-4">Gatilho / Agenda</th>
                <th className="py-2.5 px-4">Canal</th>
                <th className="py-2.5 px-4">Público</th>
                <th className="py-2.5 px-4">Último Envio</th>
                <th className="py-2.5 px-4 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {config.rules.map((rule) => {
                const targetCount = resolveReminderRecipients(rule, operators).length;
                const isSending = sendingRuleId === rule.id;
                return (
                  <tr key={rule.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">{rule.title}</div>
                      <div className="text-[11px] text-slate-500">
                        {rule.type === 'term_end'
                          ? 'Encerramento de Bimestre'
                          : 'Registro de Ponto Docente'}
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {rule.type === 'term_end' ? (
                        <span>
                          {rule.daysBeforeTermEnd === 0
                            ? 'No dia do fim'
                            : `${rule.daysBeforeTermEnd}d antes`}{' '}
                          · {rule.triggerTime}
                        </span>
                      ) : (
                        <span>
                          {rule.triggerTime} ·{' '}
                          {rule.clockScheduleMode === 'school_days_only'
                            ? 'Dias letivos'
                            : rule.customWeekdays.map((d) => WEEKDAY_SHORT[d]).join(', ')}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                      {CHANNEL_LABELS[rule.channel]}
                    </td>
                    <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                      <span>{AUDIENCE_LABELS[rule.audience]}</span>{' '}
                      <span className="font-mono tabular-nums text-slate-500">
                        ({targetCount})
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      {formatDateTimePtBr(rule.lastTriggeredAtIso)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5 justify-end">
                        <button
                          type="button"
                          onClick={() => handleToggleRuleEnabled(rule.id)}
                          className={`px-2 py-1 rounded text-[11px] font-semibold transition-colors whitespace-nowrap ${
                            rule.enabled
                              ? 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                              : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                          }`}
                        >
                          {rule.enabled ? 'Ativa' : 'Pausada'}
                        </button>
                        <button
                          type="button"
                          disabled={isSending}
                          onClick={() => void handleDispatchNow(rule)}
                          className="px-2.5 py-1 text-[11px] font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded inline-flex items-center gap-1 disabled:opacity-60 whitespace-nowrap"
                          title="Disparar lembrete imediatamente"
                        >
                          {isSending ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Send className="w-3 h-3" />
                          )}
                          <span>Enviar Agora</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleEditRule(rule)}
                          className="p-1.5 text-slate-600 hover:bg-slate-100 rounded"
                          title="Editar regra"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteRule(rule)}
                          className="p-1.5 text-rose-600 hover:bg-rose-50 rounded"
                          title="Excluir regra"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Recent Dispatch History */}
      {config.recentDispatches.length > 0 && (
        <div className="space-y-2 pt-2 border-t border-slate-100">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-slate-800">
              Histórico Recente de Disparos ({config.recentDispatches.length})
            </span>
            <span className="text-[11px] text-slate-500">
              Registro sincronizado na unidade escolar
            </span>
          </div>
          <div className="overflow-x-auto border border-slate-200 rounded-xl max-h-64 overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 text-[11px] font-bold text-slate-600 uppercase tracking-wider border-b border-slate-200">
                  <th className="py-2 px-3">Data/Hora</th>
                  <th className="py-2 px-3">Regra</th>
                  <th className="py-2 px-3">Canal</th>
                  <th className="py-2 px-3">Destinatários</th>
                  <th className="py-2 px-3">Origem</th>
                  <th className="py-2 px-3">Status &amp; Detalhes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {config.recentDispatches.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/60">
                    <td className="py-2 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {formatDateTimePtBr(log.dispatchedAtIso)}
                    </td>
                    <td className="py-2 px-3 font-medium text-slate-900">{log.ruleTitle}</td>
                    <td className="py-2 px-3 text-slate-600 whitespace-nowrap">
                      {CHANNEL_LABELS[log.channel]}
                    </td>
                    <td className="py-2 px-3 text-slate-600">
                      <span className="font-mono tabular-nums font-semibold text-slate-800">
                        {log.recipientsCount}
                      </span>{' '}
                      <span className="text-[11px] text-slate-500">
                        · {log.recipientEmailsPreview}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-slate-600 whitespace-nowrap">
                      {log.triggerSource === 'manual' ? 'Manual' : 'Automático'}
                    </td>
                    <td className="py-2 px-3">
                      <span
                        className={`font-semibold ${
                          log.status === 'sent'
                            ? 'text-emerald-700'
                            : log.status === 'partial'
                              ? 'text-amber-700'
                              : 'text-rose-700'
                        }`}
                      >
                        {log.status === 'sent'
                          ? 'Enviado'
                          : log.status === 'partial'
                            ? 'Parcial'
                            : 'Erro'}
                      </span>{' '}
                      <span className="text-[11px] text-slate-600">
                        · {log.statusDetail}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
