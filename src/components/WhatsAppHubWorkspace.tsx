import React, { useState, useEffect, useMemo } from 'react';
import QRCode from 'qrcode';
import {
  Smartphone,
  QrCode,
  Building2,
  Search,
  Send,
  Sparkles,
  Check,
  CheckCheck,
  Clock,
  XCircle,
  Copy,
  RefreshCw,
  ExternalLink,
  UserCheck,
  Phone,
  ShieldCheck,
  AlertTriangle,
  CheckSquare,
  Square,
  Edit3,
  MessageSquarePlus,
  ChevronDown,
  ChevronUp,
  Unlink,
  Bot,
  Loader2,
  ArrowRight,
  X,
  Save,
  Calendar,
  FileCheck2,
  Bus,
  PhoneCall,
  CheckCircle2,
} from 'lucide-react';
import {
  Classroom,
  SchoolWhatsAppChannelConfig,
  StructuredMessageCategory,
  Student,
  UserSessionProfile,
  WhatsAppConnectionMode,
  WhatsAppDispatchLog,
} from '../types';
import {
  STRUCTURED_AGENT_CATEGORIES,
  WhatsappAutomationService,
  buildWhatsAppWebUrl,
  formatBrazilianPhone,
  isValidBrazilianPhone,
} from '../services/whatsappAutomationService';
import { SchoolRosterSyncService } from '../services/schoolRosterSyncService';
import { StorageService } from '../services/storageService';

interface WhatsAppHubWorkspaceProps {
  students: Student[];
  classrooms: Classroom[];
  logs: WhatsAppDispatchLog[];
  userSession?: UserSessionProfile | null;
  initialSelectedStudentId?: string;
  onEditStudentContact?: (student: Student) => void;
  onOpenBuscaCase?: (studentId: string) => void;
  onNotify?: (text: string, type?: 'success' | 'warning') => void;
}

interface OfficialServerStatus {
  configured: boolean;
  apiVersion: string;
  defaultPhoneNumberIdConfigured: boolean;
}

function generatePairingCode(seed: string): string {
  const clean = seed.replace(/[^A-Z0-9]/gi, '').toUpperCase();
  const base = (clean + 'EDURADAR8429').slice(0, 8);
  return `${base.slice(0, 4)}-${base.slice(4, 8)}`;
}

