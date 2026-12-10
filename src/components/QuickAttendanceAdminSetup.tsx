import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  Edit3,
  FileText,
  FileUp,
  GraduationCap,
  Layers,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  AttendanceMode,
  Classroom,
  EducationStage,
  ExtractedStudentDraft,
  GradeLevel,
  Student,
  UserSessionProfile,
} from '../types';
import { StorageService } from '../services/storageService';
import {
  SchoolRosterSyncService,
  inferStageFromGrade,
  sanitizeFirestoreId,
} from '../services/schoolRosterSyncService';
import {
  ROOM_LETTERS,
  SHIFTS,
  STAGE_OPTIONS,
  buildDeterministicClassId,
  formatClassroomName,
} from '../utils/schoolStructure';

interface QuickAttendanceAdminSetupProps {
  mode: 'classes' | 'students';
  classrooms: Classroom[];
  students: Student[];
  userSession: UserSessionProfile;
  onSwitchMode: (mode: 'rollcall' | 'qr' | 'classes' | 'students') => void;
  onClassCreatedAndSelect?: (classId: string) => void;
}

function inferExpectedAgeForGrade(grade: string): number {
  const g = grade.toUpperCase();
  if (g.startsWith('1º ANO EF')) return 6;
  if (g.startsWith('2º ANO EF')) return 7;
  if (g.startsWith('3º ANO EF')) return 8;
  if (g.startsWith('4º ANO EF')) return 9;
  if (g.startsWith('5º ANO EF')) return 10;
  if (g.startsWith('6º ANO EF')) return 11;
  if (g.startsWith('7º ANO EF')) return 12;
  if (g.startsWith('8º ANO EF')) return 13;
  if (g.startsWith('9º ANO EF')) return 14;
  if (g.startsWith('1ª') || g.startsWith('1º ANO EM')) return 15;
  if (g.startsWith('2ª') || g.startsWith('2º ANO EM')) return 16;
  if (g.startsWith('3ª') || g.startsWith('3º ANO EM')) return 17;
  return 12;
}

function computeAgeDistortion(birthDate: string, grade: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) return false;
  const year = Number(birthDate.slice(0, 4));
  const currentYear = new Date().getFullYear();
  const age = currentYear - year;
  const expected = inferExpectedAgeForGrade(grade);
  return age - expected >= 2;
}

