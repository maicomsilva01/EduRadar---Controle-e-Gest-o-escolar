import React, { useState, useEffect, useMemo } from 'react';
import {
  UserPlus,
  Users,
  ShieldCheck,
  Search,
  Edit3,
  Trash2,
  Power,
  Eye,
  CheckCircle2,
  AlertCircle,
  History,
  X,
  Save,
  Sparkles,
  Loader2,
  KeyRound,
  Hash,
  Copy,
  RefreshCw,
  Lock,
  CalendarDays,
  Layers,
  SlidersHorizontal,
  MessageSquare,
  Database,
  Cloud,
  Clock,
  FileText,
} from 'lucide-react';
import { SchoolCalendarModule } from './SchoolCalendarModule';
import { SchoolStructureModule } from './SchoolStructureModule';
import { SchoolSettingsModule } from './SchoolSettingsModule';
import { WhatsAppHubWorkspace } from './WhatsAppHubWorkspace';
import { SchoolBackupExportModule } from './SchoolBackupExportModule';
import { SchoolCloudSyncModule } from './SchoolCloudSyncModule';
import { AdminEmailDispatchWindowsPanel } from './AdminEmailDispatchWindowsPanel';
import { AdminRemunerationTemplatesPanel } from './AdminRemunerationTemplatesPanel';
import {
  BuscaAtivaCase,
  Classroom,
  ModulePermissionId,
  OperatorAccount,
  OperatorAuditLogItem,
  OperatorRoleCategory,
  Student,
  UserSessionProfile,
  WhatsAppDispatchLog,
} from '../types';
import {
  ALL_MODULES,
  AuthRbacService,
  ROLE_PRESETS,
  generateAccessKey,
  generateOperatorCode,
} from '../services/authRbacService';
import { StorageService } from '../services/storageService';
import {
  WhatsappAutomationService,
  formatBrazilianPhone,
} from '../services/whatsappAutomationService';

export type AdminSubTab =
  | 'operators'
  | 'structure'
  | 'whatsapp_web'
  | 'calendar'
  | 'email_windows'
  | 'email_templates'
  | 'settings'
  | 'backups'
  | 'cloud_sync'
  | 'audit';

interface OperatorsAdminModuleProps {
  adminSession: UserSessionProfile;
  classrooms: Classroom[];
  students?: Student[];
  buscaCases?: BuscaAtivaCase[];
  initialSubTab?: AdminSubTab;
  onSubTabChange?: (subTab: AdminSubTab) => void;
  onPreviewOperator: (operator: OperatorAccount) => void;
  onNavigateToAlerts?: () => void;
  onNavigateToReports?: () => void;
  onNavigateToWhatsAppModule?: () => void;
  onSessionUpdated?: (updatedSession: UserSessionProfile) => void;
}

