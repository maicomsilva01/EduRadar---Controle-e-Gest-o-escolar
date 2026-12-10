import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  CheckCircle2,
  Loader2,
  RotateCcw,
  Save,
  ShieldAlert,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { Student, UserSessionProfile } from '../types';
import {
  DEFAULT_MIN_ATTENDANCE_RATE,
  StorageService,
  clampAttendanceThreshold,
} from '../services/storageService';
import { SchoolRosterSyncService } from '../services/schoolRosterSyncService';
import { AuthRbacService } from '../services/authRbacService';
import { ReportBrandingEditor } from './ReportBrandingEditor';

interface SchoolSettingsModuleProps {
  adminSession: UserSessionProfile;
  students: Student[];
  onNotify?: (msg: string) => void;
  onSessionUpdated?: (updatedSession: UserSessionProfile) => void;
}

const PRESET_THRESHOLDS = [
  {
    value: 75,
    title: '75% · Piso Legal (LDB)',
    subtitle: 'Máx. 25% de faltas',
  },
  {
    value: 80,
    title: '80% · Preventivo Padrão',
    subtitle: 'Recomendado (5% margem)',
  },
  {
    value: 85,
    title: '85% · Rigoroso',
    subtitle: 'Intervenção antecipada',
  },
  {
    value: 90,
    title: '90% · Alta Retenção',
    subtitle: 'Meta de excelência',
  },
];

