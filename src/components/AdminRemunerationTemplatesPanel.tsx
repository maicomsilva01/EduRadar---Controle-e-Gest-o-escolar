import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  Edit3,
  Eye,
  FileText,
  Loader2,
  Mail,
  Plus,
  Power,
  Save,
  Send,
  Settings2,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  Classroom,
  OperatorAccount,
  RemunerationEmailTemplate,
  RemunerationTemplateCategory,
  SchoolCalendarConfig,
  SchoolRemunerationTemplatesConfig,
  UserSessionProfile,
} from '../types';
import { AuthRbacService } from '../services/authRbacService';
import { sendRemunerationTemplateEmail } from '../services/calendarReminderEngine';
import { StorageService, subscribeToStore } from '../services/storageService';

interface AdminRemunerationTemplatesPanelProps {
  adminSession: UserSessionProfile;
  classrooms: Classroom[];
  operators: OperatorAccount[];
  calendar: SchoolCalendarConfig;
  onNotify?: (msg: string) => void;
  onOpenSmtpConfig?: () => void;
}

const CATEGORY_LABELS: Record<RemunerationTemplateCategory, string> = {
  fechamento_mensal: 'Fechamento Mensal',
  regencia_hora_aula: 'Regência / Hora-Aula',
  substituicao_aula: 'Substituição de Aula',
  fechamento_bimestral: 'Fechamento Bimestral',
  bonificacao_assiduidade: 'Bonificação por Assiduidade',
  aviso_ponto_folha: 'Aviso de Ponto / Folha',
};

const AVAILABLE_PLACEHOLDERS: Array<{
  token: string;
  label: string;
  description: string;
}> = [
  {
    token: '{{professor_nome}}',
    label: 'professor_nome',
    description: 'Nome completo do docente destinatário',
  },
  {
    token: '{{turma_nome}}',
    label: 'turma_nome',
    description: 'Nome da turma / série vinculada',
  },
  {
    token: '{{periodo_letivo}}',
    label: 'periodo_letivo',
    description: 'Bimestre, semestre ou mês de competência',
  },
  {
    token: '{{escola_nome}}',
    label: 'escola_nome',
    description: 'Nome da unidade escolar',
  },
  {
    token: '{{aulas_ministradas}}',
    label: 'aulas_ministradas',
    description: 'Quantidade total de aulas apuradas',
  },
  {
    token: '{{valor_estimado}}',
    label: 'valor_estimado',
    description: 'Valor total apurado para o período',
  },
  {
    token: '{{data_referencia}}',
    label: 'data_referencia',
    description: 'Data de consolidação do extrato',
  },
  {
    token: '{{coordenador_nome}}',
    label: 'coordenador_nome',
    description: 'Nome do gestor / coordenação responsável',
  },
];

function createEmptyTemplate(index: number): RemunerationEmailTemplate {
  return {
    id: `rem-tpl-${Date.now().toString(36)}-${index}`,
    name: `Novo Template de Remuneração ${index + 1}`,
    category: 'regencia_hora_aula',
    enabled: true,
    isDefault: false,
    subjectTemplate:
      '[Remuneração Pedagógica] {{periodo_letivo}} · {{turma_nome}} — {{professor_nome}}',
    bodyTemplate:
      'Prezado(a) Prof. {{professor_nome}},\n\nSegue o demonstrativo referente à regência na turma {{turma_nome}} durante o {{periodo_letivo}} na unidade {{escola_nome}}.\n\n• Aulas ministradas: {{aulas_ministradas}}\n• Valor estimado: {{valor_estimado}}\n• Data de referência: {{data_referencia}}\n\nResponsável pela validação: {{coordenador_nome}}.\n\nAtenciosamente,\n{{escola_nome}}',
  };
}

