import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Cloud,
  Database,
  Download,
  History,
  Loader2,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  BackupCsvDataset,
  BackupExportFormat,
  Classroom,
  CloudSyncIntervalMinutes,
  SchoolCloudSyncLogEntry,
  SchoolCloudSyncPolicy,
  Student,
  UserSessionProfile,
} from '../types';
import {
  CLOUD_SYNC_INTERVAL_OPTIONS,
  CSV_DATASET_META,
  SchoolBackupExportService,
  formatSyncIntervalLabel,
} from '../services/schoolBackupExportService';
import { StorageService } from '../services/storageService';

interface SchoolCloudSyncModuleProps {
  adminSession: UserSessionProfile;
  classrooms: Classroom[];
  students: Student[];
  onNotify?: (msg: string) => void;
}

const CSV_DATASETS_ORDER: BackupCsvDataset[] = [
  'consolidated',
  'students',
  'classrooms',
  'attendanceLogs',
  'buscaCases',
  'buscaRecurringTasks',
];

function formatDateTimePtBr(iso?: string): string {
  if (!iso) return 'Não executado';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return 'Data inválida';
  return dt.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatTimeRemaining(nextIso?: string, enabled?: boolean): string {
  if (!enabled) return 'Automação pausada';
  if (!nextIso) return 'Será calculada após o salvamento';
  const targetMs = Date.parse(nextIso);
  if (Number.isNaN(targetMs)) return 'Agendamento pendente';
  const diffMin = Math.round((targetMs - Date.now()) / 60000);
  if (diffMin <= 0) return 'Pronta para execução neste ciclo';
  if (diffMin < 60) return `Em ${diffMin} min`;
  const hours = Math.floor(diffMin / 60);
  const mins = diffMin % 60;
  return mins > 0 ? `Em ${hours}h ${mins}min` : `Em ${hours}h`;
}

export const SchoolCloudSyncModule: React.FC<SchoolCloudSyncModuleProps> = ({
  adminSession,
  classrooms,
  students,
  onNotify,
}) => {
  const activeSchoolId = adminSession.schoolId || StorageService.getActiveSchoolId() || '';
  const schoolName =
    adminSession.schoolName || adminSession.licenseInfo?.schoolName || 'Unidade Escolar';

  const [policy, setPolicy] = useState<SchoolCloudSyncPolicy>(() =>
    SchoolBackupExportService.getCloudSyncPolicy(activeSchoolId)
  );
  const [history, setHistory] = useState<SchoolCloudSyncLogEntry[]>(() =>
    SchoolBackupExportService.getCloudSyncHistory(activeSchoolId)
  );

  // Draft form controls
  const [draftEnabled, setDraftEnabled] = useState<boolean>(policy.enabled);
  const [draftIntervalMinutes, setDraftIntervalMinutes] = useState<CloudSyncIntervalMinutes>(
    policy.intervalMinutes
  );
  const [draftReconcileLocal, setDraftReconcileLocal] = useState<boolean>(
    policy.reconcileLocalFromCloud
  );
  const [draftAutoBackupDownload, setDraftAutoBackupDownload] = useState<boolean>(
    policy.autoLocalBackupDownload
  );
  const [draftAutoBackupFormat, setDraftAutoBackupFormat] = useState<BackupExportFormat>(
    policy.autoBackupFormat
  );
  const [draftAutoBackupDataset, setDraftAutoBackupDataset] = useState<BackupCsvDataset>(
    policy.autoBackupCsvDataset
  );
  const [draftIncludeLogsAndComms, setDraftIncludeLogsAndComms] = useState<boolean>(
    policy.includeLogsAndComms
  );

  const [savingPolicy, setSavingPolicy] = useState<boolean>(false);
  const [syncingNow, setSyncingNow] = useState<boolean>(false);
  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(null);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [historyQuery, setHistoryQuery] = useState<string>('');
  const [triggerFilter, setTriggerFilter] = useState<'all' | 'manual' | 'interval'>('all');
  const [confirmClearHistory, setConfirmClearHistory] = useState<boolean>(false);

  // Keep state reactive to store / Firestore updates
  useEffect(() => {
    const refreshFromStore = () => {
      setPolicy(SchoolBackupExportService.getCloudSyncPolicy(activeSchoolId));
      setHistory(SchoolBackupExportService.getCloudSyncHistory(activeSchoolId));
    };
    refreshFromStore();
    return SchoolBackupExportService.subscribe(refreshFromStore);
  }, [activeSchoolId]);

  // Reset draft only when switching school or receiving remote policy updates while idle
  useEffect(() => {
    const current = SchoolBackupExportService.getCloudSyncPolicy(activeSchoolId);
    setPolicy(current);
    setDraftEnabled(current.enabled);
    setDraftIntervalMinutes(current.intervalMinutes);
    setDraftReconcileLocal(current.reconcileLocalFromCloud);
    setDraftAutoBackupDownload(current.autoLocalBackupDownload);
    setDraftAutoBackupFormat(current.autoBackupFormat);
    setDraftAutoBackupDataset(current.autoBackupCsvDataset);
    setDraftIncludeLogsAndComms(current.includeLogsAndComms);
  }, [activeSchoolId, policy.updatedAt]);

  const hasUnsavedChanges = useMemo(() => {
    return (
      draftEnabled !== policy.enabled ||
      draftIntervalMinutes !== policy.intervalMinutes ||
      draftReconcileLocal !== policy.reconcileLocalFromCloud ||
      draftAutoBackupDownload !== policy.autoLocalBackupDownload ||
      draftAutoBackupFormat !== policy.autoBackupFormat ||
      draftAutoBackupDataset !== policy.autoBackupCsvDataset ||
      draftIncludeLogsAndComms !== policy.includeLogsAndComms
    );
  }, [
    draftEnabled,
    draftIntervalMinutes,
    draftReconcileLocal,
    draftAutoBackupDownload,
    draftAutoBackupFormat,
    draftAutoBackupDataset,
    draftIncludeLogsAndComms,
    policy,
  ]);

  const filteredHistory = useMemo(() => {
    const q = historyQuery.trim().toLowerCase();
    return history.filter((item) => {
      if (triggerFilter !== 'all' && item.trigger !== triggerFilter) return false;
      if (!q) return true;
      return (
        item.summary.toLowerCase().includes(q) ||
        item.triggeredByEmail.toLowerCase().includes(q) ||
        (item.autoBackupFileName || '').toLowerCase().includes(q)
      );
    });
  }, [history, historyQuery, triggerFilter]);

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedbackSuccess(null);
    setFeedbackError(null);
    setSavingPolicy(true);

    try {
      const saved = await SchoolBackupExportService.saveCloudSyncPolicy(adminSession, {
        enabled: draftEnabled,
        intervalMinutes: draftIntervalMinutes,
        reconcileLocalFromCloud: draftReconcileLocal,
        autoLocalBackupDownload: draftAutoBackupDownload,
        autoBackupFormat: draftAutoBackupFormat,
        autoBackupCsvDataset: draftAutoBackupDataset,
        includeLogsAndComms: draftIncludeLogsAndComms,
      });
      setPolicy(saved);
      const msg = saved.enabled
        ? `Política de sincronização salva: ${formatSyncIntervalLabel(saved.intervalMinutes)} para ${schoolName}.`
        : `Sincronização automática pausada para ${schoolName}.`;
      setFeedbackSuccess(msg);
      if (onNotify) onNotify(msg);
    } catch (err) {
      setFeedbackError(
        err instanceof Error
          ? err.message
          : 'Não foi possível salvar a política de sincronização na nuvem.'
      );
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleSyncNow = async () => {
    setFeedbackSuccess(null);
    setFeedbackError(null);
    setSyncingNow(true);

    try {
      const result = await SchoolBackupExportService.executeCloudSyncAndAutoBackup(adminSession, {
        trigger: 'manual',
        policyOverride: {
          enabled: draftEnabled,
          intervalMinutes: draftIntervalMinutes,
          reconcileLocalFromCloud: draftReconcileLocal,
          autoLocalBackupDownload: draftAutoBackupDownload,
          autoBackupFormat: draftAutoBackupFormat,
          autoBackupCsvDataset: draftAutoBackupDataset,
          includeLogsAndComms: draftIncludeLogsAndComms,
        },
      });
      setPolicy(result.policy);
      setHistory(SchoolBackupExportService.getCloudSyncHistory(activeSchoolId));

      if (result.entry.status === 'success') {
        const msg = `Sincronização concluída em ${result.entry.durationMs} ms: ${result.entry.summary}`;
        setFeedbackSuccess(msg);
        if (onNotify) onNotify(msg);
      } else {
        setFeedbackError(result.entry.summary);
      }
    } catch (err) {
      setFeedbackError(
        err instanceof Error
          ? err.message
          : 'Erro ao executar a reconciliação imediata com a nuvem.'
      );
    } finally {
      setSyncingNow(false);
    }
  };

  const handleClearHistory = () => {
    try {
      SchoolBackupExportService.clearCloudSyncHistory(adminSession);
      setConfirmClearHistory(false);
      setFeedbackSuccess('Histórico de sincronizações da escola limpo.');
    } catch (err) {
      setFeedbackError(
        err instanceof Error ? err.message : 'Falha ao limpar histórico de sincronização.'
      );
    }
  };

  const recurringTasksCount = StorageService.getBuscaRecurringTasks().length;

  return (
    <div className="space-y-5">
      {/* Scope & Isolation Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-slate-900">
            <Cloud className="w-4 h-4 text-emerald-700 shrink-0" />
            <h3 className="text-base font-bold tracking-tight">
              Sincronização Automática &amp; Paridade Nuvem ↔ Local
            </h3>
          </div>
          <p className="text-xs text-slate-600 max-w-2xl leading-relaxed">
            Configure a periodicidade com que o EduRadar consulta diretamente os servidores da nuvem
            e atualiza o armazenamento local de{' '}
            <strong className="text-slate-900">{schoolName}</strong>, assegurando que turmas,
            estudantes, calendário letivo e metas reflitam sempre a versão oficial mais recente.
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 pt-0.5">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
              <span>
                Escopo isolado:{' '}
                <strong className="font-mono text-slate-700">
                  {activeSchoolId || 'não definido'}
                </strong>
              </span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Database className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <span>
                Base local atual:{' '}
                <strong className="font-mono tabular-nums text-slate-800">
                  {classrooms.length}
                </strong>{' '}
                turmas ·{' '}
                <strong className="font-mono tabular-nums text-slate-800">{students.length}</strong>{' '}
                alunos ·{' '}
                <strong className="font-mono tabular-nums text-slate-800">
                  {recurringTasksCount}
                </strong>{' '}
                tarefas
              </span>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleSyncNow}
            disabled={syncingNow || !activeSchoolId}
            className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors"
          >
            {syncingNow ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            <span>
              {syncingNow ? 'Sincronizando com a Nuvem...' : 'Sincronizar Agora com a Nuvem'}
            </span>
          </button>
        </div>
      </div>

      {/* Feedback Alerts */}
      {feedbackSuccess && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-950 rounded-xl px-4 py-3 text-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>{feedbackSuccess}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedbackSuccess(null)}
            className="p-1 text-emerald-700 hover:text-emerald-900 rounded"
            aria-label="Fechar aviso de sucesso"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {feedbackError && (
        <div className="bg-rose-50 border border-rose-200 text-rose-950 rounded-xl px-4 py-3 text-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-700 shrink-0" />
            <span>{feedbackError}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedbackError(null)}
            className="p-1 text-rose-700 hover:text-rose-900 rounded"
            aria-label="Fechar aviso de erro"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Top KPI Telemetry Strip (Flat 1px borders, tabular numbers) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
            Rotina de Sincronização
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-lg font-bold text-slate-900 font-mono tabular-nums">
              {policy.enabled
                ? CLOUD_SYNC_INTERVAL_OPTIONS.find((o) => o.minutes === policy.intervalMinutes)
                    ?.shortLabel || `${policy.intervalMinutes} min`
                : 'Pausada'}
            </span>
            <span
              className={`text-[11px] font-semibold ${
                policy.enabled ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              {policy.enabled ? 'Ativa na unidade' : 'Somente manual'}
            </span>
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {policy.reconcileLocalFromCloud
              ? 'Cache local atualizado pela nuvem'
              : 'Somente verificação em segundo plano'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
            Última Paridade na Nuvem
          </div>
          <div className="mt-1.5 text-lg font-bold text-slate-900 font-mono tabular-nums">
            {policy.lastSyncedAtIso ? formatDateTimePtBr(policy.lastSyncedAtIso) : 'Aguardando 1ª'}
          </div>
          <div
            className={`text-[11px] mt-1 font-medium truncate ${
              policy.lastSyncStatus === 'error'
                ? 'text-rose-700'
                : policy.lastSyncStatus === 'success'
                ? 'text-emerald-700'
                : 'text-slate-500'
            }`}
            title={policy.lastSyncSummary || 'Nenhuma execução registrada'}
          >
            {policy.lastSyncSummary || 'Clique em "Sincronizar Agora" para validar paridade'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
            Próxima Execução Programada
          </div>
          <div className="mt-1.5 text-lg font-bold text-slate-900 font-mono tabular-nums">
            {policy.enabled && policy.nextSyncAtIso
              ? formatDateTimePtBr(policy.nextSyncAtIso)
              : '—'}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {formatTimeRemaining(policy.nextSyncAtIso, policy.enabled)}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
            Backup Local Automático
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-lg font-bold text-slate-900">
              {policy.autoLocalBackupDownload
                ? policy.autoBackupFormat.toUpperCase()
                : 'Desativado'}
            </span>
            <span className="text-[11px] font-mono text-slate-500 tabular-nums">
              {history.length} registro(s)
            </span>
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {policy.autoLocalBackupDownload
              ? policy.autoBackupFormat === 'json'
                ? 'Exporta pacote JSON completo por ciclo'
                : `Exporta CSV (${CSV_DATASET_META[policy.autoBackupCsvDataset].shortLabel})`
              : 'Sincroniza nuvem ↔ local sem gerar downloads'}
          </div>
        </div>
      </div>

      {/* Main Configuration Form */}
      <form
        onSubmit={handleSavePolicy}
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Clock className="w-4 h-4 text-emerald-700" />
              <span>Intervalo de Sincronização e Reconciliação Automática</span>
            </h4>
            <p className="text-xs text-slate-500 mt-0.5">
              Defina com que frequência a sessão administrativa busca alterações remotas no Firestore
              e garante integridade total dos dados locais.
            </p>
          </div>

          <label className="inline-flex items-center gap-2.5 cursor-pointer select-none bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
            <input
              type="checkbox"
              checked={draftEnabled}
              onChange={(e) => setDraftEnabled(e.target.checked)}
              className="w-4 h-4 accent-emerald-700 rounded cursor-pointer"
            />
            <span className="text-xs font-semibold text-slate-800 whitespace-nowrap">
              Ativar sincronização automática por intervalo
            </span>
          </label>
        </div>

        {/* Interval Buttons Grid */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-700 uppercase tracking-wider">
              Selecione o intervalo de verificação
            </span>
            {hasUnsavedChanges && (
              <span className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
                Alterações pendentes de salvamento
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {CLOUD_SYNC_INTERVAL_OPTIONS.map((opt) => {
              const selected = draftIntervalMinutes === opt.minutes;
              return (
                <button
                  key={opt.minutes}
                  type="button"
                  onClick={() => setDraftIntervalMinutes(opt.minutes)}
                  className={`text-left p-3.5 rounded-xl border transition-colors ${
                    selected
                      ? 'bg-emerald-50/70 border-emerald-600 text-slate-900'
                      : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold font-mono tabular-nums text-slate-900">
                      {opt.shortLabel}
                    </span>
                    <span
                      className={`text-[11px] font-semibold ${
                        selected ? 'text-emerald-800' : 'text-slate-400'
                      }`}
                    >
                      {selected ? 'Selecionado' : opt.label}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 mt-1.5 leading-snug">
                    {opt.description}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Cloud Parity + Auto Local Backup Options */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-1">
          <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/50 space-y-3">
            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={draftReconcileLocal}
                onChange={(e) => setDraftReconcileLocal(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-emerald-700 rounded cursor-pointer shrink-0"
              />
              <div>
                <div className="text-xs font-bold text-slate-900">
                  Atualizar dados locais sempre pela última versão na nuvem
                </div>
                <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">
                  Força leitura direta dos servidores (sem cache defasado) para turmas, alunos,
                  calendário letivo, timbre dos relatórios e reavaliações da Busca Ativa da escola.
                </p>
              </div>
            </label>
          </div>

          <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/50 space-y-3">
            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={draftAutoBackupDownload}
                onChange={(e) => setDraftAutoBackupDownload(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-emerald-700 rounded cursor-pointer shrink-0"
              />
              <div>
                <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <Download className="w-3.5 h-3.5 text-emerald-700" />
                  <span>Baixar arquivo de backup local automático após cada ciclo</span>
                </div>
                <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">
                  Gera automaticamente uma cópia portátil em JSON ou CSV no computador do
                  administrador sempre que o intervalo de sincronização for concluído.
                </p>
              </div>
            </label>

            {draftAutoBackupDownload && (
              <div className="pl-7 pt-2 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Formato do Backup
                  </label>
                  <select
                    value={draftAutoBackupFormat}
                    onChange={(e) =>
                      setDraftAutoBackupFormat(e.target.value as BackupExportFormat)
                    }
                    className="w-full text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-800"
                  >
                    <option value="json">Pacote Completo JSON (.json)</option>
                    <option value="csv">Planilha Excel CSV (.csv)</option>
                  </select>
                </div>

                {draftAutoBackupFormat === 'csv' ? (
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Base CSV Exportada
                    </label>
                    <select
                      value={draftAutoBackupDataset}
                      onChange={(e) =>
                        setDraftAutoBackupDataset(e.target.value as BackupCsvDataset)
                      }
                      className="w-full text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-800"
                    >
                      {CSV_DATASETS_ORDER.map((ds) => (
                        <option key={ds} value={ds}>
                          {CSV_DATASET_META[ds].shortLabel}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div className="flex items-end pb-1">
                    <label className="inline-flex items-center gap-2 cursor-pointer text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={draftIncludeLogsAndComms}
                        onChange={(e) => setDraftIncludeLogsAndComms(e.target.checked)}
                        className="w-3.5 h-3.5 accent-emerald-700 rounded cursor-pointer"
                      />
                      <span>Incluir logs de WhatsApp e alertas</span>
                    </label>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Form Footer Actions */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <div className="text-[11px] text-slate-500">
            Política gravada na nuvem em{' '}
            <span className="font-mono text-slate-700">
              /schools/{activeSchoolId || 'unidade'}/settings/cloudSyncPolicy
            </span>{' '}
            com acesso exclusivo desta unidade escolar.
          </div>

          <button
            type="submit"
            disabled={savingPolicy || !activeSchoolId}
            className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-colors"
          >
            {savingPolicy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Save className="w-3.5 h-3.5" />
            )}
            <span>
              {savingPolicy ? 'Salvando na Nuvem...' : 'Salvar Intervalo de Sincronização'}
            </span>
          </button>
        </div>
      </form>

      {/* Synchronization History Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <History className="w-4 h-4 text-slate-700" />
              <span>Histórico de Sincronizações ({history.length})</span>
            </h4>
            <p className="text-xs text-slate-500 mt-0.5">
              Auditoria local das reconciliações automáticas e manuais realizadas exclusivamente para{' '}
              <strong>{schoolName}</strong>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
              <input
                type="text"
                value={historyQuery}
                onChange={(e) => setHistoryQuery(e.target.value)}
                placeholder="Filtrar resumo ou e-mail..."
                className="text-xs bg-slate-50 border border-slate-200 rounded-lg pl-8 pr-3 py-1.5 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <select
              value={triggerFilter}
              onChange={(e) => setTriggerFilter(e.target.value as 'all' | 'manual' | 'interval')}
              className="text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-800"
            >
              <option value="all">Todos os gatilhos</option>
              <option value="interval">Intervalo automático</option>
              <option value="manual">Manual imediato</option>
            </select>

            {history.length > 0 &&
              (confirmClearHistory ? (
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleClearHistory}
                    className="px-2.5 py-1.5 text-[11px] font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg whitespace-nowrap shrink-0"
                  >
                    Confirmar Limpeza
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearHistory(false)}
                    className="px-2 py-1.5 text-[11px] font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
                  >
                    Cancelar
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClearHistory(true)}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-rose-700 bg-slate-50 hover:bg-rose-50 border border-slate-200 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Limpar Histórico</span>
                </button>
              ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 text-[11px] font-bold text-slate-600 uppercase tracking-wider border-b border-slate-200">
                <th className="py-3 px-4 whitespace-nowrap">Data / Hora</th>
                <th className="py-3 px-4 whitespace-nowrap">Origem / Intervalo</th>
                <th className="py-3 px-4 whitespace-nowrap">Dados Reconciliados</th>
                <th className="py-3 px-4">Resumo &amp; Backup Gerado</th>
                <th className="py-3 px-4 whitespace-nowrap text-right">Duração / Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filteredHistory.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 px-4 text-center text-slate-500">
                    {history.length === 0
                      ? 'Nenhuma sincronização executada neste navegador ainda. Clique em "Sincronizar Agora com a Nuvem" para validar a paridade imediata.'
                      : 'Nenhum registro encontrado com os filtros aplicados.'}
                  </td>
                </tr>
              ) : (
                filteredHistory.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-4 whitespace-nowrap font-mono tabular-nums text-slate-700">
                      {formatDateTimePtBr(item.createdAtIso)}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="font-semibold text-slate-900">
                        {item.trigger === 'interval' ? 'Automática' : 'Manual'}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                        {CLOUD_SYNC_INTERVAL_OPTIONS.find((o) => o.minutes === item.intervalMinutes)
                          ?.shortLabel || `${item.intervalMinutes} min`}
                      </div>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap font-mono tabular-nums text-slate-700">
                      {item.classroomsCount} turmas · {item.studentsCount} alunos
                      <div className="text-[11px] text-slate-500">
                        {item.recurringTasksCount} tarefa(s) ·{' '}
                        {item.localCacheRefreshed ? 'Local atualizado' : 'Somente leitura'}
                      </div>
                    </td>
                    <td className="py-3 px-4 max-w-md">
                      <div className="text-slate-800">{item.summary}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5 font-mono">
                        {item.triggeredByEmail}
                        {item.autoBackupFileName ? ` · ${item.autoBackupFileName}` : ''}
                      </div>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap text-right">
                      <span
                        className={`font-semibold ${
                          item.status === 'success' ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {item.status === 'success' ? 'Sincronizado' : 'Falha'}
                      </span>
                      <div className="text-[11px] font-mono tabular-nums text-slate-500">
                        {item.durationMs} ms
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
