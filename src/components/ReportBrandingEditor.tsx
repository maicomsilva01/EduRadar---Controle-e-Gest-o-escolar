import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  Image as ImageIcon,
  Loader2,
  PenLine,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  ReportHeaderMode,
  SchoolReportBranding,
  UserSessionProfile,
} from '../types';
import { StorageService } from '../services/storageService';
import { SchoolRosterSyncService } from '../services/schoolRosterSyncService';
import { AuthRbacService } from '../services/authRbacService';

interface ReportBrandingEditorProps {
  adminSession: UserSessionProfile;
  onSaved?: (branding: SchoolReportBranding) => void;
  onClose?: () => void;
}

async function compressImageFileToDataUrl(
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

        // Try PNG first to preserve transparent logos
        let out = canvas.toDataURL('image/png');
        if (out.length <= maxChars) {
          resolve(out);
          return;
        }

        // Fill white background and compress as JPEG if PNG exceeded size limit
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
        reject(new Error('A imagem selecionada é muito pesada. Escolha um arquivo menor que 1 MB.'));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export const ReportBrandingEditor: React.FC<ReportBrandingEditorProps> = ({
  adminSession,
  onSaved,
  onClose,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const initial = StorageService.getReportBranding(adminSession.schoolName || '');

  const [headerMode, setHeaderMode] = useState<ReportHeaderMode>(initial.headerMode);
  const [logoDataUrl, setLogoDataUrl] = useState<string>(initial.logoDataUrl);
  const [schoolName, setSchoolName] = useState<string>(
    initial.schoolName || adminSession.schoolName || ''
  );
  const [maintainerOrg, setMaintainerOrg] = useState<string>(initial.maintainerOrg);
  const [cnpjOrInep, setCnpjOrInep] = useState<string>(initial.cnpjOrInep);
  const [address, setAddress] = useState<string>(initial.address);
  const [phone, setPhone] = useState<string>(initial.phone);
  const [contactEmail, setContactEmail] = useState<string>(initial.contactEmail);

  const [directorName, setDirectorName] = useState<string>(initial.directorName);
  const [viceDirectorName, setViceDirectorName] = useState<string>(initial.viceDirectorName);
  const [coordinatorName, setCoordinatorName] = useState<string>(initial.coordinatorName);

  const [processingImg, setProcessingImg] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setProcessingImg(true);
    setErrorMsg(null);
    try {
      const dataUrl = await compressImageFileToDataUrl(file, headerMode);
      setLogoDataUrl(dataUrl);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao carregar imagem.');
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
      const saved = StorageService.setReportBranding({
        schoolId: adminSession.schoolId,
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
        updatedByEmail: adminSession.email,
      });

      if (adminSession.schoolId && adminSession.schoolId !== 'legacy-lock') {
        await SchoolRosterSyncService.saveReportBranding(adminSession.schoolId, saved);
      }

      await AuthRbacService.logSchoolSettingsUpdated(
        adminSession,
        `Timbre/logo oficial e assinaturas do relatório PDF atualizados (${saved.schoolName || 'Escola'} · Direção, Vice-Direção e Coordenação).`
      );

      setSuccessMsg(
        'Timbre, dados da escola e assinaturas salvos e sincronizados com toda a equipe!'
      );
      if (onSaved) onSaved(saved);
    } catch (err) {
      setErrorMsg(
        `Erro ao salvar timbre da escola: ${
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
      className="bg-white border border-slate-200 rounded-xl p-5 shadow-2xs space-y-5"
    >
      <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
        <div>
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-emerald-600" />
            <h3 className="text-sm font-bold text-slate-900">
              Logo / Timbre da Escola & Assinaturas do Relatório PDF
            </h3>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Configure o cabeçalho oficial desta unidade escolar (logo + dados ou timbre completo) e os nomes dos 3 responsáveis pelas assinaturas.
          </p>
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 p-1"
            title="Fechar editor de timbre"
          >
            <X className="w-4 h-4" />
          </button>
        )}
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

      {/* Header Mode Switch */}
      <div className="space-y-2">
        <span className="text-xs font-semibold text-slate-700 block">
          Formato do Cabeçalho no PDF
        </span>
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
            <div className="text-xs font-bold">Logo da Escola + Dados Cadastrados</div>
            <div
              className={`text-[11px] mt-0.5 ${
                headerMode === 'logo_and_data' ? 'text-slate-300' : 'text-slate-500'
              }`}
            >
              Exibe o brasão/logo ao lado dos dados institucionais da escola.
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
              Usa a imagem do papel timbrado pronto no topo do documento.
            </div>
          </button>
        </div>
      </div>

      {/* Image Upload Block */}
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <span className="text-xs font-bold text-slate-800 block">
              {headerMode === 'timbre_banner'
                ? 'Arquivo de Timbre da Escola (PNG, JPG ou WebP)'
                : 'Arquivo do Logo / Brasão da Escola (PNG, JPG, SVG ou WebP)'}
            </span>
            <span className="text-[11px] text-slate-500">
              Otimizado automaticamente para impressão nítida em folha A4.
            </span>
          </div>

          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              onChange={handleImageUpload}
              className="hidden"
            />
            <button
              type="button"
              disabled={processingImg}
              onClick={() => fileInputRef.current?.click()}
              className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {processingImg ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              <span>
                {logoDataUrl
                  ? 'Trocar Imagem'
                  : headerMode === 'timbre_banner'
                  ? 'Anexar Timbre'
                  : 'Anexar Logo'}
              </span>
            </button>

            {logoDataUrl && (
              <button
                type="button"
                onClick={() => setLogoDataUrl('')}
                className="p-1.5 text-rose-600 hover:text-rose-800 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg"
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
              alt="Prévia do logo ou timbre da escola"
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
            <span>Nenhuma imagem anexada. O PDF exibirá os dados da escola informados abaixo.</span>
          </div>
        )}
      </div>

      {/* School Data Fields */}
      <div className="space-y-3">
        <span className="text-xs font-bold text-slate-800 block">
          Dados Institucionais da Escola (Exibidos no Cabeçalho do PDF)
        </span>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="sm:col-span-2">
            <label className="block font-semibold text-slate-700 mb-1">
              Nome Oficial da Escola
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
              Mantenedora / Secretaria / Rede (opcional)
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
              CNPJ / Código INEP (opcional)
            </label>
            <input
              type="text"
              value={cnpjOrInep}
              onChange={(e) => setCnpjOrInep(e.target.value)}
              placeholder="Ex: INEP 35001234 · CNPJ 00.000.000/0001-00"
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block font-semibold text-slate-700 mb-1">
              Endereço Completo (opcional)
            </label>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Ex: Rua das Flores, 250 — Centro — São Paulo/SP"
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Telefone Institucional (opcional)
            </label>
            <input
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="Ex: (11) 3344-5566"
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              E-mail Institucional (opcional)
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
      </div>

      {/* 3 Signatories Section */}
      <div className="pt-3 border-t border-slate-100 space-y-3">
        <div className="flex items-center gap-1.5">
          <PenLine className="w-3.5 h-3.5 text-emerald-600" />
          <span className="text-xs font-bold text-slate-800">
            Assinaturas da Homologação (Somente 3 Responsáveis)
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Nome do(a) Diretor(a)
            </label>
            <input
              type="text"
              value={directorName}
              onChange={(e) => setDirectorName(e.target.value)}
              placeholder="Nome completo do Diretor"
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Nome do(a) Vice-Diretor(a)
            </label>
            <input
              type="text"
              value={viceDirectorName}
              onChange={(e) => setViceDirectorName(e.target.value)}
              placeholder="Nome completo do Vice-Diretor"
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Nome do(a) Coordenador(a)
            </label>
            <input
              type="text"
              value={coordinatorName}
              onChange={(e) => setCoordinatorName(e.target.value)}
              placeholder="Nome completo do Coordenador"
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>
        </div>
      </div>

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
          className="px-4 py-2.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-2 disabled:opacity-60 shadow-2xs"
        >
          {saving ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Save className="w-4 h-4" />
          )}
          <span>Salvar Dados, Timbre & Assinaturas</span>
        </button>
      </div>
    </form>
  );
};