function normalizeGradeHint(hint: string): GradeLevel | null {
  const raw = (hint || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (!raw) return null;

  const isEm =
    raw.includes('medio') ||
    raw.includes('em') ||
    raw.includes('serie');
  const numMatch = raw.match(/\b([1-9])\b|([1-9])[ºªo]/);
  const num = numMatch ? numMatch[1] || numMatch[2] : null;
  if (!num) return null;

  if (isEm) {
    if (num === '1') return '1ª Série EM';
    if (num === '2') return '2ª Série EM';
    if (num === '3') return '3ª Série EM';
  }
  const n = Number(num);
  if (n >= 1 && n <= 9) {
    return `${n}º Ano EF` as GradeLevel;
  }
  return null;
}

function normalizeShiftHint(hint: string): Classroom['shift'] {
  const s = (hint || '').toLowerCase();
  if (s.includes('vesp') || s.includes('tarde')) return 'Vespertino';
  if (s.includes('not') || s.includes('noite')) return 'Noturno';
  if (s.includes('int')) return 'Integral';
  return 'Matutino';
}

function generateRa(): string {
  const rand = Math.floor(100000 + Math.random() * 899999);
  return `RA-${new Date().getFullYear()}-${rand}`;
}

export const QuickAttendanceAdminSetup: React.FC<QuickAttendanceAdminSetupProps> = ({
  mode,
  classrooms,
  students,
  userSession,
  onSwitchMode,
  onClassCreatedAndSelect,
}) => {
  const schoolId = userSession.schoolId;

  // Feedback state
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const [saving, setSaving] = useState<boolean>(false);

  // ================= CLASSROOM BUILDER STATE =================
  const [selectedStage, setSelectedStage] = useState<EducationStage>('ef2');
  const [selectedGrade, setSelectedGrade] = useState<GradeLevel>('6º Ano EF');
  const [selectedRooms, setSelectedRooms] = useState<string[]>(['A']);
  const [singleRoomMode, setSingleRoomMode] = useState<boolean>(false);
  const [selectedShift, setSelectedShift] = useState<Classroom['shift']>('Matutino');
  const [selectedAttendanceMode, setSelectedAttendanceMode] = useState<AttendanceMode>('daily');
  const [leadTeacher, setLeadTeacher] = useState<string>('');
  const [editingClassId, setEditingClassId] = useState<string | null>(null);

  // ================= STUDENT MANUAL FORM STATE =================
  const [editingStudentId, setEditingStudentId] = useState<string | null>(null);
  const [stdClassId, setStdClassId] = useState<string>(classrooms[0]?.id || '');
  const [stdName, setStdName] = useState<string>('');
  const [stdRa, setStdRa] = useState<string>('');
  const [stdBirthDate, setStdBirthDate] = useState<string>('');
  const [stdGuardianName, setStdGuardianName] = useState<string>('');
  const [stdGuardianRel, setStdGuardianRel] = useState<string>('Mãe');
  const [stdGuardianPhone, setStdGuardianPhone] = useState<string>('');
  const [stdNeighborhood, setStdNeighborhood] = useState<string>('');
  const [stdStreet, setStdStreet] = useState<string>('');
  const [stdNotes, setStdNotes] = useState<string>('');

  // ================= PDF IMPORT STATE =================
  const studentFormRef = useRef<HTMLDivElement | null>(null);
  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const [pdfReading, setPdfReading] = useState<boolean>(false);
  const [pdfFileName, setPdfFileName] = useState<string>('');
  const [pdfDefaultClassId, setPdfDefaultClassId] = useState<string>('');
  const [pdfDetectedSchool, setPdfDetectedSchool] = useState<string>('');
  const [pdfDetectedClassrooms, setPdfDetectedClassrooms] = useState<
    Array<{ label: string; gradeHint: string; roomHint: string; shiftHint: string }>
  >([]);
  const [pdfDrafts, setPdfDrafts] = useState<ExtractedStudentDraft[]>([]);
  const [pdfBulkClassId, setPdfBulkClassId] = useState<string>('');

  // ================= STUDENT LIST FILTER & INLINE CONFIRMATIONS =================
  const [studentListClassFilter, setStudentListClassFilter] = useState<string>('all');
  const [studentSearch, setStudentSearch] = useState<string>('');
  const [confirmDeleteStudentId, setConfirmDeleteStudentId] = useState<string | null>(null);
  const [confirmDeleteClassId, setConfirmDeleteClassId] = useState<string | null>(null);
  const [confirmClearDemo, setConfirmClearDemo] = useState<boolean>(false);

  const activeStageMeta = STAGE_OPTIONS.find((s) => s.id === selectedStage) || STAGE_OPTIONS[1];
  const effectiveStdClassId =
    classrooms.some((c) => c.id === stdClassId) ? stdClassId : classrooms[0]?.id || '';

  const showToast = (type: 'success' | 'error' | 'info', message: string) => {
    setFeedback({ type, message });
    window.setTimeout(() => {
      setFeedback((prev) => (prev?.message === message ? null : prev));
    }, 7000);
  };

  const handleStageChange = (stageId: EducationStage) => {
    setSelectedStage(stageId);
    const meta = STAGE_OPTIONS.find((s) => s.id === stageId);
    if (meta) {
      setSelectedGrade(meta.grades[0]);
      setSelectedAttendanceMode(meta.defaultMode);
    }
  };

  const toggleRoomLetter = (letter: string) => {
    setSingleRoomMode(false);
    setSelectedRooms((prev) =>
      prev.includes(letter) ? prev.filter((r) => r !== letter) : [...prev, letter].sort()
    );
  };

  const previewClassrooms = useMemo(() => {
    const rooms = singleRoomMode ? [''] : selectedRooms;
    return rooms.map((room) => {
      const name = formatClassroomName(selectedGrade, room, selectedShift);
      const id = buildDeterministicClassId(selectedGrade, room, selectedShift);
      const alreadyExists = classrooms.some(
        (c) =>
          c.id === id ||
          (c.grade === selectedGrade &&
            (c.room || '') === room &&
            c.shift === selectedShift &&
            c.id !== editingClassId)
      );
      return { id, name, room, alreadyExists };
    });
  }, [selectedGrade, selectedRooms, singleRoomMode, selectedShift, classrooms, editingClassId]);

  const handleCreateOrUpdateClassrooms = async (e: React.FormEvent) => {
    e.preventDefault();
    if (editingClassId) {
      const existing = classrooms.find((c) => c.id === editingClassId);
      if (!existing) return;
      const room = singleRoomMode ? '' : selectedRooms[0] || '';
      const updated: Classroom = {
        ...existing,
        grade: selectedGrade,
        stage: selectedStage,
        room,
        name: formatClassroomName(selectedGrade, room, selectedShift),
        shift: selectedShift,
        mode: selectedAttendanceMode,
        leadTeacher: leadTeacher.trim() || existing.leadTeacher || 'A definir',
      };
      setSaving(true);
      try {
        const { savedClassrooms } = StorageService.upsertClassrooms([updated]);
        if (schoolId && schoolId !== 'legacy-lock') {
          await SchoolRosterSyncService.saveClassrooms(schoolId, savedClassrooms);
        }
        setEditingClassId(null);
        setLeadTeacher('');
        showToast('success', `Turma "${updated.name}" atualizada com sucesso!`);
      } catch (err) {
        showToast('error', `Erro ao atualizar turma: ${err instanceof Error ? err.message : 'Tente novamente.'}`);
      } finally {
        setSaving(false);
      }
      return;
    }

    const toCreate = previewClassrooms.filter((p) => !p.alreadyExists);
    if (toCreate.length === 0) {
      showToast('info', 'Selecione ao menos uma sala (A–H ou Turma Única) que ainda não esteja cadastrada.');
      return;
    }

    const newClassrooms: Classroom[] = toCreate.map((item) => ({
      id: item.id,
      name: item.name,
      grade: selectedGrade,
      stage: selectedStage,
      room: item.room,
      shift: selectedShift,
      totalStudents: 0,
      currentAttendanceRate: 100,
      leadTeacher: leadTeacher.trim() || 'A definir',
      mode: selectedAttendanceMode,
    }));

    setSaving(true);
    try {
      const { savedClassrooms } = StorageService.upsertClassrooms(newClassrooms);
      if (schoolId && schoolId !== 'legacy-lock') {
        await SchoolRosterSyncService.saveClassrooms(schoolId, savedClassrooms);
      }
      if (onClassCreatedAndSelect && newClassrooms[0]) {
        onClassCreatedAndSelect(newClassrooms[0].id);
      }
      setLeadTeacher('');
      showToast(
        'success',
        `${newClassrooms.length} turma(s) cadastrada(s) (${newClassrooms.map((c) => c.name).join(', ')}) e sincronizada(s) para todos os operadores!`
      );
    } catch (err) {
      showToast('error', `Erro ao salvar turmas no servidor: ${err instanceof Error ? err.message : 'Tente novamente.'}`);
    } finally {
      setSaving(false);
    }
  };

  const handleStartEditClassroom = (c: Classroom) => {
    setEditingClassId(c.id);
    const stage = c.stage || inferStageFromGrade(c.grade);
    setSelectedStage(stage);
    setSelectedGrade(c.grade);
    if (c.room) {
      setSingleRoomMode(false);
      setSelectedRooms([c.room]);
    } else {
      setSingleRoomMode(true);
      setSelectedRooms([]);
    }
    setSelectedShift(c.shift);
    setSelectedAttendanceMode(c.mode);
    setLeadTeacher(c.leadTeacher);
  };

  const handleDeleteClassroom = async (c: Classroom) => {
    setSaving(true);
    try {
      const wasCustomized = StorageService.isRosterCustomized();
      const { removedStudentIds } = StorageService.deleteClassroom(c.id, true);
      if (schoolId && schoolId !== 'legacy-lock') {
        if (!wasCustomized) {
          const remainingClasses = StorageService.getClassrooms();
          const remainingStudents = StorageService.getStudents();
          await SchoolRosterSyncService.saveClassrooms(schoolId, remainingClasses);
          await SchoolRosterSyncService.saveStudents(schoolId, remainingStudents);
        } else {
          await SchoolRosterSyncService.deleteClassroom(schoolId, c.id, removedStudentIds);
        }
      }
      if (editingClassId === c.id) setEditingClassId(null);
      setConfirmDeleteClassId(null);
      showToast('success', `Turma "${c.name}" removida com sucesso.`);
    } catch (err) {
      setConfirmDeleteClassId(null);
      showToast('error', `Erro ao excluir turma: ${err instanceof Error ? err.message : 'Tente novamente.'}`);
    } finally {
      setSaving(false);
    }
  };

  const handleClearDemoRoster = async () => {
    setSaving(true);
    try {
      StorageService.clearDemoRoster();
      if (schoolId && schoolId !== 'legacy-lock') {
        await SchoolRosterSyncService.clearRemoteRoster(schoolId);
      }
      setConfirmClearDemo(false);
      showToast('success', 'Base da escola limpa! Agora cadastre suas séries, turmas e alunos ou importe via PDF.');
    } catch (err) {
      showToast('error', `Erro ao limpar base: ${err instanceof Error ? err.message : 'Tente novamente.'}`);
    } finally {
      setSaving(false);
    }
  };

  // ================= MANUAL STUDENT SUBMIT =================
  const handleSaveStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetClass = classrooms.find((c) => c.id === effectiveStdClassId);
    if (!targetClass) {
      showToast('error', 'Cadastre ou selecione uma turma antes de matricular o aluno.');
      return;
    }
    if (stdName.trim().length < 2) {
      showToast('error', 'Informe o nome completo do estudante.');
      return;
    }

    const existing = editingStudentId
      ? students.find((s) => s.id === editingStudentId)
      : undefined;

    const normalizedChannel: Student['preferredNotificationChannel'] =
      existing?.preferredNotificationChannel === 'sms' ||
      existing?.preferredNotificationChannel === 'whatsapp_and_sms'
        ? existing.preferredNotificationChannel
        : 'whatsapp';

    const studentRecord: Student = {
      id: existing?.id || sanitizeFirestoreId(`std-${Date.now()}-${Math.floor(Math.random() * 1000)}`, 'std'),
      name: stdName.trim(),
      ra: stdRa.trim() || existing?.ra || generateRa(),
      classId: targetClass.id,
      grade: targetClass.grade,
      birthDate: stdBirthDate.trim(),
      guardianName: stdGuardianName.trim() || 'Responsável a confirmar',
      guardianRelationship: stdGuardianRel.trim() || 'Responsável',
      guardianPhone: stdGuardianPhone.trim(),
      guardianSecondaryName: existing?.guardianSecondaryName,
      guardianSecondaryPhone: existing?.guardianSecondaryPhone,
      whatsappOptIn: existing?.whatsappOptIn ?? true,
      preferredNotificationChannel: normalizedChannel,
      address: {
        street: stdStreet.trim(),
        number: existing?.address?.number || '',
        neighborhood: existing ? stdNeighborhood.trim() : stdNeighborhood.trim() || 'Centro',
        city: existing?.address?.city || '',
        zipCode: existing?.address?.zipCode || '',
        referencePoint: existing?.address?.referencePoint || '',
        lat: existing?.address?.lat ?? -23.683,
        lng: existing?.address?.lng ?? -46.689,
      },
      academicAverage: existing?.academicAverage ?? 7.5,
      consecutiveAbsences: existing?.consecutiveAbsences ?? 0,
      monthlyAbsences: existing?.monthlyAbsences ?? 0,
      totalAbsences: existing?.totalAbsences ?? 0,
      totalDays: existing?.totalDays ?? 20,
      attendanceRate: existing?.attendanceRate ?? 100,
      alertLevel: existing?.alertLevel ?? 'green',
      notes: stdNotes.trim(),
      dropoutProbability: existing?.dropoutProbability ?? 8,
      ageDistortion: computeAgeDistortion(stdBirthDate.trim(), targetClass.grade),
    };

    setSaving(true);
    try {
      const wasCustomized = StorageService.isRosterCustomized();
      const { savedStudents, updatedClassrooms } = StorageService.upsertStudents([studentRecord]);
      if (schoolId && schoolId !== 'legacy-lock') {
        if (!wasCustomized) {
          await SchoolRosterSyncService.saveClassrooms(schoolId, updatedClassrooms);
          await SchoolRosterSyncService.saveStudents(schoolId, StorageService.getStudents());
        } else {
          const affectedClassrooms = updatedClassrooms.filter(
            (c) => c.id === targetClass.id || (existing && c.id === existing.classId)
          );
          await SchoolRosterSyncService.saveStudents(schoolId, savedStudents);
          if (affectedClassrooms.length > 0) {
            await SchoolRosterSyncService.saveClassrooms(schoolId, affectedClassrooms);
          }
        }
      }
      setEditingStudentId(null);
      setStdName('');
      setStdRa('');
      setStdBirthDate('');
      setStdGuardianName('');
      setStdGuardianPhone('');
      setStdNeighborhood('');
      setStdStreet('');
      setStdNotes('');
      showToast(
        'success',
        `Estudante "${studentRecord.name}" salvo na turma ${targetClass.name} e disponível para todos os módulos e operadores!`
      );
    } catch (err) {
      showToast('error', `Erro ao cadastrar estudante: ${err instanceof Error ? err.message : 'Tente novamente.'}`);
    } finally {
      setSaving(false);
    }
  };

  const handleStartEditStudent = (s: Student) => {
    setEditingStudentId(s.id);
    setStdClassId(s.classId);
    setStdName(s.name);
    setStdRa(s.ra);
    setStdBirthDate(s.birthDate || '');
    setStdGuardianName(s.guardianName || '');
    setStdGuardianRel(s.guardianRelationship || 'Mãe');
    setStdGuardianPhone(s.guardianPhone || '');
    setStdNeighborhood(s.address?.neighborhood || '');
    setStdStreet(s.address?.street || '');
    setStdNotes(s.notes || '');
    window.setTimeout(() => {
      studentFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  const handleDeleteStudent = async (s: Student) => {
    setSaving(true);
    try {
      const wasCustomized = StorageService.isRosterCustomized();
      const { updatedClassrooms } = StorageService.deleteStudent(s.id);
      if (schoolId && schoolId !== 'legacy-lock') {
        if (!wasCustomized) {
          const remainingStudents = StorageService.getStudents();
          await SchoolRosterSyncService.saveClassrooms(schoolId, updatedClassrooms);
          await SchoolRosterSyncService.saveStudents(schoolId, remainingStudents);
        } else {
          await SchoolRosterSyncService.deleteStudent(schoolId, s.id);
          await SchoolRosterSyncService.saveClassrooms(schoolId, updatedClassrooms);
        }
      }
      if (editingStudentId === s.id) setEditingStudentId(null);
      setConfirmDeleteStudentId(null);
      showToast('success', `Estudante "${s.name}" removido com sucesso.`);
    } catch (err) {
      setConfirmDeleteStudentId(null);
      showToast(
        'error',
        `Estudante removido localmente, mas falhou ao sincronizar remoção remota: ${
          err instanceof Error ? err.message : 'Tente novamente.'
        }`
      );
    } finally {
      setSaving(false);
    }
  };

  // ================= PDF UPLOAD & EXTRACTION =================
  const matchClassroomFromHints = (
    gradeHint: string,
    roomHint: string,
    shiftHint: string,
    pool: Classroom[],
    fallbackClassId: string
  ): string => {
    const normalizedGrade = normalizeGradeHint(gradeHint);
    const normalizedRoom = (roomHint || '').toUpperCase().replace(/[^A-H]/g, '');
    const normalizedShift = shiftHint ? normalizeShiftHint(shiftHint) : null;

    if (normalizedGrade && normalizedRoom) {
      const exact = pool.find(
        (c) =>
          c.grade === normalizedGrade &&
          (c.room || '').toUpperCase() === normalizedRoom &&
          (!normalizedShift || c.shift === normalizedShift)
      );
      if (exact) return exact.id;

      const anyShift = pool.find(
        (c) => c.grade === normalizedGrade && (c.room || '').toUpperCase() === normalizedRoom
      );
      if (anyShift) return anyShift.id;
    }

    if (normalizedGrade) {
      const byGrade = pool.find((c) => c.grade === normalizedGrade);
      if (byGrade) return byGrade.id;
    }

    return fallbackClassId || pool[0]?.id || '';
  };

  const handlePdfFileSelected = async (file: File) => {
    if (!file || !file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      showToast('error', 'Selecione um arquivo no formato PDF (.pdf).');
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      showToast('error', 'O arquivo PDF deve ter no máximo 12 MB.');
      return;
    }

    setPdfFileName(file.name);
    setPdfReading(true);
    setPdfDrafts([]);
    setPdfDetectedClassrooms([]);
    setPdfDetectedSchool('');

    try {
      const base64DataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Falha ao ler arquivo no navegador.'));
        reader.readAsDataURL(file);
      });

      const response = await fetch('/api/students/extract-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pdfBase64: base64DataUrl,
          fileName: file.name,
          existingClassrooms: classrooms.map((c) => ({
            id: c.id,
            name: c.name,
            grade: c.grade,
            room: c.room || '',
            shift: c.shift,
          })),
        }),
      });

      const data = (await response.json()) as {
        error?: string;
        detectedSchoolName?: string;
        detectedClassrooms?: Array<{
          label: string;
          gradeHint: string;
          roomHint: string;
          shiftHint: string;
        }>;
        students?: Array<{
          name: string;
          ra: string;
          birthDate: string;
          gradeHint: string;
          roomHint: string;
          shiftHint: string;
          guardianName: string;
          guardianRelationship: string;
          guardianPhone: string;
          neighborhood: string;
          street: string;
          notes: string;
        }>;
      };

      if (!response.ok) {
        throw new Error(data.error || 'Falha ao processar o PDF.');
      }

      const rawStudents = Array.isArray(data.students) ? data.students : [];
      if (rawStudents.length === 0) {
        showToast('info', 'Nenhum nome de aluno foi encontrado neste PDF. Verifique se o documento é uma lista legível.');
        return;
      }

      const fallbackId = pdfDefaultClassId || classrooms[0]?.id || '';
      const drafts: ExtractedStudentDraft[] = rawStudents.map((s, idx) => ({
        tempId: `pdf-${Date.now()}-${idx}`,
        selected: true,
        name: s.name,
        ra: s.ra,
        birthDate: s.birthDate,
        gradeHint: s.gradeHint,
        roomHint: s.roomHint,
        shiftHint: s.shiftHint,
        targetClassId: matchClassroomFromHints(
          s.gradeHint,
          s.roomHint,
          s.shiftHint,
          classrooms,
          fallbackId
        ),
        guardianName: s.guardianName,
        guardianRelationship: s.guardianRelationship || 'Responsável',
        guardianPhone: s.guardianPhone,
        neighborhood: s.neighborhood,
        street: s.street,
        notes: s.notes,
      }));

      setPdfDetectedSchool(data.detectedSchoolName || '');
      setPdfDetectedClassrooms(Array.isArray(data.detectedClassrooms) ? data.detectedClassrooms : []);
      setPdfDrafts(drafts);
      showToast(
        'success',
        `${drafts.length} aluno(s) extraído(s) do PDF! Revise os dados abaixo e clique em Confirmar Importação.`
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Erro ao processar PDF.');
    } finally {
      setPdfReading(false);
    }
  };

  const handleAutoCreateDetectedClassrooms = async () => {
    const newOnes: Classroom[] = [];
    const seenIds = new Set(classrooms.map((c) => c.id));

    const candidates = [
      ...pdfDetectedClassrooms.map((d) => ({
        gradeHint: d.gradeHint,
        roomHint: d.roomHint,
        shiftHint: d.shiftHint,
      })),
      ...pdfDrafts.map((d) => ({
        gradeHint: d.gradeHint,
        roomHint: d.roomHint,
        shiftHint: d.shiftHint,
      })),
    ];

    candidates.forEach((cand) => {
      const grade = normalizeGradeHint(cand.gradeHint);
      if (!grade) return;
      const room = (cand.roomHint || '').toUpperCase().replace(/[^A-H]/g, '');
      const shift = normalizeShiftHint(cand.shiftHint);
      const id = buildDeterministicClassId(grade, room, shift);
      if (seenIds.has(id)) return;
      seenIds.add(id);
      const stage = inferStageFromGrade(grade);
      newOnes.push({
        id,
        name: formatClassroomName(grade, room, shift),
        grade,
        stage,
        room,
        shift,
        totalStudents: 0,
        currentAttendanceRate: 100,
        leadTeacher: 'A definir',
        mode: stage === 'em' ? 'period' : 'daily',
      });
    });

    if (newOnes.length === 0) {
      showToast('info', 'Todas as turmas detectadas já existem ou não tinham série identificável no PDF.');
      return;
    }

    setSaving(true);
    try {
      const { allClassrooms, savedClassrooms } = StorageService.upsertClassrooms(newOnes);
      if (schoolId && schoolId !== 'legacy-lock') {
        await SchoolRosterSyncService.saveClassrooms(schoolId, savedClassrooms);
      }
      setPdfDrafts((prev) =>
        prev.map((d) => ({
          ...d,
          targetClassId: matchClassroomFromHints(
            d.gradeHint,
            d.roomHint,
            d.shiftHint,
            allClassrooms,
            d.targetClassId
          ),
        }))
      );
      showToast('success', `${newOnes.length} turma(s) criada(s) a partir do PDF e associada(s) aos alunos!`);
    } catch (err) {
      showToast('error', `Erro ao criar turmas do PDF: ${err instanceof Error ? err.message : 'Tente novamente.'}`);
    } finally {
      setSaving(false);
    }
  };

  const handleApplyBulkClassroomToDrafts = (classId: string) => {
    setPdfBulkClassId(classId);
    if (!classId) return;
    setPdfDrafts((prev) =>
      prev.map((d) => (d.selected ? { ...d, targetClassId: classId } : d))
    );
  };

  const handleConfirmPdfImport = async () => {
    const selectedRows = pdfDrafts.filter((d) => d.selected && d.name.trim().length >= 2);
    if (selectedRows.length === 0) {
      showToast('error', 'Selecione ao menos um estudante válido para importar.');
      return;
    }

    const classMap = new Map(classrooms.map((c) => [c.id, c]));
    const invalidRow = selectedRows.find((r) => !r.targetClassId || !classMap.has(r.targetClassId));
    if (invalidRow) {
      showToast(
        'error',
        `Defina uma turma cadastrada para "${invalidRow.name}" (ou use "Criar Turmas Detectadas" / "Aplicar turma").`
      );
      return;
    }

    const baseTime = Date.now();
    const newStudents: Student[] = selectedRows.map((row, idx) => {
      const cls = classMap.get(row.targetClassId)!;
      return {
        id: sanitizeFirestoreId(`std-${baseTime}-${idx}`, 'std'),
        name: row.name.trim(),
        ra: row.ra.trim() || `RA-${new Date().getFullYear()}-${String(baseTime).slice(-4)}${idx}`,
        classId: cls.id,
        grade: cls.grade,
        birthDate: row.birthDate.trim(),
        guardianName: row.guardianName.trim() || 'Responsável a confirmar',
        guardianRelationship: row.guardianRelationship.trim() || 'Responsável',
        guardianPhone: row.guardianPhone.trim(),
        whatsappOptIn: true,
        preferredNotificationChannel: 'whatsapp',
        address: {
          street: row.street.trim(),
          number: '',
          neighborhood: row.neighborhood.trim() || 'Centro',
          city: '',
          zipCode: '',
          lat: -23.683,
          lng: -46.689,
        },
        academicAverage: 7.5,
        consecutiveAbsences: 0,
        monthlyAbsences: 0,
        totalAbsences: 0,
        totalDays: 20,
        attendanceRate: 100,
        alertLevel: 'green',
        notes: row.notes ? `Importado via PDF (${pdfFileName}): ${row.notes}` : `Importado via PDF (${pdfFileName})`,
        dropoutProbability: 8,
        ageDistortion: computeAgeDistortion(row.birthDate.trim(), cls.grade),
      };
    });

    setSaving(true);
    try {
      const wasCustomized = StorageService.isRosterCustomized();
      const { savedStudents, updatedClassrooms } = StorageService.upsertStudents(newStudents);
      if (schoolId && schoolId !== 'legacy-lock') {
        if (!wasCustomized) {
          await SchoolRosterSyncService.saveClassrooms(schoolId, updatedClassrooms);
          await SchoolRosterSyncService.saveStudents(schoolId, StorageService.getStudents());
        } else {
          const affectedIds = new Set(savedStudents.map((s) => s.classId));
          const affectedClassrooms = updatedClassrooms.filter((c) => affectedIds.has(c.id));
          await SchoolRosterSyncService.saveStudents(schoolId, savedStudents);
          if (affectedClassrooms.length > 0) {
            await SchoolRosterSyncService.saveClassrooms(schoolId, affectedClassrooms);
          }
        }
      }
      setPdfDrafts([]);
      setPdfDetectedClassrooms([]);
      setPdfFileName('');
      if (onClassCreatedAndSelect && newStudents[0]) {
        onClassCreatedAndSelect(newStudents[0].classId);
      }
      showToast(
        'success',
        `${newStudents.length} aluno(s) importado(s) do PDF com sucesso! Todos os módulos e operadores já têm acesso à lista atualizada.`
      );
    } catch (err) {
      showToast('error', `Erro ao salvar alunos importados: ${err instanceof Error ? err.message : 'Tente novamente.'}`);
    } finally {
      setSaving(false);
    }
  };

  // Filtered registered students
  const filteredRosterStudents = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    return students.filter((s) => {
      if (studentListClassFilter !== 'all' && s.classId !== studentListClassFilter) return false;
      if (q) {
        return (
          s.name.toLowerCase().includes(q) ||
          s.ra.toLowerCase().includes(q) ||
          s.guardianName.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [students, studentListClassFilter, studentSearch]);

  const classMap = useMemo(() => new Map(classrooms.map((c) => [c.id, c])), [classrooms]);

  return (
    <div className="space-y-6">
      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`rounded-xl p-4 border flex items-center justify-between gap-3 shadow-xs ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : feedback.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-900'
              : 'bg-blue-50 border-blue-200 text-blue-900'
          }`}
        >
          <div className="flex items-center gap-2.5 text-sm font-medium">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="w-5 h-5 shrink-0" />
            )}
            <span>{feedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-current opacity-60 hover:opacity-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {mode === 'classes' ? (
        /* ======================== GERENCIAR SÉRIES & TURMAS (EF I, EF II, EM + SALAS A–H) ======================== */
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <div>
                <div className="flex items-center gap-2">
                  <GraduationCap className="w-5 h-5 text-emerald-600" />
                  <h3 className="text-base font-bold text-slate-900">
                    {editingClassId ? 'Editar Série / Turma' : 'Cadastrar Séries e Salas Paralelas (A–H)'}
                  </h3>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Configure as séries do Ensino Fundamental I, Ensino Fundamental II e Ensino Médio, com suporte a múltiplas salas (A até H). Os operadores verão essas turmas automaticamente.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {!StorageService.isRosterCustomized() || classrooms.length > 0 ? (
                  confirmClearDemo ? (
                    <div className="inline-flex items-center gap-1.5 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1">
                      <span className="text-[11px] font-semibold text-rose-900">
                        Limpar toda a base atual?
                      </span>
                      <button
                        type="button"
                        onClick={handleClearDemoRoster}
                        disabled={saving}
                        className="px-2 py-1 text-[11px] font-bold text-white bg-rose-600 hover:bg-rose-700 rounded disabled:opacity-60"
                      >
                        Confirmar
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClearDemo(false)}
                        className="px-2 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900"
                      >
                        Cancelar
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmClearDemo(true)}
                      disabled={saving}
                      className="px-3 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition-colors"
                    >
                      Limpar Dados Demo (Iniciar Escola Real)
                    </button>
                  )
                ) : null}
                <button
                  type="button"
                  onClick={() => onSwitchMode('students')}
                  className="px-3 py-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors inline-flex items-center gap-1.5"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Ir para Alunos & PDF</span>
                </button>
              </div>
            </div>

            <form onSubmit={handleCreateOrUpdateClassrooms} className="space-y-5">
              {/* Step 1: Etapa de Ensino */}
              <div className="space-y-2">
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                  1. Etapa de Ensino
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {STAGE_OPTIONS.map((stage) => {
                    const active = selectedStage === stage.id;
                    return (
                      <button
                        key={stage.id}
                        type="button"
                        onClick={() => handleStageChange(stage.id)}
                        className={`p-3 rounded-xl border text-left transition-all ${
                          active
                            ? 'border-emerald-600 bg-emerald-50/70 ring-1 ring-emerald-600'
                            : 'border-slate-200 bg-slate-50/60 hover:bg-slate-100'
                        }`}
                      >
                        <span className="text-xs font-bold text-slate-900 block">
                          {stage.label}
                        </span>
                        <span className="text-[11px] text-slate-500 mt-0.5 block">
                          Modalidade padrão: {stage.defaultMode === 'daily' ? 'Chamada Diária' : 'Por Tempos / Disciplinas'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Step 2: Série / Ano */}
              <div className="space-y-2">
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                  2. Série / Ano ({activeStageMeta.shortLabel})
                </label>
                <div className="flex flex-wrap gap-2">
                  {activeStageMeta.grades.map((grade) => {
                    const active = selectedGrade === grade;
                    return (
                      <button
                        key={grade}
                        type="button"
                        onClick={() => setSelectedGrade(grade)}
                        className={`px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors ${
                          active
                            ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {grade}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Step 3: Salas A - H */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                    3. Salas da Mesma Série (selecione uma ou várias: A até H)
                  </label>
                  <div className="flex items-center gap-3 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setSingleRoomMode(false);
                        setSelectedRooms([...ROOM_LETTERS]);
                      }}
                      className="text-emerald-700 font-semibold hover:underline"
                    >
                      Selecionar A–H
                    </button>
                    <label className="inline-flex items-center gap-1.5 text-slate-600 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={singleRoomMode}
                        onChange={(e) => {
                          setSingleRoomMode(e.target.checked);
                          if (!e.target.checked && selectedRooms.length === 0) {
                            setSelectedRooms(['A']);
                          }
                        }}
                        className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600"
                      />
                      <span>Turma Única (sem letra)</span>
                    </label>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  {ROOM_LETTERS.map((letter) => {
                    const active = !singleRoomMode && selectedRooms.includes(letter);
                    return (
                      <button
                        key={letter}
                        type="button"
                        onClick={() => {
                          if (editingClassId) {
                            setSingleRoomMode(false);
                            setSelectedRooms([letter]);
                          } else {
                            toggleRoomLetter(letter);
                          }
                        }}
                        className={`w-11 h-10 rounded-lg text-xs font-bold border transition-all flex items-center justify-center ${
                          active
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        Sala {letter}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Step 4: Turno, Modalidade, Professor */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Turno</label>
                  <select
                    value={selectedShift}
                    onChange={(e) => setSelectedShift(e.target.value as Classroom['shift'])}
                    className="w-full text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800"
                  >
                    {SHIFTS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Modalidade de Chamada</label>
                  <select
                    value={selectedAttendanceMode}
                    onChange={(e) => setSelectedAttendanceMode(e.target.value as AttendanceMode)}
                    className="w-full text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800"
                  >
                    <option value="daily">Diária (1 registro por dia)</option>
                    <option value="period">Por Tempos / Disciplinas</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Professor Regente / Coordenador (Opcional)
                  </label>
                  <input
                    type="text"
                    value={leadTeacher}
                    onChange={(e) => setLeadTeacher(e.target.value)}
                    placeholder="Ex: Profa. Renata Lima"
                    className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800"
                  />
                </div>
              </div>

              {/* Live Preview */}
              {previewClassrooms.length > 0 && (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 block">
                    Prévia das Turmas a Cadastrar:
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {previewClassrooms.map((p) => (
                      <span
                        key={p.id}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold border ${
                          p.alreadyExists
                            ? 'bg-amber-50 border-amber-200 text-amber-800'
                            : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        }`}
                      >
                        <Layers className="w-3 h-3" />
                        <span>{p.name}</span>
                        {p.alreadyExists && <span className="text-[10px] font-normal">(Já cadastrada)</span>}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                {editingClassId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingClassId(null);
                      setLeadTeacher('');
                    }}
                    className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900"
                  >
                    Cancelar Edição
                  </button>
                )}
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 rounded-lg shadow-sm inline-flex items-center gap-1.5"
                >
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                  <span>{editingClassId ? 'Salvar Alterações da Turma' : 'Cadastrar Turma(s)'}</span>
                </button>
              </div>
            </form>
          </div>

          {/* Registered Classrooms List */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
            <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-slate-500" />
                <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                  Turmas Cadastradas da Escola ({classrooms.length})
                </h4>
              </div>
              <span className="text-[11px] text-slate-500">
                Todas as séries e salas (A–H) ficam disponíveis para chamada e operadores
              </span>
            </div>

            {classrooms.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Nenhuma turma cadastrada ainda. Use o formulário acima para criar as séries e salas (A–H) desta escola ou anexe um PDF na aba Alunos & PDF.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50/70 border-b border-slate-200 text-[11px] font-bold text-slate-600 uppercase">
                      <th className="py-2.5 px-4">Turma</th>
                      <th className="py-2.5 px-4">Série / Etapa</th>
                      <th className="py-2.5 px-4">Sala</th>
                      <th className="py-2.5 px-4">Turno</th>
                      <th className="py-2.5 px-4">Modalidade</th>
                      <th className="py-2.5 px-4 text-center">Alunos</th>
                      <th className="py-2.5 px-4 text-right">Freq. Média</th>
                      <th className="py-2.5 px-4 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {classrooms.map((c) => {
                      const count = students.filter((s) => s.classId === c.id).length;
                      const stage = c.stage || inferStageFromGrade(c.grade);
                      const stageTag =
                        stage === 'ef1' ? 'EF I' : stage === 'ef2' ? 'EF II' : 'Ens. Médio';
                      return (
                        <tr key={c.id} className="hover:bg-slate-50">
                          <td className="py-3 px-4 font-bold text-slate-900">
                            {c.name}
                            <span className="block text-[11px] font-normal text-slate-500">
                              {c.leadTeacher}
                            </span>
                          </td>
                          <td className="py-3 px-4">
                            <span className="font-medium text-slate-800">{c.grade}</span>
                            <span className="ml-1.5 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                              {stageTag}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-mono font-bold text-slate-700">
                            {c.room ? `Sala ${c.room}` : 'Única'}
                          </td>
                          <td className="py-3 px-4 text-slate-700">{c.shift}</td>
                          <td className="py-3 px-4 text-slate-600">
                            {c.mode === 'daily' ? 'Diária' : 'Por Tempos'}
                          </td>
                          <td className="py-3 px-4 text-center font-mono font-semibold text-slate-800">
                            {count}
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-semibold text-emerald-700">
                            {c.currentAttendanceRate.toFixed(1)}%
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            {confirmDeleteClassId === c.id ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => handleDeleteClassroom(c)}
                                  className="px-2.5 py-1 text-[11px] font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-md disabled:opacity-60"
                                >
                                  {count > 0 ? `Excluir (+${count})` : 'Confirmar'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteClassId(null)}
                                  className="px-2 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900"
                                >
                                  Cancelar
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleStartEditClassroom(c)}
                                  className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md"
                                  title="Editar turma"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteClassId(c.id)}
                                  className="p-1.5 text-rose-600 hover:text-rose-800 hover:bg-rose-50 rounded-md"
                                  title="Excluir turma"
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
      ) : (
        /* ======================== CADASTRAR ALUNOS (MANUAL + IMPORTAÇÃO PDF) ======================== */
        <div className="space-y-6">
          {/* 1. PDF AI Importer Card */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <div>
                <div className="flex items-center gap-2">
                  <Sparkles className="w-5 h-5 text-emerald-600" />
                  <h3 className="text-base font-bold text-slate-900">
                    Importar Alunos por PDF (Leitura Automática)
                  </h3>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Anexe a lista nominal, diário de classe ou relação de matrícula em PDF. O sistema extrai os alunos automaticamente para você revisar e cadastrar em lote.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onSwitchMode('classes')}
                className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors inline-flex items-center gap-1.5 shrink-0"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Gerenciar Séries & Salas ({classrooms.length})</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Turma Padrão para o PDF (Opcional)
                </label>
                <select
                  value={pdfDefaultClassId}
                  onChange={(e) => setPdfDefaultClassId(e.target.value)}
                  className="w-full text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800"
                >
                  <option value="">Detectar automaticamente pelo PDF</option>
                  {classrooms.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.grade})
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-2">
                <input
                  ref={pdfInputRef}
                  type="file"
                  accept="application/pdf,.pdf"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handlePdfFileSelected(file);
                    e.target.value = '';
                  }}
                />
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => pdfInputRef.current?.click()}
                    disabled={pdfReading}
                    className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg shadow-sm inline-flex items-center gap-2"
                  >
                    {pdfReading ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <FileUp className="w-4 h-4" />
                    )}
                    <span>
                      {pdfReading
                        ? 'Lendo PDF e identificando alunos...'
                        : 'Anexar PDF com Lista de Alunos'}
                    </span>
                  </button>
                  {pdfFileName && (
                    <span className="text-xs font-medium text-slate-600 inline-flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 text-emerald-600" />
                      {pdfFileName}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* PDF Extraction Preview */}
            {pdfDrafts.length > 0 && (
              <div className="pt-4 border-t border-slate-200 space-y-4">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-emerald-50/70 border border-emerald-200 rounded-xl p-3.5">
                  <div className="text-xs text-emerald-950 space-y-1">
                    <p className="font-bold">
                      Prévia da Leitura: {pdfDrafts.length} estudante(s) encontrado(s)
                      {pdfDetectedSchool ? ` · Escola no PDF: ${pdfDetectedSchool}` : ''}
                    </p>
                    {pdfDetectedClassrooms.length > 0 && (
                      <p className="text-emerald-800">
                        Turmas mencionadas no PDF:{' '}
                        {pdfDetectedClassrooms.map((c) => c.label || `${c.gradeHint} ${c.roomHint}`).join(', ')}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleAutoCreateDetectedClassrooms}
                      disabled={saving}
                      className="px-3 py-1.5 text-xs font-semibold text-emerald-900 bg-white border border-emerald-300 hover:bg-emerald-100 rounded-lg transition-colors"
                    >
                      Criar Turmas Detectadas do PDF
                    </button>

                    <select
                      value={pdfBulkClassId}
                      onChange={(e) => handleApplyBulkClassroomToDrafts(e.target.value)}
                      className="text-xs font-medium bg-white border border-emerald-300 rounded-lg px-2.5 py-1.5 text-slate-800"
                    >
                      <option value="">Aplicar turma a todos selecionados...</option>
                      {classrooms.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.shift})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-600 uppercase">
                        <th className="py-2.5 px-3 text-center">
                          <input
                            type="checkbox"
                            checked={pdfDrafts.every((d) => d.selected)}
                            onChange={(e) =>
                              setPdfDrafts((prev) =>
                                prev.map((d) => ({ ...d, selected: e.target.checked }))
                              )
                            }
                            className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600"
                          />
                        </th>
                        <th className="py-2.5 px-3">Nome do Estudante</th>
                        <th className="py-2.5 px-3">RA / Matrícula</th>
                        <th className="py-2.5 px-3">Turma Destino (Série / Sala)</th>
                        <th className="py-2.5 px-3">Nascimento</th>
                        <th className="py-2.5 px-3">Responsável / WhatsApp</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {pdfDrafts.map((row) => (
                        <tr key={row.tempId} className={row.selected ? 'bg-white' : 'bg-slate-50/70 opacity-60'}>
                          <td className="py-2 px-3 text-center">
                            <input
                              type="checkbox"
                              checked={row.selected}
                              onChange={(e) =>
                                setPdfDrafts((prev) =>
                                  prev.map((d) =>
                                    d.tempId === row.tempId ? { ...d, selected: e.target.checked } : d
                                  )
                                )
                              }
                              className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600"
                            />
                          </td>
                          <td className="py-2 px-3 min-w-[200px]">
                            <input
                              type="text"
                              value={row.name}
                              onChange={(e) =>
                                setPdfDrafts((prev) =>
                                  prev.map((d) =>
                                    d.tempId === row.tempId ? { ...d, name: e.target.value } : d
                                  )
                                )
                              }
                              className="w-full text-xs font-medium bg-slate-50 border border-slate-200 rounded px-2 py-1"
                            />
                          </td>
                          <td className="py-2 px-3 min-w-[120px]">
                            <input
                              type="text"
                              value={row.ra}
                              placeholder="Auto"
                              onChange={(e) =>
                                setPdfDrafts((prev) =>
                                  prev.map((d) =>
                                    d.tempId === row.tempId ? { ...d, ra: e.target.value } : d
                                  )
                                )
                              }
                              className="w-full text-xs font-mono bg-slate-50 border border-slate-200 rounded px-2 py-1"
                            />
                          </td>
                          <td className="py-2 px-3 min-w-[190px]">
                            <select
                              value={row.targetClassId}
                              onChange={(e) =>
                                setPdfDrafts((prev) =>
                                  prev.map((d) =>
                                    d.tempId === row.tempId
                                      ? { ...d, targetClassId: e.target.value }
                                      : d
                                  )
                                )
                              }
                              className={`w-full text-xs font-medium border rounded px-2 py-1 ${
                                row.targetClassId
                                  ? 'bg-slate-50 border-slate-200 text-slate-800'
                                  : 'bg-amber-50 border-amber-300 text-amber-900'
                              }`}
                            >
                              <option value="">Selecionar turma...</option>
                              {classrooms.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.name} ({c.shift})
                                </option>
                              ))}
                            </select>
                            {(row.gradeHint || row.roomHint) && (
                              <span className="block text-[10px] text-slate-400 mt-0.5">
                                PDF: {row.gradeHint} {row.roomHint ? `Sala ${row.roomHint}` : ''}
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3 min-w-[125px]">
                            <input
                              type="date"
                              value={/^\d{4}-\d{2}-\d{2}$/.test(row.birthDate) ? row.birthDate : ''}
                              onChange={(e) =>
                                setPdfDrafts((prev) =>
                                  prev.map((d) =>
                                    d.tempId === row.tempId ? { ...d, birthDate: e.target.value } : d
                                  )
                                )
                              }
                              className="w-full text-xs bg-slate-50 border border-slate-200 rounded px-2 py-1"
                            />
                          </td>
                          <td className="py-2 px-3 min-w-[200px]">
                            <div className="space-y-1">
                              <input
                                type="text"
                                value={row.guardianName}
                                placeholder="Nome do responsável"
                                onChange={(e) =>
                                  setPdfDrafts((prev) =>
                                    prev.map((d) =>
                                      d.tempId === row.tempId
                                        ? { ...d, guardianName: e.target.value }
                                        : d
                                    )
                                  )
                                }
                                className="w-full text-xs bg-slate-50 border border-slate-200 rounded px-2 py-1"
                              />
                              <input
                                type="text"
                                value={row.guardianPhone}
                                placeholder="(11) 99999-9999"
                                onChange={(e) =>
                                  setPdfDrafts((prev) =>
                                    prev.map((d) =>
                                      d.tempId === row.tempId
                                        ? { ...d, guardianPhone: e.target.value }
                                        : d
                                    )
                                  )
                                }
                                className="w-full text-xs font-mono bg-slate-50 border border-slate-200 rounded px-2 py-1"
                              />
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setPdfDrafts([]);
                      setPdfFileName('');
                    }}
                    className="px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900"
                  >
                    Descartar Prévia
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmPdfImport}
                    disabled={saving}
                    className="px-5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 rounded-lg shadow-sm inline-flex items-center gap-1.5"
                  >
                    {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                    <span>
                      Confirmar Importação ({pdfDrafts.filter((d) => d.selected).length} aluno(s))
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* 2. Manual Student Registration Form */}
          <div
            ref={studentFormRef}
            className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm space-y-4"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <UserPlus className="w-5 h-5 text-slate-700" />
                <h3 className="text-base font-bold text-slate-900">
                  {editingStudentId ? 'Editar Cadastro de Estudante' : 'Cadastro Individual de Estudante'}
                </h3>
              </div>
            </div>

            {classrooms.length === 0 ? (
              <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <span>
                  Cadastre ao menos uma Série/Turma (A–H) antes de matricular alunos manualmente, ou anexe um PDF acima para detectar as turmas.
                </span>
                <button
                  type="button"
                  onClick={() => onSwitchMode('classes')}
                  className="px-3 py-1.5 bg-amber-900 text-white font-semibold rounded-lg shrink-0"
                >
                  Cadastrar Séries & Turmas
                </button>
              </div>
            ) : (
              <form onSubmit={handleSaveStudent} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Turma / Sala</label>
                    <select
                      value={effectiveStdClassId}
                      onChange={(e) => setStdClassId(e.target.value)}
                      className="w-full text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800"
                      required
                    >
                      {classrooms.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.grade} · {c.shift})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="lg:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1">Nome Completo do Estudante</label>
                    <input
                      type="text"
                      value={stdName}
                      onChange={(e) => setStdName(e.target.value)}
                      placeholder="Ex: Maria Eduarda Ferreira"
                      className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800"
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">RA / Matrícula (Opcional)</label>
                    <input
                      type="text"
                      value={stdRa}
                      onChange={(e) => setStdRa(e.target.value)}
                      placeholder="Gerado automaticamente se vazio"
                      className="w-full text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Data de Nascimento</label>
                    <input
                      type="date"
                      value={stdBirthDate}
                      onChange={(e) => setStdBirthDate(e.target.value)}
                      className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Responsável Legal</label>
                    <input
                      type="text"
                      value={stdGuardianName}
                      onChange={(e) => setStdGuardianName(e.target.value)}
                      placeholder="Nome da mãe, pai ou responsável"
                      className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Parentesco</label>
                    <select
                      value={stdGuardianRel}
                      onChange={(e) => setStdGuardianRel(e.target.value)}
                      className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800"
                    >
                      <option value="Mãe">Mãe</option>
                      <option value="Pai">Pai</option>
                      <option value="Avó/Avô">Avó/Avô</option>
                      <option value="Tio/Tia">Tio/Tia</option>
                      <option value="Responsável">Responsável Legal</option>
                      {stdGuardianRel &&
                        !['Mãe', 'Pai', 'Avó/Avô', 'Tio/Tia', 'Responsável'].includes(stdGuardianRel) && (
                          <option value={stdGuardianRel}>{stdGuardianRel}</option>
                        )}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Telefone / WhatsApp</label>
                    <input
                      type="tel"
                      value={stdGuardianPhone}
                      onChange={(e) => setStdGuardianPhone(e.target.value)}
                      placeholder="(11) 99999-9999"
                      className="w-full text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800"
                    />
                  </div>

                  <div className="lg:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1">Logradouro / Endereço</label>
                    <input
                      type="text"
                      value={stdStreet}
                      onChange={(e) => setStdStreet(e.target.value)}
                      placeholder="Rua, Avenida ou Travessa"
                      className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Bairro / Localidade</label>
                    <input
                      type="text"
                      value={stdNeighborhood}
                      onChange={(e) => setStdNeighborhood(e.target.value)}
                      placeholder="Ex: Jardim Primavera"
                      className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Observações (Opcional)</label>
                    <input
                      type="text"
                      value={stdNotes}
                      onChange={(e) => setStdNotes(e.target.value)}
                      placeholder="Transporte, bolsa família, etc."
                      className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                  {editingStudentId && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingStudentId(null);
                        setStdName('');
                        setStdRa('');
                        setStdBirthDate('');
                        setStdGuardianName('');
                        setStdGuardianPhone('');
                        setStdNeighborhood('');
                        setStdStreet('');
                        setStdNotes('');
                      }}
                      className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900"
                    >
                      Cancelar Edição
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 rounded-lg shadow-sm inline-flex items-center gap-1.5"
                  >
                    {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
                    <span>{editingStudentId ? 'Salvar Alterações' : 'Matricular Estudante'}</span>
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* 3. Enrolled Students Directory */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
            <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-slate-500" />
                <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                  Alunos Cadastrados ({filteredRosterStudents.length} de {students.length})
                </h4>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                  <input
                    type="text"
                    value={studentSearch}
                    onChange={(e) => setStudentSearch(e.target.value)}
                    placeholder="Buscar nome, RA ou responsável..."
                    className="text-xs bg-white border border-slate-200 rounded-lg pl-8 pr-3 py-1.5 w-56"
                  />
                </div>
                <select
                  value={studentListClassFilter}
                  onChange={(e) => setStudentListClassFilter(e.target.value)}
                  className="text-xs font-medium bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-800"
                >
                  <option value="all">Todas as Turmas</option>
                  {classrooms.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {filteredRosterStudents.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Nenhum estudante encontrado. Cadastre manualmente acima ou importe uma lista em PDF.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50/70 border-b border-slate-200 text-[11px] font-bold text-slate-600 uppercase">
                      <th className="py-2.5 px-4">Estudante</th>
                      <th className="py-2.5 px-4">RA</th>
                      <th className="py-2.5 px-4">Turma / Série</th>
                      <th className="py-2.5 px-4">Responsável / WhatsApp</th>
                      <th className="py-2.5 px-4 text-right">Freq.</th>
                      <th className="py-2.5 px-4 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredRosterStudents.map((s) => {
                      const cls = classMap.get(s.classId);
                      return (
                        <tr key={s.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-4 font-bold text-slate-900">{s.name}</td>
                          <td className="py-2.5 px-4 font-mono text-slate-600">{s.ra}</td>
                          <td className="py-2.5 px-4 text-slate-700">
                            {cls ? cls.name : s.grade}
                            <span className="block text-[10px] text-slate-400">{s.grade}</span>
                          </td>
                          <td className="py-2.5 px-4 text-slate-700">
                            {s.guardianName}
                            {s.guardianPhone && (
                              <span className="block text-[11px] font-mono text-slate-500">
                                {s.guardianPhone}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-800">
                            {s.attendanceRate}%
                          </td>
                          <td className="py-2.5 px-4 text-right whitespace-nowrap">
                            {confirmDeleteStudentId === s.id ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => handleDeleteStudent(s)}
                                  className="px-2.5 py-1 text-[11px] font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-md disabled:opacity-60"
                                >
                                  {saving ? 'Excluindo...' : 'Confirmar Exclusão'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteStudentId(null)}
                                  className="px-2 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900"
                                >
                                  Cancelar
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setConfirmDeleteStudentId(null);
                                    handleStartEditStudent(s);
                                  }}
                                  className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md"
                                  title="Editar aluno"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteStudentId(s.id)}
                                  className="p-1.5 text-rose-600 hover:text-rose-800 hover:bg-rose-50 rounded-md"
                                  title="Excluir aluno"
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
      )}
    </div>
  );
};
