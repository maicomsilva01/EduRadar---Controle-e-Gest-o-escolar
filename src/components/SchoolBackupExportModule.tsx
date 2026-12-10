import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  Database,
  Download,
  FileJson,
  FileSpreadsheet,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  BackupCsvDataset,
  BackupExportFormat,
  BackupFrequency,
  BuscaAtivaCase,
  Classroom,
  SchoolBackupHistoryEntry,
  SchoolBackupScheduleConfig,
  Student,
  UserSessionProfile,
} from '../types';
import {
  BACKUP_FREQUENCY_META,
  CSV_DATASET_META,
  SchoolBackupExportService,
  formatBytesCompact,
} from '../services/schoolBackupExportService';
import { StorageService } from '../services/storageService';

interface SchoolBackupExportModuleProps {
  adminSession: UserSessionProfile;
  classrooms: Classroom[];
  students: Student[];
  buscaCases?: BuscaAtivaCase[];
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

const FREQUENCIES_ORDER: BackupFrequency[] = ['daily', 'weekly', 'biweekly', 'monthly'];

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

export const SchoolBackupExportModule: React.FC<SchoolBackupExportModuleProps> = ({
  adminSession,
  classrooms,
  students,
  buscaCases,
  onNotify,
}) => {
  const activeSchoolId = adminSession.schoolId || StorageService.getActiveSchoolId() || '';
  const schoolName =
    adminSession.schoolName || adminSession.licenseInfo?.schoolName || 'Unidade Escolar';

  const [schedule, setSchedule] = useState<SchoolBackupScheduleConfig>(() =>
    SchoolBackupExportService.getSchedule(activeSchoolId)
  );
  const [history, setHistory] = useState<SchoolBackupHistoryEntry[]>(() =>
    SchoolBackupExportService.getHistory(activeSchoolId)
  );

  // Draft form state for periodic routine
  const [draftEnabled, setDraftEnabled] = useState<boolean>(schedule.enabled);
  const [draftFrequency, setDraftFrequency] = useState<BackupFrequency>(schedule.frequency);
  const [draftFormat, setDraftFormat] = useState<BackupExportFormat>(schedule.preferredFormat);
  const [draftCsvDataset, setDraftCsvDataset] = useState<BackupCsvDataset>(
    schedule.preferredCsvDataset
  );
  const [draftAutoDownload, setDraftAutoDownload] = useState<boolean>(schedule.autoDownloadOnDue);
  const [includeLogsAndComms, setIncludeLogsAndComms] = useState<boolean>(
    schedule.includeLogsAndComms
  );

  const [historyQuery, setHistoryQuery] = useState<string>('');
  const [historyFormatFilter, setHistoryFormatFilter] = useState<'all' | 'json' | 'csv'>('all');
  const [confirmClearHistory, setConfirmClearHistory] = useState<boolean>(false);
  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(null);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);

  useEffect(() => {
    const syncState = () => {
      const nextSchedule = SchoolBackupExportService.getSchedule(activeSchoolId);
      setSchedule(nextSchedule);
      setHistory(SchoolBackupExportService.getHistory(activeSchoolId));
    };
    syncState();
    return SchoolBackupExportService.subscribe(syncState);
  }, [activeSchoolId]);

  // Keep draft synchronized when switching schools
  useEffect(() => {
    const current = SchoolBackupExportService.getSchedule(activeSchoolId);
    setSchedule(current);
    setDraftEnabled(current.enabled);
    setDraftFrequency(current.frequency);
    setDraftFormat(current.preferredFormat);
    setDraftCsvDataset(current.preferredCsvDataset);
    setDraftAutoDownload(current.autoDownloadOnDue);
    setIncludeLogsAndComms(current.includeLogsAndComms);
    setHistory(SchoolBackupExportService.getHistory(activeSchoolId));
    setConfirmClearHistory(false);
    setFeedbackSuccess(null);
    setFeedbackError(null);
  }, [activeSchoolId]);

  const liveCounts = useMemo(() => {
    const counts = SchoolBackupExportService.getLiveScopeCounts(adminSession);
    return {
      ...counts,
      classroomsCount: classrooms.length,
      studentsCount: students.length,
      buscaCasesCount: buscaCases ? buscaCases.length : counts.buscaCasesCount,
    };
  }, [adminSession, classrooms.length, students.length, buscaCases]);

