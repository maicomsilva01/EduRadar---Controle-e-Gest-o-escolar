import React, { useState, useEffect, useRef } from 'react';
import { PushNotificationItem } from '../types';
import { PushNotificationService } from '../services/pushNotificationService';
import { AlertCircle, ArrowRight, Bell, CalendarDays, Clock, MessageSquare, X } from 'lucide-react';

interface PushNotificationBannerProps {
  onOpenStudentCase: (studentId: string) => void;
  onOpenWhatsAppForStudent?: (studentId: string) => void;
}

export const PushNotificationBanner: React.FC<PushNotificationBannerProps> = ({
  onOpenStudentCase,
  onOpenWhatsAppForStudent,
}) => {
  const [activeNotification, setActiveNotification] = useState<PushNotificationItem | null>(null);
  const [isLeaving, setIsLeaving] = useState<boolean>(false);
  const dismissTimerRef = useRef<number | null>(null);
  const leaveTimerRef = useRef<number | null>(null);

  const clearBannerTimers = () => {
    if (dismissTimerRef.current !== null) {
      window.clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
    if (leaveTimerRef.current !== null) {
      window.clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
  };

  useEffect(() => {
    const unsubscribe = PushNotificationService.subscribeToLiveBanners((notif) => {
      clearBannerTimers();
      setActiveNotification(notif);
      setIsLeaving(false);

      // Auto dismiss after 8 seconds
      dismissTimerRef.current = window.setTimeout(() => {
        setIsLeaving(true);
        leaveTimerRef.current = window.setTimeout(() => {
          setActiveNotification(null);
          leaveTimerRef.current = null;
        }, 300);
        dismissTimerRef.current = null;
      }, 8000);
    });

    return () => {
      clearBannerTimers();
      unsubscribe();
    };
  }, []);

  const handleDismiss = () => {
    clearBannerTimers();
    setIsLeaving(true);
    leaveTimerRef.current = window.setTimeout(() => {
      setActiveNotification(null);
      leaveTimerRef.current = null;
    }, 250);
  };

  const handleActionClick = () => {
    if (!activeNotification) return;
    PushNotificationService.markAsRead(activeNotification.id);
    onOpenStudentCase(activeNotification.studentId);
    handleDismiss();
  };

  const handleWhatsAppClick = () => {
    if (!activeNotification || !onOpenWhatsAppForStudent) return;
    PushNotificationService.markAsRead(activeNotification.id);
    onOpenWhatsAppForStudent(activeNotification.studentId);
    handleDismiss();
  };

  if (!activeNotification) return null;

  const isCalendarReminder = activeNotification.category === 'calendar_teacher_reminder';

  return (
    <div className="fixed top-4 left-1/2 -translate-x-1/2 sm:left-auto sm:right-6 sm:translate-x-0 z-50 w-[94vw] max-w-md pointer-events-auto">
      <div
        className={`bg-slate-900 text-white rounded-2xl p-4 shadow-2xl border ${
          isCalendarReminder ? 'border-emerald-500/50' : 'border-rose-500/50'
        } backdrop-blur-md transition-all duration-300 transform ${
          isLeaving ? '-translate-y-6 opacity-0 scale-95' : 'translate-y-0 opacity-100 scale-100'
        }`}
      >
        {/* Native Mobile Push Header */}
        <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-800 text-[11px] text-slate-400">
          <div className="flex items-center gap-1.5 font-medium">
            <div
              className={`w-4 h-4 rounded flex items-center justify-center text-white text-[9px] font-bold ${
                isCalendarReminder ? 'bg-emerald-600' : 'bg-rose-600'
              }`}
            >
              ER
            </div>
            <span className="text-slate-200 font-semibold tracking-wide">EDURADAR ESCOLA</span>
            <span>·</span>
            <span>{isCalendarReminder ? 'Lembrete Calendário Escolar' : 'Notificação Push Mobile'}</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[10px] text-slate-400">agora</span>
            <button
              onClick={handleDismiss}
              className="text-slate-400 hover:text-white p-0.5 rounded transition-colors"
              title="Dispensar notificação"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Notification Content */}
        <div className="space-y-2">
          <div className="flex items-start gap-2.5">
            <div
              className={`w-8 h-8 rounded-full border flex items-center justify-center shrink-0 mt-0.5 ${
                isCalendarReminder
                  ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                  : 'bg-rose-500/20 border-rose-500/40 text-rose-400'
              }`}
            >
              {isCalendarReminder ? (
                activeNotification.reminderType === 'term_end' ? (
                  <CalendarDays className="w-4 h-4" />
                ) : (
                  <Clock className="w-4 h-4" />
                )
              ) : (
                <AlertCircle className="w-4 h-4" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              {isCalendarReminder ? (
                <div className="flex items-center gap-1.5">
                  <span className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                    {activeNotification.reminderType === 'term_end'
                      ? 'Encerramento de Bimestre'
                      : 'Registro de Ponto Docente'}
                  </span>
                </div>
              ) : (
                <div className="flex items-center gap-1.5">
                  <span className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider bg-rose-500/20 text-rose-300 border border-rose-500/30">
                    Risco Crítico LDB
                  </span>
                  <span className="text-xs font-mono font-bold text-rose-400">
                    {activeNotification.attendanceRate}% freq
                  </span>
                </div>
              )}
              <h4 className="text-xs font-bold text-white mt-1 leading-snug">
                {isCalendarReminder ? activeNotification.title : activeNotification.studentName}
              </h4>
              <p className="text-[11px] text-slate-300 mt-0.5 leading-relaxed">
                {activeNotification.body}
              </p>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-2 pt-2 border-t border-slate-800">
            {isCalendarReminder ? (
              <button
                type="button"
                onClick={() => {
                  PushNotificationService.markAsRead(activeNotification.id);
                  handleDismiss();
                }}
                className="flex-1 py-1.5 px-3 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-1.5 shadow-sm"
              >
                <Bell className="w-3.5 h-3.5" />
                <span>Confirmar Leitura</span>
              </button>
            ) : (
              <>
                <button
                  onClick={handleActionClick}
                  className="flex-1 py-1.5 px-3 bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-1.5 shadow-sm"
                >
                  <span>Ver Caso na Busca Ativa</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
                {onOpenWhatsAppForStudent && (
                  <button
                    onClick={handleWhatsAppClick}
                    className="py-1.5 px-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium rounded-lg transition-colors flex items-center gap-1"
                    title="Avisar Responsável no WhatsApp"
                  >
                    <MessageSquare className="w-3.5 h-3.5 text-emerald-400" />
                    <span className="hidden sm:inline">WhatsApp</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
