import React, { useState, useEffect, useMemo } from 'react';
import {
  FileText,
  Printer,
  Download,
  CheckCircle,
  CheckCircle2,
  Building2,
  PenLine,
  RefreshCw,
  Save,
  AlertTriangle,
  Loader2,
  UserCheck,
  X,
} from 'lucide-react';
import {
  Student,
  Classroom,
  BuscaAtivaCase,
  UserSessionProfile,
  SchoolReportBranding,
  FicaiFooterConfig,
  GradeLevel,
} from '../types';
import { CAUSE_LABELS } from '../data/mockData';
import { StorageService, subscribeToStore } from '../services/storageService';
import { SchoolRosterSyncService } from '../services/schoolRosterSyncService';
import { FicaiHeaderFooterCustomizer } from './FicaiHeaderFooterCustomizer';
import {
  generateFicaiOfficialPdf,
  FicaiPdfResult,
  FicaiStudentSnapshot,
} from '../services/ficaiPdfService';

interface LegalReportFicaiProps {
  students: Student[];
  classrooms?: Classroom[];
  buscaCases: BuscaAtivaCase[];
  userSession?: UserSessionProfile;
  defaultStudentId?: string;
}

const GRADE_OPTIONS: GradeLevel[] = [
  '1º Ano EF',
  '2º Ano EF',
  '3º Ano EF',
  '4º Ano EF',
  '5º Ano EF',
  '6º Ano EF',
  '7º Ano EF',
  '8º Ano EF',
  '9º Ano EF',
  '1ª Série EM',
  '2ª Série EM',
  '3ª Série EM',
  '1º Ano EM',
  '2º Ano EM',
  '3º Ano EM',
];

function buildStudentSnapshot(
  std: Student,
  classroom?: Classroom
): FicaiStudentSnapshot {
  return {
    name: std.name || '',
    ra: std.ra || '',
    grade: std.grade,
    classroomName: classroom?.name || '',
    birthDate: std.birthDate || '',
    guardianName: std.guardianName || '',
    guardianRelationship: std.guardianRelationship || '',
    guardianPhone: std.guardianPhone || '',
    guardianSecondaryName: std.guardianSecondaryName || '',
    guardianSecondaryPhone: std.guardianSecondaryPhone || '',
    street: std.address?.street || '',
    number: std.address?.number || '',
    neighborhood: std.address?.neighborhood || '',
    city: std.address?.city || '',
    zipCode: std.address?.zipCode || '',
    referencePoint: std.address?.referencePoint || '',
  };
}

function formatBirthDateDisplay(raw: string): string {
  if (!raw) return 'Não informado';
  const parts = raw.split('-');
  if (parts.length === 3 && parts[0].length === 4) {
    return `${parts[2].slice(0, 2)}/${parts[1]}/${parts[0]}`;
  }
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? raw : d.toLocaleDateString('pt-BR');
}