  const dueEvaluation = useMemo(
    () => SchoolBackupExportService.evaluateDueBackup(adminSession),
    [adminSession, schedule]
  );

  const hasUnsavedSchedule =
    draftEnabled !== schedule.enabled ||
    draftFrequency !== schedule.frequency ||
    draftFormat !== schedule.preferredFormat ||
    draftCsvDataset !== schedule.preferredCsvDataset ||
    draftAutoDownload !== schedule.autoDownloadOnDue ||
    includeLogsAndComms !== schedule.includeLogsAndComms;

  const showSuccess = (msg: string) => {
    setFeedbackError(null);
    setFeedbackSuccess(msg);
    if (onNotify) onNotify(msg);
  };

  const handleExportJsonManual = () => {
    try {
      const entry = SchoolBackupExportService.exportSchoolJson(adminSession, {
        includeLogsAndComms,
        trigger: 'manual',
        advanceScheduleCycle: schedule.enabled,
      });
      showSuccess(
        `Backup JSON da unidade gerado: ${entry.fileName} (${formatBytesCompact(entry.sizeBytes)}).`
      );
    } catch (err) {
      setFeedbackError(err instanceof Error ? err.message : 'Falha ao exportar arquivo JSON.');
    }
  };

  const handleExportCsvManual = (dataset: BackupCsvDataset) => {
    try {
      const entry = SchoolBackupExportService.exportSchoolCsv(adminSession, dataset, {
        trigger: 'manual',
      });
      showSuccess(
        `Planilha CSV (${CSV_DATASET_META[dataset].shortLabel}) baixada: ${entry.fileName}.`
      );
    } catch (err) {
      setFeedbackError(err instanceof Error ? err.message : 'Falha ao exportar planilha CSV.');
    }
  };

