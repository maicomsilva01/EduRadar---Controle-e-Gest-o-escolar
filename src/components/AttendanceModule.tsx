import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { Check, X, Clock, FilePlus, WifiOff, CheckCircle2, Users, RefreshCw, QrCode, CalendarDays, AlertTriangle, Layers, UserPlus, Loader2 } from 'lucide-react';
import { Classroom, Student, AttendanceStatus, UserSessionProfile } from '../types';
import { StorageService, subscribeToStore } from '../services/storageService';
import { ClassroomQrAttendance } from './ClassroomQrAttendance';
import { QuickAttendanceAdminSetup } from './QuickAttendanceAdminSetup';

interface AttendanceModuleProps {
  classrooms: Classroom[];
  students: Student[];
  isOffline: boolean;
  userSession: UserSessionProfile;
  onNavigateToAlerts?: () => void;
}

export const AttendanceModule: React.FC<AttendanceModuleProps> = ({
  classrooms,
  students,
  isOffline,
  userSession,
}) => {
  const [selectedClassId, setSelectedClassId] = useState<string>(classrooms[0]?.id || '');
  const [attendanceDate, setAttendanceDate] = useState<string>(new Date().toISOString().split('T')[0]);
  const [selectedPeriod, setSelectedPeriod] = useState<number>(1);
  const [subjectName, setSubjectName] = useState<string>('Língua Portuguesa');
  const [entryMode, setEntryMode] = useState<'rollcall' | 'qr' | 'classes' | 'students'>('rollcall');

  const isAdmin = userSession.role === 'admin';
  const currentClass = classrooms.find((c) => c.id === selectedClassId) || classrooms[0];
  const effectiveClassId = currentClass?.id || '';
  const activePeriodKey = currentClass?.mode === 'period' ? selectedPeriod : 0;
  const classStudents = useMemo(
    () => students.filter((s) => s.classId === effectiveClassId),
    [students, effectiveClassId]
  );

  // Justification modal & saved records state
  const [justifyingStudent, setJustifyingStudent] = useState<Student | null>(null);
  const [justificationReason, setJustificationReason] = useState<string>('Atestado Médico / Consulta');
  const [justificationNotes, setJustificationNotes] = useState<string>('');
  const [justificationRecords, setJustificationRecords] = useState<
    Record<string, { reason: string; notes: string }>
  >({});

  // Toast / feedback / saving state
  const [savingAttendance, setSavingAttendance] = useState<boolean>(false);
  const [savedSuccess, setSavedSuccess] = useState<boolean>(false);
  const [savedWarning, setSavedWarning] = useState<boolean>(false);
  const [canOfferMakeUpSave, setCanOfferMakeUpSave] = useState<boolean>(false);
  const [savedMessage, setSavedMessage] = useState<string>('');
  const [allowNonSchoolDay, setAllowNonSchoolDay] = useState<boolean>(false);
  const [calendarVersion, setCalendarVersion] = useState<number>(0);
  const [hasUnsavedEdits, setHasUnsavedEdits] = useState<boolean>(false);
  const [sessionHasSavedLogs, setSessionHasSavedLogs] = useState<boolean>(false);
  const [savedByLabel, setSavedByLabel] = useState<string>('');
  const lastLoadedSessionKeyRef = useRef<string>('');

  const sessionKey = `${effectiveClassId}__${attendanceDate}__${activePeriodKey}`;

  // Local state for current roll call
  const [rollCall, setRollCall] = useState<Record<string, AttendanceStatus>>({});

  useEffect(() => {
    const unsub = subscribeToStore(() => {
      setCalendarVersion((v) => v + 1);
    });
    return () => unsub();
  }, []);

  // Ensure selectedClassId stays valid when classrooms change dynamically
  useEffect(() => {
    if (classrooms.length === 0) {
      if (selectedClassId) setSelectedClassId('');
      return;
    }
    if (!classrooms.some((c) => c.id === selectedClassId)) {
      setSelectedClassId(classrooms[0].id);
    }
  }, [classrooms, selectedClassId]);

  // Hydrate rollCall & justifications from stored AttendanceLogs whenever class/date/period changes or logs sync cleanly
  useEffect(() => {
    const sessionChanged = lastLoadedSessionKeyRef.current !== sessionKey;
    if (!sessionChanged && hasUnsavedEdits) {
      setRollCall((prev) => {
        const next: Record<string, AttendanceStatus> = {};
        classStudents.forEach((s) => {
          next[s.id] = prev[s.id] || 'present';
        });
        return next;
      });
      return;
    }

    const logs = StorageService.getAttendanceLogs();
    const classStudentIds = new Set(classStudents.map((s) => s.id));
    const matchingLogs = logs.filter(
      (l) =>
        classStudentIds.has(l.studentId) &&
        l.date === attendanceDate &&
        (l.period ?? 0) === activePeriodKey
    );

    const logByStudent = new Map(matchingLogs.map((l) => [l.studentId, l]));
    const nextRollCall: Record<string, AttendanceStatus> = {};
    const nextJustifications: Record<string, { reason: string; notes: string }> = {};

    classStudents.forEach((s) => {
      const rec = logByStudent.get(s.id);
      nextRollCall[s.id] = rec?.status || 'present';
      if (rec?.status === 'justified' && rec.justificationReason) {
        nextJustifications[s.id] = {
          reason: rec.justificationReason,
          notes: '',
        };
      }
    });

    setRollCall(nextRollCall);
    setJustificationRecords(nextJustifications);
    setSessionHasSavedLogs(matchingLogs.length > 0);
    setSavedByLabel(matchingLogs[0]?.recordedBy || '');
    if (sessionChanged) {
      setHasUnsavedEdits(false);
      lastLoadedSessionKeyRef.current = sessionKey;
    }
  }, [sessionKey, attendanceDate, activePeriodKey, classStudents, calendarVersion, hasUnsavedEdits]);

  // If previewing/switching to operator, exit admin-only sub-tabs
  useEffect(() => {
    if (!isAdmin && (entryMode === 'classes' || entryMode === 'students')) {
      setEntryMode('rollcall');
    }
  }, [isAdmin, entryMode]);

  const dateEvaluation = React.useMemo(
    () => StorageService.evaluateCalendarDate(attendanceDate),
    [attendanceDate, calendarVersion]
  );

  useEffect(() => {
    setAllowNonSchoolDay(false);
    setSavedWarning(false);
    setCanOfferMakeUpSave(false);
  }, [attendanceDate, effectiveClassId, activePeriodKey]);

  // Handle status toggle for a student
  const handleToggleStatus = (studentId: string, targetStatus: AttendanceStatus) => {
    if (targetStatus === 'justified') {
      const student = classStudents.find((s) => s.id === studentId);
      if (student) {
        setJustifyingStudent(student);
        return;
      }
    }
    setHasUnsavedEdits(true);
    setRollCall((prev) => ({
      ...prev,
      [studentId]: targetStatus,
    }));
  };

  // Set all students to present
  const handleMarkAllPresent = () => {
    const updated: Record<string, AttendanceStatus> = {};
    classStudents.forEach((s) => {
      updated[s.id] = 'present';
    });
    setHasUnsavedEdits(true);
    setRollCall(updated);
  };

  // Sync students checked in via QR Code scan into the live roll call
  const handleSyncStudentsPresent = useCallback((studentIds: string[]) => {
    if (studentIds.length === 0) return;
    setRollCall((prev) => {
      let changed = false;
      const next = { ...prev };
      studentIds.forEach((id) => {
        if (next[id] !== 'present') {
          next[id] = 'present';
          changed = true;
        }
      });
      if (changed) {
        setHasUnsavedEdits(true);
      }
      return changed ? next : prev;
    });
  }, []);

  // Submit justification
  const handleSaveJustification = () => {
    if (!justifyingStudent) return;
    setHasUnsavedEdits(true);
    setRollCall((prev) => ({
      ...prev,
      [justifyingStudent.id]: 'justified',
    }));
    const trimmedNotes = justificationNotes.trim();
    const combinedReason = trimmedNotes
      ? `${justificationReason} (${trimmedNotes})`
      : justificationReason;
    setJustificationRecords((prev) => ({
      ...prev,
      [justifyingStudent.id]: {
        reason: combinedReason,
        notes: trimmedNotes,
      },
    }));
    setJustifyingStudent(null);
    setJustificationNotes('');
  };

  // Save the full roll call
  const handleSaveAttendance = async (forceMakeUpDay = false) => {
    if (!currentClass || savingAttendance) return;
    if (classStudents.length === 0) {
      setSavedSuccess(false);
      setSavedWarning(true);
      setCanOfferMakeUpSave(false);
      setSavedMessage(
        `A turma "${currentClass.name}" ainda não possui alunos matriculados para registrar chamada.`
      );
      return;
    }

    const effectiveAllowNonSchoolDay = forceMakeUpDay || allowNonSchoolDay;
    if (forceMakeUpDay) {
      setAllowNonSchoolDay(true);
    }

    const records = classStudents.map((std) => {
      const status = rollCall[std.id] || 'present';
      const justInfo = justificationRecords[std.id];
      return {
        studentId: std.id,
        status,
        justificationReason: status === 'justified' ? justInfo?.reason : undefined,
      };
    });

    setSavingAttendance(true);
    try {
      const result = StorageService.saveClassAttendance(
        currentClass.id,
        attendanceDate,
        currentClass.mode === 'period' ? selectedPeriod : undefined,
        currentClass.mode === 'period' ? subjectName : undefined,
        records,
        userSession.displayName || currentClass.leadTeacher || 'Docente',
        { allowNonSchoolDay: effectiveAllowNonSchoolDay }
      );

      if (result.skippedNonSchoolDay) {
        setSavedSuccess(false);
        setSavedWarning(true);
        setCanOfferMakeUpSave(!dateEvaluation.isHoliday);
        setSavedMessage(
          `Chamada aguardando confirmação para ${attendanceDate}: ${
            result.nonSchoolDayReason || 'Dia não letivo no calendário da escola'
          }.`
        );
        return;
      }

      setCanOfferMakeUpSave(false);
      let remoteSyncWarning: string | null = null;
      if (result.remoteSyncPromise) {
        try {
          await result.remoteSyncPromise;
        } catch (err) {
          remoteSyncWarning =
            err instanceof Error ? err.message : 'Falha ao enviar chamada para a nuvem.';
        }
      }

      setHasUnsavedEdits(false);
      setSessionHasSavedLogs(true);
      setSavedByLabel(userSession.displayName || currentClass.leadTeacher || 'Docente');

      if (remoteSyncWarning) {
        setSavedSuccess(false);
        setSavedWarning(true);
        setSavedMessage(
          `Chamada salva localmente neste dispositivo, mas não sincronizou com a nuvem: ${remoteSyncWarning}`
        );
        return;
      }

      setSavedWarning(false);
      setSavedSuccess(true);
      const followUpNote =
        result.followUpScheduledCount > 0
          ? ` ${result.followUpScheduledCount} lembrete(s) automático(s) de acompanhamento 24h agendado(s) para falta(s) não justificada(s).`
          : '';

      if (!result.synced) {
        setSavedMessage(
          `Chamada salva localmente! Dados em cache offline (serão transmitidos na reconexão).${followUpNote}`
        );
      } else if (result.whatsappDispatchedCount > 0) {
        setSavedMessage(
          `Chamada de ${currentClass.name} salva na nuvem! ${result.newlyCriticalCount} aluno(s) entrou(ram) no Semáforo Vermelho e ${result.whatsappDispatchedCount} alerta(s) automático(s) via WhatsApp foram enviados.${followUpNote}`
        );
      } else {
        setSavedMessage(
          `Chamada de ${currentClass.name} salva e sincronizada na nuvem com sucesso!${followUpNote}`
        );
      }

      window.setTimeout(() => {
        setSavedSuccess(false);
      }, 6000);
    } finally {
      setSavingAttendance(false);
    }
  };

  // Calculate live roll call metrics
  const total = classStudents.length;
  const presentCount = classStudents.filter((s) => rollCall[s.id] === 'present' || !rollCall[s.id]).length;
  const absentCount = classStudents.filter((s) => rollCall[s.id] === 'absent').length;
  const justifiedCount = classStudents.filter((s) => rollCall[s.id] === 'justified').length;
  const lateCount = classStudents.filter((s) => rollCall[s.id] === 'late').length;
  const liveAttendanceRate = total > 0 ? (((presentCount + lateCount) / total) * 100).toFixed(1) : '100.0';

  return (
    <div className="space-y-6">
      {/* Top Banner if Offline */}
      {isOffline && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-center justify-between text-amber-900">
          <div className="flex items-center gap-3">
            <WifiOff className="w-5 h-5 text-amber-600 shrink-0" />
            <div>
              <p className="text-sm font-semibold">Modo Offline Ativado (Área Rural / Sinal Fraco)</p>
              <p className="text-xs text-amber-700">
                A chamada funcionará normalmente e ficará armazenada no navegador até restabelecer a conexão.
              </p>
            </div>
          </div>
          <span className="text-xs font-mono font-medium px-2.5 py-1 bg-amber-100 rounded-md">
            Cache Local Ativo
          </span>
        </div>
      )}

      {/* Success Notification */}
      {savedSuccess && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 flex items-center gap-3 text-emerald-900 transition-all">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          <p className="text-sm font-medium">{savedMessage}</p>
        </div>
      )}

      {/* Non-School Day / Sync Warning */}
      {savedWarning && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-amber-950 transition-all shadow-xs">
          <div className="flex items-start sm:items-center gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5 sm:mt-0" />
            <p className="text-sm font-medium">{savedMessage}</p>
          </div>
          {canOfferMakeUpSave && (
            <button
              type="button"
              disabled={savingAttendance}
              onClick={() => void handleSaveAttendance(true)}
              className="px-4 py-2 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 disabled:opacity-60 rounded-lg shadow-xs shrink-0 inline-flex items-center gap-1.5"
            >
              {savingAttendance ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              <span>Confirmar e Salvar como Reposição</span>
            </button>
          )}
        </div>
      )}

      {/* Control Header & Parameters */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-bold text-slate-900">Chamada Rápida em 3 Toques</h2>
              <span className="hidden sm:inline-flex items-center gap-1 text-[10px] font-semibold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-full">
                <span className="w-1.5 h-1.5 rounded-full bg-rose-600 animate-pulse" />
                Push Mobile Ativo (Risco Crítico)
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Fluxo ágil do professor: todos iniciam presentes por padrão; toque apenas nos ausentes.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Entry Mode Switcher: Manual vs QR Code + Admin Roster Tabs */}
            <div className="inline-flex flex-wrap items-center p-1 bg-slate-100 border border-slate-200 rounded-lg gap-0.5">
              <button
                type="button"
                onClick={() => setEntryMode('rollcall')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 ${
                  entryMode === 'rollcall'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                <span>Chamada Manual</span>
              </button>
              <button
                type="button"
                onClick={() => setEntryMode('qr')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 ${
                  entryMode === 'qr'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>QR Code & Câmera</span>
              </button>
              {isAdmin && (
                <>
                  <button
                    type="button"
                    onClick={() => setEntryMode('classes')}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 ${
                      entryMode === 'classes'
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>Séries & Turmas (A–H)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setEntryMode('students')}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 ${
                      entryMode === 'students'
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>Alunos & PDF</span>
                  </button>
                </>
              )}
            </div>

            {entryMode === 'rollcall' && (
              <>
                <button
                  onClick={handleMarkAllPresent}
                  disabled={classStudents.length === 0}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg transition-colors flex items-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Resetar Todos Presentes</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveAttendance(false)}
                  disabled={!currentClass || classStudents.length === 0 || savingAttendance}
                  className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg transition-colors flex items-center gap-1.5 shadow-sm"
                >
                  {savingAttendance ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  <span>{savingAttendance ? 'Salvando...' : 'Salvar Chamada'}</span>
                </button>
              </>
            )}
          </div>
        </div>

        {(entryMode === 'rollcall' || entryMode === 'qr') && (
        <>
        {/* Selection Bar: Turma, Data e Modalidade */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Turma / Série</label>
            <select
              value={effectiveClassId}
              onChange={(e) => {
                setSelectedClassId(e.target.value);
                setHasUnsavedEdits(false);
              }}
              className="w-full text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            >
              {classrooms.length === 0 ? (
                <option value="">Nenhuma turma cadastrada</option>
              ) : (
                classrooms.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.shift} — {c.mode === 'daily' ? 'Diária' : 'Por Tempos'})
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Data da Aula</label>
            <div className="relative">
              <input
                type="date"
                value={attendanceDate}
                onChange={(e) => {
                  setAttendanceDate(e.target.value);
                  setHasUnsavedEdits(false);
                }}
                className="w-full text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          </div>

          {currentClass?.mode === 'period' ? (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Período / Tempo</label>
                <select
                  value={selectedPeriod}
                  onChange={(e) => {
                    setSelectedPeriod(Number(e.target.value));
                    setHasUnsavedEdits(false);
                  }}
                  className="w-full text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  <option value={1}>1º Tempo (07:30 - 08:20)</option>
                  <option value={2}>2º Tempo (08:20 - 09:10)</option>
                  <option value={3}>3º Tempo (09:30 - 10:20)</option>
                  <option value={4}>4º Tempo (10:20 - 11:10)</option>
                  <option value={5}>5º Tempo (11:10 - 12:00)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Componente Curricular</label>
                <select
                  value={subjectName}
                  onChange={(e) => setSubjectName(e.target.value)}
                  className="w-full text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  <option value="Língua Portuguesa">Língua Portuguesa</option>
                  <option value="Matemática">Matemática</option>
                  <option value="História">História</option>
                  <option value="Geografia">Geografia</option>
                  <option value="Biologia">Biologia</option>
                  <option value="Física">Física</option>
                  <option value="Química">Química</option>
                  <option value="Inglês">Língua Inglesa</option>
                </select>
              </div>
            </>
          ) : (
            <div className="col-span-2 flex items-center pt-5 text-xs text-slate-500">
              <span className="font-medium text-slate-700">Modalidade Diária:</span> Frequência única do dia (Ensino Fundamental). Professor Regente: {currentClass?.leadTeacher || '—'}.
            </div>
          )}
        </div>

        {/* School Calendar Date Evaluation Strip */}
        <div
          className={`rounded-lg px-3.5 py-2.5 border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
            dateEvaluation.isSchoolDay
              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
              : 'bg-amber-50 border-amber-200 text-amber-950'
          }`}
        >
          <div className="flex items-center gap-2">
            <CalendarDays
              className={`w-4 h-4 shrink-0 ${
                dateEvaluation.isSchoolDay ? 'text-emerald-600' : 'text-amber-600'
              }`}
            />
            <span>
              <strong className="font-semibold">Calendário Escolar:</strong> {dateEvaluation.reason}
            </span>
          </div>

          {!dateEvaluation.isSchoolDay && !dateEvaluation.isHoliday && (
            <label className="inline-flex items-center gap-2 font-semibold text-amber-900 cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={allowNonSchoolDay}
                onChange={(e) => setAllowNonSchoolDay(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-amber-400 text-amber-700 focus:ring-amber-600"
              />
              <span>Registrar como reposição / dia letivo extra</span>
            </label>
          )}
        </div>

        {/* Live Metrics Row */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-3 border-t border-slate-100">
          <div className="bg-slate-50 rounded-lg p-2.5 text-center">
            <span className="block text-xs text-slate-500">Total Alunos</span>
            <span className="text-base font-bold font-mono text-slate-800">{total}</span>
          </div>
          <div className="bg-emerald-50/70 border border-emerald-100 rounded-lg p-2.5 text-center">
            <span className="block text-xs text-emerald-700">Presentes</span>
            <span className="text-base font-bold font-mono text-emerald-800">{presentCount}</span>
          </div>
          <div className="bg-rose-50/70 border border-rose-100 rounded-lg p-2.5 text-center">
            <span className="block text-xs text-rose-700">Ausentes</span>
            <span className="text-base font-bold font-mono text-rose-800">{absentCount}</span>
          </div>
          <div className="bg-amber-50/70 border border-amber-100 rounded-lg p-2.5 text-center">
            <span className="block text-xs text-amber-700">Justificados</span>
            <span className="text-base font-bold font-mono text-amber-800">{justifiedCount}</span>
          </div>
          <div className="col-span-2 sm:col-span-1 bg-slate-900 text-white rounded-lg p-2.5 text-center">
            <span className="block text-xs text-slate-300">Frequência Aula</span>
            <span className="text-base font-bold font-mono text-emerald-400">{liveAttendanceRate}%</span>
          </div>
        </div>
        </>
        )}
      </div>

      {/* Conditional View: Admin Roster Setup OR QR Code Scanner OR Manual Student Roll Call */}
      {(entryMode === 'classes' || entryMode === 'students') && isAdmin ? (
        <QuickAttendanceAdminSetup
          mode={entryMode}
          classrooms={classrooms}
          students={students}
          userSession={userSession}
          onSwitchMode={setEntryMode}
          onClassCreatedAndSelect={(classId) => setSelectedClassId(classId)}
        />
      ) : entryMode === 'qr' && currentClass ? (
        <ClassroomQrAttendance
          currentClass={currentClass}
          classStudents={classStudents}
          attendanceDate={attendanceDate}
          selectedPeriod={currentClass.mode === 'period' ? selectedPeriod : undefined}
          subjectName={currentClass.mode === 'period' ? subjectName : undefined}
          userSession={userSession}
          onSyncStudentsPresent={handleSyncStudentsPresent}
        />
      ) : entryMode === 'qr' && !currentClass ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
          Nenhuma turma cadastrada para gerar sessão de QR Code.
        </div>
      ) : (
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Users className="w-4 h-4 text-slate-500" />
            <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
              Lista de Chamada — {currentClass?.name || 'Sem turma'} ({classStudents.length} matriculados)
            </h3>
            {sessionHasSavedLogs && !hasUnsavedEdits && (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-100 border border-emerald-200 px-2 py-0.5 rounded-md">
                <CheckCircle2 className="w-3 h-3" />
                <span>Chamada salva{savedByLabel ? ` · ${savedByLabel}` : ''}</span>
              </span>
            )}
            {hasUnsavedEdits && (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 bg-amber-100 border border-amber-200 px-2 py-0.5 rounded-md">
                Alterações não salvas — clique em Salvar Chamada
              </span>
            )}
          </div>
          <span className="text-xs text-slate-500">
            Dica: Clique no botão correspondente para alternar o status do estudante
          </span>
        </div>

        <div className="divide-y divide-slate-100">
          {!currentClass ? (
            <div className="p-8 text-center space-y-3">
              <p className="text-sm font-semibold text-slate-700">
                {isAdmin
                  ? 'Nenhuma turma cadastrada nesta escola ainda.'
                  : 'Aguardando o Administrador cadastrar as séries e turmas desta escola.'}
              </p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                {isAdmin
                  ? 'Cadastre as séries (Ensino Fundamental I, II ou Médio) com suas salas (A–H) ou importe a lista de alunos por PDF.'
                  : 'Assim que o administrador cadastrar as séries, turmas e alunos, tudo aparecerá automaticamente aqui para chamada.'}
              </p>
              {isAdmin && (
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setEntryMode('classes')}
                    className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg inline-flex items-center gap-1.5"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>Cadastrar Séries & Turmas (A–H)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setEntryMode('students')}
                    className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg inline-flex items-center gap-1.5"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>Anexar PDF / Cadastrar Alunos</span>
                  </button>
                </div>
              )}
            </div>
          ) : classStudents.length === 0 ? (
            <div className="p-8 text-center space-y-3">
              <p className="text-sm font-semibold text-slate-700">
                A turma {currentClass.name} ainda não possui alunos matriculados.
              </p>
              {isAdmin ? (
                <button
                  type="button"
                  onClick={() => setEntryMode('students')}
                  className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg inline-flex items-center gap-1.5"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Cadastrar Alunos ou Importar PDF</span>
                </button>
              ) : (
                <p className="text-xs text-slate-500">
                  Solicite ao Administrador o cadastro ou importação por PDF dos alunos desta turma.
                </p>
              )}
            </div>
          ) : (
          classStudents.map((student, idx) => {
            const status = rollCall[student.id] || 'present';
            const just = justificationRecords[student.id];

            // Semáforo visual pill color
            const alertColor =
              student.alertLevel === 'red'
                ? 'bg-rose-500'
                : student.alertLevel === 'orange'
                ? 'bg-amber-500'
                : student.alertLevel === 'yellow'
                ? 'bg-yellow-400'
                : 'bg-emerald-500';

            return (
              <div
                key={student.id}
                className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                  status === 'absent'
                    ? 'bg-rose-50/40'
                    : status === 'justified'
                    ? 'bg-amber-50/40'
                    : 'hover:bg-slate-50/50'
                }`}
              >
                {/* Student Info */}
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-6 text-xs font-mono text-slate-400 shrink-0 text-right">
                    {String(idx + 1).padStart(2, '0')}
                  </span>

                  {/* Semáforo dot indicator */}
                  <div
                    className={`w-2.5 h-2.5 rounded-full ${alertColor} shrink-0`}
                    title={`Nível de Alerta: ${student.alertLevel.toUpperCase()}`}
                  />

                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-semibold text-slate-900 truncate">{student.name}</p>
                      {student.consecutiveAbsences >= 3 && (
                        <span className="text-[11px] font-medium text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">
                          {student.consecutiveAbsences} faltas seguidas
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 text-xs text-slate-500 mt-0.5">
                      <span>RA: {student.ra}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">Freq: {student.attendanceRate}%</span>
                      {just && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-700 font-medium truncate">
                            Justificado: {just.reason}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* Status Toggle Buttons (Touch-Optimized) */}
                <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                  <button
                    onClick={() => handleToggleStatus(student.id, 'present')}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all flex items-center gap-1 ${
                      status === 'present'
                        ? 'bg-emerald-600 text-white shadow-sm ring-1 ring-emerald-600'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Presente</span>
                  </button>

                  <button
                    onClick={() => handleToggleStatus(student.id, 'absent')}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all flex items-center gap-1 ${
                      status === 'absent'
                        ? 'bg-rose-600 text-white shadow-sm ring-1 ring-rose-600'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Ausente</span>
                  </button>

                  <button
                    onClick={() => handleToggleStatus(student.id, 'justified')}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all flex items-center gap-1 ${
                      status === 'justified'
                        ? 'bg-amber-600 text-white shadow-sm ring-1 ring-amber-600'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    <FilePlus className="w-3.5 h-3.5" />
                    <span>Justificar</span>
                  </button>

                  <button
                    onClick={() => handleToggleStatus(student.id, 'late')}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-lg transition-all flex items-center gap-1 ${
                      status === 'late'
                        ? 'bg-blue-600 text-white shadow-sm ring-1 ring-blue-600'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                    title="Atraso tolerado (< 15 min)"
                  >
                    <Clock className="w-3.5 h-3.5" />
                    <span className="hidden md:inline">Atraso</span>
                  </button>
                </div>
              </div>
            );
          })
          )}
        </div>
      </div>
      )}

      {/* Justification Modal with Anexo */}
      {justifyingStudent && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-base font-bold text-slate-900">Registrar Falta Justificada</h3>
                <p className="text-xs text-slate-500">Aluno: {justifyingStudent.name}</p>
              </div>
              <button
                onClick={() => setJustifyingStudent(null)}
                className="text-slate-400 hover:text-slate-600 p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Motivo Legal da Ausência</label>
                <select
                  value={justificationReason}
                  onChange={(e) => setJustificationReason(e.target.value)}
                  className="w-full text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-800"
                >
                  <option value="Atestado Médico / Consulta">Atestado Médico / Consulta de Saúde</option>
                  <option value="Declaração de Acompanhamento Familiar">Acompanhamento de Familiar / Cuidados</option>
                  <option value="Problema no Transporte Escolar / Chuvas">Problema no Transporte Escolar / Intempéries</option>
                  <option value="Convocação Judicial / Documentação">Convocação Legal / Documentos Oficiais</option>
                  <option value="Luto / Motivo de Força Maior">Luto / Força Maior</option>
                  <option value="Outro Motivo Justificado">Outro Motivo Justificado com a Coordenação</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Observações do Docente / Secretaria</label>
                <textarea
                  rows={3}
                  value={justificationNotes}
                  onChange={(e) => setJustificationNotes(e.target.value)}
                  placeholder="Ex: Atestado entregue pela mãe, CID-10 J06, repouso de 2 dias..."
                  className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                onClick={() => setJustifyingStudent(null)}
                className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-800"
              >
                Cancelar
              </button>
              <button
                onClick={handleSaveJustification}
                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg shadow-sm"
              >
                Confirmar Justificativa
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
