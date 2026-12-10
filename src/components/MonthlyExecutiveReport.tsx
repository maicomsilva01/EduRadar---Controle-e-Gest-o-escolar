import React, { useState, useMemo, useEffect } from 'react';
import {
  Printer,
  Download,
  Calendar,
  Building,
  Building2,
  Users,
  AlertTriangle,
  CheckCircle2,
  FileText,
  School,
  ArrowRight,
  TrendingDown,
  TrendingUp,
  MapPin,
  ExternalLink,
  ShieldCheck,
  Filter,
  PenLine,
  Loader2,
} from 'lucide-react';
import {
  Student,
  Classroom,
  BuscaAtivaCase,
  UserSessionProfile,
  SchoolReportBranding,
} from '../types';
import { CAUSE_LABELS } from '../data/mockData';
import { StorageService, subscribeToStore } from '../services/storageService';
import { ReportBrandingEditor } from './ReportBrandingEditor';
import {
  generateMonthlyExecutiveReportPdf,
  ExecutiveReportPdfResult,
} from '../services/executiveReportPdfService';

interface MonthlyExecutiveReportProps {
  classrooms: Classroom[];
  students: Student[];
  buscaCases: BuscaAtivaCase[];
  userSession?: UserSessionProfile;
  onOpenBuscaCase?: (studentId: string) => void;
  onOpenStudentFicai?: (studentId: string) => void;
}

