import React, { useEffect, useState } from 'react';
import { ShieldCheck, AlertCircle, AlertTriangle, Flame, MessageSquare, Send, CheckCircle2, Search, ArrowRight, UserCheck, ExternalLink, Bell, SlidersHorizontal, CalendarDays } from 'lucide-react';
import { Student, AlertLevel, Classroom } from '../types';
import { StorageService, subscribeToStore } from '../services/storageService';
import { PushNotificationService } from '../services/pushNotificationService';
import { WhatsappAutomationService } from '../services/whatsappAutomationService';

interface AlertEngineModuleProps {
  students: Student[];
  classrooms?: Classroom[];
  onOpenBuscaCase: (studentId: string) => void;
  onOpenWhatsAppForStudent?: (studentId: string) => void;
  onNavigateToExternalNotifications?: () => void;
  onNavigateToThresholdSettings?: () => void;
}

export const AlertEngineModule: React.FC<AlertEngineModuleProps> = ({
  students,
  classrooms = [],
  onOpenBuscaCase,
  onOpenWhatsAppForStudent,
  onNavigateToExternalNotifications,
  onNavigateToThresholdSettings,
}) => {
  const [selectedFilter, setSelectedFilter] = useState<'all' | AlertLevel>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedGrade, setSelectedGrade] = useState<string>('all');
  const [, setStoreTick] = useState(0);

  useEffect(() => {
    return subscribeToStore(() => setStoreTick((t) => t + 1));
  }, []);

  const {
    minAttendanceRate,
    orangeThresholdRate,
    maxAbsencePercentBeforeRed,
    maxAbsencePercentBeforeOrange,
  } = StorageService.getAttendanceThresholds();
  const calendarSummary = StorageService.computeCalendarSummary();

  const availableGrades = Array.from(
    new Set([...classrooms.map((c) => c.grade), ...students.map((s) => s.grade)])
  );

  // WhatsApp dispatch modal state
  const [whatsappModalStudent, setWhatsappModalStudent] = useState<Student | null>(null);
  const [customWhatsappMessage, setCustomWhatsappMessage] = useState<string>('');
  const [messageSentToast, setMessageSentToast] = useState<string | null>(null);

  // Filter students
  const filteredStudents = students.filter((std) => {
    if (selectedFilter !== 'all' && std.alertLevel !== selectedFilter) return false;
    if (selectedGrade !== 'all' && std.grade !== selectedGrade) return false;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      return (
        std.name.toLowerCase().includes(q) ||
        std.ra.toLowerCase().includes(q) ||
        std.guardianName.toLowerCase().includes(q)
      );
    }
    return true;
  });

  // Calculate counts per level
  const greenCount = students.filter((s) => s.alertLevel === 'green').length;
  const yellowCount = students.filter((s) => s.alertLevel === 'yellow').length;
  const orangeCount = students.filter((s) => s.alertLevel === 'orange').length;
  const redCount = students.filter((s) => s.alertLevel === 'red').length;

  const handleOpenWhatsAppModal = (student: Student) => {
    setWhatsappModalStudent(student);
    setCustomWhatsappMessage(
      `Olá, ${student.guardianName}! Notamos a ausência de ${student.name.split(' ')[0]} nas aulas desta semana. Está tudo bem com vocês? A presença escolar é fundamental para o aprendizado e para os benefícios do programa Pé-de-Meia. Responda esta mensagem se precisar de apoio da escola.`
    );
  };

  const handleSendWhatsApp = () => {
    if (!whatsappModalStudent) return;
    WhatsappAutomationService.dispatchRedAlert(whatsappModalStudent, 'manual_dispatch', {
      customMessage: customWhatsappMessage,
      forceEvenIfOptOut: true,
    });
    setMessageSentToast(`Mensagem enviada com sucesso para ${whatsappModalStudent.guardianPhone} (${whatsappModalStudent.guardianName})!`);
    setWhatsappModalStudent(null);
    setTimeout(() => setMessageSentToast(null), 4000);
  };

  return (
    <div className="space-y-6">
      {/* Toast */}
      {messageSentToast && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 flex items-center gap-3 text-emerald-900 shadow-sm transition-all">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          <p className="text-sm font-medium">{messageSentToast}</p>
        </div>
      )}

      {/* Header and Explanation */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm space-y-2">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Motor de Alertas e Semáforo da LDB</h2>
            <p className="text-xs text-slate-500">
              Classificação inteligente de risco de infrequência baseada na Lei nº 9.394/96 (LDB) com disparos automatizados de intervenção.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {onNavigateToThresholdSettings && (
              <button
                onClick={onNavigateToThresholdSettings}
                className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg transition-colors flex items-center gap-1.5"
                title="Definir percentual mínimo de frequência aceitável desta escola"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-slate-600" />
                <span>Limite da Escola: {minAttendanceRate}% mín.</span>
              </button>
            )}
            {onNavigateToExternalNotifications && (
              <button
                onClick={onNavigateToExternalNotifications}
                className="px-3 py-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors flex items-center gap-1.5"
              >
                <MessageSquare className="w-3.5 h-3.5 text-emerald-600" />
                <span>Configurar Contatos & Automação WhatsApp</span>
              </button>
            )}
            <div className="text-xs text-slate-500 font-mono flex items-center gap-2">
              <span className="inline-flex items-center gap-1 text-slate-600">
                <CalendarDays className="w-3.5 h-3.5 text-emerald-600" />
                {calendarSummary.totalSchoolDays}d letivos (LDB máx. {calendarSummary.maxAllowedAbsencesLdb} faltas)
              </span>
              <span className="text-slate-300">|</span>
              <span>
                Total Monitorado: <span className="font-bold text-slate-900">{students.length} alunos</span>
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* 4 Semáforo Rule Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Verde */}
        <div
          onClick={() => setSelectedFilter(selectedFilter === 'green' ? 'all' : 'green')}
          className={`cursor-pointer bg-white rounded-xl border p-4 transition-all relative overflow-hidden ${
            selectedFilter === 'green'
              ? 'ring-2 ring-emerald-500 border-emerald-500 shadow-md'
              : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-emerald-500" />
              <span className="text-xs font-bold text-emerald-800 uppercase tracking-wider">Verde (Normal)</span>
            </div>
            <span className="text-xl font-bold font-mono text-slate-900">{greenCount}</span>
          </div>
          <p className="text-xs text-slate-600 font-medium">
            A partir de {orangeThresholdRate}% de frequência
          </p>
          <div className="mt-3 pt-3 border-t border-slate-100 text-[11px] text-slate-500">
            Ação: Manutenção do vínculo e monitoramento preventivo rotineiro.
          </div>
        </div>

        {/* Amarelo */}
        <div
          onClick={() => setSelectedFilter(selectedFilter === 'yellow' ? 'all' : 'yellow')}
          className={`cursor-pointer bg-white rounded-xl border p-4 transition-all relative overflow-hidden ${
            selectedFilter === 'yellow'
              ? 'ring-2 ring-amber-500 border-amber-500 shadow-md'
              : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-yellow-400" />
              <span className="text-xs font-bold text-amber-800 uppercase tracking-wider">Amarelo (Atenção)</span>
            </div>
            <span className="text-xl font-bold font-mono text-slate-900">{yellowCount}</span>
          </div>
          <p className="text-xs text-slate-600 font-medium">3 faltas seguidas ou 5 no mês</p>
          <div className="mt-3 pt-3 border-t border-slate-100 text-[11px] text-slate-500">
            Ação: Disparo automático de WhatsApp/SMS de acolhimento ao responsável.
          </div>
        </div>

        {/* Laranja */}
        <div
          onClick={() => setSelectedFilter(selectedFilter === 'orange' ? 'all' : 'orange')}
          className={`cursor-pointer bg-white rounded-xl border p-4 transition-all relative overflow-hidden ${
            selectedFilter === 'orange'
              ? 'ring-2 ring-orange-500 border-orange-500 shadow-md'
              : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-amber-500" />
              <span className="text-xs font-bold text-orange-800 uppercase tracking-wider">Laranja (Risco)</span>
            </div>
            <span className="text-xl font-bold font-mono text-slate-900">{orangeCount}</span>
          </div>
          <p className="text-xs text-slate-600 font-medium">
            {minAttendanceRate}% a {(orangeThresholdRate - 0.1).toFixed(1)}% de freq. ({(maxAbsencePercentBeforeOrange + 0.1).toFixed(1)}%–{maxAbsencePercentBeforeRed}% faltas)
          </p>
          <div className="mt-3 pt-3 border-t border-slate-100 text-[11px] text-slate-500">
            Ação: Notificação ao orientador pedagógico para plano de intervenção interna.
          </div>
        </div>

        {/* Vermelho */}
        <div
          onClick={() => setSelectedFilter(selectedFilter === 'red' ? 'all' : 'red')}
          className={`cursor-pointer bg-white rounded-xl border p-4 transition-all relative overflow-hidden ${
            selectedFilter === 'red'
              ? 'ring-2 ring-rose-500 border-rose-500 shadow-md'
              : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-rose-600" />
              <span className="text-xs font-bold text-rose-800 uppercase tracking-wider">Vermelho (Crítico)</span>
            </div>
            <span className="text-xl font-bold font-mono text-rose-700">{redCount}</span>
          </div>
          <p className="text-xs text-slate-600 font-medium">
            &lt; {minAttendanceRate}% de frequência (&gt; {maxAbsencePercentBeforeRed}% faltas)
          </p>
          <div className="mt-3 pt-3 border-t border-slate-100 text-[11px] text-slate-500">
            Ação: Abertura imediata de Caso no CRM de Busca Ativa e acionamento da rede.
          </div>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar por nome, RA ou responsável..."
            className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg pl-9 pr-3 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
          <select
            value={selectedGrade}
            onChange={(e) => setSelectedGrade(e.target.value)}
            className="text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800 focus:outline-none"
          >
            <option value="all">Todas as Séries</option>
            {availableGrades.map((grade) => (
              <option key={grade} value={grade}>
                {grade}
              </option>
            ))}
          </select>

          {selectedFilter !== 'all' && (
            <button
              onClick={() => setSelectedFilter('all')}
              className="text-xs text-slate-500 hover:text-slate-800 px-2 py-1.5 underline"
            >
              Limpar filtro
            </button>
          )}
        </div>
      </div>

      {/* Students Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 text-[11px] font-bold text-slate-600 uppercase tracking-wider border-b border-slate-200">
                <th className="py-3 px-4">Estudante / RA</th>
                <th className="py-3 px-4">Turma / Série</th>
                <th className="py-3 px-4 text-center">Semáforo</th>
                <th className="py-3 px-4 text-right">Taxa Freq.</th>
                <th className="py-3 px-4 text-center">Faltas Seguidas</th>
                <th className="py-3 px-4 text-center">Risco Evasão</th>
                <th className="py-3 px-4 text-right">Ação Imediata</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filteredStudents.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-400">
                    Nenhum estudante encontrado com os filtros selecionados.
                  </td>
                </tr>
              ) : (
                filteredStudents.map((std) => {
                  const alertBadge =
                    std.alertLevel === 'red'
                      ? { label: 'Vermelho (Crítico)', dot: 'bg-rose-600', text: 'text-rose-700' }
                      : std.alertLevel === 'orange'
                      ? { label: 'Laranja (Risco)', dot: 'bg-amber-500', text: 'text-orange-700' }
                      : std.alertLevel === 'yellow'
                      ? { label: 'Amarelo (Atenção)', dot: 'bg-yellow-400', text: 'text-amber-700' }
                      : { label: 'Verde (Normal)', dot: 'bg-emerald-500', text: 'text-emerald-700' };

                  return (
                    <tr key={std.id} className="hover:bg-slate-50/70 transition-colors">
                      {/* Name & Guardian */}
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{std.name}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          RA: {std.ra} · Resp: {std.guardianName} ({std.guardianPhone})
                        </div>
                      </td>

                      {/* Grade */}
                      <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                        {std.grade}
                        {std.ageDistortion && (
                          <span className="block text-[10px] text-amber-700 font-medium">
                            Defasagem Idade-Série
                          </span>
                        )}
                      </td>

                      {/* Semáforo */}
                      <td className="py-3 px-4 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5 font-medium">
                          <span className={`w-2.5 h-2.5 rounded-full ${alertBadge.dot}`} />
                          <span className={alertBadge.text}>{alertBadge.label}</span>
                        </div>
                      </td>

                      {/* Attendance Rate */}
                      <td className="py-3 px-4 text-right whitespace-nowrap font-mono font-bold">
                        <span
                          className={
                            std.attendanceRate < minAttendanceRate
                              ? 'text-rose-600'
                              : std.attendanceRate < orangeThresholdRate
                              ? 'text-amber-600'
                              : 'text-emerald-600'
                          }
                        >
                          {std.attendanceRate}%
                        </span>
                        <div className="text-[10px] text-slate-400 font-normal">
                          {std.totalAbsences} de {std.totalDays} aulas
                        </div>
                      </td>

                      {/* Consecutive */}
                      <td className="py-3 px-4 text-center whitespace-nowrap font-mono">
                        {std.consecutiveAbsences > 0 ? (
                          <span className="font-semibold text-amber-700">
                            {std.consecutiveAbsences} dias
                          </span>
                        ) : (
                          <span className="text-slate-400">0</span>
                        )}
                      </td>

                      {/* Probability */}
                      <td className="py-3 px-4 text-center whitespace-nowrap">
                        <div className="flex items-center justify-center gap-1.5 font-mono">
                          <span
                            className={`font-semibold ${
                              std.dropoutProbability >= 70
                                ? 'text-rose-600'
                                : std.dropoutProbability >= 40
                                ? 'text-amber-600'
                                : 'text-slate-600'
                            }`}
                          >
                            {std.dropoutProbability}%
                          </span>
                        </div>
                      </td>

                      {/* Action buttons */}
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1.5">
                          {std.alertLevel === 'red' ? (
                            <>
                              <button
                                onClick={() => {
                                  PushNotificationService.notifyCriticalRisk(std);
                                  setMessageSentToast(`🔔 Notificação Push de Risco Crítico disparada no celular para ${std.name}!`);
                                  setTimeout(() => setMessageSentToast(null), 4000);
                                }}
                                title="Enviar Notificação Push de Risco Crítico no celular"
                                className="p-1 text-rose-600 hover:text-white hover:bg-rose-600 border border-rose-300 rounded-lg transition-colors"
                              >
                                <Bell className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => onOpenBuscaCase(std.id)}
                                className="px-2.5 py-1 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg transition-colors flex items-center gap-1 shadow-xs"
                              >
                                <span>Busca Ativa</span>
                                <ArrowRight className="w-3 h-3" />
                              </button>
                            </>
                          ) : (
                            <button
                              onClick={() => handleOpenWhatsAppModal(std)}
                              className="px-2.5 py-1 text-xs font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors flex items-center gap-1"
                            >
                              <MessageSquare className="w-3 h-3 text-emerald-600" />
                              <span>WhatsApp</span>
                            </button>
                          )}
                          {onOpenWhatsAppForStudent && (
                            <button
                              onClick={() => onOpenWhatsAppForStudent(std.id)}
                              title="Atender no WhatsApp Web & Justificativa"
                              className="p-1 text-slate-400 hover:text-slate-700 rounded hover:bg-slate-100"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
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

      {/* WhatsApp Modal */}
      {whatsappModalStudent && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-emerald-500 text-white flex items-center justify-center font-bold">
                  <MessageSquare className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Disparo WhatsApp Oficial</h3>
                  <p className="text-xs text-slate-500">
                    Destinatário: {whatsappModalStudent.guardianName} ({whatsappModalStudent.guardianPhone})
                  </p>
                </div>
              </div>
              <button
                onClick={() => setWhatsappModalStudent(null)}
                className="text-slate-400 hover:text-slate-600 text-xs"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3">
              <div className="bg-emerald-50/50 border border-emerald-200 rounded-lg p-3 text-xs text-emerald-900 space-y-1">
                <p className="font-semibold">Modelo de Mensagem de Acolhimento EduRadar</p>
                <p className="text-[11px] text-emerald-700">
                  Integração nativa com a API Oficial do WhatsApp Business da Secretaria / Escola. Sem custo por SMS.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Conteúdo da Notificação</label>
                <textarea
                  rows={4}
                  value={customWhatsappMessage}
                  onChange={(e) => setCustomWhatsappMessage(e.target.value)}
                  className="w-full text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg p-3 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div className="text-[11px] text-slate-500">
                O responsável receberá botões interativos para justificar a ausência pelo próprio WhatsApp sem precisar de login.
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                onClick={() => setWhatsappModalStudent(null)}
                className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-800"
              >
                Cancelar
              </button>
              <button
                onClick={handleSendWhatsApp}
                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg shadow-sm flex items-center gap-1.5"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Enviar Notificação Agora</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
