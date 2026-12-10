import React, { useState, useEffect, useMemo } from 'react';
import { PushNotificationItem, NotificationSettings, Student, NotificationSeverity } from '../types';
import { PushNotificationService } from '../services/pushNotificationService';
import { StorageService } from '../services/storageService';
import {
  Bell,
  X,
  Volume2,
  VolumeX,
  Smartphone,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Send,
  Trash2,
  ArrowRight,
  ShieldAlert,
  Sparkles,
  Sliders,
  Clock,
  Filter,
  Check,
  Calendar,
} from 'lucide-react';

interface NotificationCenterModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenStudentCase: (studentId: string) => void;
  students: Student[];
}

export const NotificationCenterModal: React.FC<NotificationCenterModalProps> = ({
  isOpen,
  onClose,
  onOpenStudentCase,
  students,
}) => {
  const [activeModalTab, setActiveModalTab] = useState<'timeline' | 'settings'>('timeline');
  const [severityFilter, setSeverityFilter] = useState<'all' | NotificationSeverity>('all');

  const [notifications, setNotifications] = useState<PushNotificationItem[]>(() =>
    PushNotificationService.getNotifications()
  );
  const [settings, setSettings] = useState<NotificationSettings>(() =>
    PushNotificationService.getSettings()
  );
  const [permissionStatus, setPermissionStatus] = useState<string>(
    PushNotificationService.getPermissionStatus()
  );

  // Test push dispatch state
  const [selectedStudentForTest, setSelectedStudentForTest] = useState<string>(
    students.find((s) => s.alertLevel === 'red')?.id || students[0]?.id || ''
  );
  const [testSeverity, setTestSeverity] = useState<NotificationSeverity>('critical');
  const [testSentToast, setTestSentToast] = useState<string | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState<boolean>(false);

  useEffect(() => {
    if (students.length === 0) {
      if (selectedStudentForTest !== '') setSelectedStudentForTest('');
      return;
    }
    if (!students.some((s) => s.id === selectedStudentForTest)) {
      setSelectedStudentForTest(
        students.find((s) => s.alertLevel === 'red')?.id || students[0]?.id || ''
      );
    }
  }, [students, selectedStudentForTest]);

  useEffect(() => {
    const unsubscribe = PushNotificationService.subscribeToStore(() => {
      setNotifications(PushNotificationService.getNotifications());
      setSettings(PushNotificationService.getSettings());
      setPermissionStatus(PushNotificationService.getPermissionStatus());
    });
    return unsubscribe;
  }, []);

  const { minAttendanceRate, orangeThresholdRate } = StorageService.getAttendanceThresholds();

  const getNormalizedSeverity = (item: PushNotificationItem): NotificationSeverity => {
    if (item.severity === 'critical' || item.severity === 'orange' || item.severity === 'yellow') {
      return item.severity;
    }
    if (
      item.priority === 'critical' ||
      (item.attendanceRate !== undefined && item.attendanceRate < minAttendanceRate)
    ) {
      return 'critical';
    }
    if (item.attendanceRate !== undefined && item.attendanceRate < orangeThresholdRate) {
      return 'orange';
    }
    return 'yellow';
  };

  // Filter notifications within the last 30 days
  // (Reference date: 2026-11-07)
  const thirtyDaysAgoMs = useMemo(() => {
    return Date.now() - 30 * 24 * 60 * 60 * 1000;
  }, []);

  const last30DaysNotifications = useMemo(() => {
    return notifications.filter((item) => {
      if (!item.isoDate) return true;
      const itemTime = new Date(item.isoDate).getTime();
      return !isNaN(itemTime) ? itemTime >= thirtyDaysAgoMs : true;
    });
  }, [notifications, thirtyDaysAgoMs]);

  // Counts per severity in the 30-day window
  const countAll = last30DaysNotifications.length;
  const countCritical = last30DaysNotifications.filter((n) => getNormalizedSeverity(n) === 'critical').length;
  const countOrange = last30DaysNotifications.filter((n) => getNormalizedSeverity(n) === 'orange').length;
  const countYellow = last30DaysNotifications.filter((n) => getNormalizedSeverity(n) === 'yellow').length;

  // Filtered list based on active severity filter
  const filteredTimeline = useMemo(() => {
    if (severityFilter === 'all') return last30DaysNotifications;
    return last30DaysNotifications.filter((n) => getNormalizedSeverity(n) === severityFilter);
  }, [last30DaysNotifications, severityFilter]);

  if (!isOpen) return null;

  const handleRequestPermission = async () => {
    const res = await PushNotificationService.requestBrowserPermission();
    setPermissionStatus(res);
  };

  const handleToggleSound = () => {
    PushNotificationService.updateSettings({ soundEnabled: !settings.soundEnabled });
  };

  const handleToggleVibrate = () => {
    PushNotificationService.updateSettings({ vibrateEnabled: !settings.vibrateEnabled });
  };

  const handleToggleBrowserPush = () => {
    PushNotificationService.updateSettings({ browserPushEnabled: !settings.browserPushEnabled });
  };

  const handleTriggerTestNotification = () => {
    const std = students.find((s) => s.id === selectedStudentForTest) || students[0];
    if (!std) {
      setTestSentToast('Cadastre ou importe ao menos um estudante nesta escola para simular notificações.');
      setTimeout(() => setTestSentToast(null), 4000);
      return;
    }
    PushNotificationService.notifyRisk(
      std,
      testSeverity,
      `[ALERTA MOBILE TESTE] ${std.name} (${std.grade}) atingiu o limiar de ${
        testSeverity === 'critical'
          ? 'Risco Crítico (≥ 20% faltas)'
          : testSeverity === 'orange'
          ? 'Risco Pedagógico (15% faltas)'
          : 'Atenção (3 faltas seguidas)'
      }.`
    );
    setTestSentToast(`Notificação Push (${testSeverity.toUpperCase()}) enviada com sucesso ao dispositivo!`);
    setTimeout(() => setTestSentToast(null), 4000);
  };

  const handleMarkAllRead = () => {
    PushNotificationService.markAllAsRead();
  };

  const handleConfirmClearAll = () => {
    PushNotificationService.clearAll();
    setConfirmClearAll(false);
  };

  const unreadCount = notifications.filter((n) => !n.read).length;

  const getSeverityBadge = (severity?: string) => {
    switch (severity) {
      case 'orange':
        return {
          label: 'Risco Pedagógico',
          dot: 'bg-amber-500',
          textColor: 'text-orange-700',
          bgColor: 'bg-orange-50',
          borderColor: 'border-orange-200',
          spineNode: 'bg-amber-500 ring-4 ring-amber-100',
        };
      case 'yellow':
        return {
          label: 'Alerta de Atenção',
          dot: 'bg-yellow-400',
          textColor: 'text-amber-800',
          bgColor: 'bg-yellow-50',
          borderColor: 'border-yellow-200',
          spineNode: 'bg-yellow-400 ring-4 ring-yellow-100',
        };
      case 'critical':
      default:
        return {
          label: 'Risco Crítico (LDB)',
          dot: 'bg-rose-600',
          textColor: 'text-rose-700',
          bgColor: 'bg-rose-50',
          borderColor: 'border-rose-200',
          spineNode: 'bg-rose-600 ring-4 ring-rose-100',
        };
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl max-w-2xl w-full p-6 sm:p-7 shadow-2xl border border-slate-200 max-h-[92vh] overflow-y-auto space-y-5">
        {/* Modal Header */}
        <div className="flex items-start justify-between pb-3 border-b border-slate-200">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center font-bold shadow-sm">
              <Bell className="w-5 h-5 text-rose-400" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-slate-900">
                  Central de Notificações Push do Professor
                </h3>
                {unreadCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 text-[11px] font-bold">
                    {unreadCount} nova{unreadCount > 1 ? 's' : ''}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500">
                Histórico temporal de alertas de infrequência e riscos da LDB recebidos no celular.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600 p-1 rounded-lg hover:bg-slate-100 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Top Segmented Navigation Tabs */}
        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
          <button
            onClick={() => setActiveModalTab('timeline')}
            className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-1.5 ${
              activeModalTab === 'timeline'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Clock className="w-3.5 h-3.5 text-rose-600" />
            <span>Linha do Tempo (Últimos 30 Dias)</span>
            <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-slate-200 text-slate-700">
              {countAll}
            </span>
          </button>

          <button
            onClick={() => setActiveModalTab('settings')}
            className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-1.5 ${
              activeModalTab === 'settings'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Sliders className="w-3.5 h-3.5 text-blue-600" />
            <span>Configurações & Dispositivo Mobile</span>
          </button>
        </div>

        {/* Test Feedback Toast */}
        {testSentToast && (
          <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl p-3 text-xs flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span className="font-medium">{testSentToast}</span>
          </div>
        )}

        {activeModalTab === 'timeline' ? (
          /* =========================================================================
             1. VISUALIZAÇÃO DE LINHA DO TEMPO (ÚLTIMOS 30 DIAS) COM FILTROS DE RISCO
             ========================================================================= */
          <div className="space-y-4">
            {/* Filter by Risk Severity Bar */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-slate-700 flex items-center gap-1.5">
                  <Filter className="w-3.5 h-3.5 text-slate-500" />
                  <span>Filtrar Linha do Tempo por Gravidade:</span>
                </span>
                <span className="text-[11px] text-slate-400">
                  Janela: Últimos 30 dias letivos
                </span>
              </div>

              {/* Segmented Risk Filter Buttons */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {/* All */}
                <button
                  onClick={() => setSeverityFilter('all')}
                  className={`py-1.5 px-2.5 rounded-lg text-xs font-semibold border transition-all flex items-center justify-between ${
                    severityFilter === 'all'
                      ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <span>Todos os Riscos</span>
                  <span className="font-mono text-[10px] ml-1">{countAll}</span>
                </button>

                {/* Critical (Red) */}
                <button
                  onClick={() => setSeverityFilter('critical')}
                  className={`py-1.5 px-2.5 rounded-lg text-xs font-semibold border transition-all flex items-center justify-between ${
                    severityFilter === 'critical'
                      ? 'bg-rose-600 text-white border-rose-600 shadow-xs'
                      : 'bg-white text-rose-800 border-rose-200 hover:bg-rose-50'
                  }`}
                >
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-rose-600 shrink-0" />
                    <span>Crítico</span>
                  </span>
                  <span className="font-mono text-[10px] ml-1">{countCritical}</span>
                </button>

                {/* Orange (Pedagogical) */}
                <button
                  onClick={() => setSeverityFilter('orange')}
                  className={`py-1.5 px-2.5 rounded-lg text-xs font-semibold border transition-all flex items-center justify-between ${
                    severityFilter === 'orange'
                      ? 'bg-orange-600 text-white border-orange-600 shadow-xs'
                      : 'bg-white text-orange-800 border-orange-200 hover:bg-orange-50'
                  }`}
                >
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
                    <span>Pedagógico</span>
                  </span>
                  <span className="font-mono text-[10px] ml-1">{countOrange}</span>
                </button>

                {/* Yellow (Attention) */}
                <button
                  onClick={() => setSeverityFilter('yellow')}
                  className={`py-1.5 px-2.5 rounded-lg text-xs font-semibold border transition-all flex items-center justify-between ${
                    severityFilter === 'yellow'
                      ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                      : 'bg-white text-amber-900 border-yellow-300 hover:bg-yellow-50'
                  }`}
                >
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-yellow-400 shrink-0" />
                    <span>Atenção</span>
                  </span>
                  <span className="font-mono text-[10px] ml-1">{countYellow}</span>
                </button>
              </div>
            </div>

            {/* Actions summary line */}
            <div className="flex items-center justify-between text-xs text-slate-500 px-1">
              <span>
                Mostrando <strong className="text-slate-800">{filteredTimeline.length}</strong> notificações
                {severityFilter !== 'all' && ` filtradas por gravidade`}
              </span>
              <div className="flex items-center gap-3">
                {unreadCount > 0 && (
                  <button
                    onClick={handleMarkAllRead}
                    className="text-slate-600 hover:text-slate-900 underline text-[11px]"
                  >
                    Marcar todas como lidas
                  </button>
                )}
                {notifications.length > 0 && (
                  confirmClearAll ? (
                    <span className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleConfirmClearAll}
                        className="px-2 py-0.5 rounded bg-rose-600 text-white font-semibold hover:bg-rose-700 text-[11px]"
                      >
                        Confirmar limpeza
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClearAll(false)}
                        className="px-2 py-0.5 rounded bg-slate-200 text-slate-700 hover:bg-slate-300 text-[11px]"
                      >
                        Cancelar
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmClearAll(true)}
                      className="text-rose-600 hover:text-rose-800 text-[11px] flex items-center gap-1"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Limpar tudo</span>
                    </button>
                  )
                )}
              </div>
            </div>

            {/* Timeline Vertical Track */}
            {filteredTimeline.length === 0 ? (
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-8 text-center space-y-2">
                <AlertCircle className="w-8 h-8 text-slate-400 mx-auto" />
                <p className="text-xs font-medium text-slate-700">
                  Nenhuma notificação push registrada para esta gravidade nos últimos 30 dias.
                </p>
                <button
                  onClick={() => setSeverityFilter('all')}
                  className="text-xs text-emerald-700 hover:underline font-semibold"
                >
                  Limpar filtro e ver todas as notificações
                </button>
              </div>
            ) : (
              <div className="relative pl-6 sm:pl-8 border-l-2 border-slate-200 ml-3 sm:ml-4 space-y-6 pt-2 pb-2">
                {filteredTimeline.map((item) => {
                  const isCalRem = item.category === 'calendar_teacher_reminder';
                  const badge = isCalRem
                    ? {
                        label:
                          item.reminderType === 'term_end'
                            ? 'Lembrete · Encerramento de Bimestre'
                            : 'Lembrete · Ponto Docente',
                        dot: 'bg-emerald-600',
                        textColor: 'text-emerald-800',
                        bgColor: 'bg-emerald-50',
                        borderColor: 'border-emerald-200',
                        spineNode: 'bg-emerald-600 ring-4 ring-emerald-100',
                      }
                    : getSeverityBadge(getNormalizedSeverity(item));

                  return (
                    <div key={item.id} className="relative group">
                      {/* Node on the Timeline Spine */}
                      <div
                        className={`absolute -left-[31px] sm:-left-[39px] top-1.5 w-4 h-4 rounded-full ${badge.spineNode} transition-transform group-hover:scale-125`}
                      />

                      {/* Timeline Card */}
                      <div
                        className={`border rounded-xl p-4 transition-all space-y-2.5 ${
                          item.read
                            ? 'bg-white border-slate-200 text-slate-600'
                            : isCalRem
                              ? 'bg-white border-emerald-300 shadow-sm ring-1 ring-emerald-200'
                              : 'bg-white border-rose-300 shadow-sm ring-1 ring-rose-200'
                        }`}
                      >
                        {/* Card Header: Timestamp & Severity */}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span
                              className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded border inline-flex items-center gap-1 ${badge.bgColor} ${badge.textColor} ${badge.borderColor}`}
                            >
                              <span className={`w-1.5 h-1.5 rounded-full ${badge.dot}`} />
                              <span>{badge.label}</span>
                            </span>

                            {!item.read && (
                              <span
                                className={`w-2 h-2 rounded-full ${
                                  isCalRem ? 'bg-emerald-600' : 'bg-rose-600'
                                }`}
                                title="Não lida"
                              />
                            )}
                          </div>

                          <div className="flex items-center gap-1 text-[11px] font-mono text-slate-400">
                            <Clock className="w-3 h-3 text-slate-400" />
                            <span>{item.timestamp}</span>
                          </div>
                        </div>

                        {/* Title and Description */}
                        <div>
                          <h4 className="text-xs font-bold text-slate-900">
                            {isCalRem ? (
                              item.title
                            ) : (
                              <>
                                {item.studentName}{' '}
                                <span className="text-[11px] font-normal text-slate-500">
                                  ({item.grade})
                                </span>
                              </>
                            )}
                          </h4>
                          <p className="text-xs text-slate-700 mt-1 leading-relaxed">
                            {item.body}
                          </p>
                        </div>

                        {/* Quantitative Metrics Bar (only for student alerts) */}
                        {!isCalRem && (
                          <div className="grid grid-cols-3 gap-2 py-1.5 px-2 bg-slate-50 rounded-lg text-center text-xs font-mono border border-slate-100">
                            <div>
                              <span className="text-[10px] text-slate-400 block font-sans">Frequência</span>
                              <span
                                className={`font-bold tabular-nums ${
                                  item.attendanceRate < minAttendanceRate
                                    ? 'text-rose-600'
                                    : item.attendanceRate < orangeThresholdRate
                                    ? 'text-amber-600'
                                    : 'text-slate-800'
                                }`}
                              >
                                {item.attendanceRate}%
                              </span>
                            </div>
                            <div>
                              <span className="text-[10px] text-slate-400 block font-sans">Total Faltas</span>
                              <span className="font-bold tabular-nums text-slate-900">
                                {item.totalAbsences}
                              </span>
                            </div>
                            <div>
                              <span className="text-[10px] text-slate-400 block font-sans">Faltas Seguidas</span>
                              <span className="font-bold tabular-nums text-slate-900">
                                {item.consecutiveAbsences || 0} dias
                              </span>
                            </div>
                          </div>
                        )}

                        {/* Action Taken Micro-label */}
                        {item.actionTaken && (
                          <div className="text-[11px] text-slate-600 flex items-center gap-1.5 pt-0.5">
                            <span className="font-semibold text-slate-800">
                              {isCalRem ? 'Origem:' : 'Ação Deflagrada:'}
                            </span>
                            <span className="text-slate-600">{item.actionTaken}</span>
                          </div>
                        )}

                        {/* Card Actions Footer */}
                        <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
                          {isCalRem ? (
                            <span className="text-[11px] text-slate-500 flex items-center gap-1">
                              <Calendar className="w-3.5 h-3.5 text-emerald-600" />
                              <span>Calendário Escolar</span>
                            </span>
                          ) : (
                            <button
                              onClick={() => {
                                PushNotificationService.markAsRead(item.id);
                                onOpenStudentCase(item.studentId);
                                onClose();
                              }}
                              className="font-semibold text-rose-700 hover:text-rose-900 flex items-center gap-1 transition-colors"
                            >
                              <span>Abrir Prontuário na Busca Ativa</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          )}

                          {!item.read && (
                            <button
                              onClick={() => PushNotificationService.markAsRead(item.id)}
                              className="text-[11px] text-slate-500 hover:text-slate-800 flex items-center gap-1"
                            >
                              <Check className="w-3 h-3 text-emerald-600" />
                              <span>Marcar lida</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          /* =========================================================================
             2. CONFIGURAÇÕES DE DISPOSITIVO MOBILE & SIMULADOR DE TESTES
             ========================================================================= */
          <div className="space-y-4">
            {/* Browser / Mobile Permission Banner */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <Smartphone className="w-4 h-4 text-slate-600" />
                    <span>Web Push & Notificações de Sistema</span>
                  </span>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {permissionStatus === 'granted'
                      ? 'Permissão concedida: o navegador enviará notificações mesmo com a aba em segundo plano.'
                      : permissionStatus === 'denied'
                      ? 'Notificações do navegador bloqueadas. O sistema exibirá o alerta mobile flutuante in-app.'
                      : 'Habilite para receber os avisos na tela de bloqueio e barra de status do seu celular.'}
                  </p>
                </div>

                {permissionStatus !== 'granted' && (
                  <button
                    onClick={handleRequestPermission}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shadow-xs"
                  >
                    Permitir no Celular
                  </button>
                )}
              </div>

              {/* Settings Toggles */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-slate-200 text-xs">
                {/* Sound Toggle */}
                <button
                  onClick={handleToggleSound}
                  className={`p-2.5 rounded-lg border flex items-center justify-between transition-colors ${
                    settings.soundEnabled
                      ? 'bg-white border-slate-300 text-slate-800'
                      : 'bg-slate-100 border-slate-200 text-slate-400'
                  }`}
                >
                  <span className="font-medium">Chime Sonoro</span>
                  {settings.soundEnabled ? (
                    <Volume2 className="w-4 h-4 text-emerald-600" />
                  ) : (
                    <VolumeX className="w-4 h-4 text-slate-400" />
                  )}
                </button>

                {/* Vibrate Toggle */}
                <button
                  onClick={handleToggleVibrate}
                  className={`p-2.5 rounded-lg border flex items-center justify-between transition-colors ${
                    settings.vibrateEnabled
                      ? 'bg-white border-slate-300 text-slate-800'
                      : 'bg-slate-100 border-slate-200 text-slate-400'
                  }`}
                >
                  <span className="font-medium">Vibração Mobile</span>
                  <span
                    className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                      settings.vibrateEnabled ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-500'
                    }`}
                  >
                    {settings.vibrateEnabled ? 'ATIVO' : 'DESAT.'}
                  </span>
                </button>

                {/* Push Native Toggle */}
                <button
                  onClick={handleToggleBrowserPush}
                  className={`p-2.5 rounded-lg border flex items-center justify-between transition-colors ${
                    settings.browserPushEnabled
                      ? 'bg-white border-slate-300 text-slate-800'
                      : 'bg-slate-100 border-slate-200 text-slate-400'
                  }`}
                >
                  <span className="font-medium">Web Push</span>
                  <span
                    className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                      settings.browserPushEnabled ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-500'
                    }`}
                  >
                    {settings.browserPushEnabled ? 'SIM' : 'NÃO'}
                  </span>
                </button>
              </div>
            </div>

            {/* Live Simulator: Test Push Dispatch with Severity Choice */}
            <div className="bg-rose-50/60 border border-rose-200 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-rose-950 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-rose-600" />
                  <span>Simulador de Notificação Push de Campo</span>
                </span>
                <span className="text-[10px] text-rose-700 font-mono">Disparo Imediato</span>
              </div>

              <div className="space-y-2">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Selecionar Estudante
                    </label>
                    <select
                      value={selectedStudentForTest}
                      onChange={(e) => setSelectedStudentForTest(e.target.value)}
                      disabled={students.length === 0}
                      className="w-full text-xs bg-white border border-rose-200 rounded-lg p-2 text-slate-800 disabled:bg-slate-100 disabled:text-slate-400"
                    >
                      {students.length === 0 ? (
                        <option value="">Nenhum estudante cadastrado nesta escola</option>
                      ) : (
                        students.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name} ({s.grade} — {s.attendanceRate}%)
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Gravidade do Alerta
                    </label>
                    <select
                      value={testSeverity}
                      onChange={(e) => setTestSeverity(e.target.value as NotificationSeverity)}
                      className="w-full text-xs bg-white border border-rose-200 rounded-lg p-2 text-slate-800 font-medium"
                    >
                      <option value="critical">🔴 Risco Crítico (≥ 20% faltas)</option>
                      <option value="orange">🟠 Risco Pedagógico (15% faltas)</option>
                      <option value="yellow">🟡 Alerta de Atenção (3 faltas seguidas)</option>
                    </select>
                  </div>
                </div>

                <div className="pt-1 flex justify-end">
                  <button
                    type="button"
                    disabled={students.length === 0}
                    onClick={handleTriggerTestNotification}
                    className="w-full sm:w-auto px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:bg-slate-300 disabled:cursor-not-allowed rounded-lg transition-colors flex items-center justify-center gap-1.5 shadow-xs whitespace-nowrap"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Disparar Push Agora para o Celular</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Modal Bottom Footer */}
        <div className="flex items-center justify-between pt-2 border-t border-slate-100">
          <div className="text-[11px] text-slate-400">
            EduRadar Mobile Push Service · Sincronizado com a Lei nº 9.394/96 (LDB)
          </div>
          <button
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
          >
            Fechar Painel
          </button>
        </div>
      </div>
    </div>
  );
};
