import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  ReferenceLine,
} from 'recharts';
import {
  FileText,
  Info,
  BarChart3,
  Filter,
  Users,
  Calendar,
} from 'lucide-react';
import { Student, Classroom, NetworkSchool, BuscaAtivaCase, EducationStage } from '../types';
import { StorageService, subscribeToStore } from '../services/storageService';
import { CAUSE_LABELS } from '../data/mockData';

interface DashboardsModuleProps {
  students: Student[];
  classrooms: Classroom[];
  networkSchools?: NetworkSchool[];
  buscaCases: BuscaAtivaCase[];
  onNavigateToMonthlyReport?: () => void;
}

const ALERT_COLORS: Record<'green' | 'yellow' | 'orange' | 'red', { label: string; color: string }> = {
  green: { label: 'Regular (Verde)', color: '#16a34a' },
  yellow: { label: 'Atenção (Amarelo)', color: '#eab308' },
  orange: { label: 'Risco Médio (Laranja)', color: '#f97316' },
  red: { label: 'Crítico (Vermelho)', color: '#dc2626' },
};

const KANBAN_STAGE_LABELS: Record<string, string> = {
  to_contact: '1. A Contatar',
  contact_attempt: '2. Em Tentativa',
  visit_scheduled: '3. Visita em Campo',
  external_referral: '4. Encaminhamento',
  recovered: '5. Recuperado',
};

function inferStage(grade: string): EducationStage {
  const g = (grade || '').toUpperCase();
  if (g.includes('EM') || g.includes('MÉDIO') || g.includes('SÉRIE')) return 'em';
  if (/^[1-5]º/.test(g.trim())) return 'ef1';
  return 'ef2';
}

