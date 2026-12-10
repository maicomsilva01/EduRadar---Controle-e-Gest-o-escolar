import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  onSnapshot,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { auth, db } from '../firebase';
import {
  AttendanceSessionDoc,
  AttendanceSessionRecordEntry,
  AttendanceStatus,
  BackupCsvDataset,
  BuscaRecurringExecutionLog,
  BuscaRecurringTask,
  Classroom,
  CloudSyncIntervalMinutes,
  EducationStage,
  GradeLevel,
  SchoolAttendancePolicy,
  SchoolCalendarConfig,
  SchoolCalendarRemindersConfig,
  SchoolCloudSyncPolicy,
  SchoolRemunerationTemplatesConfig,
  SchoolReportBranding,
  SchoolWhatsAppChannelConfig,
  Student,
} from '../types';

const classroomCreatedAtCache = new Map<string, Timestamp>();
const studentCreatedAtCache = new Map<string, Timestamp>();
const buscaTaskCreatedAtCache = new Map<string, Timestamp>();
const attendanceSessionCreatedAtCache = new Map<string, Timestamp>();

export function inferStageFromGrade(grade: string): EducationStage {
  const g = (grade || '').toUpperCase();
  if (g.includes('EM') || g.includes('MÉDIO') || g.includes('MEDIO') || g.includes('SÉRIE') || g.includes('SERIE')) {
    return 'em';
  }
  if (/^[1-5]º/.test(g.trim()) || g.includes('1º ANO') || g.includes('2º ANO') || g.includes('3º ANO') || g.includes('4º ANO') || g.includes('5º ANO')) {
    return 'ef1';
  }
  return 'ef2';
}

export function sanitizeSchoolId(raw: string): string {
  const cleaned = (raw || '').replace(/[^a-zA-Z0-9_-]/g, '_');
  return cleaned ? cleaned.slice(0, 128) : 'school';
}

export function sanitizeFirestoreId(raw: string, prefix = 'id'): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  if (!cleaned) return `${prefix}-${Date.now()}`;
  return cleaned.slice(0, 60);
}

function clamp(num: number, min: number, max: number): number {
  if (!Number.isFinite(num)) return min;
  return Math.min(max, Math.max(min, num));
}