export const LegalReportFicai: React.FC<LegalReportFicaiProps> = ({
  students,
  classrooms = [],
  buscaCases,
  userSession,
  defaultStudentId,
}) => {
  const isAdmin = userSession?.role === 'admin';

  const criticalStudents = useMemo(
    () =>
      students.filter(
        (s) => s.alertLevel === 'red' || s.alertLevel === 'orange'
      ),
    [students]
  );

  const [selectedStudentId, setSelectedStudentId] = useState<string>(
    defaultStudentId || criticalStudents[0]?.id || students[0]?.id || ''
  );

  useEffect(() => {
    if (defaultStudentId && students.some((s) => s.id === defaultStudentId)) {
      setSelectedStudentId(defaultStudentId);
    }
  }, [defaultStudentId, students]);

  useEffect(() => {
    if (students.length > 0 && !students.some((s) => s.id === selectedStudentId)) {
      setSelectedStudentId(criticalStudents[0]?.id || students[0].id);
    }
  }, [students, criticalStudents, selectedStudentId]);

  const student = students.find((s) => s.id === selectedStudentId) || students[0];
  const studentClassroom = useMemo(
    () => (student ? classrooms.find((c) => c.id === student.classId) : undefined),
    [classrooms, student]
  );
  const relatedCase = student
    ? buscaCases.find((c) => c.studentId === student.id)
    : undefined;
  const causeInfo = relatedCase?.primaryCause
    ? CAUSE_LABELS[relatedCase.primaryCause]
    : null;

  // Institutional branding & customizable FICAI footer
  const [branding, setBranding] = useState<SchoolReportBranding>(() =>
    StorageService.getReportBranding(userSession?.schoolName || '')
  );
  const [footerConfig, setFooterConfig] = useState<FicaiFooterConfig>(() =>
    StorageService.getFicaiFooterConfig()
  );

  useEffect(() => {
    setBranding(StorageService.getReportBranding(userSession?.schoolName || ''));
    setFooterConfig(StorageService.getFicaiFooterConfig());
    const unsub = subscribeToStore(() => {
      setBranding(StorageService.getReportBranding(userSession?.schoolName || ''));
      setFooterConfig(StorageService.getFicaiFooterConfig());
    });
    return () => unsub();
  }, [userSession?.schoolName, userSession?.schoolId]);

  // Panels & inline editors state
  const [showHeaderFooterCustomizer, setShowHeaderFooterCustomizer] =
    useState<boolean>(false);
  const [editingSchoolIdSection, setEditingSchoolIdSection] = useState<boolean>(false);
  const [editingStudentSection, setEditingStudentSection] = useState<boolean>(false);
  const [editingSignaturesSection, setEditingSignaturesSection] = useState<boolean>(false);
  const [editingCouncilSection, setEditingCouncilSection] = useState<boolean>(false);

  // School ID inline draft (Section 1)
  const [schoolDraft, setSchoolDraft] = useState({
    schoolName: branding.schoolName || userSession?.schoolName || '',
    maintainerOrg: branding.maintainerOrg || '',
    cnpjOrInep: branding.cnpjOrInep || '',
    address: branding.address || '',
    phone: branding.phone || '',
    contactEmail: branding.contactEmail || '',
  });

  useEffect(() => {
    if (!editingSchoolIdSection) {
      setSchoolDraft({
        schoolName: branding.schoolName || userSession?.schoolName || '',
        maintainerOrg: branding.maintainerOrg || '',
        cnpjOrInep: branding.cnpjOrInep || '',
        address: branding.address || '',
        phone: branding.phone || '',
        contactEmail: branding.contactEmail || '',
      });
    }
  }, [branding, userSession?.schoolName, editingSchoolIdSection]);

  // Signatures inline draft
  const [signaturesDraft, setSignaturesDraft] = useState({
    directorName: branding.directorName || '',
    viceDirectorName: branding.viceDirectorName || '',
    coordinatorName: branding.coordinatorName || '',
  });

  useEffect(() => {
    if (!editingSignaturesSection) {
      setSignaturesDraft({
        directorName: branding.directorName || '',
        viceDirectorName: branding.viceDirectorName || '',
        coordinatorName: branding.coordinatorName || '',
      });
    }
  }, [branding, editingSignaturesSection]);

  // Student snapshot & migration draft (Section 2)
  const [studentSnapshot, setStudentSnapshot] = useState<FicaiStudentSnapshot>(() =>
    student
      ? buildStudentSnapshot(student, studentClassroom)
      : {
          name: '',
          ra: '',
          grade: '6º Ano EF',
          classroomName: '',
          birthDate: '',
          guardianName: '',
          guardianRelationship: '',
          guardianPhone: '',
          guardianSecondaryName: '',
          guardianSecondaryPhone: '',
          street: '',
          number: '',
          neighborhood: '',
          city: '',
          zipCode: '',
          referencePoint: '',
        }
  );
  const [studentDraft, setStudentDraft] = useState<FicaiStudentSnapshot>(studentSnapshot);
  const [migrateSourceStudentId, setMigrateSourceStudentId] = useState<string>('');

  // Whenever selected student changes or store updates student, refresh snapshot
  useEffect(() => {
    if (!student) return;
    const fresh = buildStudentSnapshot(student, studentClassroom);
    setStudentSnapshot(fresh);
    setStudentDraft(fresh);
    setMigrateSourceStudentId('');
  }, [
    student?.id,
    student?.name,
    student?.ra,
    student?.grade,
    student?.birthDate,
    student?.guardianName,
    student?.guardianRelationship,
    student?.guardianPhone,
    student?.guardianSecondaryName,
    student?.guardianSecondaryPhone,
    student?.address?.street,
    student?.address?.number,
    student?.address?.neighborhood,
    student?.address?.city,
    student?.address?.zipCode,
    student?.address?.referencePoint,
    studentClassroom?.name,
  ]);

  const [councilNotes, setCouncilNotes] = useState<string>(
    'Tendo em vista o esgotamento dos recursos pedagógicos e administrativos desta unidade escolar para assegurar a permanência do estudante, encaminha-se a presente ficha para que sejam aplicadas as medidas protetivas e de responsabilização previstas no ECA, com vistas à garantia do direito fundamental à educação e reintegração às atividades escolares.'
  );

  // Feedback & PDF generation state
  const [savingAction, setSavingAction] = useState<boolean>(false);
  const [statusBanner, setStatusBanner] = useState<{
    type: 'success' | 'warning';
    text: string;
  } | null>(null);
  const [generatingPdf, setGeneratingPdf] = useState<boolean>(false);
  const [lastPdfResult, setLastPdfResult] = useState<FicaiPdfResult | null>(null);

  useEffect(() => {
    return () => {
      if (lastPdfResult?.blobUrl) {
        URL.revokeObjectURL(lastPdfResult.blobUrl);
      }
    };
  }, [lastPdfResult]);

  if (!student) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
        Nenhum estudante cadastrado nesta escola para emissão de FICAI. Cadastre ou importe alunos em Chamada Rápida.
      </div>
    );
  }

  const protocolNumber = `FICAI-${new Date().getFullYear()}/048-${(
    studentSnapshot.ra || student.ra
  )
    .replace(/\D/g, '')
    .slice(-4)
    .padStart(4, '0')}`;

  const saveBrandingFields = async (
    patch: Partial<SchoolReportBranding>,
    successText: string
  ) => {
    setSavingAction(true);
    setStatusBanner(null);
    try {
      const saved = StorageService.setReportBranding({
        schoolId: userSession?.schoolId || branding.schoolId,
        headerMode: patch.headerMode ?? branding.headerMode,
        logoDataUrl: patch.logoDataUrl ?? branding.logoDataUrl,
        schoolName: patch.schoolName ?? branding.schoolName,
        maintainerOrg: patch.maintainerOrg ?? branding.maintainerOrg,
        cnpjOrInep: patch.cnpjOrInep ?? branding.cnpjOrInep,
        address: patch.address ?? branding.address,
        phone: patch.phone ?? branding.phone,
        contactEmail: patch.contactEmail ?? branding.contactEmail,
        directorName: patch.directorName ?? branding.directorName,
        viceDirectorName: patch.viceDirectorName ?? branding.viceDirectorName,
        coordinatorName: patch.coordinatorName ?? branding.coordinatorName,
        updatedByEmail: userSession?.email,
      });
      setBranding(saved);

      if (
        userSession?.schoolId &&
        userSession.schoolId !== 'legacy-lock' &&
        isAdmin
      ) {
        await SchoolRosterSyncService.saveReportBranding(userSession.schoolId, saved);
      }
      setStatusBanner({ type: 'success', text: successText });
    } catch (err) {
      setStatusBanner({
        type: 'warning',
        text: `Alterações aplicadas localmente (${
          err instanceof Error ? err.message : 'sincronização remota indisponível'
        }).`,
      });
    } finally {
      setSavingAction(false);
    }
  };

  const handleSaveSchoolIdentification = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveBrandingFields(
      {
        schoolName: schoolDraft.schoolName,
        maintainerOrg: schoolDraft.maintainerOrg,
        cnpjOrInep: schoolDraft.cnpjOrInep,
        address: schoolDraft.address,
        phone: schoolDraft.phone,
        contactEmail: schoolDraft.contactEmail,
      },
      'Identificação da unidade escolar atualizada na FICAI Oficial e sincronizada com o relatório da direção.'
    );
    setEditingSchoolIdSection(false);
  };

  const handleSaveSignatures = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveBrandingFields(
      {
        directorName: signaturesDraft.directorName,
        viceDirectorName: signaturesDraft.viceDirectorName,
        coordinatorName: signaturesDraft.coordinatorName,
      },
      'Assinaturas oficiais (Direção, Vice-Direção e Coordenação) salvas com sucesso.'
    );
    setEditingSignaturesSection(false);
  };

  // Pull latest live data from the selected student in the application
  const handleSyncFromApplication = () => {
    const latestStudents = StorageService.getStudents();
    const latestClassrooms = StorageService.getClassrooms();
    const liveStudent = latestStudents.find((s) => s.id === student.id) || student;
    const liveClassroom = latestClassrooms.find((c) => c.id === liveStudent.classId) || studentClassroom;
    const fresh = buildStudentSnapshot(liveStudent, liveClassroom);
    setStudentSnapshot(fresh);
    setStudentDraft(fresh);
    setStatusBanner({
      type: 'success',
      text: `Informações de "${liveStudent.name}" migradas diretamente do cadastro atualizado da aplicação.`,
    });
  };

  // Copy guardian & residential address from another student record in the app (e.g. sibling)
  const handleMigrateContactFromAnotherStudent = () => {
    if (!migrateSourceStudentId) return;
    const source = students.find((s) => s.id === migrateSourceStudentId);
    if (!source) return;
    setStudentDraft((prev) => ({
      ...prev,
      guardianName: source.guardianName || prev.guardianName,
      guardianRelationship: source.guardianRelationship || prev.guardianRelationship,
      guardianPhone: source.guardianPhone || prev.guardianPhone,
      guardianSecondaryName: source.guardianSecondaryName || prev.guardianSecondaryName,
      guardianSecondaryPhone: source.guardianSecondaryPhone || prev.guardianSecondaryPhone,
      street: source.address?.street || prev.street,
      number: source.address?.number || prev.number,
      neighborhood: source.address?.neighborhood || prev.neighborhood,
      city: source.address?.city || prev.city,
      zipCode: source.address?.zipCode || prev.zipCode,
      referencePoint: source.address?.referencePoint || prev.referencePoint,
    }));
    setStatusBanner({
      type: 'success',
      text: `Dados de responsável e endereço migrados de "${source.name}" para o formulário. Clique em salvar para confirmar.`,
    });
  };

  const handleApplyStudentToFicaiOnly = () => {
    setStudentSnapshot(studentDraft);
    setEditingStudentSection(false);
    setStatusBanner({
      type: 'success',
      text: `Dados do(a) aluno(a) "${studentDraft.name}" aplicados nesta ficha FICAI.`,
    });
  };

  const handleSaveStudentAndSyncApp = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAction(true);
    setStatusBanner(null);
    try {
      const updated = isAdmin
        ? StorageService.updateStudentProfile(student.id, {
            name: studentDraft.name,
            ra: studentDraft.ra,
            grade: studentDraft.grade as GradeLevel,
            birthDate: studentDraft.birthDate,
            guardianName: studentDraft.guardianName,
            guardianRelationship: studentDraft.guardianRelationship,
            guardianPhone: studentDraft.guardianPhone,
            guardianSecondaryName: studentDraft.guardianSecondaryName,
            guardianSecondaryPhone: studentDraft.guardianSecondaryPhone,
            address: {
              street: studentDraft.street,
              number: studentDraft.number,
              neighborhood: studentDraft.neighborhood,
              city: studentDraft.city,
              zipCode: studentDraft.zipCode,
              referencePoint: studentDraft.referencePoint,
            },
          })
        : StorageService.updateStudentContact(student.id, {
            guardianName: studentDraft.guardianName,
            guardianRelationship: studentDraft.guardianRelationship,
            guardianPhone: studentDraft.guardianPhone,
            guardianSecondaryName: studentDraft.guardianSecondaryName,
            guardianSecondaryPhone: studentDraft.guardianSecondaryPhone,
            whatsappOptIn: student.whatsappOptIn ?? true,
            preferredNotificationChannel: student.preferredNotificationChannel || 'whatsapp',
          });
      setStudentSnapshot(studentDraft);
      setEditingStudentSection(false);

      if (userSession?.schoolId && userSession.schoolId !== 'legacy-lock') {
        if (isAdmin) {
          await SchoolRosterSyncService.saveStudents(
            userSession.schoolId,
            updated ? [updated] : StorageService.getStudents()
          );
        } else {
          await SchoolRosterSyncService.updateStudentContactForOperator(
            userSession.schoolId,
            student.id,
            {
              guardianName: studentDraft.guardianName,
              guardianRelationship: studentDraft.guardianRelationship,
              guardianPhone: studentDraft.guardianPhone,
              guardianSecondaryName: studentDraft.guardianSecondaryName,
              guardianSecondaryPhone: studentDraft.guardianSecondaryPhone,
            }
          );
        }
      }

      setStatusBanner({
        type: 'success',
        text: isAdmin
          ? `Dados de "${updated?.name || studentDraft.name}" salvos e sincronizados em toda a aplicação (Chamada, Busca Ativa e WhatsApp).`
          : `Contatos do responsável de "${studentDraft.name}" salvos na nuvem. Ajustes cadastrais (nome, RA, turma e endereço) foram aplicados exclusivamente nesta ficha FICAI.`,
      });
    } catch (err) {
      setStatusBanner({
        type: 'warning',
        text: `Ficha atualizada localmente (${
          err instanceof Error ? err.message : 'erro na sincronização remota'
        }).`,
      });
    } finally {
      setSavingAction(false);
    }
  };

  const handleGenerateFicaiPdf = async () => {
    setGeneratingPdf(true);
    setStatusBanner(null);
    try {
      const result = await generateFicaiOfficialPdf({
        branding,
        footerConfig,
        fallbackSchoolName: userSession?.schoolName || 'Unidade Escolar',
        student,
        studentSnapshot,
        classroom: studentClassroom,
        relatedCase,
        protocolNumber,
        councilNotes,
      });
      setLastPdfResult(result);
    } catch (err) {
      console.error('Erro ao gerar PDF da FICAI Oficial:', err);
      setStatusBanner({
        type: 'warning',
        text: 'Não foi possível gerar o PDF automaticamente. Tente novamente.',
      });
    } finally {
      setGeneratingPdf(false);
    }
  };

  const handleBrowserPrint = () => {
    setStatusBanner(null);
    try {
      window.print();
      if (window.self !== window.top) {
        setStatusBanner({
          type: 'warning',
          text: 'Caso o diálogo de impressão não abra nesta visualização incorporada, utilize o botão "Gerar PDF / Imprimir FICAI" para baixar o documento oficial em A4.',
        });
      }
    } catch {
      setStatusBanner({
        type: 'warning',
        text: 'Impressão direta bloqueada neste modo incorporado. Clique em "Gerar PDF / Imprimir FICAI" para baixar o PDF oficial.',
      });
    }
  };

  const absencePct = Math.max(0, Number((100 - student.attendanceRate).toFixed(1)));
  const resolvedSchoolName =
    branding.schoolName || userSession?.schoolName || 'Unidade Escolar';

  return (
    <div className="space-y-6">
      {/* Action & Selector Toolbar (Hidden during print) */}
      <div className="no-print bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              FICAI Oficial — Ficha de Comunicação de Aluno Infrequente
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Instrumento legal padronizado para notificação ao Conselho Tutelar e Ministério Público (Art. 56 ECA) · Documento editável e exportável em A4.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowHeaderFooterCustomizer((prev) => !prev)}
              className={`px-3.5 py-2 text-xs font-semibold border rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                showHeaderFooterCustomizer
                  ? 'bg-emerald-700 text-white border-emerald-700 hover:bg-emerald-800'
                  : 'bg-emerald-50 text-emerald-900 border-emerald-200 hover:bg-emerald-100'
              }`}
            >
              <Building2 className="w-3.5 h-3.5" />
              <span>
                {showHeaderFooterCustomizer
                  ? 'Ocultar Cabeçalho e Rodapé'
                  : 'Cabeçalho e Rodapé Customizáveis'}
              </span>
            </button>

            <button
              type="button"
              onClick={handleBrowserPrint}
              className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
              title="Abrir diálogo de impressão do navegador"
            >
              <Printer className="w-3.5 h-3.5 text-slate-600" />
              <span>Imprimir</span>
            </button>

            <button
              type="button"
              onClick={handleGenerateFicaiPdf}
              disabled={generatingPdf}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              {generatingPdf ? (
                <Loader2 className="w-4 h-4 text-white animate-spin" />
              ) : (
                <FileText className="w-4 h-4 text-white" />
              )}
              <span>
                {generatingPdf ? 'Gerando PDF...' : 'Gerar PDF / Imprimir FICAI'}
              </span>
            </button>
          </div>
        </div>

        {/* Student Selector & Sync Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-100">
          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-1 min-w-0">
            <label className="text-xs font-semibold text-slate-700 whitespace-nowrap shrink-0">
              Selecionar Estudante:
            </label>
            <select
              value={selectedStudentId}
              onChange={(e) => {
                setSelectedStudentId(e.target.value);
                setEditingStudentSection(false);
              }}
              className="flex-1 min-w-0 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            >
              {students.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} — {s.grade} (RA: {s.ra} · Freq: {s.attendanceRate}% · Semáforo: {s.alertLevel.toUpperCase()})
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleSyncFromApplication}
              className="px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
              title="Puxar dados mais recentes do aluno cadastrados na aplicação"
            >
              <RefreshCw className="w-3.5 h-3.5 text-slate-600" />
              <span>Migrar Dados da Aplicação</span>
            </button>

            <button
              type="button"
              onClick={() => setEditingStudentSection((prev) => !prev)}
              className={`px-3 py-2 text-xs font-semibold border rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
                editingStudentSection
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              <PenLine className="w-3.5 h-3.5" />
              <span>{editingStudentSection ? 'Fechar Edição do Aluno' : 'Editar Aluno'}</span>
            </button>
          </div>
        </div>

        {/* Confirmation Banners */}
        {lastPdfResult && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-xs text-emerald-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>
                FICAI gerada em PDF com sucesso: <strong>{lastPdfResult.fileName}</strong> (
                {lastPdfResult.pageCount}{' '}
                {lastPdfResult.pageCount === 1 ? 'página' : 'páginas'} · {lastPdfResult.sizeKb} KB).
              </span>
            </div>
            <a
              href={lastPdfResult.blobUrl}
              download={lastPdfResult.fileName}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-700 text-white font-semibold hover:bg-emerald-800 transition-colors whitespace-nowrap self-start sm:self-auto"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Baixar PDF Novamente</span>
            </a>
          </div>
        )}

        {statusBanner && (
          <div
            className={`border rounded-lg p-3 text-xs flex items-center justify-between gap-2 ${
              statusBanner.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            <div className="flex items-center gap-2">
              {statusBanner.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
              )}
              <span>{statusBanner.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setStatusBanner(null)}
              className="text-slate-500 hover:text-slate-800 p-0.5"
              aria-label="Fechar aviso"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Customizable Header (Logo + School Timbre) & Footer Module */}
      {showHeaderFooterCustomizer && (
        <div className="no-print max-w-4xl mx-auto">
          <FicaiHeaderFooterCustomizer
            userSession={userSession}
            branding={branding}
            footerConfig={footerConfig}
            onSaved={({ branding: updatedBranding, footerConfig: updatedFooter }) => {
              setBranding(updatedBranding);
              setFooterConfig(updatedFooter);
              setStatusBanner({
                type: 'success',
                text: 'Cabeçalho (logo/timbre) e rodapé customizáveis aplicados automaticamente na FICAI.',
              });
            }}
            onClose={() => setShowHeaderFooterCustomizer(false)}
          />
        </div>
      )}

      {/* =====================================================================
         OFFICIAL FICAI DOCUMENT CONTAINER (A4 PAPER LAYOUT)
         ===================================================================== */}
      <div className="bg-white border border-slate-300 rounded-xl p-8 sm:p-12 text-slate-900 max-w-4xl mx-auto space-y-6 print:border-none print:p-0 print:shadow-none">
        {/* Official School Header (Timbre Completo or Logo + School Data) */}
        <div className="text-center border-b-2 border-slate-900 pb-4 space-y-3">
          {branding.headerMode === 'timbre_banner' && branding.logoDataUrl ? (
            <div className="space-y-2">
              <img
                src={branding.logoDataUrl}
                alt={resolvedSchoolName}
                referrerPolicy="no-referrer"
                className="max-h-32 w-full object-contain mx-auto"
              />
              <div className="text-[11px] text-slate-600 space-y-0.5">
                {branding.maintainerOrg && (
                  <div className="font-bold uppercase tracking-wider text-slate-700">
                    {branding.maintainerOrg}
                  </div>
                )}
                {resolvedSchoolName && (
                  <div className="text-xs font-extrabold uppercase text-slate-900">
                    {resolvedSchoolName}
                  </div>
                )}
                {(branding.cnpjOrInep || branding.address) && (
                  <div>
                    {[branding.cnpjOrInep, branding.address].filter(Boolean).join(' · ')}
                  </div>
                )}
                {(branding.phone || branding.contactEmail) && (
                  <div>
                    {[branding.phone, branding.contactEmail].filter(Boolean).join(' · ')}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div
              className={`flex flex-col ${
                branding.logoDataUrl ? 'sm:flex-row sm:text-left sm:justify-center' : ''
              } items-center gap-4`}
            >
              {branding.logoDataUrl && (
                <img
                  src={branding.logoDataUrl}
                  alt={resolvedSchoolName}
                  referrerPolicy="no-referrer"
                  className="max-h-20 max-w-[160px] w-auto object-contain shrink-0"
                />
              )}
              <div className="space-y-0.5">
                <div className="text-[11px] font-bold uppercase tracking-widest text-slate-600">
                  {branding.maintainerOrg ||
                    'República Federativa do Brasil · Secretaria de Educação'}
                </div>
                <div className="text-sm sm:text-base font-extrabold uppercase tracking-tight text-slate-900">
                  {resolvedSchoolName}
                </div>
                {(branding.cnpjOrInep || branding.address) && (
                  <div className="text-[11px] text-slate-600">
                    {[branding.cnpjOrInep, branding.address].filter(Boolean).join(' · ')}
                  </div>
                )}
                {(branding.phone || branding.contactEmail) && (
                  <div className="text-[11px] text-slate-600">
                    {[branding.phone, branding.contactEmail].filter(Boolean).join(' · ')}
                  </div>
                )}
              </div>
            </div>
          )}

          {!showHeaderFooterCustomizer && !branding.logoDataUrl && (
            <div className="no-print">
              <button
                type="button"
                onClick={() => setShowHeaderFooterCustomizer(true)}
                className="text-[11px] font-semibold text-emerald-700 hover:text-emerald-900 underline"
              >
                + Selecionar imagem (logo) e personalizar cabeçalho / rodapé da FICAI
              </button>
            </div>
          )}

          <div className="pt-2 border-t border-slate-200 space-y-1">
            <h1 className="text-base font-extrabold tracking-tight uppercase text-slate-900">
              Ficha de Comunicação de Aluno Infrequente — FICAI
            </h1>
            <p className="text-[11px] text-slate-600 font-medium">
              Em conformidade com o Artigo 12, VII e Artigo 24, VI da Lei nº 9.394/1996 (LDBEN) e Artigo 56, II da Lei nº 8.069/1990 (ECA)
            </p>
            <div className="text-[10px] text-slate-500 font-mono tabular-nums mt-1">
              Protocolo: {protocolNumber}
            </div>
          </div>
        </div>

        {/* =====================================================================
           1. UNIDADE ESCOLAR NOTIFICANTE (EDITÁVEL)
           ===================================================================== */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between bg-slate-100 px-2.5 py-1.5 rounded">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800">
              1. Identificação da Unidade Escolar
            </h2>
            <button
              type="button"
              onClick={() => setEditingSchoolIdSection((prev) => !prev)}
              className="no-print inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 hover:text-emerald-950 whitespace-nowrap"
            >
              <PenLine className="w-3 h-3" />
              <span>{editingSchoolIdSection ? 'Cancelar Edição' : 'Editar Identificação Escolar'}</span>
            </button>
          </div>

          {editingSchoolIdSection ? (
            <form
              onSubmit={handleSaveSchoolIdentification}
              className="no-print bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-3 text-xs"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Nome Oficial da Escola
                  </label>
                  <input
                    type="text"
                    value={schoolDraft.schoolName}
                    onChange={(e) =>
                      setSchoolDraft((p) => ({ ...p, schoolName: e.target.value }))
                    }
                    placeholder="Ex: E.E. Prof. Manoel Pereira da Silva"
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Código INEP / CNPJ
                  </label>
                  <input
                    type="text"
                    value={schoolDraft.cnpjOrInep}
                    onChange={(e) =>
                      setSchoolDraft((p) => ({ ...p, cnpjOrInep: e.target.value }))
                    }
                    placeholder="Ex: INEP 35084912"
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Mantenedora / Secretaria / Rede
                  </label>
                  <input
                    type="text"
                    value={schoolDraft.maintainerOrg}
                    onChange={(e) =>
                      setSchoolDraft((p) => ({ ...p, maintainerOrg: e.target.value }))
                    }
                    placeholder="Ex: Secretaria de Estado da Educação"
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Endereço da Escola
                  </label>
                  <input
                    type="text"
                    value={schoolDraft.address}
                    onChange={(e) =>
                      setSchoolDraft((p) => ({ ...p, address: e.target.value }))
                    }
                    placeholder="Ex: Av. das Nações Unidas, 1420 — Bairro Centro"
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Telefone Institucional
                  </label>
                  <input
                    type="text"
                    value={schoolDraft.phone}
                    onChange={(e) =>
                      setSchoolDraft((p) => ({ ...p, phone: e.target.value }))
                    }
                    placeholder="Ex: (11) 3290-1100"
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    E-mail Institucional
                  </label>
                  <input
                    type="email"
                    value={schoolDraft.contactEmail}
                    onChange={(e) =>
                      setSchoolDraft((p) => ({ ...p, contactEmail: e.target.value }))
                    }
                    placeholder="Ex: secretaria@escola.edu.br"
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setEditingSchoolIdSection(false)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingAction}
                  className="px-4 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Salvar Identificação Escolar</span>
                </button>
              </div>
            </form>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs px-1">
              <div>
                <span className="font-semibold text-slate-600">Escola:</span>{' '}
                <span className="font-semibold text-slate-900">{resolvedSchoolName}</span>
              </div>
              <div>
                <span className="font-semibold text-slate-600">Código INEP / CNPJ:</span>{' '}
                <span className="font-mono tabular-nums text-slate-800">
                  {branding.cnpjOrInep || 'Não informado'}
                </span>
              </div>
              <div>
                <span className="font-semibold text-slate-600">Mantenedora / Rede:</span>{' '}
                <span className="text-slate-800">
                  {branding.maintainerOrg || 'Não informado'}
                </span>
              </div>
              <div>
                <span className="font-semibold text-slate-600">Telefone / E-mail:</span>{' '}
                <span className="text-slate-800">
                  {[branding.phone, branding.contactEmail].filter(Boolean).join(' · ') ||
                    'Não informado'}
                </span>
              </div>
              <div className="sm:col-span-2">
                <span className="font-semibold text-slate-600">Endereço:</span>{' '}
                <span className="text-slate-800">
                  {branding.address || 'Não informado (clique em Editar Identificação Escolar)'}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* =====================================================================
           2. DADOS DO ESTUDANTE E RESPONSÁVEL (MIGRAÇÃO & EDIÇÃO)
           ===================================================================== */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-100 px-2.5 py-1.5 rounded">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800">
              2. Identificação do(a) Aluno(a) e dos Responsáveis
            </h2>
            <div className="no-print flex items-center gap-3">
              <button
                type="button"
                onClick={handleSyncFromApplication}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700 hover:text-slate-950 whitespace-nowrap"
                title="Atualizar campos a partir do cadastro atual do aluno no sistema"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Puxar da Aplicação</span>
              </button>
              <button
                type="button"
                onClick={() => setEditingStudentSection((prev) => !prev)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 hover:text-emerald-950 whitespace-nowrap"
              >
                <PenLine className="w-3 h-3" />
                <span>{editingStudentSection ? 'Cancelar Edição' : 'Editar / Migrar Dados'}</span>
              </button>
            </div>
          </div>

          {editingStudentSection ? (
            <form
              onSubmit={handleSaveStudentAndSyncApp}
              className="no-print bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-4 text-xs"
            >
              {/* Quick migration bar from another student record in the app */}
              <div className="bg-white border border-slate-200 rounded-lg p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="flex items-center gap-2 text-slate-700">
                  <UserCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span className="font-medium">
                    Migrar responsável e endereço de outro cadastro da aplicação (ex.: irmão/familiar):
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <select
                    value={migrateSourceStudentId}
                    onChange={(e) => setMigrateSourceStudentId(e.target.value)}
                    className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 max-w-[220px]"
                  >
                    <option value="">Selecionar aluno origem...</option>
                    {students
                      .filter((s) => s.id !== student.id)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.grade})
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    disabled={!migrateSourceStudentId}
                    onClick={handleMigrateContactFromAnotherStudent}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-40 rounded-lg whitespace-nowrap"
                  >
                    Migrar Contato/Endereço
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Nome Completo do(a) Aluno(a)
                  </label>
                  <input
                    type="text"
                    required
                    value={studentDraft.name}
                    onChange={(e) =>
                      setStudentDraft((p) => ({ ...p, name: e.target.value }))
                    }
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Registro do Aluno (RA)
                  </label>
                  <input
                    type="text"
                    required
                    value={studentDraft.ra}
                    onChange={(e) =>
                      setStudentDraft((p) => ({ ...p, ra: e.target.value }))
                    }
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Série / Ano
                  </label>
                  <select
                    value={studentDraft.grade}
                    onChange={(e) =>
                      setStudentDraft((p) => ({ ...p, grade: e.target.value }))
                    }
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    {!GRADE_OPTIONS.includes(studentDraft.grade as GradeLevel) && (
                      <option value={studentDraft.grade}>{studentDraft.grade}</option>
                    )}
                    {GRADE_OPTIONS.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Data de Nascimento
                  </label>
                  <input
                    type="date"
                    value={studentDraft.birthDate ? studentDraft.birthDate.slice(0, 10) : ''}
                    onChange={(e) =>
                      setStudentDraft((p) => ({ ...p, birthDate: e.target.value }))
                    }
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Turma / Sala (exibição)
                  </label>
                  <input
                    type="text"
                    value={studentDraft.classroomName || ''}
                    onChange={(e) =>
                      setStudentDraft((p) => ({ ...p, classroomName: e.target.value }))
                    }
                    placeholder="Ex: 8º Ano B"
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Responsável Legal
                  </label>
                  <input
                    type="text"
                    value={studentDraft.guardianName}
                    onChange={(e) =>
                      setStudentDraft((p) => ({ ...p, guardianName: e.target.value }))
                    }
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Parentesco / Vínculo
                  </label>
                  <input
                    type="text"
                    value={studentDraft.guardianRelationship}
                    onChange={(e) =>
                      setStudentDraft((p) => ({ ...p, guardianRelationship: e.target.value }))
                    }
                    placeholder="Ex: Mãe, Pai, Avó"
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Telefone Principal
                  </label>
                  <input
                    type="text"
                    value={studentDraft.guardianPhone}
                    onChange={(e) =>
                      setStudentDraft((p) => ({ ...p, guardianPhone: e.target.value }))
                    }
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Contato Secundário (opcional)
                  </label>
                  <input
                    type="text"
                    value={studentDraft.guardianSecondaryName || ''}
                    onChange={(e) =>
                      setStudentDraft((p) => ({ ...p, guardianSecondaryName: e.target.value }))
                    }
                    placeholder="Nome do contato 2"
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Telefone Secundário (opcional)
                  </label>
                  <input
                    type="text"
                    value={studentDraft.guardianSecondaryPhone || ''}
                    onChange={(e) =>
                      setStudentDraft((p) => ({ ...p, guardianSecondaryPhone: e.target.value }))
                    }
                    placeholder="(00) 00000-0000"
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    CEP
                  </label>
                  <input
                    type="text"
                    value={studentDraft.zipCode}
                    onChange={(e) =>
                      setStudentDraft((p) => ({ ...p, zipCode: e.target.value }))
                    }
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Logradouro (Rua / Av.)
                  </label>
                  <input
                    type="text"
                    value={studentDraft.street}
                    onChange={(e) =>
                      setStudentDraft((p) => ({ ...p, street: e.target.value }))
                    }
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Número
                  </label>
                  <input
                    type="text"
                    value={studentDraft.number}
                    onChange={(e) =>
                      setStudentDraft((p) => ({ ...p, number: e.target.value }))
                    }
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Bairro
                  </label>
                  <input
                    type="text"
                    value={studentDraft.neighborhood}
                    onChange={(e) =>
                      setStudentDraft((p) => ({ ...p, neighborhood: e.target.value }))
                    }
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Cidade
                  </label>
                  <input
                    type="text"
                    value={studentDraft.city}
                    onChange={(e) =>
                      setStudentDraft((p) => ({ ...p, city: e.target.value }))
                    }
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Ponto de Referência
                  </label>
                  <input
                    type="text"
                    value={studentDraft.referencePoint || ''}
                    onChange={(e) =>
                      setStudentDraft((p) => ({ ...p, referencePoint: e.target.value }))
                    }
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setEditingStudentSection(false)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleApplyStudentToFicaiOnly}
                  className="px-3.5 py-1.5 text-xs font-semibold text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg"
                >
                  Aplicar Apenas nesta Ficha
                </button>
                <button
                  type="submit"
                  disabled={savingAction}
                  className="px-4 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Salvar e Sincronizar na Aplicação</span>
                </button>
              </div>
            </form>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs px-1">
              <div>
                <span className="font-semibold text-slate-600">Nome do Aluno:</span>{' '}
                <span className="font-bold text-slate-900">{studentSnapshot.name}</span>
              </div>
              <div>
                <span className="font-semibold text-slate-600">Registro do Aluno (RA):</span>{' '}
                <span className="font-mono tabular-nums">{studentSnapshot.ra}</span>
              </div>
              <div>
                <span className="font-semibold text-slate-600">Série / Ano:</span>{' '}
                <span>
                  {studentSnapshot.classroomName
                    ? `${studentSnapshot.grade} · ${studentSnapshot.classroomName}`
                    : studentSnapshot.grade}
                </span>
              </div>
              <div>
                <span className="font-semibold text-slate-600">Data de Nascimento:</span>{' '}
                <span className="tabular-nums">
                  {formatBirthDateDisplay(studentSnapshot.birthDate)}
                </span>
              </div>
              <div>
                <span className="font-semibold text-slate-600">Responsável Legal:</span>{' '}
                <span className="font-semibold">{studentSnapshot.guardianName || 'Não informado'}</span>
                {studentSnapshot.guardianRelationship && (
                  <span className="text-slate-500"> ({studentSnapshot.guardianRelationship})</span>
                )}
              </div>
              <div>
                <span className="font-semibold text-slate-600">Telefone do Responsável:</span>{' '}
                <span className="font-mono tabular-nums">
                  {studentSnapshot.guardianPhone || 'Não informado'}
                </span>
                {studentSnapshot.guardianSecondaryPhone && (
                  <span className="block text-[11px] text-slate-500 font-mono tabular-nums">
                    Secundário: {studentSnapshot.guardianSecondaryName || 'Contato 2'} ·{' '}
                    {studentSnapshot.guardianSecondaryPhone}
                  </span>
                )}
              </div>
              <div className="sm:col-span-2">
                <span className="font-semibold text-slate-600">Endereço Residencial:</span>{' '}
                <span>
                  {studentSnapshot.street || 'Logradouro não informado'}, nº{' '}
                  {studentSnapshot.number || 'S/N'} — Bairro:{' '}
                  {studentSnapshot.neighborhood || 'Não informado'}
                  {studentSnapshot.city ? ` — ${studentSnapshot.city}` : ''}, CEP:{' '}
                  <span className="font-mono tabular-nums">
                    {studentSnapshot.zipCode || 'Não informado'}
                  </span>
                  {studentSnapshot.referencePoint && ` (Ref: ${studentSnapshot.referencePoint})`}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* =====================================================================
           3. DEMONSTRATIVO DE INFREQUÊNCIA ESCOLAR
           ===================================================================== */}
        <div className="space-y-2">
          <h2 className="text-xs font-bold uppercase tracking-wider bg-slate-100 px-2.5 py-1.5 rounded text-slate-800">
            3. Demonstrativo da Infrequência Escolar e Risco de Evasão
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs text-center">
            <div className="border border-slate-200 p-2.5 rounded">
              <span className="block text-[10px] text-slate-500 font-medium">Total de Aulas Dadas</span>
              <span className="text-sm font-bold font-mono tabular-nums text-slate-900">
                {student.totalDays}
              </span>
            </div>
            <div className="border border-slate-200 p-2.5 rounded">
              <span className="block text-[10px] text-slate-500 font-medium">Faltas Acumuladas</span>
              <span className="text-sm font-bold font-mono tabular-nums text-rose-700">
                {student.totalAbsences}
              </span>
            </div>
            <div className="border border-slate-200 p-2.5 rounded">
              <span className="block text-[10px] text-slate-500 font-medium">Frequência Letiva</span>
              <span className="text-sm font-bold font-mono tabular-nums text-rose-700">
                {student.attendanceRate}%
              </span>
            </div>
            <div className="border border-slate-200 p-2.5 rounded">
              <span className="block text-[10px] text-slate-500 font-medium">Faltas Consecutivas</span>
              <span className="text-sm font-bold font-mono tabular-nums text-amber-700">
                {student.consecutiveAbsences} dias
              </span>
            </div>
          </div>
          <div className="text-[11px] text-slate-600 leading-relaxed pt-1">
            <span className="font-semibold">Fundamento:</span> O percentual de faltas do(a) discente atingiu{' '}
            <span className="font-bold text-rose-700 tabular-nums">{absencePct}%</span> do total de aulas ministradas, ultrapassando os limites preventivos e incidindo na obrigatoriedade de comunicação aos órgãos competentes (Conselho Tutelar), nos termos do Art. 56, inciso II da Lei nº 8.069/90 (ECA).
          </div>
        </div>

        {/* =====================================================================
           4. AÇÕES ADOTADAS PELA ESCOLA E BUSCA ATIVA
           ===================================================================== */}
        <div className="space-y-2">
          <h2 className="text-xs font-bold uppercase tracking-wider bg-slate-100 px-2.5 py-1.5 rounded text-slate-800">
            4. Medidas Internas e Esgotamento das Vias Escolares
          </h2>
          <div className="text-xs space-y-1.5 border border-slate-200 p-3 rounded">
            <div className="flex items-center gap-1.5 font-semibold text-slate-800">
              <CheckCircle className="w-3.5 h-3.5 text-emerald-600" />
              <span>Contatos Telefônicos e Notificações Oficiais:</span>
            </div>
            <p className="text-[11px] text-slate-600 pl-5">
              {relatedCase && relatedCase.contactAttempts.length > 0
                ? relatedCase.contactAttempts.map((a) => `${a.date} (${a.type}): ${a.notes}`).join(' | ')
                : 'Notificações via WhatsApp Oficial e tentativas de ligação realizadas sem reversão do quadro de infrequência.'}
            </p>

            <div className="flex items-center gap-1.5 font-semibold text-slate-800 pt-1">
              <CheckCircle className="w-3.5 h-3.5 text-emerald-600" />
              <span>Visita Domiciliar / Busca Ativa de Campo:</span>
            </div>
            <p className="text-[11px] text-slate-600 pl-5">
              {relatedCase && relatedCase.homeVisits.length > 0
                ? relatedCase.homeVisits
                    .map(
                      (v) =>
                        `Data: ${v.completedDate || v.scheduledDate} - Agente: ${v.agentName}. Relato: ${v.familyReport}`
                    )
                    .join(' | ')
                : 'Visita domiciliar incluída no plano de ação da equipe multidisciplinar.'}
            </p>

            {causeInfo && (
              <div className="pt-1">
                <span className="font-semibold text-slate-800">Causa Raiz Preponderante Apurada: </span>
                <span className="font-medium text-slate-700">{causeInfo.label}</span>
              </div>
            )}
          </div>
        </div>

        {/* =====================================================================
           5. SOLICITAÇÃO AO CONSELHO TUTELAR
           ===================================================================== */}
        <div className="space-y-2">
          <div className="flex items-center justify-between bg-slate-100 px-2.5 py-1.5 rounded">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800">
              5. Solicitação ao Conselho Tutelar / Rede de Proteção
            </h2>
            <button
              type="button"
              onClick={() => setEditingCouncilSection((prev) => !prev)}
              className="no-print inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 hover:text-emerald-950 whitespace-nowrap"
            >
              <PenLine className="w-3 h-3" />
              <span>{editingCouncilSection ? 'Concluir Texto' : 'Editar Texto'}</span>
            </button>
          </div>
          {editingCouncilSection ? (
            <textarea
              rows={3}
              value={councilNotes}
              onChange={(e) => setCouncilNotes(e.target.value)}
              className="no-print w-full bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          ) : (
            <p className="text-[11px] text-slate-700 leading-relaxed text-justify">
              {councilNotes}
            </p>
          )}
        </div>

        {/* =====================================================================
           ASSINATURAS (DIRETOR, VICE-DIRETOR E COORDENAÇÃO)
           ===================================================================== */}
        <div className="space-y-3 pt-2">
          <div className="no-print flex items-center justify-between border-b border-slate-200 pb-1.5">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
              Assinaturas da Direção e Coordenação
            </span>
            <button
              type="button"
              onClick={() => setEditingSignaturesSection((prev) => !prev)}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 hover:text-emerald-950 whitespace-nowrap"
            >
              <PenLine className="w-3 h-3" />
              <span>
                {editingSignaturesSection
                  ? 'Cancelar Edição'
                  : 'Editar Nomes (Diretor, Vice-Diretor e Coordenação)'}
              </span>
            </button>
          </div>

          {editingSignaturesSection && (
            <form
              onSubmit={handleSaveSignatures}
              className="no-print bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-3 text-xs"
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Nome do(a) Diretor(a)
                  </label>
                  <input
                    type="text"
                    value={signaturesDraft.directorName}
                    onChange={(e) =>
                      setSignaturesDraft((p) => ({ ...p, directorName: e.target.value }))
                    }
                    placeholder="Nome completo do Diretor"
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Nome do(a) Vice-Diretor(a)
                  </label>
                  <input
                    type="text"
                    value={signaturesDraft.viceDirectorName}
                    onChange={(e) =>
                      setSignaturesDraft((p) => ({
                        ...p,
                        viceDirectorName: e.target.value,
                      }))
                    }
                    placeholder="Nome completo do Vice-Diretor"
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Nome da Coordenação Pedagógica
                  </label>
                  <input
                    type="text"
                    value={signaturesDraft.coordinatorName}
                    onChange={(e) =>
                      setSignaturesDraft((p) => ({
                        ...p,
                        coordinatorName: e.target.value,
                      }))
                    }
                    placeholder="Nome completo do Coordenador"
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setEditingSignaturesSection(false)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingAction}
                  className="px-4 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Salvar Assinaturas</span>
                </button>
              </div>
            </form>
          )}

          <div className="pt-8 grid grid-cols-1 sm:grid-cols-3 gap-8 text-center text-xs">
            <div className="space-y-1">
              <div className="border-t border-slate-900 w-52 mx-auto pt-1.5 font-bold text-slate-900 min-h-[24px]">
                {branding.directorName || '______________________________'}
              </div>
              <div className="text-[11px] font-medium text-slate-600">Diretor(a)</div>
            </div>

            <div className="space-y-1">
              <div className="border-t border-slate-900 w-52 mx-auto pt-1.5 font-bold text-slate-900 min-h-[24px]">
                {branding.viceDirectorName || '______________________________'}
              </div>
              <div className="text-[11px] font-medium text-slate-600">Vice-Diretor(a)</div>
            </div>

            <div className="space-y-1">
              <div className="border-t border-slate-900 w-52 mx-auto pt-1.5 font-bold text-slate-900 min-h-[24px]">
                {branding.coordinatorName || '______________________________'}
              </div>
              <div className="text-[11px] font-medium text-slate-600">
                Coordenação Pedagógica
              </div>
            </div>
          </div>
        </div>

        {/* Customizable Footer (automatically applied on Print & PDF) */}
        <div
          className={`pt-4 border-t border-slate-300 space-y-1 text-[10px] text-slate-600 ${
            footerConfig.alignment === 'left'
              ? 'text-left'
              : footerConfig.alignment === 'between'
              ? 'sm:flex sm:items-center sm:justify-between sm:space-y-0 text-left'
              : 'text-center'
          }`}
        >
          <div className="space-y-0.5">
            <div className="font-semibold text-slate-700">
              {footerConfig.footerText ||
                `${resolvedSchoolName} · Ficha de Comunicação de Aluno Infrequente`}
            </div>
            {footerConfig.footerNote && (
              <div className="text-slate-500">{footerConfig.footerNote}</div>
            )}
          </div>

          {footerConfig.showTimestamp && (
            <div className="text-slate-400 font-mono tabular-nums shrink-0">
              {resolvedSchoolName} · Emitido em {new Date().toLocaleDateString('pt-BR')} às{' '}
              {new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}{' '}
              · {protocolNumber}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
