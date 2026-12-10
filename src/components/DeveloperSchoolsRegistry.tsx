import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  Building2,
  CalendarClock,
  CheckCircle2,
  Copy,
  Edit3,
  Eye,
  GraduationCap,
  KeyRound,
  Loader2,
  MapPin,
  Phone,
  Plus,
  Receipt,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Trash2,
  Unlock,
  Users,
} from 'lucide-react';
import {
  AuthRbacService,
  DEFAULT_EXPIRATION_DAYS,
  formatCurrencyBrl,
  generateAccessKey,
  generateAdminCode,
} from '../services/authRbacService';
import {
  BillingPaymentRecord,
  IssuedAccessKeyRecord,
  OperatorAccount,
  SchoolRecord,
} from '../types';

interface DeveloperSchoolsRegistryProps {
  schools: SchoolRecord[];
  allOperators: OperatorAccount[];
  payments: BillingPaymentRecord[];
  issuedKeys: IssuedAccessKeyRecord[];
  loading: boolean;
  onRefresh: () => Promise<void> | void;
  onNotify: (msg: string) => void;
  onError: (msg: string | null) => void;
}

type StatusFilter = 'all' | 'active' | 'expired' | 'blocked';

function formatIsoPtBr(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function formatDateTimePtBr(iso?: string): string {
  if (!iso) return 'Sem atividade registrada';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const DeveloperSchoolsRegistry: React.FC<DeveloperSchoolsRegistryProps> = ({
  schools,
  allOperators,
  payments,
  issuedKeys,
  loading,
  onRefresh,
  onNotify,
  onError,
}) => {
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [selectedSchoolId, setSelectedSchoolId] = useState<string | null>(null);

  // Create New School Form
  const [createOpen, setCreateOpen] = useState<boolean>(false);
  const [creating, setCreating] = useState<boolean>(false);
  const [newSchoolName, setNewSchoolName] = useState<string>('');
  const [newAdminName, setNewAdminName] = useState<string>('');
  const [newAdminEmail, setNewAdminEmail] = useState<string>('');
  const [newAdminCode, setNewAdminCode] = useState<string>(() => generateAdminCode());
  const [newAccessKey, setNewAccessKey] = useState<string>(() => generateAccessKey());
  const [newInep, setNewInep] = useState<string>('');
  const [newCnpj, setNewCnpj] = useState<string>('');
  const [newCity, setNewCity] = useState<string>('');
  const [newState, setNewState] = useState<string>('');
  const [newPhone, setNewPhone] = useState<string>('');
  const [newExpDays, setNewExpDays] = useState<string>(String(DEFAULT_EXPIRATION_DAYS));
  const [lastCreatedCreds, setLastCreatedCreds] = useState<{
    schoolName: string;
    adminEmail: string;
    adminCode: string;
    accessKey: string;
  } | null>(null);
  const [copiedNewCreds, setCopiedNewCreds] = useState<boolean>(false);

  // Dossier Edit & Actions State
  const [editMode, setEditMode] = useState<boolean>(false);
  const [savingEdit, setSavingEdit] = useState<boolean>(false);
  const [editForm, setEditForm] = useState({
    schoolName: '',
    inepCode: '',
    cnpj: '',
    city: '',
    state: '',
    phone: '',
    contactEmail: '',
    adminName: '',
    roleTitle: '',
    adminCode: '',
  });
  const [actionBusy, setActionBusy] = useState<boolean>(false);
  const [customDaysInput, setCustomDaysInput] = useState<string>('30');
  const [blockReasonInput, setBlockReasonInput] = useState<string>(
    'Bloqueio preventivo por inadimplência mensal.'
  );
  const [resetKeyInput, setResetKeyInput] = useState<string>(() => generateAccessKey());
  const [lastResetKeyResult, setLastResetKeyResult] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<boolean>(false);
  const [pendingDeleteSchool, setPendingDeleteSchool] = useState<SchoolRecord | null>(null);
  const [deletingSchoolId, setDeletingSchoolId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopyKey = async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // Ignore clipboard errors
    }
  };

  const operatorsBySchool = useMemo(() => {
    const map = new Map<string, OperatorAccount[]>();
    allOperators.forEach((op) => {
      const targetSchool =
        schools.find(
          (s) =>
            (op.schoolId && s.schoolId === op.schoolId) ||
            (op.createdBy && s.adminUid === op.createdBy)
        )?.schoolId || 'unassigned';
      const arr = map.get(targetSchool) || [];
      arr.push(op);
      map.set(targetSchool, arr);
    });
    return map;
  }, [schools, allOperators]);

  const kpis = useMemo(() => {
    const total = schools.length;
    let active = 0;
    let alerts = 0;
    let totalStudents = 0;
    let totalClassrooms = 0;
    let attendanceSum = 0;
    let attendanceCount = 0;

    schools.forEach((s) => {
      if (s.active && !s.keyBlocked && !s.isExpired) active += 1;
      if (s.keyBlocked || s.isExpired) alerts += 1;
      totalStudents += s.studentsCount || 0;
      totalClassrooms += s.classroomsCount || 0;
      if (s.averageAttendance > 0) {
        attendanceSum += s.averageAttendance;
        attendanceCount += 1;
      }
    });

    const avgAttendance =
      attendanceCount > 0 ? (attendanceSum / attendanceCount).toFixed(1) : '—';

    return {
      total,
      active,
      alerts,
      totalStudents,
      totalClassrooms,
      totalOperators: allOperators.length,
      avgAttendance,
    };
  }, [schools, allOperators]);

  const filteredSchools = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return schools.filter((s) => {
      if (statusFilter === 'active' && (s.keyBlocked || s.isExpired || !s.active)) return false;
      if (statusFilter === 'expired' && !s.isExpired) return false;
      if (statusFilter === 'blocked' && !s.keyBlocked) return false;
      if (!q) return true;
      const hay = `${s.schoolName} ${s.schoolId} ${s.inepCode} ${s.cnpj} ${s.city} ${s.state} ${s.adminName} ${s.adminEmail} ${s.adminCode}`.toLowerCase();
      return hay.includes(q);
    });
  }, [schools, searchQuery, statusFilter]);

  const selectedSchool = useMemo(
    () => schools.find((s) => s.schoolId === selectedSchoolId) || null,
    [schools, selectedSchoolId]
  );

  const openSchoolDossier = (s: SchoolRecord) => {
    setSelectedSchoolId(s.schoolId);
    setEditMode(false);
    setConfirmDelete(false);
    setLastResetKeyResult(null);
    setResetKeyInput(generateAccessKey());
    setEditForm({
      schoolName: s.schoolName,
      inepCode: s.inepCode,
      cnpj: s.cnpj,
      city: s.city,
      state: s.state,
      phone: s.phone,
      contactEmail: s.contactEmail,
      adminName: s.adminName,
      roleTitle: s.roleTitle,
      adminCode: s.adminCode,
    });
  };

  const handleCreateSchool = async (e: React.FormEvent) => {
    e.preventDefault();
    onError(null);
    setCreating(true);
    try {
      const res = await AuthRbacService.createSchoolByDeveloper({
        schoolName: newSchoolName,
        adminName: newAdminName,
        adminEmail: newAdminEmail,
        adminCode: newAdminCode,
        accessKey: newAccessKey,
        inepCode: newInep,
        cnpj: newCnpj,
        city: newCity,
        state: newState,
        phone: newPhone,
        expirationDays: Number(newExpDays) || DEFAULT_EXPIRATION_DAYS,
      });
      setLastCreatedCreds({
        schoolName: res.school.schoolName,
        adminEmail: res.school.adminEmail,
        adminCode: res.school.adminCode,
        accessKey: res.accessKey,
      });
      setNewSchoolName('');
      setNewAdminName('');
      setNewAdminEmail('');
      setNewAdminCode(generateAdminCode());
      setNewAccessKey(generateAccessKey());
      setNewInep('');
      setNewCnpj('');
      setNewCity('');
      setNewState('');
      setNewPhone('');
      setCreateOpen(false);
      onNotify(`Escola "${res.school.schoolName}" registrada com sucesso.`);
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao cadastrar escola.');
    } finally {
      setCreating(false);
    }
  };

  const handleSaveSchoolEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSchool) return;
    onError(null);
    setSavingEdit(true);
    try {
      await AuthRbacService.updateSchoolProfileByDeveloper(selectedSchool.schoolId, editForm);
      setEditMode(false);
      onNotify(`Registro da escola "${editForm.schoolName}" atualizado.`);
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao atualizar dados da escola.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleAdjustSchoolExpiration = async (days: number) => {
    if (!selectedSchool) return;
    onError(null);
    setActionBusy(true);
    try {
      await AuthRbacService.updateLicenseExpirationByDeveloper({
        daysFromNow: days,
        schoolId: selectedSchool.schoolId,
      });
      onNotify(
        days <= 0
          ? `Licença de "${selectedSchool.schoolName}" marcada como expirada.`
          : `Validade de "${selectedSchool.schoolName}" ajustada para +${days} dia(s).`
      );
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao ajustar validade.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleToggleSchoolBlock = async (blocked: boolean) => {
    if (!selectedSchool) return;
    onError(null);
    setActionBusy(true);
    try {
      await AuthRbacService.setAccessKeyBlockStatusByDeveloper({
        blocked,
        reason: blockReasonInput,
        schoolId: selectedSchool.schoolId,
      });
      onNotify(
        blocked
          ? `Acesso da escola "${selectedSchool.schoolName}" bloqueado.`
          : `Acesso da escola "${selectedSchool.schoolName}" desbloqueado.`
      );
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao alterar bloqueio.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleResetSchoolAccessKey = async () => {
    if (!selectedSchool) return;
    onError(null);
    setActionBusy(true);
    try {
      const res = await AuthRbacService.updateSchoolAccessKeyByDeveloper({
        schoolId: selectedSchool.schoolId,
        newAccessKey: resetKeyInput,
      });
      setLastResetKeyResult(res.accessKey);
      setResetKeyInput(generateAccessKey());
      onNotify(`Nova Chave de Acesso definida para "${selectedSchool.schoolName}".`);
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao redefinir chave de acesso.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleDeleteSchool = async () => {
    if (!selectedSchool) return;
    onError(null);
    setActionBusy(true);
    try {
      const removedName = selectedSchool.schoolName;
      await AuthRbacService.deleteSchoolByDeveloper(selectedSchool.schoolId);
      setSelectedSchoolId(null);
      setConfirmDelete(false);
      setPendingDeleteSchool(null);
      onNotify(
        `Escola "${removedName}" excluída em toda a aplicação. O administrador só poderá acessar novamente mediante novo cadastro.`
      );
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao remover escola.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleDeleteSchoolFromTable = async (school: SchoolRecord) => {
    onError(null);
    setDeletingSchoolId(school.schoolId);
    try {
      await AuthRbacService.deleteSchoolByDeveloper(school.schoolId);
      setPendingDeleteSchool(null);
      if (selectedSchoolId === school.schoolId) {
        setSelectedSchoolId(null);
      }
      onNotify(
        `Escola "${school.schoolName}" excluída em toda a aplicação. O administrador só poderá acessar novamente mediante novo cadastro.`
      );
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao excluir escola.');
    } finally {
      setDeletingSchoolId(null);
    }
  };

  // ================= DOSSIER VIEW FOR A SELECTED SCHOOL =================
  if (selectedSchool) {
    const schoolOps = operatorsBySchool.get(selectedSchool.schoolId) || [];
    const schoolPayments = payments.filter(
      (p) =>
        p.schoolId === selectedSchool.schoolId ||
        (p.payerUid && p.payerUid === selectedSchool.adminUid) ||
        p.adminCode === selectedSchool.adminCode
    );
    const schoolKeys = issuedKeys.filter(
      (k) =>
        k.schoolId === selectedSchool.schoolId ||
        (k.adminEmail && k.adminEmail.toLowerCase() === selectedSchool.adminEmail.toLowerCase())
    );
    const isPrePending = selectedSchool.adminUid.startsWith('pre-');

    return (
      <div className="space-y-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
          <button
            type="button"
            onClick={() => setSelectedSchoolId(null)}
            className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Voltar para Todas as Escolas</span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {!selectedSchool.isLegacySingleLock && (
              <button
                type="button"
                onClick={() => setEditMode((v) => !v)}
                className="px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 rounded-lg font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5 text-slate-600" />
                <span>{editMode ? 'Cancelar Edição' : 'Editar Dados da Escola'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onRefresh}
              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Atualizar</span>
            </button>
          </div>
        </div>

        {/* School Identity & License Banner */}
        <div className="border border-slate-200 rounded-xl p-4 bg-white space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Building2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <h3 className="text-base font-bold text-slate-900">
                  {selectedSchool.schoolName}
                </h3>
                <span className="font-mono text-[11px] text-slate-500">
                  #{selectedSchool.schoolId}
                </span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
                <span>
                  Diretor/Admin: <strong className="text-slate-900">{selectedSchool.adminName}</strong>{' '}
                  (<span className="font-mono">{selectedSchool.adminCode}</span>)
                </span>
                <span className="font-mono">{selectedSchool.adminEmail || 'E-mail não informado'}</span>
                {selectedSchool.city && (
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-3 h-3 text-slate-400" />
                    {selectedSchool.city}
                    {selectedSchool.state ? `/${selectedSchool.state}` : ''}
                  </span>
                )}
              </div>
            </div>

            <div className="text-right shrink-0">
              <div
                className={`text-xs font-bold ${
                  selectedSchool.keyBlocked
                    ? 'text-rose-700'
                    : selectedSchool.isExpired
                      ? 'text-amber-700'
                      : 'text-emerald-700'
                }`}
              >
                {selectedSchool.keyBlocked
                  ? 'BLOQUEADA (INADIMPLÊNCIA)'
                  : selectedSchool.isExpired
                    ? 'LICENÇA EXPIRADA'
                    : isPrePending
                      ? 'AGUARDANDO 1º LOGIN DO DIRETOR'
                      : `ATIVA · ${selectedSchool.daysRemaining}d restante(s)`}
              </div>
              <div className="font-mono tabular-nums text-[11px] text-slate-500 mt-0.5">
                Vencimento: {formatIsoPtBr(selectedSchool.licenseExpiresAtIso)}
              </div>
            </div>
          </div>

          {/* Institutional Metadata Grid or Inline Edit Form */}
          {editMode ? (
            <form onSubmit={handleSaveSchoolEdit} className="border-t border-slate-200 pt-3 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">Nome da Escola</label>
                  <input
                    type="text"
                    required
                    value={editForm.schoolName}
                    onChange={(e) => setEditForm((f) => ({ ...f, schoolName: e.target.value }))}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">ID Admin</label>
                  <input
                    type="text"
                    required
                    value={editForm.adminCode}
                    onChange={(e) =>
                      setEditForm((f) => ({ ...f, adminCode: e.target.value.toUpperCase() }))
                    }
                    className="w-full font-mono uppercase bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">INEP</label>
                  <input
                    type="text"
                    value={editForm.inepCode}
                    onChange={(e) => setEditForm((f) => ({ ...f, inepCode: e.target.value }))}
                    className="w-full font-mono bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">CNPJ</label>
                  <input
                    type="text"
                    value={editForm.cnpj}
                    onChange={(e) => setEditForm((f) => ({ ...f, cnpj: e.target.value }))}
                    className="w-full font-mono bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Cidade</label>
                  <input
                    type="text"
                    value={editForm.city}
                    onChange={(e) => setEditForm((f) => ({ ...f, city: e.target.value }))}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">UF</label>
                  <input
                    type="text"
                    maxLength={2}
                    value={editForm.state}
                    onChange={(e) =>
                      setEditForm((f) => ({ ...f, state: e.target.value.toUpperCase() }))
                    }
                    className="w-full font-mono uppercase bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Responsável / Diretor</label>
                  <input
                    type="text"
                    required
                    value={editForm.adminName}
                    onChange={(e) => setEditForm((f) => ({ ...f, adminName: e.target.value }))}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Telefone</label>
                  <input
                    type="text"
                    value={editForm.phone}
                    onChange={(e) => setEditForm((f) => ({ ...f, phone: e.target.value }))}
                    className="w-full font-mono bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">E-mail de Contato</label>
                  <input
                    type="email"
                    value={editForm.contactEmail}
                    onChange={(e) => setEditForm((f) => ({ ...f, contactEmail: e.target.value }))}
                    className="w-full font-mono bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white font-semibold rounded-lg inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  {savingEdit ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  <span>Salvar Dados da Escola</span>
                </button>
              </div>
            </form>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 border-t border-slate-100 pt-3 text-[11px]">
              <div>
                <span className="text-slate-500 block">Código INEP</span>
                <span className="font-mono font-semibold text-slate-900">
                  {selectedSchool.inepCode || 'Não informado'}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">CNPJ Institucional</span>
                <span className="font-mono font-semibold text-slate-900">
                  {selectedSchool.cnpj || 'Não informado'}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Telefone / Contato</span>
                <span className="font-mono font-semibold text-slate-900 inline-flex items-center gap-1">
                  <Phone className="w-3 h-3 text-slate-400" />
                  {selectedSchool.phone || 'Não informado'}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Última Atividade</span>
                <span className="font-mono text-slate-700">
                  {formatDateTimePtBr(selectedSchool.lastActivityAtIso)}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Live School Operational Data */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          <div className="border border-slate-200 rounded-xl p-3 bg-white">
            <div className="text-[10px] font-medium text-slate-500">Alunos</div>
            <div className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {selectedSchool.studentsCount}
            </div>
          </div>
          <div className="border border-slate-200 rounded-xl p-3 bg-white">
            <div className="text-[10px] font-medium text-slate-500">Turmas</div>
            <div className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {selectedSchool.classroomsCount}
            </div>
          </div>
          <div className="border border-slate-200 rounded-xl p-3 bg-white">
            <div className="text-[10px] font-medium text-slate-500">Operadores</div>
            <div className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {Math.max(selectedSchool.operatorsCount, schoolOps.length)}
            </div>
          </div>
          <div className="border border-slate-200 rounded-xl p-3 bg-white">
            <div className="text-[10px] font-medium text-slate-500">Alerta Vermelho</div>
            <div className="text-base font-bold font-mono tabular-nums text-rose-700 mt-0.5">
              {selectedSchool.criticalStudentsCount}
            </div>
          </div>
          <div className="border border-slate-200 rounded-xl p-3 bg-white">
            <div className="text-[10px] font-medium text-slate-500">Busca Ativa</div>
            <div className="text-base font-bold font-mono tabular-nums text-amber-700 mt-0.5">
              {selectedSchool.activeBuscaCasesCount}
            </div>
          </div>
          <div className="border border-slate-200 rounded-xl p-3 bg-white">
            <div className="text-[10px] font-medium text-slate-500">Frequência Média</div>
            <div className="text-base font-bold font-mono tabular-nums text-emerald-700 mt-0.5">
              {selectedSchool.averageAttendance > 0
                ? `${selectedSchool.averageAttendance.toFixed(1)}%`
                : '—'}
            </div>
          </div>
        </div>

        {/* School License & Access Controls */}
        <div className="border border-slate-200 rounded-xl p-4 bg-slate-50 space-y-3">
          <div className="font-bold text-slate-900">
            Controle de Licença & Bloqueio desta Escola
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="number"
              min={1}
              max={365}
              value={customDaysInput}
              onChange={(e) => setCustomDaysInput(e.target.value)}
              className="w-20 font-mono bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-900"
            />
            <button
              type="button"
              disabled={actionBusy}
              onClick={() => handleAdjustSchoolExpiration(Math.max(1, Number(customDaysInput) || 30))}
              className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <CalendarClock className="w-3.5 h-3.5" />
              <span>Aplicar Prazo (+{customDaysInput || 30}d)</span>
            </button>
            <button
              type="button"
              disabled={actionBusy}
              onClick={() => handleAdjustSchoolExpiration(0)}
              className="px-3 py-1.5 bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300 rounded-lg font-semibold cursor-pointer"
            >
              Expirar Agora (0d)
            </button>

            {!selectedSchool.keyBlocked ? (
              <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
                <input
                  type="text"
                  value={blockReasonInput}
                  onChange={(e) => setBlockReasonInput(e.target.value)}
                  placeholder="Motivo do bloqueio"
                  className="flex-1 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-[11px]"
                />
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => handleToggleSchoolBlock(true)}
                  className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Ban className="w-3.5 h-3.5" />
                  <span>Bloquear Escola</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => handleToggleSchoolBlock(false)}
                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>Desbloquear Escola</span>
              </button>
            )}

            {!confirmDelete ? (
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => setConfirmDelete(true)}
                className="px-3 py-1.5 bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 rounded-lg font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Excluir Registro</span>
              </button>
            ) : (
              <div className="w-full bg-rose-50 border border-rose-200 rounded-lg p-2.5 flex flex-wrap items-center justify-between gap-2">
                <span className="text-rose-900 font-medium">
                  Excluir "{selectedSchool.schoolName}" permanentemente em toda a aplicação? O administrador perderá acesso imediato e só poderá entrar novamente com um novo cadastro.
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={handleDeleteSchool}
                    className="px-3 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {actionBusy ? 'Excluindo...' : 'Confirmar Exclusão'}
                  </button>
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => setConfirmDelete(false)}
                    className="px-2 py-1 text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            )}
          </div>

          {!selectedSchool.isLegacySingleLock && (
            <div className="pt-3 border-t border-slate-200 space-y-2">
              <div className="font-bold text-slate-800 flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-amber-600" />
                <span>Definir / Redefinir Chave de Acesso Administrativa</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  minLength={6}
                  maxLength={64}
                  value={resetKeyInput}
                  onChange={(e) => setResetKeyInput(e.target.value)}
                  placeholder="EDU-XXXX-XXXX"
                  className="font-mono bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-900 min-w-[180px]"
                />
                <button
                  type="button"
                  onClick={() => setResetKeyInput(generateAccessKey())}
                  className="px-2.5 py-1.5 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-lg font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Gerar</span>
                </button>
                <button
                  type="button"
                  disabled={actionBusy || resetKeyInput.trim().length < 6}
                  onClick={handleResetSchoolAccessKey}
                  className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-semibold inline-flex items-center gap-1 disabled:opacity-60 cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Aplicar Nova Chave</span>
                </button>
              </div>
              {lastResetKeyResult && (
                <div className="bg-slate-900 text-white rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="font-mono text-[11px]">
                    Nova Chave Ativa: <strong className="text-amber-300">{lastResetKeyResult}</strong>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      handleCopyKey(
                        `reset-${selectedSchool.schoolId}`,
                        `EduRadar — Acesso da Escola ${selectedSchool.schoolName}\nE-mail: ${selectedSchool.adminEmail}\nID Admin: ${selectedSchool.adminCode}\nChave de Acesso: ${lastResetKeyResult}`
                      )
                    }
                    className="px-2 py-1 bg-slate-800 hover:bg-slate-700 rounded text-[10px] font-semibold inline-flex items-center gap-1"
                  >
                    <Copy className="w-3 h-3" />
                    <span>{copiedId === `reset-${selectedSchool.schoolId}` ? 'Copiada!' : 'Copiar Credenciais'}</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* School Operators + Financial Ledger Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Registered Operators of This School */}
          <div className="border border-slate-200 rounded-xl bg-white overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <div className="font-bold text-slate-900 flex items-center gap-1.5">
                <Users className="w-4 h-4 text-emerald-600" />
                <span>Operadores da Escola ({schoolOps.length})</span>
              </div>
            </div>
            {schoolOps.length === 0 ? (
              <div className="p-5 text-center text-slate-500 text-[11px]">
                Nenhum operador cadastrado pelo diretor desta escola até o momento.
              </div>
            ) : (
              <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
                {schoolOps.map((op) => (
                  <div key={op.id} className="px-4 py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 truncate">
                        {op.name}{' '}
                        <span className="font-mono text-[10px] text-slate-500">
                          ({op.operatorCode})
                        </span>
                      </div>
                      <div className="font-mono text-[10px] text-slate-500 truncate">
                        {op.email} · {op.roleTitle}
                      </div>
                      {op.accessKeyPlain && (
                        <div className="mt-1 flex items-center gap-1.5 font-mono text-[11px] font-semibold text-emerald-700">
                          <span>Chave: {op.accessKeyPlain}</span>
                          <button
                            type="button"
                            onClick={() => handleCopyKey(`op-${op.id}`, op.accessKeyPlain!)}
                            className="text-slate-500 hover:text-slate-900 inline-flex items-center gap-0.5 text-[10px]"
                            title="Copiar chave do operador"
                          >
                            <Copy className="w-3 h-3" />
                            <span>{copiedId === `op-${op.id}` ? 'Copiada' : 'Copiar'}</span>
                          </button>
                        </div>
                      )}
                    </div>
                    <div className="text-right shrink-0">
                      <span
                        className={`text-[11px] font-semibold ${
                          op.active ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {op.active ? 'Ativo' : 'Suspenso'}
                      </span>
                      <div className="text-[10px] text-slate-400">
                        {op.allowedModules.length} módulos
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Payments & Keys of This School */}
          <div className="border border-slate-200 rounded-xl bg-white overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <div className="font-bold text-slate-900 flex items-center gap-1.5">
                <Receipt className="w-4 h-4 text-sky-600" />
                <span>Pagamentos & Chaves ({schoolPayments.length} pag. · {schoolKeys.length} chaves)</span>
              </div>
            </div>
            {schoolPayments.length === 0 && schoolKeys.length === 0 ? (
              <div className="p-5 text-center text-slate-500 text-[11px]">
                Nenhum pagamento ou chave vinculada registrada ainda.
              </div>
            ) : (
              <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
                {schoolPayments.map((pay) => (
                  <div key={pay.id} className="px-4 py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-slate-900">
                        {pay.bankConfirmationCode} · {pay.paymentMethod}
                      </div>
                      <div className="text-[10px] text-slate-500 font-mono">
                        {pay.createdAt} · Vigência até {formatIsoPtBr(pay.periodEndIso)}
                      </div>
                    </div>
                    <div className="font-mono font-bold text-emerald-700 shrink-0">
                      {formatCurrencyBrl(pay.amountCents)}
                    </div>
                  </div>
                ))}
                {schoolKeys.map((k) => (
                  <div key={k.id} className="px-4 py-2.5 flex items-center justify-between gap-2 bg-slate-50/50">
                    <div>
                      <div className="font-mono font-bold text-slate-900 flex items-center gap-2 flex-wrap">
                        <span>{k.keyPreview || 'Chave sem prévia'}</span>
                        {k.keyPreview && (
                          <button
                            type="button"
                            onClick={() => handleCopyKey(`key-${k.id}`, k.keyPreview)}
                            className="text-slate-500 hover:text-slate-900 inline-flex items-center gap-0.5 text-[10px] font-sans font-semibold"
                            title="Copiar chave completa"
                          >
                            <Copy className="w-3 h-3" />
                            <span>{copiedId === `key-${k.id}` ? 'Copiada' : 'Copiar'}</span>
                          </button>
                        )}
                        <span className="text-slate-500 font-normal">· {k.adminCode}</span>
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {k.source} · Expira em {formatIsoPtBr(k.expiresAtIso)}
                      </div>
                    </div>
                    <span
                      className={`text-[11px] font-bold ${
                        k.status === 'blocked_non_payment'
                          ? 'text-rose-700'
                          : k.status === 'expired'
                            ? 'text-amber-700'
                            : 'text-emerald-700'
                      }`}
                    >
                      {k.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ================= MAIN MULTI-SCHOOL REGISTRY TABLE VIEW =================
  return (
    <div className="space-y-4 text-xs">
      {/* Header & Action Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>Escolas Cadastradas & Dados da Rede</span>
          </h3>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Visualize todas as instituições atendidas pelo EduRadar, dados operacionais em tempo real, equipe e status de licença.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setCreateOpen((v) => !v)}
          className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>{createOpen ? 'Fechar Cadastro' : 'Cadastrar Nova Escola'}</span>
        </button>
      </div>

      {/* Credentials Alert After Developer Created a School */}
      {lastCreatedCreds && (
        <div className="bg-slate-900 text-white rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="font-bold text-emerald-400 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Escola Pré-Registrada: {lastCreatedCreds.schoolName}</span>
            </div>
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(
                    `EduRadar — Acesso da Escola ${lastCreatedCreds.schoolName}\nE-mail: ${lastCreatedCreds.adminEmail}\nID Admin: ${lastCreatedCreds.adminCode}\nChave Prévia: ${lastCreatedCreds.accessKey}`
                  );
                  setCopiedNewCreds(true);
                  setTimeout(() => setCopiedNewCreds(false), 2500);
                } catch {
                  // Ignore clipboard errors
                }
              }}
              className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 rounded text-[11px] font-semibold inline-flex items-center gap-1"
            >
              <Copy className="w-3 h-3" />
              <span>{copiedNewCreds ? 'Copiado!' : 'Copiar Credenciais'}</span>
            </button>
          </div>
          <div className="font-mono text-[11px] text-slate-200">
            E-mail: {lastCreatedCreds.adminEmail} · ID: {lastCreatedCreds.adminCode} · Chave:{' '}
            <strong className="text-amber-300">{lastCreatedCreds.accessKey}</strong>
          </div>
          <p className="text-[11px] text-slate-400">
            O diretor desta escola já pode entrar diretamente em &quot;Administrador → Entrar (Login)&quot; com o e-mail Google, ID e chave acima (ou completar o perfil em &quot;Cadastrar Nova Escola → Tenho Chave Prévia&quot;).
          </p>
        </div>
      )}

      {/* Create New School Form */}
      {createOpen && (
        <form
          onSubmit={handleCreateSchool}
          className="border border-emerald-200 bg-emerald-50/50 rounded-xl p-4 space-y-3"
        >
          <div className="font-bold text-slate-900 flex items-center gap-1.5">
            <GraduationCap className="w-4 h-4 text-emerald-600" />
            <span>Pré-Cadastrar Nova Instituição de Ensino</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block font-semibold text-slate-700 mb-1">Nome da Escola</label>
              <input
                type="text"
                required
                value={newSchoolName}
                onChange={(e) => setNewSchoolName(e.target.value)}
                placeholder="Ex: EE Prof. Clarice Lispector"
                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-semibold text-slate-700">ID Admin</label>
                <button
                  type="button"
                  onClick={() => setNewAdminCode(generateAdminCode())}
                  className="text-[10px] font-semibold text-emerald-700 hover:underline"
                >
                  Gerar
                </button>
              </div>
              <input
                type="text"
                required
                value={newAdminCode}
                onChange={(e) => setNewAdminCode(e.target.value.toUpperCase())}
                className="w-full font-mono uppercase bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Diretor(a) / Responsável</label>
              <input
                type="text"
                required
                value={newAdminName}
                onChange={(e) => setNewAdminName(e.target.value)}
                placeholder="Nome completo"
                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">E-mail Google do Diretor</label>
              <input
                type="email"
                required
                value={newAdminEmail}
                onChange={(e) => setNewAdminEmail(e.target.value)}
                placeholder="direcao@gmail.com"
                className="w-full font-mono bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-semibold text-slate-700">Chave de Ativação</label>
                <button
                  type="button"
                  onClick={() => setNewAccessKey(generateAccessKey())}
                  className="text-[10px] font-semibold text-emerald-700 hover:underline"
                >
                  Nova
                </button>
              </div>
              <input
                type="text"
                required
                minLength={6}
                value={newAccessKey}
                onChange={(e) => setNewAccessKey(e.target.value)}
                className="w-full font-mono bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">INEP</label>
              <input
                type="text"
                value={newInep}
                onChange={(e) => setNewInep(e.target.value)}
                placeholder="3500..."
                className="w-full font-mono bg-white border border-slate-200 rounded-lg px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">CNPJ</label>
              <input
                type="text"
                value={newCnpj}
                onChange={(e) => setNewCnpj(e.target.value)}
                placeholder="00.000.000/0001-00"
                className="w-full font-mono bg-white border border-slate-200 rounded-lg px-2.5 py-1.5"
              />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className="block font-semibold text-slate-700 mb-1">Cidade</label>
              <input
                type="text"
                value={newCity}
                onChange={(e) => setNewCity(e.target.value)}
                placeholder="São Paulo"
                className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">UF</label>
              <input
                type="text"
                maxLength={2}
                value={newState}
                onChange={(e) => setNewState(e.target.value.toUpperCase())}
                placeholder="SP"
                className="w-full font-mono uppercase bg-white border border-slate-200 rounded-lg px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Telefone</label>
              <input
                type="text"
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                placeholder="(11) 9..."
                className="w-full font-mono bg-white border border-slate-200 rounded-lg px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Validade (dias)</label>
              <input
                type="number"
                min={1}
                max={365}
                value={newExpDays}
                onChange={(e) => setNewExpDays(e.target.value)}
                className="w-full font-mono bg-white border border-slate-200 rounded-lg px-2.5 py-1.5"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="px-3 py-2 text-slate-600 font-semibold"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={creating}
              className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              {creating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5 text-emerald-400" />}
              <span>Registrar Escola & Gerar Chave</span>
            </button>
          </div>
        </form>
      )}

      {/* 4-Column Multi-School KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="border border-slate-200 rounded-xl p-3 bg-white">
          <div className="text-[11px] font-medium text-slate-500">Escolas Registradas</div>
          <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
            {kpis.total}
          </div>
          <div className="text-[11px] text-emerald-700 font-mono tabular-nums">
            {kpis.active} ativa(s)
          </div>
        </div>
        <div className="border border-slate-200 rounded-xl p-3 bg-white">
          <div className="text-[11px] font-medium text-slate-500">Alertas de Licença</div>
          <div className="text-lg font-bold font-mono tabular-nums text-rose-700 mt-0.5">
            {kpis.alerts}
          </div>
          <div className="text-[11px] text-slate-500">Expiradas ou bloqueadas</div>
        </div>
        <div className="border border-slate-200 rounded-xl p-3 bg-white">
          <div className="text-[11px] font-medium text-slate-500">Alunos Monitorados</div>
          <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
            {kpis.totalStudents}
          </div>
          <div className="text-[11px] text-slate-500 font-mono tabular-nums">
            {kpis.totalClassrooms} turmas · Freq. {kpis.avgAttendance}{kpis.avgAttendance !== '—' ? '%' : ''}
          </div>
        </div>
        <div className="border border-slate-200 rounded-xl p-3 bg-white">
          <div className="text-[11px] font-medium text-slate-500">Equipe de Operadores</div>
          <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
            {kpis.totalOperators}
          </div>
          <div className="text-[11px] text-slate-500">Usuários distribuídos na rede</div>
        </div>
      </div>

      {/* Search + Filter Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="relative flex-1 max-w-md">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar escola, cidade, INEP, CNPJ, diretor ou e-mail..."
            className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-[11px] text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
        </div>

        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
          {(
            [
              { id: 'all', label: 'Todas' },
              { id: 'active', label: 'Ativas' },
              { id: 'expired', label: 'Expiradas' },
              { id: 'blocked', label: 'Bloqueadas' },
            ] as { id: StatusFilter; label: string }[]
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setStatusFilter(f.id)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
                statusFilter === f.id
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Table-level Delete Confirmation Banner */}
      {pendingDeleteSchool && (
        <div className="border border-rose-300 bg-rose-50 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="font-bold text-rose-900 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>Confirmar exclusão permanente de "{pendingDeleteSchool.schoolName}"</span>
            </div>
            <p className="text-[11px] text-rose-800 leading-relaxed">
              Esta ação reflete em toda a aplicação: remove a escola, seus operadores, chaves vinculadas e o acesso do administrador{' '}
              <strong className="font-mono">
                {pendingDeleteSchool.adminEmail || pendingDeleteSchool.adminCode}
              </strong>
              . O administrador excluído não poderá entrar novamente no login, salvo mediante um novo cadastro.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={deletingSchoolId === pendingDeleteSchool.schoolId}
              onClick={() => void handleDeleteSchoolFromTable(pendingDeleteSchool)}
              className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg font-semibold text-[11px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {deletingSchoolId === pendingDeleteSchool.schoolId ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Trash2 className="w-3.5 h-3.5" />
              )}
              <span>
                {deletingSchoolId === pendingDeleteSchool.schoolId
                  ? 'Excluindo...'
                  : 'Confirmar Exclusão'}
              </span>
            </button>
            <button
              type="button"
              disabled={deletingSchoolId === pendingDeleteSchool.schoolId}
              onClick={() => setPendingDeleteSchool(null)}
              className="px-3 py-1.5 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-lg font-semibold text-[11px] cursor-pointer"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {/* Schools Registry Table */}
      <div className="border border-slate-200 rounded-xl bg-white overflow-hidden">
        {loading && schools.length === 0 ? (
          <div className="py-10 text-center text-slate-500 flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
            <span>Carregando registros das escolas...</span>
          </div>
        ) : filteredSchools.length === 0 ? (
          <div className="py-10 px-4 text-center space-y-2">
            <Building2 className="w-7 h-7 text-slate-400 mx-auto" />
            <div className="font-bold text-slate-800">Nenhuma escola encontrada</div>
            <p className="text-[11px] text-slate-500 max-w-md mx-auto">
              As escolas cadastradas via checkout, chave prévia ou cadastradas manualmente por aqui aparecerão listadas com seus dados operacionais.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto max-h-96 overflow-y-auto">
            <table className="w-full text-left border-collapse text-[11px]">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                <tr>
                  <th className="py-2.5 px-3.5 font-semibold">Escola & Localização</th>
                  <th className="py-2.5 px-3.5 font-semibold">Diretor / Administrador</th>
                  <th className="py-2.5 px-3.5 font-semibold">Dados Operacionais</th>
                  <th className="py-2.5 px-3.5 font-semibold">Licença & Status</th>
                  <th className="py-2.5 px-3.5 font-semibold text-right">Dossiê</th>
                  <th className="py-2.5 px-3.5 font-semibold text-right">Excluir</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredSchools.map((s) => {
                  const opsCount = Math.max(
                    s.operatorsCount || 0,
                    (operatorsBySchool.get(s.schoolId) || []).length
                  );
                  const isPre = s.adminUid.startsWith('pre-');
                  const isTargetDelete = pendingDeleteSchool?.schoolId === s.schoolId;
                  const isDeletingRow = deletingSchoolId === s.schoolId;
                  return (
                    <tr
                      key={s.schoolId}
                      className={`transition-colors ${
                        isTargetDelete ? 'bg-rose-50/80' : 'hover:bg-slate-50/80'
                      }`}
                    >
                      <td className="py-2.5 px-3.5">
                        <div className="font-bold text-slate-900">{s.schoolName}</div>
                        <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                          {s.city ? `${s.city}${s.state ? `/${s.state}` : ''} · ` : ''}
                          {s.inepCode ? `INEP ${s.inepCode}` : `#${s.schoolId.slice(0, 14)}`}
                        </div>
                      </td>
                      <td className="py-2.5 px-3.5">
                        <div className="font-semibold text-slate-800 flex items-center gap-1">
                          <ShieldCheck className="w-3 h-3 text-emerald-600 shrink-0" />
                          <span>{s.adminName}</span>
                          <span className="font-mono text-slate-500">({s.adminCode})</span>
                        </div>
                        <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                          {s.adminEmail || '—'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3.5 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        <div>
                          {s.studentsCount} alunos · {s.classroomsCount} turmas · {opsCount} op.
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {s.criticalStudentsCount} verm. · {s.activeBuscaCasesCount} casos ·{' '}
                          {s.averageAttendance > 0 ? `${s.averageAttendance.toFixed(1)}% freq.` : 'Sem sync'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3.5 whitespace-nowrap">
                        <div
                          className={`font-bold flex items-center gap-1 ${
                            s.keyBlocked
                              ? 'text-rose-700'
                              : s.isExpired
                                ? 'text-amber-700'
                                : 'text-emerald-700'
                          }`}
                        >
                          {(s.keyBlocked || s.isExpired) && (
                            <AlertTriangle className="w-3 h-3 shrink-0" />
                          )}
                          <span>
                            {s.keyBlocked
                              ? 'Bloqueada'
                              : s.isExpired
                                ? 'Expirada'
                                : isPre
                                  ? 'Pré-cadastrada'
                                  : `Ativa (${s.daysRemaining}d)`}
                          </span>
                        </div>
                        <div className="text-[10px] font-mono tabular-nums text-slate-500">
                          Venc: {formatIsoPtBr(s.licenseExpiresAtIso)}
                        </div>
                      </td>
                      <td className="py-2.5 px-3.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openSchoolDossier(s)}
                          className="px-2.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Eye className="w-3 h-3" />
                          <span>Dados & Gestão</span>
                        </button>
                      </td>
                      <td className="py-2.5 px-3.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          disabled={isDeletingRow}
                          onClick={() =>
                            setPendingDeleteSchool((prev) =>
                              prev?.schoolId === s.schoolId ? null : s
                            )
                          }
                          title={`Excluir escola ${s.schoolName}`}
                          className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 border cursor-pointer disabled:opacity-50 ${
                            isTargetDelete
                              ? 'bg-rose-600 text-white border-rose-600'
                              : 'bg-white hover:bg-rose-50 text-rose-700 border-rose-200'
                          }`}
                        >
                          {isDeletingRow ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Trash2 className="w-3 h-3" />
                          )}
                          <span>Excluir</span>
                        </button>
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
  );
};
