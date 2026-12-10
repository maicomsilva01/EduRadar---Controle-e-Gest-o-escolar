import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  Clock,
  Edit3,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  Server,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  EmailDispatchTimeWindow,
  OperatorAccount,
  SchoolCalendarConfig,
  SchoolCalendarRemindersConfig,
  SchoolEmailDispatchPolicy,
  TeacherCalendarReminderType,
  UserSessionProfile,
} from '../types';
import {
  AdminSmtpOverridePayload,
  AdminSmtpStatus,
  deleteAdminSmtpConfig,
  fetchAdminSmtpStatus,
  getZonedClockInfo,
  isTriggerTimeCompatibleWithWindows,
  resolveReminderRecipients,
  saveAdminSmtpConfig,
  verifyOrTestAdminSmtp,
} from '../services/calendarReminderEngine';
import { AuthRbacService } from '../services/authRbacService';
import {
  StorageService,
  createDefaultEmailDispatchPolicy,
  subscribeToStore,
} from '../services/storageService';

interface AdminEmailDispatchWindowsPanelProps {
  adminSession: UserSessionProfile;
  calendar: SchoolCalendarConfig;
  operators: OperatorAccount[];
  onNotify?: (msg: string) => void;
  onNavigateToCalendarReminders?: () => void;
}

const WEEKDAY_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

const BRAZIL_TIMEZONES = [
  { value: 'America/Sao_Paulo', label: 'Brasília / Sudeste / Sul (UTC-3)' },
  { value: 'America/Fortaleza', label: 'Nordeste — Fortaleza (UTC-3)' },
  { value: 'America/Recife', label: 'Nordeste — Recife (UTC-3)' },
  { value: 'America/Belem', label: 'Norte — Belém (UTC-3)' },
  { value: 'America/Manaus', label: 'Norte — Manaus (UTC-4)' },
  { value: 'America/Cuiaba', label: 'Centro-Oeste — Cuiabá (UTC-4)' },
  { value: 'America/Porto_Velho', label: 'Norte — Porto Velho (UTC-4)' },
  { value: 'America/Rio_Branco', label: 'Norte — Rio Branco (UTC-5)' },
];

const RULE_TYPE_LABELS: Record<TeacherCalendarReminderType, string> = {
  attendance_clock: 'Registro de Ponto Docente',
  term_end: 'Encerramento de Bimestres',
};

const SMTP_PROVIDER_PRESETS: Array<{
  id: string;
  label: string;
  host: string;
  port: number;
  secure: boolean;
}> = [
  { id: 'gmail', label: 'Gmail / Google Workspace', host: 'smtp.gmail.com', port: 587, secure: false },
  { id: 'outlook', label: 'Outlook / Microsoft 365', host: 'smtp.office365.com', port: 587, secure: false },
  { id: 'zoho', label: 'Zoho Mail', host: 'smtp.zoho.com', port: 465, secure: true },
  { id: 'ses', label: 'Amazon SES (sa-east-1)', host: 'email-smtp.sa-east-1.amazonaws.com', port: 587, secure: false },
];

function createStarterWindow(index: number): EmailDispatchTimeWindow {
  return {
    id: `win-${Date.now().toString(36)}-${index}`,
    label: `Nova Faixa de Disparo ${index + 1}`,
    enabled: true,
    startTime: '07:00',
    endTime: '08:30',
    daysOfWeek: [1, 2, 3, 4, 5],
    ruleTypes: ['attendance_clock', 'term_end'],
  };
}

export const AdminEmailDispatchWindowsPanel: React.FC<
  AdminEmailDispatchWindowsPanelProps
