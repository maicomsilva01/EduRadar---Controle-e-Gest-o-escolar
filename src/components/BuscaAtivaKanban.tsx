import React, { useMemo, useState } from 'react';
import {
  PhoneCall,
  MapPin,
  CheckCircle,
  Clock,
  FileText,
  ExternalLink,
  ChevronRight,
  ChevronLeft,
  Calendar,
  X,
  Navigation,
  ShieldCheck,
  CalendarClock,
  Plus,
  Play,
  Pause,
  Edit3,
  Trash2,
  Bell,
  Search,
  ChevronDown,
  ChevronUp,
  RotateCcw,
} from 'lucide-react';
import {
  BuscaAtivaCase,
  BuscaRecurringExecutionOutcome,
  BuscaRecurringTask,
  KanbanColumnId,
  AbsenceCauseType,
  Student,
  UserSessionProfile,
} from '../types';
import { StorageService } from '../services/storageService';
import { CAUSE_LABELS } from '../data/mockData';
import { buildGoogleMapsTrackingUrl } from '../services/googleMapsService';

interface BuscaAtivaKanbanProps {
  cases: BuscaAtivaCase[];
  students: Student[];
  recurringTasks?: BuscaRecurringTask[];
  userSession?: UserSessionProfile | null;
  onGenerateFicaiForStudent?: (studentId: string) => void;
}

const COLUMNS: { id: KanbanColumnId; title: string; subtitle: string; borderClass: string }[] = [
  { id: 'to_contact', title: '1. A Contatar', subtitle: 'Alerta vermelho disparado', borderClass: 'border-rose-300 bg-rose-50/25' },
  { id: 'contact_attempt', title: '2. Em Tentativa', subtitle: 'Ligações e mensagens enviadas', borderClass: 'border-amber-300 bg-amber-50/25' },
  { id: 'visit_scheduled', title: '3. Visita Domiciliar', subtitle: 'Agentes de campo com GPS', borderClass: 'border-blue-300 bg-blue-50/25' },
  { id: 'external_referral', title: '4. Encaminhamento', subtitle: 'Conselho Tutelar / CRAS / FICAI', borderClass: 'border-purple-300 bg-purple-50/25' },
  { id: 'recovered', title: '5. Vínculo Recuperado', subtitle: 'Monitoramento de 30 dias', borderClass: 'border-emerald-300 bg-emerald-50/25' },
];

const INTERVAL_PRESETS = [
  { days: 3, label: '3 dias' },
  { days: 7, label: '7 dias' },
  { days: 15, label: '15 dias' },
  { days: 30, label: '30 dias' },
];

const QUICK_TASK_PRESETS = [
  {
    title: 'Reavaliar frequência após contato com responsável',
    instructions: 'Checar lista de chamada dos últimos dias letivos e validar se houve retorno efetivo do aluno.',
    intervalDays: 7,
  },
  {
    title: 'Acompanhar compromisso firmado em visita domiciliar',
    instructions: 'Confirmar cumprimento da data combinada de retorno e verificar apoio socioassistencial.',
    intervalDays: 7,
  },
  {
    title: 'Monitoramento contínuo pós-retorno (prevenção de reincidência)',
    instructions: 'Garantir manutenção de frequência acima da meta escolar e conversar com tutor/docente da turma.',
    intervalDays: 15,
  },
  {
    title: 'Conferir devolutiva da Rede de Proteção (CT / CRAS)',
    instructions: 'Acompanhar andamento do protocolo formalizado e registrar retorno institucional no prontuário.',
    intervalDays: 15,
  },
];

const OUTCOME_LABELS: Record<
  BuscaRecurringExecutionOutcome,
  { label: string; hint: string; toneClass: string }
> = {
  improved: {
    label: 'Melhora de Frequência',
    hint: 'Aluno retornou ou reduziu ausências; manter ciclo de acompanhamento.',
    toneClass: 'text-emerald-700',
  },
  stable: {
    label: 'Quadro Estável',
    hint: 'Sem agravamento no período; manter periodicidade de verificação.',
    toneClass: 'text-slate-700',
  },
  worsened: {
    label: 'Piora / Novas Faltas',
    hint: 'Persistência ou aumento de faltas; recomenda-se intensificar intervenção.',
    toneClass: 'text-rose-700',
  },
  escalated: {
    label: 'Encaminhamento à Rede',
    hint: 'Caso escalado para visita de campo, Conselho Tutelar ou CRAS.',
    toneClass: 'text-amber-700',
  },
  recovered: {
    label: 'Vínculo Recuperado',
    hint: 'Frequência regularizada; conclui série e move para Vínculo Recuperado.',
    toneClass: 'text-emerald-800',
  },
};

