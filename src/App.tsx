/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Header, ActiveTab, getActiveTabLabel } from './components/Header';
import { AttendanceModule } from './components/AttendanceModule';
import { AlertEngineModule } from './components/AlertEngineModule';
import { BuscaAtivaKanban } from './components/BuscaAtivaKanban';
import { DashboardsModule } from './components/DashboardsModule';
import { PredictiveAndGeoModule } from './components/PredictiveAndGeoModule';
import { LegalReportFicai } from './components/LegalReportFicai';
import { MonthlyExecutiveReport } from './components/MonthlyExecutiveReport';
import { ExternalNotificationsModule } from './components/ExternalNotificationsModule';
import {
  OperatorsAdminModule,
  AdminSubTab,
} from './components/OperatorsAdminModule';
import { AuthLoginScreen } from './components/AuthLoginScreen';
import { BusinessModelModal } from './components/BusinessModelModal';
import { LicenseRenewalModal } from './components/LicenseRenewalModal';
import { PushNotificationBanner } from './components/PushNotificationBanner';
import { NotificationCenterModal } from './components/NotificationCenterModal';
import { GoogleMapsProviderWrapper } from './components/GoogleMapsProviderWrapper';
import { StorageService, subscribeToStore } from './services/storageService';
import { PushNotificationService } from './services/pushNotificationService';
import { AuthRbacService } from './services/authRbacService';
import { SchoolRosterSyncService } from './services/schoolRosterSyncService';
import { WhatsappAutomationService } from './services/whatsappAutomationService';
import { SchoolBackupExportService } from './services/schoolBackupExportService';
import { evaluateAndTriggerDueCalendarReminders } from './services/calendarReminderEngine';
import {
  Student,
  Classroom,
  BuscaAtivaCase,
  BuscaRecurringTask,
  NetworkSchool,
  UserSessionProfile,
  OperatorAccount,
} from './types';
import { Eye, ArrowLeft, Loader2, CalendarClock, Download, X, Building2, Layers } from 'lucide-react';