> = ({
  adminSession,
  calendar,
  operators,
  onNotify,
  onNavigateToCalendarReminders,
}) => {
  const [config, setConfig] = useState<SchoolCalendarRemindersConfig>(() =>
    StorageService.getSchoolCalendarReminders(adminSession.schoolId)
  );
  const savedPolicy: SchoolEmailDispatchPolicy = useMemo(
    () => config.emailDispatchPolicy || createDefaultEmailDispatchPolicy(),
    [config.emailDispatchPolicy]
  );

  // Draft general policy controls
  const [enforceTimeWindows, setEnforceTimeWindows] = useState<boolean>(
    savedPolicy.enforceTimeWindows
  );
  const [respectSchoolHolidays, setRespectSchoolHolidays] = useState<boolean>(
    savedPolicy.respectSchoolHolidays
  );
  const [timezone, setTimezone] = useState<string>(savedPolicy.timezone);
  const [senderDisplayName, setSenderDisplayName] = useState<string>(
    savedPolicy.senderDisplayName || adminSession.schoolName || ''
  );
  const [smtpReplyTo, setSmtpReplyTo] = useState<string>(savedPolicy.smtpReplyTo || '');

  // Keep draft policy synced with remote store changes when not actively editing fields
  useEffect(() => {
    setEnforceTimeWindows(savedPolicy.enforceTimeWindows);
    setRespectSchoolHolidays(savedPolicy.respectSchoolHolidays);
    setTimezone(savedPolicy.timezone);
    setSenderDisplayName(savedPolicy.senderDisplayName || adminSession.schoolName || '');
    setSmtpReplyTo(savedPolicy.smtpReplyTo || '');
  }, [
    savedPolicy.enforceTimeWindows,
    savedPolicy.respectSchoolHolidays,
    savedPolicy.timezone,
    savedPolicy.senderDisplayName,
    savedPolicy.smtpReplyTo,
    adminSession.schoolName,
  ]);

  useEffect(() => {
    const unsub = subscribeToStore(() => {
      setConfig(StorageService.getSchoolCalendarReminders(adminSession.schoolId));
    });
    return () => unsub();
  }, [adminSession.schoolId]);

  // SMTP status, direct credentials form, and verification/test state
  const [smtpStatus, setSmtpStatus] = useState<AdminSmtpStatus | null>(null);
  const [loadingSmtpStatus, setLoadingSmtpStatus] = useState<boolean>(true);
  const [smtpHostInput, setSmtpHostInput] = useState<string>('');
  const [smtpPortInput, setSmtpPortInput] = useState<string>('587');
  const [smtpSecureInput, setSmtpSecureInput] = useState<boolean>(false);
  const [smtpUserInput, setSmtpUserInput] = useState<string>('');
  const [smtpPassInput, setSmtpPassInput] = useState<string>('');
  const [smtpFromInput, setSmtpFromInput] = useState<string>('');
  const [showSmtpPassword, setShowSmtpPassword] = useState<boolean>(false);
  const [savingSmtpCreds, setSavingSmtpCreds] = useState<boolean>(false);
  const [revertingSmtpCreds, setRevertingSmtpCreds] = useState<boolean>(false);

  const [verifyingSmtp, setVerifyingSmtp] = useState<boolean>(false);
  const [testModalOpen, setTestModalOpen] = useState<boolean>(false);
  const [testRecipientEmail, setTestRecipientEmail] = useState<string>(
    adminSession.email || ''
  );
  const [sendingTestEmail, setSendingTestEmail] = useState<boolean>(false);

  // Window editor state
  const [editingWindow, setEditingWindow] = useState<EmailDispatchTimeWindow | null>(null);
  const [isCreatingWindow, setIsCreatingWindow] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [clockTick, setClockTick] = useState<number>(() => Date.now());

  const applySmtpStatusToForm = useCallback((status: AdminSmtpStatus) => {
    setSmtpStatus(status);
    if (status.source === 'school_custom') {
      setSmtpHostInput(status.smtpHost || '');
      setSmtpPortInput(String(status.smtpPort || 587));
      setSmtpSecureInput(Boolean(status.smtpSecure));
      setSmtpUserInput(status.smtpUser || '');
      setSmtpFromInput(status.fromEmailExact || status.smtpUser || '');
    }
  }, []);

  const loadSmtpStatus = useCallback(async () => {
    setLoadingSmtpStatus(true);
    try {
      const status = await fetchAdminSmtpStatus(adminSession.schoolId);
      applySmtpStatusToForm(status);
    } finally {
      setLoadingSmtpStatus(false);
    }
  }, [adminSession.schoolId, applySmtpStatusToForm]);

  useEffect(() => {
    void loadSmtpStatus();
  }, [loadSmtpStatus]);

  useEffect(() => {
    const id = window.setInterval(() => setClockTick(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, []);

  const zonedNow = useMemo(
    () => getZonedClockInfo(new Date(clockTick), timezone),
    [clockTick, timezone]
  );

  const isSchoolDayToday = useMemo(
    () => StorageService.evaluateCalendarDate(zonedNow.ymd, calendar).isSchoolDay,
    [zonedNow.ymd, calendar]
  );

  const emailRules = useMemo(
    () =>
      (config.rules || []).filter(
        (r) => r.channel === 'email' || r.channel === 'email_and_push'
      ),
    [config.rules]
  );

  const persistPolicy = useCallback(
    async (nextPolicy: SchoolEmailDispatchPolicy, toastText: string) => {
      setSaving(true);
      setErrorMsg(null);
      setSuccessMsg(null);
      try {
        const nextConfig: SchoolCalendarRemindersConfig = {
          ...config,
          schoolId: adminSession.schoolId || config.schoolId || '',
          emailDispatchPolicy: nextPolicy,
          updatedByEmail: adminSession.email,
        };
        const savedLocal = StorageService.saveSchoolCalendarReminders(nextConfig);
        setConfig(savedLocal);
        if (adminSession.schoolId && adminSession.schoolId !== 'legacy-lock') {
          await AuthRbacService.saveSchoolCalendarReminders(adminSession, savedLocal);
        }
        setSuccessMsg(toastText);
        onNotify?.(toastText);
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Erro ao salvar as faixas horárias de disparo SMTP.'
        );
      } finally {
        setSaving(false);
      }
    },
    [adminSession, config, onNotify]
  );

  const handleSaveGeneralPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const cleanReplyTo = smtpReplyTo.trim().toLowerCase();
    if (cleanReplyTo && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanReplyTo)) {
      setErrorMsg('Informe um e-mail de resposta (Reply-To) válido ou deixe em branco.');
      return;
    }

    const nextPolicy: SchoolEmailDispatchPolicy = {
      enforceTimeWindows,
      respectSchoolHolidays,
      timezone,
      ...(senderDisplayName.trim() ? { senderDisplayName: senderDisplayName.trim() } : {}),
      ...(cleanReplyTo ? { smtpReplyTo: cleanReplyTo } : {}),
      windows: savedPolicy.windows,
    };

    await persistPolicy(
      nextPolicy,
      'Política de faixas horárias e remetente SMTP salva com sucesso.'
    );
  };

  const buildInlineSmtpOverride = useCallback((): AdminSmtpOverridePayload | undefined => {
    const host = smtpHostInput.trim().toLowerCase();
    const user = smtpUserInput.trim();
    const pass = smtpPassInput;
    const portNum = Number(smtpPortInput || 587);
    const from = smtpFromInput.trim().toLowerCase();
    if (!host && !user && !pass.trim() && !from) {
      return undefined;
    }
    return {
      ...(host ? { smtpHost: host } : {}),
      ...(Number.isInteger(portNum) && portNum > 0 ? { smtpPort: portNum } : {}),
      smtpSecure: smtpSecureInput,
      ...(user ? { smtpUser: user } : {}),
      ...(pass.trim() ? { smtpPass: pass } : {}),
      ...(from ? { smtpFrom: from } : {}),
    };
  }, [smtpHostInput, smtpPortInput, smtpSecureInput, smtpUserInput, smtpPassInput, smtpFromInput]);

  const validatePendingInlineOverride = useCallback((): string | null => {
    const hasCustomInput = Boolean(
      smtpHostInput.trim() || smtpUserInput.trim() || smtpPassInput.trim()
    );
    if (!hasCustomInput) return null;
    if (!smtpHostInput.trim()) {
      return 'Informe o servidor SMTP (Host) para testar as credenciais preenchidas.';
    }
    if (!smtpUserInput.trim()) {
      return 'Informe o usuário SMTP para testar as credenciais preenchidas.';
    }
    if (!smtpPassInput.trim() && smtpStatus?.source !== 'school_custom') {
      return 'Informe a Senha SMTP / Senha de App para testar as credenciais preenchidas.';
    }
    return null;
  }, [smtpHostInput, smtpUserInput, smtpPassInput, smtpStatus?.source]);

  const handleSaveSmtpCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminSession.schoolId || adminSession.schoolId === 'legacy-lock') {
      setErrorMsg('Vincule uma unidade escolar ativa para salvar credenciais SMTP.');
      return;
    }
    const cleanHost = smtpHostInput.trim().toLowerCase();
    const portNum = Number(smtpPortInput || 587);
    const cleanUser = smtpUserInput.trim();
    const cleanFrom = (smtpFromInput.trim() || (cleanUser.includes('@') ? cleanUser : '')).toLowerCase();

    if (!cleanHost) {
      setErrorMsg('Informe o servidor SMTP (Host), ex.: smtp.gmail.com.');
      return;
    }
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      setErrorMsg('Informe uma porta SMTP válida entre 1 e 65535 (ex.: 587 ou 465).');
      return;
    }
    if (!cleanUser) {
      setErrorMsg('Informe o usuário de autenticação SMTP.');
      return;
    }
    if (!smtpPassInput.trim() && !smtpStatus?.hasSavedPassword) {
      setErrorMsg('Informe a senha SMTP ou senha de aplicativo para salvar.');
      return;
    }
    if (!cleanFrom || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanFrom)) {
      setErrorMsg('Informe um e-mail remetente (From) válido.');
      return;
    }

    setSavingSmtpCreds(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await saveAdminSmtpConfig({
        schoolId: adminSession.schoolId,
        smtpHost: cleanHost,
        smtpPort: portNum,
        smtpSecure: smtpSecureInput,
        smtpUser: cleanUser,
        ...(smtpPassInput.trim() ? { smtpPass: smtpPassInput } : {}),
        smtpFrom: cleanFrom,
      });
      setSmtpPassInput('');
      applySmtpStatusToForm(res.status);
      setSuccessMsg(res.message);
      onNotify?.(res.message);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Não foi possível salvar as credenciais SMTP da escola.'
      );
    } finally {
      setSavingSmtpCreds(false);
    }
  };

  const handleRevertSmtpCredentials = async () => {
    if (!adminSession.schoolId || adminSession.schoolId === 'legacy-lock') return;
    setRevertingSmtpCreds(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await deleteAdminSmtpConfig(adminSession.schoolId);
      setSmtpPassInput('');
      setSmtpHostInput(res.status.smtpHost || '');
      setSmtpPortInput(String(res.status.smtpPort || 587));
      setSmtpSecureInput(Boolean(res.status.smtpSecure));
      setSmtpUserInput('');
      setSmtpFromInput(res.status.fromEmailExact || '');
      setSmtpStatus(res.status);
      setSuccessMsg(res.message);
      onNotify?.(res.message);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Falha ao reverter para o SMTP padrão (.env).'
      );
    } finally {
      setRevertingSmtpCreds(false);
    }
  };

  const handleVerifySmtp = async () => {
    if (!adminSession.schoolId || adminSession.schoolId === 'legacy-lock') {
      setErrorMsg('Vincule uma unidade escolar ativa para testar a conexão SMTP.');
      return;
    }
    const inlineValidationErr = validatePendingInlineOverride();
    if (inlineValidationErr) {
      setErrorMsg(inlineValidationErr);
      return;
    }
    setVerifyingSmtp(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const result = await verifyOrTestAdminSmtp({
        schoolId: adminSession.schoolId,
        schoolName: adminSession.schoolName,
        mode: 'verify',
        smtpOverride: buildInlineSmtpOverride(),
      });
      setSuccessMsg(result.message);
      onNotify?.(result.message);
      void loadSmtpStatus();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Não foi possível autenticar com o serviço SMTP configurado.'
      );
    } finally {
      setVerifyingSmtp(false);
    }
  };

  const executeSendTestEmail = async () => {
    if (!adminSession.schoolId || adminSession.schoolId === 'legacy-lock') {
      setErrorMsg('Vincule uma unidade escolar ativa para enviar e-mail de teste.');
      return;
    }
    const inlineValidationErr = validatePendingInlineOverride();
    if (inlineValidationErr) {
      setErrorMsg(inlineValidationErr);
      return;
    }
    const cleanTarget = testRecipientEmail.trim().toLowerCase();
    if (!cleanTarget || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanTarget)) {
      setErrorMsg('Informe um endereço de e-mail válido para receber o e-mail de teste.');
      return;
    }
    setSendingTestEmail(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const result = await verifyOrTestAdminSmtp({
        schoolId: adminSession.schoolId,
        schoolName: adminSession.schoolName,
        mode: 'send_test',
        testEmail: cleanTarget,
        senderDisplayName: senderDisplayName.trim() || adminSession.schoolName,
        replyTo: smtpReplyTo.trim().toLowerCase(),
        smtpOverride: buildInlineSmtpOverride(),
      });
      setSuccessMsg(result.message);
      onNotify?.(result.message);
      setTestModalOpen(false);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Falha ao enviar o e-mail de teste SMTP.'
      );
    } finally {
      setSendingTestEmail(false);
    }
  };

  const handleSendTestEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeSendTestEmail();
  };

  const handleStartNewWindow = () => {
    if (savedPolicy.windows.length >= 12) {
      setErrorMsg('Limite máximo de 12 faixas horárias atingido para esta escola.');
      return;
    }
    setErrorMsg(null);
    setEditingWindow(createStarterWindow(savedPolicy.windows.length));
    setIsCreatingWindow(true);
  };

  const handleEditWindow = (win: EmailDispatchTimeWindow) => {
    setErrorMsg(null);
    setEditingWindow({
      ...win,
      daysOfWeek: [...win.daysOfWeek],
      ruleTypes: [...win.ruleTypes],
    });
    setIsCreatingWindow(false);
  };

  const handleSaveWindowDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingWindow) return;
    setErrorMsg(null);

    if (editingWindow.label.trim().length < 2) {
      setErrorMsg('Informe um nome descritivo para a faixa horária.');
      return;
    }
    if (
      !/^\d{2}:\d{2}$/.test(editingWindow.startTime) ||
      !/^\d{2}:\d{2}$/.test(editingWindow.endTime)
    ) {
      setErrorMsg('Informe horários válidos no formato HH:MM.');
      return;
    }
    if (editingWindow.endTime <= editingWindow.startTime) {
      setErrorMsg('O horário final da faixa deve ser posterior ao horário inicial.');
      return;
    }
    if (editingWindow.daysOfWeek.length === 0) {
      setErrorMsg('Selecione pelo menos 1 dia da semana para a faixa horária.');
      return;
    }
    if (editingWindow.ruleTypes.length === 0) {
      setErrorMsg('Selecione pelo menos 1 tipo de lembrete permitido nesta faixa.');
      return;
    }

    const exists = savedPolicy.windows.some((w) => w.id === editingWindow.id);
    const nextWindows = exists
      ? savedPolicy.windows.map((w) =>
          w.id === editingWindow.id ? { ...editingWindow, label: editingWindow.label.trim() } : w
        )
      : [...savedPolicy.windows, { ...editingWindow, label: editingWindow.label.trim() }].slice(
          0,
          12
        );

    await persistPolicy(
      {
        enforceTimeWindows,
        respectSchoolHolidays,
        timezone,
        ...(senderDisplayName.trim() ? { senderDisplayName: senderDisplayName.trim() } : {}),
        ...(smtpReplyTo.trim() ? { smtpReplyTo: smtpReplyTo.trim().toLowerCase() } : {}),
        windows: nextWindows,
      },
      exists
        ? `Faixa horária "${editingWindow.label.trim()}" atualizada.`
        : `Faixa horária "${editingWindow.label.trim()}" adicionada.`
    );
    setEditingWindow(null);
    setIsCreatingWindow(false);
  };

  const handleToggleWindow = async (winId: string) => {
    const nextWindows = savedPolicy.windows.map((w) =>
      w.id === winId ? { ...w, enabled: !w.enabled } : w
    );
    await persistPolicy(
      { ...savedPolicy, windows: nextWindows },
      'Status da faixa horária atualizado.'
    );
  };

  const handleDeleteWindow = async (win: EmailDispatchTimeWindow) => {
    const nextWindows = savedPolicy.windows.filter((w) => w.id !== win.id);
    await persistPolicy(
      { ...savedPolicy, windows: nextWindows },
      `Faixa horária "${win.label}" removida.`
    );
  };

  const toggleDraftDay = (dow: number) => {
    if (!editingWindow) return;
    const exists = editingWindow.daysOfWeek.includes(dow);
    if (exists && editingWindow.daysOfWeek.length <= 1) return;
    const nextDays = exists
      ? editingWindow.daysOfWeek.filter((d) => d !== dow)
      : [...editingWindow.daysOfWeek, dow].sort((a, b) => a - b);
    setEditingWindow({ ...editingWindow, daysOfWeek: nextDays });
  };

  const toggleDraftRuleType = (rt: TeacherCalendarReminderType) => {
    if (!editingWindow) return;
    const exists = editingWindow.ruleTypes.includes(rt);
    if (exists && editingWindow.ruleTypes.length <= 1) return;
    const nextTypes = exists
      ? editingWindow.ruleTypes.filter((t) => t !== rt)
      : [...editingWindow.ruleTypes, rt];
    setEditingWindow({ ...editingWindow, ruleTypes: nextTypes });
  };

  const policyHasUnsavedChanges =
    enforceTimeWindows !== savedPolicy.enforceTimeWindows ||
    respectSchoolHolidays !== savedPolicy.respectSchoolHolidays ||
    timezone !== savedPolicy.timezone ||
    (senderDisplayName.trim() || '') !==
      (savedPolicy.senderDisplayName || adminSession.schoolName || '').trim() ||
    (smtpReplyTo.trim().toLowerCase() || '') !== (savedPolicy.smtpReplyTo || '').trim().toLowerCase();

  const activeWindowsCount = savedPolicy.windows.filter((w) => w.enabled).length;

  return (
    <div className="space-y-5">
      {/* Header Container */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Clock className="w-5 h-5 text-emerald-600 shrink-0" />
              <h3 className="text-base font-bold text-slate-900">
                Faixas Horárias de Disparo de E-mails Automatizados (SMTP)
              </h3>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                · {activeWindowsCount}/{savedPolicy.windows.length} faixa(s) ativa(s) ·{' '}
                {zonedNow.hhMm} ({WEEKDAY_SHORT[zonedNow.dow]})
              </span>
            </div>
            <p className="text-xs text-slate-600 max-w-3xl">
              Configure as credenciais SMTP da sua escola (ou utilize o padrão do servidor) e defina as janelas horárias permitidas para disparos automatizados aos professores.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleVerifySmtp()}
              disabled={verifyingSmtp || loadingSmtpStatus}
              className="px-3.5 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
            >
              {verifyingSmtp ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
              )}
              <span>Verificar Conexão SMTP</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setErrorMsg(null);
                setTestModalOpen((prev) => !prev);
              }}
              className="px-3.5 py-2 text-xs font-semibold text-emerald-900 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Enviar E-mail de Teste</span>
            </button>

            <button
              type="button"
              onClick={handleStartNewWindow}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Nova Faixa Horária</span>
            </button>
          </div>
        </div>

        {/* Effective SMTP Status Strip */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 pt-4 border-t border-slate-100 text-xs">
          <div>
            <span className="text-[11px] font-medium text-slate-500 block">
              Origem Ativa do SMTP
            </span>
            {loadingSmtpStatus ? (
              <span className="text-slate-600 font-medium mt-1 inline-flex items-center gap-1.5">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Consultando...</span>
              </span>
            ) : (
              <span
                className={`font-semibold mt-1 inline-flex items-center gap-1.5 ${
                  smtpStatus?.configured ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {smtpStatus?.configured
                  ? smtpStatus.source === 'school_custom'
                    ? 'Personalizado da Escola (Criptografado)'
                    : `Servidor Padrão (.env · ${smtpStatus.provider.toUpperCase()})`
                  : 'Preencha as credenciais SMTP abaixo'}
              </span>
            )}
          </div>

          <div>
            <span className="text-[11px] font-medium text-slate-500 block">
              Servidor / Porta
            </span>
            <span className="font-mono tabular-nums font-semibold text-slate-800 mt-1 block truncate">
              {smtpStatus?.smtpHost
                ? `${smtpStatus.smtpHost}:${smtpStatus.smtpPort} (${
                    smtpStatus.smtpSecure ? 'SSL/TLS' : 'STARTTLS'
                  })`
                : 'Aguardando Host SMTP'}
            </span>
          </div>

          <div>
            <span className="text-[11px] font-medium text-slate-500 block">
              Remetente Configurado
            </span>
            <span className="font-mono font-semibold text-slate-800 mt-1 block truncate">
              {smtpStatus?.fromAddress || smtpStatus?.smtpUserMasked || 'Não definido'}
            </span>
          </div>

          <div>
            <span className="text-[11px] font-medium text-slate-500 block">
              Calendário &amp; Fuso Hoje
            </span>
            <span className="font-mono tabular-nums font-semibold text-slate-800 mt-1 block">
              {zonedNow.hhMm} · {isSchoolDayToday ? 'Dia Letivo' : 'Não Letivo / Feriado'}
            </span>
          </div>
        </div>

        {/* Inline Quick Send Test Modal */}
        {testModalOpen && (
          <form
            onSubmit={handleSendTestEmail}
            className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 flex flex-col sm:flex-row items-stretch sm:items-end gap-3 text-xs"
          >
            <div className="flex-1">
              <label className="block font-semibold text-slate-700 mb-1">
                E-mail de destino para validação do envio SMTP
              </label>
              <input
                type="email"
                value={testRecipientEmail}
                onChange={(e) => setTestRecipientEmail(e.target.value)}
                placeholder="gestor@escola.edu.br"
                required
                className="w-full font-mono bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
              />
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setTestModalOpen(false)}
                className="px-3 py-2 font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg whitespace-nowrap"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={sendingTestEmail}
                className="px-4 py-2 font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
              >
                {sendingTestEmail ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Mail className="w-3.5 h-3.5" />
                )}
                <span>Disparar Teste Agora</span>
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Feedback Alerts */}
      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-3.5 text-xs text-rose-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-rose-700 hover:text-rose-900 p-0.5"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {successMsg && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 text-xs text-emerald-900 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{successMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setSuccessMsg(null)}
            className="text-emerald-700 hover:text-emerald-900 p-0.5"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Direct School SMTP Credentials Form */}
      <form
        onSubmit={handleSaveSmtpCredentials}
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 text-xs"
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div className="space-y-1">
            <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Server className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>Credenciais do Servidor SMTP da Escola</span>
            </h4>
            <p className="text-xs text-slate-500">
              Configure diretamente o servidor SMTP próprio da instituição (host, porta, usuário e senha). A senha é cifrada com AES-256-GCM no servidor e nunca fica exposta no navegador.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {smtpStatus?.source === 'school_custom' && (
              <button
                type="button"
                disabled={revertingSmtpCreds}
                onClick={() => void handleRevertSmtpCredentials()}
                className="px-3 py-2 font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
              >
                {revertingSmtpCreds ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RotateCcw className="w-3.5 h-3.5" />
                )}
                <span>Reverter para .env</span>
              </button>
            )}

            <button
              type="submit"
              disabled={savingSmtpCreds}
              className="px-4 py-2 font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
            >
              {savingSmtpCreds ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>Salvar Credenciais SMTP</span>
            </button>
          </div>
        </div>

        {/* Provider Quick Presets */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-semibold text-slate-500">
            Modelos rápidos:
          </span>
          {SMTP_PROVIDER_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => {
                setSmtpHostInput(preset.host);
                setSmtpPortInput(String(preset.port));
                setSmtpSecureInput(preset.secure);
              }}
              className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors ${
                smtpHostInput.trim().toLowerCase() === preset.host
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>

        {/* Credentials Inputs */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5">
          <div className="md:col-span-5">
            <label className="block font-semibold text-slate-700 mb-1">
              Servidor SMTP (Host) *
            </label>
            <input
              type="text"
              value={smtpHostInput}
              onChange={(e) => setSmtpHostInput(e.target.value)}
              placeholder="smtp.gmail.com ou smtp.office365.com"
              maxLength={160}
              required
              className="w-full font-mono bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block font-semibold text-slate-700 mb-1">
              Porta SMTP *
            </label>
            <input
              type="number"
              min={1}
              max={65535}
              value={smtpPortInput}
              onChange={(e) => {
                const next = e.target.value;
                setSmtpPortInput(next);
                if (next === '465') setSmtpSecureInput(true);
                else if (next === '587') setSmtpSecureInput(false);
              }}
              placeholder="587"
              required
              className="w-full font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          <div className="md:col-span-5">
            <label className="block font-semibold text-slate-700 mb-1">
              Criptografia da Conexão
            </label>
            <select
              value={smtpSecureInput ? 'tls' : 'starttls'}
              onChange={(e) => {
                const isTls = e.target.value === 'tls';
                setSmtpSecureInput(isTls);
                if (isTls && smtpPortInput === '587') setSmtpPortInput('465');
                if (!isTls && smtpPortInput === '465') setSmtpPortInput('587');
              }}
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            >
              <option value="starttls">STARTTLS (Porta 587 — Recomendado)</option>
              <option value="tls">SSL / TLS Direto (Porta 465)</option>
            </select>
          </div>

          <div className="md:col-span-4">
            <label className="block font-semibold text-slate-700 mb-1">
              Usuário SMTP *
            </label>
            <input
              type="text"
              value={smtpUserInput}
              onChange={(e) => setSmtpUserInput(e.target.value)}
              placeholder="secretaria@escola.edu.br"
              autoComplete="username"
              maxLength={160}
              required
              className="w-full font-mono bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          <div className="md:col-span-4">
            <label className="block font-semibold text-slate-700 mb-1 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1">
                <KeyRound className="w-3.5 h-3.5 text-slate-500" />
                <span>Senha SMTP / Senha de App</span>
              </span>
              {smtpStatus?.hasSavedPassword && (
                <span className="text-[11px] font-medium text-emerald-700 inline-flex items-center gap-1">
                  <Lock className="w-3 h-3" />
                  <span>Senha salva</span>
                </span>
              )}
            </label>
            <div className="relative">
              <input
                type={showSmtpPassword ? 'text' : 'password'}
                value={smtpPassInput}
                onChange={(e) => setSmtpPassInput(e.target.value)}
                placeholder={
                  smtpStatus?.hasSavedPassword
                    ? '•••••••• (deixe em branco para manter)'
                    : 'Digite a senha ou App Password'
                }
                autoComplete="new-password"
                maxLength={256}
                className="w-full font-mono bg-slate-50 border border-slate-200 rounded-lg pl-3 pr-9 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              <button
                type="button"
                onClick={() => setShowSmtpPassword((prev) => !prev)}
                className="absolute right-2.5 top-2 text-slate-500 hover:text-slate-800"
                title={showSmtpPassword ? 'Ocultar senha' : 'Mostrar senha'}
              >
                {showSmtpPassword ? (
                  <EyeOff className="w-4 h-4" />
                ) : (
                  <Eye className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>

          <div className="md:col-span-4">
            <label className="block font-semibold text-slate-700 mb-1">
              E-mail Remetente (From) *
            </label>
            <input
              type="email"
              value={smtpFromInput}
              onChange={(e) => setSmtpFromInput(e.target.value)}
              placeholder="nao-responda@escola.edu.br"
              maxLength={160}
              className="w-full font-mono bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>
        </div>

        {(smtpHostInput.trim().toLowerCase().includes('gmail') ||
          smtpHostInput.trim().toLowerCase().includes('googlemail') ||
          smtpStatus?.smtpHost?.toLowerCase().includes('gmail')) && (
          <div className="bg-amber-50/80 border border-amber-200 rounded-lg px-3.5 py-2.5 text-[11px] text-amber-950 leading-relaxed">
            <strong>Dica para Gmail / Google Workspace:</strong> o servidor <span className="font-mono">smtp.gmail.com</span> recusa a senha comum da conta Google (erro 535). Ative a <strong>Verificação em 2 Etapas</strong> na conta Google, gere uma <strong>Senha de App de 16 caracteres</strong> e cole no campo de senha acima (espaços são removidos automaticamente).
          </div>
        )}

        {/* Direct Test Connection & Send Test Email Bar */}
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 flex flex-col md:flex-row md:items-end justify-between gap-3">
          <div className="flex-1">
            <label className="block font-semibold text-slate-700 mb-1">
              Destinatário para Teste de Conexão SMTP
            </label>
            <input
              type="email"
              value={testRecipientEmail}
              onChange={(e) => setTestRecipientEmail(e.target.value)}
              placeholder={adminSession.email || 'gestor@escola.edu.br'}
              className="w-full font-mono bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={verifyingSmtp}
              onClick={() => void handleVerifySmtp()}
              className="px-3.5 py-2 font-semibold text-slate-800 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
            >
              {verifyingSmtp ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
              )}
              <span>Testar Autenticação</span>
            </button>

            <button
              type="button"
              disabled={sendingTestEmail}
              onClick={() => void executeSendTestEmail()}
              className="px-4 py-2 font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
            >
              {sendingTestEmail ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span>Enviar E-mail de Teste</span>
            </button>
          </div>
        </div>
      </form>

      {/* Time Windows Table & Builder */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-bold text-slate-900">
              Janelas Horárias Permitidas para E-mails Docentes
            </h4>
            <p className="text-xs text-slate-500">
              Quando a restrição por faixa estiver ativa, os disparos automáticos por e-mail ocorrem somente dentro dos intervalos habilitados abaixo.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadSmtpStatus()}
            className="text-xs font-medium text-slate-600 hover:text-slate-900 inline-flex items-center gap-1 self-start sm:self-auto"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Atualizar Status SMTP</span>
          </button>
        </div>

        {/* Create / Edit Window Form */}
        {editingWindow && (
          <form
            onSubmit={handleSaveWindowDraft}
            className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
              <span className="text-sm font-bold text-slate-900">
                {isCreatingWindow
                  ? 'Adicionar Faixa Horária de Disparo'
                  : `Editar Faixa: ${editingWindow.label}`}
              </span>
              <button
                type="button"
                onClick={() => {
                  setEditingWindow(null);
                  setIsCreatingWindow(false);
                }}
                className="text-slate-500 hover:text-slate-900 p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div className="md:col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">
                  Nome / Turno da Faixa Horária
                </label>
                <input
                  type="text"
                  value={editingWindow.label}
                  onChange={(e) =>
                    setEditingWindow({ ...editingWindow, label: e.target.value })
                  }
                  placeholder="Ex: Turno Matutino — Ponto e Avisos"
                  maxLength={100}
                  required
                  className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Horário Inicial
                </label>
                <input
                  type="time"
                  value={editingWindow.startTime}
                  onChange={(e) =>
                    setEditingWindow({ ...editingWindow, startTime: e.target.value })
                  }
                  required
                  className="w-full font-mono tabular-nums bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Horário Final
                </label>
                <input
                  type="time"
                  value={editingWindow.endTime}
                  onChange={(e) =>
                    setEditingWindow({ ...editingWindow, endTime: e.target.value })
                  }
                  required
                  className="w-full font-mono tabular-nums bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">
                  Dias da Semana Permitidos
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {WEEKDAY_SHORT.map((lbl, dow) => {
                    const active = editingWindow.daysOfWeek.includes(dow);
                    return (
                      <button
                        key={lbl}
                        type="button"
                        onClick={() => toggleDraftDay(dow)}
                        className={`px-3 py-1.5 rounded-lg border font-semibold transition-colors ${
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
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">
                  Finalidades de E-mail Liberadas nesta Faixa
                </label>
                <div className="flex flex-wrap gap-3 pt-1">
                  {(['attendance_clock', 'term_end'] as TeacherCalendarReminderType[]).map(
                    (rt) => {
                      const checked = editingWindow.ruleTypes.includes(rt);
                      return (
                        <label
                          key={rt}
                          className="inline-flex items-center gap-2 cursor-pointer text-slate-800 font-medium"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleDraftRuleType(rt)}
                            className="rounded text-emerald-600 focus:ring-emerald-500"
                          />
                          <span>{RULE_TYPE_LABELS[rt]}</span>
                        </label>
                      );
                    }
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => {
                  setEditingWindow(null);
                  setIsCreatingWindow(false);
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
                <span>Salvar Faixa Horária</span>
              </button>
            </div>
          </form>
        )}

        {/* Windows Table */}
        {savedPolicy.windows.length === 0 ? (
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-6 text-center space-y-2">
            <Clock className="w-7 h-7 text-slate-400 mx-auto" />
            <p className="text-xs font-semibold text-slate-800">
              Nenhuma faixa horária configurada
            </p>
            <p className="text-xs text-slate-500 max-w-lg mx-auto">
              Adicione ao menos uma janela horária para controlar quando os e-mails automatizados via SMTP serão disparados aos professores.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 text-[11px] font-bold text-slate-600 uppercase tracking-wider border-b border-slate-200">
                  <th className="py-2.5 px-4">Faixa / Turno</th>
                  <th className="py-2.5 px-4">Intervalo</th>
                  <th className="py-2.5 px-4">Dias</th>
                  <th className="py-2.5 px-4">Lembretes Permitidos</th>
                  <th className="py-2.5 px-4">Situação Agora</th>
                  <th className="py-2.5 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {savedPolicy.windows.map((win) => {
                  const isOpenNow =
                    win.enabled &&
                    win.daysOfWeek.includes(zonedNow.dow) &&
                    zonedNow.hhMm >= win.startTime &&
                    zonedNow.hhMm <= win.endTime;

                  return (
                    <tr key={win.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-semibold text-slate-900">
                        {win.label}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums font-semibold text-slate-800 whitespace-nowrap">
                        {win.startTime} – {win.endTime}
                      </td>
                      <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                        {win.daysOfWeek.map((d) => WEEKDAY_SHORT[d]).join(', ')}
                      </td>
                      <td className="py-3 px-4 text-slate-700">
                        {win.ruleTypes.map((rt) => RULE_TYPE_LABELS[rt]).join(' · ')}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {!win.enabled ? (
                          <span className="text-slate-500 font-medium">Pausada</span>
                        ) : isOpenNow ? (
                          <span className="text-emerald-700 font-semibold">
                            Aberta neste horário
                          </span>
                        ) : (
                          <span className="text-slate-600">Fora da janela atual</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleToggleWindow(win.id)}
                            className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-colors ${
                              win.enabled
                                ? 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                            }`}
                          >
                            {win.enabled ? 'Ativa' : 'Pausada'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleEditWindow(win)}
                            className="p-1.5 text-slate-600 hover:bg-slate-100 rounded"
                            title="Editar faixa horária"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleDeleteWindow(win)}
                            className="p-1.5 text-rose-600 hover:bg-rose-50 rounded"
                            title="Excluir faixa horária"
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
      </div>

      {/* Policy & Institutional Sender Settings */}
      <form
        onSubmit={handleSaveGeneralPolicy}
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 text-xs"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div>
            <h4 className="text-sm font-bold text-slate-900">
              Regras de Cumprimento das Faixas &amp; Identidade do Remetente
            </h4>
            <p className="text-xs text-slate-500">
              Personalize o fuso horário, bloqueio de feriados e cabeçalho institucional sobre as credenciais SMTP da escola ou do servidor.
            </p>
          </div>
          <button
            type="submit"
            disabled={saving || !policyHasUnsavedChanges}
            className="px-4 py-2 font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap self-start sm:self-auto"
          >
            {saving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Save className="w-3.5 h-3.5" />
            )}
            <span>Salvar Política SMTP</span>
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-3">
            <label className="flex items-start gap-2.5 p-3 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
              <input
                type="checkbox"
                checked={enforceTimeWindows}
                onChange={(e) => setEnforceTimeWindows(e.target.checked)}
                className="mt-0.5 rounded text-emerald-600 focus:ring-emerald-500"
              />
              <div>
                <span className="font-semibold text-slate-900 block">
                  Restringir disparos automáticos às faixas horárias ativas
                </span>
                <span className="text-slate-600">
                  Evita envios fora do expediente escolar (ex.: madrugada ou fins de semana não configurados).
                </span>
              </div>
            </label>

            <label className="flex items-start gap-2.5 p-3 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
              <input
                type="checkbox"
                checked={respectSchoolHolidays}
                onChange={(e) => setRespectSchoolHolidays(e.target.checked)}
                className="mt-0.5 rounded text-emerald-600 focus:ring-emerald-500"
              />
              <div>
                <span className="font-semibold text-slate-900 block">
                  Suspender e-mails de ponto em feriados e recessos
                </span>
                <span className="text-slate-600">
                  Consulta o Calendário Escolar e bloqueia lembretes automáticos de registro de ponto em dias não letivos.
                </span>
              </div>
            </label>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1 flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5 text-slate-500" />
                <span>Fuso Horário da Unidade Escolar</span>
              </label>
              <select
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
              >
                {BRAZIL_TIMEZONES.map((tz) => (
                  <option key={tz.value} value={tz.value}>
                    {tz.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Nome de Exibição no Remetente
                </label>
                <input
                  type="text"
                  value={senderDisplayName}
                  onChange={(e) => setSenderDisplayName(e.target.value)}
                  placeholder={adminSession.schoolName || 'Secretaria Escolar'}
                  maxLength={120}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  E-mail de Resposta (Reply-To)
                </label>
                <input
                  type="email"
                  value={smtpReplyTo}
                  onChange={(e) => setSmtpReplyTo(e.target.value)}
                  placeholder="coordenacao@escola.edu.br"
                  maxLength={160}
                  className="w-full font-mono bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
                />
              </div>
            </div>
          </div>
        </div>
      </form>

      {/* Linked Teacher Email Rules Audit */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <CalendarClock className="w-4 h-4 text-emerald-600" />
              <span>Regras de E-mail Vinculadas às Faixas ({emailRules.length})</span>
            </h4>
            <p className="text-xs text-slate-500">
              Verifica se o horário configurado em cada lembrete docente coincide com ao menos uma faixa horária SMTP ativa.
            </p>
          </div>
          {onNavigateToCalendarReminders && (
            <button
              type="button"
              onClick={onNavigateToCalendarReminders}
              className="px-3 py-1.5 font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg whitespace-nowrap self-start sm:self-auto"
            >
              Gerenciar Regras no Calendário Escolar
            </button>
          )}
        </div>

        {emailRules.length === 0 ? (
          <p className="text-slate-500 py-3">
            Nenhuma regra de lembrete com canal E-mail cadastrada ainda no Calendário Escolar.
          </p>
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 text-[11px] font-bold text-slate-600 uppercase tracking-wider border-b border-slate-200">
                  <th className="py-2 px-4">Regra de Lembrete</th>
                  <th className="py-2 px-4">Horário Configurado</th>
                  <th className="py-2 px-4">Destinatários</th>
                  <th className="py-2 px-4">Compatibilidade com Faixas</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {emailRules.map((rule) => {
                  const compatible = isTriggerTimeCompatibleWithWindows(
                    savedPolicy,
                    rule.type,
                    rule.triggerTime
                  );
                  const recCount = resolveReminderRecipients(rule, operators).length;
                  return (
                    <tr key={rule.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-semibold text-slate-900">
                        {rule.title}{' '}
                        <span className="font-normal text-slate-500">
                          · {RULE_TYPE_LABELS[rule.type]}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700">
                        {rule.triggerTime}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700">
                        {recCount} professor(es)
                      </td>
                      <td className="py-2.5 px-4">
                        {!rule.enabled ? (
                          <span className="text-slate-500">Regra pausada</span>
                        ) : compatible ? (
                          <span className="text-emerald-700 font-semibold">
                            Compatível com faixa ativa
                          </span>
                        ) : (
                          <span className="text-amber-700 font-semibold">
                            Horário fora das faixas ativas (aguarda janela compatível)
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
