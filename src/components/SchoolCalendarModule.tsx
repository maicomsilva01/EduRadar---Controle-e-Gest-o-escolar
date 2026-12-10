import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  CalendarDays,
  CalendarPlus,
  CalendarX2,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CloudCheck,
  Eraser,
  FileText,
  FileUp,
  Grid,
  LayoutGrid,
  Loader2,
  MousePointerClick,
  Paintbrush,
  Plus,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  ImportedCalendarEvent,
  ImportedCalendarEventCategory,
  ImportedCalendarPdfResult,
  OperatorAccount,
  SchoolCalendarConfig,
  SchoolHoliday,
  SchoolHolidayType,
  SchoolSemester,
  UserSessionProfile,
} from '../types';
import {
  StorageService,
  getDefaultBrazilianHolidays,
  subscribeToStore,
} from '../services/storageService';
import { AuthRbacService } from '../services/authRbacService';
import { SchoolRosterSyncService } from '../services/schoolRosterSyncService';
import { SchoolCalendarRemindersPanel } from './SchoolCalendarRemindersPanel';

interface SchoolCalendarModuleProps {
  adminSession: UserSessionProfile;
  operators?: OperatorAccount[];
  onNotify?: (msg: string) => void;
  onNavigateToAlerts?: () => void;
  onNavigateToReports?: () => void;
  onOpenEmailWindows?: () => void;
}

type VisualBrushMode = 'inspect' | 'paint_school' | 'paint_holiday';
type CalendarViewMode = 'month' | 'year';

const WEEKDAY_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const MONTH_SHORT_PT = [
  'Jan',
  'Fev',
  'Mar',
  'Abr',
  'Mai',
  'Jun',
  'Jul',
  'Ago',
  'Set',
  'Out',
  'Nov',
  'Dez',
];
const MONTH_NAMES_PT = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

const HOLIDAY_TYPE_LABELS: Record<SchoolHolidayType, string> = {
  national: 'Feriado Nacional',
  state: 'Feriado Estadual',
  municipal: 'Feriado Municipal',
  recess: 'Recesso / Férias Escolares',
  pedagogical: 'Conselho / Planejamento Pedagógico',
};

const HOLIDAY_SHORT_BADGE: Record<SchoolHolidayType, string> = {
  national: 'Feriado',
  state: 'Feriado',
  municipal: 'Feriado',
  recess: 'Recesso',
  pedagogical: 'Conselho',
};

const PDF_EVENT_CATEGORY_META: Record<
  ImportedCalendarEventCategory,
  { label: string; badgeClass: string }