export default function App() {
  const [authInitializing, setAuthInitializing] = useState<boolean>(true);
  const [session, setSession] = useState<UserSessionProfile | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [previewOperator, setPreviewOperator] = useState<OperatorAccount | null>(null);
  const currentSessionUidRef = useRef<string | null>(null);
  const cloudSyncInFlightRef = useRef<boolean>(false);
  const [schoolOperators, setSchoolOperators] = useState<OperatorAccount[]>([]);
  const schoolOperatorsRef = useRef<OperatorAccount[]>([]);
  schoolOperatorsRef.current = schoolOperators;

  const [activeTab, setActiveTab] = useState<ActiveTab>('attendance');
  const [students, setStudents] = useState<Student[]>(() => StorageService.getStudents());
  const [classrooms, setClassrooms] = useState<Classroom[]>(() => StorageService.getClassrooms());
  const [buscaCases, setBuscaCases] = useState<BuscaAtivaCase[]>(() => StorageService.getBuscaCases());
  const [buscaRecurringTasks, setBuscaRecurringTasks] = useState<BuscaRecurringTask[]>(() =>
    StorageService.getBuscaRecurringTasks()
  );
  const [networkSchools, setNetworkSchools] = useState<NetworkSchool[]>(() => StorageService.getNetworkSchools());
  const [isOffline, setIsOffline] = useState<boolean>(() => StorageService.isOfflineMode());
  const [offlineQueueCount, setOfflineQueueCount] = useState<number>(() => StorageService.getOfflineQueueCount());
  const [businessModelOpen, setBusinessModelOpen] = useState<boolean>(false);
  const [licenseRenewalOpen, setLicenseRenewalOpen] = useState<boolean>(false);
  const [notificationModalOpen, setNotificationModalOpen] = useState<boolean>(false);
  const [unreadCount, setUnreadCount] = useState<number>(() => PushNotificationService.getUnreadCount());
  const [targetStudentForFicai, setTargetStudentForFicai] = useState<string | undefined>();
  const [targetStudentForWhatsApp, setTargetStudentForWhatsApp] = useState<string | undefined>();
  const [adminSubTabTarget, setAdminSubTabTarget] = useState<AdminSubTab | undefined>(undefined);
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState<boolean>(false);
  const [dueBackupBanner, setDueBackupBanner] = useState<
    | { mode: 'reminder'; schoolName: string; overdueDays: number; format: 'json' | 'csv' }
    | { mode: 'downloaded'; schoolName: string; fileName: string }
    | null
  >(null);
  const [onboardingDismissed, setOnboardingDismissed] = useState<boolean>(false);

  useEffect(() => {
    const handleQuotaExceeded = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', handleQuotaExceeded);
  }, []);

  // Firebase Auth listener
  useEffect(() => {
    const unsubAuth = AuthRbacService.onAuthChanged(async (firebaseUser) => {
      if (!firebaseUser) {
        currentSessionUidRef.current = null;
        SchoolRosterSyncService.clearSessionCaches();
        StorageService.setActiveSchool(null);
        setSession(null);
        setPreviewOperator(null);
        setActiveTab('attendance');
        setTargetStudentForFicai(undefined);
        setTargetStudentForWhatsApp(undefined);
        setAdminSubTabTarget(undefined);
        setNotificationModalOpen(false);
        setLicenseRenewalOpen(false);
        setBusinessModelOpen(false);
        setDueBackupBanner(null);
        setOnboardingDismissed(false);
        setAuthInitializing(false);
        return;
      }

      // Skip re-resolving if handleLoginSuccess already resolved this exact UID + session
      if (currentSessionUidRef.current?.startsWith(`${firebaseUser.uid}:`)) {
        setAuthInitializing(false);
        return;
      }

      try {
        const { session: resolved, errorMessage } = await AuthRbacService.resolveSession(firebaseUser);
        if (resolved) {
          currentSessionUidRef.current = `${resolved.uid}:${resolved.schoolId || ''}`;
          SchoolRosterSyncService.clearSessionCaches();
          StorageService.setActiveSchool(
            resolved.schoolId || null,
            resolved.schoolName || resolved.licenseInfo?.schoolName
          );
          setSession(resolved);
          setAuthError(null);
          setOnboardingDismissed(false);
        } else {
          currentSessionUidRef.current = null;
          SchoolRosterSyncService.clearSessionCaches();
          StorageService.setActiveSchool(null);
          setSession(null);
          setPreviewOperator(null);
          setActiveTab('attendance');
          setTargetStudentForFicai(undefined);
          setTargetStudentForWhatsApp(undefined);
          setDueBackupBanner(null);
          setOnboardingDismissed(false);
          if (errorMessage) setAuthError(errorMessage);
        }
      } catch (err) {
        console.error('Auth resolution error:', err);
        StorageService.setActiveSchool(null);
        setSession(null);
      } finally {
        setAuthInitializing(false);
      }
    });

    return () => unsubAuth();
  }, []);

  // Subscribe to reactive storage updates and notifications
  useEffect(() => {
    const unsubStorage = subscribeToStore(() => {
      setStudents(StorageService.getStudents());
      setClassrooms(StorageService.getClassrooms());
      setBuscaCases(StorageService.getBuscaCases());
      setBuscaRecurringTasks(StorageService.getBuscaRecurringTasks());
      setNetworkSchools(StorageService.getNetworkSchools());
      setIsOffline(StorageService.isOfflineMode());
      setOfflineQueueCount(StorageService.getOfflineQueueCount());
      setUnreadCount(PushNotificationService.getUnreadCount());
    });

    const unsubPush = PushNotificationService.subscribeToStore(() => {
      setUnreadCount(PushNotificationService.getUnreadCount());
    });

    return () => {
      unsubStorage();
      unsubPush();
    };
  }, []);

  // Real-time multi-user sync for school classrooms, students, calendar & policy (Admin -> Operators)
  useEffect(() => {
    const schoolId = session?.schoolId;
    if (!schoolId || schoolId === 'legacy-lock') return;
    const unsubRoster = SchoolRosterSyncService.subscribeSchoolRoster(
      schoolId,
      (payload) => {
        StorageService.applyRemoteSchoolRoster({
          schoolId,
          classrooms: payload.classrooms,
          students: payload.students,
          customized: payload.customized,
        });
      },
      (err) => {
        console.warn('School roster real-time listener error:', err);
      }
    );
    const unsubCalendar = SchoolRosterSyncService.subscribeSchoolCalendar(
      schoolId,
      (remoteCalendar) => {
        if (remoteCalendar) {
          StorageService.setSchoolCalendarFromRemote(remoteCalendar);
        } else {
          StorageService.recalculateAllStudentsAttendance();
        }
      },
      (err) => {
        console.warn('School calendar real-time listener error:', err);
      }
    );
    const unsubCalendarReminders = SchoolRosterSyncService.subscribeSchoolCalendarReminders(
      schoolId,
      (remConfig) => {
        if (remConfig) {
          StorageService.setSchoolCalendarRemindersFromRemote(remConfig);
        }
      },
      (err) => {
        console.warn('School calendar reminders real-time listener error:', err);
      }
    );
    const unsubRemunerationTemplates =
      SchoolRosterSyncService.subscribeSchoolRemunerationTemplates(
        schoolId,
        (tplConfig) => {
          if (tplConfig) {
            StorageService.setSchoolRemunerationTemplatesFromRemote(tplConfig);
          }
        },
        (err) => {
          console.warn('School remuneration templates real-time listener error:', err);
        }
      );
    const unsubOperators =
      session?.role === 'admin'
        ? AuthRbacService.subscribeOperators(
            session,
            (ops) => {
              setSchoolOperators(ops);
            },
            (err) => {
              console.warn('School operators real-time listener error:', err);
            }
          )
        : (() => {
            setSchoolOperators([]);
            return () => {};
          })();
    const unsubPolicy = SchoolRosterSyncService.subscribeAttendancePolicy(
      schoolId,
      (policy) => {
        if (policy) {
          StorageService.setAttendancePolicyFromRemote(policy);
        }
      },
      (err) => {
        console.warn('School attendance policy listener error:', err);
      }
    );
    const unsubBranding = SchoolRosterSyncService.subscribeReportBranding(
      schoolId,
      (branding) => {
        if (branding) {
          StorageService.setReportBrandingFromRemote(branding);
        }
      },
      (err) => {
        console.warn('School report branding listener error:', err);
      }
    );
    const unsubWhatsAppChannel = SchoolRosterSyncService.subscribeWhatsAppChannel(
      schoolId,
      (channel) => {
        if (channel) {
          WhatsappAutomationService.setChannelConfigFromRemote(channel);
        }
      },
      (err) => {
        console.warn('School WhatsApp channel listener error:', err);
      }
    );
    const unsubBuscaRecurring = SchoolRosterSyncService.subscribeBuscaRecurringTasks(
      schoolId,
      (tasks) => {
        StorageService.setBuscaRecurringTasksFromRemote(tasks);
      },
      (err) => {
        console.warn('School Busca Ativa recurring tasks listener error:', err);
      }
    );
    const unsubCloudSyncPolicy = SchoolRosterSyncService.subscribeCloudSyncPolicy(
      schoolId,
      (policy) => {
        if (policy) {
          SchoolBackupExportService.applyRemoteCloudSyncPolicy(policy);
        }
      },
      (err) => {
        console.warn('School cloud sync policy listener error:', err);
      }
    );
    const unsubAttendanceSessions = SchoolRosterSyncService.subscribeAttendanceSessions(
      schoolId,
      (sessions) => {
        StorageService.setAttendanceSessionsFromRemote(schoolId, sessions);
      },
      (err) => {
        console.warn('School attendance sessions listener error:', err);
      }
    );
    const unsubSchoolAvailability = AuthRbacService.subscribeSchoolAvailability(
      schoolId,
      (reason) => {
        void (async () => {
          currentSessionUidRef.current = null;
          SchoolRosterSyncService.clearSessionCaches();
          setPreviewOperator(null);
          setTargetStudentForFicai(undefined);
          setTargetStudentForWhatsApp(undefined);
          setAdminSubTabTarget(undefined);
          setNotificationModalOpen(false);
          setLicenseRenewalOpen(false);
          setBusinessModelOpen(false);
          setDueBackupBanner(null);
          setOnboardingDismissed(false);
          setActiveTab('attendance');
          await AuthRbacService.logout();
          StorageService.setActiveSchool(null);
          setAuthError(reason);
          setSession(null);
        })();
      }
    );
    return () => {
      unsubRoster();
      unsubCalendar();
      unsubCalendarReminders();
      unsubRemunerationTemplates();
      unsubOperators();
      unsubPolicy();
      unsubBranding();
      unsubWhatsAppChannel();
      unsubBuscaRecurring();
      unsubCloudSyncPolicy();
      unsubAttendanceSessions();
      unsubSchoolAvailability();
    };
  }, [session?.schoolId, session?.role]);

  // Check due Busca Ativa recurring reevaluations & teacher calendar reminders automatically without duplicate spam
  useEffect(() => {
    if (!session) return;
    const bootTimer = window.setTimeout(() => {
      StorageService.checkAndNotifyDueBuscaRecurringTasks(StorageService.getStudents());
      void evaluateAndTriggerDueCalendarReminders({
        session,
        calendar: StorageService.getSchoolCalendar(),
        config: StorageService.getSchoolCalendarReminders(session.schoolId),
        operators: schoolOperatorsRef.current,
      });
    }, 1800);
    const pollTimer = window.setInterval(() => {
      StorageService.checkAndNotifyDueBuscaRecurringTasks();
      void evaluateAndTriggerDueCalendarReminders({
        session,
        calendar: StorageService.getSchoolCalendar(),
        config: StorageService.getSchoolCalendarReminders(session.schoolId),
        operators: schoolOperatorsRef.current,
      });
    }, 60000);
    return () => {
      window.clearTimeout(bootTimer);
      window.clearInterval(pollTimer);
    };
  }, [session?.uid, session?.schoolId, session?.role]);

  // Debounced operational metrics sync to /schools/{schoolId} for Developer Console visibility (admin only)
  useEffect(() => {
    if (!session?.schoolId || session.role !== 'admin') return;
    const schoolId = session.schoolId;
    const timer = window.setTimeout(() => {
      const metrics = StorageService.computeOperationalMetrics();
      AuthRbacService.syncSchoolOperationalMetrics(schoolId, metrics);
    }, 900);
    return () => window.clearTimeout(timer);
  }, [session?.schoolId, session?.role, students, classrooms, buscaCases]);

  // Effective session (supports Admin previewing any Operator's scoped permissions)
  const effectiveSession: UserSessionProfile | null = useMemo(() => {
    if (!session) return null;
    if (session.role === 'admin' && previewOperator) {
      return {
        ...session,
        displayName: previewOperator.name,
        email: previewOperator.email,
        role: 'operator',
        roleTitle: previewOperator.roleTitle,
        operatorRecord: previewOperator,
        allowedModules: previewOperator.allowedModules.filter(
          (m) => m !== 'external_notifications' && m !== 'operators_admin'
        ),
        assignedClassIds: previewOperator.assignedClassIds,
      };
    }
    if (session.role === 'operator') {
      return {
        ...session,
        allowedModules: session.allowedModules.filter(
          (m) => m !== 'external_notifications' && m !== 'operators_admin'
        ),
      };
    }
    return session;
  }, [session, previewOperator]);

  // Keep activeTab within allowed modules
  useEffect(() => {
    if (!effectiveSession) return;
    if (!effectiveSession.allowedModules.includes(activeTab)) {
      setActiveTab(effectiveSession.allowedModules[0] || 'attendance');
    }
  }, [effectiveSession, activeTab]);

  // Scope classrooms when an operator has assignedClassIds configured
  const scopedClassrooms = useMemo(() => {
    if (!effectiveSession || effectiveSession.role === 'admin') return classrooms;
    if (!effectiveSession.assignedClassIds || effectiveSession.assignedClassIds.length === 0) {
      return classrooms;
    }
    const filtered = classrooms.filter((c) => effectiveSession.assignedClassIds.includes(c.id));
    return filtered.length > 0 ? filtered : classrooms;
  }, [effectiveSession, classrooms]);

  const handleLoginSuccess = (newSession: UserSessionProfile) => {
    currentSessionUidRef.current = `${newSession.uid}:${newSession.schoolId || ''}`;
    SchoolRosterSyncService.clearSessionCaches();
    StorageService.setActiveSchool(
      newSession.schoolId || null,
      newSession.schoolName || newSession.licenseInfo?.schoolName
    );
    setSession(newSession);
    setAuthError(null);
    setPreviewOperator(null);
    setTargetStudentForFicai(undefined);
    setTargetStudentForWhatsApp(undefined);
    setAdminSubTabTarget(undefined);
    setNotificationModalOpen(false);
    setLicenseRenewalOpen(false);
    setBusinessModelOpen(false);
    setDueBackupBanner(null);
    setOnboardingDismissed(false);
    setActiveTab(newSession.allowedModules[0] || 'attendance');
  };

  // Delayed admin-only evaluation of periodic school backups (after Firestore roster sync settles)
  useEffect(() => {
    if (
      !effectiveSession ||
      effectiveSession.role !== 'admin' ||
      !effectiveSession.schoolId ||
      effectiveSession.schoolId === 'legacy-lock'
    ) {
      setDueBackupBanner(null);
      return;
    }

    const timer = window.setTimeout(() => {
      try {
        const evaluation = SchoolBackupExportService.evaluateDueBackup(effectiveSession);
        if (!evaluation.isDue || !evaluation.schedule) return;

        if (evaluation.schedule.autoDownloadOnDue) {
          const entry = SchoolBackupExportService.executeScheduledBackup(effectiveSession);
          setDueBackupBanner({
            mode: 'downloaded',
            schoolName: evaluation.schoolName,
            fileName: entry.fileName,
          });
        } else {
          setDueBackupBanner({
            mode: 'reminder',
            schoolName: evaluation.schoolName,
            overdueDays: evaluation.overdueDays,
            format: evaluation.schedule.preferredFormat,
          });
        }
      } catch (err) {
        console.warn('Scheduled backup check skipped:', err);
      }
    }, 3000);

    return () => window.clearTimeout(timer);
  }, [effectiveSession]);

  // Automatic interval-based Cloud-to-Local sync & optional auto-backup for school administrators
  useEffect(() => {
    if (
      !effectiveSession ||
      effectiveSession.role !== 'admin' ||
      !effectiveSession.schoolId ||
      effectiveSession.schoolId === 'legacy-lock'
    ) {
      cloudSyncInFlightRef.current = false;
      return;
    }

    const schoolId = effectiveSession.schoolId;
    let bootTimeoutId: number | null = null;
    let fallbackAnchorMs: number | null = null;

    const checkAndRunIntervalSync = async () => {
      if (cloudSyncInFlightRef.current) return;
      if (StorageService.getActiveSchoolId() !== schoolId.replace(/[^a-zA-Z0-9_-]/g, '_')) {
        return;
      }
      const policy = SchoolBackupExportService.getCloudSyncPolicy(schoolId);
      if (!policy.enabled) return;

      let dueMs = policy.nextSyncAtIso ? Date.parse(policy.nextSyncAtIso) : Number.NaN;
      if (Number.isNaN(dueMs)) {
        if (policy.lastSyncedAtIso) {
          const lastMs = Date.parse(policy.lastSyncedAtIso);
          if (!Number.isNaN(lastMs)) {
            dueMs = lastMs + policy.intervalMinutes * 60 * 1000;
          }
        }
        if (Number.isNaN(dueMs)) {
          if (fallbackAnchorMs === null) {
            fallbackAnchorMs = Date.now() + policy.intervalMinutes * 60 * 1000;
          }
          dueMs = fallbackAnchorMs;
        }
      }

      if (Date.now() < dueMs) return;

      cloudSyncInFlightRef.current = true;
      try {
        const result = await SchoolBackupExportService.executeCloudSyncAndAutoBackup(
          effectiveSession,
          { trigger: 'interval' }
        );
        fallbackAnchorMs = Date.now() + policy.intervalMinutes * 60 * 1000;
        if (result.entry.autoBackupFileName) {
          setDueBackupBanner({
            mode: 'downloaded',
            schoolName:
              effectiveSession.schoolName ||
              effectiveSession.licenseInfo?.schoolName ||
              'Unidade Escolar',
            fileName: result.entry.autoBackupFileName,
          });
        }
      } catch (err) {
        console.warn('Automatic interval cloud sync failed:', err);
      } finally {
        cloudSyncInFlightRef.current = false;
      }
    };

    bootTimeoutId = window.setTimeout(() => {
      void checkAndRunIntervalSync();
    }, 4500);

    const intervalId = window.setInterval(() => {
      void checkAndRunIntervalSync();
    }, 30000);

    return () => {
      if (bootTimeoutId !== null) window.clearTimeout(bootTimeoutId);
      window.clearInterval(intervalId);
    };
  }, [effectiveSession]);

  const handleLogout = async () => {
    currentSessionUidRef.current = null;
    SchoolRosterSyncService.clearSessionCaches();
    setPreviewOperator(null);
    setTargetStudentForFicai(undefined);
    setTargetStudentForWhatsApp(undefined);
    setAdminSubTabTarget(undefined);
    setNotificationModalOpen(false);
    setLicenseRenewalOpen(false);
    setBusinessModelOpen(false);
    setDueBackupBanner(null);
    setOnboardingDismissed(false);
    setActiveTab('attendance');
    await AuthRbacService.logout();
    StorageService.setActiveSchool(null);
    setSession(null);
  };

  const handleOpenBuscaCase = (studentId: string) => {
    if (effectiveSession?.allowedModules.includes('kanban')) {
      setActiveTab('kanban');
    }
  };

  const handleGenerateFicaiForStudent = (studentId: string) => {
    if (effectiveSession?.allowedModules.includes('ficai')) {
      setTargetStudentForFicai(studentId);
      setActiveTab('ficai');
    }
  };

  const handleOpenWhatsAppForStudent = (studentId: string) => {
    if (
      effectiveSession?.role === 'admin' &&
      effectiveSession.allowedModules.includes('external_notifications')
    ) {
      setTargetStudentForWhatsApp(studentId);
      setActiveTab('external_notifications');
    }
  };


  if (authInitializing) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center gap-3 text-slate-600">
        <Loader2 className="w-6 h-6 animate-spin text-emerald-600" />
        <p className="text-xs font-medium">Verificando sessão no Firebase Authentication...</p>
      </div>
    );
  }

  if (!effectiveSession || !session) {
    return (
      <AuthLoginScreen
        onLoginSuccess={handleLoginSuccess}
        initialError={authError}
      />
    );
  }

  return (
    <GoogleMapsProviderWrapper>
      <div
        key={effectiveSession.schoolId || effectiveSession.uid}
        className="min-h-screen flex flex-col lg:flex-row bg-slate-50 text-slate-900 font-sans selection:bg-emerald-500 selection:text-white"
      >
        {/* Left Vertical Operations Toolbar (Admin & Operators) */}
        <Header
          activeTab={activeTab}
          setActiveTab={(tab) => {
            setAdminSubTabTarget(tab === 'operators_admin' ? 'operators' : undefined);
            setActiveTab(tab);
          }}
          isCalendarShortcutActive={
            activeTab === 'operators_admin' && adminSubTabTarget === 'calendar'
          }
          onOpenSchoolCalendar={
            effectiveSession.role === 'admin' &&
            effectiveSession.allowedModules.includes('operators_admin')
              ? () => {
                  setAdminSubTabTarget('calendar');
                  setActiveTab('operators_admin');
                }
              : undefined
          }
          isOffline={isOffline}
          offlineQueueCount={offlineQueueCount}
          onOpenBusinessModel={() => setBusinessModelOpen(true)}
          onOpenLicenseRenewal={
            session.role === 'admin' && session.licenseInfo
              ? () => setLicenseRenewalOpen(true)
              : undefined
          }
          unreadNotificationsCount={unreadCount}
          onOpenNotifications={() => setNotificationModalOpen(true)}
          session={effectiveSession}
          onLogout={handleLogout}
        />

        {/* Right Workspace Column */}
        <div className="flex-1 min-w-0 flex flex-col min-h-screen">
          {gmpQuotaExceeded && (
            <div className="no-print bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
              <span>
                Google Maps Platform quota reached. If you are the app owner, visit{' '}
                <a
                  href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline font-semibold text-amber-950 hover:text-amber-800"
                >
                  maps developer site
                </a>{' '}
                for instructions to update your account.
              </span>
            </div>
          )}

          {/* Floating Mobile Push Notification Banner */}
          <PushNotificationBanner
            onOpenStudentCase={handleOpenBuscaCase}
            onOpenWhatsAppForStudent={
              effectiveSession.role === 'admin' ? handleOpenWhatsAppForStudent : undefined
            }
          />

          {/* Admin Previewing Operator Banner */}
          {previewOperator && session.role === 'admin' && (
            <div className="no-print bg-amber-50 border-b border-amber-200 px-4 py-2 text-xs text-amber-950">
              <div className="max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Eye className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>
                    <strong>Modo Prévia de Operador:</strong> visualizando como{' '}
                    <strong>{previewOperator.name}</strong> ({previewOperator.roleTitle}) ·{' '}
                    {effectiveSession.allowedModules.length} módulo(s) liberado(s).
                  </span>
                </div>
                <button
                  onClick={() => {
                    setPreviewOperator(null);
                    setActiveTab('operators_admin');
                  }}
                  className="px-3 py-1 bg-amber-900 text-white font-semibold rounded-md hover:bg-amber-800 transition-colors inline-flex items-center gap-1.5 self-start sm:self-auto"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Voltar para Painel Administrativo</span>
                </button>
              </div>
            </div>
          )}

          {/* Slim Desktop Context Bar */}
          <div className="no-print hidden lg:flex items-center justify-between gap-8 h-14 px-8 bg-white border-b border-slate-200 shrink-0">
            <div className="flex items-center gap-2 text-xs text-slate-500 min-w-0">
              <span className="font-semibold text-slate-800 whitespace-nowrap">
                {effectiveSession.schoolName || 'EduRadar'}
              </span>
              <span aria-hidden="true">/</span>
              <span className="truncate font-medium text-slate-600">
                {activeTab === 'operators_admin' && adminSubTabTarget === 'calendar'
                  ? 'Calendário Escolar'
                  : getActiveTabLabel(activeTab)}
              </span>
            </div>

            <div className="flex items-center gap-3 text-xs text-slate-500 shrink-0">
              <span className="whitespace-nowrap">
                {effectiveSession.role === 'admin' ? 'Visão do Administrador' : 'Visão do Operador'}
              </span>
            </div>
          </div>

          {/* Main Content Viewport */}
          <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {effectiveSession.role === 'admin' &&
          !onboardingDismissed &&
          classrooms.length === 0 &&
          students.length === 0 &&
          activeTab !== 'operators_admin' && (
            <div className="no-print mb-5 rounded-xl border border-emerald-200 bg-emerald-50/90 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs text-emerald-950 shadow-2xs">
              <div className="space-y-1">
                <div className="font-bold text-sm flex items-center gap-2 text-emerald-950">
                  <Building2 className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>
                    Ambiente Exclusivo Pronto: {effectiveSession.schoolName || 'Nova Escola'}
                    {effectiveSession.adminCode ? ` (${effectiveSession.adminCode})` : ''}
                  </span>
                </div>
                <p className="text-emerald-900 leading-relaxed">
                  Sua escola iniciou com dados zerados e totalmente isolados das demais unidades. Preencha seus dados institucionais/timbre e cadastre suas turmas e alunos para começar.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setAdminSubTabTarget('settings');
                    setActiveTab('operators_admin');
                  }}
                  className="px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5"
                >
                  <Building2 className="w-3.5 h-3.5" />
                  <span>Preencher Dados da Escola</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAdminSubTabTarget('structure');
                    setActiveTab('operators_admin');
                  }}
                  className="px-3 py-2 text-xs font-semibold text-emerald-900 bg-white hover:bg-emerald-100 border border-emerald-300 rounded-lg inline-flex items-center gap-1.5"
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>Cadastrar Turmas &amp; Alunos</span>
                </button>
                <button
                  type="button"
                  onClick={() => setOnboardingDismissed(true)}
                  className="p-1.5 text-emerald-800 hover:text-emerald-950"
                  aria-label="Dispensar aviso inicial"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        {dueBackupBanner && effectiveSession.role === 'admin' && (
          <div
            className={`no-print mb-5 rounded-xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs ${
              dueBackupBanner.mode === 'downloaded'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                : 'bg-amber-50 border-amber-200 text-amber-950'
            }`}
          >
            <div className="flex items-start sm:items-center gap-2.5">
              <CalendarClock
                className={`w-4 h-4 shrink-0 mt-0.5 sm:mt-0 ${
                  dueBackupBanner.mode === 'downloaded' ? 'text-emerald-700' : 'text-amber-700'
                }`}
              />
              <div>
                {dueBackupBanner.mode === 'downloaded' ? (
                  <span>
                    <strong>Backup Periódico Concluído ({dueBackupBanner.schoolName}):</strong>{' '}
                    arquivo local salvo como{' '}
                    <span className="font-mono font-semibold">{dueBackupBanner.fileName}</span>.
                  </span>
                ) : (
                  <span>
                    <strong>Backup Periódico Pendente ({dueBackupBanner.schoolName}):</strong>{' '}
                    {dueBackupBanner.overdueDays > 0
                      ? `ciclo vencido há ${dueBackupBanner.overdueDays} dia(s)`
                      : 'ciclo programado vencido hoje'}{' '}
                    · Formato padrão {dueBackupBanner.format.toUpperCase()}.
                  </span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {dueBackupBanner.mode === 'reminder' ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const entry =
                        SchoolBackupExportService.executeScheduledBackup(effectiveSession);
                      setDueBackupBanner({
                        mode: 'downloaded',
                        schoolName: dueBackupBanner.schoolName,
                        fileName: entry.fileName,
                      });
                    }}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Baixar Backup Agora</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      SchoolBackupExportService.postponeDueBackup(effectiveSession, 24);
                      setDueBackupBanner(null);
                    }}
                    className="px-3 py-1.5 text-xs font-semibold text-amber-900 bg-white/80 hover:bg-white border border-amber-300 rounded-lg whitespace-nowrap shrink-0"
                  >
                    Adiar 24h
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setAdminSubTabTarget('backups');
                    setActiveTab('operators_admin');
                    setDueBackupBanner(null);
                  }}
                  className="px-3 py-1.5 text-xs font-semibold text-emerald-900 bg-white/80 hover:bg-white border border-emerald-300 rounded-lg whitespace-nowrap shrink-0"
                >
                  Ver Backups
                </button>
              )}
              <button
                type="button"
                onClick={() => setDueBackupBanner(null)}
                className="p-1 text-slate-600 hover:text-slate-900"
                aria-label="Fechar aviso de backup"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
        {activeTab === 'attendance' && (
          <AttendanceModule
            classrooms={scopedClassrooms}
            students={students}
            isOffline={isOffline}
            userSession={effectiveSession}
            onNavigateToAlerts={
              effectiveSession.allowedModules.includes('alerts')
                ? () => setActiveTab('alerts')
                : undefined
            }
          />
        )}

        {activeTab === 'alerts' && (
          <AlertEngineModule
            students={students}
            classrooms={classrooms}
            onOpenBuscaCase={handleOpenBuscaCase}
            onOpenWhatsAppForStudent={
              effectiveSession.role === 'admin' ? handleOpenWhatsAppForStudent : undefined
            }
            onNavigateToExternalNotifications={
              effectiveSession.role === 'admin' &&
              effectiveSession.allowedModules.includes('external_notifications')
                ? () => setActiveTab('external_notifications')
                : undefined
            }
            onNavigateToThresholdSettings={
              effectiveSession.role === 'admin'
                ? () => {
                    setAdminSubTabTarget('settings');
                    setActiveTab('operators_admin');
                  }
                : undefined
            }
          />
        )}

        {activeTab === 'kanban' && (
          <BuscaAtivaKanban
            cases={buscaCases}
            students={students}
            recurringTasks={buscaRecurringTasks}
            userSession={effectiveSession}
            onGenerateFicaiForStudent={handleGenerateFicaiForStudent}
          />
        )}

        {activeTab === 'dashboards' && (
          <DashboardsModule
            students={students}
            classrooms={classrooms}
            networkSchools={networkSchools}
            buscaCases={buscaCases}
            onNavigateToMonthlyReport={
              effectiveSession.allowedModules.includes('monthly_report')
                ? () => setActiveTab('monthly_report')
                : undefined
            }
          />
        )}

        {activeTab === 'monthly_report' && (
          <MonthlyExecutiveReport
            classrooms={classrooms}
            students={students}
            buscaCases={buscaCases}
            userSession={effectiveSession}
            onOpenBuscaCase={handleOpenBuscaCase}
            onOpenStudentFicai={handleGenerateFicaiForStudent}
          />
        )}

        {activeTab === 'external_notifications' && effectiveSession.role === 'admin' && (
          <ExternalNotificationsModule
            students={students}
            classrooms={scopedClassrooms}
            userSession={effectiveSession}
            initialSelectedStudentId={targetStudentForWhatsApp}
            onOpenBuscaCase={handleOpenBuscaCase}
          />
        )}

        {activeTab === 'predictive' && (
          <PredictiveAndGeoModule
            students={students}
            buscaCases={buscaCases}
            userSession={effectiveSession}
            onOpenStudentFicai={handleGenerateFicaiForStudent}
          />
        )}

        {activeTab === 'ficai' && (
          <LegalReportFicai
            students={students}
            classrooms={classrooms}
            buscaCases={buscaCases}
            userSession={effectiveSession}
            defaultStudentId={targetStudentForFicai}
          />
        )}

        {activeTab === 'operators_admin' && effectiveSession.role === 'admin' && (
          <OperatorsAdminModule
            adminSession={session}
            classrooms={classrooms}
            students={students}
            buscaCases={buscaCases}
            initialSubTab={adminSubTabTarget}
            onSubTabChange={(nextSubTab) => setAdminSubTabTarget(nextSubTab)}
            onNavigateToAlerts={() => setActiveTab('alerts')}
            onNavigateToReports={() => setActiveTab('monthly_report')}
            onNavigateToWhatsAppModule={
              effectiveSession.allowedModules.includes('external_notifications')
                ? () => setActiveTab('external_notifications')
                : undefined
            }
            onSessionUpdated={(updated) => setSession(updated)}
            onPreviewOperator={(op) => {
              setPreviewOperator(op);
              const firstAllowed = op.allowedModules.find(
                (m) => m !== 'external_notifications' && m !== 'operators_admin'
              );
              setActiveTab(firstAllowed || 'attendance');
            }}
          />
        )}
      </main>

      {/* Business Model & Pitch Deck Modal */}
      <BusinessModelModal
        isOpen={businessModelOpen}
        onClose={() => setBusinessModelOpen(false)}
      />

      {/* Admin 30-Day License Renewal Modal */}
      {session.role === 'admin' && session.licenseInfo && (
        <LicenseRenewalModal
          isOpen={licenseRenewalOpen}
          licenseInfo={session.licenseInfo}
          onClose={() => setLicenseRenewalOpen(false)}
          onRenewSuccess={(renewedSession) => {
            StorageService.setActiveSchool(
              renewedSession.schoolId || null,
              renewedSession.schoolName || renewedSession.licenseInfo?.schoolName
            );
            setSession(renewedSession);
          }}
        />
      )}

      {/* Teacher Push Notification Center & Mobile Simulator Modal */}
      <NotificationCenterModal
        isOpen={notificationModalOpen}
        onClose={() => setNotificationModalOpen(false)}
        onOpenStudentCase={handleOpenBuscaCase}
        students={students}
      />

          {/* Footer */}
          <footer className="no-print bg-white border-t border-slate-200 mt-12 py-6 text-xs text-slate-500">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-3">
              <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-slate-900">EduRadar</span>
                  <span>· Conectando a escola ao aluno antes que o vínculo se perca</span>
                </div>

                <div className="flex items-center gap-3 text-slate-500">
                  {effectiveSession.schoolName && (
                    <>
                      <span className="font-medium text-slate-700">{effectiveSession.schoolName}</span>
                      <span aria-hidden="true">·</span>
                    </>
                  )}
                  <span>Conforme LDB Lei nº 9.394/96 &amp; ECA Lei nº 8.069/90</span>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-slate-500 text-center sm:text-left">
                <span>
                  © {new Date().getFullYear()} Todos os direitos reservados a{' '}
                  <strong className="font-semibold text-slate-700">
                    Estefania Silva Soluções Tecnológicas
                  </strong>{' '}
                  · CNPJ: 40136807/0001-70
                </span>
                <span>
                  Desenvolvedor TI:{' '}
                  <strong className="font-semibold text-slate-700">Maicom C. da Silva</strong>
                </span>
              </div>
            </div>
          </footer>
        </div>
      </div>
    </GoogleMapsProviderWrapper>
  );
}