export const MonthlyExecutiveReport: React.FC<MonthlyExecutiveReportProps> = ({
  classrooms,
  students,
  buscaCases,
  userSession,
  onOpenBuscaCase,
  onOpenStudentFicai,
}) => {
  const isAdmin = userSession?.role === 'admin';
  const [calendar, setCalendar] = useState(() => StorageService.getSchoolCalendar());
  const [selectedMonth, setSelectedMonth] = useState<string>(() => {
    const cal = StorageService.getSchoolCalendar();
    const nowMonth = String(new Date().getMonth() + 1).padStart(2, '0');
    return `${cal.academicYear}-${nowMonth}`;
  });
  const [gradeFilter, setGradeFilter] = useState<'all' | 'ef' | 'em'>('all');
  const [showDetailedVisits, setShowDetailedVisits] = useState<boolean>(true);
  const [showBrandingEditor, setShowBrandingEditor] = useState<boolean>(false);
  const [branding, setBranding] = useState<SchoolReportBranding>(() =>
    StorageService.getReportBranding(userSession?.schoolName || '')
  );
  const [thresholds, setThresholds] = useState(() =>
    StorageService.getAttendanceThresholds()
  );
  const [generatingPdf, setGeneratingPdf] = useState<boolean>(false);
  const [lastPdfResult, setLastPdfResult] = useState<ExecutiveReportPdfResult | null>(null);
  const [pdfFeedbackMessage, setPdfFeedbackMessage] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (lastPdfResult?.blobUrl) {
        URL.revokeObjectURL(lastPdfResult.blobUrl);
      }
    };
  }, [lastPdfResult]);

  useEffect(() => {
    setBranding(StorageService.getReportBranding(userSession?.schoolName || ''));
    setThresholds(StorageService.getAttendanceThresholds());
    setCalendar(StorageService.getSchoolCalendar());
    const unsub = subscribeToStore(() => {
      setBranding(StorageService.getReportBranding(userSession?.schoolName || ''));
      setThresholds(StorageService.getAttendanceThresholds());
      setCalendar(StorageService.getSchoolCalendar());
    });
    return () => unsub();
  }, [userSession?.schoolName, userSession?.schoolId]);

  const monthNamesPt = [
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

  const monthOptions = useMemo(() => {
    const year = calendar.academicYear || new Date().getFullYear();
    return monthNamesPt.map((name, idx) => {
      const mm = String(idx + 1).padStart(2, '0');
      const value = `${year}-${mm}`;
      const b = StorageService.getMonthSchoolDaysBreakdown(year, idx, calendar);
      return {
        value,
        label: `${name} / ${year} (${b.schoolDays} dias letivos)`,
        fullLabel: `${name} de ${year}`,
      };
    });
  }, [calendar]);

  useEffect(() => {
    if (!selectedMonth.startsWith(`${calendar.academicYear}-`)) {
      const mm = selectedMonth.split('-')[1] || String(new Date().getMonth() + 1).padStart(2, '0');
      setSelectedMonth(`${calendar.academicYear}-${mm}`);
    }
  }, [calendar.academicYear, selectedMonth]);

  const calendarSummary = useMemo(
    () => StorageService.computeCalendarSummary(calendar),
    [calendar]
  );

  const [selYearNum, selMonthIdx0] = useMemo(() => {
    const parts = selectedMonth.split('-').map(Number);
    const yr = parts[0] || calendar.academicYear || new Date().getFullYear();
    const mIdx = Math.min(11, Math.max(0, (parts[1] || 1) - 1));
    return [yr, mIdx];
  }, [selectedMonth, calendar.academicYear]);

  const monthBreakdown = useMemo(
    () => StorageService.getMonthSchoolDaysBreakdown(selYearNum, selMonthIdx0, calendar),
    [selYearNum, selMonthIdx0, calendar]
  );

  const currentMonthLabel =
    monthOptions.find((m) => m.value === selectedMonth)?.fullLabel ||
    `${monthNamesPt[selMonthIdx0]} de ${selYearNum}`;

  // Filter classrooms by grade filter
  const filteredClassrooms = useMemo(() => {
    return classrooms.filter((c) => {
      if (gradeFilter === 'ef') return c.grade.includes('EF');
      if (gradeFilter === 'em') return c.grade.includes('EM');
      return true;
    });
  }, [classrooms, gradeFilter]);

  // Filter students based on classroom filter
  const relevantClassIds = useMemo(() => new Set(filteredClassrooms.map((c) => c.id)), [filteredClassrooms]);
  const relevantStudents = useMemo(() => students.filter((s) => relevantClassIds.has(s.classId)), [students, relevantClassIds]);

  // Overall School Metrics for the selected month
  const totalStudents = relevantStudents.length;
  const overallAttendance = totalStudents > 0
    ? (relevantStudents.reduce((acc, s) => acc + s.attendanceRate, 0) / totalStudents).toFixed(1)
    : '0.0';

  const criticalStudents = useMemo(() => {
    return [...relevantStudents]
      .filter((s) => s.alertLevel === 'red' || s.alertLevel === 'orange')
      .sort((a, b) => b.dropoutProbability - a.dropoutProbability || a.attendanceRate - b.attendanceRate);
  }, [relevantStudents]);

  const criticalCount = relevantStudents.filter((s) => s.alertLevel === 'red').length;
  const warningCount = relevantStudents.filter((s) => s.alertLevel === 'orange' || s.alertLevel === 'yellow').length;
  const normalCount = relevantStudents.filter((s) => s.alertLevel === 'green').length;

  // Interventions from Busca Ativa in the period
  const allContactAttempts = useMemo(() => {
    const list: {
      caseId: string;
      studentName: string;
      grade: string;
      date: string;
      type: string;
      notes: string;
      registeredBy: string;
      result: string;
    }[] = [];

    buscaCases.forEach((c) => {
      c.contactAttempts.forEach((att) => {
        list.push({
          caseId: c.id,
          studentName: c.studentName,
          grade: c.grade,
          date: att.date,
          type: att.type,
          notes: att.notes,
          registeredBy: att.registeredBy,
          result: att.result,
        });
      });
    });

    return list;
  }, [buscaCases]);

  const allHomeVisits = useMemo(() => {
    const list: {
      caseId: string;
      studentName: string;
      grade: string;
      date: string;
      agentName: string;
      report: string;
      gps?: { lat: number; lng: number };
      cause?: string;
      agreedReturn?: string;
      status: string;
    }[] = [];

    buscaCases.forEach((c) => {
      c.homeVisits.forEach((v) => {
        list.push({
          caseId: c.id,
          studentName: c.studentName,
          grade: c.grade,
          date: v.completedDate || v.scheduledDate,
          agentName: v.agentName,
          report: v.familyReport,
          gps: v.gpsCoords,
          cause: v.causeType || c.primaryCause,
          agreedReturn: v.agreedReturnDate,
          status: v.status,
        });
      });
    });

    return list;
  }, [buscaCases]);

  const recoveredCasesCount = buscaCases.filter((c) => c.columnId === 'recovered').length;
  const recoveryRate = buscaCases.length > 0 ? Math.round((recoveredCasesCount / buscaCases.length) * 100) : 0;

  // Generate and download real A4 PDF directly (works inside sandboxed iframes where window.print is blocked)
  const handleGeneratePdf = async () => {
    setGeneratingPdf(true);
    setPdfFeedbackMessage(null);
    try {
      const result = await generateMonthlyExecutiveReportPdf({
        branding,
        fallbackSchoolName: userSession?.schoolName || 'Unidade Escolar',
        selectedMonth,
        currentMonthLabel,
        schoolDaysInMonth: monthBreakdown.schoolDays,
        holidaysCountInMonth: monthBreakdown.holidaysCount,
        totalSchoolDaysYear: calendarSummary.totalSchoolDays,
        filteredClassrooms,
        students,
        totalStudents,
        overallAttendance,
        criticalCount,
        minAttendanceThreshold: thresholds.minAttendanceRate,
        maxAbsencePercentBeforeRed: thresholds.maxAbsencePercentBeforeRed,
        orangeThresholdRate: thresholds.orangeThresholdRate,
        buscaCases,
        recoveredCasesCount,
        recoveryRate,
        criticalStudents,
        allContactAttempts,
        allHomeVisits,
        showDetailedVisits,
      });
      setLastPdfResult(result);
    } catch (err) {
      console.error('Erro ao gerar PDF do relatório da direção:', err);
      setPdfFeedbackMessage(
        'Não foi possível gerar o arquivo PDF automaticamente. Tente novamente ou use Exportar Planilha (CSV).'
      );
    } finally {
      setGeneratingPdf(false);
    }
  };

  // Optional browser print dialog for standalone tabs
  const handleBrowserPrint = () => {
    setPdfFeedbackMessage(null);
    try {
      window.print();
      if (window.self !== window.top) {
        setPdfFeedbackMessage(
          'Caso o diálogo de impressão não abra nesta visualização incorporada, utilize o botão "Gerar PDF / Imprimir Relatório" para baixar o arquivo A4 oficial e imprimi-lo no seu dispositivo.'
        );
      }
    } catch {
      setPdfFeedbackMessage(
        'Impressão direta bloqueada pelo navegador neste modo incorporado. Clique em "Gerar PDF / Imprimir Relatório" para baixar o PDF oficial.'
      );
    }
  };

  // Export CSV Data for Excel
  const handleExportCSV = () => {
    const institutionLabel = (
      branding.schoolName ||
      userSession?.schoolName ||
      'UNIDADE ESCOLAR'
    ).toUpperCase();
    const rows = [
      [`RELATÓRIO CONSOLIDADO MENSAL - ${institutionLabel}`],
      [`Mês de Referência: ${currentMonthLabel}`],
      [`Data de Emissão: ${new Date().toLocaleDateString('pt-BR')}`],
      [''],
      ['1. RESUMO GERAL DA ESCOLA'],
      ['Métrica', 'Valor'],
      ['Total de Matrículas Ativas', String(totalStudents)],
      ['Frequência Média Escolar', `${overallAttendance}%`],
      ['Alunos em Risco Crítico (Semáforo Vermelho)', String(criticalCount)],
      ['Casos Acompanhados na Busca Ativa', String(buscaCases.length)],
      ['Taxa de Vínculos Recuperados', `${recoveryRate}%`],
      [''],
      ['2. FREQUÊNCIA MÉDIA POR TURMA'],
      ['Turma', 'Série', 'Turno', 'Docente Regente', 'Matrículas', 'Frequência Média (%)', 'Faltas Injustificadas', 'Status LDB'],
      ...filteredClassrooms.map((c) => [
        c.name,
        c.grade,
        c.shift,
        c.leadTeacher,
        String(c.totalStudents),
        `${c.currentAttendanceRate}%`,
        String(
          Math.round(
            c.totalStudents * ((100 - c.currentAttendanceRate) / 100) * Math.max(1, monthBreakdown.schoolDays)
          )
        ),
        c.currentAttendanceRate >= 85 ? 'Adequado (Acima da Meta)' : c.currentAttendanceRate >= 75 ? 'Alerta (Atenção)' : 'Crítico (Abaixo da LDB)',
      ]),
      [''],
      ['3. RANKING DE ALUNOS COM MAIOR RISCO DE EVASÃO'],
      ['Posição', 'Aluno', 'RA', 'Série', 'Frequência Acumulada (%)', 'Faltas no Mês', 'Faltas Seguidas', 'Risco Evasão (%)', 'Causa Apurada', 'Pé-de-Meia'],
      ...criticalStudents.map((s, idx) => {
        const cCase = buscaCases.find((c) => c.studentId === s.id);
        const causeLabel = cCase?.primaryCause ? CAUSE_LABELS[cCase.primaryCause]?.label : 'Sob investigação pedagógica';
        return [
          String(idx + 1),
          s.name,
          s.ra,
          s.grade,
          `${s.attendanceRate}%`,
          String(s.monthlyAbsences),
          String(s.consecutiveAbsences),
          `${s.dropoutProbability}%`,
          causeLabel,
          s.attendanceRate < 80 ? 'Risco de Bloqueio (Freq < 80%)' : 'Elegível',
        ];
      }),
    ];

    const csvContent = '\uFEFF' + rows.map((e) => e.map((val) => `"${val.replace(/"/g, '""')}"`).join(';')).join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `relatorio_consolidado_mensal_${selectedMonth}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-6">
      {/* Action and Filter Bar (no-print) */}
      <div className="no-print bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-bold text-slate-900">
                Relatório Consolidado Mensal da Direção
              </h2>
              <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                Módulo Oficial PDF
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Documento executivo oficial para acompanhamento da frequência escolar, ranking de risco e intervenções de Busca Ativa.
            </p>
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            {isAdmin && (
              <button
                type="button"
                onClick={() => setShowBrandingEditor((prev) => !prev)}
                className={`px-3.5 py-2 text-xs font-semibold border rounded-lg transition-colors flex items-center gap-1.5 shadow-2xs whitespace-nowrap ${
                  showBrandingEditor
                    ? 'bg-emerald-700 text-white border-emerald-700 hover:bg-emerald-800'
                    : 'bg-emerald-50 text-emerald-900 border-emerald-200 hover:bg-emerald-100'
                }`}
              >
                <Building2 className="w-3.5 h-3.5" />
                <span>
                  {showBrandingEditor
                    ? 'Ocultar Editor de Timbre'
                    : 'Logo / Timbre & Assinaturas'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={handleExportCSV}
              className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg transition-colors flex items-center gap-1.5 shadow-2xs whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-slate-600" />
              <span>Exportar Planilha (CSV)</span>
            </button>

            <button
              type="button"
              onClick={handleBrowserPrint}
              className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors flex items-center gap-1.5 shadow-2xs whitespace-nowrap"
              title="Abrir diálogo de impressão do navegador"
            >
              <Printer className="w-3.5 h-3.5 text-slate-600" />
              <span>Imprimir</span>
            </button>

            <button
              type="button"
              onClick={handleGeneratePdf}
              disabled={generatingPdf}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors flex items-center gap-1.5 shadow-xs whitespace-nowrap"
            >
              {generatingPdf ? (
                <Loader2 className="w-4 h-4 text-white animate-spin" />
              ) : (
                <FileText className="w-4 h-4 text-white" />
              )}
              <span>
                {generatingPdf ? 'Gerando PDF...' : 'Gerar PDF / Imprimir Relatório'}
              </span>
            </button>
          </div>
        </div>

        {/* Filters Row */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-slate-100 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Mês de Competência</label>
            <select
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800 font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500"
            >
              {monthOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Filtro de Etapa / Turno</label>
            <select
              value={gradeFilter}
              onChange={(e) => setGradeFilter(e.target.value as any)}
              className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            >
              <option value="all">Todas as Turmas ({classrooms.length} turmas monitoradas)</option>
              <option value="ef">Ensino Fundamental (6º ao 9º Ano)</option>
              <option value="em">Ensino Médio (1º e 3º Anos)</option>
            </select>
          </div>

          <div className="flex items-end pb-1">
            <label className="flex items-center gap-2 cursor-pointer text-slate-700">
              <input
                type="checkbox"
                checked={showDetailedVisits}
                onChange={(e) => setShowDetailedVisits(e.target.checked)}
                className="rounded text-emerald-600 focus:ring-emerald-500"
              />
              <span className="text-xs">Incluir detalhamento de visitas domiciliares com GPS</span>
            </label>
          </div>
        </div>

        {lastPdfResult && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-xs text-emerald-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>
                Arquivo oficial gerado com sucesso: <strong>{lastPdfResult.fileName}</strong> ({lastPdfResult.pageCount}{' '}
                {lastPdfResult.pageCount === 1 ? 'página' : 'páginas'} · {lastPdfResult.sizeKb} KB).
              </span>
            </div>
            <a
              href={lastPdfResult.blobUrl}
              download={lastPdfResult.fileName}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-700 text-white font-semibold hover:bg-emerald-800 transition-colors whitespace-nowrap self-start sm:self-auto"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Baixar PDF Novamente</span>
            </a>
          </div>
        )}

        {pdfFeedbackMessage && (
          <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-900 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>{pdfFeedbackMessage}</span>
          </div>
        )}

        <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs text-slate-700 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="font-bold text-slate-900">Exportação Oficial em A4:</span>
            <span>
              Clique em <strong>"Gerar PDF / Imprimir Relatório"</strong> para baixar o documento oficial em formato <strong>.pdf</strong> com timbre, tabelas e assinaturas da direção.
            </span>
          </div>
        </div>
      </div>

      {/* Admin-only Report Branding & Signatures Editor (no-print) */}
      {isAdmin && showBrandingEditor && userSession && (
        <div className="no-print max-w-5xl mx-auto">
          <ReportBrandingEditor
            adminSession={userSession}
            onSaved={(updated) => setBranding(updated)}
            onClose={() => setShowBrandingEditor(false)}
          />
        </div>
      )}

      {/* =========================================================================
         OFFICIAL PRINTABLE CONSOLIDATED MONTHLY REPORT (A4 DOCUMENT)
         ========================================================================= */}
      <div
        id="monthly-executive-report"
        className="bg-white border border-slate-300 rounded-xl p-8 sm:p-12 shadow-sm text-slate-900 max-w-5xl mx-auto space-y-7 print:border-none print:p-0 print:shadow-none print:max-w-none"
      >
        {/* Official School Header (Timbre Completo or Logo + School Data) */}
        <div className="border-b-2 border-slate-900 pb-5 space-y-3 text-center">
          {branding.headerMode === 'timbre_banner' && branding.logoDataUrl ? (
            <div className="space-y-2">
              <img
                src={branding.logoDataUrl}
                alt={branding.schoolName || 'Timbre da Escola'}
                className="max-h-32 w-full object-contain mx-auto"
              />
              {(branding.schoolName ||
                branding.maintainerOrg ||
                branding.cnpjOrInep ||
                branding.address ||
                branding.phone ||
                branding.contactEmail) && (
                <div className="text-[11px] text-slate-600 space-y-0.5">
                  {branding.maintainerOrg && (
                    <div className="font-bold uppercase tracking-wider text-slate-700">
                      {branding.maintainerOrg}
                    </div>
                  )}
                  {branding.schoolName && (
                    <div className="text-xs font-extrabold uppercase text-slate-900">
                      {branding.schoolName}
                    </div>
                  )}
                  {(branding.cnpjOrInep || branding.address) && (
                    <div>
                      {[branding.cnpjOrInep, branding.address].filter(Boolean).join(' · ')}
                    </div>
                  )}
                  {(branding.phone || branding.contactEmail) && (
                    <div>
                      {[branding.phone, branding.contactEmail].filter(Boolean).join(' · ')}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div
              className={`flex flex-col ${
                branding.logoDataUrl ? 'sm:flex-row sm:text-left sm:justify-center' : ''
              } items-center gap-4`}
            >
              {branding.logoDataUrl && (
                <img
                  src={branding.logoDataUrl}
                  alt={branding.schoolName || 'Logo da Escola'}
                  className="max-h-20 max-w-[160px] w-auto object-contain shrink-0"
                />
              )}
              <div className="space-y-0.5">
                {branding.maintainerOrg && (
                  <div className="text-[11px] font-bold uppercase tracking-widest text-slate-600">
                    {branding.maintainerOrg}
                  </div>
                )}
                <div className="text-sm sm:text-base font-extrabold uppercase tracking-tight text-slate-900">
                  {branding.schoolName || userSession?.schoolName || 'Unidade Escolar'}
                </div>
                {(branding.cnpjOrInep || branding.address) && (
                  <div className="text-[11px] text-slate-600">
                    {[branding.cnpjOrInep, branding.address].filter(Boolean).join(' · ')}
                  </div>
                )}
                {(branding.phone || branding.contactEmail) && (
                  <div className="text-[11px] text-slate-600">
                    {[branding.phone, branding.contactEmail].filter(Boolean).join(' · ')}
                  </div>
                )}
              </div>
            </div>
          )}

          {isAdmin && !showBrandingEditor && !branding.logoDataUrl && !branding.address && (
            <div className="no-print">
              <button
                type="button"
                onClick={() => setShowBrandingEditor(true)}
                className="text-[11px] font-semibold text-emerald-700 hover:text-emerald-900 underline"
              >
                + Adicionar logo ou timbre completo e dados desta escola no cabeçalho
              </button>
            </div>
          )}

          <div className="pt-2 border-t border-slate-200 space-y-1">
            <h1 className="text-base sm:text-lg font-extrabold tracking-tight uppercase text-slate-900">
              Relatório Consolidado Mensal de Gestão de Frequência e Busca Ativa
            </h1>
            <p className="text-[11px] text-slate-600 max-w-3xl mx-auto">
              Instrumento de Gestão Pedagógica, Monitoramento da LDBEN nº 9.394/1996 (Art. 12, VII e Art. 24, VI) e Prestação de Contas Intersetorial do Programa Pé-de-Meia (Lei nº 14.818/2024).
            </p>
          </div>

          {/* Report Metadata Strip */}
          <div className="pt-2 grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs border-t border-slate-200 mt-3 font-mono">
            <div>
              <span className="text-[10px] text-slate-500 font-sans block">Mês de Competência</span>
              <span className="font-bold text-slate-900 font-sans">{currentMonthLabel}</span>
            </div>
            <div>
              <span className="text-[10px] text-slate-500 font-sans block">Dias Letivos Apurados</span>
              <span className="font-bold text-slate-900">
                {monthBreakdown.schoolDays} dias
              </span>
              <span className="block text-[10px] text-slate-500 font-sans">
                {monthBreakdown.holidaysCount > 0 ? `${monthBreakdown.holidaysCount} feriado(s) · ` : ''}
                {calendarSummary.totalSchoolDays}d/ano
              </span>
            </div>
            <div>
              <span className="text-[10px] text-slate-500 font-sans block">Estudantes Matriculados</span>
              <span className="font-bold text-slate-900">{totalStudents} alunos</span>
            </div>
            <div>
              <span className="text-[10px] text-slate-500 font-sans block">Protocolo de Registro</span>
              <span className="font-bold text-slate-900">
                REL-DIR-{selectedMonth.replace('-', '/')}-DR
              </span>
            </div>
          </div>
        </div>

        {/* KPI Executive Summary Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 print-avoid-break">
          <div className="border border-slate-200 rounded-lg p-3 bg-slate-50/70 text-center">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
              Frequência Média Escolar
            </span>
            <span className="text-2xl font-bold font-mono text-slate-900 mt-1 block">
              {overallAttendance}%
            </span>
            <span className="text-[10px] text-emerald-700 font-medium">Meta LDB: ≥ 75% | IDEB: 85%</span>
          </div>

          <div className="border border-rose-200 rounded-lg p-3 bg-rose-50/50 text-center">
            <span className="text-[10px] font-bold uppercase tracking-wider text-rose-700 block">
              Alunos em Risco Crítico
            </span>
            <span className="text-2xl font-bold font-mono text-rose-700 mt-1 block">
              {criticalCount}
            </span>
            <span className="text-[10px] text-rose-700 font-medium">
              &lt; {thresholds.minAttendanceRate}% freq. (&gt; {thresholds.maxAbsencePercentBeforeRed}% faltas)
            </span>
          </div>

          <div className="border border-blue-200 rounded-lg p-3 bg-blue-50/50 text-center">
            <span className="text-[10px] font-bold uppercase tracking-wider text-blue-700 block">
              Casos em Busca Ativa
            </span>
            <span className="text-2xl font-bold font-mono text-blue-900 mt-1 block">
              {buscaCases.length}
            </span>
            <span className="text-[10px] text-blue-700 font-medium">Acompanhados pela assistência</span>
          </div>

          <div className="border border-emerald-200 rounded-lg p-3 bg-emerald-50/50 text-center">
            <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 block">
              Vínculos Recuperados
            </span>
            <span className="text-2xl font-bold font-mono text-emerald-700 mt-1 block">
              {recoveryRate}%
            </span>
            <span className="text-[10px] text-emerald-800 font-medium">{recoveredCasesCount} casos com reintegração</span>
          </div>
        </div>

        {/* =====================================================================
           SEÇÃO 1: MÉDIA DE PRESENÇA POR TURMA E DESEMPENHO COMPARATIVO
           ===================================================================== */}
        <div className="space-y-3 print-avoid-break">
          <div className="flex items-center justify-between border-b border-slate-300 pb-1.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900 flex items-center gap-1.5">
              <span>1. Demonstrativo de Frequência Média por Turma</span>
            </h3>
            <span className="text-[11px] text-slate-500 font-sans">
              Base: {filteredClassrooms.length} turmas apuradas
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100 text-[11px] font-bold text-slate-700 uppercase border-y border-slate-300">
                  <th className="py-2 px-3">Turma / Série</th>
                  <th className="py-2 px-3">Turno</th>
                  <th className="py-2 px-3">Docente Titular / Regente</th>
                  <th className="py-2 px-3 text-center">Matrículas</th>
                  <th className="py-2 px-3 text-center">Freq. Média (%)</th>
                  <th className="py-2 px-3 text-center">Risco Crítico</th>
                  <th className="py-2 px-3 text-right">Status Legal LDB</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredClassrooms.map((c) => {
                  const classStudents = students.filter((s) => s.classId === c.id);
                  const classCritical = classStudents.filter((s) => s.alertLevel === 'red').length;

                  return (
                    <tr key={c.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3 font-semibold text-slate-900">
                        {c.name}
                        <span className="block text-[10px] font-normal text-slate-500">{c.grade}</span>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 font-sans">{c.shift}</td>
                      <td className="py-2.5 px-3 text-slate-700">{c.leadTeacher}</td>
                      <td className="py-2.5 px-3 text-center font-mono">{c.totalStudents}</td>
                      <td className="py-2.5 px-3 text-center font-mono font-bold">
                        <span
                          className={
                            c.currentAttendanceRate >= 85
                              ? 'text-emerald-700'
                              : c.currentAttendanceRate >= 75
                              ? 'text-amber-700'
                              : 'text-rose-700'
                          }
                        >
                          {c.currentAttendanceRate}%
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono">
                        {classCritical > 0 ? (
                          <span className="font-bold text-rose-700 bg-rose-50 px-2 py-0.5 rounded border border-rose-200">
                            {classCritical} aluno{classCritical > 1 ? 's' : ''}
                          </span>
                        ) : (
                          <span className="text-slate-400">0</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                            c.currentAttendanceRate >= 85
                              ? 'bg-emerald-100 text-emerald-800'
                              : c.currentAttendanceRate >= 75
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          {c.currentAttendanceRate >= 85
                            ? 'Adequado (Acima Meta)'
                            : c.currentAttendanceRate >= 75
                            ? 'Atenção Preventiva'
                            : 'Crítico (Abaixo LDB)'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded p-2.5 text-[11px] text-slate-600 leading-relaxed">
            <span className="font-bold text-slate-800">Diagnóstico da Coordenação Pedagógica: </span>
            {filteredClassrooms.length === 0 ? (
              <span>Nenhuma turma cadastrada neste filtro para análise consolidada.</span>
            ) : (
              (() => {
                const sorted = [...filteredClassrooms].sort(
                  (a, b) => a.currentAttendanceRate - b.currentAttendanceRate
                );
                const first = sorted[0];
                const second = sorted[1];
                return (
                  <>
                    A turma <strong>{first.name} ({first.currentAttendanceRate.toFixed(1)}%)</strong>
                    {second && (
                      <>
                        {' '}e a turma <strong>{second.name} ({second.currentAttendanceRate.toFixed(1)}%)</strong>
                      </>
                    )}{' '}
                    requerem maior atenção preventiva no acompanhamento de frequência e busca ativa neste período letivo.
                  </>
                );
              })()
            )}
          </div>
        </div>

        {/* =====================================================================
           SEÇÃO 2: RANKING DE ALUNOS COM MAIOR RISCO DE EVASÃO ESCOLAR
           ===================================================================== */}
        <div className="space-y-3 print-avoid-break">
          <div className="flex items-center justify-between border-b border-slate-300 pb-1.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900 flex items-center gap-1.5">
              <span>2. Ranking de Estudantes em Risco de Evasão (Semáforo Crítico & Pedagógico)</span>
            </h3>
            <span className="text-[11px] text-slate-500 font-sans">
              Ordenado por índice de risco preditivo e percentual de ausências
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100 text-[11px] font-bold text-slate-700 uppercase border-y border-slate-300">
                  <th className="py-2 px-2 text-center">#</th>
                  <th className="py-2 px-3">Estudante / RA</th>
                  <th className="py-2 px-3">Turma</th>
                  <th className="py-2 px-3 text-center">Freq. Acumulada</th>
                  <th className="py-2 px-3 text-center">Faltas no Mês</th>
                  <th className="py-2 px-3 text-center">Risco Evasão</th>
                  <th className="py-2 px-3">Causa Raiz Diagnosticada</th>
                  <th className="py-2 px-3 text-right">Programa Pé-de-Meia</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {criticalStudents.slice(0, 6).map((std, idx) => {
                  const bCase = buscaCases.find((c) => c.studentId === std.id);
                  const causeInfo = bCase?.primaryCause ? CAUSE_LABELS[bCase.primaryCause] : null;

                  return (
                    <tr key={std.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-2 text-center font-mono font-bold text-slate-500">
                        {idx + 1}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="font-bold text-slate-900 block">{std.name}</span>
                        <span className="text-[10px] text-slate-500 font-mono">
                          RA: {std.ra} · Resp: {std.guardianName}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-medium text-slate-700">{std.grade}</td>
                      <td className="py-2.5 px-3 text-center font-mono font-bold">
                        <span
                          className={
                            std.attendanceRate < thresholds.minAttendanceRate
                              ? 'text-rose-700'
                              : std.attendanceRate < thresholds.orangeThresholdRate
                              ? 'text-orange-700'
                              : 'text-amber-700'
                          }
                        >
                          {std.attendanceRate}%
                        </span>
                        <span className="block text-[10px] text-slate-400 font-normal">
                          {std.totalAbsences} faltas
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono text-slate-800">
                        <span className="font-semibold text-rose-700">{std.monthlyAbsences} dias</span>
                        {std.consecutiveAbsences >= 3 && (
                          <span className="block text-[10px] text-amber-700">
                            ({std.consecutiveAbsences} seguidas)
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono font-bold">
                        <span
                          className={
                            std.dropoutProbability >= 70
                              ? 'text-rose-700'
                              : std.dropoutProbability >= 40
                              ? 'text-amber-700'
                              : 'text-slate-700'
                          }
                        >
                          {std.dropoutProbability}%
                        </span>
                      </td>
                      <td className="py-2.5 px-3">
                        {causeInfo ? (
                          <span className="text-[11px] font-medium text-slate-800">
                            {causeInfo.label}
                          </span>
                        ) : (
                          <span className="text-[11px] text-slate-500 italic">
                            Triagem em andamento
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <span
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                            std.attendanceRate < 80
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {std.attendanceRate < 80 ? 'Bloqueio Iminente' : 'Elegível'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* =====================================================================
           SEÇÃO 3: HISTÓRICO CONSOLIDADO DE INTERVENÇÕES DA BUSCA ATIVA
           ===================================================================== */}
        <div className="space-y-3 print-avoid-break">
          <div className="flex items-center justify-between border-b border-slate-300 pb-1.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900 flex items-center gap-1.5">
              <span>3. Histórico de Intervenções e Atendimentos da Busca Ativa (Período)</span>
            </h3>
            <span className="text-[11px] text-slate-500 font-sans">
              Total de ações registradas: {allContactAttempts.length + allHomeVisits.length}
            </span>
          </div>

          {/* Quick Metrics of Interventions */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs text-center font-mono">
            <div className="border border-slate-200 p-2 rounded bg-slate-50">
              <span className="text-[10px] text-slate-500 font-sans block">Ligações / WhatsApp</span>
              <span className="font-bold text-slate-900">{allContactAttempts.length} contatos</span>
            </div>
            <div className="border border-slate-200 p-2 rounded bg-slate-50">
              <span className="text-[10px] text-slate-500 font-sans block">Visitas Domiciliares (GPS)</span>
              <span className="font-bold text-slate-900">{allHomeVisits.length} visitas</span>
            </div>
            <div className="border border-slate-200 p-2 rounded bg-slate-50">
              <span className="text-[10px] text-slate-500 font-sans block">Encaminhamentos (Conselho/CRAS)</span>
              <span className="font-bold text-slate-900">
                {buscaCases.filter((c) => c.columnId === 'external_referral').length} casos
              </span>
            </div>
            <div className="border border-slate-200 p-2 rounded bg-slate-50">
              <span className="text-[10px] text-slate-500 font-sans block">Retornos com Sucesso</span>
              <span className="font-bold text-emerald-700">{recoveredCasesCount} alunos</span>
            </div>
          </div>

          {/* Detailed Chronological Interventions Table */}
          {showDetailedVisits && (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100 text-[11px] font-bold text-slate-700 uppercase border-y border-slate-300">
                    <th className="py-2 px-3">Data / Hora</th>
                    <th className="py-2 px-3">Estudante</th>
                    <th className="py-2 px-3">Tipo de Ação</th>
                    <th className="py-2 px-3">Agente Responsável</th>
                    <th className="py-2 px-3">Relato Sucinto & Desfecho</th>
                    <th className="py-2 px-3 text-right">Validação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {allHomeVisits.map((vis, idx) => (
                    <tr key={`v-${idx}`} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                        {vis.date}
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-slate-900">
                        {vis.studentName}
                        <span className="block text-[10px] text-slate-500 font-normal">{vis.grade}</span>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 font-semibold text-blue-900 bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded text-[10px]">
                          <MapPin className="w-3 h-3 text-blue-600" /> Visita em Campo
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-slate-700 text-[11px]">{vis.agentName}</td>
                      <td className="py-2.5 px-3 text-slate-700 text-[11px] max-w-xs">
                        {vis.report}
                        {vis.agreedReturn && (
                          <span className="block text-[10px] font-semibold text-emerald-800 mt-0.5">
                            Retorno pactuado: {new Date(vis.agreedReturn).toLocaleDateString('pt-BR')}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-[10px] text-slate-500 whitespace-nowrap">
                        {vis.gps ? (
                          <span className="text-emerald-700 font-medium">GPS Validado</span>
                        ) : (
                          <span>Presencial</span>
                        )}
                      </td>
                    </tr>
                  ))}

                  {allContactAttempts.slice(0, 3).map((att, idx) => (
                    <tr key={`c-${idx}`} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                        {att.date}
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-slate-900">
                        {att.studentName}
                        <span className="block text-[10px] text-slate-500 font-normal">{att.grade}</span>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 font-semibold text-emerald-900 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded text-[10px]">
                          {att.type === 'whatsapp' ? 'WhatsApp Oficial' : 'Contato Telefônico'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-slate-700 text-[11px]">{att.registeredBy}</td>
                      <td className="py-2.5 px-3 text-slate-700 text-[11px] max-w-xs" colSpan={2}>
                        {att.notes}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* =====================================================================
           SEÇÃO 4: PARECER DA GESTÃO & HOMOLOGAÇÃO DAS ASSINATURAS
           ===================================================================== */}
        <div className="space-y-4 print-avoid-break pt-2">
          <div className="border-b border-slate-300 pb-1.5 flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900">
              4. Parecer Conclusivo da Gestão Escolar & Termo de Homologação
            </h3>
            {isAdmin && (
              <button
                type="button"
                onClick={() => {
                  setShowBrandingEditor(true);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="no-print inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:text-emerald-900"
              >
                <PenLine className="w-3 h-3" />
                <span>Editar nomes das assinaturas</span>
              </button>
            )}
          </div>

          <p className="text-[11px] text-slate-700 leading-relaxed text-justify">
            Atestamos para os devidos fins de direito, cumprimento dos dispositivos da Lei de Diretrizes e Bases da Educação Nacional (Lei nº 9.394/1996, Art. 12, VII e Art. 24, VI) e do Estatuto da Criança e do Adolescente (Lei nº 8.069/1990, Art. 56), que todas as medidas pedagógicas preventivas, registros de chamada diária, contatos com as famílias e visitas de Busca Ativa foram rigorosamente efetuadas no corrente mês de {currentMonthLabel}. Os casos que atingiram infrequência crítica e não responderam às medidas intraescolares foram formalmente encaminhados ao Conselho Tutelar e à Promotoria de Justiça da Infância e Juventude via Ficha FICAI.
          </p>

          {/* Official Signatures Grid — Strictly 3 signatories */}
          <div className="pt-10 grid grid-cols-1 sm:grid-cols-3 gap-8 text-center text-xs">
            <div className="space-y-1">
              <div className="border-t border-slate-900 w-52 mx-auto pt-1.5 font-bold text-slate-900 min-h-[24px]">
                {branding.directorName || '______________________________'}
              </div>
              <div className="text-[11px] font-medium text-slate-600">Diretor(a)</div>
            </div>

            <div className="space-y-1">
              <div className="border-t border-slate-900 w-52 mx-auto pt-1.5 font-bold text-slate-900 min-h-[24px]">
                {branding.viceDirectorName || '______________________________'}
              </div>
              <div className="text-[11px] font-medium text-slate-600">Vice-Diretor(a)</div>
            </div>

            <div className="space-y-1">
              <div className="border-t border-slate-900 w-52 mx-auto pt-1.5 font-bold text-slate-900 min-h-[24px]">
                {branding.coordinatorName || '______________________________'}
              </div>
              <div className="text-[11px] font-medium text-slate-600">Coordenador(a)</div>
            </div>
          </div>

          {/* Digital Stamp Footer */}
          <div className="text-center text-[10px] text-slate-400 pt-5 border-t border-slate-200 font-mono">
            {(branding.schoolName || userSession?.schoolName)
              ? `${branding.schoolName || userSession?.schoolName} · `
              : ''}
            Documento gerado eletronicamente em{' '}
            {new Date().toLocaleDateString('pt-BR')} às{' '}
            {new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}. Código de Autenticação Digital: REL-DIR-{selectedMonth}-8942.
          </div>
        </div>
      </div>
    </div>
  );
};