> = {
  letivo: {
    label: 'Período Letivo',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  feriado: {
    label: 'Feriado',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
  },
  recesso: {
    label: 'Recesso / Férias',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
  },
  pedagogico: {
    label: 'Pedagógico',
    badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  },
  avaliacao: {
    label: 'Avaliações / Provas',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
  },
  conselho: {
    label: 'Conselho de Classe',
    badgeClass: 'bg-purple-50 text-purple-800 border-purple-200',
  },
  reposicao: {
    label: 'Sábado Letivo / Reposição',
    badgeClass: 'bg-amber-50 text-amber-900 border-amber-300',
  },
  evento: {
    label: 'Evento Escolar',
    badgeClass: 'bg-slate-100 text-slate-800 border-slate-200',
  },
};

type PdfAgendaFilterTab =
  | 'all'
  | 'feriado_recesso'
  | 'reposicao'
  | 'pedagogico_conselho'
  | 'avaliacao'
  | 'letivo_evento';

function formatDatePtBr(ymd: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd || '—';
  const [y, m, d] = ymd.split('-');
  return `${d}/${m}/${y}`;
}

function buildMonthCells(year: number, monthIdx0: number): ({ day: number; dateStr: string } | null)[] {
  const firstDay = new Date(year, monthIdx0, 1, 12, 0, 0, 0);
  const startWeekday = firstDay.getDay();
  const daysInMonth = new Date(year, monthIdx0 + 1, 0, 12, 0, 0, 0).getDate();
  const cells: ({ day: number; dateStr: string } | null)[] = [];
  for (let i = 0; i < startWeekday; i += 1) {
    cells.push(null);
  }
  for (let d = 1; d <= daysInMonth; d += 1) {
    const dateStr = `${year}-${String(monthIdx0 + 1).padStart(2, '0')}-${String(d).padStart(
      2,
      '0'
    )}`;
    cells.push({ day: d, dateStr });
  }
  return cells;
}

export const SchoolCalendarModule: React.FC<SchoolCalendarModuleProps> = ({
  adminSession,
  operators = [],
  onNotify,
  onNavigateToAlerts,
  onNavigateToReports,
  onOpenEmailWindows,
}) => {
  const [calendar, setCalendar] = useState<SchoolCalendarConfig>(() => {
    const current = StorageService.getSchoolCalendar();
    return {
      ...current,
      schoolId: adminSession.schoolId || current.schoolId || '',
    };
  });
  const calendarRef = useRef<SchoolCalendarConfig>(calendar);
  calendarRef.current = calendar;

  const [storeVersion, setStoreVersion] = useState<number>(0);
  const [autoSyncRealtime, setAutoSyncRealtime] = useState<boolean>(true);
  const [syncState, setSyncState] = useState<'idle' | 'pending' | 'saving' | 'synced'>('synced');
  const [saving, setSaving] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Visual Calendar Controls
  const [viewMode, setViewMode] = useState<CalendarViewMode>('month');
  const [brushMode, setBrushMode] = useState<VisualBrushMode>('paint_holiday');
  const [previewMonth, setPreviewMonth] = useState<number>(() => new Date().getMonth());
  const [selectedDayActionDate, setSelectedDayActionDate] = useState<string | null>(null);
  const [quickHolidayName, setQuickHolidayName] = useState<string>('Recesso / Dia Não Letivo');
  const [quickHolidayType, setQuickHolidayType] = useState<SchoolHolidayType>('recess');

  // Drag-to-paint tracking
  const isPaintingRef = useRef<boolean>(false);
  const paintedDatesInStrokeRef = useRef<Set<string>>(new Set());
  const syncTimerRef = useRef<number | null>(null);
  const isApplyingLocalRef = useRef<boolean>(false);

  // Holiday & Extra Day manual forms
  const [holidayDate, setHolidayDate] = useState<string>('');
  const [holidayName, setHolidayName] = useState<string>('');
  const [holidayType, setHolidayType] = useState<SchoolHolidayType>('municipal');
  const [extraDayInput, setExtraDayInput] = useState<string>('');

  // AI PDF Calendar Migration State
  const pdfStorageKey = useMemo(
    () => `eduradar_calendar_pdf_import_v1_${adminSession.schoolId || 'default'}`,
    [adminSession.schoolId]
  );
  const [pdfImportResult, setPdfImportResult] = useState<ImportedCalendarPdfResult | null>(() => {
    try {
      const saved = localStorage.getItem(
        `eduradar_calendar_pdf_import_v1_${adminSession.schoolId || 'default'}`
      );
      return saved ? (JSON.parse(saved) as ImportedCalendarPdfResult) : null;
    } catch {
      return null;
    }
  });
  const [pdfUploading, setPdfUploading] = useState<boolean>(false);
  const [pdfDragging, setPdfDragging] = useState<boolean>(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfPanelExpanded, setPdfPanelExpanded] = useState<boolean>(true);
  const [pdfAgendaFilter, setPdfAgendaFilter] = useState<PdfAgendaFilterTab>('all');
  const [pdfMonthFilter, setPdfMonthFilter] = useState<number>(0); // 0 = all months
  const [pdfSearchQuery, setPdfSearchQuery] = useState<string>('');
  const pdfFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(pdfStorageKey);
      setPdfImportResult(saved ? (JSON.parse(saved) as ImportedCalendarPdfResult) : null);
    } catch {
      setPdfImportResult(null);
    }
  }, [pdfStorageKey]);

  // Keep reactive to external remote calendar or student updates
  useEffect(() => {
    const unsub = subscribeToStore(() => {
      setStoreVersion((v) => v + 1);
      if (!isApplyingLocalRef.current) {
        const storedCal = StorageService.getSchoolCalendar();
        const merged = {
          ...storedCal,
          schoolId: adminSession.schoolId || storedCal.schoolId || '',
        };
        if (JSON.stringify(calendarRef.current) !== JSON.stringify(merged)) {
          calendarRef.current = merged;
          setCalendar(merged);
        }
      }
    });
    return () => unsub();
  }, [adminSession.schoolId]);

  useEffect(() => {
    const stopPainting = () => {
      isPaintingRef.current = false;
      paintedDatesInStrokeRef.current.clear();
    };
    window.addEventListener('mouseup', stopPainting);
    return () => {
      window.removeEventListener('mouseup', stopPainting);
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
      }
    };
  }, []);

  const summary = useMemo(
    () => StorageService.computeCalendarSummary(calendar),
    [calendar]
  );

  const monthBreakdown = useMemo(
    () => StorageService.getMonthSchoolDaysBreakdown(calendar.academicYear, previewMonth, calendar),
    [calendar, previewMonth]
  );

  const logImpact = useMemo(
    () => StorageService.getAttendanceLogsCalendarImpact(calendar),
    [calendar, storeVersion]
  );

  const liveMetrics = useMemo(() => {
    const students = StorageService.getStudents();
    const thresholds = StorageService.getAttendanceThresholds();
    const total = students.length;
    const avg =
      total > 0
        ? Number((students.reduce((acc, s) => acc + s.attendanceRate, 0) / total).toFixed(1))
        : 0;
    const redCount = students.filter((s) => s.alertLevel === 'red').length;
    const orangeCount = students.filter((s) => s.alertLevel === 'orange').length;
    const yellowCount = students.filter((s) => s.alertLevel === 'yellow').length;
    return {
      totalStudents: total,
      averageAttendance: avg,
      redCount,
      orangeCount,
      yellowCount,
      minAttendanceRate: thresholds.minAttendanceRate,
    };
  }, [calendar, storeVersion]);

  // Persist to Firestore + sync recalculated stats across school users
  const commitToCloud = useCallback(
    async (calToSave: SchoolCalendarConfig, showToastBanner = false) => {
      const schoolId = adminSession.schoolId || calToSave.schoolId;
      for (const sem of calToSave.semesters) {
        if (!sem.name.trim() || !sem.startDate || !sem.endDate || sem.startDate > sem.endDate) {
          setErrorMsg(`Verifique as datas de início e fim de "${sem.name || 'Semestre'}".`);
          setSyncState('idle');
          return;
        }
      }

      setSyncState('saving');
      setSaving(true);
      setErrorMsg(null);
      try {
        const payload: SchoolCalendarConfig = {
          ...calToSave,
          schoolId: schoolId || '',
          updatedByEmail: adminSession.email,
        };
        const localResult = StorageService.saveSchoolCalendar(payload);
        if (schoolId && schoolId !== 'legacy-lock') {
          await AuthRbacService.saveSchoolCalendar(adminSession, localResult.calendar);
          if (StorageService.isRosterCustomized()) {
            await SchoolRosterSyncService.syncAttendanceStats(
              schoolId,
              StorageService.getStudents(),
              StorageService.getClassrooms()
            );
          }
        }
        setSyncState('synced');
        if (showToastBanner) {
          const msg = `Calendário ${localResult.summary.academicYear} sincronizado (${localResult.summary.totalSchoolDays} dias letivos · frequência média: ${localResult.averageAttendance}% · ${localResult.criticalCount} alerta(s) crítico(s)).`;
          setSuccessMsg(msg);
          onNotify?.(msg);
        }
      } catch (err: unknown) {
        setSyncState('idle');
        setErrorMsg(err instanceof Error ? err.message : 'Erro ao sincronizar calendário escolar.');
      } finally {
        setSaving(false);
      }
    },
    [adminSession, onNotify]
  );

  // Unified updater: immediately recalculates StorageService in real time and schedules debounced Firestore sync
  const updateCalendar = useCallback(
    (updater: (prev: SchoolCalendarConfig) => SchoolCalendarConfig) => {
      setErrorMsg(null);
      const next = updater(calendarRef.current);
      calendarRef.current = next;
      setCalendar(next);

      isApplyingLocalRef.current = true;
      try {
        StorageService.saveSchoolCalendar({
          ...next,
          schoolId: adminSession.schoolId || next.schoolId || '',
          updatedByEmail: adminSession.email,
        });
      } finally {
        isApplyingLocalRef.current = false;
      }

      if (autoSyncRealtime) {
        setSyncState('pending');
        if (syncTimerRef.current !== null) {
          window.clearTimeout(syncTimerRef.current);
        }
        syncTimerRef.current = window.setTimeout(() => {
          void commitToCloud(next, false);
        }, 750);
      } else {
        setSyncState('idle');
      }
    },
    [adminSession.email, adminSession.schoolId, autoSyncRealtime, commitToCloud]
  );

  // Helper to mark a specific YYYY-MM-DD date as Dia Letivo or Feriado/Recesso
  const applyBrushToDate = useCallback(
    (dateStr: string, mode: VisualBrushMode, isToggleClick = false) => {
      if (mode === 'inspect') {
        setSelectedDayActionDate((prev) => (prev === dateStr ? null : dateStr));
        return;
      }

      updateCalendar((prev) => {
        const ev = StorageService.evaluateCalendarDate(dateStr, prev);
        const parsed = new Date(`${dateStr}T12:00:00`);
        const dow = Number.isNaN(parsed.getTime()) ? -1 : parsed.getDay();
        const inRegularWeekday = prev.weeklySchoolDays.includes(dow);
        const inSemester = prev.semesters.some(
          (s) => s.startDate && s.endDate && dateStr >= s.startDate && dateStr <= s.endDate
        );

        if (mode === 'paint_school') {
          // Clicking an extra school day on a single click toggles it back off if it was already marked extra
          if (isToggleClick && ev.isExtraSchoolDay && !ev.isHoliday) {
            return {
              ...prev,
              extraSchoolDays: prev.extraSchoolDays.filter((d) => d !== dateStr),
            };
          }
          const nextHolidays = prev.holidays.filter((h) => h.date !== dateStr);
          const needsExtraFlag = !(inSemester && inRegularWeekday);
          const nextExtra = needsExtraFlag
            ? Array.from(new Set([...prev.extraSchoolDays, dateStr])).sort()
            : prev.extraSchoolDays;
          return {
            ...prev,
            holidays: nextHolidays,
            extraSchoolDays: nextExtra,
          };
        }

        // mode === 'paint_holiday'
        if (isToggleClick && ev.isHoliday) {
          return {
            ...prev,
            holidays: prev.holidays.filter((h) => h.date !== dateStr),
          };
        }

        const label = quickHolidayName.trim() || HOLIDAY_TYPE_LABELS[quickHolidayType] || 'Dia Não Letivo';
        const newHol: SchoolHoliday = {
          id: `hol-${dateStr}-${Date.now().toString(36)}`,
          date: dateStr,
          name: label.slice(0, 100),
          type: quickHolidayType,
        };
        return {
          ...prev,
          extraSchoolDays: prev.extraSchoolDays.filter((d) => d !== dateStr),
          holidays: [...prev.holidays.filter((h) => h.date !== dateStr), newHol].sort((a, b) =>
            a.date.localeCompare(b.date)
          ),
        };
      });
      setSelectedDayActionDate(dateStr);
    },
    [quickHolidayName, quickHolidayType, updateCalendar]
  );

  const handleCellMouseDown = (dateStr: string) => {
    if (brushMode === 'inspect') {
      applyBrushToDate(dateStr, 'inspect', true);
      return;
    }
    isPaintingRef.current = true;
    paintedDatesInStrokeRef.current = new Set([dateStr]);
    applyBrushToDate(dateStr, brushMode, true);
  };

  const handleCellMouseEnter = (dateStr: string) => {
    if (!isPaintingRef.current || brushMode === 'inspect') return;
    if (paintedDatesInStrokeRef.current.has(dateStr)) return;
    paintedDatesInStrokeRef.current.add(dateStr);
    applyBrushToDate(dateStr, brushMode, false);
  };

  const handleYearChange = (newYear: number) => {
    updateCalendar((prev) => ({
      ...prev,
      academicYear: newYear,
    }));
  };

  const handleLoadNationalHolidays = () => {
    const presets = getDefaultBrazilianHolidays(calendar.academicYear);
    updateCalendar((prev) => {
      const existingByDate = new Set(prev.holidays.map((h) => h.date));
      const merged = [...prev.holidays];
      presets.forEach((p) => {
        if (!existingByDate.has(p.date)) {
          merged.push(p);
        }
      });
      merged.sort((a, b) => a.date.localeCompare(b.date));
      return {
        ...prev,
        holidays: merged,
      };
    });
    setSuccessMsg(
      `Feriados nacionais de ${calendar.academicYear} aplicados e frequência recalculada em tempo real.`
    );
  };

  const handleAddSemester = () => {
    if (calendar.semesters.length >= 6) {
      setErrorMsg('Máximo de 6 períodos/semestres letivos permitido.');
      return;
    }
    const idx = calendar.semesters.length + 1;
    const yr = calendar.academicYear;
    const newSem: SchoolSemester = {
      id: `sem-${Date.now().toString(36)}`,
      name: `${idx}º Período Letivo`,
      startDate: `${yr}-08-01`,
      endDate: `${yr}-12-15`,
    };
    updateCalendar((prev) => ({
      ...prev,
      semesters: [...prev.semesters, newSem],
    }));
  };

  const handleUpdateSemester = (
    id: string,
    field: 'name' | 'startDate' | 'endDate',
    value: string
  ) => {
    updateCalendar((prev) => ({
      ...prev,
      semesters: prev.semesters.map((s) => (s.id === id ? { ...s, [field]: value } : s)),
    }));
  };

  const handleRemoveSemester = (id: string) => {
    if (calendar.semesters.length <= 1) {
      setErrorMsg('Mantenha pelo menos 1 período/semestre letivo cadastrado.');
      return;
    }
    updateCalendar((prev) => ({
      ...prev,
      semesters: prev.semesters.filter((s) => s.id !== id),
    }));
  };

  const handleToggleWeeklyDay = (dow: number) => {
    updateCalendar((prev) => {
      const exists = prev.weeklySchoolDays.includes(dow);
      if (exists && prev.weeklySchoolDays.length <= 1) {
        setErrorMsg('Selecione pelo menos 1 dia da semana como dia letivo.');
        return prev;
      }
      const next = exists
        ? prev.weeklySchoolDays.filter((d) => d !== dow)
        : [...prev.weeklySchoolDays, dow].sort((a, b) => a - b);
      return {
        ...prev,
        weeklySchoolDays: next,
      };
    });
  };

  const handleAddExtraDay = (dateStr: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      setErrorMsg('Informe uma data válida para o dia letivo extra.');
      return;
    }
    updateCalendar((prev) => {
      if (prev.extraSchoolDays.includes(dateStr)) return prev;
      return {
        ...prev,
        extraSchoolDays: [...prev.extraSchoolDays, dateStr].sort(),
        holidays: prev.holidays.filter((h) => h.date !== dateStr),
      };
    });
    setExtraDayInput('');
  };

  const handleRemoveExtraDay = (dateStr: string) => {
    updateCalendar((prev) => ({
      ...prev,
      extraSchoolDays: prev.extraSchoolDays.filter((d) => d !== dateStr),
    }));
  };

  const handleAddHoliday = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(holidayDate)) {
      setErrorMsg('Informe a data do feriado ou recesso.');
      return;
    }
    if (holidayName.trim().length < 2) {
      setErrorMsg('Informe o nome/descrição do feriado ou dia não letivo.');
      return;
    }
    const newHol: SchoolHoliday = {
      id: `hol-${Date.now().toString(36)}`,
      date: holidayDate,
      name: holidayName.trim().slice(0, 100),
      type: holidayType,
    };
    updateCalendar((prev) => ({
      ...prev,
      extraSchoolDays: prev.extraSchoolDays.filter((d) => d !== holidayDate),
      holidays: [...prev.holidays.filter((h) => h.date !== holidayDate), newHol].sort((a, b) =>
        a.date.localeCompare(b.date)
      ),
    }));
    setHolidayDate('');
    setHolidayName('');
  };

  const handleRemoveHoliday = (dateStr: string) => {
    updateCalendar((prev) => ({
      ...prev,
      holidays: prev.holidays.filter((h) => h.date !== dateStr),
    }));
  };

  const monthGridCells = useMemo(
    () => buildMonthCells(calendar.academicYear, previewMonth),
    [calendar.academicYear, previewMonth]
  );

  const selectedDayEval = useMemo(
    () =>
      selectedDayActionDate
        ? StorageService.evaluateCalendarDate(selectedDayActionDate, calendar)
        : null,
    [selectedDayActionDate, calendar]
  );

  const handleManualSyncNow = () => {
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
    void commitToCloud(calendar, true);
  };

  const persistPdfImportResult = useCallback(
    (next: ImportedCalendarPdfResult | null) => {
      setPdfImportResult(next);
      try {
        if (next) {
          localStorage.setItem(pdfStorageKey, JSON.stringify(next));
        } else {
          localStorage.removeItem(pdfStorageKey);
        }
      } catch {
        // Ignore storage quota errors
      }
    },
    [pdfStorageKey]
  );

  const handleCalendarPdfSelected = async (file: File | null | undefined) => {
    if (!file) return;
    const isPdf =
      file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      setPdfError('Selecione um arquivo válido no formato PDF (.pdf).');
      return;
    }
    if (file.size > 14 * 1024 * 1024) {
      setPdfError('O arquivo PDF do calendário deve ter no máximo 14 MB.');
      return;
    }

    setPdfUploading(true);
    setPdfError(null);
    setErrorMsg(null);
    setPdfPanelExpanded(true);

    try {
      const base64DataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Falha ao ler o arquivo PDF no navegador.'));
        reader.readAsDataURL(file);
      });

      const response = await fetch('/api/calendar/import-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pdfBase64: base64DataUrl,
          fileName: file.name,
          targetAcademicYear: calendarRef.current.academicYear,
        }),
      });

      const data = (await response.json().catch(() => ({}))) as ImportedCalendarPdfResult & {
        error?: string;
      };

      if (!response.ok) {
        throw new Error(
          data.error || 'Não foi possível processar o calendário escolar neste PDF.'
        );
      }

      persistPdfImportResult(data);
      setPdfAgendaFilter('all');
      setPdfMonthFilter(0);
      setPdfSearchQuery('');
      setSuccessMsg(
        `Calendário "${data.fileName}" analisado e organizado pela IA (${data.organizedEvents.length} evento(s), ${data.holidays.length} data(s) não letiva(s) e ${data.extraSchoolDays.length} reposição(ões)). Revise e aplique abaixo.`
      );
    } catch (err) {
      setPdfError(
        err instanceof Error
          ? err.message
          : 'Erro ao interpretar o PDF do calendário escolar.'
      );
    } finally {
      setPdfUploading(false);
      if (pdfFileInputRef.current) {
        pdfFileInputRef.current.value = '';
      }
    }
  };

  const handleApplyPdfCalendar = (mode: 'replace' | 'merge') => {
    if (!pdfImportResult) return;

    let appliedCalendar: SchoolCalendarConfig | null = null;
    updateCalendar((prev) => {
      if (mode === 'replace') {
        appliedCalendar = {
          ...prev,
          academicYear: pdfImportResult.academicYear,
          semesters:
            pdfImportResult.semesters.length > 0
              ? pdfImportResult.semesters.slice(0, 6)
              : prev.semesters,
          weeklySchoolDays:
            pdfImportResult.weeklySchoolDays.length > 0
              ? pdfImportResult.weeklySchoolDays
              : prev.weeklySchoolDays,
          holidays: pdfImportResult.holidays.slice(0, 250),
          extraSchoolDays: pdfImportResult.extraSchoolDays.slice(0, 250),
        };
        return appliedCalendar;
      }

      // Merge mode: preserve existing semesters and custom entries while merging PDF dates
      const holidayMap = new Map<string, SchoolHoliday>();
      prev.holidays.forEach((h) => holidayMap.set(h.date, h));
      pdfImportResult.holidays.forEach((h) => {
        if (!holidayMap.has(h.date)) {
          holidayMap.set(h.date, h);
        }
      });
      const mergedHolidays = Array.from(holidayMap.values())
        .sort((a, b) => a.date.localeCompare(b.date))
        .slice(0, 250);
      const mergedHolidayDates = new Set(mergedHolidays.map((h) => h.date));
      const mergedExtras = Array.from(
        new Set([...prev.extraSchoolDays, ...pdfImportResult.extraSchoolDays])
      )
        .filter((d) => !mergedHolidayDates.has(d))
        .sort()
        .slice(0, 250);

      appliedCalendar = {
        ...prev,
        holidays: mergedHolidays,
        extraSchoolDays: mergedExtras,
      };
      return appliedCalendar;
    });

    const firstStart = pdfImportResult.semesters[0]?.startDate;
    if (mode === 'replace' && firstStart && /^\d{4}-\d{2}-\d{2}$/.test(firstStart)) {
      const mIdx = Math.max(0, Math.min(11, Number(firstStart.slice(5, 7)) - 1));
      setPreviewMonth(mIdx);
    }

    if (appliedCalendar) {
      const nextSummary = StorageService.computeCalendarSummary(appliedCalendar);
      const actionMsg =
        mode === 'replace'
          ? `Calendário de ${nextSummary.academicYear} substituído pelo PDF migrado (${nextSummary.totalSchoolDays} dias letivos apurados).`
          : `Datas do PDF mescladas ao calendário ${nextSummary.academicYear} (${nextSummary.totalSchoolDays} dias letivos apurados).`;
      setSuccessMsg(actionMsg);
      onNotify?.(actionMsg);
    }
  };

  const filteredOrganizedEvents = useMemo<ImportedCalendarEvent[]>(() => {
    if (!pdfImportResult) return [];
    const q = pdfSearchQuery.trim().toLowerCase();
    return pdfImportResult.organizedEvents.filter((ev) => {
      if (pdfMonthFilter > 0 && ev.monthNumber !== pdfMonthFilter) {
        return false;
      }
      if (pdfAgendaFilter === 'feriado_recesso') {
        if (ev.category !== 'feriado' && ev.category !== 'recesso') return false;
      } else if (pdfAgendaFilter === 'reposicao') {
        if (ev.category !== 'reposicao') return false;
      } else if (pdfAgendaFilter === 'pedagogico_conselho') {
        if (ev.category !== 'pedagogico' && ev.category !== 'conselho') return false;
      } else if (pdfAgendaFilter === 'avaliacao') {
        if (ev.category !== 'avaliacao') return false;
      } else if (pdfAgendaFilter === 'letivo_evento') {
        if (ev.category !== 'letivo' && ev.category !== 'evento') return false;
      }

      if (q) {
        const hay = `${ev.title} ${ev.description} ${formatDatePtBr(ev.date)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [pdfImportResult, pdfAgendaFilter, pdfMonthFilter, pdfSearchQuery]);

  return (
    <div className="space-y-5">
      {/* Header & Real-Time Impact Summary */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-slate-900">
              <CalendarDays className="w-5 h-5 text-emerald-600 shrink-0" />
              <h3 className="text-base font-bold">
                Calendário Escolar Interativo — Dias Letivos & Feriados
              </h3>
              <span className="text-xs font-medium text-slate-500">
                · {adminSession.schoolName || 'Unidade Escolar'}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Selecione visualmente os dias letivos, reposições e feriados no calendário. As taxas de frequência, relatórios da direção e alertas de evasão são recalculados automaticamente.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <label className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer select-none whitespace-nowrap">
              <input
                type="checkbox"
                checked={autoSyncRealtime}
                onChange={(e) => setAutoSyncRealtime(e.target.checked)}
                className="rounded text-emerald-600 focus:ring-emerald-500"
              />
              <span>Recálculo e envio em tempo real</span>
            </label>

            <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs whitespace-nowrap">
              <span className="text-slate-500 font-medium">Ano:</span>
              <select
                value={calendar.academicYear}
                onChange={(e) => handleYearChange(Number(e.target.value))}
                className="bg-transparent font-mono tabular-nums font-bold text-slate-900 focus:outline-none"
              >
                {[2024, 2025, 2026, 2027, 2028, 2029, 2030].map((yr) => (
                  <option key={yr} value={yr}>
                    {yr}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={handleLoadNationalHolidays}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-600" />
              <span>Feriados Nacionais ({calendar.academicYear})</span>
            </button>

            <button
              type="button"
              onClick={handleManualSyncNow}
              disabled={saving}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors inline-flex items-center gap-1.5 disabled:opacity-60 whitespace-nowrap"
            >
              {saving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>Salvar & Sincronizar Agora</span>
            </button>
          </div>
        </div>

        {/* Feedback Banners */}
        {errorMsg && (
          <div className="bg-rose-50 border border-rose-200 rounded-lg p-3 text-xs text-rose-800 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}
        {successMsg && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-xs text-emerald-900 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{successMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => setSuccessMsg(null)}
              className="text-emerald-700 hover:text-emerald-900 text-[11px] font-semibold"
            >
              Fechar
            </button>
          </div>
        )}

        {/* 4-Column Real-Time Impact Strip (Calendar -> Frequency -> Alerts & Reports) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-4 border-t border-slate-100">
          <div>
            <span className="text-xs font-medium text-slate-500 block">
              Dias Letivos ({calendar.academicYear} / {MONTH_SHORT_PT[previewMonth]})
            </span>
            <div className="flex items-baseline gap-2 mt-1">
              <span className="text-xl font-bold font-mono tabular-nums text-slate-900">
                {summary.totalSchoolDays}d
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                · {monthBreakdown.schoolDays}d em {MONTH_SHORT_PT[previewMonth]}
              </span>
            </div>
            <span
              className={`text-[11px] font-semibold block mt-0.5 ${
                summary.meetsLdb200Days ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              {summary.meetsLdb200Days
                ? 'Conforme LDB (≥ 200 dias letivos)'
                : `Faltam ${200 - summary.totalSchoolDays}d para 200d (LDB)`}
            </span>
          </div>

          <div>
            <span className="text-xs font-medium text-slate-500 block">
              Frequência Média (Tempo Real)
            </span>
            <div className="flex items-baseline gap-2 mt-1">
              <span className="text-xl font-bold font-mono tabular-nums text-slate-900">
                {liveMetrics.averageAttendance}%
              </span>
              <span className="text-[11px] text-slate-500 font-mono tabular-nums">
                · {liveMetrics.totalStudents} aluno(s)
              </span>
            </div>
            {onNavigateToReports ? (
              <button
                type="button"
                onClick={onNavigateToReports}
                className="text-[11px] font-semibold text-emerald-700 hover:underline inline-flex items-center gap-0.5 mt-0.5"
              >
                <span>Ver no Relatório da Direção (PDF)</span>
                <ArrowUpRight className="w-3 h-3" />
              </button>
            ) : (
              <span className="text-[11px] text-slate-500 block mt-0.5">
                Atualizado nos relatórios executivos
              </span>
            )}
          </div>

          <div>
            <span className="text-xs font-medium text-slate-500 block">
              Alertas de Evasão (Semáforo)
            </span>
            <div className="flex items-baseline gap-2 mt-1">
              <span className="text-xl font-bold font-mono tabular-nums text-rose-700">
                {liveMetrics.redCount}
              </span>
              <span className="text-xs text-slate-600 font-mono tabular-nums">
                crítico(s) · {liveMetrics.orangeCount + liveMetrics.yellowCount} atenção
              </span>
            </div>
            {onNavigateToAlerts ? (
              <button
                type="button"
                onClick={onNavigateToAlerts}
                className="text-[11px] font-semibold text-rose-700 hover:underline inline-flex items-center gap-0.5 mt-0.5"
              >
                <span>Abrir Motor de Alertas (&lt;{liveMetrics.minAttendanceRate}% mín.)</span>
                <ArrowUpRight className="w-3 h-3" />
              </button>
            ) : (
              <span className="text-[11px] text-slate-500 block mt-0.5">
                Recalculado para corte de {liveMetrics.minAttendanceRate}%
              </span>
            )}
          </div>

          <div>
            <span className="text-xs font-medium text-slate-500 block">
              Limite LDB & Chamadas Apuradas
            </span>
            <div className="flex items-baseline gap-2 mt-1">
              <span className="text-xl font-bold font-mono tabular-nums text-slate-900">
                {summary.maxAllowedAbsencesLdb}
              </span>
              <span className="text-[11px] text-slate-500">
                faltas máx. (25% LDB)
              </span>
            </div>
            <span className="text-[11px] text-slate-500 block mt-0.5 font-mono tabular-nums">
              {logImpact.totalLogs === 0
                ? `${summary.holidaysCount} feriado(s) · ${summary.extraSchoolDaysCount} extra(s)`
                : `${logImpact.validLogsCount} chamada(s) válidas · ${logImpact.excludedLogsCount} em não-letivos`}
            </span>
          </div>
        </div>
      </div>

      {/* AI-Powered Ready-Made School Calendar PDF Migration */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <FileUp className="w-5 h-5 text-indigo-600 shrink-0" />
              <h4 className="text-sm font-bold text-slate-900">
                Migrar Calendário Escolar Pronto (PDF) com IA
              </h4>
              {pdfImportResult && (
                <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-800 border border-indigo-200">
                  {pdfImportResult.organizedEvents.length} evento(s) organizados
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500">
              Envie o calendário escolar em PDF elaborado pela escola ou rede de ensino. A IA extrai bimestres, feriados, recessos, sábados letivos, conselhos e avaliações e organiza tudo cronologicamente.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <input
              ref={pdfFileInputRef}
              type="file"
              accept="application/pdf,.pdf"
              onChange={(e) => void handleCalendarPdfSelected(e.target.files?.[0])}
              className="hidden"
            />
            <button
              type="button"
              disabled={pdfUploading}
              onClick={() => pdfFileInputRef.current?.click()}
              className="px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors inline-flex items-center gap-1.5 disabled:opacity-60 whitespace-nowrap"
            >
              {pdfUploading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileUp className="w-3.5 h-3.5" />
              )}
              <span>
                {pdfUploading
                  ? 'Organizando PDF com IA...'
                  : pdfImportResult
                    ? 'Importar Outro PDF'
                    : 'Selecionar PDF do Calendário'}
              </span>
            </button>

            {pdfImportResult && (
              <button
                type="button"
                onClick={() => setPdfPanelExpanded((prev) => !prev)}
                className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors inline-flex items-center gap-1 whitespace-nowrap"
              >
                {pdfPanelExpanded ? (
                  <>
                    <ChevronUp className="w-3.5 h-3.5" />
                    <span>Recolher Painel IA</span>
                  </>
                ) : (
                  <>
                    <ChevronDown className="w-3.5 h-3.5" />
                    <span>Expandir Organização IA</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Upload Dropzone when empty or uploading */}
        {(!pdfImportResult || pdfUploading) && (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setPdfDragging(true);
            }}
            onDragLeave={() => setPdfDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setPdfDragging(false);
              void handleCalendarPdfSelected(e.dataTransfer.files?.[0]);
            }}
            onClick={() => !pdfUploading && pdfFileInputRef.current?.click()}
            className={`border-2 border-dashed rounded-xl p-5 text-center transition-colors cursor-pointer ${
              pdfDragging
                ? 'border-indigo-500 bg-indigo-50/70'
                : 'border-slate-200 bg-slate-50/60 hover:border-indigo-300 hover:bg-indigo-50/30'
            }`}
          >
            {pdfUploading ? (
              <div className="flex flex-col items-center gap-2 py-2">
                <Loader2 className="w-6 h-6 text-indigo-600 animate-spin" />
                <p className="text-xs font-semibold text-slate-800">
                  Lendo PDF e organizando datas letivas, feriados e eventos pedagógicos com IA...
                </p>
                <p className="text-[11px] text-slate-500">
                  Isso costuma levar apenas alguns segundos.
                </p>
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row items-center justify-center gap-3 text-xs text-slate-600">
                <FileText className="w-6 h-6 text-indigo-500 shrink-0" />
                <div className="text-center sm:text-left">
                  <span className="font-semibold text-slate-800 block">
                    Arraste e solte o arquivo PDF do calendário escolar aqui ou clique para escolher
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Compatível com calendários de secretarias municipais/estaduais, grades coloridas e listas de eventos (.pdf até 14 MB)
                  </span>
                </div>
              </div>
            )}
          </div>
        )}

        {pdfError && (
          <div className="bg-rose-50 border border-rose-200 rounded-lg p-3 text-xs text-rose-800 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{pdfError}</span>
            </div>
            <button
              type="button"
              onClick={() => setPdfError(null)}
              className="text-rose-700 hover:text-rose-900 p-1"
              title="Fechar aviso"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* AI-Organized Calendar Analysis & Chronological Events Panel */}
        {pdfImportResult && pdfPanelExpanded && (
          <div className="space-y-4 pt-3 border-t border-slate-100">
            {/* Executive Summary + Action Buttons */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="flex flex-col xl:flex-row xl:items-start justify-between gap-3">
                <div className="space-y-1.5 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <Sparkles className="w-4 h-4 text-indigo-600 shrink-0" />
                    <span className="font-bold text-slate-900">
                      Organização Automática — {pdfImportResult.fileName}
                    </span>
                    <span className="font-mono tabular-nums text-[11px] px-2 py-0.5 bg-white border border-slate-200 rounded text-slate-700">
                      Ano Letivo {pdfImportResult.academicYear}
                    </span>
                    {pdfImportResult.schoolNameDetected && (
                      <span className="text-[11px] text-slate-600 font-medium">
                        · {pdfImportResult.schoolNameDetected}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-700 leading-relaxed">
                    {pdfImportResult.overviewSummary}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleApplyPdfCalendar('replace')}
                    className="px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Substituir Calendário Atual</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleApplyPdfCalendar('merge')}
                    className="px-3 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Mesclar Datas ao Atual</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => persistPdfImportResult(null)}
                    className="px-2.5 py-2 text-xs font-medium text-rose-700 hover:bg-rose-50 rounded-lg transition-colors inline-flex items-center gap-1 whitespace-nowrap"
                    title="Descartar leitura deste PDF"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Descartar</span>
                  </button>
                </div>
              </div>

              {/* Extracted Structural Summary Strip */}
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3 pt-2 border-t border-slate-200/80 text-xs">
                <div className="bg-white border border-slate-200 rounded-lg p-2.5">
                  <span className="text-[11px] text-slate-500 block">
                    Períodos / Bimestres
                  </span>
                  <span className="font-bold font-mono tabular-nums text-slate-900 text-sm">
                    {pdfImportResult.semesters.length} período(s)
                  </span>
                </div>
                <div className="bg-white border border-slate-200 rounded-lg p-2.5">
                  <span className="text-[11px] text-slate-500 block">
                    Dias Não Letivos / Recessos
                  </span>
                  <span className="font-bold font-mono tabular-nums text-rose-700 text-sm">
                    {pdfImportResult.holidays.length} data(s)
                  </span>
                </div>
                <div className="bg-white border border-slate-200 rounded-lg p-2.5">
                  <span className="text-[11px] text-slate-500 block">
                    Sábados Letivos / Reposições
                  </span>
                  <span className="font-bold font-mono tabular-nums text-amber-700 text-sm">
                    {pdfImportResult.extraSchoolDays.length} data(s)
                  </span>
                </div>
                <div className="bg-white border border-slate-200 rounded-lg p-2.5">
                  <span className="text-[11px] text-slate-500 block">
                    Semana Regular Detectada
                  </span>
                  <span className="font-bold text-slate-900 text-xs block mt-0.5">
                    {pdfImportResult.weeklySchoolDays
                      .map((d) => WEEKDAY_SHORT[d])
                      .filter(Boolean)
                      .join(', ')}
                  </span>
                </div>
              </div>

              {/* Semesters Detected Chips */}
              {pdfImportResult.semesters.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px]">
                  <span className="font-semibold text-slate-600">Períodos extraídos:</span>
                  {pdfImportResult.semesters.map((sem) => (
                    <span
                      key={sem.id}
                      className="px-2.5 py-1 bg-white border border-slate-200 rounded-md font-medium text-slate-800"
                    >
                      {sem.name}:{' '}
                      <span className="font-mono tabular-nums text-slate-600">
                        {formatDatePtBr(sem.startDate)} – {formatDatePtBr(sem.endDate)}
                      </span>
                    </span>
                  ))}
                </div>
              )}

              {/* AI Warnings if any */}
              {pdfImportResult.warnings.length > 0 && (
                <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-900 space-y-1">
                  <span className="font-semibold block">
                    Pontos de conferência identificados pela IA:
                  </span>
                  <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                    {pdfImportResult.warnings.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            {/* Organized Chronological Agenda Table */}
            <div className="space-y-3">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      ['all', 'Todos os Eventos'],
                      ['feriado_recesso', 'Feriados & Recessos'],
                      ['reposicao', 'Sábados Letivos / Reposições'],
                      ['pedagogico_conselho', 'Conselhos & Pedagógico'],
                      ['avaliacao', 'Avaliações'],
                      ['letivo_evento', 'Períodos & Eventos'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setPdfAgendaFilter(key)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                        pdfAgendaFilter === key
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={pdfMonthFilter}
                    onChange={(e) => setPdfMonthFilter(Number(e.target.value))}
                    className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-800"
                  >
                    <option value={0}>Todos os meses</option>
                    {MONTH_NAMES_PT.map((mName, idx) => (
                      <option key={mName} value={idx + 1}>
                        {mName}
                      </option>
                    ))}
                  </select>

                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={pdfSearchQuery}
                      onChange={(e) => setPdfSearchQuery(e.target.value)}
                      placeholder="Filtrar evento ou data..."
                      className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 w-48 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-xl max-h-96 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200">
                    <tr className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                      <th className="py-2.5 px-3.5">Data / Período</th>
                      <th className="py-2.5 px-3.5">Categoria</th>
                      <th className="py-2.5 px-3.5">Evento Organizado pela IA</th>
                      <th className="py-2.5 px-3.5">Regra Letiva</th>
                      <th className="py-2.5 px-3.5 text-right">Calendário</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredOrganizedEvents.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-slate-500">
                          Nenhum evento encontrado para o filtro selecionado.
                        </td>
                      </tr>
                    ) : (
                      filteredOrganizedEvents.map((ev) => {
                        const meta =
                          PDF_EVENT_CATEGORY_META[ev.category] ||
                          PDF_EVENT_CATEGORY_META.evento;
                        return (
                          <tr key={ev.id} className="hover:bg-slate-50/80">
                            <td className="py-2.5 px-3.5 font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap align-top">
                              {formatDatePtBr(ev.date)}
                              {ev.endDate && ev.endDate !== ev.date ? (
                                <span className="block text-[11px] font-normal text-slate-500">
                                  até {formatDatePtBr(ev.endDate)}
                                </span>
                              ) : null}
                            </td>
                            <td className="py-2.5 px-3.5 whitespace-nowrap align-top">
                              <span
                                className={`inline-block text-[11px] font-semibold px-2 py-0.5 rounded-md border ${meta.badgeClass}`}
                              >
                                {meta.label}
                              </span>
                            </td>
                            <td className="py-2.5 px-3.5 align-top">
                              <span className="font-semibold text-slate-900 block">
                                {ev.title}
                              </span>
                              {ev.description && (
                                <span className="text-[11px] text-slate-600 block mt-0.5">
                                  {ev.description}
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3.5 whitespace-nowrap align-top text-[11px]">
                              {ev.category === 'reposicao' ? (
                                <span className="text-amber-800 font-semibold">
                                  + Dia letivo extra
                                </span>
                              ) : ev.category === 'feriado' ||
                                ev.category === 'recesso' ||
                                (ev.impactsSchoolDay &&
                                  (ev.category === 'conselho' ||
                                    ev.category === 'pedagogico')) ? (
                                <span className="text-rose-700 font-semibold">
                                  Suspende aula
                                </span>
                              ) : (
                                <span className="text-slate-500">
                                  Dia letivo / Informativo
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3.5 text-right whitespace-nowrap align-top">
                              <button
                                type="button"
                                onClick={() => {
                                  setViewMode('month');
                                  setPreviewMonth(
                                    Math.max(0, Math.min(11, ev.monthNumber - 1))
                                  );
                                  setSelectedDayActionDate(ev.date);
                                }}
                                className="text-[11px] font-semibold text-indigo-700 hover:underline"
                              >
                                Ver mês
                              </button>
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
      </div>

      {/* Primary Visual Interactive Calendar Surface */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 select-none">
        {/* Toolbar: Brush Mode + View Switch + Sync Indicator */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-slate-700 mr-1">
              Seleção Visual:
            </span>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setBrushMode('paint_school')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
                  brushMode === 'paint_school'
                    ? 'bg-emerald-700 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Paintbrush className="w-3.5 h-3.5" />
                <span>Marcar Dia Letivo</span>
              </button>

              <button
                type="button"
                onClick={() => setBrushMode('paint_holiday')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
                  brushMode === 'paint_holiday'
                    ? 'bg-rose-700 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <CalendarX2 className="w-3.5 h-3.5" />
                <span>Marcar Feriado / Recesso</span>
              </button>

              <button
                type="button"
                onClick={() => setBrushMode('inspect')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
                  brushMode === 'inspect'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <MousePointerClick className="w-3.5 h-3.5" />
                <span>Inspecionar Dia</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="text-[11px] font-medium text-slate-500 inline-flex items-center gap-1.5">
              {syncState === 'saving' ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-600" />
                  <span>Sincronizando nuvem...</span>
                </>
              ) : syncState === 'pending' ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-600" />
                  <span>Recalculado localmente · preparando envio...</span>
                </>
              ) : syncState === 'synced' ? (
                <>
                  <CloudCheck className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Sincronizado em tempo real</span>
                </>
              ) : (
                <span>Alterações aplicadas localmente (clique em Salvar para nuvem)</span>
              )}
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setViewMode('month')}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors inline-flex items-center gap-1 whitespace-nowrap ${
                  viewMode === 'month'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Grid className="w-3.5 h-3.5" />
                <span>Mês Detalhado</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('year')}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors inline-flex items-center gap-1 whitespace-nowrap ${
                  viewMode === 'year'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span>Ano Completo (12 Meses)</span>
              </button>
            </div>
          </div>
        </div>

        {/* Active Brush Context Configuration Strip */}
        {brushMode === 'paint_holiday' && (
          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 bg-rose-50/70 border border-rose-200 rounded-lg p-3 text-xs">
            <span className="font-semibold text-rose-900 shrink-0">
              Pincel ativo — clique ou arraste sobre os dias para marcar como não letivo:
            </span>
            <input
              type="text"
              value={quickHolidayName}
              onChange={(e) => setQuickHolidayName(e.target.value)}
              placeholder="Descrição (ex: Recesso de Julho, Feriado Municipal)"
              className="flex-1 bg-white border border-rose-200 rounded-md px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-rose-400"
            />
            <select
              value={quickHolidayType}
              onChange={(e) => setQuickHolidayType(e.target.value as SchoolHolidayType)}
              className="bg-white border border-rose-200 rounded-md px-2.5 py-1.5 text-xs text-slate-800"
            >
              {Object.entries(HOLIDAY_TYPE_LABELS).map(([k, lbl]) => (
                <option key={k} value={k}>
                  {lbl}
                </option>
              ))}
            </select>
          </div>
        )}

        {brushMode === 'paint_school' && (
          <div className="flex flex-wrap items-center justify-between gap-2 bg-emerald-50/70 border border-emerald-200 rounded-lg p-3 text-xs text-emerald-950">
            <span>
              <strong>Pincel de Dia Letivo ativo:</strong> clique ou arraste sobre qualquer data (incluindo sábados, feriados ou datas fora do semestre) para incluí-la como <strong>dia letivo válido</strong> no cálculo de frequência.
            </span>
          </div>
        )}

        {/* MONTH DETAILED VIEW OR 12-MONTH YEAR OVERVIEW */}
        {viewMode === 'month' ? (
          <div className="space-y-3">
            {/* 12-Month Quick Navigation Strip */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1">
                {MONTH_SHORT_PT.map((mName, idx) => {
                  const active = previewMonth === idx;
                  const mSum = StorageService.getMonthSchoolDaysBreakdown(
                    calendar.academicYear,
                    idx,
                    calendar
                  );
                  return (
                    <button
                      key={mName}
                      type="button"
                      onClick={() => setPreviewMonth(idx)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors inline-flex items-baseline gap-1 ${
                        active
                          ? 'bg-slate-900 text-white font-semibold'
                          : 'bg-slate-50 text-slate-700 hover:bg-slate-100 border border-slate-200'
                      }`}
                    >
                      <span>{mName}</span>
                      <span
                        className={`text-[10px] font-mono tabular-nums ${
                          active ? 'text-emerald-300' : 'text-slate-400'
                        }`}
                      >
                        {mSum.schoolDays}d
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setPreviewMonth((m) => (m === 0 ? 11 : m - 1))}
                  className="p-1.5 bg-slate-100 hover:bg-slate-200 rounded-lg text-slate-700"
                  title="Mês anterior"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="text-xs font-bold text-slate-900 min-w-[130px] text-center">
                  {MONTH_NAMES_PT[previewMonth]} {calendar.academicYear}
                </span>
                <button
                  type="button"
                  onClick={() => setPreviewMonth((m) => (m === 11 ? 0 : m + 1))}
                  className="p-1.5 bg-slate-100 hover:bg-slate-200 rounded-lg text-slate-700"
                  title="Próximo mês"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Monthly Calendar Grid */}
            <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-bold text-slate-500">
              {WEEKDAY_SHORT.map((w) => (
                <div key={w} className="py-1.5 bg-slate-50 rounded-md border border-slate-100">
                  {w}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1.5">
              {monthGridCells.map((cell, idx) => {
                if (!cell) {
                  return <div key={`empty-${idx}`} className="min-h-[68px] rounded-lg bg-slate-50/40" />;
                }
                const ev = StorageService.evaluateCalendarDate(cell.dateStr, calendar);
                const isSelected = selectedDayActionDate === cell.dateStr;
                const logsOnDay = logImpact.countsByDate[cell.dateStr] || 0;

                let cellClasses =
                  'bg-slate-50 text-slate-500 border-slate-200 hover:border-slate-400';
                let statusTag = 'Sem aula';
                let tagClass = 'text-slate-400';

                if (ev.isHoliday) {
                  cellClasses =
                    'bg-rose-50 text-rose-900 border-rose-200 hover:bg-rose-100';
                  statusTag = ev.holidayType ? HOLIDAY_SHORT_BADGE[ev.holidayType] : 'Feriado';
                  tagClass = 'text-rose-700 font-semibold';
                } else if (ev.isExtraSchoolDay) {
                  cellClasses =
                    'bg-amber-50 text-amber-950 border-amber-300 hover:bg-amber-100';
                  statusTag = 'Letivo Extra';
                  tagClass = 'text-amber-800 font-semibold';
                } else if (ev.isSchoolDay) {
                  cellClasses =
                    'bg-emerald-50/80 text-emerald-950 border-emerald-200 hover:bg-emerald-100';
                  statusTag = 'Dia Letivo';
                  tagClass = 'text-emerald-700 font-semibold';
                }

                return (
                  <button
                    key={cell.dateStr}
                    type="button"
                    title={`${formatDatePtBr(cell.dateStr)} · ${ev.reason}`}
                    onMouseDown={() => handleCellMouseDown(cell.dateStr)}
                    onMouseEnter={() => handleCellMouseEnter(cell.dateStr)}
                    className={`min-h-[68px] rounded-lg border p-2 text-left transition-colors flex flex-col justify-between cursor-pointer ${cellClasses} ${
                      isSelected ? 'ring-2 ring-slate-900' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between w-full">
                      <span className="text-xs font-mono tabular-nums font-bold">
                        {cell.day}
                      </span>
                      {logsOnDay > 0 && (
                        <span className="text-[10px] font-mono tabular-nums text-slate-600">
                          {logsOnDay} reg.
                        </span>
                      )}
                    </div>

                    <div className="space-y-0.5 w-full">
                      <span className={`text-[10px] block truncate ${tagClass}`}>
                        {statusTag}
                      </span>
                      {ev.holidayName && (
                        <span className="text-[10px] text-rose-800 block truncate">
                          {ev.holidayName}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          /* 12-Month Full-Year Visual Grid */
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {MONTH_NAMES_PT.map((monthTitle, mIdx) => {
              const mCells = buildMonthCells(calendar.academicYear, mIdx);
              const mSum = StorageService.getMonthSchoolDaysBreakdown(
                calendar.academicYear,
                mIdx,
                calendar
              );
              return (
                <div
                  key={monthTitle}
                  className={`border rounded-xl p-3 space-y-2 ${
                    previewMonth === mIdx ? 'border-slate-900 bg-slate-50/40' : 'border-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => {
                        setPreviewMonth(mIdx);
                        setViewMode('month');
                      }}
                      className="text-xs font-bold text-slate-900 hover:text-emerald-700"
                    >
                      {monthTitle}
                    </button>
                    <span className="text-[11px] font-mono tabular-nums text-slate-500">
                      {mSum.schoolDays}d letivos · {mSum.holidaysCount} fer.
                    </span>
                  </div>

                  <div className="grid grid-cols-7 gap-0.5 text-center text-[9px] font-bold text-slate-400">
                    {['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map((l, i) => (
                      <span key={`${mIdx}-${i}`}>{l}</span>
                    ))}
                  </div>

                  <div className="grid grid-cols-7 gap-0.5">
                    {mCells.map((cell, cIdx) => {
                      if (!cell) return <div key={`ye-${mIdx}-${cIdx}`} className="h-6" />;
                      const ev = StorageService.evaluateCalendarDate(cell.dateStr, calendar);
                      const isSel = selectedDayActionDate === cell.dateStr;

                      let cls = 'bg-slate-50 text-slate-400 border-slate-100';
                      if (ev.isHoliday) {
                        cls = 'bg-rose-100 text-rose-900 border-rose-300 font-bold';
                      } else if (ev.isExtraSchoolDay) {
                        cls = 'bg-amber-100 text-amber-950 border-amber-300 font-bold';
                      } else if (ev.isSchoolDay) {
                        cls = 'bg-emerald-100 text-emerald-950 border-emerald-200 font-semibold';
                      }

                      return (
                        <button
                          key={cell.dateStr}
                          type="button"
                          title={`${formatDatePtBr(cell.dateStr)} · ${ev.reason}`}
                          onMouseDown={() => handleCellMouseDown(cell.dateStr)}
                          onMouseEnter={() => handleCellMouseEnter(cell.dateStr)}
                          className={`h-6 rounded border text-[10px] font-mono tabular-nums flex items-center justify-center transition-colors ${cls} ${
                            isSel ? 'ring-2 ring-slate-900' : ''
                          }`}
                        >
                          {cell.day}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Explicit Accessible Legend (Color + Text Labels) */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 text-[11px] text-slate-600">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-xs bg-emerald-100 border border-emerald-300" />
              <span>Dia Letivo Regular</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-xs bg-amber-100 border border-amber-400" />
              <span>Reposição / Dia Letivo Extra</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-xs bg-rose-100 border border-rose-300" />
              <span>Feriado / Recesso / Conselho (Não Letivo)</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-xs bg-slate-100 border border-slate-300" />
              <span>Fim de Semana / Fora do Semestre</span>
            </span>
          </div>
          <span className="font-mono tabular-nums text-slate-500">
            Dica: clique ou arraste o mouse para marcar múltiplos dias em sequência
          </span>
        </div>

        {/* Selected Day Details & Fine-Tune Bar */}
        {selectedDayActionDate && selectedDayEval && (
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-2.5 text-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <span className="font-mono font-bold text-slate-900">
                  {formatDatePtBr(selectedDayActionDate)}
                </span>
                <span className="text-slate-600"> · {selectedDayEval.reason}</span>
                {(logImpact.countsByDate[selectedDayActionDate] || 0) > 0 && (
                  <span className="text-slate-700 font-mono">
                    {' '}· {logImpact.countsByDate[selectedDayActionDate]} registro(s) de chamada nesta data
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedDayActionDate(null)}
                className="text-[11px] font-semibold text-slate-500 hover:text-slate-900 self-start sm:self-auto"
              >
                Ocultar detalhes
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {selectedDayEval.isHoliday ? (
                <button
                  type="button"
                  onClick={() => handleRemoveHoliday(selectedDayActionDate)}
                  className="px-3 py-1.5 text-xs font-semibold text-emerald-900 bg-emerald-100 hover:bg-emerald-200 rounded-md inline-flex items-center gap-1.5"
                >
                  <Eraser className="w-3.5 h-3.5" />
                  <span>Remover Feriado e Restaurar</span>
                </button>
              ) : (
                <>
                  {selectedDayEval.isExtraSchoolDay ? (
                    <button
                      type="button"
                      onClick={() => handleRemoveExtraDay(selectedDayActionDate)}
                      className="px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-md"
                    >
                      Remover Marcação de Dia Extra
                    </button>
                  ) : (
                    !selectedDayEval.isSchoolDay && (
                      <button
                        type="button"
                        onClick={() => applyBrushToDate(selectedDayActionDate, 'paint_school', false)}
                        className="px-3 py-1.5 text-xs font-semibold text-emerald-900 bg-emerald-100 hover:bg-emerald-200 rounded-md inline-flex items-center gap-1.5"
                      >
                        <CalendarPlus className="w-3.5 h-3.5" />
                        <span>Definir como Dia Letivo</span>
                      </button>
                    )
                  )}

                  <button
                    type="button"
                    onClick={() => applyBrushToDate(selectedDayActionDate, 'paint_holiday', false)}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-rose-700 hover:bg-rose-800 rounded-md inline-flex items-center gap-1.5"
                  >
                    <CalendarX2 className="w-3.5 h-3.5" />
                    <span>Marcar como Feriado / Recesso</span>
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Structural Configuration: Semesters & Weekly School Days */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Semesters Card */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h4 className="text-sm font-bold text-slate-900">
                Semestres e Períodos Letivos
              </h4>
              <p className="text-xs text-slate-500">
                Datas de início e encerramento que delimitam a contagem regular de aulas.
              </p>
            </div>
            <button
              type="button"
              onClick={handleAddSemester}
              className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Adicionar</span>
            </button>
          </div>

          <div className="space-y-3">
            {calendar.semesters.map((sem) => {
              const semSum = summary.semesterSummaries.find((s) => s.id === sem.id);
              return (
                <div
                  key={sem.id}
                  className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <input
                      type="text"
                      value={sem.name}
                      onChange={(e) => handleUpdateSemester(sem.id, 'name', e.target.value)}
                      className="text-xs font-bold text-slate-900 bg-white border border-slate-200 rounded-md px-2.5 py-1.5 flex-1 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                    <span className="text-[11px] font-mono tabular-nums text-emerald-700 font-semibold whitespace-nowrap">
                      {semSum?.schoolDays ?? 0}d letivos
                    </span>
                    {calendar.semesters.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveSemester(sem.id)}
                        title="Remover período"
                        className="p-1 text-rose-600 hover:bg-rose-50 rounded"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Início do Período
                      </label>
                      <input
                        type="date"
                        value={sem.startDate}
                        onChange={(e) =>
                          handleUpdateSemester(sem.id, 'startDate', e.target.value)
                        }
                        className="w-full font-mono bg-white border border-slate-200 rounded-md px-2.5 py-1.5 text-slate-800"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Fim do Período
                      </label>
                      <input
                        type="date"
                        value={sem.endDate}
                        onChange={(e) =>
                          handleUpdateSemester(sem.id, 'endDate', e.target.value)
                        }
                        className="w-full font-mono bg-white border border-slate-200 rounded-md px-2.5 py-1.5 text-slate-800"
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Weekly School Days + Extra Make-up Days */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div>
            <h4 className="text-sm font-bold text-slate-900">
              Dias Letivos da Semana & Reposições
            </h4>
            <p className="text-xs text-slate-500">
              Defina os dias regulares da semana com aula e gerencie reposições avulsas.
            </p>
          </div>

          <div className="grid grid-cols-7 gap-1.5">
            {WEEKDAY_SHORT.map((label, dow) => {
              const active = calendar.weeklySchoolDays.includes(dow);
              return (
                <button
                  key={label}
                  type="button"
                  onClick={() => handleToggleWeeklyDay(dow)}
                  className={`py-2 rounded-lg border text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          <div className="pt-3 border-t border-slate-100 space-y-2.5">
            <label className="block text-xs font-semibold text-slate-700">
              Incluir Sábado Letivo / Reposição por Data
            </label>
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={extraDayInput}
                onChange={(e) => setExtraDayInput(e.target.value)}
                className="flex-1 font-mono text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
              />
              <button
                type="button"
                onClick={() => handleAddExtraDay(extraDayInput)}
                className="px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
              >
                <CalendarPlus className="w-3.5 h-3.5" />
                <span>Incluir Dia</span>
              </button>
            </div>

            {calendar.extraSchoolDays.length > 0 && (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg bg-slate-50/50 max-h-48 overflow-y-auto">
                {calendar.extraSchoolDays.map((dt) => (
                  <div
                    key={dt}
                    className="flex items-center justify-between px-3 py-2 text-xs"
                  >
                    <span className="font-mono tabular-nums font-medium text-slate-800">
                      {formatDatePtBr(dt)} · Reposição / Dia Letivo Extra
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRemoveExtraDay(dt)}
                      className="text-rose-600 hover:text-rose-800 text-[11px] font-medium"
                    >
                      Remover
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Holidays & Recesses Registration + Chronological Table */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div>
          <h4 className="text-sm font-bold text-slate-900">
            Feriados, Recessos e Dias Não Letivos ({calendar.holidays.length})
          </h4>
          <p className="text-xs text-slate-500">
            Datas listadas aqui são excluídas do cálculo de frequência, relatórios da direção e limiares de evasão.
          </p>
        </div>

        <form
          onSubmit={handleAddHoliday}
          className="grid grid-cols-1 sm:grid-cols-4 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs"
        >
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Data</label>
            <input
              type="date"
              value={holidayDate}
              onChange={(e) => setHolidayDate(e.target.value)}
              className="w-full font-mono bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
              required
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block font-semibold text-slate-700 mb-1">
              Descrição do Feriado / Recesso
            </label>
            <input
              type="text"
              value={holidayName}
              onChange={(e) => setHolidayName(e.target.value)}
              placeholder="Ex: Aniversário do Município / Conselho de Classe"
              className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
              required
            />
          </div>

          <div className="flex flex-col justify-between">
            <label className="block font-semibold text-slate-700 mb-1">Tipo</label>
            <div className="flex items-center gap-2">
              <select
                value={holidayType}
                onChange={(e) => setHolidayType(e.target.value as SchoolHolidayType)}
                className="flex-1 bg-white border border-slate-200 rounded-lg px-2.5 py-2 text-slate-900"
              >
                {Object.entries(HOLIDAY_TYPE_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>
                    {lbl}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="px-3 py-2 font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1 shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Incluir</span>
              </button>
            </div>
          </div>
        </form>

        <div className="overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 text-[11px] font-bold text-slate-600 uppercase tracking-wider border-b border-slate-200">
                <th className="py-2.5 px-4">Data</th>
                <th className="py-2.5 px-4">Evento / Feriado</th>
                <th className="py-2.5 px-4">Categoria</th>
                <th className="py-2.5 px-4">Alcance Letivo</th>
                <th className="py-2.5 px-4 text-right">Ação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {calendar.holidays.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-slate-500">
                    Nenhum feriado ou recesso cadastrado ainda.
                  </td>
                </tr>
              ) : (
                calendar.holidays.map((hol) => {
                  const ev = StorageService.evaluateCalendarDate(hol.date, calendar);
                  return (
                    <tr key={hol.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {formatDatePtBr(hol.date)}
                      </td>
                      <td className="py-2.5 px-4 font-medium text-slate-900">{hol.name}</td>
                      <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap">
                        {HOLIDAY_TYPE_LABELS[hol.type] || hol.type}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        {ev.inSemester ? (
                          <span className="text-amber-700 font-medium">
                            Suspende aula · {ev.semesterName}
                          </span>
                        ) : (
                          <span className="text-slate-400">Fora do semestre letivo</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => handleRemoveHoliday(hol.date)}
                          className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-md inline-flex items-center"
                          title="Excluir feriado"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Lembretes Automatizados para Professores (E-mail / Push) */}
      <SchoolCalendarRemindersPanel
        adminSession={adminSession}
        calendar={calendar}
        operators={operators}
        onNotify={onNotify}
        onOpenEmailWindows={onOpenEmailWindows}
      />
    </div>
  );
};