  const handleSaveSchedule = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const updated = SchoolBackupExportService.saveSchedule(adminSession, {
        enabled: draftEnabled,
        frequency: draftFrequency,
        preferredFormat: draftFormat,
        preferredCsvDataset: draftCsvDataset,
        autoDownloadOnDue: draftAutoDownload,
        includeLogsAndComms,
      });
      setSchedule(updated);
      showSuccess(
        updated.enabled
          ? `Rotina periódica (${BACKUP_FREQUENCY_META[updated.frequency].label}) ativada para ${schoolName}.`
          : 'Rotina automática de backup pausada. Exportações manuais permanecem disponíveis.'
      );
    } catch (err) {
      setFeedbackError(
        err instanceof Error ? err.message : 'Não foi possível salvar a rotina de backup.'
      );
    }
  };

  const handleRunScheduledNow = () => {
    try {
      const entry = SchoolBackupExportService.executeScheduledBackup(adminSession);
      showSuccess(
        `Backup programado concluído: ${entry.fileName} (${formatBytesCompact(entry.sizeBytes)}).`
      );
    } catch (err) {
      setFeedbackError(
        err instanceof Error ? err.message : 'Falha ao executar backup programado.'
      );
    }
  };

  const handleClearHistory = () => {
    try {
      SchoolBackupExportService.clearHistory(adminSession);
      setConfirmClearHistory(false);
      showSuccess('Histórico local de exportações desta escola limpo.');
    } catch (err) {
      setFeedbackError(err instanceof Error ? err.message : 'Erro ao limpar histórico.');
    }
  };

  const filteredHistory = useMemo(() => {
    return history.filter((item) => {
      if (historyFormatFilter !== 'all' && item.format !== historyFormatFilter) {
        return false;
      }
      if (historyQuery.trim()) {
        const q = historyQuery.trim().toLowerCase();
        return (
          item.fileName.toLowerCase().includes(q) ||
          item.createdByEmail.toLowerCase().includes(q) ||
          item.dataset.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [history, historyFormatFilter, historyQuery]);

  const datasetCounts: Record<BackupCsvDataset, number> = {
    consolidated: liveCounts.studentsCount,
    students: liveCounts.studentsCount,
    classrooms: liveCounts.classroomsCount,
    attendanceLogs: liveCounts.attendanceLogsCount,
    buscaCases: liveCounts.buscaCasesCount,
    buscaRecurringTasks: liveCounts.buscaRecurringTasksCount,
  };

  return (
    <div className="space-y-6">
      {feedbackError && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-3.5 flex items-center justify-between gap-3 text-rose-900 text-xs">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span className="font-medium">{feedbackError}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedbackError(null)}
            className="text-rose-700 hover:text-rose-900 p-1"
            aria-label="Fechar alerta de erro"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {feedbackSuccess && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 flex items-center justify-between gap-3 text-emerald-900 text-xs">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span className="font-medium">{feedbackSuccess}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedbackSuccess(null)}
            className="text-emerald-700 hover:text-emerald-900 p-1"
            aria-label="Fechar mensagem de confirmação"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* School Isolation & Live Scope Counters */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-slate-100">
          <div>
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-slate-900" />
              <h3 className="text-sm font-bold text-slate-900">
                Exportação & Backup Local Exclusivo da Unidade Escolar
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-1">
              <span>{schoolName}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono text-slate-700">{activeSchoolId || 'Sem escola'}</span>
              <span aria-hidden="true">·</span>
              <span>Dados isolados por escola (sem cruzamento entre unidades)</span>
            </div>
          </div>

          <button
            type="button"
            onClick={handleExportJsonManual}
            className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" />
            <span>Baixar Backup Completo (JSON)</span>
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
          <div>
            <span className="text-xs text-slate-500 block">Turmas</span>
            <span className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5 block">
              {liveCounts.classroomsCount}
            </span>
          </div>
          <div>
            <span className="text-xs text-slate-500 block">Estudantes</span>
            <span className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5 block">
              {liveCounts.studentsCount}
            </span>
          </div>
          <div>
            <span className="text-xs text-slate-500 block">Chamadas</span>
            <span className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5 block">
              {liveCounts.attendanceLogsCount}
            </span>
          </div>
          <div>
            <span className="text-xs text-slate-500 block">Busca Ativa</span>
            <span className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5 block">
              {liveCounts.buscaCasesCount}
            </span>
          </div>
          <div>
            <span className="text-xs text-slate-500 block">Reavaliações</span>
            <span className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5 block">
              {liveCounts.buscaRecurringTasksCount}
            </span>
          </div>
          <div>
            <span className="text-xs text-slate-500 block">Feriados / Coms</span>
            <span className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5 block">
              {liveCounts.holidaysCount} / {liveCounts.whatsappLogsCount + liveCounts.pushNotificationsCount}
            </span>
          </div>
        </div>
      </section>

      {/* Main 2-Column Split: Manual Exports (Left) & Periodic Schedule (Right) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* LEFT: JSON Full Archive & CSV Datasets */}
        <section className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-5">
          <div className="pb-4 border-b border-slate-100 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  Exportação Manual Sob Demanda
                </h4>
                <p className="text-xs text-slate-500 mt-0.5">
                  Escolha entre o pacote completo estruturado em JSON ou planilhas CSV individuais com codificação UTF-8 para Excel.
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeLogsAndComms}
                  onChange={(e) => setIncludeLogsAndComms(e.target.checked)}
                  className="rounded border-slate-300 text-slate-900 focus:ring-emerald-500"
                />
                <span>
                  Incluir notificações Push e registros de WhatsApp no backup JSON (
                  <span className="font-mono tabular-nums">
                    {liveCounts.pushNotificationsCount + liveCounts.whatsappLogsCount}
                  </span>{' '}
                  registros)
                </span>
              </label>

              <button
                type="button"
                onClick={handleExportJsonManual}
                className="px-4 py-2 text-xs font-semibold text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <FileJson className="w-3.5 h-3.5 text-emerald-700" />
                <span>Gerar Arquivo JSON</span>
              </button>
            </div>
          </div>

          {/* CSV Datasets List */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800">
                Planilhas CSV por Conjunto de Dados
              </span>
              <span className="text-xs text-slate-500 font-mono">
                Separador &quot;;&quot; · UTF-8 BOM
              </span>
            </div>

            <div className="divide-y divide-slate-100 border-t border-slate-100">
              {CSV_DATASETS_ORDER.map((dataset) => {
                const meta = CSV_DATASET_META[dataset];
                const count = datasetCounts[dataset];
                return (
                  <div
                    key={dataset}
                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                        <span>{meta.label}</span>
                        <span className="text-slate-400" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono tabular-nums text-slate-600 font-normal">
                          {count} registro(s)
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">{meta.description}</p>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleExportCsvManual(dataset)}
                      className="px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 self-start sm:self-center"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
                      <span>Exportar CSV</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* RIGHT: Periodic Schedule Configuration */}
        <form
          onSubmit={handleSaveSchedule}
          className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-5"
        >
          <div className="pb-4 border-b border-slate-100">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CalendarClock className="w-4 h-4 text-emerald-700" />
                <h4 className="text-sm font-bold text-slate-900">
                  Agendamento Periódico Local
                </h4>
              </div>
              <span
                className={`text-xs font-semibold ${
                  schedule.enabled
                    ? dueEvaluation.isDue
                      ? 'text-amber-700'
                      : 'text-emerald-700'
                    : 'text-slate-500'
                }`}
              >
                {schedule.enabled
                  ? dueEvaluation.isDue
                    ? 'Vencido para download'
                    : 'Rotina ativa'
                  : 'Desativada'}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Defina a cadência de backup desta unidade escolar. Quando o prazo vencer, o EduRadar avisa ou inicia o download automático no painel do administrador.
            </p>
          </div>

          <div className="space-y-4 text-xs">
            <label className="flex items-start gap-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={draftEnabled}
                onChange={(e) => setDraftEnabled(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-slate-900 focus:ring-emerald-500"
              />
              <div>
                <span className="font-semibold text-slate-900 block">
                  Ativar rotina periódica de backup para esta escola
                </span>
                <span className="text-slate-500 block mt-0.5">
                  O agendamento vale apenas para {schoolName} e nunca interfere em outras unidades.
                </span>
              </div>
            </label>

            {/* Frequency selector */}
            <div className="space-y-1.5">
              <span className="font-semibold text-slate-700 block">Frequência da Rotina</span>
              <div className="grid grid-cols-2 gap-2">
                {FREQUENCIES_ORDER.map((freq) => {
                  const selected = draftFrequency === freq;
                  return (
                    <button
                      key={freq}
                      type="button"
                      onClick={() => setDraftFrequency(freq)}
                      className={`px-3 py-2 text-left rounded-lg border transition-colors ${
                        selected
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <span className="text-xs font-semibold block whitespace-nowrap">
                        {BACKUP_FREQUENCY_META[freq].label}
                      </span>
                    </button>
                  );
                })}
              </div>
              <p className="text-xs text-slate-500">
                {BACKUP_FREQUENCY_META[draftFrequency].description}
              </p>
            </div>

            {/* Format selector */}
            <div className="space-y-1.5">
              <span className="font-semibold text-slate-700 block">Formato Padrão do Ciclo</span>
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setDraftFormat('json')}
                  className={`flex-1 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    draftFormat === 'json'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  JSON Completo
                </button>
                <button
                  type="button"
                  onClick={() => setDraftFormat('csv')}
                  className={`flex-1 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    draftFormat === 'csv'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Planilha CSV
                </button>
              </div>
            </div>

            {draftFormat === 'csv' && (
              <div className="space-y-1">
                <label
                  htmlFor="backup-schedule-csv-dataset"
                  className="font-semibold text-slate-700 block"
                >
                  Conjunto de Dados CSV do Ciclo
                </label>
                <select
                  id="backup-schedule-csv-dataset"
                  value={draftCsvDataset}
                  onChange={(e) => setDraftCsvDataset(e.target.value as BackupCsvDataset)}
                  className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  {CSV_DATASETS_ORDER.map((ds) => (
                    <option key={ds} value={ds}>
                      {CSV_DATASET_META[ds].label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <label className="flex items-start gap-2.5 cursor-pointer select-none pt-1">
              <input
                type="checkbox"
                checked={draftAutoDownload}
                onChange={(e) => setDraftAutoDownload(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-slate-900 focus:ring-emerald-500"
              />
              <div>
                <span className="font-semibold text-slate-800 block">
                  Baixar automaticamente ao abrir o sistema no vencimento
                </span>
                <span className="text-slate-500 block mt-0.5">
                  Quando desmarcado, exibe um aviso com botão de download manual no topo da tela.
                </span>
              </div>
            </label>

            {/* Schedule Status Summary */}
            <div className="pt-3 border-t border-slate-100 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Último backup registrado:</span>
                <span className="font-mono tabular-nums font-semibold text-slate-800">
                  {formatDateTimePtBr(schedule.lastBackupAtIso)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Próximo ciclo programado:</span>
                <span className="font-mono tabular-nums font-semibold text-slate-800">
                  {schedule.enabled ? formatDateTimePtBr(schedule.nextDueAtIso) : 'Pausado'}
                </span>
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleRunScheduledNow}
              className="px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
            >
              Executar Ciclo Agora
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
            >
              {hasUnsavedSchedule ? 'Salvar Rotina Periódica' : 'Atualizar Rotina'}
            </button>
          </div>
        </form>
      </div>

      {/* Local Backup History Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
        <div className="p-5 border-b border-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h4 className="text-sm font-bold text-slate-900">
              Histórico Local de Backups ({history.length})
            </h4>
            <p className="text-xs text-slate-500 mt-0.5">
              Registro exclusivo das exportações locais efetuadas nesta unidade escolar neste navegador.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={historyQuery}
                onChange={(e) => setHistoryQuery(e.target.value)}
                placeholder="Filtrar arquivo ou responsável..."
                className="text-xs bg-slate-50 border border-slate-200 rounded-lg pl-8 pr-3 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(['all', 'json', 'csv'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setHistoryFormatFilter(fmt)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    historyFormatFilter === fmt
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {fmt === 'all' ? 'Todos' : fmt.toUpperCase()}
                </button>
              ))}
            </div>

            {history.length > 0 &&
              (confirmClearHistory ? (
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleClearHistory}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg whitespace-nowrap"
                  >
                    Confirmar Limpeza
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearHistory(false)}
                    className="px-2 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
                  >
                    Cancelar
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClearHistory(true)}
                  className="px-3 py-2 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Limpar Histórico</span>
                </button>
              ))}
          </div>
        </div>

        {filteredHistory.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm font-semibold text-slate-800">
              {history.length === 0
                ? 'Nenhum backup local registrado para esta escola ainda'
                : 'Nenhum registro encontrado para os filtros atuais'}
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              {history.length === 0
                ? 'Gere seu primeiro backup JSON completo ou exporte uma planilha CSV para manter cópia local independente dos dados escolares.'
                : 'Ajuste o termo de busca ou o filtro de formato para visualizar outros backups realizados.'}
            </p>
            {history.length === 0 && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={handleExportJsonManual}
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Gerar Primeiro Backup JSON</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 text-xs font-bold text-slate-600 border-b border-slate-200">
                  <th className="py-3 px-4">Data / Hora</th>
                  <th className="py-3 px-4">Arquivo Gerado</th>
                  <th className="py-3 px-4">Formato · Escopo</th>
                  <th className="py-3 px-4">Origem</th>
                  <th className="py-3 px-4 text-right">Volume</th>
                  <th className="py-3 px-4 text-right">Tamanho</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredHistory.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {formatDateTimePtBr(item.createdAtIso)}
                    </td>
                    <td className="py-3 px-4">
                      <span className="font-mono text-slate-900 font-medium block">
                        {item.fileName}
                      </span>
                      <span className="text-slate-500 block">{item.createdByEmail}</span>
                    </td>
                    <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                      <span className="font-semibold">{item.format.toUpperCase()}</span>
                      <span className="text-slate-400 mx-1.5" aria-hidden="true">
                        ·
                      </span>
                      <span>
                        {item.dataset === 'full_json'
                          ? 'Arquivo Completo'
                          : CSV_DATASET_META[item.dataset]?.shortLabel || item.dataset}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                      {item.trigger === 'scheduled' ? 'Rotina Periódica' : 'Manual'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {item.studentsCount} al. · {item.classroomsCount} tur. · {item.attendanceLogsCount} reg.
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                      {formatBytesCompact(item.sizeBytes)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
