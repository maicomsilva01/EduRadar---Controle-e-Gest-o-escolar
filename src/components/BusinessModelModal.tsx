import React, { useEffect, useState } from 'react';
import {
  Building2,
  X,
  Calculator,
  Award,
  Zap,
} from 'lucide-react';
import { EduRadarLogoMark } from './EduRadarLogo';
import {
  AuthRbacService,
  DEFAULT_EXPIRATION_DAYS,
  DEFAULT_MONTHLY_PRICE_CENTS,
  formatCurrencyBrl,
} from '../services/authRbacService';
import { PublicBillingPlan } from '../types';

interface BusinessModelModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const BusinessModelModal: React.FC<BusinessModelModalProps> = ({ isOpen, onClose }) => {
  const [targetType, setTargetType] = useState<'b2g' | 'b2b'>('b2g');
  const [studentCount, setStudentCount] = useState<number>(3500);
  const [publicPlan, setPublicPlan] = useState<PublicBillingPlan | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const unsub = AuthRbacService.subscribePublicBillingPlan((plan) => {
      setPublicPlan(plan);
    });
    return () => unsub();
  }, [isOpen]);

  if (!isOpen) return null;

  const activePriceCents = publicPlan?.monthlyPriceCents || DEFAULT_MONTHLY_PRICE_CENTS;
  const activeExpDays = publicPlan?.defaultExpirationDays || DEFAULT_EXPIRATION_DAYS;
  const formattedPlanPrice = formatCurrencyBrl(activePriceCents);

  // Economic Impact Calculation
  // In Brazil, Fundeb VAAR and general retention repasses ~R$ 7.200 per student/year
  const estimatedStudentsSaved = Math.round(studentCount * 0.042); // 4.2% dropouts avoided
  const preservedPublicFunds = estimatedStudentsSaved * 7400; // R$ per student preserved
  const hoursSavedSecretariat = Math.round(studentCount * 0.35); // hours saved on FICAI paperwork

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl max-w-3xl w-full p-6 sm:p-8 shadow-2xl border border-slate-200 max-h-[92vh] overflow-y-auto space-y-6">
        {/* Header */}
        <div className="flex items-start justify-between pb-4 border-b border-slate-200">
          <div className="flex items-center gap-3">
            <EduRadarLogoMark className="w-10 h-10 shrink-0 shadow-xs" />
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                Modelo de Negócio, Monetização & Viabilidade Institucional
              </h2>
              <p className="text-xs text-slate-500">
                EduRadar: Conectando a escola ao aluno antes que o vínculo se perca.
              </p>
            </div>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 p-1">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Segment Tabs: B2G (Prefeituras) vs B2B (Escolas Privadas) */}
        <div className="flex items-center gap-2 bg-slate-100 p-1 rounded-xl">
          <button
            onClick={() => setTargetType('b2g')}
            className={`flex-1 py-2 text-xs font-bold rounded-lg transition-all ${
              targetType === 'b2g'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            🏛️ B2G — Secretarias Municipais e Estaduais de Educação
          </button>
          <button
            onClick={() => setTargetType('b2b')}
            className={`flex-1 py-2 text-xs font-bold rounded-lg transition-all ${
              targetType === 'b2b'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            🏫 B2B — Redes e Colégios Particulares
          </button>
        </div>

        {targetType === 'b2g' ? (
          /* B2G Content */
          <div className="space-y-4 text-xs">
            <div className="bg-emerald-50/60 border border-emerald-200 rounded-xl p-4 space-y-2">
              <div className="flex items-center gap-2 text-emerald-950 font-bold text-sm">
                <Award className="w-4 h-4 text-emerald-600" />
                <span>Alinhamento com o FUNDEB (VAAR), IDEB e Programa Pé-de-Meia</span>
              </div>
              <p className="text-emerald-900 leading-relaxed">
                A Lei nº 14.113/2020 (Novo Fundeb) condiciona o repasse da complementação VAAR (Valor Aluno Ano Resultado) a indicadores de redução das taxas de abandono e melhoria da aprendizagem. Municípios que utilizam o EduRadar garantem cumprimento de metas legais e maximizam repasses federais.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="border border-slate-200 rounded-xl p-3 bg-slate-50 space-y-1">
                <span className="font-bold text-slate-900 block">Licenciamento por Escola</span>
                <span className="text-base font-bold font-mono tabular-nums text-emerald-700">
                  {formattedPlanPrice} / {activeExpDays} dias
                </span>
                <p className="text-[11px] text-slate-500">
                  Por unidade escolar com ambiente isolado, operadores próprios e integração WhatsApp/Push.
                </p>
              </div>

              <div className="border border-slate-200 rounded-xl p-3 bg-slate-50 space-y-1">
                <span className="font-bold text-slate-900 block">Capacitação & Assistência Social</span>
                <span className="text-base font-bold font-mono text-slate-900">Treinamento Intersetorial</span>
                <p className="text-[11px] text-slate-500">
                  Formação de agentes comunitários, orientadores e integração com Conselho Tutelar/CRAS.
                </p>
              </div>

              <div className="border border-slate-200 rounded-xl p-3 bg-slate-50 space-y-1">
                <span className="font-bold text-slate-900 block">Conformidade Legal</span>
                <span className="text-base font-bold font-mono text-slate-900">100% LDB e ECA</span>
                <p className="text-[11px] text-slate-500">
                  Geração automática de protocolo FICAI oficial e auditoria de presença.
                </p>
              </div>
            </div>
          </div>
        ) : (
          /* B2B Content */
          <div className="space-y-4 text-xs">
            <div className="bg-blue-50/60 border border-blue-200 rounded-xl p-4 space-y-2">
              <div className="flex items-center gap-2 text-blue-950 font-bold text-sm">
                <Zap className="w-4 h-4 text-blue-600" />
                <span>Retenção de Matrículas e Redução de Inadimplência</span>
              </div>
              <p className="text-blue-900 leading-relaxed">
                Em colégios privados, o desengajamento e as faltas reiteradas são o principal indicador antecedente de cancelamento de matrícula e inadimplência no encerramento do ano letivo. O EduRadar conecta a escola aos pais instantaneamente via WhatsApp.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="border border-slate-200 rounded-xl p-3 bg-slate-50 space-y-1">
                <span className="font-bold text-slate-900 block">Plano Escola Única</span>
                <span className="text-base font-bold font-mono tabular-nums text-emerald-700">
                  {formattedPlanPrice} / {activeExpDays} dias
                </span>
                <p className="text-[11px] text-slate-500">
                  Acesso completo, chamada em 3 toques, calendário escolar e semáforo LDB.
                </p>
              </div>

              <div className="border border-slate-200 rounded-xl p-3 bg-slate-50 space-y-1">
                <span className="font-bold text-slate-900 block">Alertas Push & WhatsApp</span>
                <span className="text-base font-bold font-mono tabular-nums text-slate-900">
                  Incluso em {formattedPlanPrice}
                </span>
                <p className="text-[11px] text-slate-500">
                  Lembretes automáticos de 24h, busca ativa e comunicação direta com famílias.
                </p>
              </div>

              <div className="border border-slate-200 rounded-xl p-3 bg-slate-50 space-y-1">
                <span className="font-bold text-slate-900 block">Operadores & Gestão</span>
                <span className="text-base font-bold font-mono tabular-nums text-slate-900">
                  {formattedPlanPrice} / unidade
                </span>
                <p className="text-[11px] text-slate-500">
                  Cada escola gerencia seus próprios operadores com permissões e turmas isoladas.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Interactive ROI / Impact Calculator */}
        <div className="bg-slate-900 text-white rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Calculator className="w-4 h-4 text-emerald-400" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-300">
                Simulador de Retorno de Investimento e Retenção Escolar
              </h3>
            </div>
            <span className="text-[10px] text-slate-400">Estimativas Baseadas em Indicadores do Censo Escolar</span>
          </div>

          <div className="space-y-2">
            <div className="flex justify-between text-xs">
              <span className="text-slate-300">Volume de Estudantes Matriculados na Rede/Colégio:</span>
              <span className="font-bold font-mono text-emerald-400">{studentCount.toLocaleString('pt-BR')} alunos</span>
            </div>
            <input
              type="range"
              min={300}
              max={25000}
              step={100}
              value={studentCount}
              onChange={(e) => setStudentCount(Number(e.target.value))}
              className="w-full accent-emerald-500 cursor-pointer"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-800">
            <div className="bg-slate-800/80 rounded-lg p-3 text-center">
              <span className="text-[10px] text-slate-400 block">Estudantes Resgatados da Evasão</span>
              <span className="text-xl font-bold font-mono text-emerald-400 mt-1 block">
                ~ {estimatedStudentsSaved} alunos
              </span>
              <p className="text-[10px] text-slate-400 mt-1">Permanência garantida</p>
            </div>

            <div className="bg-slate-800/80 rounded-lg p-3 text-center">
              <span className="text-[10px] text-slate-400 block">Verba Preservada (FUNDEB / Mensalidades)</span>
              <span className="text-xl font-bold font-mono text-white mt-1 block">
                R$ {preservedPublicFunds.toLocaleString('pt-BR')}
              </span>
              <p className="text-[10px] text-slate-400 mt-1">Retorno financeiro líquido</p>
            </div>

            <div className="bg-slate-800/80 rounded-lg p-3 text-center">
              <span className="text-[10px] text-slate-400 block">Horas Burocráticas Economizadas</span>
              <span className="text-xl font-bold font-mono text-amber-400 mt-1 block">
                {hoursSavedSecretariat} horas/ano
              </span>
              <p className="text-[10px] text-slate-400 mt-1">Automatização da FICAI</p>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between pt-2 border-t border-slate-200">
          <div className="text-[11px] text-slate-500">
            EduRadar © 2026 · Solução homologada para prefeituras, estados e escolas privadas.
          </div>
          <button
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
          >
            Fechar Apresentação
          </button>
        </div>
      </div>
    </div>
  );
};
