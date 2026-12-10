import { PushNotificationItem, NotificationSettings, Student, FollowUpReminder, BuscaRecurringTask, TeacherCalendarReminderType } from '../types';

const NOTIFICATIONS_STORAGE_KEY = 'eduradar_push_notifications_v1';
const SETTINGS_STORAGE_KEY = 'eduradar_notification_settings_v1';

let activeSchoolId: string | null = null;
function scopedKey(base: string): string {
  return activeSchoolId ? `${base}__${activeSchoolId}` : `${base}__unauth`;
}

const DEFAULT_SETTINGS: NotificationSettings = {
  browserPushEnabled: true,
  soundEnabled: true,
  vibrateEnabled: true,
  alertOnCriticalOnly: true,
};

type NotificationListener = (notification: PushNotificationItem) => void;
type StoreListener = () => void;

const activeBannerListeners: Set<NotificationListener> = new Set();
const storeListeners: Set<StoreListener> = new Set();

function playNotificationChime() {
  try {
    const AudioContextClass = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();

    // Friendly 2-tone chime (D5 -> A5)
    const now = ctx.currentTime;
    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();

    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(587.33, now); // D5
    gain1.gain.setValueAtTime(0.15, now);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.28);

    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.3);

    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();

    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(880.0, now + 0.12); // A5
    gain2.gain.setValueAtTime(0.2, now + 0.12);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.5);

    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(now + 0.12);
    osc2.stop(now + 0.52);
  } catch (e) {
    console.debug('Audio chime could not play', e);
  }
}

