import QRCode from 'qrcode';
import {
  collection,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  serverTimestamp,
  Timestamp,
} from 'firebase/firestore';
import { db, auth, OperationType, handleFirestoreError } from '../firebase';
import {
  Classroom,
  ClassroomQrSession,
  QrAttendanceCheckin,
  Student,
  UserSessionProfile,
} from '../types';

export type ParsedQrPayload =
  | {
      kind: 'classroom_session';
      sessionId: string;
      classId: string;
      date: string;
      token: string;
    }
  | {
      kind: 'student_badge';
      studentId: string;
      classId: string;
      ra: string;
    }
  | {
      kind: 'unknown';
      raw: string;
    };

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
}

function generateToken(length = 12): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789abcdefghijkmnopqrstuvwxyz';
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return out;
}

function formatTimestamp(val: unknown): string {
  if (!val) return 'Agora';
  if (val instanceof Timestamp) {
    return val.toDate().toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  }
  if (typeof val === 'string') return val;
  return 'Agora';
}

export const QrAttendanceService = {
  buildClassroomQrPayload(session: Pick<ClassroomQrSession, 'id' | 'classId' | 'date' | 'token'>): string {
    return `EDURADAR|CLASS|v1|${session.id}|${session.classId}|${session.date}|${session.token}`;
  },

  buildStudentBadgeQrPayload(student: Pick<Student, 'id' | 'classId' | 'ra'>): string {
    return `EDURADAR|STUDENT|v1|${student.id}|${student.classId}|${student.ra}`;
  },

  parseQrPayload(raw: string): ParsedQrPayload {
    const trimmed = raw.trim();
    const parts = trimmed.split('|');
    if (parts[0] === 'EDURADAR' && parts[1] === 'CLASS' && parts.length >= 7) {
      return {
        kind: 'classroom_session',
        sessionId: parts[3],
        classId: parts[4],
        date: parts[5],
        token: parts[6],
      };
    }
    if (parts[0] === 'EDURADAR' && parts[1] === 'STUDENT' && parts.length >= 6) {
      return {
        kind: 'student_badge',
        studentId: parts[3],
        classId: parts[4],
        ra: parts[5],
      };
    }
    return { kind: 'unknown', raw: trimmed };
  },

  async generateQrDataUrl(payload: string, width = 320): Promise<string> {
    return QRCode.toDataURL(payload, {
      width,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
    });
  },

  async createSession(params: {
    classroom: Classroom;
    date: string;
    period?: number;
    subject?: string;
    durationMinutes: number;
    userSession: UserSessionProfile;
  }): Promise<ClassroomQrSession> {
    const currentUser = auth.currentUser;
    if (!currentUser) {
      throw new Error('Usuário não autenticado no Firebase.');
    }
    if (!params.userSession.schoolId || params.userSession.schoolId === 'legacy-lock') {
      throw new Error('Identificação da escola ausente. Faça login novamente para gerar sessões de QR Code.');
    }

    const sessionId = sanitizeId(
      `qr-${params.classroom.id}-${params.date}-${Date.now().toString(36)}`
    );
    const token = generateToken(12);
    const expiresAtIso = new Date(
      Date.now() + params.durationMinutes * 60 * 1000
    ).toISOString();

    const safeClassName = (params.classroom.name || '').trim().slice(0, 120);
    const safeCreatorName = (params.userSession.displayName || '').trim().slice(0, 120);

    const docData = {
      schoolId: sanitizeId(params.userSession.schoolId),
      classId: (params.classroom.id || '').trim().slice(0, 64) || 'class-1',
      className: safeClassName.length >= 2 ? safeClassName : 'Turma Escolar',
      date: params.date.slice(0, 10),
      period: params.period ?? 0,
      subject: (params.subject || '').slice(0, 80),
      token,
      active: true,
      expiresAtIso,
      createdByUid: currentUser.uid,
      createdByEmail: (currentUser.email || params.userSession.email).trim().toLowerCase().slice(0, 160),
      createdByName: safeCreatorName.length >= 2 ? safeCreatorName : 'Docente EduRadar',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const path = `qrSessions/${sessionId}`;
    try {
      await setDoc(doc(db, 'qrSessions', sessionId), docData);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }

    return {
      id: sessionId,
      ...docData,
      createdAt: new Date().toLocaleTimeString('pt-BR'),
      updatedAt: new Date().toLocaleTimeString('pt-BR'),
      hasPendingWrites: false,
    };
  },

  async updateSessionStatus(
    session: ClassroomQrSession,
    updates: { active?: boolean; rotateToken?: boolean; extendMinutes?: number }
  ): Promise<void> {
    const path = `qrSessions/${session.id}`;
    const nextToken = updates.rotateToken ? generateToken(12) : session.token;
    const nextActive = updates.active !== undefined ? updates.active : session.active;
    const nextExpires = updates.extendMinutes
      ? new Date(Date.now() + updates.extendMinutes * 60 * 1000).toISOString()
      : session.expiresAtIso;

    try {
      await updateDoc(doc(db, 'qrSessions', session.id), {
        active: nextActive,
        token: nextToken,
        expiresAtIso: nextExpires,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  subscribeSessions(
    userSession: UserSessionProfile,
    onData: (sessions: ClassroomQrSession[]) => void,
    onError: (err: Error) => void
  ): () => void {
    const path = 'qrSessions';
    if (!userSession.schoolId || userSession.schoolId === 'legacy-lock') {
      onData([]);
      return () => {};
    }
    const cleanSchoolId = sanitizeId(userSession.schoolId);
    const q =
      userSession.role === 'admin'
        ? query(
            collection(db, path),
            where('schoolId', '==', cleanSchoolId),
            limit(40)
          )
        : query(
            collection(db, path),
            where('schoolId', '==', cleanSchoolId),
            where('createdByUid', '==', sanitizeId(userSession.uid)),
            limit(30)
          );

    return onSnapshot(
      q,
      (snapshot) => {
        const docsWithTs = snapshot.docs.map((d) => {
          const data = d.data();
          const tsMs = data.createdAt instanceof Timestamp ? data.createdAt.toMillis() : Date.now();
          return {
            tsMs,
            item: {
              id: d.id,
              schoolId: typeof data.schoolId === 'string' ? data.schoolId : undefined,
              classId: data.classId,
              className: data.className,
              date: data.date,
              period: Number(data.period ?? 0),
              subject: data.subject || '',
              token: data.token,
              active: Boolean(data.active),
              expiresAtIso: data.expiresAtIso,
              createdByUid: data.createdByUid,
              createdByEmail: data.createdByEmail,
              createdByName: data.createdByName,
              createdAt: formatTimestamp(data.createdAt),
              updatedAt: formatTimestamp(data.updatedAt),
              hasPendingWrites: d.metadata.hasPendingWrites,
            } as ClassroomQrSession,
          };
        });
        docsWithTs.sort((a, b) => b.tsMs - a.tsMs);
        onData(docsWithTs.map((x) => x.item));
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, path);
        } catch (wrapped) {
          onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    );
  },

  subscribeSessionCheckins(
    sessionId: string,
    userSession: UserSessionProfile,
    onData: (checkins: QrAttendanceCheckin[]) => void,
    onError: (err: Error) => void
  ): () => void {
    const path = `qrSessions/${sessionId}/checkins`;
    const q =
      userSession.role === 'admin'
        ? query(collection(db, 'qrSessions', sessionId, 'checkins'), orderBy('checkedInAt', 'desc'))
        : query(
            collection(db, 'qrSessions', sessionId, 'checkins'),
            where('recordedByUid', '==', sanitizeId(userSession.uid))
          );

    return onSnapshot(
      q,
      (snapshot) => {
        const docsWithTs = snapshot.docs.map((d) => {
          const data = d.data();
          const tsMs =
            data.checkedInAt instanceof Timestamp ? data.checkedInAt.toMillis() : Date.now();
          return {
            tsMs,
            item: {
              id: d.id,
              sessionId: data.sessionId,
              classId: data.classId,
              studentId: data.studentId,
              studentName: data.studentName,
              studentRa: data.studentRa,
              scannedByMode: data.scannedByMode,
              recordedByUid: data.recordedByUid,
              recordedByEmail: data.recordedByEmail,
              checkedInAt: formatTimestamp(data.checkedInAt),
            } as QrAttendanceCheckin,
          };
        });
        docsWithTs.sort((a, b) => b.tsMs - a.tsMs);
        onData(docsWithTs.map((x) => x.item));
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, path);
        } catch (wrapped) {
          onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    );
  },

  async recordCheckin(params: {
    session: ClassroomQrSession;
    student: Student;
    mode: 'camera_scan' | 'student_self_checkin' | 'teacher_scan';
    userSession: UserSessionProfile;
  }): Promise<QrAttendanceCheckin> {
    const currentUser = auth.currentUser;
    if (!currentUser) {
      throw new Error('Usuário não autenticado no Firebase.');
    }
    if (!params.session.active) {
      throw new Error('Esta sessão de QR Code foi encerrada.');
    }
    if (
      params.session.schoolId &&
      params.userSession.schoolId &&
      sanitizeId(params.session.schoolId) !== sanitizeId(params.userSession.schoolId)
    ) {
      throw new Error('Esta sessão de QR Code pertence a outra unidade escolar.');
    }

    const checkinId = sanitizeId(`chk-${params.student.id}`);
    const path = `qrSessions/${params.session.id}/checkins/${checkinId}`;

    const safeStudentName = (params.student.name || '').trim().slice(0, 120);
    const safeStudentRa = (params.student.ra || '').trim().slice(0, 40);

    const docData = {
      sessionId: params.session.id,
      classId: (params.session.classId || '').trim().slice(0, 64) || 'class-1',
      studentId: (params.student.id || '').trim().slice(0, 64) || 'std-1',
      studentName: safeStudentName.length >= 2 ? safeStudentName : 'Estudante',
      studentRa: safeStudentRa.length >= 1 ? safeStudentRa : 'S/RA',
      scannedByMode: params.mode,
      recordedByUid: currentUser.uid,
      recordedByEmail: (currentUser.email || params.userSession.email).trim().toLowerCase().slice(0, 160),
      checkedInAt: serverTimestamp(),
    };

    try {
      await setDoc(doc(db, 'qrSessions', params.session.id, 'checkins', checkinId), docData);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }

    return {
      id: checkinId,
      ...docData,
      checkedInAt: new Date().toLocaleTimeString('pt-BR'),
    };
  },

  async removeCheckin(sessionId: string, checkinId: string): Promise<void> {
    const path = `qrSessions/${sessionId}/checkins/${checkinId}`;
    try {
      await deleteDoc(doc(db, 'qrSessions', sessionId, 'checkins', checkinId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  },
};
