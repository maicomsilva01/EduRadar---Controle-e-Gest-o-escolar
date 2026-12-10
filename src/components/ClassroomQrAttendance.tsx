import React, { useState, useEffect, useRef, useCallback } from 'react';
import jsQR from 'jsqr';
import {
  QrCode,
  Camera,
  CameraOff,
  RefreshCw,
  Download,
  Printer,
  CheckCircle2,
  AlertCircle,
  SwitchCamera,
  Upload,
  Power,
  Trash2,
  UserCheck,
  Clock,
  Loader2,
  ScanLine,
} from 'lucide-react';
import {
  Classroom,
  ClassroomQrSession,
  QrAttendanceCheckin,
  Student,
  UserSessionProfile,
} from '../types';
import { QrAttendanceService } from '../services/qrAttendanceService';

interface ClassroomQrAttendanceProps {
  currentClass: Classroom;
  classStudents: Student[];
  attendanceDate: string;
  selectedPeriod?: number;
  subjectName?: string;
  userSession: UserSessionProfile;
  onSyncStudentsPresent: (studentIds: string[]) => void;
}

function playScanSuccessTone() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.exponentialRampToValueAtTime(1174.66, now + 0.12);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.24);
  } catch {
    // Ignore audio context restriction
  }
}

export const ClassroomQrAttendance: React.FC<ClassroomQrAttendanceProps> = ({
  currentClass,
  classStudents,
  attendanceDate,
  selectedPeriod,
  subjectName,
  userSession,
  onSyncStudentsPresent,
}) => {
  const [qrMode, setQrMode] = useState<'generate' | 'scanner'>('generate');
  const [durationMinutes, setDurationMinutes] = useState<number>(50);

  // Firestore sessions & active session
  const [sessions, setSessions] = useState<ClassroomQrSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [checkins, setCheckins] = useState<QrAttendanceCheckin[]>([]);
  const [creatingSession, setCreatingSession] = useState<boolean>(false);
  const [qrImageUrl, setQrImageUrl] = useState<string>('');
  const [studentBadges, setStudentBadges] = useState<Record<string, string>>({});
  const [showStudentBadges, setShowStudentBadges] = useState<boolean>(false);

  // Camera Scanner state
  const [cameraActive, setCameraActive] = useState<boolean>(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [scanFeedback, setScanFeedback] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);
  const [scannedClassPrompt, setScannedClassPrompt] = useState<{
    session: ClassroomQrSession;
    selectedStudentId: string;
  } | null>(null);
  const [manualQrInput, setManualQrInput] = useState<string>('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastDecodedRef = useRef<{ value: string; time: number }>({ value: '', time: 0 });
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Subscribe to QR sessions from Firestore
  useEffect(() => {
    const unsub = QrAttendanceService.subscribeSessions(
      userSession,
      (list) => {
        setSessions(list);
      },
      (err) => {
        console.error('QR sessions subscription error:', err);
      }
    );
    return () => unsub();
  }, [userSession]);

  // Auto-select latest matching session for current classroom & date if none selected
  const activeSession =
    sessions.find((s) => s.id === activeSessionId && s.classId === currentClass.id) ||
    sessions.find(
      (s) => s.classId === currentClass.id && s.date === attendanceDate && s.active
    ) ||
    sessions.find((s) => s.classId === currentClass.id) ||
    null;

  // Generate QR DataURL whenever activeSession changes
  useEffect(() => {
    let cancelled = false;
    if (!activeSession) {
      setQrImageUrl('');
      return;
    }
    const payload = QrAttendanceService.buildClassroomQrPayload(activeSession);
    QrAttendanceService.generateQrDataUrl(payload, 320).then((url) => {
      if (!cancelled) setQrImageUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [activeSession]);

  // Generate individual student QR badges on demand
  useEffect(() => {
    if (!showStudentBadges) return;
    let cancelled = false;
    Promise.all(
      classStudents.map(async (std) => {
        const payload = QrAttendanceService.buildStudentBadgeQrPayload(std);
        const url = await QrAttendanceService.generateQrDataUrl(payload, 180);
        return [std.id, url] as const;
      })
    ).then((entries) => {
      if (!cancelled) {
        setStudentBadges(Object.fromEntries(entries));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [showStudentBadges, classStudents]);

  // Subscribe to check-ins for the active session and sync to parent AttendanceModule roll call
  useEffect(() => {
    if (!activeSession || activeSession.hasPendingWrites) {
      if (!activeSession) setCheckins([]);
      return;
    }

    const unsub = QrAttendanceService.subscribeSessionCheckins(
      activeSession.id,
      userSession,
      (list) => {
        setCheckins(list);
        if (list.length > 0) {
          onSyncStudentsPresent(list.map((c) => c.studentId));
        }
      },
      (err) => {
        console.error('QR checkins subscription error:', err);
      }
    );

    return () => unsub();
  }, [activeSession?.id, activeSession?.hasPendingWrites, userSession, onSyncStudentsPresent]);

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const handleCreateOrRenewSession = async (): Promise<ClassroomQrSession | null> => {
    setCreatingSession(true);
    setScanFeedback(null);
    try {
      const created = await QrAttendanceService.createSession({
        classroom: currentClass,
        date: attendanceDate,
        period: currentClass.mode === 'period' ? selectedPeriod || 1 : 0,
        subject: currentClass.mode === 'period' ? subjectName || '' : '',
        durationMinutes,
        userSession,
      });
      setActiveSessionId(created.id);
      setScanFeedback({
        type: 'success',
        message: `QR Code ativo gerado para ${currentClass.name} (válido por ${durationMinutes} min).`,
      });
      return created;
    } catch (err: unknown) {
      setScanFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Erro ao criar sessão QR.',
      });
      return null;
    } finally {
      setCreatingSession(false);
    }
  };

  const processDecodedQr = useCallback(
    async (rawText: string) => {
      const parsed = QrAttendanceService.parseQrPayload(rawText);

      if (parsed.kind === 'student_badge') {
        const student = classStudents.find((s) => s.id === parsed.studentId);
        if (!student) {
          setScanFeedback({
            type: 'error',
            message: `Carteirinha QR detectada, mas o estudante não pertence à turma ${currentClass.name}.`,
          });
          return;
        }

        let targetSession = activeSession;
        if (!targetSession || !targetSession.active) {
          targetSession = await handleCreateOrRenewSession();
        }
        if (!targetSession) return;

        try {
          await QrAttendanceService.recordCheckin({
            session: targetSession,
            student,
            mode: 'camera_scan',
            userSession,
          });
          playScanSuccessTone();
          onSyncStudentsPresent([student.id]);
          setScanFeedback({
            type: 'success',
            message: `Presença registrada via QR para ${student.name} (RA: ${student.ra}).`,
          });
        } catch (err: unknown) {
          setScanFeedback({
            type: 'error',
            message: err instanceof Error ? err.message : 'Falha ao registrar presença.',
          });
        }
        return;
      }

      if (parsed.kind === 'classroom_session') {
        const matchedSession =
          sessions.find((s) => s.id === parsed.sessionId) ||
          (activeSession && activeSession.id === parsed.sessionId ? activeSession : null);

        if (!matchedSession) {
          setScanFeedback({
            type: 'error',
            message: 'QR Code da turma não encontrado ou pertence a outra unidade/data.',
          });
          return;
        }
        if (!matchedSession.active) {
          setScanFeedback({
            type: 'error',
            message: 'Este QR Code da turma já foi encerrado pelo professor.',
          });
          return;
        }
        if (matchedSession.token !== parsed.token) {
          setScanFeedback({
            type: 'error',
            message: 'Token de segurança do QR Code expirado ou renovado. Escaneie o QR exibido na sala.',
          });
          return;
        }

        playScanSuccessTone();
        setActiveSessionId(matchedSession.id);
        const firstUnchecked =
          classStudents.find((s) => !checkins.some((c) => c.studentId === s.id)) ||
          classStudents[0];
        setScannedClassPrompt({
          session: matchedSession,
          selectedStudentId: firstUnchecked?.id || '',
        });
        setScanFeedback({
          type: 'info',
          message: `QR da turma ${matchedSession.className} validado! Selecione o estudante para confirmar presença.`,
        });
        return;
      }

      setScanFeedback({
        type: 'error',
        message: 'QR Code não reconhecido pelo padrão EduRadar.',
      });
    },
    [
      activeSession,
      checkins,
      classStudents,
      currentClass.name,
      onSyncStudentsPresent,
      sessions,
      userSession,
    ]
  );

  const startCamera = async (overrideFacing?: 'environment' | 'user') => {
    stopCamera();
    setCameraError(null);
    const targetFacing = overrideFacing || facingMode;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError(
        'Seu navegador ou contexto atual não disponibiliza acesso direto à câmera. Use "Ler Imagem QR" ou o simulador ao lado.'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: targetFacing } },
        audio: false,
      });

      streamRef.current = stream;
      setCameraActive(true);

      // Wait for video element to mount/attach
      requestAnimationFrame(() => {
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        video.setAttribute('playsinline', 'true');
        video.play().catch(() => {});

        const scanFrame = () => {
          const v = videoRef.current;
          const canvas = canvasRef.current;
          if (!v || !canvas || !streamRef.current) return;

          if (v.readyState === v.HAVE_ENOUGH_DATA && v.videoWidth > 0 && v.videoHeight > 0) {
            canvas.width = v.videoWidth;
            canvas.height = v.videoHeight;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
              const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const code = jsQR(imageData.data, imageData.width, imageData.height, {
                inversionAttempts: 'dontInvert',
              });
              if (code && code.data) {
                const now = Date.now();
                if (
                  lastDecodedRef.current.value !== code.data ||
                  now - lastDecodedRef.current.time > 3000
                ) {
                  lastDecodedRef.current = { value: code.data, time: now };
                  processDecodedQr(code.data);
                }
              }
            }
          }
          rafRef.current = requestAnimationFrame(scanFrame);
        };

        rafRef.current = requestAnimationFrame(scanFrame);
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('Permission') || msg.includes('NotAllowed')) {
        setCameraError(
          'Permissão de câmera negada pelo navegador. Libere o acesso ou utilize "Ler Imagem QR" abaixo.'
        );
      } else {
        setCameraError(
          'Nenhuma câmera física detectada neste dispositivo. Utilize "Ler Imagem QR" ou o teste rápido.'
        );
      }
      setCameraActive(false);
    }
  };

  const handleUploadQrImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const decoded = jsQR(imageData.data, imageData.width, imageData.height);
        if (decoded && decoded.data) {
          processDecodedQr(decoded.data);
        } else {
          setScanFeedback({
            type: 'error',
            message: 'Não foi possível identificar um QR Code válido nesta imagem.',
          });
        }
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleConfirmStudentSelfCheckin = async () => {
    if (!scannedClassPrompt || !scannedClassPrompt.selectedStudentId) return;
    const student = classStudents.find((s) => s.id === scannedClassPrompt.selectedStudentId);
    if (!student) return;

    try {
      await QrAttendanceService.recordCheckin({
        session: scannedClassPrompt.session,
        student,
        mode: 'student_self_checkin',
        userSession,
      });
      playScanSuccessTone();
      onSyncStudentsPresent([student.id]);
      setScanFeedback({
        type: 'success',
        message: `Check-in confirmado para ${student.name} na turma ${scannedClassPrompt.session.className}!`,
      });
      setScannedClassPrompt(null);
    } catch (err: unknown) {
      setScanFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Erro ao confirmar check-in.',
      });
    }
  };

  const handleDownloadQrPng = (dataUrl: string, filename: string) => {
    if (!dataUrl) return;
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = filename;
    link.click();
  };

  const checkedInStudentIds = new Set(checkins.map((c) => c.studentId));

  return (
    <div className="space-y-6">
      {/* Top Action & Mode Switcher Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-bold text-slate-900">
            Chamada por QR Code da Turma & Câmera
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {currentClass.name} · {currentClass.shift} · Data {attendanceDate} · Gere o QR da sala ou escaneie com a câmera do celular/tablet.
          </p>
        </div>

        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg self-start lg:self-auto">
          <button
            type="button"
            onClick={() => {
              stopCamera();
              setQrMode('generate');
            }}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap ${
              qrMode === 'generate'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <QrCode className="w-3.5 h-3.5" />
            <span>Gerar QR da Turma</span>
          </button>

          <button
            type="button"
            onClick={() => setQrMode('scanner')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap ${
              qrMode === 'scanner'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Camera className="w-3.5 h-3.5" />
            <span>Escanear com Câmera</span>
          </button>
        </div>
      </div>

      {/* Feedback Banner */}
      {scanFeedback && (
        <div
          className={`rounded-xl p-4 border flex items-center justify-between gap-3 ${
            scanFeedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : scanFeedback.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-900'
              : 'bg-sky-50 border-sky-200 text-sky-900'
          }`}
        >
          <div className="flex items-center gap-3 text-xs sm:text-sm font-medium">
            {scanFeedback.type === 'success' ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="w-5 h-5 shrink-0" />
            )}
            <span>{scanFeedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setScanFeedback(null)}
            className="text-xs font-semibold opacity-70 hover:opacity-100"
          >
            Fechar
          </button>
        </div>
      )}

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Generator OR Live Camera Scanner */}
        <div className="lg:col-span-7 space-y-6">
          {qrMode === 'generate' ? (
            <>
              {/* Classroom QR Code Generator Card */}
              <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-2xs space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-4 border-b border-slate-100">
                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-slate-700">
                      Validade do QR Code da Aula
                    </label>
                    <select
                      value={durationMinutes}
                      onChange={(e) => setDurationMinutes(Number(e.target.value))}
                      className="text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-800"
                    >
                      <option value={15}>15 minutos (Entrada rápida)</option>
                      <option value={30}>30 minutos</option>
                      <option value={50}>50 minutos (1 tempo de aula)</option>
                      <option value={240}>4 horas (Turno completo)</option>
                    </select>
                  </div>

                  <button
                    type="button"
                    disabled={creatingSession}
                    onClick={handleCreateOrRenewSession}
                    className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors inline-flex items-center gap-2 shadow-2xs disabled:opacity-60"
                  >
                    {creatingSession ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <QrCode className="w-4 h-4" />
                    )}
                    <span>
                      {activeSession ? 'Gerar Novo QR da Sala' : 'Gerar QR Code da Turma'}
                    </span>
                  </button>
                </div>

                {activeSession && qrImageUrl ? (
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
                    {/* Crisp Printable QR Box */}
                    <div className="md:col-span-6 flex flex-col items-center justify-center p-5 bg-slate-50 border border-slate-200 rounded-xl">
                      <img
                        src={qrImageUrl}
                        alt={`QR Code da turma ${activeSession.className}`}
                        className="w-56 h-56 rounded-lg bg-white p-2 border border-slate-200"
                      />
                      <div className="mt-3 text-center">
                        <div className="text-xs font-bold text-slate-900">
                          {activeSession.className}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                          Token: {activeSession.token} · {activeSession.date}
                        </div>
                      </div>
                    </div>

                    {/* Session Controls */}
                    <div className="md:col-span-6 space-y-4">
                      <div className="space-y-2 text-xs">
                        <div className="flex items-center justify-between py-1.5 border-b border-slate-100">
                          <span className="text-slate-500">Status do QR</span>
                          <span
                            className={`font-semibold ${
                              activeSession.active ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            {activeSession.active ? 'Ativo para Leitura' : 'Encerrado'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between py-1.5 border-b border-slate-100">
                          <span className="text-slate-500">Criado por</span>
                          <span className="font-medium text-slate-800 truncate max-w-[160px]">
                            {activeSession.createdByName}
                          </span>
                        </div>
                        <div className="flex items-center justify-between py-1.5 border-b border-slate-100">
                          <span className="text-slate-500">Check-ins Registrados</span>
                          <span className="font-mono tabular-nums font-bold text-slate-900">
                            {checkins.length} / {classStudents.length}
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            handleDownloadQrPng(
                              qrImageUrl,
                              `qr-chamada-${activeSession.classId}-${activeSession.date}.png`
                            )
                          }
                          className="px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg inline-flex items-center justify-center gap-1.5"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Baixar PNG</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => window.print()}
                          className="px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg inline-flex items-center justify-center gap-1.5"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>Imprimir Cartaz</span>
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            QrAttendanceService.updateSessionStatus(activeSession, {
                              rotateToken: true,
                            })
                          }
                          className="px-3 py-2 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg inline-flex items-center justify-center gap-1.5"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>Renovar Token</span>
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            QrAttendanceService.updateSessionStatus(activeSession, {
                              active: !activeSession.active,
                            })
                          }
                          className={`px-3 py-2 text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 ${
                            activeSession.active
                              ? 'text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200'
                              : 'text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200'
                          }`}
                        >
                          <Power className="w-3.5 h-3.5" />
                          <span>{activeSession.active ? 'Encerrar QR' : 'Reabrir QR'}</span>
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          const payload =
                            QrAttendanceService.buildClassroomQrPayload(activeSession);
                          setQrMode('scanner');
                          processDecodedQr(payload);
                        }}
                        className="w-full py-2 px-3 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors flex items-center justify-center gap-1.5"
                      >
                        <ScanLine className="w-3.5 h-3.5" />
                        <span>Testar Leitura deste QR no Leitor Agora</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="py-10 text-center space-y-3 border border-dashed border-slate-200 rounded-xl bg-slate-50/50">
                    <QrCode className="w-10 h-10 text-slate-400 mx-auto" />
                    <div className="text-sm font-semibold text-slate-800">
                      Nenhum QR Code ativo para {currentClass.name}
                    </div>
                    <p className="text-xs text-slate-500 max-w-md mx-auto">
                      Clique em &ldquo;Gerar QR Code da Turma&rdquo; acima para criar o código da aula no Firestore e liberar a leitura via câmera.
                    </p>
                  </div>
                )}
              </div>

              {/* Individual Student QR Badges */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h4 className="text-sm font-bold text-slate-900">
                      Carteirinhas QR Individuais da Turma
                    </h4>
                    <p className="text-xs text-slate-500">
                      Cada estudante possui um QR exclusivo para leitura rápida na entrada da sala pelo celular do professor.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowStudentBadges((v) => !v)}
                    className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
                  >
                    {showStudentBadges ? 'Ocultar Carteirinhas' : 'Gerar Carteirinhas QR'}
                  </button>
                </div>

                {showStudentBadges && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
                    {classStudents.map((std) => {
                      const badgeUrl = studentBadges[std.id];
                      const isChecked = checkedInStudentIds.has(std.id);
                      return (
                        <div
                          key={std.id}
                          className="border border-slate-200 rounded-lg p-3 flex items-center gap-3 bg-slate-50/60"
                        >
                          {badgeUrl ? (
                            <img
                              src={badgeUrl}
                              alt={`QR ${std.name}`}
                              className="w-16 h-16 rounded border border-slate-200 bg-white p-1 shrink-0"
                            />
                          ) : (
                            <div className="w-16 h-16 rounded bg-slate-200 animate-pulse shrink-0" />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-bold text-slate-900 truncate">
                              {std.name}
                            </div>
                            <div className="text-[11px] font-mono text-slate-500">
                              RA: {std.ra}
                            </div>
                            <div className="flex items-center gap-2 mt-1.5">
                              {badgeUrl && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleDownloadQrPng(badgeUrl, `cracha-qr-${std.ra}.png`)
                                  }
                                  className="text-[11px] font-medium text-slate-600 hover:text-slate-900 underline"
                                >
                                  Baixar PNG
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  processDecodedQr(
                                    QrAttendanceService.buildStudentBadgeQrPayload(std)
                                  )
                                }
                                className={`text-[11px] font-semibold ${
                                  isChecked
                                    ? 'text-emerald-700'
                                    : 'text-emerald-600 hover:text-emerald-800 underline'
                                }`}
                              >
                                {isChecked ? 'Presença Confirmada' : 'Simular Scan'}
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          ) : (
            /* ================= CAMERA SCANNER VIEW ================= */
            <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-2xs space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h4 className="text-sm font-bold text-slate-900">
                    Leitor de Câmera Ao Vivo
                  </h4>
                  <p className="text-xs text-slate-500">
                    Aponte a câmera para o QR Code da Turma ou para a carteirinha QR de um estudante.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {cameraActive ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const nextFacing = facingMode === 'environment' ? 'user' : 'environment';
                          setFacingMode(nextFacing);
                          startCamera(nextFacing);
                        }}
                        className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg inline-flex items-center gap-1.5"
                      >
                        <SwitchCamera className="w-3.5 h-3.5" />
                        <span>Alternar Câmera</span>
                      </button>
                      <button
                        type="button"
                        onClick={stopCamera}
                        className="px-3 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg inline-flex items-center gap-1.5"
                      >
                        <CameraOff className="w-3.5 h-3.5" />
                        <span>Parar Câmera</span>
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => startCamera()}
                      className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg inline-flex items-center gap-1.5 shadow-2xs"
                    >
                      <Camera className="w-4 h-4" />
                      <span>Ativar Câmera do Dispositivo</span>
                    </button>
                  )}
                </div>
              </div>

              {cameraError && (
                <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-lg p-3 text-xs flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>{cameraError}</span>
                </div>
              )}

              {/* Camera Viewport */}
              <div className="relative bg-slate-900 rounded-xl overflow-hidden aspect-video flex items-center justify-center border border-slate-800">
                <video
                  ref={videoRef}
                  muted
                  playsInline
                  className={`w-full h-full object-cover ${cameraActive ? 'block' : 'hidden'}`}
                />
                <canvas ref={canvasRef} className="hidden" />

                {cameraActive ? (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="w-48 h-48 sm:w-56 sm:h-56 border-2 border-emerald-400 rounded-2xl shadow-[0_0_0_9999px_rgba(15,23,42,0.45)] flex items-end justify-center pb-2">
                      <span className="text-[11px] font-medium text-white bg-slate-900/75 px-2.5 py-0.5 rounded">
                        Enquadre o QR Code aqui
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="text-center p-6 space-y-3">
                    <Camera className="w-10 h-10 text-slate-500 mx-auto" />
                    <div className="text-xs text-slate-300 font-medium">
                      Câmera em espera. Clique em &ldquo;Ativar Câmera do Dispositivo&rdquo; para escanear.
                    </div>
                  </div>
                )}
              </div>

              {/* Classroom QR Student Confirmation Prompt (when scanning a classroom QR) */}
              {scannedClassPrompt && (
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-emerald-900">
                      Turma Identificada: {scannedClassPrompt.session.className}
                    </span>
                    <span className="text-[11px] font-mono text-emerald-700">
                      {scannedClassPrompt.session.date}
                    </span>
                  </div>
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <select
                      value={scannedClassPrompt.selectedStudentId}
                      onChange={(e) =>
                        setScannedClassPrompt({
                          ...scannedClassPrompt,
                          selectedStudentId: e.target.value,
                        })
                      }
                      className="flex-1 text-xs font-medium bg-white border border-emerald-300 rounded-lg px-3 py-2 text-slate-900"
                    >
                      {classStudents.map((std) => (
                        <option key={std.id} value={std.id}>
                          {std.name} (RA: {std.ra})
                          {checkedInStudentIds.has(std.id) ? ' — Já confirmado' : ''}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={handleConfirmStudentSelfCheckin}
                      className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg whitespace-nowrap"
                    >
                      Confirmar Presença
                    </button>
                  </div>
                </div>
              )}

              {/* Upload QR Image + Manual Fallback */}
              <div className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleUploadQrImage}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full py-2 px-3 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg inline-flex items-center justify-center gap-1.5"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Ler QR de uma Imagem PNG/Foto</span>
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={manualQrInput}
                    onChange={(e) => setManualQrInput(e.target.value)}
                    placeholder="Colar código EDURADAR|..."
                    className="flex-1 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-slate-800"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (manualQrInput.trim()) {
                        processDecodedQr(manualQrInput.trim());
                        setManualQrInput('');
                      }
                    }}
                    className="px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
                  >
                    Validar
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Right Column: Real-Time QR Check-ins Feed */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div>
              <h4 className="text-sm font-bold text-slate-900">
                Presenças via QR em Tempo Real
              </h4>
              <p className="text-xs text-slate-500">
                Sincronizado automaticamente com a Chamada Rápida
              </p>
            </div>
            <div className="text-right font-mono tabular-nums">
              <span className="text-lg font-bold text-emerald-700">{checkins.length}</span>
              <span className="text-xs text-slate-400"> / {classStudents.length}</span>
            </div>
          </div>

          {checkins.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500 space-y-2">
              <Clock className="w-6 h-6 text-slate-300 mx-auto" />
              <p>Aguardando os primeiros escaneamentos da turma {currentClass.name}.</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
              {checkins.map((chk) => (
                <div
                  key={chk.id}
                  className="py-2.5 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 truncate flex items-center gap-1.5">
                      <UserCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span className="truncate">{chk.studentName}</span>
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                      RA: {chk.studentRa} · {chk.checkedInAt} ·{' '}
                      {chk.scannedByMode === 'student_self_checkin'
                        ? 'Auto Check-in'
                        : 'Scan Câmera'}
                    </div>
                  </div>

                  {activeSession && (
                    <button
                      type="button"
                      onClick={() =>
                        QrAttendanceService.removeCheckin(activeSession.id, chk.id)
                      }
                      title="Remover check-in"
                      className="p-1.5 text-slate-400 hover:text-rose-600 rounded hover:bg-rose-50 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Quick Classroom Roll Call Sync Note */}
          {checkins.length > 0 && (
            <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
              <span className="text-slate-500">
                Estudantes escaneados marcados como Presentes.
              </span>
              <button
                type="button"
                onClick={() => onSyncStudentsPresent(checkins.map((c) => c.studentId))}
                className="font-semibold text-emerald-700 hover:text-emerald-800 whitespace-nowrap"
              >
                Ressincronizar Lista
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