export const PushNotificationService = {
  setActiveSchool(schoolId: string | null): void {
    activeSchoolId = schoolId ? schoolId.replace(/[^a-zA-Z0-9_-]/g, '_') : null;
    this.notifyStore();
  },

  getSettings(): NotificationSettings {
    try {
      const raw = localStorage.getItem(scopedKey(SETTINGS_STORAGE_KEY));
      return raw ? JSON.parse(raw) : DEFAULT_SETTINGS;
    } catch {
      return DEFAULT_SETTINGS;
    }
  },

  updateSettings(settings: Partial<NotificationSettings>): NotificationSettings {
    const current = this.getSettings();
    const updated = { ...current, ...settings };
    try {
      localStorage.setItem(scopedKey(SETTINGS_STORAGE_KEY), JSON.stringify(updated));
    } catch (e) {
      console.error(e);
    }
    this.notifyStore();
    return updated;
  },

  getNotifications(): PushNotificationItem[] {
    if (!activeSchoolId) return [];
    try {
      const raw = localStorage.getItem(scopedKey(NOTIFICATIONS_STORAGE_KEY));
      if (!raw) return [];
      const parsed: any[] = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];

      // Normalize any older or partial stored notifications
      return parsed.map((item) => {
        let severity: 'critical' | 'orange' | 'yellow' = item.severity;
        if (!severity) {
          if (item.priority === 'critical' || (item.attendanceRate !== undefined && item.attendanceRate < 80)) {
            severity = 'critical';
          } else if (item.attendanceRate !== undefined && item.attendanceRate < 85) {
            severity = 'orange';
          } else {
            severity = 'yellow';
          }
        }

        return {
          ...item,
          severity,
          isoDate: item.isoDate || new Date().toISOString(),
          priority: item.priority || (severity === 'critical' ? 'critical' : severity === 'orange' ? 'high' : 'info'),
          channel: item.channel || 'push_mobile',
        };
      });
    } catch {
      return [];
    }
  },

  getUnreadCount(): number {
    const list = this.getNotifications();
    return list.filter((n) => !n.read).length;
  },

  markAsRead(notificationId: string): void {
    const list = this.getNotifications();
    const updated = list.map((n) => (n.id === notificationId ? { ...n, read: true } : n));
    try {
      localStorage.setItem(scopedKey(NOTIFICATIONS_STORAGE_KEY), JSON.stringify(updated));
    } catch (e) {
      console.error(e);
    }
    this.notifyStore();
  },

  markAllAsRead(): void {
    const list = this.getNotifications();
    const updated = list.map((n) => ({ ...n, read: true }));
    try {
      localStorage.setItem(scopedKey(NOTIFICATIONS_STORAGE_KEY), JSON.stringify(updated));
    } catch (e) {
      console.error(e);
    }
    this.notifyStore();
  },

  clearAll(): void {
    try {
      localStorage.setItem(scopedKey(NOTIFICATIONS_STORAGE_KEY), JSON.stringify([]));
    } catch (e) {
      console.error(e);
    }
    this.notifyStore();
  },

  async requestBrowserPermission(): Promise<'granted' | 'denied' | 'default' | 'unsupported'> {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return 'unsupported';
    }
    try {
      const permission = await Notification.requestPermission();
      if (permission === 'granted') {
        this.updateSettings({ browserPushEnabled: true });
      }
      return permission;
    } catch {
      return 'denied';
    }
  },

  getPermissionStatus(): 'granted' | 'denied' | 'default' | 'unsupported' {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return 'unsupported';
    }
    return Notification.permission;
  },

  // Core trigger for new Critical Risk student
  notifyCriticalRisk(student: Student, customReason?: string): PushNotificationItem {
    return this.notifyRisk(student, 'critical', customReason);
  },

  // General trigger for any risk level (Critical, Orange, Yellow)
  notifyRisk(student: Student, severity: 'critical' | 'orange' | 'yellow' = 'critical', customReason?: string): PushNotificationItem {
    const settings = this.getSettings();
    const timeString = `Hoje, às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;

    const title =
      severity === 'critical'
        ? '🚨 Risco Crítico: Aluno no Semáforo Vermelho'
        : severity === 'orange'
        ? '🟠 Risco Pedagógico: Intervenção Interna'
        : '🟡 Alerta de Atenção: Faltas Recorrentes';

    const defaultAction =
      severity === 'critical'
        ? 'Aberto chamado imediato no CRM de Busca Ativa'
        : severity === 'orange'
        ? 'Ficha de intervenção enviada ao orientador pedagógico'
        : 'Mensagem de acolhimento via WhatsApp agendada';

    const body =
      customReason ||
      (severity === 'critical'
        ? `${student.name} atingiu ${student.totalAbsences} faltas (${student.attendanceRate}% freq). Busca Ativa aberta imediatamente.`
        : severity === 'orange'
        ? `${student.name} atingiu 15% de ausências não justificadas (${student.attendanceRate}% freq).`
        : `${student.name} registrou faltas consecutivas nesta semana.`);

    const item: PushNotificationItem = {
      id: `push-${Date.now()}-${student.id}`,
      title,
      body,
      timestamp: timeString,
      isoDate: new Date().toISOString(),
      studentId: student.id,
      studentName: student.name,
      grade: student.grade,
      attendanceRate: student.attendanceRate,
      totalAbsences: student.totalAbsences,
      consecutiveAbsences: student.consecutiveAbsences,
      read: false,
      severity,
      priority: severity === 'critical' ? 'critical' : severity === 'orange' ? 'high' : 'info',
      channel: 'push_mobile',
      actionTaken: defaultAction,
    };

    // 1. Save to local store
    const existing = this.getNotifications();
    const updated = [item, ...existing];
    try {
      localStorage.setItem(scopedKey(NOTIFICATIONS_STORAGE_KEY), JSON.stringify(updated));
    } catch (e) {
      console.error(e);
    }

    // 2. Play sound if enabled
    if (settings.soundEnabled) {
      playNotificationChime();
    }

    // 3. Trigger mobile vibration if supported and enabled
    if (settings.vibrateEnabled && typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate([200, 100, 200, 100, 300]);
      } catch (e) {
        console.debug('Vibrate error', e);
      }
    }

    // 4. Send real Web Notification if permitted
    if (
      settings.browserPushEnabled &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted'
    ) {
      try {
        const notif = new Notification(item.title, {
          body: item.body,
          icon: '/index.html',
          tag: item.id,
        });
        notif.onclick = () => {
          window.focus();
        };
      } catch (e) {
        console.debug('Browser native notification dispatch failed', e);
      }
    }

    // 5. Dispatch to active in-app mobile push banner listeners
    activeBannerListeners.forEach((listener) => {
      listener(item);
    });

    this.notifyStore();
    return item;
  },

  notifyFollowUpReminder(reminder: FollowUpReminder, student?: Student): PushNotificationItem {
    const timeString = `Hoje, às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
    const [yyyy, mm, dd] = reminder.absenceDate.split('-');
    const formattedDate = yyyy && mm && dd ? `${dd}/${mm}/${yyyy}` : reminder.absenceDate;

    const item: PushNotificationItem = {
      id: `push-fu-${Date.now()}-${reminder.studentId}`,
      title: `Acompanhamento ${reminder.delayHours}h — Falta Não Justificada`,
      body: `${reminder.studentName} (${reminder.grade}) completou ${reminder.delayHours}h desde a ausência de ${formattedDate}. Responsável atribuído: ${reminder.assignedRole}.`,
      timestamp: timeString,
      isoDate: new Date().toISOString(),
      studentId: reminder.studentId,
      studentName: reminder.studentName,
      grade: reminder.grade,
      attendanceRate: student?.attendanceRate ?? 85.0,
      totalAbsences: student?.totalAbsences ?? 1,
      consecutiveAbsences: student?.consecutiveAbsences,
      read: false,
      severity: 'orange',
      priority: 'high',
      channel: 'in_app',
      actionTaken: `Lembrete ${reminder.delayHours}h encaminhado para ${reminder.assignedRole}`,
    };

    const existing = this.getNotifications();
    const updated = [item, ...existing];
    try {
      localStorage.setItem(scopedKey(NOTIFICATIONS_STORAGE_KEY), JSON.stringify(updated));
    } catch (e) {
      console.error(e);
    }

    activeBannerListeners.forEach((listener) => {
      listener(item);
    });

    this.notifyStore();
    return item;
  },

  notifyBuscaReevaluationDue(
    task: BuscaRecurringTask,
    student?: Student,
    isOverdue = false
  ): PushNotificationItem {
    const settings = this.getSettings();
    const timeString = `Hoje, às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
    const dueLabel = new Date(task.nextDueAtIso).toLocaleDateString('pt-BR');
    const nextCycle = task.completedCycles + 1;

    const title = isOverdue
      ? `Reavaliação Busca Ativa Vencida — ${task.studentName}`
      : `Lembrete de Reavaliação (Ciclo #${nextCycle}) — ${task.studentName}`;

    const body = `${task.title} (a cada ${task.intervalDays} dias · previsto para ${dueLabel}). Responsável: ${task.assignedTo}.`;

    const item: PushNotificationItem = {
      id: `push-busca-rec-${Date.now()}-${task.id}`,
      title,
      body,
      timestamp: timeString,
      isoDate: new Date().toISOString(),
      studentId: task.studentId,
      studentName: task.studentName,
      grade: task.grade,
      attendanceRate: student?.attendanceRate ?? 75.0,
      totalAbsences: student?.totalAbsences ?? 10,
      consecutiveAbsences: student?.consecutiveAbsences,
      read: false,
      severity: task.priority === 'critical' || isOverdue ? 'critical' : 'orange',
      priority: task.priority === 'critical' || isOverdue ? 'critical' : 'high',
      channel: 'in_app',
      actionTaken: `Reavaliação recorrente programada para ${task.assignedTo}`,
    };

    const existing = this.getNotifications();
    const updated = [item, ...existing].slice(0, 80);
    try {
      localStorage.setItem(scopedKey(NOTIFICATIONS_STORAGE_KEY), JSON.stringify(updated));
    } catch (e) {
      console.error(e);
    }

    if (settings.soundEnabled) {
      playNotificationChime();
    }

    if (
      settings.browserPushEnabled &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted'
    ) {
      try {
        const notif = new Notification(item.title, {
          body: item.body,
          icon: '/index.html',
          tag: `busca-rec-${task.id}`,
        });
        notif.onclick = () => window.focus();
      } catch (e) {
        console.debug('Browser native notification dispatch failed', e);
      }
    }

    activeBannerListeners.forEach((listener) => {
      listener(item);
    });

    this.notifyStore();
    return item;
  },

  notifyTeacherCalendarReminder(params: {
    title: string;
    body: string;
    reminderType: TeacherCalendarReminderType;
    schoolName?: string;
    actionTaken?: string;
    tag?: string;
  }): PushNotificationItem {
    const settings = this.getSettings();
    const timeString = `Hoje, às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
    const isTermEnd = params.reminderType === 'term_end';

    const item: PushNotificationItem = {
      id: `push-cal-rem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: params.title,
      body: params.body,
      timestamp: timeString,
      isoDate: new Date().toISOString(),
      studentId: 'calendar-reminder',
      studentName: params.title,
      grade: '1º Ano EM',
      attendanceRate: 100,
      totalAbsences: 0,
      consecutiveAbsences: 0,
      read: false,
      severity: isTermEnd ? 'orange' : 'yellow',
      priority: isTermEnd ? 'high' : 'info',
      channel: 'push_mobile',
      actionTaken:
        params.actionTaken ||
        (params.schoolName
          ? `Lembrete docente · ${params.schoolName}`
          : 'Lembrete automático do Calendário Escolar'),
      category: 'calendar_teacher_reminder',
      reminderType: params.reminderType,
    };

    const existing = this.getNotifications();
    const updated = [item, ...existing].slice(0, 80);
    try {
      localStorage.setItem(scopedKey(NOTIFICATIONS_STORAGE_KEY), JSON.stringify(updated));
    } catch (e) {
      console.error(e);
    }

    if (settings.soundEnabled) {
      playNotificationChime();
    }

    if (settings.vibrateEnabled && typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate([180, 90, 180]);
      } catch (e) {
        console.debug('Vibrate error', e);
      }
    }

    if (
      settings.browserPushEnabled &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted'
    ) {
      try {
        const notif = new Notification(item.title, {
          body: item.body,
          icon: '/index.html',
          tag: params.tag || item.id,
        });
        notif.onclick = () => window.focus();
      } catch (e) {
        console.debug('Browser native notification dispatch failed', e);
      }
    }

    activeBannerListeners.forEach((listener) => {
      listener(item);
    });

    this.notifyStore();
    return item;
  },

  // Subscribe to live incoming banner notifications
  subscribeToLiveBanners(listener: NotificationListener): () => void {
    activeBannerListeners.add(listener);
    return () => {
      activeBannerListeners.delete(listener);
    };
  },

  // Subscribe to notification store changes
  subscribeToStore(listener: StoreListener): () => void {
    storeListeners.add(listener);
    return () => {
      storeListeners.delete(listener);
    };
  },

  notifyStore() {
    storeListeners.forEach((fn) => fn());
  },
};
