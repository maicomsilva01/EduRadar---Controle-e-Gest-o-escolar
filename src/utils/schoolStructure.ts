import { AttendanceMode, Classroom, EducationStage, GradeLevel } from '../types';

export interface StageOptionMeta {
  id: EducationStage;
  label: string;
  shortLabel: string;
  description: string;
  defaultMode: AttendanceMode;
  grades: GradeLevel[];
}

export const STAGE_OPTIONS: StageOptionMeta[] = [
  {
    id: 'ef1',
    label: 'Ensino Fundamental I (1º ao 5º Ano)',
    shortLabel: 'Fund. I',
    description: 'Anos iniciais com chamada diária por professor regente.',
    defaultMode: 'daily',
    grades: ['1º Ano EF', '2º Ano EF', '3º Ano EF', '4º Ano EF', '5º Ano EF'],
  },
  {
    id: 'ef2',
    label: 'Ensino Fundamental II (6º ao 9º Ano)',
    shortLabel: 'Fund. II',
    description: 'Anos finais com possibilidade de múltiplas salas (A–H).',
    defaultMode: 'daily',
    grades: ['6º Ano EF', '7º Ano EF', '8º Ano EF', '9º Ano EF'],
  },
  {
    id: 'em',
    label: 'Ensino Médio (1ª à 3ª Série)',
    shortLabel: 'Ens. Médio',
    description: 'Etapa final com chamada diária ou por tempos/disciplinas.',
    defaultMode: 'period',
    grades: ['1ª Série EM', '2ª Série EM', '3ª Série EM'],
  },
];

export const ROOM_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const;

export const SHIFTS: Classroom['shift'][] = ['Matutino', 'Vespertino', 'Noturno', 'Integral'];

export const GRADE_ORDER: GradeLevel[] = [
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

export function formatClassroomName(
  grade: GradeLevel,
  room: string,
  shift: Classroom['shift']
): string {
  const baseGrade = grade.replace(/\s+EF$/, '');
  const roomPart = room ? ` ${room}` : ' - Turma Única';
  const shiftSuffix = shift === 'Noturno' || shift === 'Integral' ? ` (${shift})` : '';
  return `${baseGrade}${roomPart}${shiftSuffix}`;
}

export function buildDeterministicClassId(
  grade: GradeLevel,
  room: string,
  shift: Classroom['shift']
): string {
  const slug = `${grade}-${room || 'unica'}-${shift}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const cleaned = `cls-${slug}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned || 'cls';
}

export function getGradeSortIndex(grade: string): number {
  const idx = GRADE_ORDER.indexOf(grade as GradeLevel);
  return idx === -1 ? 999 : idx;
}

export function sortClassroomsByStructure(list: Classroom[]): Classroom[] {
  return [...list].sort((a, b) => {
    const gradeDiff = getGradeSortIndex(a.grade) - getGradeSortIndex(b.grade);
    if (gradeDiff !== 0) return gradeDiff;
    const roomA = (a.room || '').toUpperCase();
    const roomB = (b.room || '').toUpperCase();
    if (roomA !== roomB) {
      if (!roomA) return 1;
      if (!roomB) return -1;
      return roomA.localeCompare(roomB, 'pt-BR');
    }
    return a.name.localeCompare(b.name, 'pt-BR');
  });
}