export const SchoolSettingsModule: React.FC<SchoolSettingsModuleProps> = ({
  adminSession,
  students,
  onNotify,
  onSessionUpdated,
}) => {
  const savedPolicy = StorageService.getAttendancePolicy();
  const [draftRate, setDraftRate] = useState<number>(savedPolicy.minAttendanceRate);
  const [saving, setSaving] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // School institutional profile state (strictly isolated to adminSession.schoolId)
  const [profileLoading, setProfileLoading] = useState<boolean>(false);
  const [profileSaving, setProfileSaving] = useState<boolean>(false);
  const [brandingSyncNonce, setBrandingSyncNonce] = useState<number>(0);
  const [instSchoolName, setInstSchoolName] = useState<string>(adminSession.schoolName || '');
  const [instInepCode, setInstInepCode] = useState<string>('');
  const [instCnpj, setInstCnpj] = useState<string>('');
  const [instCity, setInstCity] = useState<string>('');
  const [instState, setInstState] = useState<string>('');
  const [instPhone, setInstPhone] = useState<string>('');
  const [instContactEmail, setInstContactEmail] = useState<string>(adminSession.email || '');
  const [instAdminName, setInstAdminName] = useState<string>(adminSession.displayName || '');
  const [instRoleTitle, setInstRoleTitle] = useState<string>(adminSession.roleTitle || '');

  useEffect(() => {
    let active = true;
    const schoolId = adminSession.schoolId;
    setInstSchoolName(adminSession.schoolName || '');
    setInstContactEmail(adminSession.email || '');
    setInstAdminName(adminSession.displayName || '');
    setInstRoleTitle(adminSession.roleTitle || '');

    if (!schoolId || schoolId === 'legacy-lock') return;

    setProfileLoading(true);
    void AuthRbacService.getOwnSchoolProfile(schoolId)
      .then((rec) => {
        if (!active || !rec) return;
        setInstSchoolName(rec.schoolName || adminSession.schoolName || '');
        setInstInepCode(rec.inepCode || '');
        setInstCnpj(rec.cnpj || '');
        setInstCity(rec.city || '');
        setInstState(rec.state || '');
        setInstPhone(rec.phone || '');
        setInstContactEmail(rec.contactEmail || adminSession.email || '');
        setInstAdminName(rec.adminName || adminSession.displayName || '');
        setInstRoleTitle(rec.roleTitle || adminSession.roleTitle || '');
      })
      .finally(() => {
        if (active) setProfileLoading(false);
      });

    return () => {
      active = false;
    };
  }, [adminSession.schoolId]);

  const handleSaveInstitutionalProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const updatedSession = await AuthRbacService.updateOwnSchoolProfile(adminSession, {
        schoolName: instSchoolName,
        inepCode: instInepCode,
        cnpj: instCnpj,
        city: instCity,
        state: instState,
        phone: instPhone,
        contactEmail: instContactEmail,
        adminName: instAdminName,
        roleTitle: instRoleTitle,
      });

      StorageService.setActiveSchool(
        updatedSession.schoolId || null,
        updatedSession.schoolName || updatedSession.licenseInfo?.schoolName
      );

      // Keep PDF & FICAI branding aligned with the school's institutional identification
      const currentBranding = StorageService.getReportBranding(updatedSession.schoolName);
      const idParts = [
        instInepCode.trim() ? `INEP ${instInepCode.trim()}` : '',
        instCnpj.trim() ? `CNPJ ${instCnpj.trim()}` : '',
      ].filter(Boolean);
      const locationStr = [instCity.trim(), instState.trim().toUpperCase()]
        .filter(Boolean)
        .join('/');

      const syncedBranding = StorageService.setReportBranding({
        schoolId: updatedSession.schoolId,
        headerMode: currentBranding.headerMode,
        logoDataUrl: currentBranding.logoDataUrl,
        schoolName: updatedSession.schoolName || instSchoolName.trim(),
        maintainerOrg: currentBranding.maintainerOrg,
        cnpjOrInep: idParts.join(' · ') || currentBranding.cnpjOrInep,
        address: currentBranding.address || locationStr,
        phone: instPhone.trim() || currentBranding.phone,
        contactEmail: instContactEmail.trim() || currentBranding.contactEmail,
        directorName: currentBranding.directorName || updatedSession.displayName || '',
        viceDirectorName: currentBranding.viceDirectorName,
        coordinatorName: currentBranding.coordinatorName,
        updatedByEmail: updatedSession.email,
      });

      if (updatedSession.schoolId && updatedSession.schoolId !== 'legacy-lock') {
        await SchoolRosterSyncService.saveReportBranding(
          updatedSession.schoolId,
          syncedBranding
        );
      }

      setBrandingSyncNonce((n) => n + 1);
      if (onSessionUpdated) {
        onSessionUpdated(updatedSession);
      }
      const msg = `Dados institucionais de "${updatedSession.schoolName}" salvos e aplicados ao sistema!`;
      setSuccessMsg(msg);
      if (onNotify) onNotify(msg);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Erro ao salvar dados institucionais da escola.'
      );
    } finally {
      setProfileSaving(false);
    }
  };

  const clampedDraft = clampAttendanceThreshold(draftRate);
  const draftThresholds = useMemo(
    () => StorageService.getAttendanceThresholds(clampedDraft),
    [clampedDraft]
  );

  const currentDist = useMemo(
    () => StorageService.previewAlertDistribution(savedPolicy.minAttendanceRate),
    [savedPolicy.minAttendanceRate, students]
  );

  const previewDist = useMemo(
    () => StorageService.previewAlertDistribution(clampedDraft),
    [clampedDraft, students]
  );

  const hasUnsavedChanges = clampedDraft !== savedPolicy.minAttendanceRate;
  const criticalDelta = previewDist.red - currentDist.red;

  const persistThreshold = async (nextRate: number, isReset = false) => {
    const schoolId = adminSession.schoolId;
    const normalizedRate = clampAttendanceThreshold(nextRate);
    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const { criticalCount } = StorageService.setAttendancePolicy(
        normalizedRate,
        schoolId,
        adminSession.email
      );

      if (schoolId && schoolId !== 'legacy-lock') {
        await SchoolRosterSyncService.saveAttendancePolicy(schoolId, normalizedRate);
        if (StorageService.isRosterCustomized()) {
          await SchoolRosterSyncService.syncAttendanceStats(
            schoolId,
            StorageService.getStudents(),
            StorageService.getClassrooms()
          );
        }
      }

      await AuthRbacService.logSchoolSettingsUpdated(
        adminSession,
        `${isReset ? 'Limite restaurado para o padrão' : 'Limite mínimo de frequência aceitável definido para'} ${normalizedRate}% (${criticalCount} estudante(s) em Semáforo Vermelho).`
      );

      setDraftRate(normalizedRate);
      const msg = isReset
        ? `Limite restaurado para o padrão (${normalizedRate}%) e sincronizado com toda a equipe escolar.`
        : `Limite mínimo de frequência salvo em ${normalizedRate}%! Alertas de risco de evasão recalculados (${criticalCount} estudante(s) em risco crítico).`;
      setSuccessMsg(msg);
      if (onNotify) onNotify(msg);
    } catch (err) {
      setErrorMsg(
        `Erro ao salvar configuração no Firestore: ${
          err instanceof Error ? err.message : 'Tente novamente.'
        }`
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void persistThreshold(clampedDraft, false);
  };

  const handleResetDefault = () => {
    setDraftRate(DEFAULT_MIN_ATTENDANCE_RATE);
    void persistThreshold(DEFAULT_MIN_ATTENDANCE_RATE, true);
  };

  return (
    <div className="space-y-6">
      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-3.5 flex items-center justify-between gap-3 text-rose-900 text-xs">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span className="font-medium">{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-rose-700 hover:text-rose-900 p-1"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {successMsg && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 flex items-center justify-between gap-3 text-emerald-900 text-xs">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span className="font-medium">{successMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setSuccessMsg(null)}
            className="text-emerald-700 hover:text-emerald-900 p-1"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Own School Institutional Profile Editor */}
      <form
        onSubmit={handleSaveInstitutionalProfile}
        className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-3 border-b border-slate-100">
          <div>
            <div className="flex items-center gap-2">
              <Building2 className="w-4 h-4 text-emerald-600" />
              <h3 className="text-sm font-bold text-slate-900">
                Dados Institucionais desta Escola (Ambiente Exclusivo)
              </h3>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Insira ou cole aqui as informações reais da sua escola. Todas as alterações pertencem exclusivamente a esta unidade e atualizam cabeçalhos, relatórios PDF e ofícios FICAI.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0 text-[11px] font-mono">
            {adminSession.adminCode && (
              <span className="px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-slate-800 font-semibold">
                ID: {adminSession.adminCode}
              </span>
            )}
            {adminSession.schoolId && (
              <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold">
                Unidade Isolada
              </span>
            )}
          </div>
        </div>

        {profileLoading ? (
          <div className="py-4 flex items-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
            <span>Carregando dados cadastrais da sua escola...</span>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            <div className="sm:col-span-2 lg:col-span-2">
              <label className="block font-semibold text-slate-700 mb-1">
                Nome Oficial da Escola *
              </label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={120}
                value={instSchoolName}
                onChange={(e) => setInstSchoolName(e.target.value)}
                placeholder="Ex: E.M.E.F. Prof. Paulo Freire"
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Código INEP (opcional)
              </label>
              <input
                type="text"
                maxLength={24}
                value={instInepCode}
                onChange={(e) => setInstInepCode(e.target.value)}
                placeholder="Ex: 35001234"
                className="w-full font-mono bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                CNPJ da Escola / APM (opcional)
              </label>
              <input
                type="text"
                maxLength={24}
                value={instCnpj}
                onChange={(e) => setInstCnpj(e.target.value)}
                placeholder="00.000.000/0001-00"
                className="w-full font-mono bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Cidade / Município
              </label>
              <input
                type="text"
                maxLength={80}
                value={instCity}
                onChange={(e) => setInstCity(e.target.value)}
                placeholder="Ex: Campinas"
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                UF (Estado)
              </label>
              <input
                type="text"
                maxLength={4}
                value={instState}
                onChange={(e) => setInstState(e.target.value.toUpperCase())}
                placeholder="SP"
                className="w-full font-mono uppercase bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Telefone da Secretaria / Escola
              </label>
              <input
                type="text"
                maxLength={24}
                value={instPhone}
                onChange={(e) => setInstPhone(e.target.value)}
                placeholder="(11) 3344-5566"
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                E-mail Institucional de Contato
              </label>
              <input
                type="email"
                maxLength={160}
                value={instContactEmail}
                onChange={(e) => setInstContactEmail(e.target.value)}
                placeholder="secretaria@escola.edu.br"
                className="w-full font-mono bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Nome do Administrador / Diretor(a) *
              </label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={120}
                value={instAdminName}
                onChange={(e) => setInstAdminName(e.target.value)}
                placeholder="Seu nome completo"
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Cargo Administrativo *
              </label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={80}
                value={instRoleTitle}
                onChange={(e) => setInstRoleTitle(e.target.value)}
                placeholder="Diretor(a) Escolar"
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-100 text-xs">
          <span className="text-slate-500">
            Conta Google proprietária: <strong className="font-mono text-slate-700">{adminSession.email}</strong>
          </span>
          <button
            type="submit"
            disabled={profileSaving || profileLoading}
            className="px-4 py-2.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg inline-flex items-center justify-center gap-2 disabled:opacity-60 shadow-2xs"
          >
            {profileSaving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Save className="w-4 h-4" />
            )}
            <span>Salvar Dados da Minha Escola</span>
          </button>
        </div>
      </form>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* LEFT: Threshold Configuration Form */}
        <form
          onSubmit={handleSubmit}
          className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-slate-100">
            <div>
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-emerald-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  Limite Mínimo de Frequência & Gatilho de Evasão
                </h3>
              </div>
              <p className="text-xs text-slate-500 mt-1">
                Defina o percentual mínimo de frequência aceitável nesta escola antes de disparar o Semáforo Vermelho, notificações Push/WhatsApp e casos automáticos de Busca Ativa.
              </p>
            </div>

            <span className="inline-flex items-center gap-1.5 text-xs font-mono font-bold text-slate-900 bg-slate-100 border border-slate-200 px-2.5 py-1 rounded-lg shrink-0">
              <span>Atual:</span>
              <span className="text-emerald-700">{savedPolicy.minAttendanceRate}%</span>
            </span>
          </div>

          {/* Numeric Input + Slider */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <label
                  htmlFor="min-attendance-rate-input"
                  className="text-xs font-bold text-slate-900 block"
                >
                  Percentual Mínimo de Frequência Aceitável (%)
                </label>
                <span className="text-[11px] text-slate-500">
                  Estudantes abaixo de <strong>{clampedDraft}%</strong> (mais de{' '}
                  <strong>{draftThresholds.maxAbsencePercentBeforeRed}%</strong> de faltas) entram em Alerta Crítico de Evasão.
                </span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <input
                  id="min-attendance-rate-input"
                  type="number"
                  min={50}
                  max={95}
                  step={1}
                  value={draftRate}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === '') {
                      setDraftRate(50);
                      return;
                    }
                    setDraftRate(Number(val));
                  }}
                  className="w-24 text-right font-mono text-lg font-bold bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
                <span className="text-sm font-bold font-mono text-slate-700">%</span>
              </div>
            </div>

            <div className="space-y-1.5">
              <input
                type="range"
                min={50}
                max={95}
                step={1}
                value={clampedDraft}
                onChange={(e) => setDraftRate(Number(e.target.value))}
                aria-label="Ajustar percentual mínimo de frequência aceitável"
                className="w-full accent-slate-900 cursor-pointer"
              />
              <div className="flex items-center justify-between text-[10px] font-mono text-slate-500">
                <span>50% (Tolerante)</span>
                <span>75% (Piso LDB)</span>
                <span>80% (Padrão)</span>
                <span>95% (Rigoroso)</span>
              </div>
            </div>
          </div>

          {/* Presets */}
          <div className="space-y-2">
            <span className="text-xs font-semibold text-slate-700 block">
              Perfis Rápidos de Referência
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {PRESET_THRESHOLDS.map((preset) => {
                const active = clampedDraft === preset.value;
                return (
                  <button
                    key={preset.value}
                    type="button"
                    onClick={() => setDraftRate(preset.value)}
                    className={`text-left p-3 rounded-lg border transition-colors ${
                      active
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-800 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div className="text-xs font-bold">{preset.title}</div>
                    <div
                      className={`text-[11px] mt-0.5 ${
                        active ? 'text-slate-300' : 'text-slate-500'
                      }`}
                    >
                      {preset.subtitle}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* LDB Warning if set below 75% */}
          {clampedDraft < 75 && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 flex items-start gap-2.5 text-xs text-amber-950">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <span className="font-bold block">
                  Atenção à legislação educacional (LDB Art. 24, VI)
                </span>
                <span className="text-[11px] text-amber-800">
                  A Lei de Diretrizes e Bases exige frequência mínima anual de <strong>75%</strong> para aprovação. Limites abaixo de 75% atrasam o alerta preventivo antes do limite legal.
                </span>
              </div>
            </div>
          )}

          {/* Save & Reset Actions */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-100">
            <button
              type="button"
              disabled={saving || (savedPolicy.minAttendanceRate === DEFAULT_MIN_ATTENDANCE_RATE && !hasUnsavedChanges)}
              onClick={handleResetDefault}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Restaurar Padrão (80%)</span>
            </button>

            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center justify-center gap-2 disabled:opacity-60 shadow-2xs"
            >
              {saving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Save className="w-4 h-4" />
              )}
              <span>
                {hasUnsavedChanges
                  ? `Aplicar e Salvar Limite (${clampedDraft}%)`
                  : `Salvar Configuração (${clampedDraft}%)`}
              </span>
            </button>
          </div>
        </form>

        {/* RIGHT: Live Semáforo Rules & Roster Impact Preview */}
        <div className="xl:col-span-5 space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-4">
            <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
              <ShieldAlert className="w-4 h-4 text-rose-600" />
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  Simulação das Faixas do Semáforo ({clampedDraft}%)
                </h4>
                <p className="text-[11px] text-slate-500">
                  Como o motor de alertas classificará os estudantes da escola ao salvar.
                </p>
              </div>
            </div>

            <div className="space-y-2.5 text-xs">
              <div className="p-3 rounded-lg border border-emerald-200 bg-emerald-50/60 flex items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-emerald-900 block">
                    Verde · Regular (≥ {draftThresholds.orangeThresholdRate}%)
                  </span>
                  <span className="text-[11px] text-emerald-800">
                    Frequência dentro da faixa segura definida pela escola.
                  </span>
                </div>
                <span className="font-mono font-bold text-base text-emerald-800">
                  {previewDist.green}
                </span>
              </div>

              <div className="p-3 rounded-lg border border-amber-200 bg-amber-50/60 flex items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-amber-900 block">
                    Amarelo · Atenção (3 seguidas ou 5/mês)
                  </span>
                  <span className="text-[11px] text-amber-800">
                    Alerta precoce por sequência ou volume mensal de faltas.
                  </span>
                </div>
                <span className="font-mono font-bold text-base text-amber-800">
                  {previewDist.yellow}
                </span>
              </div>

              <div className="p-3 rounded-lg border border-orange-200 bg-orange-50/70 flex items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-orange-900 block">
                    Laranja · Risco ({clampedDraft}% a {(draftThresholds.orangeThresholdRate - 0.1).toFixed(1)}%)
                  </span>
                  <span className="text-[11px] text-orange-800">
                    Faixa preventiva de 5 pontos antes do limite crítico.
                  </span>
                </div>
                <span className="font-mono font-bold text-base text-orange-800">
                  {previewDist.orange}
                </span>
              </div>

              <div className="p-3 rounded-lg border border-rose-200 bg-rose-50/80 flex items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-rose-900 block">
                    Vermelho · Alerta Crítico (&lt; {clampedDraft}%)
                  </span>
                  <span className="text-[11px] text-rose-800">
                    Dispara Push, WhatsApp automático e abre Busca Ativa.
                  </span>
                </div>
                <div className="text-right">
                  <span className="font-mono font-bold text-base text-rose-700 block">
                    {previewDist.red}
                  </span>
                  {hasUnsavedChanges && criticalDelta !== 0 && (
                    <span className="text-[10px] font-mono font-semibold text-rose-700">
                      {criticalDelta > 0 ? `+${criticalDelta}` : criticalDelta} vs atual
                    </span>
                  )}
                </div>
              </div>
            </div>

            {savedPolicy.updatedAt && (
              <div className="pt-3 border-t border-slate-100 text-[11px] text-slate-500">
                Última atualização:{' '}
                <span className="font-mono text-slate-700">
                  {new Date(savedPolicy.updatedAt).toLocaleString('pt-BR')}
                </span>
                {savedPolicy.updatedByEmail ? ` · ${savedPolicy.updatedByEmail}` : ''}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Report Branding & Signatures Configuration */}
      <ReportBrandingEditor
        key={`${adminSession.schoolId || 'school'}-${brandingSyncNonce}`}
        adminSession={adminSession}
        onSaved={() => {
          const msg =
            'Logo/timbre, dados da escola e assinaturas do Relatório PDF salvos com sucesso!';
          setSuccessMsg(msg);
          if (onNotify) onNotify(msg);
        }}
      />
    </div>
  );
};
