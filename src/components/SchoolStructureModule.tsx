import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  Edit3,
  GraduationCap,
  Layers,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  AttendanceMode,
  Classroom,
  EducationStage,
  GradeLevel,
  Student,
  UserSessionProfile,
} from '../types';
import { StorageService } from '../services/storageService';
import {
  SchoolRosterSyncService,
  inferStageFromGrade,
} from '../services/schoolRosterSyncService';
import { AuthRbacService } from '../services/authRbacService';
import {
  ROOM_LETTERS,
  SHIFTS,
  STAGE_OPTIONS,
  buildDeterministicClassId,
  formatClassroomName,
  sortClassroomsByStructure,
} from '../utils/schoolStructure';

interface SchoolStructureModuleProps {
  adminSession: UserSessionProfile;
  classrooms: Classroom[];
  students: Student[];
  onNotify?: (msg: string) => void;
  onNavigateToOperators?: () => void;
}

function shiftShortLabel(shift: Classroom['shift']): string {
  switch (shift) {
    case 'Matutino':
      return 'M';
    case 'Vespertino':
      return 'V';
    case 'Noturno':
      return 'N';
    case 'Integral':
      return 'I';
  }
}

export const SchoolStructureModule: React.FC<SchoolStructureModuleProps> = ({
  adminSession,
  classrooms,
  students,
  onNotify,
  onNavigateToOperators,
}) => {
  const schoolId = adminSession.schoolId;
  const isRosterCustomized = StorageService.isRosterCustomized();

  // Stage matrix filter
  const [stageFilter, setStageFilter] = useState<'all' | EducationStage>('all');
  const [directorySearch, setDirectorySearch] = useState<string>('');

  // Form builder state
  const [selectedStage, setSelectedStage] = useState<EducationStage>('ef1');
  const [selectedGrade, setSelectedGrade] = useState<GradeLevel>('1º Ano EF');
  const [selectedRooms, setSelectedRooms] = useState<string[]>(['A']);
  const [singleRoomMode, setSingleRoomMode] = useState<boolean>(false);
  const [selectedShift, setSelectedShift] = useState<Classroom['shift']>('Matutino');
  const [selectedMode, setSelectedMode] = useState<AttendanceMode>('daily');
  const [leadTeacher, setLeadTeacher] = useState<string>('');
  const [customClassName, setCustomClassName] = useState<string>('');
  const [editingClassId, setEditingClassId] = useState<string | null>(null);

  // Action states
  const [saving, setSaving] = useState<boolean>(false);
  const [confirmDeleteClassId, setConfirmDeleteClassId] = useState<string | null>(null);
  const [confirmClearDemo, setConfirmClearDemo] = useState<boolean>(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [localSuccess, setLocalSuccess] = useState<string | null>(null);

  const activeStageMeta = useMemo(
    () => STAGE_OPTIONS.find((s) => s.id === selectedStage) || STAGE_OPTIONS[0],
    [selectedStage]
  );

  // Compute stage-level KPIs (active grades, classroom count, student count)
  const stageStats = useMemo(() => {
    return STAGE_OPTIONS.map((stage) => {
      const stageClassrooms = classrooms.filter(
        (c) => (c.stage || inferStageFromGrade(c.grade)) === stage.id
      );
      const classIdsSet = new Set(stageClassrooms.map((c) => c.id));
      const activeGradesCount = new Set(stageClassrooms.map((c) => c.grade)).size;
      const studentsCount = students.filter((s) => classIdsSet.has(s.classId)).length;
      return {
        ...stage,
        classroomsCount: stageClassrooms.length,
        activeGradesCount,
        totalGradesInStage: stage.grades.length,
        studentsCount,
      };
    });
  }, [classrooms, students]);

  // Student counts per classroom
  const studentCountByClass = useMemo(() => {
    const map = new Map<string, number>();
    students.forEach((s) => {
      map.set(s.classId, (map.get(s.classId) || 0) + 1);
    });
    return map;
  }, [students]);

  const sortedClassrooms = useMemo(() => {
    const base = sortClassroomsByStructure(classrooms);
    return base.filter((c) => {
      const st = c.stage || inferStageFromGrade(c.grade);
      if (stageFilter !== 'all' && st !== stageFilter) return false;
      if (directorySearch.trim()) {
        const q = directorySearch.toLowerCase();
        return (
          c.name.toLowerCase().includes(q) ||
          c.grade.toLowerCase().includes(q) ||
          (c.room || '').toLowerCase().includes(q) ||
          c.shift.toLowerCase().includes(q) ||
          c.leadTeacher.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [classrooms, stageFilter, directorySearch]);

  const isSinglePreviewTarget = singleRoomMode || selectedRooms.length === 1;

  const previewClassrooms = useMemo(() => {
    const rooms = singleRoomMode ? [''] : selectedRooms;
    return rooms.map((room) => {
      const defaultName = formatClassroomName(selectedGrade, room, selectedShift);
      const name =
        isSinglePreviewTarget && customClassName.trim()
          ? customClassName.trim()
          : defaultName;
      const id = buildDeterministicClassId(selectedGrade, room, selectedShift);
      const alreadyExists = classrooms.some(
        (c) =>
          (c.id === id ||
            (c.grade === selectedGrade &&
              (c.room || '') === room &&
              c.shift === selectedShift)) &&
          c.id !== editingClassId
      );
      return { id, name, room, alreadyExists };
    });
  }, [
    selectedGrade,
    selectedRooms,
    singleRoomMode,
    selectedShift,
    customClassName,
    isSinglePreviewTarget,
    classrooms,
    editingClassId,
  ]);

  const notifyFeedback = (type: 'success' | 'error', msg: string) => {
    if (type === 'error') {
      setLocalError(msg);
      setLocalSuccess(null);
    } else {
      setLocalError(null);
      setLocalSuccess(msg);
      if (onNotify) onNotify(msg);
    }
  };

  const handleStageSelect = (stageId: EducationStage) => {
    setSelectedStage(stageId);
    const meta = STAGE_OPTIONS.find((s) => s.id === stageId);
    if (meta) {
      setSelectedGrade(meta.grades[0]);
      setSelectedMode(meta.defaultMode);
    }
    setCustomClassName('');
  };

  const handlePickSlotFromMatrix = (
    stageId: EducationStage,
    grade: GradeLevel,
    roomLetter: string
  ) => {
    const existing = classrooms.find(
      (c) => c.grade === grade && (c.room || '').toUpperCase() === roomLetter
    );
    if (existing) {
      handleStartEdit(existing);
      return;
    }

    const meta = STAGE_OPTIONS.find((s) => s.id === stageId);
    setEditingClassId(null);
    setSelectedStage(stageId);
    setSelectedGrade(grade);
    setSingleRoomMode(false);
    setSelectedRooms([roomLetter]);
    if (meta) setSelectedMode(meta.defaultMode);
    setCustomClassName('');
    setLocalError(null);
  };

  const handleStartEdit = (c: Classroom) => {
    const stage = c.stage || inferStageFromGrade(c.grade);
    setEditingClassId(c.id);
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
    setSelectedMode(c.mode);
    setLeadTeacher(c.leadTeacher === 'A definir' ? '' : c.leadTeacher);
    setCustomClassName(c.name);
    setLocalError(null);
  };

  const handleCancelEdit = () => {
    setEditingClassId(null);
    setLeadTeacher('');
    setCustomClassName('');
    setSingleRoomMode(false);
    setSelectedRooms(['A']);
  };

  const toggleRoomLetter = (letter: string) => {
    setSingleRoomMode(false);
    if (editingClassId) {
      setSelectedRooms([letter]);
      return;
    }
    setSelectedRooms((prev) =>
      prev.includes(letter) ? prev.filter((r) => r !== letter) : [...prev, letter].sort()
    );
  };

  const handleSubmitClassrooms = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    if (editingClassId) {
      const existing = classrooms.find((c) => c.id === editingClassId);
      if (!existing) return;
      const room = singleRoomMode ? '' : selectedRooms[0] || '';
      const resolvedName =
        customClassName.trim() || formatClassroomName(selectedGrade, room, selectedShift);

      if (resolvedName.length < 2) {
        notifyFeedback('error', 'O nome da turma precisa ter ao menos 2 caracteres.');
        return;
      }

      const updated: Classroom = {
        ...existing,
        grade: selectedGrade,
        stage: selectedStage,
        room,
        name: resolvedName.slice(0, 120),
        shift: selectedShift,
        mode: selectedMode,
        leadTeacher: (leadTeacher.trim() || existing.leadTeacher || 'A definir').slice(0, 120),
      };

      setSaving(true);
      try {
        const { savedClassrooms } = StorageService.upsertClassrooms([updated]);
        if (schoolId && schoolId !== 'legacy-lock') {
          await SchoolRosterSyncService.saveClassrooms(schoolId, savedClassrooms);
        }
        await AuthRbacService.logSchoolRosterUpdated(
          adminSession,
          updated.id,
          `Turma "${updated.name}" (${updated.grade}, ${updated.shift}) atualizada na estrutura escolar.`
        );
        handleCancelEdit();
        notifyFeedback('success', `Turma "${updated.name}" atualizada e sincronizada.`);
      } catch (err) {
        notifyFeedback(
          'error',
          `Erro ao atualizar turma: ${err instanceof Error ? err.message : 'Tente novamente.'}`
        );
      } finally {
        setSaving(false);
      }
      return;
    }

    const toCreate = previewClassrooms.filter((p) => !p.alreadyExists);
    if (toCreate.length === 0) {
      notifyFeedback(
        'error',
        'Selecione ao menos uma sala (A–H ou Turma Única) que ainda não esteja cadastrada para esta série e turno.'
      );
      return;
    }

    const newClassrooms: Classroom[] = toCreate.map((item) => ({
      id: item.id,
      name: item.name.slice(0, 120),
      grade: selectedGrade,
      stage: selectedStage,
      room: item.room,
      shift: selectedShift,
      totalStudents: 0,
      currentAttendanceRate: 100,
      leadTeacher: (leadTeacher.trim() || 'A definir').slice(0, 120),
      mode: selectedMode,
    }));

    setSaving(true);
    try {
      const { savedClassrooms } = StorageService.upsertClassrooms(newClassrooms);
      if (schoolId && schoolId !== 'legacy-lock') {
        await SchoolRosterSyncService.saveClassrooms(schoolId, savedClassrooms);
      }
      await AuthRbacService.logSchoolRosterUpdated(
        adminSession,
        newClassrooms[0].id,
        `${newClassrooms.length} turma(s) cadastrada(s) manualmente em ${selectedGrade}: ${newClassrooms
          .map((c) => c.name)
          .join(', ')}.`
      );
      setLeadTeacher('');
      setCustomClassName('');
      notifyFeedback(
        'success',
        `${newClassrooms.length} turma(s) estruturada(s) com sucesso (${newClassrooms
          .map((c) => c.name)
          .join(', ')}). Disponível imediatamente para todos os módulos e operadores.`
      );
    } catch (err) {
      notifyFeedback(
        'error',
        `Erro ao salvar turmas no Firestore: ${err instanceof Error ? err.message : 'Tente novamente.'}`
      );
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDeleteClassroom = async (c: Classroom) => {
    setSaving(true);
    try {
      const { removedStudentIds } = StorageService.deleteClassroom(c.id, true);
      if (schoolId && schoolId !== 'legacy-lock') {
        await SchoolRosterSyncService.deleteClassroom(schoolId, c.id, removedStudentIds);
      }
      await AuthRbacService.logSchoolRosterUpdated(
        adminSession,
        c.id,
        `Turma "${c.name}" (${c.grade}) removida da estrutura escolar (${removedStudentIds.length} vínculo(s) de aluno removidos).`
      );
      if (editingClassId === c.id) handleCancelEdit();
      setConfirmDeleteClassId(null);
      notifyFeedback('success', `Turma "${c.name}" removida da estrutura da escola.`);
    } catch (err) {
      notifyFeedback(
        'error',
        `Erro ao excluir turma: ${err instanceof Error ? err.message : 'Tente novamente.'}`
      );
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmClearDemo = async () => {
    setSaving(true);
    try {
      StorageService.clearDemoRoster();
      if (schoolId && schoolId !== 'legacy-lock') {
        await SchoolRosterSyncService.clearRemoteRoster(schoolId);
      }
      await AuthRbacService.logSchoolRosterUpdated(
        adminSession,
        'clear-demo',
        'Dados de demonstração limpos para estruturação real de Séries e Turmas (A–H).'
      );
      setConfirmClearDemo(false);
      handleCancelEdit();
      notifyFeedback(
        'success',
        'Base demonstrativa limpa! Estruture abaixo as Séries e Turmas (A–H) reais desta escola.'
      );
    } catch (err) {
      notifyFeedback(
        'error',
        `Erro ao limpar base demo: ${err instanceof Error ? err.message : 'Tente novamente.'}`
      );
    } finally {
      setSaving(false);
    }
  };

  const visibleStageGroups = useMemo(() => {
    return stageFilter === 'all'
      ? STAGE_OPTIONS
      : STAGE_OPTIONS.filter((s) => s.id === stageFilter);
  }, [stageFilter]);

  return (
    <div className="space-y-6">
      {/* Feedback Banners */}
      {localError && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-3.5 flex items-center justify-between gap-3 text-rose-900 text-xs">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span className="font-medium">{localError}</span>
          </div>
          <button
            type="button"
            onClick={() => setLocalError(null)}
            className="text-rose-700 hover:text-rose-900 p-1"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {localSuccess && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 flex items-center justify-between gap-3 text-emerald-900 text-xs">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span className="font-medium">{localSuccess}</span>
          </div>
          <button
            type="button"
            onClick={() => setLocalSuccess(null)}
            className="text-emerald-700 hover:text-emerald-900 p-1"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Stage Overview Cards (EF I / EF II / EM) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {stageStats.map((stage) => {
          const isFiltered = stageFilter === stage.id;
          return (
            <button
              key={stage.id}
              type="button"
              onClick={() => setStageFilter(isFiltered ? 'all' : stage.id)}
              className={`text-left rounded-xl border p-4 transition-all shadow-2xs ${
                isFiltered
                  ? 'bg-slate-900 text-white border-slate-900 ring-2 ring-emerald-500/40'
                  : 'bg-white text-slate-900 border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`text-xs font-bold uppercase tracking-wider ${
                    isFiltered ? 'text-emerald-300' : 'text-emerald-700'
                  }`}
                >
                  {stage.shortLabel}
                </span>
                <span
                  className={`text-[11px] font-mono font-semibold px-2 py-0.5 rounded-md ${
                    isFiltered
                      ? 'bg-slate-800 text-slate-200'
                      : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  {stage.activeGradesCount}/{stage.totalGradesInStage} séries
                </span>
              </div>

              <h3 className="text-sm font-bold mt-1.5">{stage.label}</h3>
              <p
                className={`text-[11px] mt-1 ${
                  isFiltered ? 'text-slate-300' : 'text-slate-500'
                }`}
              >
                {stage.description}
              </p>

              <div
                className={`grid grid-cols-2 gap-3 mt-3 pt-3 border-t ${
                  isFiltered ? 'border-slate-800' : 'border-slate-100'
                }`}
              >
                <div>
                  <span
                    className={`text-[11px] block ${
                      isFiltered ? 'text-slate-400' : 'text-slate-500'
                    }`}
                  >
                    Turmas (A–H)
                  </span>
                  <span className="text-lg font-bold font-mono tabular-nums">
                    {stage.classroomsCount}
                  </span>
                </div>
                <div>
                  <span
                    className={`text-[11px] block ${
                      isFiltered ? 'text-slate-400' : 'text-slate-500'
                    }`}
                  >
                    Alunos Matriculados
                  </span>
                  <span className="text-lg font-bold font-mono tabular-nums">
                    {stage.studentsCount}
                  </span>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Main Split: Manual Builder + Visual Grade & Room Matrix */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN: Manual Series & Rooms (A-H) Form */}
        <form
          onSubmit={handleSubmitClassrooms}
          className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-4"
        >
          <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
            <div>
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-emerald-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  {editingClassId
                    ? 'Editar Turma Estruturada'
                    : 'Cadastro Manual de Séries & Turmas (A–H)'}
                </h3>
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                {editingClassId
                  ? 'Ajuste série, letra da sala, turno ou professor regente.'
                  : 'Escolha a etapa e a série e marque uma ou várias salas paralelas (A–H) para criar em lote.'}
              </p>
            </div>
            {editingClassId && (
              <button
                type="button"
                onClick={handleCancelEdit}
                className="text-xs font-medium text-slate-500 hover:text-slate-900 inline-flex items-center gap-1"
              >
                <X className="w-3.5 h-3.5" />
                <span>Cancelar</span>
              </button>
            )}
          </div>

          {/* 1. Education Stage */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-700 block">
              1. Etapa de Ensino
            </label>
            <div className="grid grid-cols-3 gap-2">
              {STAGE_OPTIONS.map((stage) => {
                const active = selectedStage === stage.id;
                return (
                  <button
                    key={stage.id}
                    type="button"
                    onClick={() => handleStageSelect(stage.id)}
                    className={`px-2.5 py-2 rounded-lg border text-xs font-semibold transition-colors text-center ${
                      active
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {stage.shortLabel}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Grade / Série */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-700 block">
              2. Série / Ano ({activeStageMeta.shortLabel})
            </label>
            <div className="flex flex-wrap gap-1.5">
              {activeStageMeta.grades.map((grade) => {
                const active = selectedGrade === grade;
                return (
                  <button
                    key={grade}
                    type="button"
                    onClick={() => {
                      setSelectedGrade(grade);
                      if (!editingClassId) setCustomClassName('');
                    }}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                      active
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {grade}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3. Rooms A-H Manual Selection */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-slate-700">
                3. Salas Paralelas (A–H)
              </label>
              <div className="flex items-center gap-2">
                {!editingClassId && (
                  <button
                    type="button"
                    onClick={() => {
                      setSingleRoomMode(false);
                      setSelectedRooms(['A', 'B', 'C', 'D']);
                    }}
                    className="text-[11px] font-semibold text-emerald-700 hover:underline"
                  >
                    Selecionar A–D
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setSingleRoomMode((prev) => !prev);
                    setSelectedRooms([]);
                  }}
                  className={`px-2 py-0.5 rounded text-[11px] font-semibold border transition-colors ${
                    singleRoomMode
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  Turma Única
                </button>
              </div>
            </div>

            <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
              {ROOM_LETTERS.map((letter) => {
                const active = !singleRoomMode && selectedRooms.includes(letter);
                const existsForGradeAndShift = classrooms.some(
                  (c) =>
                    c.grade === selectedGrade &&
                    (c.room || '').toUpperCase() === letter &&
                    c.shift === selectedShift &&
                    c.id !== editingClassId
                );

                return (
                  <button
                    key={letter}
                    type="button"
                    onClick={() => toggleRoomLetter(letter)}
                    title={
                      existsForGradeAndShift
                        ? `Sala ${letter} já cadastrada para ${selectedGrade} (${selectedShift})`
                        : `Selecionar Sala ${letter}`
                    }
                    className={`py-2 rounded-lg border text-xs font-bold font-mono transition-colors relative ${
                      active
                        ? 'bg-slate-900 text-white border-slate-900'
                        : existsForGradeAndShift
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {letter}
                    {existsForGradeAndShift && !active && (
                      <span className="block text-[9px] font-sans font-semibold text-emerald-700">
                        Ativa
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 4. Shift & Attendance Mode */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">
                4. Turno
              </label>
              <select
                value={selectedShift}
                onChange={(e) => setSelectedShift(e.target.value as Classroom['shift'])}
                className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              >
                {SHIFTS.map((shift) => (
                  <option key={shift} value={shift}>
                    {shift}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">
                5. Modalidade da Chamada
              </label>
              <select
                value={selectedMode}
                onChange={(e) => setSelectedMode(e.target.value as AttendanceMode)}
                className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              >
                <option value="daily">Chamada Diária (1/dia)</option>
                <option value="period">Por Tempos / Disciplinas</option>
              </select>
            </div>
          </div>

          {/* 6. Lead Teacher & Optional Custom Name */}
          <div className="grid grid-cols-1 gap-3">
            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">
                Professor Regente / Coordenador (opcional)
              </label>
              <input
                type="text"
                value={leadTeacher}
                onChange={(e) => setLeadTeacher(e.target.value)}
                placeholder="Ex: Prof. Carlos Alberto"
                className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            {isSinglePreviewTarget && (
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Nome de Exibição da Turma (opcional)
                </label>
                <input
                  type="text"
                  value={customClassName}
                  onChange={(e) => setCustomClassName(e.target.value)}
                  placeholder={formatClassroomName(
                    selectedGrade,
                    singleRoomMode ? '' : selectedRooms[0] || 'A',
                    selectedShift
                  )}
                  className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            )}
          </div>

          {/* Preview */}
          {!editingClassId && previewClassrooms.length > 0 && (
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
              <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wider block">
                Pré-visualização do Cadastro
              </span>
              <div className="flex flex-wrap gap-1.5">
                {previewClassrooms.map((item) => (
                  <span
                    key={item.id}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold border ${
                      item.alreadyExists
                        ? 'bg-amber-50 text-amber-800 border-amber-200 line-through'
                        : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    }`}
                  >
                    {item.alreadyExists ? (
                      <span>{item.name} (já existe)</span>
                    ) : (
                      <>
                        <Check className="w-3 h-3" />
                        <span>{item.name}</span>
                      </>
                    )}
                  </span>
                ))}
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={saving}
            className="w-full py-2.5 px-4 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors inline-flex items-center justify-center gap-2 disabled:opacity-60 shadow-2xs"
          >
            {saving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : editingClassId ? (
              <Check className="w-4 h-4" />
            ) : (
              <Plus className="w-4 h-4" />
            )}
            <span>
              {editingClassId
                ? 'Salvar Alterações na Turma'
                : 'Cadastrar Turma(s) na Estrutura da Escola'}
            </span>
          </button>
        </form>

        {/* RIGHT COLUMN: Visual Grade & Room Matrix + Actions */}
        <div className="xl:col-span-7 space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <div>
                <div className="flex items-center gap-2">
                  <GraduationCap className="w-4 h-4 text-emerald-600" />
                  <h3 className="text-sm font-bold text-slate-900">
                    Mapa de Séries & Salas Cadastradas (A–H)
                  </h3>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Clique em uma letra disponível (+ A–H) para preencher o cadastro ao lado, ou clique em uma sala ativa para editar.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {stageFilter !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setStageFilter('all')}
                    className="px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                  >
                    Mostrar Todas Etapas
                  </button>
                )}

                {onNavigateToOperators && (
                  <button
                    type="button"
                    onClick={onNavigateToOperators}
                    className="px-3 py-1.5 text-[11px] font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg inline-flex items-center gap-1.5"
                  >
                    <Users className="w-3.5 h-3.5" />
                    <span>Vincular a Operadores</span>
                  </button>
                )}
              </div>
            </div>

            {/* Matrix grouped by Stage */}
            <div className="space-y-5">
              {visibleStageGroups.map((stage) => (
                <div key={stage.id} className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                      <BookOpen className="w-3.5 h-3.5 text-emerald-600" />
                      <span>{stage.label}</span>
                    </h4>
                  </div>

                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                    {stage.grades.map((grade) => {
                      const gradeClasses = classrooms.filter((c) => c.grade === grade);
                      const unicaClasses = gradeClasses.filter((c) => !c.room);

                      return (
                        <div
                          key={grade}
                          className="p-3 bg-white hover:bg-slate-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                        >
                          <div className="min-w-[130px]">
                            <span className="text-xs font-bold text-slate-900 block">
                              {grade}
                            </span>
                            <span className="text-[11px] text-slate-500">
                              {gradeClasses.length === 0
                                ? 'Nenhuma turma'
                                : `${gradeClasses.length} turma(s)`}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 flex-1">
                            {ROOM_LETTERS.map((letter) => {
                              const matched = gradeClasses.filter(
                                (c) => (c.room || '').toUpperCase() === letter
                              );

                              if (matched.length === 0) {
                                return (
                                  <button
                                    key={letter}
                                    type="button"
                                    onClick={() =>
                                      handlePickSlotFromMatrix(stage.id, grade, letter)
                                    }
                                    title={`Adicionar ${grade} - Sala ${letter}`}
                                    className="px-2 py-1 rounded-md border border-dashed border-slate-300 text-[11px] font-mono font-medium text-slate-400 hover:text-emerald-700 hover:border-emerald-400 hover:bg-emerald-50/50 transition-colors"
                                  >
                                    +{letter}
                                  </button>
                                );
                              }

                              return matched.map((cls) => {
                                const count = studentCountByClass.get(cls.id) || 0;
                                return (
                                  <button
                                    key={cls.id}
                                    type="button"
                                    onClick={() => handleStartEdit(cls)}
                                    title={`${cls.name} · ${cls.shift} · ${count} aluno(s) · Clique para editar`}
                                    className={`px-2.5 py-1 rounded-md text-[11px] font-mono font-bold border transition-colors inline-flex items-center gap-1 ${
                                      editingClassId === cls.id
                                        ? 'bg-emerald-600 text-white border-emerald-600'
                                        : 'bg-slate-900 text-white border-slate-900 hover:bg-slate-800'
                                    }`}
                                  >
                                    <span>{letter}</span>
                                    <span className="text-[10px] font-sans font-normal text-slate-300">
                                      {shiftShortLabel(cls.shift)}·{count}
                                    </span>
                                  </button>
                                );
                              });
                            })}

                            {unicaClasses.map((cls) => {
                              const count = studentCountByClass.get(cls.id) || 0;
                              return (
                                <button
                                  key={cls.id}
                                  type="button"
                                  onClick={() => handleStartEdit(cls)}
                                  className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-emerald-700 text-white hover:bg-emerald-800 inline-flex items-center gap-1"
                                >
                                  <span>Única</span>
                                  <span className="text-[10px] text-emerald-100">
                                    {shiftShortLabel(cls.shift)}·{count}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Demo Reset Helper Banner */}
          {!isRosterCustomized && classrooms.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 text-xs text-amber-950">
                <Sparkles className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold block">
                    Ambiente com turmas de demonstração carregadas
                  </span>
                  <span className="text-[11px] text-amber-800">
                    Ao iniciar a implantação real desta escola, limpe os dados de exemplo para manter apenas as séries e salas (A–H) cadastradas por você.
                  </span>
                </div>
              </div>

              {confirmClearDemo ? (
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleConfirmClearDemo}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg disabled:opacity-50"
                  >
                    Confirmar Limpeza
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearDemo(false)}
                    className="px-2.5 py-1.5 text-xs font-medium text-amber-900 hover:text-amber-950"
                  >
                    Cancelar
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClearDemo(true)}
                  className="px-3 py-2 text-xs font-semibold text-amber-900 bg-white hover:bg-amber-100 border border-amber-300 rounded-lg shrink-0"
                >
                  Limpar Dados Demo
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Directory Table of Registered Classrooms */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
        <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Diretório de Turmas Estruturadas ({sortedClassrooms.length})
            </h3>
            <p className="text-[11px] text-slate-500">
              Todas as turmas abaixo alimentam automaticamente Chamada Rápida, Vínculo de Operadores, Semáforo LDB e Relatórios.
            </p>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={directorySearch}
              onChange={(e) => setDirectorySearch(e.target.value)}
              placeholder="Filtrar turma, série ou professor..."
              className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg pl-8 pr-3 py-1.5 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>
        </div>

        {sortedClassrooms.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            Nenhuma turma cadastrada para este filtro. Use o formulário acima para estruturar suas séries e salas (A–H).
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 text-[11px] font-bold text-slate-600 uppercase tracking-wider border-b border-slate-200">
                  <th className="py-3 px-4">Turma</th>
                  <th className="py-3 px-4">Etapa / Série</th>
                  <th className="py-3 px-4">Sala & Turno</th>
                  <th className="py-3 px-4">Chamada & Regente</th>
                  <th className="py-3 px-4">Alunos</th>
                  <th className="py-3 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {sortedClassrooms.map((c) => {
                  const stageId = c.stage || inferStageFromGrade(c.grade);
                  const stageMeta = STAGE_OPTIONS.find((s) => s.id === stageId);
                  const enrolled = studentCountByClass.get(c.id) || 0;

                  return (
                    <tr key={c.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4 font-bold text-slate-900">{c.name}</td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-800">{c.grade}</div>
                        <div className="text-[11px] text-slate-500">
                          {stageMeta?.shortLabel || 'Educação Básica'}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <span className="font-mono font-semibold text-slate-800 bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded mr-1.5">
                          {c.room ? `Sala ${c.room}` : 'Única'}
                        </span>
                        <span className="text-slate-600">{c.shift}</span>
                      </td>
                      <td className="py-3 px-4">
                        <div className="text-slate-800 font-medium">
                          {c.mode === 'period' ? 'Por Tempos/Disciplinas' : 'Chamada Diária'}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate max-w-[200px]">
                          {c.leadTeacher || 'A definir'}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums font-semibold text-slate-800">
                        {enrolled}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {confirmDeleteClassId === c.id ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => handleConfirmDeleteClassroom(c)}
                              className="px-2.5 py-1 text-[11px] font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-md"
                            >
                              {enrolled > 0
                                ? `Excluir (+${enrolled} aluno${enrolled > 1 ? 's' : ''})`
                                : 'Confirmar'}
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
                              onClick={() => handleStartEdit(c)}
                              title="Editar turma"
                              className="p-1.5 text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteClassId(c.id)}
                              title="Excluir turma"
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
  );
};