export const WhatsAppHubWorkspace: React.FC<WhatsAppHubWorkspaceProps> = ({
  students,
  classrooms,
  logs,
  userSession,
  initialSelectedStudentId,
  onEditStudentContact,
  onOpenBuscaCase,
  onNotify,
}) => {
  const [channelConfig, setChannelConfig] = useState<SchoolWhatsAppChannelConfig>(() =>
    WhatsappAutomationService.getChannelConfig()
  );
  const [setupExpanded, setSetupExpanded] = useState<boolean>(() => {
    const cfg = WhatsappAutomationService.getChannelConfig();
    if (cfg.connectionMode === 'official_business_api') {
      return !cfg.businessPhoneNumberId?.trim();
    }
    return cfg.mirrorSessionStatus !== 'connected';
  });

  // Mirror QR & Pairing State
  const [qrNonce, setQrNonce] = useState<string>(() =>
    `${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`
  );
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [pairingCode, setPairingCode] = useState<string>(() =>
    generatePairingCode(`${Date.now().toString(36)}EDU`)
  );
  const [savingChannel, setSavingChannel] = useState<boolean>(false);

  // Server Official API Status
  const [officialServerStatus, setOfficialServerStatus] = useState<OfficialServerStatus>({
    configured: false,
    apiVersion: 'v21.0',
    defaultPhoneNumberIdConfigured: false,
  });

  // Catalog Filters & Selection
  const [catalogSearch, setCatalogSearch] = useState<string>('');
  const [catalogGrade, setCatalogGrade] = useState<string>('all');
  const [catalogFilter, setCatalogFilter] = useState<
    'all' | 'red' | 'absences_3' | 'valid_phone'
  >('all');
  const [selectedStudentId, setSelectedStudentId] = useState<string>(
    () => initialSelectedStudentId || students[0]?.id || ''
  );
  const [useSecondaryPhone, setUseSecondaryPhone] = useState<boolean>(false);

  // Batch Mode
  const [batchMode, setBatchMode] = useState<boolean>(false);
  const [selectedBatchIds, setSelectedBatchIds] = useState<string[]>([]);
  const [batchSending, setBatchSending] = useState<boolean>(false);

  // Structured Agent State
  const [agentName, setAgentName] = useState<string>(
    () =>
      channelConfig.activeAgentName ||
      userSession?.displayName ||
      'Orientação Pedagógica'
  );
  const [agentRole, setAgentRole] = useState<string>(
    () =>
      channelConfig.activeAgentRole ||
      userSession?.roleTitle ||
      'Busca Ativa Escolar'
  );
  const [selectedCategory, setSelectedCategory] =
    useState<StructuredMessageCategory>('aviso_faltas');
  const [customContext, setCustomContext] = useState<string>('');
  const [draftMessage, setDraftMessage] = useState<string>('');
  const [aiDrafting, setAiDrafting] = useState<boolean>(false);
  const [officialSending, setOfficialSending] = useState<boolean>(false);
  const [replyLogId, setReplyLogId] = useState<string | null>(null);
  const [replyInput, setReplyInput] = useState<string>('');
  const [composerMode, setComposerMode] = useState<'school_agent' | 'parent_reply_agent'>(
    'school_agent'
  );
  const [parentQuickAction, setParentQuickAction] = useState<
    'atestado' | 'transporte' | 'atraso' | 'ligacao' | 'web_leve'
  >('atestado');
  const [parentAbsenceDate, setParentAbsenceDate] = useState<string>(
    () => new Date().toISOString().split('T')[0]
  );
  const [parentLegalReason, setParentLegalReason] = useState<string>(
    'Atestado Médico / Consulta'
  );
  const [parentMessageInput, setParentMessageInput] = useState<string>('');
  const [autoReplyEnabled, setAutoReplyEnabled] = useState<boolean>(
    () => WhatsappAutomationService.getConfig().autoReplyJustifyEnabled !== false
  );
  const [parentProcessing, setParentProcessing] = useState<boolean>(false);
  const [lastProcessedReplyLog, setLastProcessedReplyLog] =
    useState<WhatsAppDispatchLog | null>(null);
  const [inlineEditStudent, setInlineEditStudent] = useState<Student | null>(null);
  const [inlineGuardianName, setInlineGuardianName] = useState<string>('');
  const [inlinePrimaryPhone, setInlinePrimaryPhone] = useState<string>('');
  const [inlineSecondaryPhone, setInlineSecondaryPhone] = useState<string>('');
  const [inlineOptIn, setInlineOptIn] = useState<boolean>(true);
  const [savingInlineContact, setSavingInlineContact] = useState<boolean>(false);

  const schoolNameDisplay = useMemo(() => {
    const branding = StorageService.getReportBranding();
    return (
      branding.schoolName?.trim() ||
      channelConfig.businessVerifiedName?.trim() ||
      userSession?.schoolName?.trim() ||
      'Equipe Escolar'
    );
  }, [channelConfig.businessVerifiedName, userSession?.schoolName]);

  const canManageSchoolChannel = !userSession || userSession.role === 'admin';

  // Keep local state synchronized with WhatsappAutomationService updates (e.g. Firestore snapshot)
  useEffect(() => {
    const unsub = WhatsappAutomationService.subscribe(() => {
      const next = WhatsappAutomationService.getChannelConfig();
      setChannelConfig(next);
      if (next.activeAgentName) setAgentName(next.activeAgentName);
      if (next.activeAgentRole) setAgentRole(next.activeAgentRole);
    });
    return unsub;
  }, []);

  // Jump to student when navigated from Contacts or Alerts
  useEffect(() => {
    if (initialSelectedStudentId) {
      setSelectedStudentId(initialSelectedStudentId);
      setUseSecondaryPhone(false);
      setLastProcessedReplyLog(null);
    }
  }, [initialSelectedStudentId]);

  // Check server-side official Meta Cloud API availability (no secrets exposed)
  useEffect(() => {
    let active = true;
    fetch('/api/whatsapp/official-status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data) {
          setOfficialServerStatus({
            configured: Boolean(data.configuredOnServer ?? data.configured),
            apiVersion: String(data.apiVersion || 'v21.0'),
            defaultPhoneNumberIdConfigured: Boolean(data.defaultPhoneNumberIdConfigured),
          });
        }
      })
      .catch(() => {
        // Ignore network errors when checking optional server config
      });
    return () => {
      active = false;
    };
  }, []);

  // Generate QR code image for WhatsApp Web Mirror pairing
  useEffect(() => {
    const schoolSlug = (userSession?.schoolId || 'local').slice(0, 24);
    const payload = `eduradar-wa-mirror://pair?school=${schoolSlug}&session=${qrNonce}&code=${pairingCode}`;
    QRCode.toDataURL(payload, {
      width: 200,
      margin: 1,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(''));
  }, [qrNonce, pairingCode, userSession?.schoolId]);

  const filteredCatalog = useMemo(() => {
    return students.filter((s) => {
      if (catalogGrade !== 'all' && s.grade !== catalogGrade) return false;
      if (catalogFilter === 'red' && s.alertLevel !== 'red') return false;
      if (catalogFilter === 'absences_3' && s.consecutiveAbsences < 3 && s.totalAbsences < 3) {
        return false;
      }
      if (catalogFilter === 'valid_phone' && !isValidBrazilianPhone(s.guardianPhone)) {
        return false;
      }
      if (catalogSearch.trim()) {
        const q = catalogSearch.toLowerCase();
        return (
          s.name.toLowerCase().includes(q) ||
          s.ra.toLowerCase().includes(q) ||
          s.guardianName.toLowerCase().includes(q) ||
          s.guardianPhone.toLowerCase().includes(q) ||
          (s.guardianSecondaryPhone || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [students, catalogGrade, catalogFilter, catalogSearch]);

  const activeStudent = useMemo(() => {
    return (
      students.find((s) => s.id === selectedStudentId) ||
      filteredCatalog[0] ||
      students[0] ||
      null
    );
  }, [students, filteredCatalog, selectedStudentId]);

  const hasSecondaryValid = Boolean(
    activeStudent && isValidBrazilianPhone(activeStudent.guardianSecondaryPhone)
  );

  const activePhoneNumber = useMemo(() => {
    if (!activeStudent) return '';
    if (useSecondaryPhone && hasSecondaryValid) {
      return activeStudent.guardianSecondaryPhone || '';
    }
    return activeStudent.guardianPhone || '';
  }, [activeStudent, useSecondaryPhone, hasSecondaryValid]);

  const activeGuardianName = useMemo(() => {
    if (!activeStudent) return '';
    if (useSecondaryPhone && hasSecondaryValid) {
      return (
        activeStudent.guardianSecondaryName ||
        `Contato Secundário (${activeStudent.name.split(' ')[0]})`
      );
    }
    return activeStudent.guardianName;
  }, [activeStudent, useSecondaryPhone, hasSecondaryValid]);

  // Rebuild structured draft whenever student, category, or phone target switches
  useEffect(() => {
    if (!activeStudent) {
      setDraftMessage('');
      return;
    }
    const generated = WhatsappAutomationService.buildStructuredAgentMessage({
      student: activeStudent,
      category: selectedCategory,
      agentName,
      agentRole,
      schoolName: schoolNameDisplay,
      customContext,
      useSecondaryGuardian: useSecondaryPhone && hasSecondaryValid,
    });
    setDraftMessage(generated);
  }, [
    activeStudent?.id,
    selectedCategory,
    useSecondaryPhone,
    hasSecondaryValid,
    schoolNameDisplay,
  ]);

  const studentLogs = useMemo(() => {
    if (!activeStudent) return [];
    return logs
      .filter((l) => l.studentId === activeStudent.id)
      .slice()
      .sort((a, b) => new Date(a.isoDate).getTime() - new Date(b.isoDate).getTime());
  }, [logs, activeStudent]);

  const persistChannelSettings = async (
    partial: Partial<SchoolWhatsAppChannelConfig>,
    feedbackText?: string
  ) => {
    const updated = WhatsappAutomationService.updateChannelConfig({
      ...partial,
      activeAgentName: agentName.trim() || partial.activeAgentName || 'Orientação Pedagógica',
      activeAgentRole: agentRole.trim() || partial.activeAgentRole || 'Busca Ativa Escolar',
    });
    setChannelConfig(updated);

    if (userSession?.schoolId && userSession.schoolId !== 'legacy-lock' && canManageSchoolChannel) {
      setSavingChannel(true);
      try {
        await SchoolRosterSyncService.saveWhatsAppChannel(userSession.schoolId, {
          connectionMode: updated.connectionMode,
          mirrorPhone: updated.mirrorPhone,
          mirrorDeviceName: updated.mirrorDeviceName,
          mirrorSessionStatus: updated.mirrorSessionStatus,
          mirrorConnectedAtIso: updated.mirrorConnectedAtIso,
          businessVerifiedName: updated.businessVerifiedName,
          businessPhoneNumber: updated.businessPhoneNumber,
          businessPhoneNumberId: updated.businessPhoneNumberId,
          wabaId: updated.wabaId,
          apiVersion: updated.apiVersion || 'v21.0',
          activeAgentName: updated.activeAgentName,
          activeAgentRole: updated.activeAgentRole,
        });
      } catch (err) {
        console.warn('Firestore whatsappChannel save warning:', err);
      } finally {
        setSavingChannel(false);
      }
    }

    if (feedbackText) {
      onNotify?.(feedbackText, 'success');
    }
  };

  const handleSelectConnectionMode = (mode: WhatsAppConnectionMode) => {
    persistChannelSettings({ connectionMode: mode });
  };

  const handleConfirmMirrorPairing = () => {
    if (channelConfig.mirrorPhone.trim() && !isValidBrazilianPhone(channelConfig.mirrorPhone)) {
      onNotify?.('Informe um número válido com DDD para o celular espelhado ou deixe em branco.', 'warning');
      return;
    }
    const nowIso = new Date().toISOString();
    persistChannelSettings(
      {
        connectionMode: 'whatsapp_web_mirror',
        mirrorPhone: channelConfig.mirrorPhone.trim()
          ? formatBrazilianPhone(channelConfig.mirrorPhone)
          : '',
        mirrorSessionStatus: 'connected',
        mirrorConnectedAtIso: nowIso,
      },
      'WhatsApp Web espelhado conectado. Escolha um responsável no catálogo para iniciar o atendimento.'
    );
    setSetupExpanded(false);
  };

  const handleDisconnectMirror = () => {
    const nextNonce = `${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    setQrNonce(nextNonce);
    setPairingCode(generatePairingCode(nextNonce));
    persistChannelSettings(
      {
        mirrorSessionStatus: 'awaiting_qr',
        mirrorConnectedAtIso: '',
      },
      'Sessão do WhatsApp Web espelhado desconectada.'
    );
    setSetupExpanded(true);
  };

  const handleRegenerateQr = () => {
    const nextNonce = `${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    setQrNonce(nextNonce);
    setPairingCode(generatePairingCode(nextNonce));
    onNotify?.('Novo QR Code e código de pareamento gerados.', 'success');
  };

  const handleSaveOfficialChannel = (e: React.FormEvent) => {
    e.preventDefault();
    if (!channelConfig.businessVerifiedName.trim()) {
      onNotify?.('Informe o nome comercial verificado da escola no WhatsApp Business.', 'warning');
      return;
    }
    persistChannelSettings(
      {
        connectionMode: 'official_business_api',
        businessPhoneNumber: channelConfig.businessPhoneNumber.trim()
          ? formatBrazilianPhone(channelConfig.businessPhoneNumber)
          : '',
      },
      'Configuração da Conta Comercial Oficial salva para a escola.'
    );
    setSetupExpanded(false);
  };

  const handleApplyStructuredTemplate = () => {
    if (!activeStudent) return;
    const text = WhatsappAutomationService.buildStructuredAgentMessage({
      student: activeStudent,
      category: selectedCategory,
      agentName,
      agentRole,
      schoolName: schoolNameDisplay,
      customContext,
      useSecondaryGuardian: useSecondaryPhone && hasSecondaryValid,
    });
    setDraftMessage(text);
  };

  const handleApplyAutomationAlertTemplate = () => {
    if (!activeStudent) return;
    const text = WhatsappAutomationService.formatMessage(activeStudent);
    setDraftMessage(text);
    onNotify?.('Modelo oficial de Alerta Semáforo da biblioteca de automação aplicado.', 'success');
  };

  const handleOpenEditContact = (student: Student) => {
    if (onEditStudentContact) {
      onEditStudentContact(student);
      return;
    }
    setInlineEditStudent(student);
    setInlineGuardianName(student.guardianName);
    setInlinePrimaryPhone(student.guardianPhone || '');
    setInlineSecondaryPhone(student.guardianSecondaryPhone || '');
    setInlineOptIn(student.whatsappOptIn !== false);
  };

  const handleSaveInlineContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inlineEditStudent || savingInlineContact) return;
    if (!inlineGuardianName.trim() || !isValidBrazilianPhone(inlinePrimaryPhone)) {
      onNotify?.('Informe o nome do responsável e um telefone válido com DDD.', 'warning');
      return;
    }
    if (inlineSecondaryPhone.trim() && !isValidBrazilianPhone(inlineSecondaryPhone)) {
      onNotify?.('O telefone secundário informado é inválido.', 'warning');
      return;
    }

    setSavingInlineContact(true);
    try {
      const formattedPrimary = formatBrazilianPhone(inlinePrimaryPhone);
      const formattedSecondary = inlineSecondaryPhone.trim()
        ? formatBrazilianPhone(inlineSecondaryPhone)
        : undefined;
      const channel =
        inlineEditStudent.preferredNotificationChannel === 'sms' ||
        inlineEditStudent.preferredNotificationChannel === 'whatsapp_and_sms'
          ? inlineEditStudent.preferredNotificationChannel
          : 'whatsapp';

      const updated = StorageService.updateStudentContact(inlineEditStudent.id, {
        guardianName: inlineGuardianName.trim(),
        guardianRelationship: inlineEditStudent.guardianRelationship || 'Responsável',
        guardianPhone: formattedPrimary,
        guardianSecondaryName: inlineEditStudent.guardianSecondaryName,
        guardianSecondaryPhone: formattedSecondary,
        whatsappOptIn: inlineOptIn,
        preferredNotificationChannel: channel,
      });

      if (userSession?.schoolId && userSession.schoolId !== 'legacy-lock') {
        if (userSession.role === 'admin' && updated) {
          await SchoolRosterSyncService.saveStudents(userSession.schoolId, [updated]);
        } else {
          await SchoolRosterSyncService.updateStudentContactForOperator(
            userSession.schoolId,
            inlineEditStudent.id,
            {
              guardianName: inlineGuardianName.trim(),
              guardianRelationship: inlineEditStudent.guardianRelationship || 'Responsável',
              guardianPhone: formattedPrimary,
              guardianSecondaryName: inlineEditStudent.guardianSecondaryName,
              guardianSecondaryPhone: formattedSecondary,
              whatsappOptIn: inlineOptIn,
              preferredNotificationChannel: channel,
            }
          );
        }
      }

      onNotify?.(`Telefone do responsável de ${inlineEditStudent.name} salvo e sincronizado.`);
      setInlineEditStudent(null);
    } catch (err) {
      onNotify?.(
        err instanceof Error
          ? err.message
          : 'Erro ao sincronizar telefone do responsável na nuvem.',
        'warning'
      );
    } finally {
      setSavingInlineContact(false);
    }
  };

  const handleEnhanceWithAiAgent = async () => {
    if (!activeStudent) return;
    setAiDrafting(true);
    try {
      const response = await fetch('/api/whatsapp/draft-structured', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studentName: activeStudent.name,
          grade: activeStudent.grade,
          guardianName: activeGuardianName,
          guardianRelationship: activeStudent.guardianRelationship,
          attendanceRate: activeStudent.attendanceRate,
          totalAbsences: activeStudent.totalAbsences,
          consecutiveAbsences: activeStudent.consecutiveAbsences,
          category: selectedCategory,
          agentName,
          agentRole,
          schoolName: schoolNameDisplay,
          customContext,
        }),
      });
      const data = await response.json();
      const drafted = data?.structuredMessage || data?.message;
      if (response.ok && drafted) {
        setDraftMessage(drafted);
        onNotify?.('Mensagem estruturada personalizada pelo Agente IA.', 'success');
      } else {
        handleApplyStructuredTemplate();
        onNotify?.(
          data?.error || 'Modelo estruturado local aplicado com os dados do estudante.',
          'warning'
        );
      }
    } catch {
      handleApplyStructuredTemplate();
      onNotify?.('Agente offline: modelo estruturado local aplicado.', 'warning');
    } finally {
      setAiDrafting(false);
    }
  };

  const recordAgentDispatchAndBusca = (
    student: Student,
    phone: string,
    guardian: string,
    recipientType: 'primary' | 'secondary',
    messageText: string,
    mode: WhatsAppConnectionMode,
    externalMode: 'whatsapp_web_deep_link' | 'meta_cloud_api' | 'local_queue',
    extra?: { whatsappMessageId?: string; latencyMs?: number; failureReason?: string }
  ) => {
    const log = WhatsappAutomationService.dispatchStructuredMessage({
      student,
      phoneNumber: phone,
      guardianName: guardian,
      recipientType,
      message: messageText,
      connectionMode: mode,
      category: selectedCategory,
      agentName: `${agentName} (${agentRole})`,
      externalDispatchMode: externalMode,
      whatsappMessageId: extra?.whatsappMessageId,
      latencyMs: extra?.latencyMs,
      failureReason: extra?.failureReason,
    });

    if (log.status !== 'failed') {
      const categoryMeta = STRUCTURED_AGENT_CATEGORIES.find((c) => c.id === selectedCategory);
      StorageService.logWhatsappAgentContactAttempt(student.id, {
        contactPerson: `${guardian} (${phone})`,
        notes: `[${categoryMeta?.label || 'Atendimento WhatsApp'} · ${
          mode === 'official_business_api' ? 'Conta Comercial Oficial' : 'WhatsApp Web Espelhado'
        }] ${messageText.slice(0, 180)}`,
        registeredBy: `${agentName} · ${agentRole}`,
        result: 'success',
        createCaseIfMissing: student.alertLevel === 'red' || student.alertLevel === 'orange',
      });
    }

    return log;
  };

  const handleMirrorLinkClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (!activeStudent) {
      e.preventDefault();
      return;
    }
    if (!isValidBrazilianPhone(activePhoneNumber)) {
      e.preventDefault();
      onNotify?.(
        `Telefone inválido para ${activeGuardianName}. Edite o número no catálogo antes de abrir no WhatsApp Web.`,
        'warning'
      );
      return;
    }
    if (!draftMessage.trim()) {
      e.preventDefault();
      onNotify?.('Escreva ou aplique um modelo de mensagem estruturada antes de enviar.', 'warning');
      return;
    }
    recordAgentDispatchAndBusca(
      activeStudent,
      activePhoneNumber,
      activeGuardianName,
      useSecondaryPhone && hasSecondaryValid ? 'secondary' : 'primary',
      draftMessage,
      'whatsapp_web_mirror',
      'whatsapp_web_deep_link'
    );
    onNotify?.(
      `WhatsApp Web aberto para ${activeGuardianName} e atendimento registrado no histórico.`
    );
  };

  const handleOfficialSingleSend = async () => {
    if (!activeStudent) return;
    if (!isValidBrazilianPhone(activePhoneNumber)) {
      onNotify?.(
        `Telefone inválido para ${activeGuardianName}. Atualize o telefone antes de enviar.`,
        'warning'
      );
      return;
    }
    if (activeStudent.whatsappOptIn === false) {
      onNotify?.(
        `Envio bloqueado pela LGPD: a família de ${activeStudent.name} desativou o recebimento automático.`,
        'warning'
      );
      return;
    }
    if (!draftMessage.trim()) {
      onNotify?.('Escreva ou aplique um modelo estruturado antes de disparar.', 'warning');
      return;
    }

    setOfficialSending(true);
    try {
      const response = await fetch('/api/whatsapp/send-official', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          toPhone: activePhoneNumber,
          message: draftMessage,
          phoneNumberId: channelConfig.businessPhoneNumberId,
          apiVersion: channelConfig.apiVersion || 'v21.0',
        }),
      });
      const data = await response.json();

      if (!response.ok) {
        recordAgentDispatchAndBusca(
          activeStudent,
          activePhoneNumber,
          activeGuardianName,
          useSecondaryPhone && hasSecondaryValid ? 'secondary' : 'primary',
          draftMessage,
          'official_business_api',
          'meta_cloud_api',
          { failureReason: data?.error || 'Falha na Meta Cloud API' }
        );
        onNotify?.(data?.error || 'Erro ao enviar pela Conta Comercial Oficial.', 'warning');
        return;
      }

      const isMetaDelivered =
        data?.deliveredVia === 'meta_cloud_api' || data?.mode === 'meta_cloud_api';
      const modeUsed = isMetaDelivered ? 'meta_cloud_api' : 'local_queue';
      recordAgentDispatchAndBusca(
        activeStudent,
        activePhoneNumber,
        activeGuardianName,
        useSecondaryPhone && hasSecondaryValid ? 'secondary' : 'primary',
        draftMessage,
        'official_business_api',
        modeUsed,
        {
          whatsappMessageId: data?.whatsappMessageId,
          latencyMs: data?.latencyMs,
        }
      );

      onNotify?.(
        isMetaDelivered
          ? `Mensagem oficial entregue à Meta Cloud API para ${activeGuardianName} (${activePhoneNumber}).`
          : data?.note ||
              `Mensagem registrada na fila da Conta Comercial Oficial para ${activeGuardianName}.`,
        'success'
      );
    } catch {
      onNotify?.('Não foi possível contatar o servidor para envio oficial.', 'warning');
    } finally {
      setOfficialSending(false);
    }
  };

  const handleCopyMessage = async () => {
    if (!draftMessage.trim()) return;
    try {
      await navigator.clipboard.writeText(draftMessage);
      onNotify?.('Mensagem estruturada copiada para a área de transferência.');
    } catch {
      onNotify?.('Não foi possível copiar automaticamente; selecione e copie o texto.', 'warning');
    }
  };

  const toggleBatchStudent = (studentId: string) => {
    setSelectedBatchIds((prev) =>
      prev.includes(studentId) ? prev.filter((id) => id !== studentId) : [...prev, studentId]
    );
  };

  const handleSelectAllFilteredValid = () => {
    const validIds = filteredCatalog
      .filter((s) => isValidBrazilianPhone(s.guardianPhone) && s.whatsappOptIn !== false)
      .map((s) => s.id);
    setSelectedBatchIds(validIds);
  };

  const handleBatchDispatch = async () => {
    if (selectedBatchIds.length === 0) return;
    setBatchSending(true);
    let sentCount = 0;
    let failedCount = 0;

    try {
      const targets = students.filter((s) => selectedBatchIds.includes(s.id));
      for (const std of targets) {
        if (!isValidBrazilianPhone(std.guardianPhone) || std.whatsappOptIn === false) {
          failedCount += 1;
          continue;
        }
        const personalizedMessage = WhatsappAutomationService.buildStructuredAgentMessage({
          student: std,
          category: selectedCategory,
          agentName,
          agentRole,
          schoolName: schoolNameDisplay,
          customContext,
          useSecondaryGuardian: false,
        });

        if (channelConfig.connectionMode === 'official_business_api') {
          try {
            const resp = await fetch('/api/whatsapp/send-official', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                toPhone: std.guardianPhone,
                message: personalizedMessage,
                phoneNumberId: channelConfig.businessPhoneNumberId,
                apiVersion: channelConfig.apiVersion || 'v21.0',
              }),
            });
            const data = await resp.json();
            if (resp.ok) {
              const isMetaDelivered =
                data?.deliveredVia === 'meta_cloud_api' || data?.mode === 'meta_cloud_api';
              recordAgentDispatchAndBusca(
                std,
                std.guardianPhone,
                std.guardianName,
                'primary',
                personalizedMessage,
                'official_business_api',
                isMetaDelivered ? 'meta_cloud_api' : 'local_queue',
                { whatsappMessageId: data?.whatsappMessageId, latencyMs: data?.latencyMs }
              );
              sentCount += 1;
            } else {
              failedCount += 1;
            }
          } catch {
            failedCount += 1;
          }
        } else {
          recordAgentDispatchAndBusca(
            std,
            std.guardianPhone,
            std.guardianName,
            'primary',
            personalizedMessage,
            'whatsapp_web_mirror',
            'local_queue'
          );
          sentCount += 1;
        }
      }

      onNotify?.(
        `Disparo em lote concluído: ${sentCount} mensagem(ns) estruturada(s) processada(s)${
          failedCount > 0 ? ` (${failedCount} ignorada(s) por telefone inválido ou opt-out)` : ''
        }.`,
        failedCount > 0 && sentCount === 0 ? 'warning' : 'success'
      );
      setSelectedBatchIds([]);
      setBatchMode(false);
    } finally {
      setBatchSending(false);
    }
  };

  const handleSaveFamilyReply = (logId: string) => {
    if (!replyInput.trim()) return;
    WhatsappAutomationService.simulateFamilyReply(logId, replyInput.trim());
    if (activeStudent) {
      StorageService.logWhatsappAgentContactAttempt(activeStudent.id, {
        contactPerson: `${activeGuardianName} (${activePhoneNumber})`,
        notes: `Retorno do responsável no WhatsApp: "${replyInput.trim()}"`,
        registeredBy: `${agentName} · ${agentRole}`,
        result: 'promised_return',
      });
    }
    setReplyLogId(null);
    setReplyInput('');
    onNotify?.('Retorno do responsável registrado na conversa e na Busca Ativa.');
  };

  const handleSelectParentPreset = (
    preset: 'atestado' | 'transporte' | 'atraso' | 'ligacao' | 'web_leve'
  ) => {
    setParentQuickAction(preset);
    if (preset === 'atestado') {
      setParentLegalReason('Atestado Médico / Consulta');
      setParentMessageInput(
        'Bom dia! Meu(minha) filho(a) passou por consulta médica e temos o atestado para justificar a falta desta data.'
      );
    } else if (preset === 'transporte') {
      setParentLegalReason('Problema no Transporte Escolar / Chuvas');
      setParentMessageInput(
        'Olá, houve falha no transporte / via sem acesso hoje e o(a) estudante não conseguiu chegar à escola.'
      );
    } else if (preset === 'atraso') {
      setParentLegalReason('Atraso Justificado / Chegada Tardia');
      setParentMessageInput(
        'Bom dia! Estamos a caminho da escola, vai chegar apenas com atraso no primeiro tempo.'
      );
    } else if (preset === 'ligacao') {
      setParentLegalReason('Solicitação de Contato Telefônico');
      setParentMessageInput(
        'Por favor, solicito que a coordenação pedagógica me ligue neste número para alinharmos a frequência.'
      );
    }
  };

  const parentAutoReplyPreview = useMemo(() => {
    if (!activeStudent) return '';
    return WhatsappAutomationService.buildParentJustificationAutoReply({
      student: activeStudent,
      guardianName: activeGuardianName,
      absenceDate: parentAbsenceDate,
      reason: parentLegalReason,
      schoolName: schoolNameDisplay,
      agentName: `${agentName} (${agentRole})`,
      quickActionType: parentQuickAction,
    });
  }, [
    activeStudent,
    activeGuardianName,
    parentAbsenceDate,
    parentLegalReason,
    schoolNameDisplay,
    agentName,
    agentRole,
    parentQuickAction,
  ]);

  const handleToggleAutoReply = (enabled: boolean) => {
    setAutoReplyEnabled(enabled);
    WhatsappAutomationService.updateConfig({ autoReplyJustifyEnabled: enabled });
  };

  const handleProcessParentJustification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeStudent) return;

    const cleanParentMsg =
      parentMessageInput.trim() ||
      `Justificativa enviada pelo Portal dos Pais (${parentLegalReason}) para a data ${parentAbsenceDate}.`;

    const shouldJustifyAttendance =
      parentQuickAction !== 'atraso' && parentQuickAction !== 'ligacao';

    setParentProcessing(true);
    try {
      const result = StorageService.justifyAbsenceFromParentReply({
        studentId: activeStudent.id,
        date: parentAbsenceDate,
        reason: parentLegalReason,
        parentMessage: cleanParentMsg,
        registeredBy: `Portal dos Pais · ${agentName}`,
        justifyAttendance: shouldJustifyAttendance,
      });

      const refreshedStudent = result.student || activeStudent;
      const finalAutoReply = WhatsappAutomationService.buildParentJustificationAutoReply({
        student: refreshedStudent,
        guardianName: activeGuardianName,
        absenceDate: parentAbsenceDate,
        reason: parentLegalReason,
        schoolName: schoolNameDisplay,
        agentName: `${agentName} (${agentRole})`,
        quickActionType: parentQuickAction,
        updatedAttendanceRate: refreshedStudent.attendanceRate,
        updatedTotalAbsences: refreshedStudent.totalAbsences,
      });

      let dispatchMode: 'whatsapp_web_deep_link' | 'meta_cloud_api' | 'local_queue' =
        'local_queue';
      let officialWamid: string | undefined;

      if (
        autoReplyEnabled &&
        channelConfig.connectionMode === 'official_business_api' &&
        isValidBrazilianPhone(activePhoneNumber) &&
        activeStudent.whatsappOptIn !== false
      ) {
        try {
          const resp = await fetch('/api/whatsapp/send-official', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              toPhone: activePhoneNumber,
              message: finalAutoReply,
              phoneNumberId: channelConfig.businessPhoneNumberId,
              apiVersion: channelConfig.apiVersion || 'v21.0',
            }),
          });
          const data = await resp.json();
          if (resp.ok) {
            const isMeta =
              data?.deliveredVia === 'meta_cloud_api' || data?.mode === 'meta_cloud_api';
            dispatchMode = isMeta ? 'meta_cloud_api' : 'local_queue';
            officialWamid = data?.whatsappMessageId;
          }
        } catch {
          dispatchMode = 'local_queue';
        }
      }

      const logged = WhatsappAutomationService.recordParentJustificationReply({
        student: refreshedStudent,
        phoneNumber: activePhoneNumber,
        guardianName: activeGuardianName,
        recipientType: useSecondaryPhone && hasSecondaryValid ? 'secondary' : 'primary',
        parentMessage: cleanParentMsg,
        autoReplyMessage: autoReplyEnabled
          ? finalAutoReply
          : 'Justificativa processada internamente pelo Agente (envio de comprovante automático desativado).',
        connectionMode: channelConfig.connectionMode,
        agentName: `${agentName} (${agentRole})`,
        absenceDate: parentAbsenceDate,
        reason: parentLegalReason,
        quickAction: parentQuickAction,
        justifiedAttendance: shouldJustifyAttendance,
        externalDispatchMode: dispatchMode,
        whatsappMessageId: officialWamid,
      });

      setLastProcessedReplyLog(logged);
      setParentMessageInput('');

      onNotify?.(
        shouldJustifyAttendance
          ? `Falta de ${parentAbsenceDate} justificada para ${refreshedStudent.name} (${refreshedStudent.attendanceRate.toFixed(
              1
            )}% freq) e resposta registrada no WhatsApp.`
          : `Retorno de ${activeGuardianName} registrado no WhatsApp e na Busca Ativa.`,
        'success'
      );
    } finally {
      setParentProcessing(false);
    }
  };

  const webUrl = useMemo(
    () => buildWhatsAppWebUrl(activePhoneNumber, draftMessage, 'web'),
    [activePhoneNumber, draftMessage]
  );

  const waMeUrl = useMemo(
    () => buildWhatsAppWebUrl(activePhoneNumber, draftMessage, 'wa_me'),
    [activePhoneNumber, draftMessage]
  );

  const isMirrorConnected = channelConfig.mirrorSessionStatus === 'connected';
  const activeCategoryMeta = STRUCTURED_AGENT_CATEGORIES.find(
    (c) => c.id === selectedCategory
  );

  const renderTick = (status: WhatsAppDispatchLog['status']) => {
    if (status === 'read') return <CheckCheck className="w-3.5 h-3.5 text-sky-500 shrink-0" />;
    if (status === 'delivered') return <CheckCheck className="w-3.5 h-3.5 text-slate-500 shrink-0" />;
    if (status === 'sent') return <Check className="w-3.5 h-3.5 text-slate-500 shrink-0" />;
    if (status === 'queued') return <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />;
    return <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />;
  };

  return (
    <div className="space-y-4">
      {/* ================= TOP CHANNEL CONNECTION BAR & SETUP ================= */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleSelectConnectionMode('whatsapp_web_mirror')}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors inline-flex items-center gap-2 whitespace-nowrap ${
                channelConfig.connectionMode === 'whatsapp_web_mirror'
                  ? 'bg-emerald-700 text-white border-emerald-700'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <QrCode className="w-4 h-4 shrink-0" />
              <span>WhatsApp Web Espelhado (Celular)</span>
            </button>

            <button
              type="button"
              onClick={() => handleSelectConnectionMode('official_business_api')}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors inline-flex items-center gap-2 whitespace-nowrap ${
                channelConfig.connectionMode === 'official_business_api'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <Building2 className="w-4 h-4 shrink-0" />
              <span>Conta Comercial Oficial (Business API)</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            {channelConfig.connectionMode === 'whatsapp_web_mirror' ? (
              <span
                className={`font-semibold inline-flex items-center gap-1.5 ${
                  isMirrorConnected ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                <Smartphone className="w-4 h-4 shrink-0" />
                <span>
                  {isMirrorConnected
                    ? `Conectado: ${channelConfig.mirrorDeviceName || 'Celular Escola'}${
                        channelConfig.mirrorPhone ? ` (${channelConfig.mirrorPhone})` : ''
                      }`
                    : 'Aguardando pareamento por QR Code'}
                </span>
              </span>
            ) : (
              <span
                className={`font-semibold inline-flex items-center gap-1.5 ${
                  officialServerStatus.configured ? 'text-emerald-700' : 'text-slate-700'
                }`}
              >
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>
                  {officialServerStatus.configured
                    ? `Meta Cloud API Ativa (${channelConfig.apiVersion || 'v21.0'})`
                    : 'Conta Comercial Institucional (Modo Híbrido)'}
                </span>
              </span>
            )}

            <button
              type="button"
              onClick={() => setSetupExpanded((prev) => !prev)}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
            >
              <span>{setupExpanded ? 'Ocultar Pareamento' : 'Configurar Canal'}</span>
              {setupExpanded ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>

        {/* Collapsible Setup Drawer */}
        {setupExpanded && channelConfig.connectionMode === 'whatsapp_web_mirror' && (
          <div className="pt-4 border-t border-slate-100 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
            <div className="lg:col-span-4 flex flex-col items-center justify-center bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt="QR Code para pareamento do WhatsApp Web da Escola"
                  className="w-44 h-44 rounded-lg border border-slate-200 bg-white p-1.5"
                />
              ) : (
                <div className="w-44 h-44 rounded-lg border border-slate-200 bg-white flex items-center justify-center text-xs text-slate-400">
                  Gerando QR Code...
                </div>
              )}

              <div className="text-center space-y-1">
                <div className="text-[11px] font-medium text-slate-500">
                  Código de pareamento por número:
                </div>
                <div className="font-mono tabular-nums text-base font-bold tracking-wider text-slate-900 bg-white border border-slate-200 rounded-lg px-3 py-1">
                  {pairingCode}
                </div>
              </div>
            </div>

            <div className="lg:col-span-8 space-y-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Espelhamento do WhatsApp Web no Painel Escolar
                </h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Vincule o número de celular da secretaria, direção ou busca ativa. Ao clicar em{' '}
                  <strong>Abrir no WhatsApp Web &amp; Registrar</strong> em qualquer estudante do catálogo,
                  o sistema abre o chat diretamente no WhatsApp Web autenticado da escola já com a mensagem estruturada preenchida e registra o contato no histórico e na Busca Ativa.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Nome do Aparelho / Setor Espelhado
                  </label>
                  <input
                    type="text"
                    value={channelConfig.mirrorDeviceName}
                    onChange={(e) =>
                      setChannelConfig((prev) => ({
                        ...prev,
                        mirrorDeviceName: e.target.value,
                      }))
                    }
                    placeholder="Ex: Celular Secretaria / Direção"
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Número do WhatsApp da Escola (com DDD)
                  </label>
                  <input
                    type="tel"
                    value={channelConfig.mirrorPhone}
                    onChange={(e) =>
                      setChannelConfig((prev) => ({
                        ...prev,
                        mirrorPhone: formatBrazilianPhone(e.target.value),
                      }))
                    }
                    placeholder="(11) 99999-0000"
                    className="w-full font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={savingChannel}
                  onClick={handleConfirmMirrorPairing}
                  className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
                >
                  <Check className="w-4 h-4" />
                  <span>
                    {isMirrorConnected ? 'Atualizar Dispositivo Conectado' : 'Confirmar Espelhamento Ativo'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={handleRegenerateQr}
                  className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Gerar Novo QR</span>
                </button>

                <a
                  href="https://web.whatsapp.com/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Abrir Sessão web.whatsapp.com</span>
                </a>

                {isMirrorConnected && (
                  <button
                    type="button"
                    onClick={handleDisconnectMirror}
                    className="px-3 py-2 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Unlink className="w-3.5 h-3.5" />
                    <span>Desconectar</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {setupExpanded && channelConfig.connectionMode === 'official_business_api' && (
          <form
            onSubmit={handleSaveOfficialChannel}
            className="pt-4 border-t border-slate-100 space-y-4 text-xs"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl p-3.5">
              <div className="space-y-0.5">
                <div className="font-bold text-slate-900">
                  Integração Meta WhatsApp Business Cloud API
                </div>
                <p className="text-slate-600">
                  {officialServerStatus.configured
                    ? 'Credencial institucional ativa no servidor para envios diretos sem precisar de QR Code.'
                    : 'Preencha os identificadores da conta comercial da escola. Quando a credencial de servidor estiver provisionada, os disparos serão transmitidos diretamente pela API oficial.'}
                </p>
              </div>
              <span
                className={`font-semibold whitespace-nowrap ${
                  officialServerStatus.configured ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {officialServerStatus.configured ? 'Servidor Autenticado' : 'Modo Fila Institucional'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Nome Comercial Verificado (Escola)
                </label>
                <input
                  type="text"
                  value={channelConfig.businessVerifiedName}
                  onChange={(e) =>
                    setChannelConfig((prev) => ({
                      ...prev,
                      businessVerifiedName: e.target.value,
                    }))
                  }
                  placeholder="Ex: E.E. Prof. Paulo Freire"
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Telefone Oficial (WhatsApp Business)
                </label>
                <input
                  type="tel"
                  value={channelConfig.businessPhoneNumber}
                  onChange={(e) =>
                    setChannelConfig((prev) => ({
                      ...prev,
                      businessPhoneNumber: formatBrazilianPhone(e.target.value),
                    }))
                  }
                  placeholder="(11) 3344-5566"
                  className="w-full font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Phone Number ID (Meta)
                </label>
                <input
                  type="text"
                  value={channelConfig.businessPhoneNumberId}
                  onChange={(e) =>
                    setChannelConfig((prev) => ({
                      ...prev,
                      businessPhoneNumberId: e.target.value,
                    }))
                  }
                  placeholder="Ex: 109482716354920"
                  className="w-full font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  WABA ID (Conta Empresarial)
                </label>
                <input
                  type="text"
                  value={channelConfig.wabaId}
                  onChange={(e) =>
                    setChannelConfig((prev) => ({
                      ...prev,
                      wabaId: e.target.value,
                    }))
                  }
                  placeholder="Ex: 294810394812093"
                  className="w-full font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="submit"
                disabled={savingChannel}
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>Salvar Canal Comercial Oficial</span>
              </button>
            </div>
          </form>
        )}
      </div>

      {/* ================= TWO-PANE WORKSPACE: CATALOG + MIRROR & AGENT ================= */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* LEFT PANE: CATÁLOGO DE TELEFONES DOS RESPONSÁVEIS */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl shadow-2xs flex flex-col overflow-hidden min-h-[640px] max-h-[820px]">
          <div className="p-4 border-b border-slate-200 space-y-3 bg-slate-50/60">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Catálogo de Telefones dos Responsáveis
                </h3>
                <p className="text-[11px] text-slate-500">
                  {filteredCatalog.length} estudante(s) encontrado(s) · Clique para atender
                </p>
              </div>

              <button
                type="button"
                onClick={() => {
                  setBatchMode((prev) => !prev);
                  setSelectedBatchIds([]);
                }}
                className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-lg border transition-colors whitespace-nowrap inline-flex items-center gap-1 ${
                  batchMode
                    ? 'bg-emerald-700 text-white border-emerald-700'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <CheckSquare className="w-3.5 h-3.5" />
                <span>{batchMode ? 'Cancelar Lote' : 'Seleção em Lote'}</span>
              </button>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={catalogSearch}
                onChange={(e) => setCatalogSearch(e.target.value)}
                placeholder="Buscar aluno, RA, responsável ou telefone..."
                className="w-full text-xs bg-white border border-slate-200 rounded-lg pl-9 pr-3 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <select
                value={catalogGrade}
                onChange={(e) => setCatalogGrade(e.target.value)}
                className="text-xs font-medium bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-800 focus:outline-none"
              >
                <option value="all">Todas as Séries/Turmas</option>
                {Array.from(new Set(classrooms.map((c) => c.grade))).map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>

              <select
                value={catalogFilter}
                onChange={(e) =>
                  setCatalogFilter(
                    e.target.value as 'all' | 'red' | 'absences_3' | 'valid_phone'
                  )
                }
                className="text-xs font-medium bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-800 focus:outline-none"
              >
                <option value="all">Todos do Catálogo</option>
                <option value="red">Críticos (Semáforo Vermelho)</option>
                <option value="absences_3">3+ Faltas</option>
                <option value="valid_phone">Somente Telefone Válido</option>
              </select>
            </div>

            {batchMode && (
              <div className="flex items-center justify-between gap-2 pt-1 text-[11px]">
                <button
                  type="button"
                  onClick={handleSelectAllFilteredValid}
                  className="font-semibold text-emerald-700 hover:text-emerald-800"
                >
                  Selecionar todos válidos ({filteredCatalog.filter((s) => isValidBrazilianPhone(s.guardianPhone) && s.whatsappOptIn !== false).length})
                </button>
                <span className="font-mono tabular-nums text-slate-600">
                  {selectedBatchIds.length} selecionado(s)
                </span>
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
            {filteredCatalog.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Nenhum responsável encontrado para os filtros aplicados.
              </div>
            ) : (
              filteredCatalog.map((std) => {
                const isSelected = activeStudent?.id === std.id;
                const isChecked = selectedBatchIds.includes(std.id);
                const validPri = isValidBrazilianPhone(std.guardianPhone);
                const validSec = isValidBrazilianPhone(std.guardianSecondaryPhone);
                const statusColor =
                  std.alertLevel === 'red'
                    ? 'text-rose-700'
                    : std.alertLevel === 'orange'
                    ? 'text-orange-700'
                    : std.alertLevel === 'yellow'
                    ? 'text-amber-700'
                    : 'text-emerald-700';

                return (
                  <div
                    key={std.id}
                    onClick={() => {
                      if (batchMode) {
                        toggleBatchStudent(std.id);
                      } else {
                        setSelectedStudentId(std.id);
                        setUseSecondaryPhone(false);
                      }
                    }}
                    className={`p-3.5 cursor-pointer transition-colors flex items-start gap-3 ${
                      isSelected && !batchMode
                        ? 'bg-emerald-50/70'
                        : isChecked && batchMode
                        ? 'bg-emerald-50/50'
                        : 'hover:bg-slate-50'
                    }`}
                  >
                    {batchMode && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleBatchStudent(std.id);
                        }}
                        className="mt-0.5 text-emerald-700 shrink-0"
                        aria-label={`Selecionar ${std.name}`}
                      >
                        {isChecked ? (
                          <CheckSquare className="w-4 h-4" />
                        ) : (
                          <Square className="w-4 h-4 text-slate-400" />
                        )}
                      </button>
                    )}

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-900 truncate">
                          {std.name}
                        </span>
                        <span className={`text-[11px] font-semibold font-mono tabular-nums shrink-0 ${statusColor}`}>
                          {std.attendanceRate.toFixed(1)}%
                        </span>
                      </div>

                      <div className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1.5">
                        <span>{std.grade}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{std.totalAbsences} faltas</span>
                        {std.whatsappOptIn === false && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-rose-600 font-semibold">Opt-out</span>
                          </>
                        )}
                      </div>

                      <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-slate-700 font-medium truncate">
                          {std.guardianName}
                        </span>
                        <span
                          className={`font-mono tabular-nums font-semibold shrink-0 inline-flex items-center gap-1 ${
                            validPri ? 'text-emerald-800' : 'text-rose-600'
                          }`}
                        >
                          <Phone className="w-3 h-3 shrink-0" />
                          <span>{std.guardianPhone || 'Sem número'}</span>
                        </span>
                      </div>

                      {validSec && (
                        <div className="text-[10px] text-slate-500 font-mono tabular-nums mt-0.5 text-right">
                          2º: {std.guardianSecondaryPhone}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* RIGHT PANE: ESPELHO WHATSAPP WEB & AGENTE DE MENSAGENS ESTRUTURADAS */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl shadow-2xs flex flex-col overflow-hidden min-h-[640px] max-h-[820px]">
          {!activeStudent ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-slate-500 space-y-2">
              <Smartphone className="w-8 h-8 text-slate-300" />
              <p className="text-sm font-semibold text-slate-700">
                Selecione um estudante no catálogo ao lado
              </p>
              <p className="text-xs max-w-sm">
                Escolha o contato do responsável para visualizar o histórico de conversa e enviar mensagens estruturadas com o agente.
              </p>
            </div>
          ) : (
            <>
              {/* WhatsApp Header Bar */}
              <div className="bg-[#075e54] text-white px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-full bg-emerald-100 text-emerald-900 font-bold text-xs flex items-center justify-center shrink-0">
                    {activeGuardianName
                      .split(' ')
                      .slice(0, 2)
                      .map((p) => p[0])
                      .join('')
                      .toUpperCase() || 'RS'}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-bold truncate">
                      {activeGuardianName}{' '}
                      <span className="font-normal text-emerald-100 text-xs">
                        · Resp. por {activeStudent.name}
                      </span>
                    </div>
                    <div className="text-[11px] text-emerald-100 flex flex-wrap items-center gap-2 font-mono tabular-nums">
                      <span>{activePhoneNumber || 'Telefone não cadastrado'}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {channelConfig.connectionMode === 'official_business_api'
                          ? 'Conta Comercial Oficial'
                          : 'WhatsApp Web Espelhado'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {hasSecondaryValid && (
                    <button
                      type="button"
                      onClick={() => setUseSecondaryPhone((prev) => !prev)}
                      className="px-2.5 py-1 text-[11px] font-semibold bg-white/15 hover:bg-white/25 rounded-md transition-colors whitespace-nowrap"
                    >
                      {useSecondaryPhone ? 'Usar Principal' : 'Alternar p/ 2º Tel.'}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => handleOpenEditContact(activeStudent)}
                    className="px-2.5 py-1 text-[11px] font-semibold bg-white/15 hover:bg-white/25 rounded-md transition-colors inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <Edit3 className="w-3 h-3" />
                    <span>Editar Tel.</span>
                  </button>

                  {onOpenBuscaCase && (
                    <button
                      type="button"
                      onClick={() => onOpenBuscaCase(activeStudent.id)}
                      className="px-2.5 py-1 text-[11px] font-semibold bg-white text-emerald-900 hover:bg-emerald-50 rounded-md transition-colors inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <span>Busca Ativa</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>

              {/* Opt-out or Invalid Phone Notice */}
              {(activeStudent.whatsappOptIn === false ||
                !isValidBrazilianPhone(activePhoneNumber)) && (
                <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 text-xs text-amber-900 flex items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>
                      {!isValidBrazilianPhone(activePhoneNumber)
                        ? 'O telefone deste responsável está ausente ou incompleto para envio via WhatsApp.'
                        : 'Este responsável marcou Opt-out para disparos automáticos. O atendimento direto via WhatsApp Web segue disponível.'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleOpenEditContact(activeStudent)}
                    className="text-xs font-semibold underline shrink-0"
                  >
                    Corrigir Cadastro
                  </button>
                </div>
              )}

              {/* Mirrored Chat Thread */}
              <div className="flex-1 overflow-y-auto bg-[#e5ddd5] p-4 space-y-3">
                {studentLogs.length === 0 ? (
                  <div className="bg-white/90 border border-slate-200 rounded-xl p-4 text-center max-w-md mx-auto my-6 space-y-1.5">
                    <div className="text-xs font-bold text-slate-800">
                      Nenhum histórico registrado para {activeStudent.name}
                    </div>
                    <p className="text-[11px] text-slate-600">
                      Use o Agente de Mensagens Estruturadas abaixo para gerar o comunicado e iniciar o atendimento pelo WhatsApp Web espelhado ou Conta Comercial Oficial.
                    </p>
                  </div>
                ) : (
                  studentLogs.map((item) => {
                    if (item.triggerSource === 'parent_justification_agent') {
                      return (
                        <div key={item.id} className="space-y-2">
                          {/* Incoming Parent Portal / WhatsApp Justification Bubble */}
                          {item.familyReply && (
                            <div className="flex justify-start">
                              <div className="max-w-[84%] bg-white border border-emerald-200 rounded-xl rounded-tl-xs px-3.5 py-2.5 shadow-2xs space-y-1.5">
                                <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-bold text-emerald-800">
                                  <span className="inline-flex items-center gap-1">
                                    <UserCheck className="w-3 h-3" />
                                    <span>
                                      Portal dos Pais (WhatsApp) · {item.guardianName}
                                    </span>
                                  </span>
                                  {item.parentJustificationMeta && (
                                    <span className="font-mono tabular-nums text-slate-500">
                                      Data: {item.parentJustificationMeta.absenceDate}
                                    </span>
                                  )}
                                </div>

                                <div className="text-xs text-slate-800 whitespace-pre-wrap leading-relaxed">
                                  {item.familyReply}
                                </div>

                                {item.parentJustificationMeta?.justifiedAttendance && (
                                  <div className="pt-1 border-t border-slate-100 text-[10px] font-semibold text-emerald-700 flex items-center gap-1">
                                    <CheckCircle2 className="w-3 h-3 shrink-0" />
                                    <span>
                                      Falta justificada na chamada ·{' '}
                                      {item.parentJustificationMeta.reason}
                                    </span>
                                  </div>
                                )}
                              </div>
                            </div>
                          )}

                          {/* Automated Response Agent Receipt Bubble */}
                          <div className="flex justify-end">
                            <div className="max-w-[88%] bg-[#dcf8c6] border border-emerald-200/80 rounded-xl rounded-tr-xs px-3.5 py-2.5 shadow-2xs space-y-1.5">
                              <div className="flex items-center justify-between gap-3 text-[10px] text-emerald-900/80 font-medium">
                                <span className="inline-flex items-center gap-1">
                                  <Bot className="w-3 h-3" />
                                  <span>
                                    Agente Resposta Automática ·{' '}
                                    {item.agentName || 'Secretaria Escolar'}
                                  </span>
                                </span>
                                <span className="font-mono tabular-nums">{item.phoneNumber}</span>
                              </div>

                              <div className="text-xs text-slate-900 whitespace-pre-wrap leading-relaxed">
                                {item.messagePreview}
                              </div>

                              <div className="flex items-center justify-end gap-1 text-[10px] text-slate-600 font-mono tabular-nums pt-0.5">
                                <span>{item.timestamp}</span>
                                {renderTick(item.status)}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div key={item.id} className="space-y-2">
                        {/* Outgoing School Message Bubble */}
                        <div className="flex justify-end">
                          <div className="max-w-[88%] bg-[#dcf8c6] border border-emerald-200/80 rounded-xl rounded-tr-xs px-3.5 py-2.5 shadow-2xs space-y-1.5">
                            <div className="flex items-center justify-between gap-3 text-[10px] text-emerald-900/80 font-medium">
                              <span>
                                {item.agentName ||
                                  (item.connectionMode === 'official_business_api'
                                    ? 'Conta Comercial Oficial'
                                    : 'Equipe Escolar · WhatsApp')}
                              </span>
                              <span className="font-mono tabular-nums">{item.phoneNumber}</span>
                            </div>

                            <div className="text-xs text-slate-900 whitespace-pre-wrap leading-relaxed">
                              {item.messagePreview}
                            </div>

                            <div className="flex items-center justify-between gap-3 pt-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setReplyLogId(replyLogId === item.id ? null : item.id);
                                  setReplyInput(item.familyReply || '');
                                }}
                                className="text-[10px] font-semibold text-emerald-800 hover:underline inline-flex items-center gap-1"
                              >
                                <MessageSquarePlus className="w-3 h-3" />
                                <span>
                                  {item.familyReply ? 'Editar retorno' : 'Registrar retorno da família'}
                                </span>
                              </button>

                              <div className="flex items-center gap-1 text-[10px] text-slate-600 font-mono tabular-nums">
                                <span>{item.timestamp}</span>
                                {renderTick(item.status)}
                              </div>
                            </div>

                            {item.failureReason && (
                              <div className="text-[10px] text-rose-700 font-medium">
                                Motivo da falha: {item.failureReason}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Incoming Guardian Reply Bubble */}
                        {item.familyReply && (
                          <div className="flex justify-start">
                            <div className="max-w-[82%] bg-white border border-slate-200 rounded-xl rounded-tl-xs px-3.5 py-2.5 shadow-2xs space-y-1">
                              <div className="text-[10px] font-bold text-emerald-800 flex items-center gap-1">
                                <UserCheck className="w-3 h-3" />
                                <span>Retorno do Responsável ({item.guardianName})</span>
                              </div>
                              <div className="text-xs text-slate-800 whitespace-pre-wrap">
                                {item.familyReply}
                              </div>
                            </div>
                          </div>
                        )}

                        {/* Inline Reply Capture */}
                        {replyLogId === item.id && (
                          <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-lg p-2">
                            <input
                              type="text"
                              value={replyInput}
                              onChange={(e) => setReplyInput(e.target.value)}
                              placeholder="Transcreva o retorno recebido do responsável..."
                              className="flex-1 text-xs bg-slate-50 border border-slate-200 rounded-md px-2.5 py-1.5 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                            />
                            <button
                              type="button"
                              onClick={() => handleSaveFamilyReply(item.id)}
                              className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md whitespace-nowrap"
                            >
                              Salvar Retorno
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              {/* ================= COMPOSER MODE SWITCHER & AGENT WORKBENCH ================= */}
              <div className="border-t border-slate-200 bg-slate-50 p-4 space-y-3 shrink-0">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200/80">
                  <div className="inline-flex items-center gap-1 bg-slate-200/70 p-0.5 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setComposerMode('school_agent')}
                      className={`px-3 py-1.5 text-[11px] font-semibold rounded-md transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
                        composerMode === 'school_agent'
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Bot className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      <span>Agente de Envio (Escola)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setComposerMode('parent_reply_agent')}
                      className={`px-3 py-1.5 text-[11px] font-semibold rounded-md transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
                        composerMode === 'parent_reply_agent'
                          ? 'bg-emerald-700 text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <FileCheck2 className="w-3.5 h-3.5 shrink-0" />
                      <span>Portal dos Pais · Justificar Falta</span>
                    </button>
                  </div>

                  <span className="text-[11px] font-mono tabular-nums text-slate-500">
                    Freq. atual: {activeStudent.attendanceRate.toFixed(1)}% ({activeStudent.totalAbsences}{' '}
                    faltas)
                  </span>
                </div>

                {composerMode === 'school_agent' ? (
                  <>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                    <Bot className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span>Agente de Mensagens Estruturadas</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <input
                      type="text"
                      value={agentName}
                      onChange={(e) => setAgentName(e.target.value)}
                      placeholder="Nome do Agente"
                      aria-label="Nome do Agente"
                      className="bg-white border border-slate-200 rounded-md px-2.5 py-1 text-slate-800 font-medium w-40 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                    />
                    <input
                      type="text"
                      value={agentRole}
                      onChange={(e) => setAgentRole(e.target.value)}
                      placeholder="Função / Setor"
                      aria-label="Função ou Setor do Agente"
                      className="bg-white border border-slate-200 rounded-md px-2.5 py-1 text-slate-600 w-40 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                    />
                  </div>
                </div>

                {/* 6 Structured Categories */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {STRUCTURED_AGENT_CATEGORIES.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setSelectedCategory(cat.id)}
                      title={cat.description}
                      className={`px-2.5 py-1 text-[11px] font-semibold rounded-md border transition-colors whitespace-nowrap ${
                        selectedCategory === cat.id
                          ? 'bg-emerald-700 text-white border-emerald-700'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {cat.shortTag}
                    </button>
                  ))}
                </div>

                {activeCategoryMeta && (
                  <p className="text-[11px] text-slate-500">
                    <span className="font-semibold text-slate-700">{activeCategoryMeta.label}:</span>{' '}
                    {activeCategoryMeta.description}
                  </p>
                )}

                {/* Optional Context + AI Agent / Template Actions */}
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <input
                    type="text"
                    value={customContext}
                    onChange={(e) => setCustomContext(e.target.value)}
                    placeholder="Instrução adicional para o agente (ex: Reunião amanhã às 08h30)..."
                    className="flex-1 text-xs bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={handleApplyStructuredTemplate}
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg whitespace-nowrap"
                    >
                      Aplicar Modelo
                    </button>
                    <button
                      type="button"
                      onClick={handleApplyAutomationAlertTemplate}
                      title="Preencher com o modelo oficial de Semáforo da biblioteca de automação"
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg whitespace-nowrap"
                    >
                      Modelo Automação
                    </button>
                    <button
                      type="button"
                      disabled={aiDrafting}
                      onClick={handleEnhanceWithAiAgent}
                      className="px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
                    >
                      {aiDrafting ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" />
                      )}
                      <span>Gerar c/ Agente IA</span>
                    </button>
                  </div>
                </div>

                {/* Message Draft Textarea */}
                <textarea
                  rows={5}
                  value={draftMessage}
                  onChange={(e) => setDraftMessage(e.target.value)}
                  className="w-full text-xs bg-white border border-slate-200 rounded-lg p-3 text-slate-900 leading-relaxed focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />

                {/* Dispatch Controls */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleCopyMessage}
                      className="px-3 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copiar Mensagem</span>
                    </button>

                    {batchMode && selectedBatchIds.length > 0 && (
                      <button
                        type="button"
                        disabled={batchSending}
                        onClick={handleBatchDispatch}
                        className="px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
                      >
                        {batchSending ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Send className="w-3.5 h-3.5" />
                        )}
                        <span>Disparar Lote ({selectedBatchIds.length})</span>
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {channelConfig.connectionMode === 'official_business_api' ? (
                      <>
                        <a
                          href={webUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={handleMirrorLinkClick}
                          className="px-3 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Abrir Web</span>
                        </a>
                        <button
                          type="button"
                          disabled={officialSending}
                          onClick={handleOfficialSingleSend}
                          className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
                        >
                          {officialSending ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Send className="w-3.5 h-3.5" />
                          )}
                          <span>Enviar via Conta Comercial Oficial</span>
                        </button>
                      </>
                    ) : (
                      <>
                        <a
                          href={waMeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={handleMirrorLinkClick}
                          className="px-3 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <Smartphone className="w-3.5 h-3.5" />
                          <span>Abrir no App</span>
                        </a>
                        <a
                          href={webUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={handleMirrorLinkClick}
                          className="px-4 py-2 text-xs font-semibold text-white bg-[#075e54] hover:bg-[#064e46] rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Abrir no WhatsApp Web &amp; Registrar</span>
                        </a>
                      </>
                    )}
                  </div>
                </div>
                  </>
                ) : (
                  <form onSubmit={handleProcessParentJustification} className="space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <p className="text-[11px] text-slate-600">
                        <span className="font-semibold text-slate-900">
                          Portal dos Pais (Web Leve) · Agente Resposta:
                        </span>{' '}
                        registre a justificativa recebida do responsável para abonar a falta na chamada e gerar o comprovante automático no WhatsApp.
                      </p>

                      <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 cursor-pointer shrink-0">
                        <input
                          type="checkbox"
                          checked={autoReplyEnabled}
                          onChange={(e) => handleToggleAutoReply(e.target.checked)}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600"
                        />
                        <span>Auto-Resposta Ativa</span>
                      </label>
                    </div>

                    {/* Quick Parent Reply Presets */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleSelectParentPreset('atestado')}
                        className={`px-2.5 py-1 text-[11px] font-semibold rounded-md border transition-colors inline-flex items-center gap-1 whitespace-nowrap ${
                          parentQuickAction === 'atestado'
                            ? 'bg-emerald-700 text-white border-emerald-700'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        <FileCheck2 className="w-3 h-3" />
                        <span>Atestado / Consulta</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSelectParentPreset('transporte')}
                        className={`px-2.5 py-1 text-[11px] font-semibold rounded-md border transition-colors inline-flex items-center gap-1 whitespace-nowrap ${
                          parentQuickAction === 'transporte'
                            ? 'bg-emerald-700 text-white border-emerald-700'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        <Bus className="w-3 h-3" />
                        <span>Falha Transporte</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSelectParentPreset('atraso')}
                        className={`px-2.5 py-1 text-[11px] font-semibold rounded-md border transition-colors inline-flex items-center gap-1 whitespace-nowrap ${
                          parentQuickAction === 'atraso'
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        <Clock className="w-3 h-3" />
                        <span>Atraso (A Caminho)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSelectParentPreset('ligacao')}
                        className={`px-2.5 py-1 text-[11px] font-semibold rounded-md border transition-colors inline-flex items-center gap-1 whitespace-nowrap ${
                          parentQuickAction === 'ligacao'
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        <PhoneCall className="w-3 h-3" />
                        <span>Pedir Ligação</span>
                      </button>
                    </div>

                    {/* Web Leve Absence Justification Inputs (No Document Upload UI) */}
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 text-xs">
                      <div className="sm:col-span-4">
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          Data da Ausência
                        </label>
                        <div className="relative">
                          <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                          <input
                            type="date"
                            value={parentAbsenceDate}
                            onChange={(e) => setParentAbsenceDate(e.target.value)}
                            className="w-full font-mono tabular-nums bg-white border border-slate-200 rounded-lg pl-8 pr-2.5 py-1.5 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                            required
                          />
                        </div>
                      </div>

                      <div className="sm:col-span-8">
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          Motivo Legal da Justificativa
                        </label>
                        <select
                          value={parentLegalReason}
                          onChange={(e) => {
                            setParentLegalReason(e.target.value);
                            if (parentQuickAction === 'atraso' || parentQuickAction === 'ligacao') {
                              setParentQuickAction('web_leve');
                            }
                          }}
                          className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                        >
                          <option value="Atestado Médico / Consulta">
                            Atestado Médico / Consulta de Saúde
                          </option>
                          <option value="Declaração de Acompanhamento Familiar">
                            Acompanhamento de Familiar / Cuidados
                          </option>
                          <option value="Problema no Transporte Escolar / Chuvas">
                            Problema no Transporte Escolar / Intempéries
                          </option>
                          <option value="Convocação Judicial / Documentação">
                            Convocação Legal / Documentos Oficiais
                          </option>
                          <option value="Luto / Motivo de Força Maior">
                            Luto / Motivo de Força Maior
                          </option>
                          <option value="Atraso Justificado / Chegada Tardia">
                            Atraso Justificado (Aviso de Chegada)
                          </option>
                          <option value="Solicitação de Contato Telefônico">
                            Solicitação de Ligação / Retorno da Escola
                          </option>
                          <option value="Outro Motivo Justificado">
                            Outro Motivo Justificado com a Coordenação
                          </option>
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Resposta / Relato do Responsável ({activeGuardianName})
                      </label>
                      <textarea
                        rows={2}
                        value={parentMessageInput}
                        onChange={(e) => setParentMessageInput(e.target.value)}
                        placeholder="Digite ou cole a mensagem recebida do pai/responsável (ex: 'Está com febre desde ontem, consulta às 10h no posto')..."
                        className="w-full text-xs bg-white border border-slate-200 rounded-lg p-2.5 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>

                    {autoReplyEnabled && parentAutoReplyPreview && (
                      <div className="bg-white border border-emerald-200 rounded-lg p-2.5 space-y-1">
                        <div className="text-[10px] font-bold text-emerald-800 uppercase tracking-wide flex items-center justify-between gap-2">
                          <span>Prévia da Resposta Automática do Agente WhatsApp</span>
                          <span className="font-normal normal-case text-slate-500">
                            {parentQuickAction === 'atraso' || parentQuickAction === 'ligacao'
                              ? 'Registra retorno na conversa & Busca Ativa'
                              : 'Abona falta na frequência & atualiza Semáforo LDB'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-700 whitespace-pre-wrap line-clamp-3 leading-relaxed">
                          {parentAutoReplyPreview}
                        </p>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {lastProcessedReplyLog && isValidBrazilianPhone(activePhoneNumber) && (
                          <a
                            href={buildWhatsAppWebUrl(
                              activePhoneNumber,
                              lastProcessedReplyLog.messagePreview,
                              'web'
                            )}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-3 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>Enviar Comprovante no WhatsApp Web</span>
                          </a>
                        )}
                      </div>

                      <button
                        type="submit"
                        disabled={parentProcessing}
                        className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
                      >
                        {parentProcessing ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {parentQuickAction === 'atraso' || parentQuickAction === 'ligacao'
                            ? 'Registrar Retorno & Auto-Responder'
                            : 'Justificar Falta & Auto-Responder'}
                        </span>
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Built-in Fallback Edit Contact Modal (when standalone, e.g. inside Admin Console) */}
      {inlineEditStudent && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 shadow-xl border border-slate-200 space-y-4">
            <div className="flex items-start justify-between pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Editar Contato do Responsável
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {inlineEditStudent.name} · {inlineEditStudent.grade}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInlineEditStudent(null)}
                className="text-slate-400 hover:text-slate-600 p-1"
                aria-label="Fechar modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveInlineContact} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Nome do Responsável
                </label>
                <input
                  type="text"
                  value={inlineGuardianName}
                  onChange={(e) => setInlineGuardianName(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
                  required
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  WhatsApp Principal (com DDD)
                </label>
                <input
                  type="tel"
                  value={inlinePrimaryPhone}
                  onChange={(e) => setInlinePrimaryPhone(formatBrazilianPhone(e.target.value))}
                  placeholder="(11) 99999-9999"
                  className="w-full font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
                  required
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Telefone Secundário (Opcional)
                </label>
                <input
                  type="tel"
                  value={inlineSecondaryPhone}
                  onChange={(e) => setInlineSecondaryPhone(formatBrazilianPhone(e.target.value))}
                  placeholder="(11) 98888-8888"
                  className="w-full font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
                />
              </div>

              <label className="flex items-center gap-2 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={inlineOptIn}
                  onChange={(e) => setInlineOptIn(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                />
                <span className="font-medium text-slate-700">
                  Autorizado para automação WhatsApp (LGPD)
                </span>
              </label>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setInlineEditStudent(null)}
                  className="px-3 py-1.5 font-medium text-slate-600 hover:text-slate-900"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingInlineContact}
                  className="px-4 py-1.5 font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 rounded-lg inline-flex items-center gap-1.5"
                >
                  {savingInlineContact ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>{savingInlineContact ? 'Salvando...' : 'Salvar Contato'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