function interpolateRemunerationTemplate(
  raw: string,
  vars: Record<string, string>
): string {
  return (raw || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key) => {
    const normalizedKey = `{{${String(key).toLowerCase()}}}`;
    return vars[normalizedKey] !== undefined ? vars[normalizedKey] : match;
  });
}

function extractPlaceholdersFromTemplate(tpl: RemunerationEmailTemplate): string[] {
  const combined = `${tpl.subjectTemplate} ${tpl.bodyTemplate}`;
  const found = combined.match(/\{\{\s*[a-zA-Z0-9_]+\s*\}\}/g) || [];
  return Array.from(
    new Set(found.map((item) => item.replace(/\s+/g, '').toLowerCase()))
  );
}

export const AdminRemunerationTemplatesPanel: React.FC<
  AdminRemunerationTemplatesPanelProps
> = ({
  adminSession,
  classrooms,
  operators,
  calendar,
  onNotify,
  onOpenSmtpConfig,
}) => {
  const [config, setConfig] = useState<SchoolRemunerationTemplatesConfig>(() =>
    StorageService.getSchoolRemunerationTemplates(adminSession.schoolId)
  );
  const [saving, setSaving] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Editor state
  const [editingTemplate, setEditingTemplate] =
    useState<RemunerationEmailTemplate | null>(null);
  const [isCreating, setIsCreating] = useState<boolean>(false);
  const [activeField, setActiveField] = useState<'subject' | 'body'>('body');
  const subjectInputRef = useRef<HTMLInputElement | null>(null);
  const bodyTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Live preview & manual SMTP dispatch state
  const professors = useMemo(
    () =>
      operators.filter(
        (op) => op.active !== false && op.roleCategory === 'professor'
      ),
    [operators]
  );
  const activeRecipientsPool = useMemo(() => {
    const profs = professors.filter((p) => Boolean((p.email || '').trim()));
    if (profs.length > 0) return profs;
    return operators.filter(
      (op) => op.active !== false && Boolean((op.email || '').trim())
    );
  }, [operators, professors]);

  const [previewTemplateId, setPreviewTemplateId] = useState<string>(
    () => config.templates[0]?.id || ''
  );
  const [selectedRecipientId, setSelectedRecipientId] = useState<string>('');
  const [customRecipientEmail, setCustomRecipientEmail] = useState<string>(
    adminSession.email || ''
  );
  const [selectedClassId, setSelectedClassId] = useState<string>(
    () => classrooms[0]?.id || ''
  );
  const [selectedPeriod, setSelectedPeriod] = useState<string>(
    () =>
      calendar.semesters[0]?.name ||
      `${calendar.academicYear || new Date().getFullYear()} — Mensal`
  );
  const [sampleClassesCount, setSampleClassesCount] = useState<string>('24 aulas');
  const [sampleAmount, setSampleAmount] = useState<string>('R$ 1.840,00');
  const [sendingEmail, setSendingEmail] = useState<boolean>(false);

  useEffect(() => {
    const unsub = subscribeToStore(() => {
      setConfig(StorageService.getSchoolRemunerationTemplates(adminSession.schoolId));
    });
    return () => unsub();
  }, [adminSession.schoolId]);

  useEffect(() => {
    if (!previewTemplateId && config.templates.length > 0) {
      setPreviewTemplateId(config.templates[0].id);
    } else if (
      previewTemplateId &&
      !config.templates.some((t) => t.id === previewTemplateId) &&
      config.templates.length > 0
    ) {
      setPreviewTemplateId(config.templates[0].id);
    }
  }, [config.templates, previewTemplateId]);

  useEffect(() => {
    if (!selectedRecipientId && activeRecipientsPool.length > 0) {
      setSelectedRecipientId(activeRecipientsPool[0].id);
    }
  }, [activeRecipientsPool, selectedRecipientId]);

  useEffect(() => {
    if (!selectedClassId && classrooms.length > 0) {
      setSelectedClassId(classrooms[0].id);
    }
  }, [classrooms, selectedClassId]);

  const activePreviewTemplate = useMemo(() => {
    if (editingTemplate && !isCreating && editingTemplate.id === previewTemplateId) {
      return editingTemplate;
    }
    if (editingTemplate && isCreating) {
      return editingTemplate;
    }
    return (
      config.templates.find((t) => t.id === previewTemplateId) ||
      config.templates[0] ||
      null
    );
  }, [config.templates, editingTemplate, isCreating, previewTemplateId]);

  const selectedProfessor = useMemo(
    () => activeRecipientsPool.find((p) => p.id === selectedRecipientId) || null,
    [activeRecipientsPool, selectedRecipientId]
  );

  const selectedClassroom = useMemo(
    () => classrooms.find((c) => c.id === selectedClassId) || classrooms[0] || null,
    [classrooms, selectedClassId]
  );

  const previewVariables = useMemo<Record<string, string>>(() => {
    const profName =
      selectedProfessor?.name || 'Prof. Carlos Eduardo Mendes';
    const className =
      selectedClassroom?.name || '8º Ano B — Ensino Fundamental';
    const todayFormatted = new Date().toLocaleDateString('pt-BR');
    return {
      '{{professor_nome}}': profName,
      '{{turma_nome}}': className,
      '{{periodo_letivo}}': selectedPeriod || '1º Bimestre Letivo',
      '{{escola_nome}}': adminSession.schoolName || 'Unidade Escolar',
      '{{aulas_ministradas}}': sampleClassesCount.trim() || '24 aulas',
      '{{valor_estimado}}': sampleAmount.trim() || 'R$ 1.840,00',
      '{{data_referencia}}': todayFormatted,
      '{{coordenador_nome}}': adminSession.displayName || 'Coordenação Pedagógica',
    };
  }, [
    selectedProfessor,
    selectedClassroom,
    selectedPeriod,
    adminSession.schoolName,
    adminSession.displayName,
    sampleClassesCount,
    sampleAmount,
  ]);

  const renderedSubject = useMemo(
    () =>
      activePreviewTemplate
        ? interpolateRemunerationTemplate(
            activePreviewTemplate.subjectTemplate,
            previewVariables
          )
        : '',
    [activePreviewTemplate, previewVariables]
  );

  const renderedBody = useMemo(
    () =>
      activePreviewTemplate
        ? interpolateRemunerationTemplate(
            activePreviewTemplate.bodyTemplate,
            previewVariables
          )
        : '',
    [activePreviewTemplate, previewVariables]
  );

  const persistConfig = useCallback(
    async (nextConfig: SchoolRemunerationTemplatesConfig, toastText: string) => {
      setSaving(true);
      setErrorMsg(null);
      setSuccessMsg(null);
      try {
        const savedLocal = StorageService.saveSchoolRemunerationTemplates({
          ...nextConfig,
          schoolId: adminSession.schoolId || nextConfig.schoolId || '',
          updatedByEmail: adminSession.email,
        });
        setConfig(savedLocal);
        if (adminSession.schoolId && adminSession.schoolId !== 'legacy-lock') {
          await AuthRbacService.saveSchoolRemunerationTemplates(
            adminSession,
            savedLocal
          );
        }
        setSuccessMsg(toastText);
        onNotify?.(toastText);
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Erro ao salvar os templates de remuneração pedagógica.'
        );
      } finally {
        setSaving(false);
      }
    },
    [adminSession, onNotify]
  );

  const handleToggleMasterAutoDispatch = async () => {
    const nextState = !config.autoDispatchEnabled;
    await persistConfig(
      { ...config, autoDispatchEnabled: nextState },
      nextState
        ? 'Disparos automáticos com templates de remuneração ativados.'
        : 'Disparos automáticos de remuneração pausados.'
    );
  };

  const handleStartNewTemplate = () => {
    if (config.templates.length >= 20) {
      setErrorMsg('Limite máximo de 20 templates de remuneração atingido.');
      return;
    }
    setErrorMsg(null);
    const starter = createEmptyTemplate(config.templates.length);
    setEditingTemplate(starter);
    setIsCreating(true);
    setPreviewTemplateId(starter.id);
  };

  const handleEditTemplate = (tpl: RemunerationEmailTemplate) => {
    setErrorMsg(null);
    setEditingTemplate({ ...tpl });
    setIsCreating(false);
    setPreviewTemplateId(tpl.id);
  };

  const handleDuplicateTemplate = async (tpl: RemunerationEmailTemplate) => {
    if (config.templates.length >= 20) {
      setErrorMsg('Limite máximo de 20 templates atingido para esta unidade.');
      return;
    }
    const clone: RemunerationEmailTemplate = {
      ...tpl,
      id: `rem-tpl-${Date.now().toString(36)}`,
      name: `${tpl.name} (Cópia)`.slice(0, 120),
      isDefault: false,
      updatedByEmail: adminSession.email,
      updatedAtIso: new Date().toISOString(),
    };
    await persistConfig(
      { ...config, templates: [clone, ...config.templates] },
      `Template "${tpl.name}" duplicado.`
    );
    setPreviewTemplateId(clone.id);
  };

  const handleToggleTemplate = async (tplId: string) => {
    const nextTemplates = config.templates.map((t) =>
      t.id === tplId ? { ...t, enabled: !t.enabled } : t
    );
    await persistConfig(
      { ...config, templates: nextTemplates },
      'Status do template de remuneração atualizado.'
    );
  };

  const handleDeleteTemplate = async (tpl: RemunerationEmailTemplate) => {
    const nextTemplates = config.templates.filter((t) => t.id !== tpl.id);
    await persistConfig(
      { ...config, templates: nextTemplates },
      `Template "${tpl.name}" removido.`
    );
  };

  const handleSaveTemplateDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTemplate) return;
    setErrorMsg(null);

    const cleanName = editingTemplate.name.trim();
    const cleanSubject = editingTemplate.subjectTemplate.trim();
    const cleanBody = editingTemplate.bodyTemplate.trim();

    if (cleanName.length < 2) {
      setErrorMsg('Informe um nome identificável para o template (mín. 2 caracteres).');
      return;
    }
    if (!cleanSubject) {
      setErrorMsg('Informe o assunto padrão do e-mail.');
      return;
    }
    if (cleanBody.length < 10) {
      setErrorMsg('Informe o conteúdo da mensagem do e-mail.');
      return;
    }

    const updatedItem: RemunerationEmailTemplate = {
      ...editingTemplate,
      name: cleanName.slice(0, 120),
      subjectTemplate: cleanSubject.slice(0, 220),
      bodyTemplate: cleanBody.slice(0, 4000),
      updatedByEmail: adminSession.email,
      updatedAtIso: new Date().toISOString(),
    };

    const exists = config.templates.some((t) => t.id === updatedItem.id);
    const nextTemplates = exists
      ? config.templates.map((t) => (t.id === updatedItem.id ? updatedItem : t))
      : [updatedItem, ...config.templates].slice(0, 20);

    await persistConfig(
      { ...config, templates: nextTemplates },
      exists
        ? `Template "${updatedItem.name}" atualizado.`
        : `Template "${updatedItem.name}" criado e salvo.`
    );
    setEditingTemplate(null);
    setIsCreating(false);
    setPreviewTemplateId(updatedItem.id);
  };

  const insertPlaceholderToken = (token: string) => {
    if (!editingTemplate) return;
    if (activeField === 'subject') {
      const el = subjectInputRef.current;
      const val = editingTemplate.subjectTemplate;
      if (el && typeof el.selectionStart === 'number') {
        const start = el.selectionStart;
        const end = el.selectionEnd ?? start;
        const nextVal = `${val.slice(0, start)}${token}${val.slice(end)}`;
        setEditingTemplate({ ...editingTemplate, subjectTemplate: nextVal });
        window.requestAnimationFrame(() => {
          el.focus();
          el.setSelectionRange(start + token.length, start + token.length);
        });
        return;
      }
      setEditingTemplate({
        ...editingTemplate,
        subjectTemplate: `${val}${val.endsWith(' ') || !val ? '' : ' '}${token}`,
      });
      return;
    }

    const el = bodyTextareaRef.current;
    const val = editingTemplate.bodyTemplate;
    if (el && typeof el.selectionStart === 'number') {
      const start = el.selectionStart;
      const end = el.selectionEnd ?? start;
      const nextVal = `${val.slice(0, start)}${token}${val.slice(end)}`;
      setEditingTemplate({ ...editingTemplate, bodyTemplate: nextVal });
      window.requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(start + token.length, start + token.length);
      });
      return;
    }
    setEditingTemplate({
      ...editingTemplate,
      bodyTemplate: `${val}${val.endsWith(' ') || !val ? '' : ' '}${token}`,
    });
  };

  const handleDispatchPreviewEmail = async () => {
    if (!activePreviewTemplate) return;
    if (!adminSession.schoolId || adminSession.schoolId === 'legacy-lock') {
      setErrorMsg('Vincule uma unidade escolar ativa para disparar e-mails via SMTP.');
      return;
    }
    const targetEmail = (
      selectedProfessor?.email ||
      customRecipientEmail ||
      adminSession.email ||
      ''
    )
      .trim()
      .toLowerCase();

    if (!targetEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(targetEmail)) {
      setErrorMsg('Informe ou selecione um e-mail de destinatário válido.');
      return;
    }

    setSendingEmail(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const remindersCfg = StorageService.getSchoolCalendarReminders(
        adminSession.schoolId
      );
      const result = await sendRemunerationTemplateEmail({
        schoolId: adminSession.schoolId,
        schoolName: adminSession.schoolName,
        templateName: activePreviewTemplate.name,
        categoryLabel: CATEGORY_LABELS[activePreviewTemplate.category],
        subject: renderedSubject,
        messageBody: renderedBody,
        recipientName:
          selectedProfessor?.name || adminSession.displayName || 'Professor(a)',
        recipientEmail: targetEmail,
        senderDisplayName:
          remindersCfg.emailDispatchPolicy?.senderDisplayName ||
          adminSession.schoolName,
        replyTo: remindersCfg.emailDispatchPolicy?.smtpReplyTo || '',
      });
      setSuccessMsg(result.message);
      onNotify?.(result.message);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Não foi possível disparar o e-mail pelo servidor SMTP.'
      );
    } finally {
      setSendingEmail(false);
    }
  };

  const enabledCount = config.templates.filter((t) => t.enabled).length;

  return (
    <div className="space-y-5">
      {/* Header Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <FileText className="w-5 h-5 text-emerald-600 shrink-0" />
              <h3 className="text-base font-bold text-slate-900">
                Templates de E-mail — Remuneração Pedagógica
              </h3>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                · {enabledCount}/{config.templates.length} ativo(s)
              </span>
            </div>
            <p className="text-xs text-slate-600 max-w-3xl">
              Personalize os modelos de e-mail usados nos disparos automáticos de fechamento, hora-aula e substituições utilizando variáveis dinâmicas como{' '}
              <code className="font-mono bg-slate-100 px-1 py-0.5 rounded text-slate-800">
                {'{{professor_nome}}'}
              </code>
              ,{' '}
              <code className="font-mono bg-slate-100 px-1 py-0.5 rounded text-slate-800">
                {'{{turma_nome}}'}
              </code>{' '}
              e{' '}
              <code className="font-mono bg-slate-100 px-1 py-0.5 rounded text-slate-800">
                {'{{periodo_letivo}}'}
              </code>
              .
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onOpenSmtpConfig && (
              <button
                type="button"
                onClick={onOpenSmtpConfig}
                className="px-3.5 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Settings2 className="w-3.5 h-3.5 text-emerald-700" />
                <span>Credenciais &amp; Faixas SMTP</span>
              </button>
            )}

            <button
              type="button"
              disabled={saving}
              onClick={() => void handleToggleMasterAutoDispatch()}
              className={`px-3.5 py-2 text-xs font-semibold border rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60 ${
                config.autoDispatchEnabled
                  ? 'bg-emerald-50 text-emerald-900 border-emerald-200 hover:bg-emerald-100'
                  : 'bg-amber-50 text-amber-900 border-amber-200 hover:bg-amber-100'
              }`}
            >
              <Power className="w-3.5 h-3.5" />
              <span>
                {config.autoDispatchEnabled
                  ? 'Disparos Automáticos Ativos'
                  : 'Disparos Pausados'}
              </span>
            </button>

            <button
              type="button"
              onClick={handleStartNewTemplate}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Novo Template</span>
            </button>
          </div>
        </div>
      </div>

      {/* Feedback Alerts */}
      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-3.5 text-xs text-rose-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-rose-700 hover:text-rose-900 p-0.5"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {successMsg && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 text-xs text-emerald-900 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{successMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setSuccessMsg(null)}
            className="text-emerald-700 hover:text-emerald-900 p-0.5"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Template Editor Card */}
      {editingTemplate && (
        <form
          onSubmit={handleSaveTemplateDraft}
          className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 text-xs"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-emerald-600" />
              <h4 className="text-sm font-bold text-slate-900">
                {isCreating
                  ? 'Criar Template Customizável de Remuneração'
                  : `Editar Template: ${editingTemplate.name}`}
              </h4>
            </div>
            <button
              type="button"
              onClick={() => {
                setEditingTemplate(null);
                setIsCreating(false);
              }}
              className="text-slate-500 hover:text-slate-900 p-1"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            <div className="md:col-span-2">
              <label className="block font-semibold text-slate-700 mb-1">
                Nome do Template *
              </label>
              <input
                type="text"
                value={editingTemplate.name}
                onChange={(e) =>
                  setEditingTemplate({ ...editingTemplate, name: e.target.value })
                }
                placeholder="Ex.: Demonstrativo Mensal de Regência e Substituição"
                maxLength={120}
                required
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Categoria de Disparo
              </label>
              <select
                value={editingTemplate.category}
                onChange={(e) =>
                  setEditingTemplate({
                    ...editingTemplate,
                    category: e.target.value as RemunerationTemplateCategory,
                  })
                }
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              >
                {Object.entries(CATEGORY_LABELS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Interactive Placeholder Toolbar */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-slate-700">
                Variáveis Dinâmicas (clique para inserir no campo{' '}
                {activeField === 'subject' ? 'Assunto' : 'Corpo do E-mail'})
              </span>
              <span className="text-[11px] text-slate-500">
                Substituídas automaticamente pelos dados reais de cada docente
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {AVAILABLE_PLACEHOLDERS.map((ph) => (
                <button
                  key={ph.token}
                  type="button"
                  title={ph.description}
                  onClick={() => insertPlaceholderToken(ph.token)}
                  className="px-2.5 py-1 rounded-lg bg-white hover:bg-emerald-50 text-slate-800 hover:text-emerald-900 border border-slate-200 hover:border-emerald-300 font-mono text-[11px] font-semibold transition-colors"
                >
                  + {ph.token}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Assunto do E-mail (Subject) *
            </label>
            <input
              ref={subjectInputRef}
              type="text"
              value={editingTemplate.subjectTemplate}
              onFocus={() => setActiveField('subject')}
              onChange={(e) =>
                setEditingTemplate({
                  ...editingTemplate,
                  subjectTemplate: e.target.value,
                })
              }
              maxLength={220}
              required
              className="w-full font-mono bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Corpo do E-mail *
            </label>
            <textarea
              ref={bodyTextareaRef}
              rows={8}
              value={editingTemplate.bodyTemplate}
              onFocus={() => setActiveField('body')}
              onChange={(e) =>
                setEditingTemplate({
                  ...editingTemplate,
                  bodyTemplate: e.target.value,
                })
              }
              maxLength={4000}
              required
              className="w-full font-mono bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5 text-slate-900 leading-relaxed focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-slate-800">
              <input
                type="checkbox"
                checked={editingTemplate.enabled}
                onChange={(e) =>
                  setEditingTemplate({
                    ...editingTemplate,
                    enabled: e.target.checked,
                  })
                }
                className="rounded text-emerald-600 focus:ring-emerald-500"
              />
              <span>Manter este template ativo para disparos automáticos</span>
            </label>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditingTemplate(null);
                  setIsCreating(false);
                }}
                className="px-3.5 py-2 font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                {saving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span>Salvar Template</span>
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Templates Table */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-bold text-slate-900">
              Biblioteca de Templates Cadastrados ({config.templates.length})
            </h4>
            <p className="text-xs text-slate-500">
              Selecione qualquer template para pré-visualizar com dados reais da escola ou editar seu texto e variáveis.
            </p>
          </div>
        </div>

        {config.templates.length === 0 ? (
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-8 text-center space-y-2">
            <FileText className="w-7 h-7 text-slate-400 mx-auto" />
            <p className="text-xs font-semibold text-slate-800">
              Nenhum template de remuneração cadastrado
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Crie um novo modelo com variáveis dinâmicas para automatizar os avisos de remuneração pedagógica aos docentes.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 text-[11px] font-bold text-slate-600 uppercase tracking-wider border-b border-slate-200">
                  <th className="py-2.5 px-4">Template &amp; Assunto</th>
                  <th className="py-2.5 px-4">Categoria</th>
                  <th className="py-2.5 px-4">Placeholders Detectados</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {config.templates.map((tpl) => {
                  const tokens = extractPlaceholdersFromTemplate(tpl);
                  const isSelected = activePreviewTemplate?.id === tpl.id;
                  return (
                    <tr
                      key={tpl.id}
                      className={
                        isSelected ? 'bg-emerald-50/40' : 'hover:bg-slate-50/70'
                      }
                    >
                      <td className="py-3 px-4 max-w-md">
                        <div className="font-semibold text-slate-900">{tpl.name}</div>
                        <div className="text-[11px] text-slate-500 font-mono truncate mt-0.5">
                          {tpl.subjectTemplate}
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-slate-700 font-medium">
                        {CATEGORY_LABELS[tpl.category]}
                      </td>
                      <td className="py-3 px-4 max-w-xs">
                        <div className="text-[11px] font-mono text-slate-600 truncate">
                          {tokens.length > 0 ? tokens.join(' · ') : 'Sem variáveis'}
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`font-semibold ${
                            tpl.enabled ? 'text-emerald-700' : 'text-slate-500'
                          }`}
                        >
                          {tpl.enabled ? 'Ativo' : 'Pausado'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setPreviewTemplateId(tpl.id)}
                            className={`px-2.5 py-1 rounded text-[11px] font-semibold inline-flex items-center gap-1 ${
                              isSelected
                                ? 'bg-slate-900 text-white'
                                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                            }`}
                            title="Pré-visualizar e testar envio"
                          >
                            <Eye className="w-3 h-3" />
                            <span>Visualizar</span>
                          </button>

                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleToggleTemplate(tpl.id)}
                            className="p-1.5 text-slate-600 hover:bg-slate-100 rounded"
                            title={tpl.enabled ? 'Pausar template' : 'Ativar template'}
                          >
                            <Power className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={() => handleEditTemplate(tpl)}
                            className="p-1.5 text-slate-600 hover:bg-slate-100 rounded"
                            title="Editar template"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleDuplicateTemplate(tpl)}
                            className="p-1.5 text-slate-600 hover:bg-slate-100 rounded"
                            title="Duplicar template"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleDeleteTemplate(tpl)}
                            className="p-1.5 text-rose-600 hover:bg-rose-50 rounded"
                            title="Excluir template"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Live Preview & Real SMTP Test Dispatch */}
      {activePreviewTemplate && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 text-xs">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <div>
              <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Mail className="w-4 h-4 text-emerald-600" />
                <span>
                  Pré-visualização &amp; Disparo Real — {activePreviewTemplate.name}
                </span>
              </h4>
              <p className="text-xs text-slate-500">
                Simule a renderização dos placeholders com os professores, turmas e períodos letivos da unidade e realize o envio imediato via SMTP.
              </p>
            </div>

            <button
              type="button"
              disabled={sendingEmail}
              onClick={() => void handleDispatchPreviewEmail()}
              className="px-4 py-2 font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap self-start lg:self-auto disabled:opacity-60"
            >
              {sendingEmail ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span>Disparar E-mail Agora (SMTP)</span>
            </button>
          </div>

          {/* Simulation Controls */}
          <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
            <div className="md:col-span-2">
              <label className="block font-semibold text-slate-700 mb-1">
                Professor / Destinatário ({'{{professor_nome}}'})
              </label>
              {activeRecipientsPool.length > 0 ? (
                <select
                  value={selectedRecipientId}
                  onChange={(e) => setSelectedRecipientId(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
                >
                  {activeRecipientsPool.map((op) => (
                    <option key={op.id} value={op.id}>
                      {op.name} ({op.email})
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="email"
                  value={customRecipientEmail}
                  onChange={(e) => setCustomRecipientEmail(e.target.value)}
                  placeholder="professor@escola.edu.br"
                  className="w-full font-mono bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
                />
              )}
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Turma ({'{{turma_nome}}'})
              </label>
              {classrooms.length > 0 ? (
                <select
                  value={selectedClassId}
                  onChange={(e) => setSelectedClassId(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
                >
                  {classrooms.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value="8º Ano B"
                  readOnly
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-600"
                />
              )}
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Período ({'{{periodo_letivo}}'})
              </label>
              <input
                type="text"
                value={selectedPeriod}
                onChange={(e) => setSelectedPeriod(e.target.value)}
                placeholder="1º Bimestre Letivo"
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Valor ({'{{valor_estimado}}'})
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="text"
                  value={sampleClassesCount}
                  onChange={(e) => setSampleClassesCount(e.target.value)}
                  placeholder="24 aulas"
                  aria-label="Aulas ministradas"
                  className="w-full font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg px-2 py-2 text-slate-900"
                />
                <input
                  type="text"
                  value={sampleAmount}
                  onChange={(e) => setSampleAmount(e.target.value)}
                  placeholder="R$ 1.840,00"
                  aria-label="Valor estimado"
                  className="w-full font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg px-2 py-2 text-slate-900"
                />
              </div>
            </div>
          </div>

          {/* Rendered Email Preview */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2.5">
            <div className="text-[11px] text-slate-500 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
              <span>
                Para:{' '}
                <strong className="font-mono text-slate-800">
                  {selectedProfessor?.email || customRecipientEmail || adminSession.email}
                </strong>
              </span>
              <span>
                Categoria:{' '}
                <strong className="text-slate-800">
                  {CATEGORY_LABELS[activePreviewTemplate.category]}
                </strong>
              </span>
            </div>

            <div>
              <span className="text-[11px] font-semibold text-slate-500 block">
                Assunto renderizado:
              </span>
              <div className="font-semibold text-slate-900 text-sm mt-0.5">
                {renderedSubject}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-4 whitespace-pre-wrap font-sans text-xs text-slate-800 leading-relaxed">
              {renderedBody}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