function toLocalYmd(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDaysYmdLocal(days: number): string {
  const dt = new Date();
  dt.setDate(dt.getDate() + days);
  return toLocalYmd(dt);
}

function formatIsoToBr(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleDateString('pt-BR');
}

function computeDueMeta(task: BuscaRecurringTask): {
  bucket: 'overdue' | 'today' | 'upcoming' | 'paused' | 'completed' | 'cancelled';
  diffDays: number;
  label: string;
  toneClass: string;
} {
  if (task.status === 'paused') {
    return {
      bucket: 'paused',
      diffDays: 0,
      label: `Pausada · previsto ${formatIsoToBr(task.nextDueAtIso)}`,
      toneClass: 'text-slate-500',
    };
  }
  if (task.status === 'completed') {
    return {
      bucket: 'completed',
      diffDays: 0,
      label: `Concluída (${task.completedCycles} ciclo${task.completedCycles === 1 ? '' : 's'})`,
      toneClass: 'text-emerald-700',
    };
  }
  if (task.status === 'cancelled') {
    return {
      bucket: 'cancelled',
      diffDays: 0,
      label: 'Cancelada',
      toneClass: 'text-slate-400',
    };
  }

  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const due = new Date(task.nextDueAtIso);
  const startDue = new Date(due.getFullYear(), due.getMonth(), due.getDate()).getTime();
  const diffDays = Math.round((startDue - startToday) / (1000 * 60 * 60 * 24));

  if (diffDays < 0) {
    const overdueDays = Math.abs(diffDays);
    return {
      bucket: 'overdue',
      diffDays,
      label: `Vencida há ${overdueDays} dia${overdueDays === 1 ? '' : 's'}`,
      toneClass: 'text-rose-700 font-semibold',
    };
  }
  if (diffDays === 0) {
    return {
      bucket: 'today',
      diffDays: 0,
      label: 'Vence hoje',
      toneClass: 'text-amber-700 font-semibold',
    };
  }
  return {
    bucket: 'upcoming',
    diffDays,
    label: `Em ${diffDays} dia${diffDays === 1 ? '' : 's'}`,
    toneClass: 'text-slate-600',
  };
}

export const BuscaAtivaKanban: React.FC<BuscaAtivaKanbanProps> = ({
  cases,
  students,
  recurringTasks: propRecurringTasks,
  userSession,
  onGenerateFicaiForStudent,
}) => {
  const recurringTasks = propRecurringTasks ?? StorageService.getBuscaRecurringTasks();

  const [activeView, setActiveView] = useState<'kanban' | 'schedule'>('kanban');
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);
  const [causeFilter, setCauseFilter] = useState<string>('all');

  // Schedule filters
  const [scheduleFilter, setScheduleFilter] = useState<
    'all' | 'due' | 'upcoming' | 'paused' | 'completed'
  >('all');
  const [scheduleSearch, setScheduleSearch] = useState<string>('');
  const [expandedHistoryTaskId, setExpandedHistoryTaskId] = useState<string | null>(null);

  // Modal for new contact attempt
  const [contactModalCase, setContactModalCase] = useState<BuscaAtivaCase | null>(null);
  const [contactType, setContactType] = useState<'whatsapp' | 'call' | 'in_person' | 'letter'>('call');
  const [contactPerson, setContactPerson] = useState<string>('');
  const [contactResult, setContactResult] = useState<'success' | 'no_answer' | 'invalid_number' | 'promised_return'>('success');
  const [contactNotes, setContactNotes] = useState<string>('');

  // Modal for Home Visit Registration
  const [visitModalCase, setVisitModalCase] = useState<BuscaAtivaCase | null>(null);
  const [visitDate, setVisitDate] = useState<string>(new Date().toISOString().split('T')[0] + ' 14:00');
  const [visitAgent, setVisitAgent] = useState<string>('Dra. Carla Antunes (Assistente Social)');
  const [visitReport, setVisitReport] = useState<string>('');
  const [visitCause, setVisitCause] = useState<AbsenceCauseType>('transport_failure');
  const [agreedReturnDate, setAgreedReturnDate] = useState<string>('');

  // Modal for External Referral
  const [referralModalCase, setReferralModalCase] = useState<BuscaAtivaCase | null>(null);
  const [referralOrg, setReferralOrg] = useState<'Conselho Tutelar' | 'CRAS' | 'CREAS' | 'UBS' | 'FICAI / Promotoria'>('Conselho Tutelar');
  const [referralProtocol, setReferralProtocol] = useState<string>(`CT-2026/${Math.floor(1000 + Math.random() * 9000)}`);
  const [referralNotes, setReferralNotes] = useState<string>('');

  // Modal for Create / Edit Recurring Task
  const [taskModalOpen, setTaskModalOpen] = useState<boolean>(false);
  const [editingTask, setEditingTask] = useState<BuscaRecurringTask | null>(null);
  const [taskCaseId, setTaskCaseId] = useState<string>('');
  const [taskTitle, setTaskTitle] = useState<string>('');
  const [taskInstructions, setTaskInstructions] = useState<string>('');
  const [taskIntervalDays, setTaskIntervalDays] = useState<number>(7);
  const [taskNextDueYmd, setTaskNextDueYmd] = useState<string>(addDaysYmdLocal(7));
  const [taskDueManuallyEdited, setTaskDueManuallyEdited] = useState<boolean>(false);
  const [taskAssignedTo, setTaskAssignedTo] = useState<string>('');
  const [taskPriority, setTaskPriority] = useState<'critical' | 'high' | 'medium'>('high');
  const [taskHasMaxCycles, setTaskHasMaxCycles] = useState<boolean>(false);
  const [taskMaxCycles, setTaskMaxCycles] = useState<number>(4);
  const [taskNotifyPush, setTaskNotifyPush] = useState<boolean>(true);
  const [taskFormError, setTaskFormError] = useState<string | null>(null);

  // Modal for Executing Reevaluation Cycle
  const [executeTask, setExecuteTask] = useState<BuscaRecurringTask | null>(null);
  const [execOutcome, setExecOutcome] = useState<BuscaRecurringExecutionOutcome>('improved');
  const [execNotes, setExecNotes] = useState<string>('');
  const [execNextColumn, setExecNextColumn] = useState<KanbanColumnId | ''>('');
  const [execCustomInterval, setExecCustomInterval] = useState<number>(7);
  const [execFinishSeries, setExecFinishSeries] = useState<boolean>(false);

  // Feedback banner
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const selectedCaseDetail = useMemo(
    () => (selectedCaseId ? cases.find((c) => c.id === selectedCaseId) || null : null),
    [cases, selectedCaseId]
  );

  const filteredCases = useMemo(() => {
    return cases.filter((c) => {
      if (causeFilter !== 'all' && c.primaryCause !== causeFilter) return false;
      return true;
    });
  }, [cases, causeFilter]);

  const studentMap = useMemo(() => new Map(students.map((s) => [s.id, s])), [students]);
  const caseMap = useMemo(() => new Map(cases.map((c) => [c.id, c])), [cases]);

  const recurringSummary = useMemo(() => {
    let activeCount = 0;
    let overdueCount = 0;
    let dueTodayCount = 0;
    let upcoming7dCount = 0;
    let totalCyclesCompleted = 0;

    recurringTasks.forEach((t) => {
      totalCyclesCompleted += t.completedCycles || 0;
      const meta = computeDueMeta(t);
      if (t.status === 'active') {
        activeCount++;
        if (meta.bucket === 'overdue') overdueCount++;
        else if (meta.bucket === 'today') dueTodayCount++;
        else if (meta.diffDays > 0 && meta.diffDays <= 7) upcoming7dCount++;
      }
    });

    return {
      activeCount,
      overdueCount,
      dueTodayCount,
      dueOrOverdueCount: overdueCount + dueTodayCount,
      upcoming7dCount,
      totalCyclesCompleted,
    };
  }, [recurringTasks]);

  const activeTaskByCaseId = useMemo(() => {
    const map = new Map<string, BuscaRecurringTask>();
    recurringTasks.forEach((t) => {
      if (t.status === 'active' || t.status === 'paused') {
        const current = map.get(t.caseId);
        if (!current) {
          map.set(t.caseId, t);
        } else if (current.status === 'paused' && t.status === 'active') {
          map.set(t.caseId, t);
        }
      }
    });
    return map;
  }, [recurringTasks]);

  const filteredRecurringTasks = useMemo(() => {
    const q = scheduleSearch.trim().toLowerCase();
    return recurringTasks.filter((task) => {
      const meta = computeDueMeta(task);
      if (scheduleFilter === 'due' && meta.bucket !== 'overdue' && meta.bucket !== 'today') {
        return false;
      }
      if (scheduleFilter === 'upcoming' && meta.bucket !== 'upcoming') {
        return false;
      }
      if (scheduleFilter === 'paused' && task.status !== 'paused') {
        return false;
      }
      if (
        scheduleFilter === 'completed' &&
        task.status !== 'completed' &&
        task.status !== 'cancelled'
      ) {
        return false;
      }
      if (q) {
        const hay = `${task.studentName} ${task.title} ${task.assignedTo} ${task.grade}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [recurringTasks, scheduleFilter, scheduleSearch]);

  const nextDueTask = useMemo(() => {
    return recurringTasks.find((t) => {
      const m = computeDueMeta(t);
      return t.status === 'active' && (m.bucket === 'overdue' || m.bucket === 'today');
    });
  }, [recurringTasks]);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 4500);
  };

  const openCreateTaskModal = (preselectedCase?: BuscaAtivaCase) => {
    const targetCase = preselectedCase || cases[0] || null;
    setEditingTask(null);
    setTaskCaseId(targetCase?.id || '');
    setTaskTitle('');
    setTaskInstructions('');
    setTaskIntervalDays(7);
    setTaskNextDueYmd(addDaysYmdLocal(7));
    setTaskDueManuallyEdited(false);
    setTaskAssignedTo(
      userSession?.displayName ||
        targetCase?.assignedTo ||
        'Equipe de Busca Ativa'
    );
    setTaskPriority(targetCase?.priority || 'high');
    setTaskHasMaxCycles(false);
    setTaskMaxCycles(4);
    setTaskNotifyPush(true);
    setTaskFormError(null);
    setTaskModalOpen(true);
  };

  const openEditTaskModal = (task: BuscaRecurringTask) => {
    setEditingTask(task);
    setTaskCaseId(task.caseId);
    setTaskTitle(task.title);
    setTaskInstructions(task.instructions);
    setTaskIntervalDays(task.intervalDays);
    setTaskNextDueYmd(toLocalYmd(new Date(task.nextDueAtIso)));
    setTaskDueManuallyEdited(true);
    setTaskAssignedTo(task.assignedTo);
    setTaskPriority(task.priority);
    setTaskHasMaxCycles(typeof task.maxCycles === 'number' && task.maxCycles > 0);
    setTaskMaxCycles(task.maxCycles || 4);
    setTaskNotifyPush(task.notifyPush);
    setTaskFormError(null);
    setTaskModalOpen(true);
  };

  const openExecuteModal = (task: BuscaRecurringTask) => {
    setExecuteTask(task);
    setExecOutcome('improved');
    setExecNotes('');
    setExecNextColumn('');
    setExecCustomInterval(task.intervalDays);
    setExecFinishSeries(false);
  };

  const handleIntervalChange = (days: number) => {
    const safeDays = Math.min(180, Math.max(1, Math.round(days || 1)));
    setTaskIntervalDays(safeDays);
    if (!editingTask && !taskDueManuallyEdited) {
      setTaskNextDueYmd(addDaysYmdLocal(safeDays));
    }
  };

  const handleSaveTaskModal = () => {
    if (!taskCaseId) {
      setTaskFormError('Selecione um caso ativo de Busca Ativa.');
      return;
    }
    if (taskTitle.trim().length < 2) {
      setTaskFormError('Informe um título ou objetivo claro para o lembrete.');
      return;
    }
    const safeInterval = Math.min(180, Math.max(1, Math.round(Number(taskIntervalDays) || 7)));

    if (editingTask) {
      StorageService.updateBuscaRecurringTask(editingTask.id, {
        title: taskTitle.trim(),
        instructions: taskInstructions.trim(),
        intervalDays: safeInterval,
        nextDueAtIso: new Date(`${taskNextDueYmd}T09:00:00`).toISOString(),
        assignedTo: taskAssignedTo.trim() || 'Equipe de Busca Ativa',
        priority: taskPriority,
        notifyPush: taskNotifyPush,
        maxCycles: taskHasMaxCycles ? Math.max(1, Math.round(taskMaxCycles)) : null,
      });
      showToast(`Lembrete recorrente de ${editingTask.studentName} atualizado.`);
    } else {
      const created = StorageService.createBuscaRecurringTask({
        caseId: taskCaseId,
        title: taskTitle.trim(),
        instructions: taskInstructions.trim(),
        intervalDays: safeInterval,
        firstDueDateYmd: taskNextDueYmd,
        assignedTo: taskAssignedTo.trim() || 'Equipe de Busca Ativa',
        createdBy: userSession?.displayName || 'Operador Busca Ativa',
        createdByUid: userSession?.uid,
        priority: taskPriority,
        notifyPush: taskNotifyPush,
        maxCycles: taskHasMaxCycles ? Math.max(1, Math.round(taskMaxCycles)) : null,
      });
      if (created) {
        showToast(
          `Reavaliação agendada para ${created.studentName} (a cada ${created.intervalDays} dias · início ${formatIsoToBr(
            created.nextDueAtIso
          )}).`
        );
      }
    }

    setTaskModalOpen(false);
    setEditingTask(null);
  };

  const handleConfirmExecuteCycle = () => {
    if (!executeTask) return;
    const { task: updated, nextDueAtIso } = StorageService.completeBuscaRecurringCycle(
      executeTask.id,
      {
        outcome: execOutcome,
        notes: execNotes,
        executedBy: userSession?.displayName || 'Equipe de Busca Ativa',
        nextColumnId: execNextColumn || undefined,
        customNextIntervalDays: execCustomInterval,
        finishSeries: execFinishSeries,
      }
    );

    if (updated) {
      if (nextDueAtIso) {
        showToast(
          `Ciclo #${updated.completedCycles} registrado. Próxima reavaliação agendada para ${formatIsoToBr(
            nextDueAtIso
          )}.`
        );
      } else {
        showToast(
          `Reavaliação de ${updated.studentName} concluída e série de acompanhamento encerrada.`
        );
      }
    }
    setExecuteTask(null);
  };

  // Move case directly to column
  const handleMoveCase = (caseId: string, colId: KanbanColumnId) => {
    StorageService.moveBuscaCase(caseId, colId);
  };

  // Submit Contact Attempt
  const handleSaveContactAttempt = () => {
    if (!contactModalCase) return;
    const std = studentMap.get(contactModalCase.studentId);
    StorageService.addContactAttempt(contactModalCase.id, {
      date:
        new Date().toLocaleDateString('pt-BR') +
        ' ' +
        new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
      type: contactType,
      contactPerson: contactPerson || std?.guardianName || 'Responsável Legal',
      result: contactResult,
      notes: contactNotes || 'Tentativa de contato registrada.',
      registeredBy: userSession?.displayName || 'Equipe de Acompanhamento',
    });
    setContactModalCase(null);
    setContactNotes('');
  };

  const openVisitModal = (c: BuscaAtivaCase) => {
    setVisitReport('');
    setAgreedReturnDate('');
    setVisitModalCase(c);
  };

  // Save Home Visit
  const handleSaveHomeVisit = () => {
    if (!visitModalCase) return;

    StorageService.addHomeVisit(visitModalCase.id, {
      scheduledDate: visitDate,
      completedDate: new Date().toISOString().split('T')[0],
      agentName: visitAgent,
      status: 'completed',
      familyReport:
        visitReport ||
        'Visita domiciliar realizada com êxito. Diálogo estabelecido com a família.',
      causeType: visitCause,
      agreedReturnDate: agreedReturnDate || undefined,
    });

    setVisitModalCase(null);
    setVisitReport('');
  };

  // Save External Referral
  const handleSaveExternalReferral = () => {
    if (!referralModalCase) return;
    StorageService.setExternalReferral(
      referralModalCase.id,
      referralOrg,
      referralProtocol,
      referralNotes || 'Encaminhamento formalizado com envio de histórico pedagógico.'
    );
    setReferralModalCase(null);
    setReferralNotes('');
  };

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">CRM de Busca Ativa Escolar</h2>
            <p className="text-xs text-slate-500">
              Fluxo intersetorial de recuperação do vínculo e agendamento recorrente de reavaliações de casos em risco.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Segmented Switcher */}
            <div className="inline-flex bg-slate-100 p-1 rounded-lg border border-slate-200">
              <button
                type="button"
                onClick={() => setActiveView('kanban')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  activeView === 'kanban'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Quadro Kanban (<span className="font-mono tabular-nums">{cases.length}</span>)
              </button>
              <button
                type="button"
                onClick={() => setActiveView('schedule')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                  activeView === 'schedule'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <CalendarClock className="w-3.5 h-3.5 text-emerald-600" />
                <span>Agenda Recorrente</span>
                <span
                  className={`font-mono tabular-nums text-[11px] ${
                    recurringSummary.dueOrOverdueCount > 0
                      ? 'text-rose-600 font-bold'
                      : 'text-slate-500'
                  }`}
                >
                  {recurringSummary.activeCount}
                </span>
              </button>
            </div>

            {activeView === 'kanban' && (
              <select
                value={causeFilter}
                onChange={(e) => setCauseFilter(e.target.value)}
                aria-label="Filtrar por causa da ausência"
                className="text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 text-slate-800 focus:outline-none"
              >
                <option value="all">Todas as Causas</option>
                {Object.entries(CAUSE_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => openCreateTaskModal()}
              disabled={cases.length === 0}
              className="px-3.5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 disabled:cursor-not-allowed rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Agendar Reavaliação</span>
            </button>
          </div>
        </div>

        {/* Intersectoral Protocol Legend (only in Kanban view) */}
        {activeView === 'kanban' && (
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 pt-3 border-t border-slate-100">
            <span className="font-semibold text-slate-700">Etapas do Protocolo:</span>
            <span>1. Triagem Automática</span>
            <span aria-hidden="true">·</span>
            <span>2. Contato com Família</span>
            <span aria-hidden="true">·</span>
            <span>3. Visita de Campo com GPS</span>
            <span aria-hidden="true">·</span>
            <span>4. Rede de Proteção (Conselho/CRAS)</span>
            <span aria-hidden="true">·</span>
            <span>5. Monitoramento de 30 Dias</span>
          </div>
        )}
      </div>

      {/* Feedback Toast */}
      {toastMessage && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 flex items-center justify-between gap-3 text-xs text-emerald-950">
          <div className="flex items-center gap-2 font-medium">
            <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{toastMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setToastMessage(null)}
            className="text-emerald-700 hover:text-emerald-900 p-0.5"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Actionable Due / Overdue Recurring Tasks Strip */}
      {recurringSummary.dueOrOverdueCount > 0 && (
        <div
          className={`rounded-xl border px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs ${
            recurringSummary.overdueCount > 0
              ? 'bg-rose-50/70 border-rose-200 text-rose-950'
              : 'bg-amber-50/70 border-amber-200 text-amber-950'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <Bell
              className={`w-4 h-4 shrink-0 ${
                recurringSummary.overdueCount > 0 ? 'text-rose-600' : 'text-amber-600'
              }`}
            />
            <div>
              <span className="font-bold font-mono tabular-nums">
                {recurringSummary.dueOrOverdueCount}
              </span>{' '}
              <span className="font-semibold">
                reavaliação(ões) recorrente(s) aguardando execução
              </span>
              <span className="text-slate-600 ml-1.5 font-mono tabular-nums">
                ({recurringSummary.overdueCount} vencida(s) · {recurringSummary.dueTodayCount} para hoje)
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {nextDueTask && (
              <button
                type="button"
                onClick={() => openExecuteModal(nextDueTask)}
                className="px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Reavaliar {nextDueTask.studentName.split(' ')[0]} Agora
              </button>
            )}
            {activeView === 'kanban' && (
              <button
                type="button"
                onClick={() => {
                  setScheduleFilter('due');
                  setActiveView('schedule');
                }}
                className="px-3 py-1.5 text-xs font-semibold bg-white border border-slate-200 text-slate-800 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Abrir Fila de Reavaliações
              </button>
            )}
          </div>
        </div>
      )}

      {/* VIEW 1: KANBAN BOARD */}
      {activeView === 'kanban' && (
        <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-4 items-start">
          {COLUMNS.map((col, colIdx) => {
            const colCases = filteredCases.filter((c) => c.columnId === col.id);

            return (
              <div
                key={col.id}
                className={`rounded-xl border flex flex-col max-h-[85vh] bg-slate-50/50 ${col.borderClass}`}
              >
                {/* Column Header */}
                <div className="p-3 border-b border-slate-200/70 bg-white/85 rounded-t-xl">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold text-slate-900">{col.title}</h3>
                    <span className="text-xs font-mono tabular-nums font-bold text-slate-600">
                      {colCases.length}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">{col.subtitle}</p>
                </div>

                {/* Column Cards */}
                <div className="p-2 space-y-2 overflow-y-auto min-h-[220px]">
                  {colCases.length === 0 ? (
                    <div className="py-8 text-center text-[11px] text-slate-400 italic">
                      Nenhum caso nesta etapa
                    </div>
                  ) : (
                    colCases.map((c) => {
                      const student = studentMap.get(c.studentId);
                      const cause = c.primaryCause ? CAUSE_LABELS[c.primaryCause] : null;
                      const linkedTask = activeTaskByCaseId.get(c.id);
                      const taskMeta = linkedTask ? computeDueMeta(linkedTask) : null;

                      return (
                        <div
                          key={c.id}
                          className="bg-white border border-slate-200 rounded-lg p-3 shadow-2xs hover:border-slate-300 transition-colors space-y-2.5"
                        >
                          {/* Student Name & Grade */}
                          <div>
                            <div className="flex items-start justify-between gap-1.5">
                              <h4
                                onClick={() => setSelectedCaseId(c.id)}
                                className="text-xs font-bold text-slate-900 hover:text-emerald-700 cursor-pointer line-clamp-1"
                              >
                                {c.studentName}
                              </h4>
                              {c.priority === 'critical' && (
                                <span className="text-[9px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-1.5 py-0.5 rounded shrink-0">
                                  CRÍTICO
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                              {c.grade} {student && `· Freq: ${student.attendanceRate}%`}
                            </p>
                          </div>

                          {/* Cause Label */}
                          {cause && (
                            <div className="text-[11px] font-medium text-slate-700">
                              Causa: {cause.label}
                            </div>
                          )}

                          {/* Context note */}
                          {c.notes && (
                            <p className="text-[11px] text-slate-600 line-clamp-2 bg-slate-50 p-1.5 rounded">
                              {c.notes}
                            </p>
                          )}

                          {/* Status detail */}
                          {col.id === 'recovered' && c.monitoringRemainingDays !== undefined && (
                            <div className="bg-emerald-50/70 border border-emerald-200 rounded p-1.5 text-center">
                              <span className="text-[10px] font-semibold text-emerald-800 block">
                                Em Monitoramento Ativo
                              </span>
                              <span className="text-xs font-mono tabular-nums font-bold text-emerald-900">
                                {c.monitoringRemainingDays} dias restantes
                              </span>
                            </div>
                          )}

                          {col.id === 'external_referral' && c.externalReferralOrg && (
                            <div className="bg-purple-50/70 border border-purple-200 rounded p-1.5 text-[10px] text-purple-900">
                              <span className="font-bold block">{c.externalReferralOrg}</span>
                              <span className="font-mono tabular-nums text-[10px] text-purple-700">
                                Prot: {c.externalReferralProtocol}
                              </span>
                            </div>
                          )}

                          {/* Compact Recurring Reminder Strip */}
                          {linkedTask && taskMeta ? (
                            <button
                              type="button"
                              onClick={() => openExecuteModal(linkedTask)}
                              title="Clique para registrar a reavaliação ou gerenciar este lembrete"
                              className="w-full text-left flex items-center justify-between gap-1.5 pt-2 border-t border-slate-100 text-[11px] hover:bg-slate-50 rounded px-1 py-0.5 transition-colors"
                            >
                              <span className={`flex items-center gap-1 truncate ${taskMeta.toneClass}`}>
                                <Clock className="w-3 h-3 shrink-0" />
                                <span className="truncate">{taskMeta.label}</span>
                              </span>
                              <span className="font-mono tabular-nums text-[10px] text-slate-400 shrink-0">
                                {linkedTask.intervalDays}d
                              </span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openCreateTaskModal(c)}
                              className="w-full text-left flex items-center gap-1 pt-2 border-t border-slate-100 text-[11px] text-slate-400 hover:text-emerald-700 transition-colors"
                            >
                              <CalendarClock className="w-3 h-3 shrink-0" />
                              <span>Agendar reavaliação periódica</span>
                            </button>
                          )}

                          {/* Card Actions Footer */}
                          <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs">
                            {colIdx > 0 ? (
                              <button
                                type="button"
                                onClick={() => handleMoveCase(c.id, COLUMNS[colIdx - 1].id)}
                                title="Retornar etapa anterior"
                                className="p-1 text-slate-400 hover:text-slate-700 rounded hover:bg-slate-100"
                              >
                                <ChevronLeft className="w-3.5 h-3.5" />
                              </button>
                            ) : (
                              <div className="w-4" />
                            )}

                            {col.id === 'to_contact' && (
                              <button
                                type="button"
                                onClick={() => setContactModalCase(c)}
                                className="px-2 py-1 text-[11px] font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded flex items-center gap-1"
                              >
                                <PhoneCall className="w-3 h-3" />
                                <span>Contatar</span>
                              </button>
                            )}

                            {col.id === 'contact_attempt' && (
                              <button
                                type="button"
                                onClick={() => openVisitModal(c)}
                                className="px-2 py-1 text-[11px] font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded flex items-center gap-1"
                              >
                                <MapPin className="w-3 h-3" />
                                <span>Agendar Visita</span>
                              </button>
                            )}

                            {col.id === 'visit_scheduled' && (
                              <button
                                type="button"
                                onClick={() => setReferralModalCase(c)}
                                className="px-2 py-1 text-[11px] font-medium text-purple-700 bg-purple-50 hover:bg-purple-100 rounded flex items-center gap-1"
                              >
                                <FileText className="w-3 h-3" />
                                <span>Encaminhar</span>
                              </button>
                            )}

                            {col.id === 'external_referral' && (
                              <button
                                type="button"
                                onClick={() => handleMoveCase(c.id, 'recovered')}
                                className="px-2 py-1 text-[11px] font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded flex items-center gap-1"
                              >
                                <ShieldCheck className="w-3 h-3" />
                                <span>Recuperado</span>
                              </button>
                            )}

                            {col.id === 'recovered' && (
                              <span className="text-[10px] text-emerald-700 font-semibold flex items-center gap-0.5">
                                <CheckCircle className="w-3 h-3 text-emerald-600" />
                                <span>Sucesso</span>
                              </span>
                            )}

                            {colIdx < COLUMNS.length - 1 ? (
                              <button
                                type="button"
                                onClick={() => handleMoveCase(c.id, COLUMNS[colIdx + 1].id)}
                                title="Avançar para próxima etapa"
                                className="p-1 text-slate-400 hover:text-slate-700 rounded hover:bg-slate-100"
                              >
                                <ChevronRight className="w-3.5 h-3.5" />
                              </button>
                            ) : (
                              <div className="w-4" />
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* VIEW 2: RECURRING TASKS AGENDA */}
      {activeView === 'schedule' && (
        <div className="space-y-4">
          {/* 4-Column Flat Metric Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Lembretes Ativos
              </div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {recurringSummary.activeCount}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Monitoramentos em execução
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Vencidos ou Para Hoje
              </div>
              <div
                className={`mt-1 text-2xl font-bold font-mono tabular-nums ${
                  recurringSummary.dueOrOverdueCount > 0 ? 'text-rose-600' : 'text-slate-900'
                }`}
              >
                {recurringSummary.dueOrOverdueCount}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
                {recurringSummary.overdueCount} vencida(s) · {recurringSummary.dueTodayCount} hoje
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Próximos 7 Dias
              </div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {recurringSummary.upcoming7dCount}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Reavaliações programadas
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Ciclos Concluídos
              </div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-700">
                {recurringSummary.totalCyclesCompleted}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Reavaliações registradas
              </div>
            </div>
          </div>

          {/* Filter Toolbar + Table Container */}
          <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { id: 'all', label: 'Todos' },
                  { id: 'due', label: 'Vencidos e Hoje' },
                  { id: 'upcoming', label: 'Agendados' },
                  { id: 'paused', label: 'Pausados' },
                  { id: 'completed', label: 'Concluídos' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setScheduleFilter(tab.id as typeof scheduleFilter)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                      scheduleFilter === tab.id
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="relative w-full lg:w-72">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={scheduleSearch}
                  onChange={(e) => setScheduleSearch(e.target.value)}
                  placeholder="Buscar aluno, tarefa ou responsável..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            {filteredRecurringTasks.length === 0 ? (
              <div className="py-12 px-6 text-center space-y-3">
                <CalendarClock className="w-8 h-8 text-slate-300 mx-auto" />
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-slate-800">
                    {recurringTasks.length === 0
                      ? 'Nenhuma tarefa recorrente agendada ainda'
                      : 'Nenhum lembrete encontrado neste filtro'}
                  </p>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    {recurringTasks.length === 0
                      ? 'Configure lembretes periódicos (3, 7, 15 ou 30 dias) para reavaliar automaticamente a frequência dos alunos na Busca Ativa.'
                      : 'Altere o filtro acima ou limpe a busca para visualizar os demais agendamentos.'}
                  </p>
                </div>
                {cases.length > 0 && recurringTasks.length === 0 && (
                  <button
                    type="button"
                    onClick={() => openCreateTaskModal()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 rounded-lg"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Criar Primeiro Agendamento Recorrente</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {filteredRecurringTasks.map((task) => {
                  const meta = computeDueMeta(task);
                  const student = studentMap.get(task.studentId);
                  const linkedCase = caseMap.get(task.caseId);
                  const isExpanded = expandedHistoryTaskId === task.id;
                  const cycleLabel = task.maxCycles
                    ? `Ciclo ${task.completedCycles}/${task.maxCycles}`
                    : `${task.completedCycles} ciclo${task.completedCycles === 1 ? '' : 's'}`;

                  return (
                    <div key={task.id} className="p-4 hover:bg-slate-50/60 transition-colors space-y-3">
                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                        {/* Left info */}
                        <div className="space-y-1 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => linkedCase && setSelectedCaseId(linkedCase.id)}
                              className="text-sm font-bold text-slate-900 hover:text-emerald-700 text-left truncate"
                            >
                              {task.studentName}
                            </button>
                            <span className="text-xs text-slate-400">·</span>
                            <span className="text-xs text-slate-600">{task.grade}</span>
                            {student && (
                              <>
                                <span className="text-xs text-slate-400">·</span>
                                <span
                                  className={`text-xs font-mono tabular-nums font-semibold ${
                                    student.attendanceRate < 80
                                      ? 'text-rose-600'
                                      : 'text-emerald-700'
                                  }`}
                                >
                                  Freq: {student.attendanceRate}%
                                </span>
                              </>
                            )}
                          </div>

                          <div className="text-xs font-semibold text-slate-800">{task.title}</div>
                          {task.instructions && (
                            <p className="text-xs text-slate-500 line-clamp-2">{task.instructions}</p>
                          )}

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-[11px] text-slate-500">
                            <span className="font-mono tabular-nums">
                              A cada {task.intervalDays} dia{task.intervalDays === 1 ? '' : 's'}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">{cycleLabel}</span>
                            <span aria-hidden="true">·</span>
                            <span>Responsável: {task.assignedTo}</span>
                            {task.notifyPush && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="inline-flex items-center gap-1 text-slate-600">
                                  <Bell className="w-3 h-3 text-emerald-600" />
                                  <span>Alerta ativo</span>
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        {/* Right status + actions */}
                        <div className="flex flex-col sm:flex-row sm:items-center gap-3 shrink-0">
                          <div className="sm:text-right">
                            <div className={`text-xs ${meta.toneClass}`}>{meta.label}</div>
                            <div className="text-[11px] font-mono tabular-nums text-slate-500">
                              Próxima: {formatIsoToBr(task.nextDueAtIso)}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            {(task.status === 'active' || task.status === 'paused') && (
                              <button
                                type="button"
                                onClick={() => openExecuteModal(task)}
                                className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1"
                              >
                                <CheckCircle className="w-3.5 h-3.5" />
                                <span>Reavaliar</span>
                              </button>
                            )}

                            {(task.status === 'active' || task.status === 'paused') && (
                              <button
                                type="button"
                                onClick={() => StorageService.togglePauseBuscaRecurringTask(task.id)}
                                title={task.status === 'active' ? 'Pausar recorrência' : 'Retomar recorrência'}
                                className="p-1.5 text-slate-600 hover:text-slate-900 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg"
                              >
                                {task.status === 'active' ? (
                                  <Pause className="w-3.5 h-3.5" />
                                ) : (
                                  <Play className="w-3.5 h-3.5 text-emerald-600" />
                                )}
                              </button>
                            )}

                            {task.status === 'active' && meta.bucket === 'upcoming' && (
                              <button
                                type="button"
                                onClick={() => {
                                  StorageService.triggerBuscaRecurringTaskDueNow(task.id);
                                  showToast(`Lembrete disparado para ${task.studentName}.`);
                                }}
                                title="Disparar lembrete agora (simular vencimento)"
                                className="p-1.5 text-slate-600 hover:text-amber-700 bg-white border border-slate-200 hover:bg-amber-50 rounded-lg"
                              >
                                <Bell className="w-3.5 h-3.5" />
                              </button>
                            )}

                            {task.status !== 'completed' && task.status !== 'cancelled' && (
                              <button
                                type="button"
                                onClick={() => openEditTaskModal(task)}
                                title="Editar agendamento"
                                className="p-1.5 text-slate-600 hover:text-slate-900 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                            )}

                            {task.executions.length > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedHistoryTaskId(isExpanded ? null : task.id)
                                }
                                className="px-2 py-1.5 text-[11px] font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
                              >
                                <span>Histórico ({task.executions.length})</span>
                                {isExpanded ? (
                                  <ChevronUp className="w-3 h-3" />
                                ) : (
                                  <ChevronDown className="w-3 h-3" />
                                )}
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => {
                                StorageService.deleteOrCancelBuscaRecurringTask(task.id, true);
                                showToast('Agendamento removido.');
                              }}
                              title="Excluir agendamento"
                              className="p-1.5 text-slate-400 hover:text-rose-600 bg-white border border-slate-200 hover:bg-rose-50 rounded-lg"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Expandable Execution History */}
                      {isExpanded && task.executions.length > 0 && (
                        <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
                          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                            Histórico de Reavaliações Executadas
                          </div>
                          <div className="space-y-2">
                            {task.executions.map((ex) => {
                              const outMeta = OUTCOME_LABELS[ex.outcome];
                              return (
                                <div
                                  key={ex.id}
                                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-xs bg-white border border-slate-200 rounded px-3 py-2"
                                >
                                  <div className="space-y-0.5">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="font-mono tabular-nums font-bold text-slate-700">
                                        Ciclo #{ex.cycleNumber}
                                      </span>
                                      <span className={`font-semibold ${outMeta.toneClass}`}>
                                        {outMeta.label}
                                      </span>
                                      <span className="text-slate-400">·</span>
                                      <span className="font-mono tabular-nums text-slate-500">
                                        Freq. na data: {ex.attendanceRateSnapshot}%
                                      </span>
                                    </div>
                                    <p className="text-slate-600">{ex.notes}</p>
                                  </div>
                                  <div className="sm:text-right text-[11px] text-slate-400 shrink-0">
                                    <div className="font-mono tabular-nums">
                                      {formatIsoToBr(ex.executedAtIso)}
                                    </div>
                                    <div>Por {ex.executedBy}</div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Case Details Drawer / Modal */}
      {selectedCaseDetail && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-xl border border-slate-200 max-h-[90vh] overflow-y-auto space-y-4">
            <div className="flex items-start justify-between pb-3 border-b border-slate-100">
              <div>
                <span className="text-[10px] uppercase tracking-wider font-bold text-slate-400">
                  Prontuário de Busca Ativa
                </span>
                <h3 className="text-base font-bold text-slate-900">
                  {selectedCaseDetail.studentName}
                </h3>
                <p className="text-xs text-slate-500 font-mono tabular-nums">
                  Aberto em: {selectedCaseDetail.openedAt} · Responsável:{' '}
                  {selectedCaseDetail.assignedTo}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCaseId(null)}
                className="text-slate-400 hover:text-slate-600 p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Quick Actions Bar inside detail */}
            <div className="flex flex-wrap items-center gap-2 pt-1 pb-3 border-b border-slate-100">
              <button
                type="button"
                onClick={() => openCreateTaskModal(selectedCaseDetail)}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg flex items-center gap-1.5 whitespace-nowrap"
              >
                <CalendarClock className="w-3.5 h-3.5" />
                <span>Agendar Reavaliação Recorrente</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setContactModalCase(selectedCaseDetail);
                  setSelectedCaseId(null);
                }}
                className="px-3 py-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-lg flex items-center gap-1.5 whitespace-nowrap"
              >
                <PhoneCall className="w-3.5 h-3.5" />
                <span>Registrar Contato</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  openVisitModal(selectedCaseDetail);
                  setSelectedCaseId(null);
                }}
                className="px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg flex items-center gap-1.5 whitespace-nowrap"
              >
                <MapPin className="w-3.5 h-3.5" />
                <span>Registrar Visita de Campo</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setReferralModalCase(selectedCaseDetail);
                  setSelectedCaseId(null);
                }}
                className="px-3 py-1.5 text-xs font-medium text-purple-700 bg-purple-50 hover:bg-purple-100 rounded-lg flex items-center gap-1.5 whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Encaminhar a Órgão Externo</span>
              </button>

              {onGenerateFicaiForStudent && (
                <button
                  type="button"
                  onClick={() => {
                    onGenerateFicaiForStudent(selectedCaseDetail.studentId);
                    setSelectedCaseId(null);
                  }}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg flex items-center gap-1.5 whitespace-nowrap"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Gerar FICAI Oficial</span>
                </button>
              )}
            </div>

            {/* Recurring Reevaluation Tasks for this case */}
            {(() => {
              const caseTasks = recurringTasks.filter(
                (t) => t.caseId === selectedCaseDetail.id
              );
              return (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                      Lembretes Recorrentes de Reavaliação ({caseTasks.length})
                    </h4>
                  </div>

                  {caseTasks.length === 0 ? (
                    <p className="text-xs text-slate-400 italic">
                      Nenhum lembrete periódico configurado para este aluno ainda.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {caseTasks.map((t) => {
                        const meta = computeDueMeta(t);
                        return (
                          <div
                            key={t.id}
                            className="bg-slate-50 border border-slate-200 rounded-lg p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                          >
                            <div className="space-y-0.5">
                              <div className="font-semibold text-slate-900">{t.title}</div>
                              <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                                A cada {t.intervalDays} dias · Próxima: {formatIsoToBr(t.nextDueAtIso)} ·{' '}
                                <span className={meta.toneClass}>{meta.label}</span>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {(t.status === 'active' || t.status === 'paused') && (
                                <button
                                  type="button"
                                  onClick={() => openExecuteModal(t)}
                                  className="px-2.5 py-1 text-[11px] font-semibold bg-emerald-600 text-white hover:bg-emerald-700 rounded"
                                >
                                  Reavaliar Agora
                                </button>
                              )}
                              {(t.status === 'active' || t.status === 'paused') && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    StorageService.togglePauseBuscaRecurringTask(t.id)
                                  }
                                  className="px-2 py-1 text-[11px] font-medium bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 rounded"
                                >
                                  {t.status === 'active' ? 'Pausar' : 'Retomar'}
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* History of Contacts */}
            <div className="space-y-3 pt-2">
              <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                Histórico de Tentativas e Reavaliações (
                {selectedCaseDetail.contactAttempts.length})
              </h4>
              {selectedCaseDetail.contactAttempts.length === 0 ? (
                <p className="text-xs text-slate-400 italic">
                  Nenhuma tentativa de contato gravada ainda.
                </p>
              ) : (
                <div className="space-y-2">
                  {selectedCaseDetail.contactAttempts.map((att) => (
                    <div
                      key={att.id}
                      className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-900">
                          {att.type === 'call'
                            ? 'Ligação Telefônica'
                            : att.type === 'whatsapp'
                            ? 'WhatsApp Oficial'
                            : 'Presencial / Reavaliação'}
                          {' — '}
                          {att.contactPerson}
                        </span>
                        <span className="text-[10px] font-mono tabular-nums text-slate-400">
                          {att.date}
                        </span>
                      </div>
                      <p className="text-slate-600">{att.notes}</p>
                      <div className="text-[10px] text-slate-400">
                        Registrado por: {att.registeredBy}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* History of Home Visits */}
            <div className="space-y-3 pt-2">
              <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                Relatórios de Visitas Domiciliares ({selectedCaseDetail.homeVisits.length})
              </h4>
              {selectedCaseDetail.homeVisits.length === 0 ? (
                <p className="text-xs text-slate-400 italic">
                  Nenhuma visita domiciliar realizada ainda.
                </p>
              ) : (
                <div className="space-y-2">
                  {selectedCaseDetail.homeVisits.map((vis) => (
                    <div
                      key={vis.id}
                      className="bg-blue-50/40 border border-blue-200 rounded-lg p-3 text-xs space-y-1.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-blue-950">
                          Agente: {vis.agentName}
                        </span>
                        <span className="text-[10px] font-mono tabular-nums text-blue-700">
                          {vis.completedDate || vis.scheduledDate}
                        </span>
                      </div>
                      {vis.gpsCoords && (
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-blue-800 font-mono tabular-nums">
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="w-3 h-3 text-blue-600 shrink-0" />
                              <span>
                                GPS:{' '}
                                {vis.gpsCoords.lat.toFixed(5)}, {vis.gpsCoords.lng.toFixed(5)}
                                {vis.validationMethod === 'address_autocomplete'
                                  ? ' · Endereço Google Maps'
                                  : vis.validationMethod === 'device_gps'
                                  ? ' · GPS do Dispositivo'
                                  : vis.validationMethod === 'manual_coords'
                                  ? ' · Ajuste no Mapa'
                                  : ''}
                              </span>
                            </span>
                            <a
                              href={buildGoogleMapsTrackingUrl(vis.gpsCoords)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-sans font-semibold text-blue-700 hover:underline inline-flex items-center gap-1"
                            >
                              <span>Rastrear no Google Maps</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          </div>
                          {vis.validatedAddress && (
                            <p className="text-[11px] text-slate-600">
                              Endereço validado: {vis.validatedAddress}
                            </p>
                          )}
                        </div>
                      )}
                      <p className="text-slate-700 bg-white p-2 rounded border border-blue-100">
                        {vis.familyReport}
                      </p>
                      {vis.agreedReturnDate && (
                        <div className="text-[11px] font-medium text-emerald-800">
                          Data acordada para retorno às aulas:{' '}
                          {new Date(vis.agreedReturnDate).toLocaleDateString('pt-BR')}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex justify-end pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setSelectedCaseId(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                Fechar Prontuário
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: CREATE / EDIT RECURRING REEVALUATION TASK */}
      {taskModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-xl border border-slate-200 max-h-[92vh] overflow-y-auto space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <CalendarClock className="w-4 h-4 text-emerald-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  {editingTask
                    ? 'Editar Lembrete Recorrente de Reavaliação'
                    : 'Agendar Reavaliação Recorrente'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setTaskModalOpen(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3.5 text-xs">
              {/* Case Selector */}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Caso / Estudante em Busca Ativa
                </label>
                <select
                  value={taskCaseId}
                  disabled={Boolean(editingTask)}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setTaskCaseId(nextId);
                    const c = caseMap.get(nextId);
                    if (c) {
                      setTaskPriority(c.priority);
                      if (!taskAssignedTo) setTaskAssignedTo(c.assignedTo);
                    }
                  }}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800 font-medium disabled:opacity-60"
                >
                  {cases.map((c) => {
                    const s = studentMap.get(c.studentId);
                    return (
                      <option key={c.id} value={c.id}>
                        {c.studentName} ({c.grade}
                        {s ? ` · ${s.attendanceRate}% freq` : ''})
                      </option>
                    );
                  })}
                </select>
              </div>

              {/* Quick Presets (when creating) */}
              {!editingTask && (
                <div>
                  <span className="block font-semibold text-slate-700 mb-1.5">
                    Modelos Rápidos de Reavaliação
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {QUICK_TASK_PRESETS.map((preset) => (
                      <button
                        key={preset.title}
                        type="button"
                        onClick={() => {
                          setTaskTitle(preset.title);
                          setTaskInstructions(preset.instructions);
                          handleIntervalChange(preset.intervalDays);
                        }}
                        className="text-left p-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-emerald-50 hover:border-emerald-200 transition-colors"
                      >
                        <div className="font-semibold text-slate-800 line-clamp-1">
                          {preset.title}
                        </div>
                        <div className="text-[10px] text-slate-500 font-mono tabular-nums">
                          Periodicidade sugerida: {preset.intervalDays} dias
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Título do Lembrete / Objetivo
                </label>
                <input
                  type="text"
                  maxLength={140}
                  value={taskTitle}
                  onChange={(e) => setTaskTitle(e.target.value)}
                  placeholder="Ex: Reavaliar retorno às aulas após conversa com a família"
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  O que verificar na reavaliação (instruções)
                </label>
                <textarea
                  rows={2}
                  maxLength={500}
                  value={taskInstructions}
                  onChange={(e) => setTaskInstructions(e.target.value)}
                  placeholder="Critérios de verificação: chamada diária, comprovante de transporte, retorno do CRAS..."
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800"
                />
              </div>

              {/* Recurrence Periodicity */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Repetir a cada (dias)
                  </label>
                  <div className="flex flex-wrap gap-1 mb-1.5">
                    {INTERVAL_PRESETS.map((p) => (
                      <button
                        key={p.days}
                        type="button"
                        onClick={() => handleIntervalChange(p.days)}
                        className={`px-2 py-1 text-[11px] font-semibold rounded border ${
                          taskIntervalDays === p.days
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      max={180}
                      value={taskIntervalDays}
                      onChange={(e) => handleIntervalChange(Number(e.target.value))}
                      className="w-24 bg-slate-50 border border-slate-200 rounded-lg p-1.5 text-slate-800 font-mono tabular-nums"
                    />
                    <span className="text-slate-500">dias por ciclo (1 a 180)</span>
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {editingTask ? 'Próxima Reavaliação' : 'Data do Primeiro Lembrete'}
                  </label>
                  <input
                    type="date"
                    value={taskNextDueYmd}
                    onChange={(e) => {
                      setTaskNextDueYmd(e.target.value);
                      setTaskDueManuallyEdited(true);
                    }}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800 font-mono tabular-nums"
                  />
                  <p className="text-[11px] text-slate-400 mt-1">
                    Ao concluir um ciclo, o próximo será agendado automaticamente +{taskIntervalDays}d.
                  </p>
                </div>
              </div>

              {/* Assignee & Priority */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Operador Responsável
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    value={taskAssignedTo}
                    onChange={(e) => setTaskAssignedTo(e.target.value)}
                    placeholder="Nome ou cargo do operador"
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Prioridade</label>
                  <select
                    value={taskPriority}
                    onChange={(e) =>
                      setTaskPriority(e.target.value as 'critical' | 'high' | 'medium')
                    }
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800 font-medium"
                  >
                    <option value="critical">Crítica (Risco Iminente)</option>
                    <option value="high">Alta (Acompanhamento Próximo)</option>
                    <option value="medium">Média (Monitoramento Preventivo)</option>
                  </select>
                </div>
              </div>

              {/* Max Cycles & Push Alert Toggle */}
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <label className="flex items-center gap-2 font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={taskHasMaxCycles}
                      onChange={(e) => setTaskHasMaxCycles(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600"
                    />
                    <span>Limitar número máximo de ciclos</span>
                  </label>
                  {taskHasMaxCycles && (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={1}
                        max={200}
                        value={taskMaxCycles}
                        onChange={(e) => setTaskMaxCycles(Number(e.target.value) || 1)}
                        className="w-20 bg-white border border-slate-200 rounded px-2 py-1 font-mono tabular-nums text-slate-800"
                      />
                      <span className="text-slate-500">ciclos</span>
                    </div>
                  )}
                </div>

                <label className="flex items-center gap-2 font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={taskNotifyPush}
                    onChange={(e) => setTaskNotifyPush(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600"
                  />
                  <span>
                    Disparar alerta automático na central de notificações quando atingir a data
                  </span>
                </label>
              </div>

              {taskFormError && (
                <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                  {taskFormError}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setTaskModalOpen(false)}
                className="px-3 py-1.5 text-xs text-slate-600 hover:text-slate-800"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleSaveTaskModal}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
              >
                {editingTask ? 'Salvar Alterações' : 'Confirmar Agendamento'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: EXECUTE REEVALUATION CYCLE */}
      {executeTask && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-xl border border-slate-200 max-h-[92vh] overflow-y-auto space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div>
                <span className="text-[10px] uppercase tracking-wider font-bold text-emerald-700 font-mono tabular-nums">
                  Reavaliação · Ciclo #{executeTask.completedCycles + 1}
                </span>
                <h3 className="text-sm font-bold text-slate-900">{executeTask.studentName}</h3>
              </div>
              <button
                type="button"
                onClick={() => setExecuteTask(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {(() => {
              const std = studentMap.get(executeTask.studentId);
              const linkedCase = caseMap.get(executeTask.caseId);
              const willFinish =
                execFinishSeries ||
                execOutcome === 'recovered' ||
                (typeof executeTask.maxCycles === 'number' &&
                  executeTask.maxCycles > 0 &&
                  executeTask.completedCycles + 1 >= executeTask.maxCycles);

              return (
                <div className="space-y-3.5 text-xs">
                  {/* Live Student Snapshot */}
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-slate-800">{executeTask.title}</div>
                      <div className="text-[11px] text-slate-500">{executeTask.grade}</div>
                    </div>
                    {std && (
                      <div className="text-right font-mono tabular-nums">
                        <div
                          className={`text-sm font-bold ${
                            std.attendanceRate < 80 ? 'text-rose-600' : 'text-emerald-700'
                          }`}
                        >
                          {std.attendanceRate}% frequência
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {std.consecutiveAbsences} falta(s) seguidas
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Outcome Selection */}
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1.5">
                      Resultado da Reavaliação
                    </label>
                    <div className="space-y-1.5">
                      {(
                        Object.entries(OUTCOME_LABELS) as [
                          BuscaRecurringExecutionOutcome,
                          { label: string; hint: string; toneClass: string }
                        ][]
                      ).map(([key, meta]) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => {
                            setExecOutcome(key);
                            if (key === 'recovered') {
                              setExecNextColumn('recovered');
                            } else if (key === 'escalated') {
                              setExecNextColumn('external_referral');
                            } else {
                              setExecNextColumn('');
                            }
                          }}
                          className={`w-full text-left p-2.5 rounded-lg border transition-colors ${
                            execOutcome === key
                              ? 'border-emerald-500 bg-emerald-50/50'
                              : 'border-slate-200 bg-white hover:bg-slate-50'
                          }`}
                        >
                          <div className={`font-semibold ${meta.toneClass}`}>{meta.label}</div>
                          <div className="text-[11px] text-slate-500">{meta.hint}</div>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Notes */}
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Parecer / Observações da Equipe (registrado no prontuário)
                    </label>
                    <textarea
                      rows={3}
                      value={execNotes}
                      onChange={(e) => setExecNotes(e.target.value)}
                      placeholder="Descreva a evolução da frequência, contatos realizados e próximos passos..."
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800"
                    />
                  </div>

                  {/* Stage transition + next interval */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Etapa no Kanban
                      </label>
                      <select
                        value={execNextColumn}
                        onChange={(e) =>
                          setExecNextColumn(e.target.value as KanbanColumnId | '')
                        }
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800"
                      >
                        <option value="">
                          Manter etapa atual (
                          {COLUMNS.find((col) => col.id === linkedCase?.columnId)?.title ||
                            'Atual'}
                          )
                        </option>
                        {COLUMNS.map((col) => (
                          <option key={col.id} value={col.id}>
                            Mover para {col.title}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Próximo ciclo em (dias)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={180}
                        disabled={willFinish}
                        value={execCustomInterval}
                        onChange={(e) => setExecCustomInterval(Number(e.target.value) || 7)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800 font-mono tabular-nums disabled:opacity-50"
                      />
                    </div>
                  </div>

                  {execOutcome !== 'recovered' && (
                    <label className="flex items-center gap-2 font-medium text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={execFinishSeries}
                        onChange={(e) => setExecFinishSeries(e.target.checked)}
                        className="rounded border-slate-300 text-emerald-600"
                      />
                      <span>Encerrar série recorrente após registrar esta reavaliação</span>
                    </label>
                  )}

                  {/* Auto-Schedule Preview */}
                  <div className="bg-emerald-50/70 border border-emerald-200 rounded-lg p-3 flex items-center gap-2 text-emerald-900">
                    <RotateCcw className="w-4 h-4 text-emerald-600 shrink-0" />
                    {willFinish ? (
                      <span>
                        A recorrência será <strong>concluída</strong> após este registro.
                      </span>
                    ) : (
                      <span>
                        Próximo lembrete será agendado automaticamente para{' '}
                        <strong className="font-mono tabular-nums">
                          {formatIsoToBr(
                            new Date(
                              `${addDaysYmdLocal(
                                Math.min(180, Math.max(1, Number(execCustomInterval) || 7))
                              )}T09:00:00`
                            ).toISOString()
                          )}
                        </strong>{' '}
                        (+{Math.min(180, Math.max(1, Number(execCustomInterval) || 7))} dia
                        {Math.min(180, Math.max(1, Number(execCustomInterval) || 7)) === 1 ? '' : 's'}).
                      </span>
                    )}
                  </div>
                </div>
              );
            })()}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setExecuteTask(null)}
                className="px-3 py-1.5 text-xs text-slate-600 hover:text-slate-800"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmExecuteCycle}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
              >
                Registrar Reavaliação
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Nova Tentativa de Contato */}
      {contactModalCase && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <h3 className="text-sm font-bold text-slate-900">
                Registrar Contato com Família
              </h3>
              <button
                type="button"
                onClick={() => setContactModalCase(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Meio de Contato</label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setContactType('call')}
                    className={`py-1.5 px-2 text-center rounded border font-medium ${
                      contactType === 'call'
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 border-slate-200 text-slate-700'
                    }`}
                  >
                    Ligação
                  </button>
                  <button
                    type="button"
                    onClick={() => setContactType('whatsapp')}
                    className={`py-1.5 px-2 text-center rounded border font-medium ${
                      contactType === 'whatsapp'
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 border-slate-200 text-slate-700'
                    }`}
                  >
                    WhatsApp
                  </button>
                  <button
                    type="button"
                    onClick={() => setContactType('in_person')}
                    className={`py-1.5 px-2 text-center rounded border font-medium ${
                      contactType === 'in_person'
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 border-slate-200 text-slate-700'
                    }`}
                  >
                    Presencial
                  </button>
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Pessoa Contatada
                </label>
                <input
                  type="text"
                  value={contactPerson}
                  onChange={(e) => setContactPerson(e.target.value)}
                  placeholder="Ex: Mãe (Dona Marinalva)"
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Resultado da Ligação/Mensagem
                </label>
                <select
                  value={contactResult}
                  onChange={(e) => setContactResult(e.target.value as typeof contactResult)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800"
                >
                  <option value="success">Contato bem-sucedido (responsável atendeu)</option>
                  <option value="promised_return">
                    Responsável comprometeu-se a enviar o aluno
                  </option>
                  <option value="no_answer">Sem resposta / Caixa postal</option>
                  <option value="invalid_number">Número desatualizado / Inexistente</option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Relato Resumido da Conversa
                </label>
                <textarea
                  rows={3}
                  value={contactNotes}
                  onChange={(e) => setContactNotes(e.target.value)}
                  placeholder="Descreva o que foi conversado e quais os motivos apresentados..."
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setContactModalCase(null)}
                className="px-3 py-1.5 text-xs text-slate-600 hover:text-slate-800"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleSaveContactAttempt}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
              >
                Salvar Tentativa
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Registro de Visita Domiciliar */}
      {visitModalCase && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-xl border border-slate-200 max-h-[92vh] overflow-y-auto space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <MapPin className="w-4 h-4 text-blue-600" />
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Relatório de Visita Domiciliar em Campo
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {visitModalCase.studentName} · {visitModalCase.grade}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setVisitModalCase(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Data / Horário</label>
                  <input
                    type="text"
                    value={visitDate}
                    onChange={(e) => setVisitDate(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Agente / Assistente
                  </label>
                  <input
                    type="text"
                    value={visitAgent}
                    onChange={(e) => setVisitAgent(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Causa Raiz Identificada
                </label>
                <select
                  value={visitCause}
                  onChange={(e) => setVisitCause(e.target.value as AbsenceCauseType)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800 font-medium"
                >
                  {Object.entries(CAUSE_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Relato Circunstanciado da Situação Familiar
                </label>
                <textarea
                  rows={3}
                  value={visitReport}
                  onChange={(e) => setVisitReport(e.target.value)}
                  placeholder="Relate as condições socioeconômicas, motivos da ausência e postura dos responsáveis..."
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Compromisso: Data de Retorno às Aulas
                </label>
                <input
                  type="date"
                  value={agreedReturnDate}
                  onChange={(e) => setAgreedReturnDate(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setVisitModalCase(null)}
                className="px-3 py-1.5 text-xs text-slate-600 hover:text-slate-800"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleSaveHomeVisit}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
              >
                Gravar Relatório de Visita
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Encaminhamento Externo */}
      {referralModalCase && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-purple-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  Encaminhar para Órgão da Rede
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setReferralModalCase(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Órgão Público de Destino
                </label>
                <select
                  value={referralOrg}
                  onChange={(e) => setReferralOrg(e.target.value as typeof referralOrg)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800 font-semibold"
                >
                  <option value="Conselho Tutelar">Conselho Tutelar (Art. 56 ECA)</option>
                  <option value="CRAS">CRAS (Centro de Referência de Assistência Social)</option>
                  <option value="CREAS">
                    CREAS (Média Complexidade / Violação de Direitos)
                  </option>
                  <option value="UBS">Unidade Básica de Saúde (Saúde da Família)</option>
                  <option value="FICAI / Promotoria">
                    FICAI / Promotoria da Infância e Juventude
                  </option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Número do Ofício / Protocolo
                </label>
                <input
                  type="text"
                  value={referralProtocol}
                  onChange={(e) => setReferralProtocol(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800 font-mono"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Despacho Institucional
                </label>
                <textarea
                  rows={3}
                  value={referralNotes}
                  onChange={(e) => setReferralNotes(e.target.value)}
                  placeholder="Informações sobre esgotamento das tentativas escolares de contato..."
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-800"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setReferralModalCase(null)}
                className="px-3 py-1.5 text-xs text-slate-600 hover:text-slate-800"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleSaveExternalReferral}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-purple-600 hover:bg-purple-700 rounded-lg"
              >
                Formalizar Encaminhamento
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