export const OperatorsAdminModule: React.FC<OperatorsAdminModuleProps> = ({
  adminSession,
  classrooms,
  students,
  buscaCases,
  initialSubTab,
  onSubTabChange,
  onPreviewOperator,
  onNavigateToAlerts,
  onNavigateToReports,
  onNavigateToWhatsAppModule,
  onSessionUpdated,
}) => {
  const [operators, setOperators] = useState<OperatorAccount[]>([]);
  const [auditLogs, setAuditLogs] = useState<OperatorAuditLogItem[]>([]);
  const [whatsappLogs, setWhatsappLogs] = useState<WhatsAppDispatchLog[]>(() =>
    WhatsappAutomationService.getLogs()
  );
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [subTab, setSubTab] = useState<AdminSubTab>(initialSubTab || 'operators');
  const resolvedStudents = students ?? StorageService.getStudents();
  const activeAttendancePolicy = StorageService.getAttendancePolicy();

  const selectSubTab = (next: AdminSubTab) => {
    setSubTab(next);
    onSubTabChange?.(next);
  };

  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
    }
  }, [initialSubTab]);

  useEffect(() => {
    return WhatsappAutomationService.subscribe(() => {
      setWhatsappLogs(WhatsappAutomationService.getLogs());
    });
  }, []);

  // Filters
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');

  // Create/Edit Modal State
  const [modalOpen, setModalOpen] = useState<boolean>(false);
  const [editingOperator, setEditingOperator] = useState<OperatorAccount | null>(null);
  const [formName, setFormName] = useState<string>('');
  const [formEmail, setFormEmail] = useState<string>('');
  const [formOperatorCode, setFormOperatorCode] = useState<string>('');
  const [formAccessKey, setFormAccessKey] = useState<string>('');
  const [formPhone, setFormPhone] = useState<string>('');
  const [formCategory, setFormCategory] = useState<OperatorRoleCategory>('professor');
  const [formRoleTitle, setFormRoleTitle] = useState<string>(ROLE_PRESETS.professor.defaultTitle);
  const [formModules, setFormModules] = useState<ModulePermissionId[]>(
    ROLE_PRESETS.professor.defaultModules
  );
  const [formClassIds, setFormClassIds] = useState<string[]>([]);
  const [formActive, setFormActive] = useState<boolean>(true);
  const [formSaving, setFormSaving] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Recently issued credentials banner for sharing with operator
  const [issuedCredentials, setIssuedCredentials] = useState<
    { name: string; email: string; operatorCode: string; accessKey: string }[]
  >([]);
  const [copiedCredIdx, setCopiedCredIdx] = useState<number | null>(null);

  // Inline Delete Confirmation
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [seedingDemo, setSeedingDemo] = useState<boolean>(false);

  useEffect(() => {
    setLoading(true);
    const unsubOps = AuthRbacService.subscribeOperators(
      adminSession,
      (list) => {
        setOperators(list);
        setLoading(false);
      },
      (err) => {
        setErrorMsg(`Erro ao carregar operadores: ${err.message}`);
        setLoading(false);
      }
    );

    const unsubAudit = AuthRbacService.subscribeAuditLogs(
      adminSession,
      (logs) => setAuditLogs(logs),
      (err) => console.error('Audit logs error:', err)
    );

    return () => {
      unsubOps();
      unsubAudit();
    };
  }, [adminSession]);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 4500);
  };

  const openCreateModal = () => {
    setEditingOperator(null);
    setFormName('');
    setFormEmail('');
    setFormOperatorCode(generateOperatorCode());
    setFormAccessKey(generateAccessKey());
    setFormPhone('');
    setFormCategory('professor');
    setFormRoleTitle(ROLE_PRESETS.professor.defaultTitle);
    setFormModules([...ROLE_PRESETS.professor.defaultModules]);
    setFormClassIds(classrooms[0] ? [classrooms[0].id] : []);
    setFormActive(true);
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (op: OperatorAccount) => {
    setEditingOperator(op);
    setFormName(op.name);
    setFormEmail(op.email);
    setFormOperatorCode(op.operatorCode || generateOperatorCode());
    setFormAccessKey(op.accessKeyPlain || '');
    setFormPhone(op.phone || '');
    setFormCategory(op.roleCategory);
    setFormRoleTitle(op.roleTitle);
    setFormModules([...op.allowedModules]);
    setFormClassIds([...op.assignedClassIds]);
    setFormActive(op.active);
    setFormError(null);
    setModalOpen(true);
  };

  const handleCategoryChange = (cat: OperatorRoleCategory) => {
    setFormCategory(cat);
    const preset = ROLE_PRESETS[cat];
    setFormRoleTitle(preset.defaultTitle);
    setFormModules([...preset.defaultModules]);
  };

  const toggleModulePermission = (modId: ModulePermissionId) => {
    setFormModules((prev) =>
      prev.includes(modId) ? prev.filter((m) => m !== modId) : [...prev, modId]
    );
  };

  const toggleClassroomAssignment = (classId: string) => {
    setFormClassIds((prev) =>
      prev.includes(classId) ? prev.filter((c) => c !== classId) : [...prev, classId]
    );
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFormSaving(true);

    try {
      const normalizedCode = formOperatorCode.trim().toUpperCase();
      const normalizedEmail = formEmail.trim().toLowerCase();
      const trimmedKey = formAccessKey.trim();

      if (editingOperator) {
        await AuthRbacService.updateOperator(adminSession, editingOperator.id, {
          name: formName,
          email: normalizedEmail,
          operatorCode: normalizedCode,
          accessKey: trimmedKey,
          phone: formPhone,
          roleCategory: formCategory,
          roleTitle: formRoleTitle,
          allowedModules: formModules,
          assignedClassIds: formClassIds,
          active: formActive,
        });
        if (trimmedKey) {
          setIssuedCredentials([
            {
              name: formName,
              email: normalizedEmail,
              operatorCode: normalizedCode,
              accessKey: trimmedKey,
            },
          ]);
        }
        showToast(`Operador ${formName} (ID: ${normalizedCode}) atualizado com sucesso.`);
      } else {
        await AuthRbacService.createOperator(adminSession, {
          name: formName,
          email: normalizedEmail,
          operatorCode: normalizedCode,
          accessKey: trimmedKey,
          phone: formPhone,
          roleCategory: formCategory,
          roleTitle: formRoleTitle,
          allowedModules: formModules,
          assignedClassIds: formClassIds,
          active: formActive,
        });
        setIssuedCredentials([
          {
            name: formName,
            email: normalizedEmail,
            operatorCode: normalizedCode,
            accessKey: trimmedKey,
          },
        ]);
        showToast(
          `Operador ${formName} cadastrado! Credenciais: ID ${normalizedCode} · ${normalizedEmail}`
        );
      }
      setModalOpen(false);
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Erro ao salvar operador.');
    } finally {
      setFormSaving(false);
    }
  };

  const handleCopyCredentials = async (
    cred: { name: string; email: string; operatorCode: string; accessKey: string },
    idx: number
  ) => {
    const text = `EduRadar — Credenciais de Acesso\nOperador: ${cred.name}\nE-mail: ${cred.email}\nID: ${cred.operatorCode}\nChave de Acesso: ${cred.accessKey}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCredIdx(idx);
      setTimeout(() => setCopiedCredIdx(null), 2500);
    } catch {
      // Clipboard blocked
    }
  };

  const handleToggleActive = async (op: OperatorAccount) => {
    try {
      await AuthRbacService.toggleOperatorActive(adminSession, op);
      showToast(`Acesso de ${op.name} ${op.active ? 'suspenso' : 'reativado'}.`);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao alterar status.');
    }
  };

  const handleDeleteOperator = async (op: OperatorAccount) => {
    try {
      await AuthRbacService.deleteOperator(adminSession, op);
      setConfirmDeleteId(null);
      showToast(`Operador ${op.name} removido.`);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao excluir operador.');
    }
  };

  const handleSeedSampleTeam = async () => {
    setSeedingDemo(true);
    setErrorMsg(null);
    try {
      const schoolSlugRaw = (adminSession.schoolId || adminSession.adminCode || 'unidade')
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '');
      const schoolSlug = schoolSlugRaw.slice(-6) || 'escola';
      const codeSuffix = schoolSlug.toUpperCase();
      const samples = [
        {
          name: 'Profa. Juliana Fontes',
          email: `juliana.${schoolSlug}@eduradar.escola.br`,
          operatorCode: `OP-${codeSuffix}-101`,
          accessKey: generateAccessKey(),
          phone: '(11) 98210-3344',
          roleCategory: 'professor' as OperatorRoleCategory,
          roleTitle: classrooms[0]
            ? `Professora Regente — ${classrooms[0].name}`
            : 'Professora Regente',
          allowedModules: ROLE_PRESETS.professor.defaultModules,
          assignedClassIds: classrooms[0]?.id ? [classrooms[0].id] : [],
          active: true,
        },
        {
          name: 'Mariana Costa (Busca Ativa)',
          email: `mariana.${schoolSlug}@eduradar.escola.br`,
          operatorCode: `OP-${codeSuffix}-102`,
          accessKey: generateAccessKey(),
          phone: '(11) 97112-8890',
          roleCategory: 'assistente_social' as OperatorRoleCategory,
          roleTitle: 'Assistente Social Escolar',
          allowedModules: ROLE_PRESETS.assistente_social.defaultModules,
          assignedClassIds: classrooms.map((c) => c.id),
          active: true,
        },
        {
          name: 'Roberto Medeiros (Secretaria)',
          email: `secretaria.${schoolSlug}@eduradar.escola.br`,
          operatorCode: `OP-${codeSuffix}-103`,
          accessKey: generateAccessKey(),
          phone: '(11) 96441-1020',
          roleCategory: 'secretaria' as OperatorRoleCategory,
          roleTitle: 'Agente de Secretaria Escolar',
          allowedModules: ROLE_PRESETS.secretaria.defaultModules,
          assignedClassIds: classrooms.map((c) => c.id),
          active: true,
        },
      ];

      const createdCreds: {
        name: string;
        email: string;
        operatorCode: string;
        accessKey: string;
      }[] = [];

      for (const sample of samples) {
        if (
          !operators.some(
            (o) => o.email === sample.email || o.operatorCode === sample.operatorCode
          )
        ) {
          await AuthRbacService.createOperator(adminSession, sample);
          createdCreds.push({
            name: sample.name,
            email: sample.email,
            operatorCode: sample.operatorCode,
            accessKey: sample.accessKey,
          });
        }
      }

      if (createdCreds.length > 0) {
        setIssuedCredentials(createdCreds);
        showToast(`${createdCreds.length} operador(es) adicionados com ID e Chave de Acesso.`);
      } else {
        showToast('Os operadores de demonstração já estão cadastrados.');
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao criar equipe padrão.');
    } finally {
      setSeedingDemo(false);
    }
  };

  const filteredOperators = useMemo(() => {
    return operators.filter((op) => {
      if (categoryFilter !== 'all' && op.roleCategory !== categoryFilter) return false;
      if (statusFilter === 'active' && !op.active) return false;
      if (statusFilter === 'inactive' && op.active) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          op.name.toLowerCase().includes(q) ||
          op.email.toLowerCase().includes(q) ||
          (op.operatorCode || '').toLowerCase().includes(q) ||
          op.roleTitle.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [operators, categoryFilter, statusFilter, searchQuery]);

  const activeCount = operators.filter((o) => o.active).length;
  const linkedCount = operators.filter((o) => Boolean(o.linkedUid)).length;

  return (
    <div className="space-y-6">
      {/* Feedback Toasts */}
      {toastMsg && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 flex items-center justify-between gap-3 text-emerald-900">
          <div className="flex items-center gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            <span className="text-xs sm:text-sm font-medium">{toastMsg}</span>
          </div>
          <button onClick={() => setToastMsg(null)} className="text-emerald-700 hover:text-emerald-900">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 flex items-center justify-between gap-3 text-rose-900">
          <div className="flex items-center gap-3">
            <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
            <span className="text-xs sm:text-sm font-medium">{errorMsg}</span>
          </div>
          <button onClick={() => setErrorMsg(null)} className="text-rose-700 hover:text-rose-900">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Issued Credentials Banner for immediate sharing with Operator */}
      {issuedCredentials.length > 0 && (
        <div className="bg-slate-900 text-white rounded-xl p-5 shadow-sm space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-emerald-400 shrink-0" />
              <div>
                <h3 className="text-xs sm:text-sm font-bold">
                  Credenciais Geradas — Entregue ao Operador para Login
                </h3>
                <p className="text-[11px] text-slate-300">
                  A chave de acesso fica armazenada em hash SHA-256 no Firestore. Copie e compartilhe com segurança agora.
                </p>
              </div>
            </div>
            <button
              onClick={() => setIssuedCredentials([])}
              className="text-slate-400 hover:text-white p-1"
              title="Fechar aviso de credenciais"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {issuedCredentials.map((cred, idx) => (
              <div
                key={`${cred.operatorCode}-${idx}`}
                className="bg-slate-800 border border-slate-700 rounded-lg p-3 space-y-1.5 text-xs"
              >
                <div className="font-semibold text-white truncate">{cred.name}</div>
                <div className="text-[11px] text-slate-300 font-mono truncate">
                  E-mail: {cred.email}
                </div>
                <div className="text-[11px] text-emerald-300 font-mono">
                  ID: {cred.operatorCode}
                </div>
                <div className="text-[11px] text-amber-300 font-mono">
                  Chave: {cred.accessKey}
                </div>
                <button
                  type="button"
                  onClick={() => handleCopyCredentials(cred, idx)}
                  className="mt-1.5 w-full py-1.5 px-2 bg-slate-700 hover:bg-slate-600 rounded-md text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Copy className="w-3 h-3" />
                  <span>{copiedCredIdx === idx ? 'Credenciais Copiadas' : 'Copiar Credenciais'}</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Header Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-emerald-600" />
              <h2 className="text-lg font-bold text-slate-900">
                Administração da Escola, Operadores & Estrutura
              </h2>
              <span className="inline-flex items-center gap-1 text-[11px] font-mono font-semibold text-slate-700 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-md">
                <Lock className="w-3 h-3 text-emerald-600" />
                {adminSession.schoolName || 'Escola'} · ID: {adminSession.adminCode || 'ADM-001'}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Estruture Séries e Turmas (A–H), gerencie operadores com credenciais isoladas, configure o calendário letivo e acompanhe a auditoria.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={handleSeedSampleTeam}
              disabled={seedingDemo}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {seedingDemo ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5 text-amber-600" />
              )}
              <span>Importar Equipe Exemplo</span>
            </button>

            <button
              onClick={openCreateModal}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors inline-flex items-center gap-1.5 shadow-2xs"
            >
              <UserPlus className="w-4 h-4" />
              <span>Cadastrar Novo Operador</span>
            </button>
          </div>
        </div>

        {/* 5-Column KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-4 pt-4 border-t border-slate-100">
          <div>
            <span className="text-xs font-medium text-slate-500 block">Operadores Cadastrados</span>
            <span className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1 block">
              {operators.length}
            </span>
          </div>
          <div>
            <span className="text-xs font-medium text-slate-500 block">Acessos Ativos</span>
            <span className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1 block">
              {activeCount}
            </span>
          </div>
          <div>
            <span className="text-xs font-medium text-slate-500 block">Turmas Estruturadas</span>
            <span className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1 block">
              {classrooms.length}
            </span>
          </div>
          <div>
            <span className="text-xs font-medium text-slate-500 block">Contas Google Vinculadas</span>
            <span className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1 block">
              {linkedCount}
            </span>
          </div>
          <div>
            <span className="text-xs font-medium text-slate-500 block">Eventos de Auditoria</span>
            <span className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1 block">
              {auditLogs.length}
            </span>
          </div>
        </div>

        {/* Sub-navigation Tabs */}
        <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-lg w-fit">
          <button
            onClick={() => selectSubTab('operators')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 ${
              subTab === 'operators'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Operadores Cadastrados ({operators.length})</span>
          </button>
          <button
            onClick={() => selectSubTab('structure')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap ${
              subTab === 'structure'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Séries & Turmas (A–H) ({classrooms.length})</span>
          </button>
          <button
            onClick={() => selectSubTab('whatsapp_web')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap ${
              subTab === 'whatsapp_web'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5 text-emerald-700" />
            <span>WhatsApp Web</span>
          </button>
          <button
            onClick={() => selectSubTab('calendar')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap ${
              subTab === 'calendar'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <CalendarDays className="w-3.5 h-3.5" />
            <span>Calendário Escolar</span>
          </button>
          <button
            onClick={() => selectSubTab('email_windows')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              subTab === 'email_windows'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Clock className="w-3.5 h-3.5 text-emerald-700" />
            <span>Credenciais &amp; Faixas SMTP</span>
          </button>
          <button
            onClick={() => selectSubTab('email_templates')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              subTab === 'email_templates'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <FileText className="w-3.5 h-3.5 text-emerald-700" />
            <span>Templates de Remuneração</span>
          </button>
          <button
            onClick={() => selectSubTab('settings')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              subTab === 'settings'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Configurações ({activeAttendancePolicy.minAttendanceRate}% mín.)</span>
          </button>
          <button
            onClick={() => selectSubTab('backups')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              subTab === 'backups'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Database className="w-3.5 h-3.5 text-emerald-700" />
            <span>Backups &amp; Exportação</span>
          </button>
          <button
            onClick={() => selectSubTab('cloud_sync')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              subTab === 'cloud_sync'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Cloud className="w-3.5 h-3.5 text-emerald-700" />
            <span>Sincronização &amp; Intervalo</span>
          </button>
          <button
            onClick={() => selectSubTab('audit')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              subTab === 'audit'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span>Auditoria de Acessos ({auditLogs.length})</span>
          </button>
        </div>
      </div>

      {/* ================= OPERATORS LIST VIEW ================= */}
      {subTab === 'operators' ? (
        <div className="space-y-4">
          {/* Filters */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar por nome, e-mail, ID ou função..."
                className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg pl-9 pr-3 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800"
              >
                <option value="all">Todas as Funções</option>
                {Object.entries(ROLE_PRESETS).map(([key, preset]) => (
                  <option key={key} value={key}>
                    {preset.label}
                  </option>
                ))}
              </select>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
                className="text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800"
              >
                <option value="all">Todos os Status</option>
                <option value="active">Somente Ativos</option>
                <option value="inactive">Somente Suspensos</option>
              </select>
            </div>
          </div>

          {/* Operators Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
            {loading ? (
              <div className="p-10 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
                <span>Carregando operadores no Firestore...</span>
              </div>
            ) : filteredOperators.length === 0 ? (
              <div className="p-10 text-center space-y-3">
                <p className="text-sm font-semibold text-slate-800">
                  Nenhum operador cadastrado ainda
                </p>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Cadastre o primeiro operador informando o e-mail Google e os módulos permitidos, ou importe a equipe de exemplo para testar rapidamente.
                </p>
                <div className="pt-2 flex items-center justify-center gap-2">
                  <button
                    onClick={openCreateModal}
                    className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>Cadastrar Operador</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 text-[11px] font-bold text-slate-600 uppercase tracking-wider border-b border-slate-200">
                      <th className="py-3 px-4">Operador & E-mail de Login</th>
                      <th className="py-3 px-4">Cargo / Turmas</th>
                      <th className="py-3 px-4">Módulos Autorizados</th>
                      <th className="py-3 px-4">Status & Vínculo</th>
                      <th className="py-3 px-4 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {filteredOperators.map((op) => {
                      const assignedNames = op.assignedClassIds
                        .map((cid) => classrooms.find((c) => c.id === cid)?.name)
                        .filter(Boolean);

                      return (
                        <tr key={op.id} className="hover:bg-slate-50/70 transition-colors">
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-slate-900">{op.name}</span>
                              {op.operatorCode ? (
                                <span className="font-mono text-[11px] font-semibold text-slate-700 bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded">
                                  {op.operatorCode}
                                </span>
                              ) : (
                                <span className="text-[10px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                                  ID Pendente
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                              {op.email}
                              {op.phone ? ` · ${op.phone}` : ''}
                            </div>
                            {op.accessKeyPlain && (
                              <div className="text-[11px] font-mono text-emerald-700 font-semibold mt-0.5">
                                Chave: {op.accessKeyPlain}
                              </div>
                            )}
                          </td>

                          <td className="py-3 px-4">
                            <div className="font-medium text-slate-800">{op.roleTitle}</div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {assignedNames.length === 0
                                ? 'Sem restrição de turma'
                                : assignedNames.length === classrooms.length
                                ? 'Todas as turmas'
                                : assignedNames.join(', ')}
                            </div>
                          </td>

                          <td className="py-3 px-4 max-w-xs">
                            <div className="text-slate-700 font-medium">
                              {op.allowedModules.filter((mId) => mId !== 'external_notifications').length} módulo(s) liberado(s)
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                              {op.allowedModules
                                .filter((mId) => mId !== 'external_notifications')
                                .map((mId) => ALL_MODULES.find((m) => m.id === mId)?.label || mId)
                                .join(' · ')}
                            </div>
                          </td>

                          <td className="py-3 px-4 whitespace-nowrap">
                            <div
                              className={`font-semibold ${
                                op.active ? 'text-emerald-700' : 'text-rose-700'
                              }`}
                            >
                              {op.active ? 'Ativo' : 'Suspenso'}
                              {op.hasAccessKey === false && ' · Chave pendente'}
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {op.linkedUid
                                ? `Autenticado${op.lastLoginAt ? ` · ${op.lastLoginAt}` : ''}`
                                : 'Aguardando 1º login'}
                            </div>
                          </td>

                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            {confirmDeleteId === op.id ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  onClick={() => handleDeleteOperator(op)}
                                  className="px-2.5 py-1 text-[11px] font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-md"
                                >
                                  Confirmar Exclusão
                                </button>
                                <button
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="px-2 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900"
                                >
                                  Cancelar
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  onClick={() => onPreviewOperator(op)}
                                  title="Testar o sistema com as permissões exatas deste operador"
                                  className="px-2.5 py-1.5 text-[11px] font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors inline-flex items-center gap-1"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  <span>Testar Visão</span>
                                </button>

                                <button
                                  onClick={() => openEditModal(op)}
                                  title="Editar dados e permissões"
                                  className="p-1.5 text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>

                                <button
                                  onClick={() => handleToggleActive(op)}
                                  title={op.active ? 'Suspender operador' : 'Reativar operador'}
                                  className={`p-1.5 rounded-lg transition-colors ${
                                    op.active
                                      ? 'text-amber-700 bg-amber-50 hover:bg-amber-100'
                                      : 'text-emerald-700 bg-emerald-50 hover:bg-emerald-100'
                                  }`}
                                >
                                  <Power className="w-3.5 h-3.5" />
                                </button>

                                <button
                                  onClick={() => setConfirmDeleteId(op.id)}
                                  title="Excluir operador"
                                  className="p-1.5 text-rose-600 hover:text-rose-800 bg-rose-50 hover:bg-rose-100 rounded-lg transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : subTab === 'structure' ? (
        /* ================= SCHOOL STRUCTURE (GRADES & CLASSROOMS A-H) ================= */
        <SchoolStructureModule
          adminSession={adminSession}
          classrooms={classrooms}
          students={resolvedStudents}
          onNotify={(msg) => showToast(msg)}
          onNavigateToOperators={() => setSubTab('operators')}
        />
      ) : subTab === 'whatsapp_web' ? (
        /* ================= ADMIN WHATSAPP WEB MIRROR & STRUCTURED MESSAGING ================= */
        <div className="space-y-4">
          {onNavigateToWhatsAppModule && (
            <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <span className="text-slate-600">
                Espelhe a instância do WhatsApp da escola e envie mensagens estruturadas usando os dados dos responsáveis e a biblioteca de automação.
              </span>
              <button
                type="button"
                onClick={onNavigateToWhatsAppModule}
                className="px-3 py-1.5 font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg whitespace-nowrap self-start sm:self-auto"
              >
                Abrir Regras 24h &amp; Histórico Completo
              </button>
            </div>
          )}
          <WhatsAppHubWorkspace
            students={resolvedStudents}
            classrooms={classrooms}
            logs={whatsappLogs}
            userSession={adminSession}
            onNotify={(msg) => showToast(msg)}
          />
        </div>
      ) : subTab === 'calendar' ? (
        /* ================= SCHOOL CALENDAR VIEW ================= */
        <SchoolCalendarModule
          adminSession={adminSession}
          operators={operators}
          onNotify={(msg) => showToast(msg)}
          onNavigateToAlerts={onNavigateToAlerts}
          onNavigateToReports={onNavigateToReports}
          onOpenEmailWindows={() => selectSubTab('email_windows')}
        />
      ) : subTab === 'email_windows' ? (
        /* ================= SMTP CREDENTIALS & EMAIL DISPATCH TIME WINDOWS ================= */
        <AdminEmailDispatchWindowsPanel
          adminSession={adminSession}
          calendar={StorageService.getSchoolCalendar()}
          operators={operators}
          onNotify={(msg) => showToast(msg)}
          onNavigateToCalendarReminders={() => selectSubTab('calendar')}
        />
      ) : subTab === 'email_templates' ? (
        /* ================= REMUNERATION EMAIL TEMPLATES ================= */
        <AdminRemunerationTemplatesPanel
          adminSession={adminSession}
          classrooms={classrooms}
          operators={operators}
          calendar={StorageService.getSchoolCalendar()}
          onNotify={(msg) => showToast(msg)}
          onOpenSmtpConfig={() => selectSubTab('email_windows')}
        />
      ) : subTab === 'settings' ? (
        /* ================= SCHOOL ATTENDANCE THRESHOLD & INSTITUTIONAL PROFILE SETTINGS ================= */
        <SchoolSettingsModule
          adminSession={adminSession}
          students={resolvedStudents}
          onNotify={(msg) => showToast(msg)}
          onSessionUpdated={onSessionUpdated}
        />
      ) : subTab === 'backups' ? (
        /* ================= SCHOOL ISOLATED BACKUPS & JSON/CSV EXPORTS ================= */
        <SchoolBackupExportModule
          adminSession={adminSession}
          classrooms={classrooms}
          students={resolvedStudents}
          buscaCases={buscaCases}
          onNotify={(msg) => showToast(msg)}
        />
      ) : subTab === 'cloud_sync' ? (
        /* ================= CLOUD-TO-LOCAL SYNC INTERVALS & AUTO BACKUP ================= */
        <SchoolCloudSyncModule
          adminSession={adminSession}
          classrooms={classrooms}
          students={resolvedStudents}
          onNotify={(msg) => showToast(msg)}
        />
      ) : (
        /* ================= AUDIT LOGS VIEW ================= */
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 text-[11px] font-bold text-slate-600 uppercase tracking-wider border-b border-slate-200">
                  <th className="py-3 px-4">Data / Hora</th>
                  <th className="py-3 px-4">Evento</th>
                  <th className="py-3 px-4">Responsável pela Ação</th>
                  <th className="py-3 px-4">Descrição</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {auditLogs.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-slate-500">
                      Nenhum evento de auditoria registrado ainda.
                    </td>
                  </tr>
                ) : (
                  auditLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {log.createdAt}
                      </td>
                      <td className="py-3 px-4 font-semibold text-slate-800 whitespace-nowrap">
                        {log.action}
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                        {log.actorEmail}
                      </td>
                      <td className="py-3 px-4 text-slate-700">{log.summary}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ================= CREATE / EDIT OPERATOR MODAL ================= */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-xl border border-slate-200 space-y-5 my-8">
            <div className="flex items-start justify-between pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {editingOperator ? 'Editar Cadastro de Operador' : 'Cadastrar Novo Operador'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  O operador fará login usando a conta Google associada ao e-mail abaixo e verá apenas os módulos liberados.
                </p>
              </div>
              <button
                onClick={() => setModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {formError && (
              <div className="bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-lg p-3 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleSubmitForm} className="space-y-4 text-xs">
              {/* Personal & Access Credentials */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Nome Completo do Operador
                  </label>
                  <input
                    type="text"
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="Ex: Profa. Mariana Albuquerque"
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    required
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    E-mail Google de Acesso
                  </label>
                  <input
                    type="email"
                    value={formEmail}
                    onChange={(e) => setFormEmail(e.target.value)}
                    placeholder="operador@gmail.com"
                    className="w-full font-mono bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    required
                  />
                </div>
              </div>

              {/* ID + Chave de Acesso Block */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3">
                <div className="flex items-center gap-1.5 font-bold text-slate-800">
                  <KeyRound className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Credenciais Obrigatórias para Login do Operador</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="font-semibold text-slate-700 inline-flex items-center gap-1">
                        <Hash className="w-3 h-3 text-slate-500" />
                        <span>ID do Operador</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => setFormOperatorCode(generateOperatorCode())}
                        className="text-[11px] font-semibold text-emerald-700 hover:underline inline-flex items-center gap-1"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Gerar ID</span>
                      </button>
                    </div>
                    <input
                      type="text"
                      value={formOperatorCode}
                      onChange={(e) => setFormOperatorCode(e.target.value.toUpperCase())}
                      placeholder="OP-1001"
                      className="w-full font-mono uppercase bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      required
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="font-semibold text-slate-700">
                        {editingOperator && editingOperator.hasAccessKey
                          ? 'Nova Chave de Acesso (opcional)'
                          : 'Chave de Acesso (mín. 6 caracteres)'}
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setFormAccessKey(generateAccessKey());
                        }}
                        className="text-[11px] font-semibold text-emerald-700 hover:underline inline-flex items-center gap-1"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Gerar Chave</span>
                      </button>
                    </div>
                    <input
                      type="text"
                      value={formAccessKey}
                      onChange={(e) => setFormAccessKey(e.target.value)}
                      placeholder={
                        editingOperator && editingOperator.hasAccessKey
                          ? 'Manter chave atual ou digitar nova'
                          : 'Ex: EDU-8K2M-4P9X'
                      }
                      required={!editingOperator || !editingOperator.hasAccessKey}
                      minLength={
                        !editingOperator || !editingOperator.hasAccessKey || formAccessKey.length > 0
                          ? 6
                          : undefined
                      }
                      className="w-full font-mono bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                </div>
              </div>

              {/* Role & Phone */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Perfil Funcional
                  </label>
                  <select
                    value={formCategory}
                    onChange={(e) => handleCategoryChange(e.target.value as OperatorRoleCategory)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
                  >
                    {Object.entries(ROLE_PRESETS).map(([key, preset]) => (
                      <option key={key} value={key}>
                        {preset.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Cargo Exibido no Sistema
                  </label>
                  <input
                    type="text"
                    value={formRoleTitle}
                    onChange={(e) => setFormRoleTitle(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
                    required
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Telefone (Opcional)
                  </label>
                  <input
                    type="tel"
                    value={formPhone}
                    onChange={(e) => setFormPhone(formatBrazilianPhone(e.target.value))}
                    placeholder="(11) 99999-9999"
                    className="w-full font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
                  />
                </div>
              </div>

              {/* Module Permissions */}
              <div className="pt-2 border-t border-slate-100 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-800">
                    Módulos Liberados ({formModules.length} selecionados)
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setFormModules(
                        ALL_MODULES.filter((m) => m.id !== 'external_notifications').map((m) => m.id)
                      )
                    }
                    className="text-[11px] font-semibold text-emerald-700 hover:text-emerald-800"
                  >
                    Selecionar Todos Operacionais
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-52 overflow-y-auto pr-1">
                  {ALL_MODULES.filter((mod) => mod.id !== 'external_notifications').map((mod) => {
                    const checked = formModules.includes(mod.id);
                    return (
                      <label
                        key={mod.id}
                        className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-colors ${
                          checked
                            ? 'border-emerald-300 bg-emerald-50/50'
                            : 'border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleModulePermission(mod.id)}
                          className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                        />
                        <div>
                          <span className="font-semibold text-slate-900 block">{mod.label}</span>
                          <span className="text-[11px] text-slate-500 leading-tight block">
                            {mod.description}
                          </span>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Classrooms Assignment */}
              <div className="pt-2 border-t border-slate-100 space-y-2">
                <span className="font-bold text-slate-800 block">
                  Turmas Vinculadas (opcional — vazio libera todas)
                </span>
                <div className="flex flex-wrap gap-2">
                  {classrooms.map((c) => {
                    const checked = formClassIds.includes(c.id);
                    return (
                      <label
                        key={c.id}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium cursor-pointer ${
                          checked
                            ? 'border-slate-900 bg-slate-900 text-white'
                            : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleClassroomAssignment(c.id)}
                          className="sr-only"
                        />
                        <span>{c.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Active Status */}
              <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formActive}
                    onChange={(e) => setFormActive(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  <span className="font-semibold text-slate-700">
                    Conta ativa (operador pode realizar login imediatamente)
                  </span>
                </label>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 font-medium text-slate-600 hover:text-slate-900"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={formSaving}
                  className="px-4 py-2 font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg shadow-2xs inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  {formSaving ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>{editingOperator ? 'Salvar Alterações' : 'Cadastrar Operador'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
