import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  AlignCenter,
  AlignJustify,
  AlignLeft,
  Building2,
  CheckCircle2,
  Image as ImageIcon,
  Loader2,
  PanelBottom,
  PanelTop,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  FicaiFooterConfig,
  ReportHeaderMode,
  SchoolReportBranding,
  UserSessionProfile,
} from '../types';
import { StorageService } from '../services/storageService';
import { SchoolRosterSyncService } from '../services/schoolRosterSyncService';
import { AuthRbacService } from '../services/authRbacService';

interface FicaiHeaderFooterCustomizerProps {
  userSession?: UserSessionProfile;
  branding: SchoolReportBranding;
  footerConfig: FicaiFooterConfig;
  onSaved?: (next: {
    branding: SchoolReportBranding;
    footerConfig: FicaiFooterConfig;
  }) => void;
  onClose?: () => void;
}

async function compressLogoImageToDataUrl(
  file: File,
  mode: ReportHeaderMode
): Promise<string> {
  const maxWidth = mode === 'timbre_banner' ? 1200 : 420;
  const maxHeight = mode === 'timbre_banner' ? 360 : 420;
  const maxChars = 320000;

  if (file.type === 'image/svg+xml') {
    const text = await file.text();
    const encoded = `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(text)))}`;
    if (encoded.length <= maxChars) {
      return encoded;
    }
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Não foi possível ler o arquivo de imagem.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Formato de imagem inválido ou corrompido.'));
      img.onload = () => {
        let width = img.naturalWidth || img.width;
        let height = img.naturalHeight || img.height;

        const ratio = Math.min(maxWidth / width, maxHeight / height, 1);
        width = Math.max(1, Math.round(width * ratio));
        height = Math.max(1, Math.round(height * ratio));

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Falha ao processar imagem no navegador.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);

        let out = canvas.toDataURL('image/png');
        if (out.length <= maxChars) {
          resolve(out);
          return;
        }

        ctx.globalCompositeOperation = 'destination-over';
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);

        for (const q of [0.85, 0.72, 0.58, 0.45]) {
          out = canvas.toDataURL('image/jpeg', q);
          if (out.length <= maxChars) {
            resolve(out);
            return;
          }
        }
        reject(new Error('A imagem selecionada é muito grande. Escolha um arquivo menor que 1 MB.'));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export const FicaiHeaderFooterCustomizer: React.FC<FicaiHeaderFooterCustomizerProps> = ({
  userSession,
  branding,
  footerConfig,
  onSaved,
  onClose,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isAdmin = userSession?.role === 'admin';

  const [activeSection, setActiveSection] = useState<'header' | 'footer'>('header');

  // Header / Timbre fields
  const [headerMode, setHeaderMode] = useState<ReportHeaderMode>(branding.headerMode);
  const [logoDataUrl, setLogoDataUrl] = useState<string>(branding.logoDataUrl);
  const [schoolName, setSchoolName] = useState<string>(
    branding.schoolName || userSession?.schoolName || ''
  );
  const [maintainerOrg, setMaintainerOrg] = useState<string>(branding.maintainerOrg);
  const [cnpjOrInep, setCnpjOrInep] = useState<string>(branding.cnpjOrInep);
  const [address, setAddress] = useState<string>(branding.address);
  const [phone, setPhone] = useState<string>(branding.phone);
  const [contactEmail, setContactEmail] = useState<string>(branding.contactEmail);

  // Signatures (kept preserved or editable in sync)
  const [directorName, setDirectorName] = useState<string>(branding.directorName);
  const [viceDirectorName, setViceDirectorName] = useState<string>(branding.viceDirectorName);
  const [coordinatorName, setCoordinatorName] = useState<string>(branding.coordinatorName);

  // Footer fields
  const [footerText, setFooterText] = useState<string>(footerConfig.footerText);
  const [footerNote, setFooterNote] = useState<string>(footerConfig.footerNote);
  const [alignment, setAlignment] = useState<'center' | 'left' | 'between'>(
    footerConfig.alignment
  );
  const [showTimestamp, setShowTimestamp] = useState<boolean>(footerConfig.showTimestamp);

  const [processingImg, setProcessingImg] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const handleLogoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setProcessingImg(true);
    setErrorMsg(null);
    try {
      const dataUrl = await compressLogoImageToDataUrl(file, headerMode);
      setLogoDataUrl(dataUrl);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao processar arquivo de logo.');
    } finally {
      setProcessingImg(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const savedBranding = StorageService.setReportBranding({
        schoolId: userSession?.schoolId || branding.schoolId,
        headerMode,
        logoDataUrl,
        schoolName,
        maintainerOrg,
        cnpjOrInep,
        address,
        phone,
        contactEmail,
        directorName,
        viceDirectorName,
        coordinatorName,
        updatedByEmail: userSession?.email,
      });

      const savedFooter = StorageService.setFicaiFooterConfig({
        footerText,
        footerNote,
        alignment,
        showTimestamp,
      });

      if (
        isAdmin &&
        userSession?.schoolId &&
        userSession.schoolId !== 'legacy-lock'
      ) {
        await SchoolRosterSyncService.saveReportBranding(userSession.schoolId, savedBranding);
        await AuthRbacService.logSchoolSettingsUpdated(
          userSession,
          `Cabeçalho e rodapé customizáveis da FICAI atualizados (${savedBranding.schoolName || 'Escola'}).`
        );
      }

      setSuccessMsg(
        'Cabeçalho (logo/timbre escolar) e rodapé customizáveis salvos e aplicados automaticamente para visualização, impressão e PDF!'
      );
      if (onSaved) {
        onSaved({ branding: savedBranding, footerConfig: savedFooter });
      }
    } catch (err) {
      setErrorMsg(
        `Erro ao salvar configurações: ${
          err instanceof Error ? err.message : 'Tente novamente.'
        }`
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={handleSave}
      className="no-print bg-white border border-slate-200 rounded-xl p-5 space-y-5"
    >
      {/* Module Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
        <div>
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-emerald-700" />
            <h3 className="text-sm font-bold text-slate-900">
              Cabeçalho e Rodapé Customizáveis (FICAI Oficial)
            </h3>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Selecione o arquivo de imagem (logo ou timbre), preencha os dados escolares e configure o rodapé aplicados automaticamente ao imprimir ou gerar PDF.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setActiveSection('header')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                activeSection === 'header'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <PanelTop className="w-3.5 h-3.5" />
              <span>Cabeçalho & Timbre</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSection('footer')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                activeSection === 'footer'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <PanelBottom className="w-3.5 h-3.5" />
              <span>Rodapé & Impressão</span>
            </button>
          </div>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="text-slate-400 hover:text-slate-700 p-1.5"
              title="Fechar módulo"
              aria-label="Fechar módulo de cabeçalho e rodapé"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 text-rose-900 text-xs rounded-lg p-3 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs rounded-lg p-3 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {activeSection === 'header' ? (
        <div className="space-y-4">
          {/* Header Format Choice */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setHeaderMode('logo_and_data')}
              className={`text-left p-3 rounded-lg border transition-colors ${
                headerMode === 'logo_and_data'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <div className="text-xs font-bold">Logo da Escola + Dados do Timbre</div>
              <div
                className={`text-[11px] mt-0.5 ${
                  headerMode === 'logo_and_data' ? 'text-slate-300' : 'text-slate-500'
                }`}
              >
                Exibe o brasão/logotipo ao lado das informações da unidade escolar.
              </div>
            </button>

            <button
              type="button"
              onClick={() => setHeaderMode('timbre_banner')}
              className={`text-left p-3 rounded-lg border transition-colors ${
                headerMode === 'timbre_banner'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <div className="text-xs font-bold">Timbre Completo (Arte Horizontal)</div>
              <div
                className={`text-[11px] mt-0.5 ${
                  headerMode === 'timbre_banner' ? 'text-slate-300' : 'text-slate-500'
                }`}
              >
                Exibe a imagem do papel timbrado pronta em destaque no topo da folha A4.
              </div>
            </button>
          </div>

          {/* Image File Selection */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <span className="text-xs font-bold text-slate-800 block">
                  {headerMode === 'timbre_banner'
                    ? 'Arquivo de Imagem do Timbre Escolar (PNG, JPG, WebP ou SVG)'
                    : 'Arquivo de Imagem da Logo / Brasão (PNG, JPG, WebP ou SVG)'}
                </span>
                <span className="text-[11px] text-slate-500">
                  Aplicado automaticamente no cabeçalho da FICAI na tela, impressão e PDF.
                </span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/svg+xml"
                  onChange={handleLogoFileChange}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={processingImg}
                  onClick={() => fileInputRef.current?.click()}
                  className="px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
                >
                  {processingImg ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Upload className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {logoDataUrl ? 'Trocar Arquivo de Logo' : 'Selecionar Arquivo (Logo)'}
                  </span>
                </button>

                {logoDataUrl && (
                  <button
                    type="button"
                    onClick={() => setLogoDataUrl('')}
                    className="p-2 text-rose-600 hover:text-rose-800 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg"
                    title="Remover imagem"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {logoDataUrl ? (
              <div className="bg-white border border-slate-200 rounded-lg p-3 flex items-center justify-center">
                <img
                  src={logoDataUrl}
                  alt="Prévia do logotipo ou timbre selecionado"
                  referrerPolicy="no-referrer"
                  className={
                    headerMode === 'timbre_banner'
                      ? 'max-h-28 w-auto object-contain'
                      : 'max-h-20 max-w-[180px] object-contain'
                  }
                />
              </div>
            ) : (
              <div className="border border-dashed border-slate-300 rounded-lg p-4 text-center text-[11px] text-slate-500 flex items-center justify-center gap-2">
                <ImageIcon className="w-4 h-4 text-slate-400" />
                <span>Nenhuma imagem selecionada. Clique em "Selecionar Arquivo (Logo)" para incluir o brasão ou timbre.</span>
              </div>
            )}
          </div>

          {/* School Timbre Text Fields */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="sm:col-span-2">
              <label className="block font-semibold text-slate-700 mb-1">
                Nome Oficial da Escola (Timbre)
              </label>
              <input
                type="text"
                value={schoolName}
                onChange={(e) => setSchoolName(e.target.value)}
                placeholder="Ex: E.E. Prof. Manoel Pereira da Silva"
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Mantenedora / Secretaria / Diretoria de Ensino
              </label>
              <input
                type="text"
                value={maintainerOrg}
                onChange={(e) => setMaintainerOrg(e.target.value)}
                placeholder="Ex: Secretaria Municipal de Educação"
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Código INEP / CNPJ
              </label>
              <input
                type="text"
                value={cnpjOrInep}
                onChange={(e) => setCnpjOrInep(e.target.value)}
                placeholder="Ex: INEP 35084912 · CNPJ 00.000.000/0001-00"
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block font-semibold text-slate-700 mb-1">
                Endereço Escolar Completo
              </label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Ex: Av. das Nações Unidas, 1420 — Centro"
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Telefone da Secretaria
              </label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="Ex: (11) 3290-1100"
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                E-mail Institucional
              </label>
              <input
                type="email"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                placeholder="Ex: secretaria@escola.edu.br"
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          </div>

          {/* 3 Signatories synced seamlessly */}
          <div className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Diretor(a) Escolar
              </label>
              <input
                type="text"
                value={directorName}
                onChange={(e) => setDirectorName(e.target.value)}
                placeholder="Nome para assinatura"
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Vice-Diretor(a) Escolar
              </label>
              <input
                type="text"
                value={viceDirectorName}
                onChange={(e) => setViceDirectorName(e.target.value)}
                placeholder="Nome para assinatura"
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Coordenação Pedagógica
              </label>
              <input
                type="text"
                value={coordinatorName}
                onChange={(e) => setCoordinatorName(e.target.value)}
                placeholder="Nome para assinatura"
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-4 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Texto Principal do Rodapé da FICAI
            </label>
            <input
              type="text"
              value={footerText}
              onChange={(e) => setFooterText(e.target.value)}
              placeholder="Ex: Instrumento oficial de comunicação intersetorial · Busca Ativa Escolar e Rede de Proteção."
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Observação Complementar / Referência Legal ou Conselho Tutelar (opcional)
            </label>
            <input
              type="text"
              value={footerNote}
              onChange={(e) => setFooterNote(e.target.value)}
              placeholder="Ex: Conselho Tutelar Regional · Portaria SME nº 42/2025 · Sigilo Estatutário (ECA)"
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
            <div>
              <span className="block font-semibold text-slate-700 mb-1.5">
                Alinhamento do Rodapé na Impressão / PDF
              </span>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => setAlignment('center')}
                  className={`py-2 px-2.5 rounded-lg border font-medium inline-flex items-center justify-center gap-1.5 ${
                    alignment === 'center'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <AlignCenter className="w-3.5 h-3.5" />
                  <span>Centralizado</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAlignment('left')}
                  className={`py-2 px-2.5 rounded-lg border font-medium inline-flex items-center justify-center gap-1.5 ${
                    alignment === 'left'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <AlignLeft className="w-3.5 h-3.5" />
                  <span>Esquerda</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAlignment('between')}
                  className={`py-2 px-2.5 rounded-lg border font-medium inline-flex items-center justify-center gap-1.5 ${
                    alignment === 'between'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <AlignJustify className="w-3.5 h-3.5" />
                  <span>Distribuído</span>
                </button>
              </div>
            </div>

            <div className="flex items-end pb-1.5">
              <label className="flex items-center gap-2 cursor-pointer text-slate-700 font-medium">
                <input
                  type="checkbox"
                  checked={showTimestamp}
                  onChange={(e) => setShowTimestamp(e.target.checked)}
                  className="rounded text-emerald-600 focus:ring-emerald-500"
                />
                <span>Exibir data, hora e protocolo de emissão no rodapé</span>
              </label>
            </div>
          </div>
        </div>
      )}

      {/* Save Row */}
      <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900"
          >
            Fechar
          </button>
        )}
        <button
          type="submit"
          disabled={saving}
          className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-2 disabled:opacity-60 whitespace-nowrap"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          <span>Aplicar e Salvar Cabeçalho e Rodapé</span>
        </button>
      </div>
    </form>
  );
};