function buildClassroomPayload(
  schoolId: string,
  c: Classroom,
  existingCreatedAt?: Timestamp
): Record<string, unknown> {
  const cleanName = (c.name || '').trim().slice(0, 120);
  const cleanGrade = (c.grade || '').trim().slice(0, 40);
  return {
    id: sanitizeFirestoreId(c.id, 'class'),
    schoolId,
    name: cleanName.length >= 2 ? cleanName : 'Turma Escolar',
    grade: cleanGrade.length >= 2 ? cleanGrade : '6º Ano EF',
    stage: c.stage || inferStageFromGrade(c.grade),
    room: (c.room || '').trim().slice(0, 8),
    shift: (['Matutino', 'Vespertino', 'Noturno', 'Integral'].includes(c.shift)
      ? c.shift
      : 'Matutino'),
    totalStudents: Math.round(clamp(c.totalStudents ?? 0, 0, 5000)),
    currentAttendanceRate: Number(clamp(c.currentAttendanceRate ?? 100, 0, 100).toFixed(1)),
    leadTeacher: (c.leadTeacher || 'A definir').trim().slice(0, 120),
    mode: c.mode === 'period' ? 'period' : 'daily',
    createdAt: existingCreatedAt || serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function buildStudentPayload(
  schoolId: string,
  s: Student,
  existingCreatedAt?: Timestamp
): Record<string, unknown> {
  const cleanName = (s.name || '').trim().slice(0, 140);
  const cleanRa = (s.ra || '').trim().slice(0, 40);
  const cleanGrade = (s.grade || '').trim().slice(0, 40);
  const payload: Record<string, unknown> = {
    id: sanitizeFirestoreId(s.id, 'std'),
    schoolId,
    name: cleanName.length >= 2 ? cleanName : 'Estudante',
    ra: cleanRa.length >= 1 ? cleanRa : `RA-${Date.now()}`,
    classId: sanitizeFirestoreId(s.classId, 'class'),
    grade: cleanGrade.length >= 2 ? cleanGrade : '6º Ano EF',
    birthDate: (s.birthDate || '').trim().slice(0, 20),
    guardianName: (s.guardianName || '').trim().slice(0, 120),
    guardianRelationship: (s.guardianRelationship || 'Responsável').trim().slice(0, 40),
    guardianPhone: (s.guardianPhone || '').trim().slice(0, 32),
    address: {
      street: s.address?.street || '',
      number: s.address?.number || '',
      neighborhood: s.address?.neighborhood || '',
      city: s.address?.city || '',
      zipCode: s.address?.zipCode || '',
      lat: Number.isFinite(s.address?.lat) ? s.address.lat : -23.683,
      lng: Number.isFinite(s.address?.lng) ? s.address.lng : -46.689,
      referencePoint: s.address?.referencePoint || '',
    },
    academicAverage: Number(clamp(s.academicAverage ?? 7, 0, 10).toFixed(1)),
    consecutiveAbsences: Math.round(clamp(s.consecutiveAbsences ?? 0, 0, 400)),
    monthlyAbsences: Math.round(clamp(s.monthlyAbsences ?? 0, 0, 400)),
    totalAbsences: Math.round(clamp(s.totalAbsences ?? 0, 0, 400)),
    totalDays: Math.round(clamp(s.totalDays ?? 20, 0, 400)),
    attendanceRate: Number(clamp(s.attendanceRate ?? 100, 0, 100).toFixed(1)),
    alertLevel: (['green', 'yellow', 'orange', 'red'].includes(s.alertLevel)
      ? s.alertLevel
      : 'green'),
    dropoutProbability: Math.round(clamp(s.dropoutProbability ?? 8, 0, 100)),
    ageDistortion: Boolean(s.ageDistortion),
    createdAt: existingCreatedAt || serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (s.guardianSecondaryPhone !== undefined) {
    payload.guardianSecondaryPhone = String(s.guardianSecondaryPhone).slice(0, 32);
  }
  if (s.guardianSecondaryName !== undefined) {
    payload.guardianSecondaryName = String(s.guardianSecondaryName).slice(0, 120);
  }
  if (s.whatsappOptIn !== undefined) {
    payload.whatsappOptIn = Boolean(s.whatsappOptIn);
  }
  if (
    s.preferredNotificationChannel === 'whatsapp' ||
    s.preferredNotificationChannel === 'sms' ||
    s.preferredNotificationChannel === 'whatsapp_and_sms'
  ) {
    payload.preferredNotificationChannel = s.preferredNotificationChannel;
  }
  if (s.notes !== undefined) {
    payload.notes = String(s.notes).slice(0, 400);
  }

  return payload;
}

function canWriteToSchool(): boolean {
  return Boolean(auth.currentUser && auth.currentUser.emailVerified);
}

function assertCanWriteToSchool(): void {
  if (!auth.currentUser) {
    throw new Error('Sessão Firebase expirada. Faça login novamente para salvar alterações.');
  }
  if (!auth.currentUser.emailVerified) {
    throw new Error('Conta com e-mail não verificado não tem permissão de gravação.');
  }
}

async function markSchoolRosterCustomized(schoolId: string): Promise<void> {
  if (!canWriteToSchool() || !auth.currentUser?.email) return;
  const cleanSchoolId = sanitizeSchoolId(schoolId);
  const metaRef = doc(db, 'schools', cleanSchoolId, 'settings', 'rosterMeta');
  await setDoc(metaRef, {
    schoolId: cleanSchoolId,
    customized: true,
    updatedByUid: auth.currentUser.uid,
    updatedByEmail: auth.currentUser.email.toLowerCase(),
    updatedAt: serverTimestamp(),
  });
}

export const SchoolRosterSyncService = {
  clearSessionCaches(): void {
    classroomCreatedAtCache.clear();
    studentCreatedAtCache.clear();
    buscaTaskCreatedAtCache.clear();
    attendanceSessionCreatedAtCache.clear();
  },

  subscribeSchoolRoster(
    schoolId: string,
    onUpdate: (data: {
      classrooms: Classroom[];
      students: Student[];
      customized: boolean;
    }) => void,
    onError?: (err: unknown) => void
  ): () => void {
    if (!schoolId || schoolId === 'legacy-lock') {
      return () => {};
    }

    let latestClassrooms: Classroom[] = [];
    let latestStudents: Student[] = [];
    let customized = false;
    let classroomsReady = false;
    let studentsReady = false;
    let metaReady = false;

    const emitIfReady = () => {
      if (classroomsReady && studentsReady && metaReady) {
        onUpdate({
          classrooms: latestClassrooms,
          students: latestStudents,
          customized,
        });
      }
    };

    const metaRef = doc(db, 'schools', schoolId, 'settings', 'rosterMeta');
    const unsubMeta = onSnapshot(
      metaRef,
      (snap) => {
        customized = snap.exists() && Boolean(snap.data()?.customized);
        metaReady = true;
        emitIfReady();
      },
      (err) => {
        metaReady = true;
        if (onError) onError(err);
      }
    );

    const classesCol = collection(db, 'schools', schoolId, 'classrooms');
    const unsubClasses = onSnapshot(
      classesCol,
      (snap) => {
        const list: Classroom[] = [];
        snap.docs.forEach((d) => {
          const data = d.data();
          if (data.createdAt instanceof Timestamp) {
            classroomCreatedAtCache.set(`${schoolId}:${d.id}`, data.createdAt);
          }
          list.push({
            id: String(data.id || d.id),
            name: String(data.name || ''),
            grade: String(data.grade || '6º Ano EF') as GradeLevel,
            stage: (data.stage as EducationStage) || inferStageFromGrade(String(data.grade || '')),
            room: String(data.room || ''),
            shift: (data.shift as Classroom['shift']) || 'Matutino',
            totalStudents: Number(data.totalStudents ?? 0),
            currentAttendanceRate: Number(data.currentAttendanceRate ?? 100),
            leadTeacher: String(data.leadTeacher || ''),
            mode: data.mode === 'period' ? 'period' : 'daily',
          });
        });
        list.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
        latestClassrooms = list;
        classroomsReady = true;
        emitIfReady();
      },
      (err) => {
        classroomsReady = true;
        if (onError) onError(err);
      }
    );

    const studentsCol = collection(db, 'schools', schoolId, 'students');
    const unsubStudents = onSnapshot(
      studentsCol,
      (snap) => {
        const list: Student[] = [];
        snap.docs.forEach((d) => {
          const data = d.data();
          if (data.createdAt instanceof Timestamp) {
            studentCreatedAtCache.set(`${schoolId}:${d.id}`, data.createdAt);
          }
          const addr = (data.address || {}) as Record<string, unknown>;
          list.push({
            id: String(data.id || d.id),
            name: String(data.name || ''),
            ra: String(data.ra || ''),
            classId: String(data.classId || ''),
            grade: String(data.grade || '6º Ano EF') as GradeLevel,
            birthDate: String(data.birthDate || ''),
            guardianName: String(data.guardianName || ''),
            guardianRelationship: String(data.guardianRelationship || 'Responsável'),
            guardianPhone: String(data.guardianPhone || ''),
            guardianSecondaryPhone:
              typeof data.guardianSecondaryPhone === 'string'
                ? data.guardianSecondaryPhone
                : undefined,
            guardianSecondaryName:
              typeof data.guardianSecondaryName === 'string'
                ? data.guardianSecondaryName
                : undefined,
            whatsappOptIn:
              typeof data.whatsappOptIn === 'boolean' ? data.whatsappOptIn : undefined,
            preferredNotificationChannel:
              data.preferredNotificationChannel as Student['preferredNotificationChannel'],
            address: {
              street: String(addr.street || ''),
              number: String(addr.number || ''),
              neighborhood: String(addr.neighborhood || ''),
              city: String(addr.city || ''),
              zipCode: String(addr.zipCode || ''),
              lat: Number.isFinite(Number(addr.lat)) ? Number(addr.lat) : -23.683,
              lng: Number.isFinite(Number(addr.lng)) ? Number(addr.lng) : -46.689,
              referencePoint:
                typeof addr.referencePoint === 'string' ? addr.referencePoint : undefined,
            },
            academicAverage: Number(data.academicAverage ?? 7),
            consecutiveAbsences: Number(data.consecutiveAbsences ?? 0),
            monthlyAbsences: Number(data.monthlyAbsences ?? 0),
            totalAbsences: Number(data.totalAbsences ?? 0),
            totalDays: Number(data.totalDays ?? 20),
            attendanceRate: Number(data.attendanceRate ?? 100),
            alertLevel: (data.alertLevel as Student['alertLevel']) || 'green',
            notes: typeof data.notes === 'string' ? data.notes : undefined,
            dropoutProbability: Number(data.dropoutProbability ?? 8),
            ageDistortion: Boolean(data.ageDistortion),
          });
        });
        list.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
        latestStudents = list;
        studentsReady = true;
        emitIfReady();
      },
      (err) => {
        studentsReady = true;
        if (onError) onError(err);
      }
    );

    return () => {
      unsubMeta();
      unsubClasses();
      unsubStudents();
    };
  },

  async saveClassrooms(schoolId: string, classrooms: Classroom[]): Promise<void> {
    if (!schoolId || schoolId === 'legacy-lock') return;
    assertCanWriteToSchool();
    const cleanSchoolId = sanitizeSchoolId(schoolId);

    await markSchoolRosterCustomized(cleanSchoolId);

    for (let i = 0; i < classrooms.length; i += 350) {
      const slice = classrooms.slice(i, i + 350);
      const batch = writeBatch(db);
      for (const c of slice) {
        const docId = sanitizeFirestoreId(c.id, 'class');
        const cacheKey = `${cleanSchoolId}:${docId}`;
        let createdAt = classroomCreatedAtCache.get(cacheKey);
        const ref = doc(db, 'schools', cleanSchoolId, 'classrooms', docId);
        if (!createdAt) {
          const existing = await getDoc(ref);
          if (existing.exists() && existing.data()?.createdAt instanceof Timestamp) {
            createdAt = existing.data().createdAt as Timestamp;
            classroomCreatedAtCache.set(cacheKey, createdAt);
          }
        }
        batch.set(ref, buildClassroomPayload(cleanSchoolId, c, createdAt));
      }
      await batch.commit();
    }
  },

  async deleteClassroom(
    schoolId: string,
    classId: string,
    studentIdsToDelete: string[] = []
  ): Promise<void> {
    if (!schoolId || schoolId === 'legacy-lock') return;
    assertCanWriteToSchool();
    const cleanSchoolId = sanitizeSchoolId(schoolId);

    await markSchoolRosterCustomized(cleanSchoolId);

    const allOps: Array<{ type: 'class' | 'student'; id: string }> = [
      { type: 'class', id: sanitizeFirestoreId(classId, 'class') },
      ...studentIdsToDelete.map((id) => ({
        type: 'student' as const,
        id: sanitizeFirestoreId(id, 'std'),
      })),
    ];

    for (let i = 0; i < allOps.length; i += 350) {
      const slice = allOps.slice(i, i + 350);
      const batch = writeBatch(db);
      slice.forEach((item) => {
        if (item.type === 'class') {
          batch.delete(doc(db, 'schools', cleanSchoolId, 'classrooms', item.id));
          classroomCreatedAtCache.delete(`${cleanSchoolId}:${item.id}`);
        } else {
          batch.delete(doc(db, 'schools', cleanSchoolId, 'students', item.id));
          studentCreatedAtCache.delete(`${cleanSchoolId}:${item.id}`);
        }
      });
      await batch.commit();
    }
  },

  async saveStudents(schoolId: string, students: Student[]): Promise<void> {
    if (!schoolId || schoolId === 'legacy-lock') return;
    assertCanWriteToSchool();
    const cleanSchoolId = sanitizeSchoolId(schoolId);

    await markSchoolRosterCustomized(cleanSchoolId);

    for (let i = 0; i < students.length; i += 350) {
      const slice = students.slice(i, i + 350);
      const batch = writeBatch(db);
      for (const s of slice) {
        const docId = sanitizeFirestoreId(s.id, 'std');
        const cacheKey = `${cleanSchoolId}:${docId}`;
        let createdAt = studentCreatedAtCache.get(cacheKey);
        const ref = doc(db, 'schools', cleanSchoolId, 'students', docId);
        if (!createdAt) {
          const existing = await getDoc(ref);
          if (existing.exists() && existing.data()?.createdAt instanceof Timestamp) {
            createdAt = existing.data().createdAt as Timestamp;
            studentCreatedAtCache.set(cacheKey, createdAt);
          }
        }
        batch.set(ref, buildStudentPayload(cleanSchoolId, s, createdAt));
      }
      await batch.commit();
    }
  },

  async deleteStudent(schoolId: string, studentId: string): Promise<void> {
    if (!schoolId || schoolId === 'legacy-lock') return;
    assertCanWriteToSchool();
    const cleanSchoolId = sanitizeSchoolId(schoolId);
    await markSchoolRosterCustomized(cleanSchoolId);
    const docId = sanitizeFirestoreId(studentId, 'std');
    const batch = writeBatch(db);
    batch.delete(doc(db, 'schools', cleanSchoolId, 'students', docId));
    if (studentId && studentId !== docId && /^[a-zA-Z0-9_-]{1,120}$/.test(studentId)) {
      batch.delete(doc(db, 'schools', cleanSchoolId, 'students', studentId));
    }
    await batch.commit();
    studentCreatedAtCache.delete(`${cleanSchoolId}:${docId}`);
    studentCreatedAtCache.delete(`${cleanSchoolId}:${studentId}`);
  },

  async updateStudentContactForOperator(
    schoolId: string,
    studentId: string,
    contact: Partial<
      Pick<
        Student,
        | 'guardianName'
        | 'guardianRelationship'
        | 'guardianPhone'
        | 'guardianSecondaryName'
        | 'guardianSecondaryPhone'
        | 'whatsappOptIn'
        | 'preferredNotificationChannel'
      >
    >
  ): Promise<void> {
    if (!schoolId || schoolId === 'legacy-lock') return;
    assertCanWriteToSchool();
    const cleanSchoolId = sanitizeSchoolId(schoolId);
    const docId = sanitizeFirestoreId(studentId, 'std');
    const ref = doc(db, 'schools', cleanSchoolId, 'students', docId);
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      throw new Error('Cadastro do estudante não encontrado na base remota da escola.');
    }

    const patch: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (contact.guardianName !== undefined) {
      patch.guardianName = String(contact.guardianName || '').trim().slice(0, 120);
    }
    if (contact.guardianRelationship !== undefined) {
      patch.guardianRelationship = String(contact.guardianRelationship || 'Responsável').trim().slice(0, 40);
    }
    if (contact.guardianPhone !== undefined) {
      patch.guardianPhone = String(contact.guardianPhone || '').trim().slice(0, 32);
    }
    if (contact.guardianSecondaryName !== undefined) {
      patch.guardianSecondaryName = String(contact.guardianSecondaryName || '').trim().slice(0, 120);
    }
    if (contact.guardianSecondaryPhone !== undefined) {
      patch.guardianSecondaryPhone = String(contact.guardianSecondaryPhone || '').trim().slice(0, 32);
    }
    if (contact.whatsappOptIn !== undefined) {
      patch.whatsappOptIn = Boolean(contact.whatsappOptIn);
    }
    if (
      contact.preferredNotificationChannel === 'whatsapp' ||
      contact.preferredNotificationChannel === 'sms' ||
      contact.preferredNotificationChannel === 'whatsapp_and_sms'
    ) {
      patch.preferredNotificationChannel = contact.preferredNotificationChannel;
    }

    await updateDoc(ref, patch);
  },

  async clearRemoteRoster(schoolId: string): Promise<void> {
    if (!schoolId || schoolId === 'legacy-lock' || !canWriteToSchool()) return;

    await markSchoolRosterCustomized(schoolId);

    const [classSnap, studentSnap] = await Promise.all([
      getDocs(collection(db, 'schools', schoolId, 'classrooms')),
      getDocs(collection(db, 'schools', schoolId, 'students')),
    ]);

    const refs = [...classSnap.docs.map((d) => d.ref), ...studentSnap.docs.map((d) => d.ref)];
    for (let i = 0; i < refs.length; i += 350) {
      const slice = refs.slice(i, i + 350);
      const batch = writeBatch(db);
      slice.forEach((r) => batch.delete(r));
      await batch.commit();
    }
  },

  async syncAttendanceStats(
    schoolId: string,
    students: Student[],
    classrooms: Classroom[]
  ): Promise<void> {
    if (!schoolId || schoolId === 'legacy-lock' || !canWriteToSchool()) return;
    const cleanSchoolId = sanitizeSchoolId(schoolId);
    try {
      const ops: Array<{ ref: ReturnType<typeof doc>; data: Record<string, unknown> }> = [];
      for (const s of students) {
        const docId = sanitizeFirestoreId(s.id, 'std');
        const cacheKey = `${cleanSchoolId}:${docId}`;
        const ref = doc(db, 'schools', cleanSchoolId, 'students', docId);
        let existsInRemote = studentCreatedAtCache.has(cacheKey);
        if (!existsInRemote) {
          const snap = await getDoc(ref);
          if (snap.exists() && snap.data()?.createdAt instanceof Timestamp) {
            studentCreatedAtCache.set(cacheKey, snap.data().createdAt as Timestamp);
            existsInRemote = true;
          }
        }
        if (existsInRemote) {
          ops.push({
            ref,
            data: {
              consecutiveAbsences: Math.round(clamp(s.consecutiveAbsences, 0, 400)),
              monthlyAbsences: Math.round(clamp(s.monthlyAbsences, 0, 400)),
              totalAbsences: Math.round(clamp(s.totalAbsences, 0, 400)),
              totalDays: Math.round(clamp(s.totalDays, 0, 400)),
              attendanceRate: Number(clamp(s.attendanceRate, 0, 100).toFixed(1)),
              alertLevel: s.alertLevel,
              dropoutProbability: Math.round(clamp(s.dropoutProbability, 0, 100)),
              updatedAt: serverTimestamp(),
            },
          });
        }
      }
      for (const c of classrooms) {
        const docId = sanitizeFirestoreId(c.id, 'class');
        const cacheKey = `${cleanSchoolId}:${docId}`;
        const ref = doc(db, 'schools', cleanSchoolId, 'classrooms', docId);
        let existsInRemote = classroomCreatedAtCache.has(cacheKey);
        if (!existsInRemote) {
          const snap = await getDoc(ref);
          if (snap.exists() && snap.data()?.createdAt instanceof Timestamp) {
            classroomCreatedAtCache.set(cacheKey, snap.data().createdAt as Timestamp);
            existsInRemote = true;
          }
        }
        if (existsInRemote) {
          ops.push({
            ref,
            data: {
              totalStudents: Math.round(clamp(c.totalStudents, 0, 5000)),
              currentAttendanceRate: Number(clamp(c.currentAttendanceRate, 0, 100).toFixed(1)),
              updatedAt: serverTimestamp(),
            },
          });
        }
      }

      for (let i = 0; i < ops.length; i += 350) {
        const slice = ops.slice(i, i + 350);
        const batch = writeBatch(db);
        slice.forEach((op) => batch.update(op.ref, op.data));
        await batch.commit();
      }
    } catch (err) {
      console.warn('Background attendance stats sync skipped:', err);
    }
  },

  subscribeAttendanceSessions(
    schoolId: string,
    onUpdate: (sessions: AttendanceSessionDoc[]) => void,
    onError?: (err: unknown) => void
  ): () => void {
    if (!schoolId || schoolId === 'legacy-lock') {
      return () => {};
    }
    const cleanSchoolId = sanitizeSchoolId(schoolId);
    const colRef = collection(db, 'schools', cleanSchoolId, 'attendanceSessions');
    return onSnapshot(
      colRef,
      (snap) => {
        const sessions: AttendanceSessionDoc[] = snap.docs.map((d) => {
          const data = d.data();
          if (data.createdAt instanceof Timestamp) {
            attendanceSessionCreatedAtCache.set(`${cleanSchoolId}:${d.id}`, data.createdAt);
          }
          const rawRecords = Array.isArray(data.records) ? data.records : [];
          const records: AttendanceSessionRecordEntry[] = rawRecords
            .slice(0, 300)
            .map((r: Record<string, unknown>) => {
              const status: AttendanceStatus =
                r.status === 'absent' || r.status === 'justified' || r.status === 'late'
                  ? r.status
                  : 'present';
              return {
                studentId: String(r.studentId || ''),
                status,
                ...(typeof r.justificationReason === 'string' && r.justificationReason
                  ? { justificationReason: r.justificationReason }
                  : {}),
                ...(typeof r.justificationAttachmentName === 'string' &&
                r.justificationAttachmentName
                  ? { justificationAttachmentName: r.justificationAttachmentName }
                  : {}),
              };
            })
            .filter((r) => Boolean(r.studentId));
          return {
            id: String(data.id || d.id),
            schoolId: String(data.schoolId || cleanSchoolId),
            classId: String(data.classId || ''),
            date: String(data.date || ''),
            period: Number(data.period ?? 0),
            subject: String(data.subject || ''),
            recordedBy: String(data.recordedBy || 'Docente'),
            recordedByUid:
              typeof data.recordedByUid === 'string' ? data.recordedByUid : undefined,
            recordedByEmail:
              typeof data.recordedByEmail === 'string' ? data.recordedByEmail : undefined,
            isMakeUpDay: Boolean(data.isMakeUpDay),
            records,
          };
        });
        onUpdate(sessions);
      },
      (err) => {
        if (onError) onError(err);
      }
    );
  },

  async saveAttendanceSession(
    schoolId: string,
    params: {
      classId: string;
      date: string;
      period?: number;
      subject?: string;
      recordedBy: string;
      isMakeUpDay: boolean;
      records: AttendanceSessionRecordEntry[];
    }
  ): Promise<void> {
    if (!schoolId || schoolId === 'legacy-lock') return;
    assertCanWriteToSchool();
    if (!auth.currentUser?.email) {
      throw new Error('E-mail do usuário autenticado indisponível para salvar a chamada.');
    }

    const cleanSchoolId = sanitizeSchoolId(schoolId);
    const cleanClassId = sanitizeFirestoreId(params.classId, 'class');
    const cleanPeriod = Math.min(10, Math.max(0, Math.round(params.period ?? 0)));
    const sessionId = sanitizeFirestoreId(
      `att-${cleanClassId}-${params.date}-p${cleanPeriod}`,
      'att'
    );
    const ref = doc(db, 'schools', cleanSchoolId, 'attendanceSessions', sessionId);
    const cacheKey = `${cleanSchoolId}:${sessionId}`;
    let createdAt = attendanceSessionCreatedAtCache.get(cacheKey);
    if (!createdAt) {
      const existingSnap = await getDoc(ref);
      if (existingSnap.exists() && existingSnap.data()?.createdAt instanceof Timestamp) {
        createdAt = existingSnap.data().createdAt as Timestamp;
        attendanceSessionCreatedAtCache.set(cacheKey, createdAt);
      }
    }

    const sanitizedRecords = params.records.slice(0, 300).map((r) => ({
      studentId: String(r.studentId || '').slice(0, 64),
      status: r.status,
      ...(r.justificationReason
        ? { justificationReason: String(r.justificationReason).slice(0, 240) }
        : {}),
      ...(r.justificationAttachmentName
        ? {
            justificationAttachmentName: String(r.justificationAttachmentName).slice(0, 140),
          }
        : {}),
    }));

    await setDoc(ref, {
      id: sessionId,
      schoolId: cleanSchoolId,
      classId: cleanClassId,
      date: params.date.slice(0, 10),
      period: cleanPeriod,
      subject: (params.subject || '').trim().slice(0, 120),
      recordedBy: (params.recordedBy || 'Docente').trim().slice(0, 120) || 'Docente',
      recordedByUid: auth.currentUser.uid,
      recordedByEmail: auth.currentUser.email.trim().toLowerCase().slice(0, 160),
      isMakeUpDay: Boolean(params.isMakeUpDay),
      records: sanitizedRecords,
      createdAt: createdAt || serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  },

  subscribeAttendancePolicy(
    schoolId: string,
    onUpdate: (policy: SchoolAttendancePolicy | null) => void,
    onError?: (err: unknown) => void
  ): () => void {
    if (!schoolId || schoolId === 'legacy-lock') {
      return () => {};
    }
    const policyRef = doc(db, 'schools', schoolId, 'settings', 'attendancePolicy');
    return onSnapshot(
      policyRef,
      (snap) => {
        if (!snap.exists()) {
          onUpdate(null);
          return;
        }
        const data = snap.data();
        const rawRate = Number(data.minAttendanceRate);
        const minAttendanceRate = Number.isFinite(rawRate)
          ? Number(Math.min(95, Math.max(50, rawRate)).toFixed(1))
          : 80;
        const updatedAtIso =
          data.updatedAt instanceof Timestamp
            ? data.updatedAt.toDate().toISOString()
            : undefined;
        onUpdate({
          schoolId: String(data.schoolId || schoolId),
          minAttendanceRate,
          updatedByEmail:
            typeof data.updatedByEmail === 'string' ? data.updatedByEmail : undefined,
          updatedAt: updatedAtIso,
        });
      },
      (err) => {
        if (onError) onError(err);
      }
    );
  },

  async saveAttendancePolicy(
    schoolId: string,
    minAttendanceRate: number
  ): Promise<void> {
    if (!schoolId || schoolId === 'legacy-lock' || !canWriteToSchool() || !auth.currentUser?.email) {
      return;
    }
    const cleanSchoolId = sanitizeFirestoreId(schoolId, 'school');
    const clampedRate = Number(Math.min(95, Math.max(50, minAttendanceRate)).toFixed(1));
    const policyRef = doc(db, 'schools', cleanSchoolId, 'settings', 'attendancePolicy');
    const existingSnap = await getDoc(policyRef);
    const createdAt =
      existingSnap.exists() && existingSnap.data()?.createdAt instanceof Timestamp
        ? existingSnap.data().createdAt
        : serverTimestamp();

    await setDoc(policyRef, {
      schoolId: cleanSchoolId,
      minAttendanceRate: clampedRate,
      updatedByUid: auth.currentUser.uid,
      updatedByEmail: auth.currentUser.email.trim().toLowerCase().slice(0, 160),
      createdAt,
      updatedAt: serverTimestamp(),
    });
  },

  subscribeReportBranding(
    schoolId: string,
    onUpdate: (branding: SchoolReportBranding | null) => void,
    onError?: (err: unknown) => void
  ): () => void {
    if (!schoolId || schoolId === 'legacy-lock') {
      return () => {};
    }
    const brandingRef = doc(db, 'schools', schoolId, 'settings', 'reportBranding');
    return onSnapshot(
      brandingRef,
      (snap) => {
        if (!snap.exists()) {
          onUpdate(null);
          return;
        }
        const data = snap.data();
        const updatedAtIso =
          data.updatedAt instanceof Timestamp
            ? data.updatedAt.toDate().toISOString()
            : undefined;
        onUpdate({
          schoolId: String(data.schoolId || schoolId),
          headerMode: data.headerMode === 'timbre_banner' ? 'timbre_banner' : 'logo_and_data',
          logoDataUrl: typeof data.logoDataUrl === 'string' ? data.logoDataUrl : '',
          schoolName: typeof data.schoolName === 'string' ? data.schoolName : '',
          maintainerOrg: typeof data.maintainerOrg === 'string' ? data.maintainerOrg : '',
          cnpjOrInep: typeof data.cnpjOrInep === 'string' ? data.cnpjOrInep : '',
          address: typeof data.address === 'string' ? data.address : '',
          phone: typeof data.phone === 'string' ? data.phone : '',
          contactEmail: typeof data.contactEmail === 'string' ? data.contactEmail : '',
          directorName: typeof data.directorName === 'string' ? data.directorName : '',
          viceDirectorName:
            typeof data.viceDirectorName === 'string' ? data.viceDirectorName : '',
          coordinatorName:
            typeof data.coordinatorName === 'string' ? data.coordinatorName : '',
          updatedByEmail:
            typeof data.updatedByEmail === 'string' ? data.updatedByEmail : undefined,
          updatedAt: updatedAtIso,
        });
      },
      (err) => {
        if (onError) onError(err);
      }
    );
  },

  async saveReportBranding(
    schoolId: string,
    branding: SchoolReportBranding
  ): Promise<void> {
    if (!schoolId || schoolId === 'legacy-lock' || !canWriteToSchool() || !auth.currentUser?.email) {
      return;
    }
    const cleanSchoolId = sanitizeFirestoreId(schoolId, 'school');
    const brandingRef = doc(db, 'schools', cleanSchoolId, 'settings', 'reportBranding');
    const existingSnap = await getDoc(brandingRef);
    const createdAt =
      existingSnap.exists() && existingSnap.data()?.createdAt instanceof Timestamp
        ? existingSnap.data().createdAt
        : serverTimestamp();

    await setDoc(brandingRef, {
      schoolId: cleanSchoolId,
      headerMode: branding.headerMode === 'timbre_banner' ? 'timbre_banner' : 'logo_and_data',
      logoDataUrl: (branding.logoDataUrl || '').slice(0, 350000),
      schoolName: (branding.schoolName || '').trim().slice(0, 140),
      maintainerOrg: (branding.maintainerOrg || '').trim().slice(0, 140),
      cnpjOrInep: (branding.cnpjOrInep || '').trim().slice(0, 40),
      address: (branding.address || '').trim().slice(0, 180),
      phone: (branding.phone || '').trim().slice(0, 32),
      contactEmail: (branding.contactEmail || '').trim().slice(0, 160),
      directorName: (branding.directorName || '').trim().slice(0, 120),
      viceDirectorName: (branding.viceDirectorName || '').trim().slice(0, 120),
      coordinatorName: (branding.coordinatorName || '').trim().slice(0, 120),
      updatedByUid: auth.currentUser.uid,
      updatedByEmail: auth.currentUser.email.trim().toLowerCase().slice(0, 160),
      createdAt,
      updatedAt: serverTimestamp(),
    });
  },

  async saveSchoolCalendar(
    schoolId: string,
    calendar: SchoolCalendarConfig
  ): Promise<void> {
    if (!schoolId || schoolId === 'legacy-lock') return;
    assertCanWriteToSchool();
    if (!auth.currentUser?.email) {
      throw new Error('E-mail do usuário autenticado não disponível.');
    }
    const cleanSchoolId = sanitizeSchoolId(schoolId);
    const calRef = doc(db, 'schools', cleanSchoolId, 'settings', 'calendar');
    const existingSnap = await getDoc(calRef);
    const userEmail = auth.currentUser.email.trim().toLowerCase().slice(0, 160);

    const cleanSemesters = calendar.semesters.slice(0, 6).map((s, idx) => ({
      id: String(s.id || `sem-${idx + 1}`).slice(0, 40),
      name: String(s.name || `${idx + 1}º Semestre`).trim().slice(0, 80),
      startDate: String(s.startDate || '').slice(0, 10),
      endDate: String(s.endDate || '').slice(0, 10),
    }));
    const cleanWeeklyDays = calendar.weeklySchoolDays
      .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
      .slice(0, 7);
    const cleanExtraDays = calendar.extraSchoolDays
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
      .slice(0, 250);
    const cleanHolidays = calendar.holidays
      .filter((h) => /^\d{4}-\d{2}-\d{2}$/.test(h.date) && h.name.trim().length > 0)
      .slice(0, 250)
      .map((h, idx) => ({
        id: String(h.id || `hol-${idx + 1}`).slice(0, 48),
        date: h.date.slice(0, 10),
        name: h.name.trim().slice(0, 100),
        type: h.type,
      }));

    await setDoc(calRef, {
      schoolId: cleanSchoolId,
      academicYear: Math.min(2040, Math.max(2020, Math.round(calendar.academicYear))),
      semesters: cleanSemesters,
      weeklySchoolDays: cleanWeeklyDays.length > 0 ? cleanWeeklyDays : [1, 2, 3, 4, 5],
      extraSchoolDays: cleanExtraDays,
      holidays: cleanHolidays,
      updatedByUid: sanitizeFirestoreId(auth.currentUser.uid, 'usr'),
      updatedByEmail: userEmail,
      createdAt:
        existingSnap.exists() && existingSnap.data()?.createdAt instanceof Timestamp
          ? existingSnap.data().createdAt
          : serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  },

  subscribeSchoolCalendar(
    schoolId: string,
    onUpdate: (calendar: SchoolCalendarConfig | null) => void,
    onError?: (err: unknown) => void
  ): () => void {
    if (!schoolId || schoolId === 'legacy-lock') {
      return () => {};
    }
    const cleanId = sanitizeFirestoreId(schoolId, 'school');
    const calRef = doc(db, 'schools', cleanId, 'settings', 'calendar');
    return onSnapshot(
      calRef,
      (snap) => {
        if (!snap.exists()) {
          onUpdate(null);
          return;
        }
        const d = snap.data();
        const updatedAtIso =
          d.updatedAt instanceof Timestamp
            ? d.updatedAt.toDate().toISOString()
            : undefined;
        onUpdate({
          schoolId: String(d.schoolId || cleanId),
          academicYear: Number(d.academicYear || new Date().getFullYear()),
          semesters: Array.isArray(d.semesters)
            ? d.semesters.map((s: Record<string, unknown>, idx: number) => ({
                id: String(s.id || `sem-${idx + 1}`),
                name: String(s.name || `${idx + 1}º Semestre Letivo`),
                startDate: String(s.startDate || ''),
                endDate: String(s.endDate || ''),
              }))
            : [],
          weeklySchoolDays: Array.isArray(d.weeklySchoolDays)
            ? d.weeklySchoolDays.map(Number)
            : [1, 2, 3, 4, 5],
          extraSchoolDays: Array.isArray(d.extraSchoolDays)
            ? d.extraSchoolDays.map(String)
            : [],
          holidays: Array.isArray(d.holidays)
            ? d.holidays.map((h: Record<string, unknown>, idx: number) => ({
                id: String(h.id || `hol-${idx + 1}`),
                date: String(h.date || ''),
                name: String(h.name || ''),
                type:
                  (h.type as SchoolCalendarConfig['holidays'][number]['type']) ||
                  'national',
              }))
            : [],
          updatedByEmail:
            typeof d.updatedByEmail === 'string' ? d.updatedByEmail : undefined,
          updatedAt: updatedAtIso,
        });
      },
      (err) => {
        if (onError) onError(err);
      }
    );
  },

  subscribeSchoolCalendarReminders(
    schoolId: string,
    onUpdate: (config: SchoolCalendarRemindersConfig | null) => void,
    onError?: (err: unknown) => void
  ): () => void {
    if (!schoolId || schoolId === 'legacy-lock') {
      return () => {};
    }
    const cleanId = sanitizeFirestoreId(schoolId, 'school');
    const ref = doc(db, 'schools', cleanId, 'settings', 'calendarReminders');
    return onSnapshot(
      ref,
      (snap) => {
        if (!snap.exists()) {
          onUpdate(null);
          return;
        }
        const d = snap.data();
        const updatedAtIso =
          d.updatedAt instanceof Timestamp
            ? d.updatedAt.toDate().toISOString()
            : undefined;
        onUpdate({
          schoolId: String(d.schoolId || cleanId),
          enabled: d.enabled !== false,
          rules: Array.isArray(d.rules)
            ? (d.rules as SchoolCalendarRemindersConfig['rules'])
            : [],
          recentDispatches: Array.isArray(d.recentDispatches)
            ? (d.recentDispatches as SchoolCalendarRemindersConfig['recentDispatches'])
            : [],
          ...(d.emailDispatchPolicy && typeof d.emailDispatchPolicy === 'object'
            ? {
                emailDispatchPolicy:
                  d.emailDispatchPolicy as SchoolCalendarRemindersConfig['emailDispatchPolicy'],
              }
            : {}),
          updatedByEmail:
            typeof d.updatedByEmail === 'string' ? d.updatedByEmail : undefined,
          updatedAt: updatedAtIso,
        });
      },
      (err) => {
        if (onError) onError(err);
      }
    );
  },

  subscribeSchoolRemunerationTemplates(
    schoolId: string,
    onUpdate: (config: SchoolRemunerationTemplatesConfig | null) => void,
    onError?: (err: unknown) => void
  ): () => void {
    if (!schoolId || schoolId === 'legacy-lock') {
      return () => {};
    }
    const cleanId = sanitizeFirestoreId(schoolId, 'school');
    const ref = doc(db, 'schools', cleanId, 'settings', 'remunerationTemplates');
    return onSnapshot(
      ref,
      (snap) => {
        if (!snap.exists()) {
          onUpdate(null);
          return;
        }
        const d = snap.data();
        const updatedAtIso =
          d.updatedAt instanceof Timestamp
            ? d.updatedAt.toDate().toISOString()
            : undefined;
        onUpdate({
          schoolId: String(d.schoolId || cleanId),
          autoDispatchEnabled: d.autoDispatchEnabled !== false,
          templates: Array.isArray(d.templates)
            ? (d.templates as SchoolRemunerationTemplatesConfig['templates'])
            : [],
          updatedByEmail:
            typeof d.updatedByEmail === 'string' ? d.updatedByEmail : undefined,
          updatedAt: updatedAtIso,
        });
      },
      (err) => {
        if (onError) onError(err);
      }
    );
  },

  subscribeWhatsAppChannel(
    schoolId: string,
    onUpdate: (channel: SchoolWhatsAppChannelConfig | null) => void,
    onError?: (err: unknown) => void
  ): () => void {
    if (!schoolId || schoolId === 'legacy-lock') {
      return () => {};
    }
    const cleanId = sanitizeFirestoreId(schoolId, 'school');
    const ref = doc(db, 'schools', cleanId, 'settings', 'whatsappChannel');
    return onSnapshot(
      ref,
      (snap) => {
        if (!snap.exists()) {
          onUpdate(null);
          return;
        }
        const d = snap.data();
        const updatedAtIso =
          d.updatedAt instanceof Timestamp
            ? d.updatedAt.toDate().toISOString()
            : undefined;
        onUpdate({
          schoolId: String(d.schoolId || cleanId),
          connectionMode:
            d.connectionMode === 'official_business_api'
              ? 'official_business_api'
              : 'whatsapp_web_mirror',
          mirrorPhone: typeof d.mirrorPhone === 'string' ? d.mirrorPhone : '',
          mirrorDeviceName:
            typeof d.mirrorDeviceName === 'string' ? d.mirrorDeviceName : '',
          mirrorSessionStatus:
            d.mirrorSessionStatus === 'connected' ||
            d.mirrorSessionStatus === 'awaiting_qr'
              ? d.mirrorSessionStatus
              : 'disconnected',
          mirrorConnectedAtIso:
            typeof d.mirrorConnectedAtIso === 'string'
              ? d.mirrorConnectedAtIso
              : '',
          businessVerifiedName:
            typeof d.businessVerifiedName === 'string'
              ? d.businessVerifiedName
              : '',
          businessPhoneNumber:
            typeof d.businessPhoneNumber === 'string'
              ? d.businessPhoneNumber
              : '',
          businessPhoneNumberId:
            typeof d.businessPhoneNumberId === 'string'
              ? d.businessPhoneNumberId
              : '',
          wabaId: typeof d.wabaId === 'string' ? d.wabaId : '',
          apiVersion: typeof d.apiVersion === 'string' ? d.apiVersion : 'v21.0',
          activeAgentName:
            typeof d.activeAgentName === 'string' ? d.activeAgentName : '',
          activeAgentRole:
            typeof d.activeAgentRole === 'string' ? d.activeAgentRole : '',
          updatedByEmail:
            typeof d.updatedByEmail === 'string' ? d.updatedByEmail : undefined,
          updatedAt: updatedAtIso,
        });
      },
      (err) => {
        if (onError) onError(err);
      }
    );
  },

  async saveWhatsAppChannel(
    schoolId: string,
    config: Omit<SchoolWhatsAppChannelConfig, 'schoolId' | 'updatedByEmail' | 'updatedAt'>
  ): Promise<void> {
    if (
      !schoolId ||
      schoolId === 'legacy-lock' ||
      !canWriteToSchool() ||
      !auth.currentUser?.email
    ) {
      return;
    }
    const cleanSchoolId = sanitizeFirestoreId(schoolId, 'school');
    const ref = doc(db, 'schools', cleanSchoolId, 'settings', 'whatsappChannel');
    const existingSnap = await getDoc(ref);
    const createdAt =
      existingSnap.exists() && existingSnap.data()?.createdAt instanceof Timestamp
        ? existingSnap.data().createdAt
        : serverTimestamp();

    await setDoc(ref, {
      schoolId: cleanSchoolId,
      connectionMode:
        config.connectionMode === 'official_business_api'
          ? 'official_business_api'
          : 'whatsapp_web_mirror',
      mirrorPhone: (config.mirrorPhone || '').trim().slice(0, 32),
      mirrorDeviceName: (config.mirrorDeviceName || '').trim().slice(0, 100),
      mirrorSessionStatus:
        config.mirrorSessionStatus === 'connected' ||
        config.mirrorSessionStatus === 'awaiting_qr'
          ? config.mirrorSessionStatus
          : 'disconnected',
      mirrorConnectedAtIso: (config.mirrorConnectedAtIso || '').trim().slice(0, 40),
      businessVerifiedName: (config.businessVerifiedName || '').trim().slice(0, 120),
      businessPhoneNumber: (config.businessPhoneNumber || '').trim().slice(0, 32),
      businessPhoneNumberId: (config.businessPhoneNumberId || '').trim().slice(0, 64),
      wabaId: (config.wabaId || '').trim().slice(0, 64),
      apiVersion: (config.apiVersion || 'v21.0').trim().slice(0, 16) || 'v21.0',
      activeAgentName: (config.activeAgentName || '').trim().slice(0, 100),
      activeAgentRole: (config.activeAgentRole || '').trim().slice(0, 100),
      updatedByUid: auth.currentUser.uid,
      updatedByEmail: auth.currentUser.email.trim().toLowerCase().slice(0, 160),
      createdAt,
      updatedAt: serverTimestamp(),
    });
  },

  subscribeBuscaRecurringTasks(
    schoolId: string,
    onUpdate: (tasks: BuscaRecurringTask[]) => void,
    onError?: (err: unknown) => void
  ): () => void {
    if (!schoolId || schoolId === 'legacy-lock') {
      return () => {};
    }
    const cleanId = sanitizeFirestoreId(schoolId, 'school');
    const colRef = collection(db, 'schools', cleanId, 'buscaRecurringTasks');
    return onSnapshot(
      colRef,
      (snap) => {
        const list: BuscaRecurringTask[] = [];
        snap.docs.forEach((d) => {
          const data = d.data();
          if (data.createdAt instanceof Timestamp) {
            buscaTaskCreatedAtCache.set(`${cleanId}:${d.id}`, data.createdAt);
          }
          const rawExecutions = Array.isArray(data.executions) ? data.executions : [];
          const executions: BuscaRecurringExecutionLog[] = rawExecutions
            .slice(0, 50)
            .map((ex: Record<string, unknown>, idx: number) => ({
              id: String(ex.id || `exec-${idx + 1}`),
              cycleNumber: Number(ex.cycleNumber ?? idx + 1),
              executedAtIso: String(ex.executedAtIso || new Date().toISOString()),
              executedBy: String(ex.executedBy || 'Operador'),
              outcome:
                ex.outcome === 'improved' ||
                ex.outcome === 'stable' ||
                ex.outcome === 'worsened' ||
                ex.outcome === 'escalated' ||
                ex.outcome === 'recovered'
                  ? ex.outcome
                  : 'stable',
              notes: String(ex.notes || ''),
              attendanceRateSnapshot: Number(ex.attendanceRateSnapshot ?? 0),
              nextDueAtIso:
                typeof ex.nextDueAtIso === 'string' && ex.nextDueAtIso
                  ? ex.nextDueAtIso
                  : undefined,
            }));

          list.push({
            id: String(data.id || d.id),
            schoolId: String(data.schoolId || cleanId),
            caseId: String(data.caseId || ''),
            studentId: String(data.studentId || ''),
            studentName: String(data.studentName || ''),
            grade: String(data.grade || '1º Ano EM') as GradeLevel,
            title: String(data.title || 'Reavaliação de Caso'),
            instructions: String(data.instructions || ''),
            intervalDays: Number(data.intervalDays || 7),
            nextDueAtIso: String(data.nextDueAtIso || new Date().toISOString()),
            lastExecutedAtIso:
              typeof data.lastExecutedAtIso === 'string' && data.lastExecutedAtIso
                ? data.lastExecutedAtIso
                : undefined,
            lastNotifiedDueIso:
              typeof data.lastNotifiedDueIso === 'string' && data.lastNotifiedDueIso
                ? data.lastNotifiedDueIso
                : undefined,
            createdAtIso: String(data.createdAtIso || new Date().toISOString()),
            updatedAtIso: String(data.updatedAtIso || new Date().toISOString()),
            createdBy: String(data.createdBy || 'Operador'),
            createdByUid:
              typeof data.createdByUid === 'string' ? data.createdByUid : undefined,
            assignedTo: String(data.assignedTo || 'Equipe de Busca Ativa'),
            priority:
              data.priority === 'critical' || data.priority === 'high'
                ? data.priority
                : 'medium',
            status:
              data.status === 'paused' ||
              data.status === 'completed' ||
              data.status === 'cancelled'
                ? data.status
                : 'active',
            notifyPush: data.notifyPush !== false,
            completedCycles: Number(data.completedCycles ?? 0),
            maxCycles:
              typeof data.maxCycles === 'number' && data.maxCycles > 0
                ? data.maxCycles
                : null,
            executions,
          });
        });
        onUpdate(list);
      },
      (err) => {
        if (onError) onError(err);
      }
    );
  },

  async saveBuscaRecurringTask(
    schoolId: string,
    task: BuscaRecurringTask
  ): Promise<void> {
    if (
      !schoolId ||
      schoolId === 'legacy-lock' ||
      !canWriteToSchool() ||
      !auth.currentUser
    ) {
      return;
    }
    const cleanSchoolId = sanitizeFirestoreId(schoolId, 'school');
    const cleanTaskId = sanitizeFirestoreId(task.id, 'task');
    const ref = doc(db, 'schools', cleanSchoolId, 'buscaRecurringTasks', cleanTaskId);

    try {
      let existingCreatedAt = buscaTaskCreatedAtCache.get(`${cleanSchoolId}:${cleanTaskId}`);
      let existingCreatedByUid = task.createdByUid;

      if (!existingCreatedAt || !existingCreatedByUid) {
        const snap = await getDoc(ref);
        if (snap.exists()) {
          const data = snap.data();
          if (data.createdAt instanceof Timestamp) {
            existingCreatedAt = data.createdAt;
            buscaTaskCreatedAtCache.set(`${cleanSchoolId}:${cleanTaskId}`, existingCreatedAt);
          }
          if (typeof data.createdByUid === 'string' && data.createdByUid) {
            existingCreatedByUid = data.createdByUid;
          }
        }
      }

      const safeCaseId = (task.caseId || '').trim().slice(0, 128) || 'case-1';
      const safeStudentId = (task.studentId || '').trim().slice(0, 128) || 'std-1';
      const rawStudentName = (task.studentName || '').trim().slice(0, 140);
      const rawGrade = (task.grade || '').trim().slice(0, 40);
      const rawTitle = (task.title || '').trim().slice(0, 140);
      const rawCreatedBy = (task.createdBy || '').trim().slice(0, 120);
      const rawAssignedTo = (task.assignedTo || '').trim().slice(0, 120);

      const payload: Record<string, unknown> = {
        id: cleanTaskId,
        schoolId: cleanSchoolId,
        caseId: safeCaseId,
        studentId: safeStudentId,
        studentName: rawStudentName.length >= 2 ? rawStudentName : 'Estudante',
        grade: rawGrade.length >= 2 ? rawGrade : '1º Ano EM',
        title: rawTitle.length >= 2 ? rawTitle : 'Reavaliação Busca Ativa',
        instructions: (task.instructions || '').trim().slice(0, 500),
        intervalDays: Math.round(clamp(task.intervalDays || 7, 1, 180)),
        nextDueAtIso: (task.nextDueAtIso || new Date().toISOString()).slice(0, 40),
        createdAtIso: (task.createdAtIso || new Date().toISOString()).slice(0, 40),
        updatedAtIso: (task.updatedAtIso || new Date().toISOString()).slice(0, 40),
        createdBy: rawCreatedBy.length >= 2 ? rawCreatedBy : 'Operador',
        createdByUid: existingCreatedByUid || auth.currentUser.uid,
        assignedTo: rawAssignedTo.length >= 2 ? rawAssignedTo : 'Equipe de Busca Ativa',
        priority:
          task.priority === 'critical' || task.priority === 'high'
            ? task.priority
            : 'medium',
        status:
          task.status === 'paused' ||
          task.status === 'completed' ||
          task.status === 'cancelled'
            ? task.status
            : 'active',
        notifyPush: Boolean(task.notifyPush),
        completedCycles: Math.round(clamp(task.completedCycles ?? 0, 0, 500)),
        maxCycles:
          typeof task.maxCycles === 'number' && task.maxCycles >= 1
            ? Math.round(clamp(task.maxCycles, 1, 200))
            : null,
        executions: (task.executions || []).slice(0, 50).map((ex) => ({
          id: String(ex.id || `exec-${Date.now()}`).slice(0, 80),
          cycleNumber: Number(ex.cycleNumber ?? 1),
          executedAtIso: String(ex.executedAtIso || new Date().toISOString()).slice(0, 40),
          executedBy: String(ex.executedBy || 'Operador').slice(0, 120),
          outcome: ex.outcome,
          notes: String(ex.notes || '').slice(0, 400),
          attendanceRateSnapshot: Number(ex.attendanceRateSnapshot ?? 0),
          nextDueAtIso: ex.nextDueAtIso ? String(ex.nextDueAtIso).slice(0, 40) : '',
        })),
        createdAt: existingCreatedAt || serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      if (task.lastExecutedAtIso) {
        payload.lastExecutedAtIso = task.lastExecutedAtIso.slice(0, 40);
      }
      if (task.lastNotifiedDueIso) {
        payload.lastNotifiedDueIso = task.lastNotifiedDueIso.slice(0, 40);
      }

      await setDoc(ref, payload);
    } catch (err) {
      console.warn('Erro ao sincronizar tarefa recorrente de Busca Ativa:', err);
    }
  },

  async deleteBuscaRecurringTask(schoolId: string, taskId: string): Promise<void> {
    if (
      !schoolId ||
      schoolId === 'legacy-lock' ||
      !canWriteToSchool() ||
      !auth.currentUser
    ) {
      return;
    }
    const cleanSchoolId = sanitizeFirestoreId(schoolId, 'school');
    const cleanTaskId = sanitizeFirestoreId(taskId, 'task');
    try {
      await deleteDoc(
        doc(db, 'schools', cleanSchoolId, 'buscaRecurringTasks', cleanTaskId)
      );
      buscaTaskCreatedAtCache.delete(`${cleanSchoolId}:${cleanTaskId}`);
    } catch (err) {
      console.warn('Erro ao remover tarefa recorrente de Busca Ativa:', err);
    }
  },

  subscribeCloudSyncPolicy(
    schoolId: string,
    onUpdate: (policy: SchoolCloudSyncPolicy | null) => void,
    onError?: (err: unknown) => void
  ): () => void {
    if (!schoolId || schoolId === 'legacy-lock') {
      return () => {};
    }
    const cleanId = sanitizeFirestoreId(schoolId, 'school');
    const ref = doc(db, 'schools', cleanId, 'settings', 'cloudSyncPolicy');
    return onSnapshot(
      ref,
      (snap) => {
        if (!snap.exists()) {
          onUpdate(null);
          return;
        }
        onUpdate(mapCloudSyncPolicyDoc(cleanId, snap.data()));
      },
      (err) => {
        if (onError) onError(err);
      }
    );
  },

  async saveCloudSyncPolicy(
    schoolId: string,
    policy: Omit<SchoolCloudSyncPolicy, 'schoolId' | 'updatedByEmail' | 'updatedAt'>
  ): Promise<SchoolCloudSyncPolicy | null> {
    if (
      !schoolId ||
      schoolId === 'legacy-lock' ||
      !canWriteToSchool() ||
      !auth.currentUser?.email
    ) {
      return null;
    }
    const cleanSchoolId = sanitizeFirestoreId(schoolId, 'school');
    const ref = doc(db, 'schools', cleanSchoolId, 'settings', 'cloudSyncPolicy');
    const existingSnap = await getDoc(ref);
    const createdAt =
      existingSnap.exists() && existingSnap.data()?.createdAt instanceof Timestamp
        ? existingSnap.data().createdAt
        : serverTimestamp();

    const validIntervals: CloudSyncIntervalMinutes[] = [15, 30, 60, 120, 240, 720, 1440];
    const intervalMinutes: CloudSyncIntervalMinutes = validIntervals.includes(
      policy.intervalMinutes
    )
      ? policy.intervalMinutes
      : 60;

    const validDatasets: BackupCsvDataset[] = [
      'consolidated',
      'students',
      'classrooms',
      'attendanceLogs',
      'buscaCases',
      'buscaRecurringTasks',
    ];
    const autoBackupCsvDataset: BackupCsvDataset = validDatasets.includes(
      policy.autoBackupCsvDataset
    )
      ? policy.autoBackupCsvDataset
      : 'consolidated';

    const actorEmail = auth.currentUser.email.trim().toLowerCase().slice(0, 160);
    const autoBackupFormat: 'json' | 'csv' =
      policy.autoBackupFormat === 'csv' ? 'csv' : 'json';
    const lastSyncStatus: 'idle' | 'success' | 'error' =
      policy.lastSyncStatus === 'success' || policy.lastSyncStatus === 'error'
        ? policy.lastSyncStatus
        : 'idle';

    const payload = {
      schoolId: cleanSchoolId,
      enabled: Boolean(policy.enabled),
      intervalMinutes,
      reconcileLocalFromCloud: Boolean(policy.reconcileLocalFromCloud),
      autoLocalBackupDownload: Boolean(policy.autoLocalBackupDownload),
      autoBackupFormat,
      autoBackupCsvDataset,
      includeLogsAndComms: Boolean(policy.includeLogsAndComms),
      lastSyncedAtIso: (policy.lastSyncedAtIso || '').trim().slice(0, 40),
      nextSyncAtIso: (policy.nextSyncAtIso || '').trim().slice(0, 40),
      lastSyncStatus,
      lastSyncSummary: (policy.lastSyncSummary || '').trim().slice(0, 240),
      updatedByUid: auth.currentUser.uid,
      updatedByEmail: actorEmail,
      createdAt,
      updatedAt: serverTimestamp(),
    };

    await setDoc(ref, payload);

    return {
      schoolId: payload.schoolId,
      enabled: payload.enabled,
      intervalMinutes: payload.intervalMinutes,
      reconcileLocalFromCloud: payload.reconcileLocalFromCloud,
      autoLocalBackupDownload: payload.autoLocalBackupDownload,
      autoBackupFormat,
      autoBackupCsvDataset: payload.autoBackupCsvDataset,
      includeLogsAndComms: payload.includeLogsAndComms,
      lastSyncedAtIso: payload.lastSyncedAtIso,
      nextSyncAtIso: payload.nextSyncAtIso,
      lastSyncStatus,
      lastSyncSummary: payload.lastSyncSummary,
      updatedByEmail: actorEmail,
      updatedAt: new Date().toISOString(),
    };
  },

  async reconcileSchoolFromCloud(schoolId: string): Promise<{
    schoolId: string;
    customized: boolean;
    classrooms: Classroom[];
    students: Student[];
    calendar: SchoolCalendarConfig | null;
    attendancePolicy: SchoolAttendancePolicy | null;
    reportBranding: SchoolReportBranding | null;
    whatsappChannel: SchoolWhatsAppChannelConfig | null;
    buscaRecurringTasks: BuscaRecurringTask[];
    cloudSyncPolicy: SchoolCloudSyncPolicy | null;
    syncedAtIso: string;
  }> {
    if (!schoolId || schoolId === 'legacy-lock' || !auth.currentUser) {
      throw new Error('Sessão sem unidade escolar autenticada para reconciliação com a nuvem.');
    }
    const cleanId = sanitizeFirestoreId(schoolId, 'school');

    const [
      metaSnap,
      classesSnap,
      studentsSnap,
      calendarSnap,
      policySnap,
      brandingSnap,
      waSnap,
      tasksSnap,
      cloudSyncSnap,
    ] = await Promise.all([
      getDocFromServer(doc(db, 'schools', cleanId, 'settings', 'rosterMeta')),
      getDocsFromServer(collection(db, 'schools', cleanId, 'classrooms')),
      getDocsFromServer(collection(db, 'schools', cleanId, 'students')),
      getDocFromServer(doc(db, 'schools', cleanId, 'settings', 'calendar')),
      getDocFromServer(doc(db, 'schools', cleanId, 'settings', 'attendancePolicy')),
      getDocFromServer(doc(db, 'schools', cleanId, 'settings', 'reportBranding')),
      getDocFromServer(doc(db, 'schools', cleanId, 'settings', 'whatsappChannel')),
      getDocsFromServer(collection(db, 'schools', cleanId, 'buscaRecurringTasks')),
      getDocFromServer(doc(db, 'schools', cleanId, 'settings', 'cloudSyncPolicy')),
    ]);

    const classrooms: Classroom[] = classesSnap.docs.map((d) => {
      const data = d.data();
      if (data.createdAt instanceof Timestamp) {
        classroomCreatedAtCache.set(`${cleanId}:${d.id}`, data.createdAt);
      }
      return {
        id: String(data.id || d.id),
        name: String(data.name || ''),
        grade: String(data.grade || '6º Ano EF') as GradeLevel,
        stage: (data.stage as EducationStage) || inferStageFromGrade(String(data.grade || '')),
        room: String(data.room || ''),
        shift: (data.shift as Classroom['shift']) || 'Matutino',
        totalStudents: Number(data.totalStudents ?? 0),
        currentAttendanceRate: Number(data.currentAttendanceRate ?? 100),
        leadTeacher: String(data.leadTeacher || ''),
        mode: data.mode === 'period' ? 'period' : 'daily',
      };
    });
    classrooms.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

    const students: Student[] = studentsSnap.docs.map((d) => {
      const data = d.data();
      if (data.createdAt instanceof Timestamp) {
        studentCreatedAtCache.set(`${cleanId}:${d.id}`, data.createdAt);
      }
      const addr = (data.address || {}) as Record<string, unknown>;
      return {
        id: String(data.id || d.id),
        name: String(data.name || ''),
        ra: String(data.ra || ''),
        classId: String(data.classId || ''),
        grade: String(data.grade || '6º Ano EF') as GradeLevel,
        birthDate: String(data.birthDate || ''),
        guardianName: String(data.guardianName || ''),
        guardianRelationship: String(data.guardianRelationship || 'Responsável'),
        guardianPhone: String(data.guardianPhone || ''),
        guardianSecondaryPhone:
          typeof data.guardianSecondaryPhone === 'string'
            ? data.guardianSecondaryPhone
            : undefined,
        guardianSecondaryName:
          typeof data.guardianSecondaryName === 'string'
            ? data.guardianSecondaryName
            : undefined,
        whatsappOptIn: typeof data.whatsappOptIn === 'boolean' ? data.whatsappOptIn : undefined,
        preferredNotificationChannel:
          data.preferredNotificationChannel as Student['preferredNotificationChannel'],
        address: {
          street: String(addr.street || ''),
          number: String(addr.number || ''),
          neighborhood: String(addr.neighborhood || ''),
          city: String(addr.city || ''),
          zipCode: String(addr.zipCode || ''),
          lat: Number.isFinite(Number(addr.lat)) ? Number(addr.lat) : -23.683,
          lng: Number.isFinite(Number(addr.lng)) ? Number(addr.lng) : -46.689,
          referencePoint:
            typeof addr.referencePoint === 'string' ? addr.referencePoint : undefined,
        },
        academicAverage: Number(data.academicAverage ?? 7),
        consecutiveAbsences: Number(data.consecutiveAbsences ?? 0),
        monthlyAbsences: Number(data.monthlyAbsences ?? 0),
        totalAbsences: Number(data.totalAbsences ?? 0),
        totalDays: Number(data.totalDays ?? 20),
        attendanceRate: Number(data.attendanceRate ?? 100),
        alertLevel: (data.alertLevel as Student['alertLevel']) || 'green',
        notes: typeof data.notes === 'string' ? data.notes : undefined,
        dropoutProbability: Number(data.dropoutProbability ?? 8),
        ageDistortion: Boolean(data.ageDistortion),
      };
    });
    students.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

    const calendar: SchoolCalendarConfig | null = calendarSnap.exists()
      ? (() => {
          const d = calendarSnap.data();
          const updatedAtIso =
            d.updatedAt instanceof Timestamp ? d.updatedAt.toDate().toISOString() : undefined;
          return {
            schoolId: String(d.schoolId || cleanId),
            academicYear: Number(d.academicYear || new Date().getFullYear()),
            semesters: Array.isArray(d.semesters)
              ? d.semesters.map((s: Record<string, unknown>, idx: number) => ({
                  id: String(s.id || `sem-${idx + 1}`),
                  name: String(s.name || `${idx + 1}º Semestre Letivo`),
                  startDate: String(s.startDate || ''),
                  endDate: String(s.endDate || ''),
                }))
              : [],
            weeklySchoolDays: Array.isArray(d.weeklySchoolDays)
              ? d.weeklySchoolDays.map(Number)
              : [1, 2, 3, 4, 5],
            extraSchoolDays: Array.isArray(d.extraSchoolDays)
              ? d.extraSchoolDays.map(String)
              : [],
            holidays: Array.isArray(d.holidays)
              ? d.holidays.map((h: Record<string, unknown>, idx: number) => ({
                  id: String(h.id || `hol-${idx + 1}`),
                  date: String(h.date || ''),
                  name: String(h.name || ''),
                  type:
                    (h.type as SchoolCalendarConfig['holidays'][number]['type']) || 'national',
                }))
              : [],
            updatedByEmail:
              typeof d.updatedByEmail === 'string' ? d.updatedByEmail : undefined,
            updatedAt: updatedAtIso,
          };
        })()
      : null;

    const attendancePolicy: SchoolAttendancePolicy | null = policySnap.exists()
      ? (() => {
          const data = policySnap.data();
          const rawRate = Number(data.minAttendanceRate);
          const minAttendanceRate = Number.isFinite(rawRate)
            ? Number(Math.min(95, Math.max(50, rawRate)).toFixed(1))
            : 80;
          const updatedAtIso =
            data.updatedAt instanceof Timestamp
              ? data.updatedAt.toDate().toISOString()
              : undefined;
          return {
            schoolId: String(data.schoolId || cleanId),
            minAttendanceRate,
            updatedByEmail:
              typeof data.updatedByEmail === 'string' ? data.updatedByEmail : undefined,
            updatedAt: updatedAtIso,
          };
        })()
      : null;

    const reportBranding: SchoolReportBranding | null = brandingSnap.exists()
      ? (() => {
          const data = brandingSnap.data();
          const updatedAtIso =
            data.updatedAt instanceof Timestamp
              ? data.updatedAt.toDate().toISOString()
              : undefined;
          return {
            schoolId: String(data.schoolId || cleanId),
            headerMode:
              data.headerMode === 'timbre_banner' ? 'timbre_banner' : 'logo_and_data',
            logoDataUrl: typeof data.logoDataUrl === 'string' ? data.logoDataUrl : '',
            schoolName: typeof data.schoolName === 'string' ? data.schoolName : '',
            maintainerOrg: typeof data.maintainerOrg === 'string' ? data.maintainerOrg : '',
            cnpjOrInep: typeof data.cnpjOrInep === 'string' ? data.cnpjOrInep : '',
            address: typeof data.address === 'string' ? data.address : '',
            phone: typeof data.phone === 'string' ? data.phone : '',
            contactEmail: typeof data.contactEmail === 'string' ? data.contactEmail : '',
            directorName: typeof data.directorName === 'string' ? data.directorName : '',
            viceDirectorName:
              typeof data.viceDirectorName === 'string' ? data.viceDirectorName : '',
            coordinatorName:
              typeof data.coordinatorName === 'string' ? data.coordinatorName : '',
            updatedByEmail:
              typeof data.updatedByEmail === 'string' ? data.updatedByEmail : undefined,
            updatedAt: updatedAtIso,
          };
        })()
      : null;

    const whatsappChannel: SchoolWhatsAppChannelConfig | null = waSnap.exists()
      ? (() => {
          const d = waSnap.data();
          const updatedAtIso =
            d.updatedAt instanceof Timestamp ? d.updatedAt.toDate().toISOString() : undefined;
          return {
            schoolId: String(d.schoolId || cleanId),
            connectionMode:
              d.connectionMode === 'official_business_api'
                ? 'official_business_api'
                : 'whatsapp_web_mirror',
            mirrorPhone: typeof d.mirrorPhone === 'string' ? d.mirrorPhone : '',
            mirrorDeviceName:
              typeof d.mirrorDeviceName === 'string' ? d.mirrorDeviceName : '',
            mirrorSessionStatus:
              d.mirrorSessionStatus === 'connected' || d.mirrorSessionStatus === 'awaiting_qr'
                ? d.mirrorSessionStatus
                : 'disconnected',
            mirrorConnectedAtIso:
              typeof d.mirrorConnectedAtIso === 'string' ? d.mirrorConnectedAtIso : '',
            businessVerifiedName:
              typeof d.businessVerifiedName === 'string' ? d.businessVerifiedName : '',
            businessPhoneNumber:
              typeof d.businessPhoneNumber === 'string' ? d.businessPhoneNumber : '',
            businessPhoneNumberId:
              typeof d.businessPhoneNumberId === 'string' ? d.businessPhoneNumberId : '',
            wabaId: typeof d.wabaId === 'string' ? d.wabaId : '',
            apiVersion: typeof d.apiVersion === 'string' ? d.apiVersion : 'v21.0',
            activeAgentName:
              typeof d.activeAgentName === 'string' ? d.activeAgentName : '',
            activeAgentRole:
              typeof d.activeAgentRole === 'string' ? d.activeAgentRole : '',
            updatedByEmail:
              typeof d.updatedByEmail === 'string' ? d.updatedByEmail : undefined,
            updatedAt: updatedAtIso,
          };
        })()
      : null;

    const buscaRecurringTasks: BuscaRecurringTask[] = tasksSnap.docs.map((d) => {
      const data = d.data();
      if (data.createdAt instanceof Timestamp) {
        buscaTaskCreatedAtCache.set(`${cleanId}:${d.id}`, data.createdAt);
      }
      const rawExecutions = Array.isArray(data.executions) ? data.executions : [];
      const executions: BuscaRecurringExecutionLog[] = rawExecutions
        .slice(0, 50)
        .map((ex: Record<string, unknown>, idx: number) => ({
          id: String(ex.id || `exec-${idx + 1}`),
          cycleNumber: Number(ex.cycleNumber ?? idx + 1),
          executedAtIso: String(ex.executedAtIso || new Date().toISOString()),
          executedBy: String(ex.executedBy || 'Operador'),
          outcome:
            ex.outcome === 'improved' ||
            ex.outcome === 'stable' ||
            ex.outcome === 'worsened' ||
            ex.outcome === 'escalated' ||
            ex.outcome === 'recovered'
              ? ex.outcome
              : 'stable',
          notes: String(ex.notes || ''),
          attendanceRateSnapshot: Number(ex.attendanceRateSnapshot ?? 0),
          nextDueAtIso:
            typeof ex.nextDueAtIso === 'string' && ex.nextDueAtIso
              ? ex.nextDueAtIso
              : undefined,
        }));
      return {
        id: String(data.id || d.id),
        schoolId: String(data.schoolId || cleanId),
        caseId: String(data.caseId || ''),
        studentId: String(data.studentId || ''),
        studentName: String(data.studentName || ''),
        grade: String(data.grade || '1º Ano EM') as GradeLevel,
        title: String(data.title || 'Reavaliação de Caso'),
        instructions: String(data.instructions || ''),
        intervalDays: Number(data.intervalDays || 7),
        nextDueAtIso: String(data.nextDueAtIso || new Date().toISOString()),
        lastExecutedAtIso:
          typeof data.lastExecutedAtIso === 'string' && data.lastExecutedAtIso
            ? data.lastExecutedAtIso
            : undefined,
        lastNotifiedDueIso:
          typeof data.lastNotifiedDueIso === 'string' && data.lastNotifiedDueIso
            ? data.lastNotifiedDueIso
            : undefined,
        createdAtIso: String(data.createdAtIso || new Date().toISOString()),
        updatedAtIso: String(data.updatedAtIso || new Date().toISOString()),
        createdBy: String(data.createdBy || 'Operador'),
        createdByUid: typeof data.createdByUid === 'string' ? data.createdByUid : undefined,
        assignedTo: String(data.assignedTo || 'Equipe de Busca Ativa'),
        priority:
          data.priority === 'critical' || data.priority === 'high' ? data.priority : 'medium',
        status:
          data.status === 'paused' ||
          data.status === 'completed' ||
          data.status === 'cancelled'
            ? data.status
            : 'active',
        notifyPush: data.notifyPush !== false,
        completedCycles: Number(data.completedCycles ?? 0),
        maxCycles:
          typeof data.maxCycles === 'number' && data.maxCycles > 0 ? data.maxCycles : null,
        executions,
      };
    });

    const cloudSyncPolicy = cloudSyncSnap.exists()
      ? mapCloudSyncPolicyDoc(cleanId, cloudSyncSnap.data())
      : null;

    return {
      schoolId: cleanId,
      customized: metaSnap.exists() && Boolean(metaSnap.data()?.customized),
      classrooms,
      students,
      calendar,
      attendancePolicy,
      reportBranding,
      whatsappChannel,
      buscaRecurringTasks,
      cloudSyncPolicy,
      syncedAtIso: new Date().toISOString(),
    };
  },
};

function mapCloudSyncPolicyDoc(
  cleanId: string,
  d: Record<string, unknown>
): SchoolCloudSyncPolicy {
  const validIntervals: CloudSyncIntervalMinutes[] = [15, 30, 60, 120, 240, 720, 1440];
  const rawInterval = Number(d.intervalMinutes) as CloudSyncIntervalMinutes;
  const intervalMinutes: CloudSyncIntervalMinutes = validIntervals.includes(rawInterval)
    ? rawInterval
    : 60;
  const validDatasets: BackupCsvDataset[] = [
    'consolidated',
    'students',
    'classrooms',
    'attendanceLogs',
    'buscaCases',
    'buscaRecurringTasks',
  ];
  const rawDataset = String(d.autoBackupCsvDataset || '') as BackupCsvDataset;
  const updatedAtIso =
    d.updatedAt instanceof Timestamp ? d.updatedAt.toDate().toISOString() : undefined;

  return {
    schoolId: String(d.schoolId || cleanId),
    enabled: Boolean(d.enabled),
    intervalMinutes,
    reconcileLocalFromCloud: d.reconcileLocalFromCloud !== false,
    autoLocalBackupDownload: Boolean(d.autoLocalBackupDownload),
    autoBackupFormat: d.autoBackupFormat === 'csv' ? 'csv' : 'json',
    autoBackupCsvDataset: validDatasets.includes(rawDataset) ? rawDataset : 'consolidated',
    includeLogsAndComms: d.includeLogsAndComms !== false,
    lastSyncedAtIso: typeof d.lastSyncedAtIso === 'string' ? d.lastSyncedAtIso : '',
    nextSyncAtIso: typeof d.nextSyncAtIso === 'string' ? d.nextSyncAtIso : '',
    lastSyncStatus:
      d.lastSyncStatus === 'success' || d.lastSyncStatus === 'error'
        ? d.lastSyncStatus
        : 'idle',
    lastSyncSummary: typeof d.lastSyncSummary === 'string' ? d.lastSyncSummary : '',
    updatedByEmail: typeof d.updatedByEmail === 'string' ? d.updatedByEmail : undefined,
    updatedAt: updatedAtIso,
  };
}