export const DashboardsModule: React.FC<DashboardsModuleProps> = ({
  students,
  classrooms,
  buscaCases,
  onNavigateToMonthlyReport,
}) => {
  const [shiftFilter, setShiftFilter] = useState<string>('all');
  const [stageFilter, setStageFilter] = useState<'all' | EducationStage>('all');
  const [, setStoreTick] = useState(0);

  useEffect(() => {
    return subscribeToStore(() => setStoreTick((t) => t + 1));
  }, []);

  const filteredClassrooms = useMemo(
    () =>
      classrooms.filter((c) => {
        if (shiftFilter !== 'all' && c.shift !== shiftFilter) return false;
        const stg = c.stage || inferStage(c.grade);
        if (stageFilter !== 'all' && stg !== stageFilter) return false;
        return true;
      }),
    [classrooms, shiftFilter, stageFilter]
  );

  const filteredClassroomIds = useMemo(
    () => new Set(filteredClassrooms.map((c) => c.id)),
    [filteredClassrooms]
  );

  const filteredStudents = useMemo(
    () =>
      students.filter((s) => {
        if (shiftFilter !== 'all' || stageFilter !== 'all') {
          if (filteredClassroomIds.has(s.classId)) return true;
          if (stageFilter !== 'all' && inferStage(s.grade) === stageFilter && shiftFilter === 'all') {
            return true;
          }
          return false;
        }
        return true;
      }),
    [students, filteredClassroomIds, shiftFilter, stageFilter]
  );

  const filteredStudentIds = useMemo(
    () => new Set(filteredStudents.map((s) => s.id)),
    [filteredStudents]
  );

  const filteredCases = useMemo(
    () => buscaCases.filter((c) => filteredStudentIds.has(c.studentId)),
    [buscaCases, filteredStudentIds]
  );

  // School thresholds & academic calendar metrics
  const { minAttendanceRate, maxAbsencePercentBeforeRed } = StorageService.getAttendanceThresholds();
  const calendarSummary = StorageService.computeCalendarSummary();
  const totalSchoolDaysYear = Math.max(1, calendarSummary.totalSchoolDays || 200);
  const legalAbsenceLimit =
    calendarSummary.maxAllowedAbsencesLdb || Math.floor(totalSchoolDaysYear * 0.25);

  const totalStudents = filteredStudents.length;
  const overallAttendance =
    totalStudents > 0
      ? (filteredStudents.reduce((acc, s) => acc + s.attendanceRate, 0) / totalStudents).toFixed(1)
      : '0.0';
  const overallAbsence =
    totalStudents > 0 ? Math.max(0, 100 - Number(overallAttendance)).toFixed(1) : '0.0';

  const criticalCount = filteredStudents.filter((s) => s.alertLevel === 'red').length;
  const recoveredCasesCount = filteredCases.filter((c) => c.columnId === 'recovered').length;
  const buscaSuccessRate =
    filteredCases.length > 0 ? Math.round((recoveredCasesCount / filteredCases.length) * 100) : 0;

  const studentsAtLdbRisk = useMemo(
    () =>
      filteredStudents
        .filter(
          (s) =>
            s.totalAbsences >= Math.round(totalSchoolDaysYear * 0.09) ||
            s.attendanceRate < minAttendanceRate
        )
        .sort((a, b) => a.attendanceRate - b.attendanceRate),
    [filteredStudents, totalSchoolDaysYear, minAttendanceRate]
  );

  // Dashboard Chart 1: Presença vs Ausência por Turma
  const classroomChartData = useMemo(
    () =>
      filteredClassrooms.map((c) => {
        const enrolled = filteredStudents.filter((s) => s.classId === c.id);
        const presenca =
          enrolled.length > 0
            ? Number(
                (enrolled.reduce((acc, s) => acc + s.attendanceRate, 0) / enrolled.length).toFixed(1)
              )
            : Number((c.currentAttendanceRate || 0).toFixed(1));
        const ausencia = Number(Math.max(0, 100 - presenca).toFixed(1));
        const criticos = enrolled.filter((s) => s.alertLevel === 'red').length;
        return {
          turma: c.name.length > 16 ? `${c.name.slice(0, 15)}…` : c.name,
          fullName: c.name,
          grade: c.grade,
          shift: c.shift,
          alunos: enrolled.length,
          presenca,
          ausencia,
          criticos,
        };
      }),
    [filteredClassrooms, filteredStudents]
  );

  // Dashboard Chart 2: Distribuição por Semáforo LDB
  const alertDistributionData = useMemo(() => {
    const levels: Array<'green' | 'yellow' | 'orange' | 'red'> = [
      'green',
      'yellow',
      'orange',
      'red',
    ];
    return levels.map((lvl) => {
      const count = filteredStudents.filter((s) => s.alertLevel === lvl).length;
      const pct = totalStudents > 0 ? Math.round((count / totalStudents) * 100) : 0;
      return {
        level: lvl,
        name: ALERT_COLORS[lvl].label,
        value: count,
        pct,
        color: ALERT_COLORS[lvl].color,
      };
    });
  }, [filteredStudents, totalStudents]);

  const activeAlertPieData = useMemo(
    () => alertDistributionData.filter((d) => d.value > 0),
    [alertDistributionData]
  );

  // Dashboard Chart 3: Funil da Busca Ativa & Principais Causas
  const buscaStageChartData = useMemo(() => {
    const stages = [
      'to_contact',
      'contact_attempt',
      'visit_scheduled',
      'external_referral',
      'recovered',
    ];
    return stages.map((st) => ({
      etapa: KANBAN_STAGE_LABELS[st],
      casos: filteredCases.filter((c) => c.columnId === st).length,
    }));
  }, [filteredCases]);

  const topCausesData = useMemo(() => {
    const counts: Record<string, number> = {};
    filteredCases.forEach((c) => {
      const key = c.primaryCause || 'other';
      counts[key] = (counts[key] || 0) + 1;
    });
    return Object.entries(counts)
      .map(([cause, count]) => ({
        cause,
        label: CAUSE_LABELS[cause]?.label || 'Outros Motivos',
        count,
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);
  }, [filteredCases]);

  // Dashboard Chart 4: Indicadores por Turno & Registros de Chamada
  const shiftSummaryData = useMemo(() => {
    const shifts: Array<'Matutino' | 'Vespertino' | 'Noturno' | 'Integral'> = [
      'Matutino',
      'Vespertino',
      'Noturno',
      'Integral',
    ];
    return shifts
      .map((shift) => {
        const shiftClasses = classrooms.filter((c) => c.shift === shift);
        const shiftClassIds = new Set(shiftClasses.map((c) => c.id));
        const shiftStudents = students.filter((s) => shiftClassIds.has(s.classId));
        if (shiftClasses.length === 0 && shiftStudents.length === 0) return null;
        const avg =
          shiftStudents.length > 0
            ? Number(
                (
                  shiftStudents.reduce((acc, s) => acc + s.attendanceRate, 0) /
                  shiftStudents.length
                ).toFixed(1)
              )
            : Number(
                (
                  shiftClasses.reduce((acc, c) => acc + c.currentAttendanceRate, 0) /
                  Math.max(1, shiftClasses.length)
                ).toFixed(1)
              );
        return {
          shift,
          turmas: shiftClasses.length,
          alunos: shiftStudents.length,
          frequencia: avg,
          criticos: shiftStudents.filter((s) => s.alertLevel === 'red').length,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
  }, [classrooms, students]);

  const totalAttendanceLogs = StorageService.getAttendanceLogs().length;

  const lowestClassroom = useMemo(() => {
    if (classroomChartData.length === 0) return null;
    return [...classroomChartData].sort((a, b) => a.presenca - b.presenca)[0];
  }, [classroomChartData]);

  return (
    <div className="space-y-6">
      {/* Header & Interactive Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-3 border-b border-slate-200">
        <div>
          <h2 className="text-lg font-bold text-slate-900">
            Painel da Escola (Direção / Coordenação)
          </h2>
          <p className="text-xs text-slate-500">
            Dashboard consolidado de frequência, distribuição de risco LDB, causas de ausência e
            efetividade da Busca Ativa.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs">
            <Filter className="w-3.5 h-3.5 text-slate-400" />
            <select
              value={shiftFilter}
              onChange={(e) => setShiftFilter(e.target.value)}
              className="bg-transparent text-slate-800 font-medium focus:outline-none"
              aria-label="Filtrar por turno"
            >
              <option value="all">Todos os Turnos</option>
              <option value="Matutino">Matutino</option>
              <option value="Vespertino">Vespertino</option>
              <option value="Noturno">Noturno</option>
              <option value="Integral">Integral</option>
            </select>
          </div>

          <div className="inline-flex items-center gap-1.5 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs">
            <Users className="w-3.5 h-3.5 text-slate-400" />
            <select
              value={stageFilter}
              onChange={(e) => setStageFilter(e.target.value as 'all' | EducationStage)}
              className="bg-transparent text-slate-800 font-medium focus:outline-none"
              aria-label="Filtrar por etapa de ensino"
            >
              <option value="all">Todas as Etapas</option>
              <option value="ef1">Ensino Fundamental I</option>
              <option value="ef2">Ensino Fundamental II</option>
              <option value="em">Ensino Médio</option>
            </select>
          </div>

          {onNavigateToMonthlyReport && (
            <button
              type="button"
              onClick={onNavigateToMonthlyReport}
              className="px-3 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              title="Gerar Relatório Consolidado Mensal para a Direção Escolar (PDF / Impressão)"
            >
              <FileText className="w-3.5 h-3.5 text-rose-600" />
              <span>Relatório Direção (PDF)</span>
            </button>
          )}
        </div>
      </div>

      {/* Top 4 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <span className="text-xs font-semibold text-slate-500 block">Taxa Geral de Presença</span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-2xl font-bold font-mono tabular-nums text-slate-900">
              {overallAttendance}%
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              ({overallAbsence}% ausência)
            </span>
          </div>
          <p className="text-[11px] text-slate-400 mt-2 font-mono tabular-nums">
            {totalStudents} aluno(s) · {filteredClassrooms.length} turma(s)
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <span className="text-xs font-semibold text-slate-500 block">
            Alunos em Semáforo Vermelho
          </span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-2xl font-bold font-mono tabular-nums text-rose-600">
              {criticalCount}
            </span>
            <span className="text-xs text-rose-700 font-medium font-mono tabular-nums">
              &lt; {minAttendanceRate}% freq. (&gt; {maxAbsencePercentBeforeRed}% faltas)
            </span>
          </div>
          <p className="text-[11px] text-slate-400 mt-2">
            Gatilho prioritário de Busca Ativa Escolar
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <span className="text-xs font-semibold text-slate-500 block">
            Eficácia da Busca Ativa
          </span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-2xl font-bold font-mono tabular-nums text-emerald-600">
              {buscaSuccessRate}%
            </span>
            <span className="text-xs font-medium text-slate-500 font-mono tabular-nums">
              ({recoveredCasesCount} de {filteredCases.length} casos)
            </span>
          </div>
          <p className="text-[11px] text-slate-400 mt-2">
            Estudantes reincorporados às aulas presenciais
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <span className="text-xs font-semibold text-slate-500 block">
            Projeção Reprovação LDB
          </span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-2xl font-bold font-mono tabular-nums text-amber-600">
              {studentsAtLdbRisk.length}
            </span>
            <span className="text-xs text-amber-700 font-medium">em alerta legal</span>
          </div>
          <p className="text-[11px] text-slate-400 mt-2 font-mono tabular-nums">
            Limite anual: {legalAbsenceLimit} faltas ({totalSchoolDaysYear} dias letivos)
          </p>
        </div>
      </div>

      {/* Dashboard Row 1: Attendance by Classroom BarChart + LDB Alert Distribution Donut */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Chart 1: Frequência e Ausência por Turma */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-emerald-600" />
                <span>Dashboard de Frequência e Ausência por Turma</span>
              </h3>
              <p className="text-xs text-slate-500">
                Comparativo percentual de presença frente à meta configurada ({minAttendanceRate}%)
                e ao piso legal LDB (75%).
              </p>
            </div>
          </div>

          {classroomChartData.length === 0 ? (
            <div className="h-64 flex items-center justify-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-lg">
              Nenhuma turma corresponde ao filtro selecionado.
            </div>
          ) : (
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={classroomChartData}
                  margin={{ top: 12, right: 16, left: -12, bottom: 8 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis
                    dataKey="turma"
                    tick={{ fontSize: 11, fill: '#475569' }}
                    axisLine={{ stroke: '#cbd5e1' }}
                    tickLine={false}
                  />
                  <YAxis
                    domain={[0, 100]}
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    unit="%"
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      fontSize: '12px',
                      borderRadius: '8px',
                      borderColor: '#e2e8f0',
                    }}
                    formatter={(value, name) => [
                      `${value ?? 0}%`,
                      name === 'presenca' ? 'Presença Média' : 'Ausência Média',
                    ]}
                    labelFormatter={(_label, payload) => {
                      const item = payload?.[0]?.payload as
                        | (typeof classroomChartData)[number]
                        | undefined;
                      return item
                        ? `${item.fullName} (${item.grade} · ${item.shift} · ${item.alunos} alunos)`
                        : '';
                    }}
                  />
                  <ReferenceLine
                    y={minAttendanceRate}
                    stroke="#059669"
                    strokeDasharray="4 4"
                    label={{
                      value: `Meta ${minAttendanceRate}%`,
                      position: 'insideTopRight',
                      fill: '#059669',
                      fontSize: 10,
                    }}
                  />
                  <ReferenceLine
                    y={75}
                    stroke="#dc2626"
                    strokeDasharray="3 3"
                    label={{
                      value: 'LDB 75%',
                      position: 'insideBottomRight',
                      fill: '#dc2626',
                      fontSize: 10,
                    }}
                  />
                  <Bar
                    dataKey="presenca"
                    name="presenca"
                    fill="#0f172a"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={36}
                  />
                  <Bar
                    dataKey="ausencia"
                    name="ausencia"
                    fill="#e11d48"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={24}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}

          {lowestClassroom && (
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs text-slate-600 flex items-start gap-2">
              <Info className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold text-slate-800">Destaque Operacional: </span>
                A turma <strong className="text-slate-900">{lowestClassroom.fullName}</strong> (
                {lowestClassroom.grade}) apresenta o maior índice de ausência no recorte atual (
                <span className="font-mono tabular-nums font-semibold text-rose-700">
                  {lowestClassroom.ausencia}%
                </span>
                , {lowestClassroom.criticos} aluno(s) em risco vermelho).
              </div>
            </div>
          )}
        </div>

        {/* Chart 2: Distribuição Semáforo LDB */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-4">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Distribuição do Alunado por Semáforo
            </h3>
            <p className="text-xs text-slate-500">
              Proporção atual dos estudantes por faixa de risco de evasão escolar.
            </p>
          </div>

          {activeAlertPieData.length === 0 ? (
            <div className="h-56 flex items-center justify-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-lg">
              Sem estudantes para compor a distribuição.
            </div>
          ) : (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={activeAlertPieData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={52}
                    outerRadius={82}
                    paddingAngle={2}
                  >
                    {activeAlertPieData.map((entry) => (
                      <Cell key={entry.level} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      fontSize: '12px',
                      borderRadius: '8px',
                      borderColor: '#e2e8f0',
                    }}
                    formatter={(value, name) => [`${value ?? 0} aluno(s)`, String(name ?? '')]}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}

          {/* Clean Tabular Breakdown */}
          <div className="divide-y divide-slate-100 text-xs">
            {alertDistributionData.map((band) => (
              <div key={band.level} className="py-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-slate-700 font-medium">
                  <span
                    className="w-2.5 h-2.5 rounded-xs shrink-0"
                    style={{ backgroundColor: band.color }}
                  />
                  <span>{band.name}</span>
                </div>
                <div className="font-mono tabular-nums text-slate-900 font-semibold">
                  {band.value} <span className="text-slate-400 font-normal">({band.pct}%)</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Dashboard Row 2: Busca Ativa Funnel + Shift & Calendar Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Busca Ativa & Root Causes */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Pipeline de Busca Ativa e Principais Causas
            </h3>
            <p className="text-xs text-slate-500">
              Volume de casos em acompanhamento por etapa do fluxo intersetorial.
            </p>
          </div>

          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={buscaStageChartData}
                layout="vertical"
                margin={{ top: 4, right: 20, left: 16, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                <XAxis
                  type="number"
                  allowDecimals={false}
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  type="category"
                  dataKey="etapa"
                  width={122}
                  tick={{ fontSize: 11, fill: '#334155' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    fontSize: '12px',
                    borderRadius: '8px',
                    borderColor: '#e2e8f0',
                  }}
                  formatter={(value) => [`${value ?? 0} caso(s)`, 'Busca Ativa']}
                />
                <Bar dataKey="casos" fill="#2563eb" radius={[0, 4, 4, 0]} barSize={20} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="pt-2 border-t border-slate-100 space-y-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
              Motivos Predominantes Identificados
            </span>
            {topCausesData.length === 0 ? (
              <p className="text-xs text-slate-400">
                Nenhum caso de Busca Ativa classificado neste filtro.
              </p>
            ) : (
              <div className="space-y-1.5 text-xs">
                {topCausesData.map((c) => (
                  <div key={c.cause} className="flex items-center justify-between">
                    <span className="text-slate-700">{c.label}</span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900">
                      {c.count} caso(s)
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Shift Performance + Academic Calendar Compliance */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Calendar className="w-4 h-4 text-blue-600" />
              <span>Frequência por Turno e Calendário Escolar</span>
            </h3>
            <p className="text-xs text-slate-500">
              Desempenho comparativo entre períodos letivos e volume de chamadas sincronizadas.
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] font-bold text-slate-500 uppercase tracking-wider bg-slate-50">
                  <th className="py-2 px-3">Turno</th>
                  <th className="py-2 px-3 text-center">Turmas</th>
                  <th className="py-2 px-3 text-center">Estudantes</th>
                  <th className="py-2 px-3 text-center">Críticos</th>
                  <th className="py-2 px-3 text-right">Freq. Média</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shiftSummaryData.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-4 text-center text-slate-400">
                      Nenhum turno cadastrado ainda.
                    </td>
                  </tr>
                ) : (
                  shiftSummaryData.map((row) => (
                    <tr key={row.shift} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3 font-semibold text-slate-900">{row.shift}</td>
                      <td className="py-2.5 px-3 text-center font-mono tabular-nums text-slate-600">
                        {row.turmas}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono tabular-nums text-slate-600">
                        {row.alunos}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono tabular-nums font-semibold text-rose-600">
                        {row.criticos}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold">
                        <span
                          className={
                            row.frequencia >= minAttendanceRate
                              ? 'text-emerald-700'
                              : row.frequencia >= 75
                              ? 'text-amber-700'
                              : 'text-rose-600'
                          }
                        >
                          {row.frequencia}%
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="grid grid-cols-3 gap-3 pt-2 border-t border-slate-100 text-xs">
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
              <span className="text-[11px] text-slate-500 block">Dias Letivos</span>
              <span className="text-base font-bold font-mono tabular-nums text-slate-900">
                {totalSchoolDaysYear} dias
              </span>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
              <span className="text-[11px] text-slate-500 block">Teto Legal LDB</span>
              <span className="text-base font-bold font-mono tabular-nums text-slate-900">
                {legalAbsenceLimit} faltas
              </span>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
              <span className="text-[11px] text-slate-500 block">Registros Chamada</span>
              <span className="text-base font-bold font-mono tabular-nums text-slate-900">
                {totalAttendanceLogs}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Projeção de Reprovação por Falta (Regra dos 25% da LDB) */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div>
          <h3 className="text-sm font-bold text-slate-900">
            Projeção Legal de Reprovação por Falta (LDB Art. 24, VI)
          </h3>
          <p className="text-xs text-slate-500">
            Exigência mínima de 75% do total de dias letivos ({totalSchoolDaysYear} dias no
            calendário escolar vigente). Alunos que ultrapassarem{' '}
            <span className="font-mono tabular-nums font-semibold text-slate-700">
              {legalAbsenceLimit} faltas
            </span>{' '}
            entram em risco de reprovação por infrequência.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] font-bold text-slate-500 uppercase tracking-wider bg-slate-50">
                <th className="py-2.5 px-3">Estudante</th>
                <th className="py-2.5 px-3">Série</th>
                <th className="py-2.5 px-3 text-center">Faltas Acumuladas</th>
                <th className="py-2.5 px-3 text-center">Faltas Restantes até Limite Legal</th>
                <th className="py-2.5 px-3 text-right">Freq. Atual</th>
                <th className="py-2.5 px-3 text-right">Diagnóstico Legal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {studentsAtLdbRisk.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-slate-500">
                    Nenhum estudante em risco de reprovação legal LDB no filtro selecionado.
                  </td>
                </tr>
              ) : (
                studentsAtLdbRisk.map((std) => {
                  const remainingAbsences = Math.max(0, legalAbsenceLimit - std.totalAbsences);

                  return (
                    <tr key={std.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3 font-semibold text-slate-900">
                        {std.name}
                        <span className="block text-[11px] font-normal text-slate-500">
                          Resp: {std.guardianName}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">{std.grade}</td>
                      <td className="py-2.5 px-3 text-center font-mono tabular-nums font-bold text-rose-600">
                        {std.totalAbsences} faltas
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono tabular-nums text-slate-700">
                        {remainingAbsences > 0 ? (
                          <span>{remainingAbsences} faltas de margem</span>
                        ) : (
                          <span className="text-rose-700 font-bold">Limite Excedido</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold">
                        <span
                          className={
                            std.attendanceRate < 75 ? 'text-rose-600' : 'text-amber-600'
                          }
                        >
                          {std.attendanceRate}%
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <span
                          className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded ${
                            std.attendanceRate < 75
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {std.attendanceRate < 75 ? 'Reprovação Iminente' : 'Risco Grave'}
                        </span>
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
  );
};
