import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  BuscaAtivaCase,
  Classroom,
  FicaiFooterConfig,
  SchoolReportBranding,
  Student,
} from '../types';
import { CAUSE_LABELS } from '../data/mockData';

export interface FicaiStudentSnapshot {
  name: string;
  ra: string;
  grade: string;
  classroomName?: string;
  birthDate: string;
  guardianName: string;
  guardianRelationship: string;
  guardianPhone: string;
  guardianSecondaryName?: string;
  guardianSecondaryPhone?: string;
  street: string;
  number: string;
  neighborhood: string;
  city: string;
  zipCode: string;
  referencePoint?: string;
}

export interface FicaiPdfParams {
  branding: SchoolReportBranding;
  footerConfig?: FicaiFooterConfig;
  fallbackSchoolName: string;
  student: Student;
  studentSnapshot: FicaiStudentSnapshot;
  classroom?: Classroom;
  relatedCase?: BuscaAtivaCase;
  protocolNumber: string;
  councilNotes?: string;
}

export interface FicaiPdfResult {
  fileName: string;
  blobUrl: string;
  pageCount: number;
  sizeKb: number;
}

function sanitizePdfText(value: string): string {
  return (value || '')
    .replace(/≥/g, '>=')
    .replace(/≤/g, '<=')
    .replace(/→/g, '->')
    .replace(/•/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'");
}

interface LoadedPngImage {
  dataUrl: string;
  width: number;
  height: number;
}

async function loadNormalizedPngImage(src: string): Promise<LoadedPngImage | null> {
  if (!src) return null;
  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, 2000);

    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      try {
        const w = img.naturalWidth || img.width || 240;
        const h = img.naturalHeight || img.height || 80;
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve({
          dataUrl: canvas.toDataURL('image/png'),
          width: w,
          height: h,
        });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        resolve(null);
      }
    };
    img.src = src;
  });
}

function formatBirthDatePtBr(raw: string): string {
  if (!raw) return 'Não informado';
  const parts = raw.split('-');
  if (parts.length === 3 && parts[0].length === 4) {
    return `${parts[2].slice(0, 2)}/${parts[1]}/${parts[0]}`;
  }
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? raw : d.toLocaleDateString('pt-BR');
}

function getLastTableFinalY(doc: jsPDF, fallbackY: number): number {
  const internalDoc = doc as unknown as { lastAutoTable?: { finalY?: number } };
  return internalDoc.lastAutoTable?.finalY ?? fallbackY;
}

export async function generateFicaiOfficialPdf(
  params: FicaiPdfParams
): Promise<FicaiPdfResult> {
  const {
    branding,
    footerConfig,
    fallbackSchoolName,
    student,
    studentSnapshot,
    relatedCase,
    protocolNumber,
    councilNotes,
  } = params;

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;
  const bottomLimit = pageHeight - 18;
  let cursorY = 14;

  const ensureSpace = (neededMm: number) => {
    if (cursorY + neededMm > bottomLimit) {
      doc.addPage();
      cursorY = 16;
    }
  };

  const schoolDisplayName = sanitizePdfText(
    branding.schoolName || fallbackSchoolName || 'Unidade Escolar'
  );
  const maintainerOrg = sanitizePdfText(
    branding.maintainerOrg || 'República Federativa do Brasil · Secretaria de Educação'
  );
  const lineDocInfo = sanitizePdfText(
    [branding.cnpjOrInep, branding.address].filter(Boolean).join(' · ')
  );
  const lineContactInfo = sanitizePdfText(
    [branding.phone, branding.contactEmail].filter(Boolean).join(' · ')
  );

  // 1. Institutional Header (Logo or Timbre Banner)
  const loadedLogo = branding.logoDataUrl
    ? await loadNormalizedPngImage(branding.logoDataUrl)
    : null;

  if (branding.headerMode === 'timbre_banner' && loadedLogo) {
    const maxW = contentWidth;
    const maxH = 26;
    const ratio = Math.min(maxW / loadedLogo.width, maxH / loadedLogo.height);
    const drawW = loadedLogo.width * ratio;
    const drawH = loadedLogo.height * ratio;
    doc.addImage(
      loadedLogo.dataUrl,
      'PNG',
      marginX + (contentWidth - drawW) / 2,
      cursorY,
      drawW,
      drawH
    );
    cursorY += drawH + 3;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(maintainerOrg.toUpperCase(), pageWidth / 2, cursorY, { align: 'center' });
    cursorY += 3.8;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text(schoolDisplayName.toUpperCase(), pageWidth / 2, cursorY, { align: 'center' });
    cursorY += 4;

    if (lineDocInfo) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.8);
      doc.setTextColor(71, 85, 105);
      doc.text(lineDocInfo, pageWidth / 2, cursorY, { align: 'center', maxWidth: contentWidth });
      cursorY += 3.6;
    }
    if (lineContactInfo) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.8);
      doc.setTextColor(71, 85, 105);
      doc.text(lineContactInfo, pageWidth / 2, cursorY, { align: 'center', maxWidth: contentWidth });
      cursorY += 3.8;
    }
  } else if (loadedLogo) {
    const maxW = 32;
    const maxH = 18;
    const ratio = Math.min(maxW / loadedLogo.width, maxH / loadedLogo.height);
    const drawW = loadedLogo.width * ratio;
    const drawH = loadedLogo.height * ratio;
    doc.addImage(loadedLogo.dataUrl, 'PNG', marginX, cursorY, drawW, drawH);

    const textStartX = marginX + drawW + 5;
    const textMaxW = contentWidth - drawW - 5;
    let textY = cursorY + 3.2;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(71, 85, 105);
    doc.text(maintainerOrg.toUpperCase(), textStartX, textY, { maxWidth: textMaxW });
    textY += 4;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.8);
    doc.setTextColor(15, 23, 42);
    doc.text(schoolDisplayName.toUpperCase(), textStartX, textY, { maxWidth: textMaxW });
    textY += 4.3;

    if (lineDocInfo) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.8);
      doc.setTextColor(71, 85, 105);
      doc.text(lineDocInfo, textStartX, textY, { maxWidth: textMaxW });
      textY += 3.6;
    }
    if (lineContactInfo) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.8);
      doc.setTextColor(71, 85, 105);
      doc.text(lineContactInfo, textStartX, textY, { maxWidth: textMaxW });
      textY += 3.6;
    }
    cursorY = Math.max(cursorY + drawH, textY) + 3;
  } else {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(maintainerOrg.toUpperCase(), pageWidth / 2, cursorY + 2, { align: 'center' });
    cursorY += 5.5;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text(schoolDisplayName.toUpperCase(), pageWidth / 2, cursorY + 2, { align: 'center' });
    cursorY += 5.5;

    if (lineDocInfo) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.8);
      doc.setTextColor(71, 85, 105);
      doc.text(lineDocInfo, pageWidth / 2, cursorY + 1, { align: 'center', maxWidth: contentWidth });
      cursorY += 3.8;
    }
    if (lineContactInfo) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.8);
      doc.setTextColor(71, 85, 105);
      doc.text(lineContactInfo, pageWidth / 2, cursorY + 1, { align: 'center', maxWidth: contentWidth });
      cursorY += 3.8;
    }
    cursorY += 2;
  }

  // Top divider
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.6);
  doc.line(marginX, cursorY, pageWidth - marginX, cursorY);
  cursorY += 5;

  // FICAI Title & Legal Basis
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('FICHA DE COMUNICAÇÃO DE ALUNO INFREQUENTE - FICAI', pageWidth / 2, cursorY, {
    align: 'center',
  });
  cursorY += 4.5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(71, 85, 105);
  doc.text(
    'Em conformidade com o Artigo 12, VII e Artigo 24, VI da Lei nº 9.394/1996 (LDBEN) e Artigo 56, II da Lei nº 8.069/1990 (ECA)',
    pageWidth / 2,
    cursorY,
    { align: 'center', maxWidth: contentWidth }
  );
  cursorY += 4;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(sanitizePdfText(`Protocolo: ${protocolNumber}`), pageWidth / 2, cursorY, {
    align: 'center',
  });
  cursorY += 5.5;

  const drawSectionBar = (title: string) => {
    ensureSpace(14);
    doc.setFillColor(241, 245, 249);
    doc.roundedRect(marginX, cursorY, contentWidth, 6.2, 0.8, 0.8, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(30, 41, 59);
    doc.text(sanitizePdfText(title.toUpperCase()), marginX + 2.5, cursorY + 4.3);
    cursorY += 8.2;
  };

  // Section 1: Identificação da Unidade Escolar
  drawSectionBar('1. Identificação da Unidade Escolar');
  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX },
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 8,
      cellPadding: 2,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
    },
    body: [
      [
        `Escola: ${schoolDisplayName}`,
        `CNPJ / INEP: ${sanitizePdfText(branding.cnpjOrInep || 'Não informado')}`,
      ],
      [
        `Mantenedora / Rede: ${sanitizePdfText(branding.maintainerOrg || 'Não informado')}`,
        `Telefone / E-mail: ${lineContactInfo || 'Não informado'}`,
      ],
      [
        {
          content: `Endereço: ${sanitizePdfText(branding.address || 'Não informado')}`,
          colSpan: 2,
        },
      ],
    ],
  });
  cursorY = getLastTableFinalY(doc, cursorY + 18) + 5;

  // Section 2: Identificação do Aluno e dos Responsáveis
  drawSectionBar('2. Identificação do(a) Aluno(a) e dos Responsáveis');
  const fullAddress = sanitizePdfText(
    `${studentSnapshot.street || 'Rua não informada'}, nº ${studentSnapshot.number || 'S/N'} - Bairro: ${
      studentSnapshot.neighborhood || 'Não informado'
    }${studentSnapshot.city ? ` - ${studentSnapshot.city}` : ''}, CEP: ${
      studentSnapshot.zipCode || 'Não informado'
    }${studentSnapshot.referencePoint ? ` (Ref: ${studentSnapshot.referencePoint})` : ''}`
  );
  const secondaryGuardianLine = studentSnapshot.guardianSecondaryPhone
    ? ` · Secundário: ${sanitizePdfText(studentSnapshot.guardianSecondaryName || 'Contato 2')} (${sanitizePdfText(studentSnapshot.guardianSecondaryPhone)})`
    : '';

  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX },
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 8,
      cellPadding: 2,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
    },
    body: [
      [
        `Nome do Aluno: ${sanitizePdfText(studentSnapshot.name)}`,
        `Registro do Aluno (RA): ${sanitizePdfText(studentSnapshot.ra)}`,
      ],
      [
        `Série / Turma: ${sanitizePdfText(
          studentSnapshot.classroomName
            ? `${studentSnapshot.grade} (${studentSnapshot.classroomName})`
            : studentSnapshot.grade
        )}`,
        `Data de Nascimento: ${formatBirthDatePtBr(studentSnapshot.birthDate)}`,
      ],
      [
        `Responsável Legal: ${sanitizePdfText(studentSnapshot.guardianName)}${
          studentSnapshot.guardianRelationship
            ? ` (${sanitizePdfText(studentSnapshot.guardianRelationship)})`
            : ''
        }`,
        `Telefone(s): ${sanitizePdfText(studentSnapshot.guardianPhone || 'Não informado')}${secondaryGuardianLine}`,
      ],
      [
        {
          content: `Endereço Residencial: ${fullAddress}`,
          colSpan: 2,
        },
      ],
    ],
  });
  cursorY = getLastTableFinalY(doc, cursorY + 24) + 5;

  // Section 3: Demonstrativo da Infrequência Escolar
  drawSectionBar('3. Demonstrativo da Infrequência Escolar e Risco de Evasão');
  const kpiGap = 3;
  const kpiW = (contentWidth - kpiGap * 3) / 4;
  const stats = [
    { label: 'Total de Aulas Dadas', val: String(student.totalDays), color: [15, 23, 42] as [number, number, number] },
    { label: 'Faltas Acumuladas', val: String(student.totalAbsences), color: [190, 18, 60] as [number, number, number] },
    { label: 'Frequência Letiva', val: `${student.attendanceRate}%`, color: [190, 18, 60] as [number, number, number] },
    { label: 'Faltas Consecutivas', val: `${student.consecutiveAbsences} dias`, color: [180, 83, 9] as [number, number, number] },
  ];
  ensureSpace(22);
  stats.forEach((st, i) => {
    const x = marginX + i * (kpiW + kpiGap);
    doc.setDrawColor(203, 213, 225);
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(x, cursorY, kpiW, 13.5, 1, 1, 'FD');
    const cx = x + kpiW / 2;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(st.label, cx, cursorY + 4.5, { align: 'center' });
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(...st.color);
    doc.text(st.val, cx, cursorY + 10.5, { align: 'center' });
  });
  cursorY += 16.5;

  const absencePct = Math.max(0, Number((100 - student.attendanceRate).toFixed(1)));
  const basisText = sanitizePdfText(
    `Fundamento: O percentual de faltas do(a) discente atingiu ${absencePct}% do total de aulas ministradas, ultrapassando os limites preventivos e incidindo na obrigatoriedade de comunicação aos órgãos competentes (Conselho Tutelar), nos termos do Art. 56, inciso II da Lei nº 8.069/90 (ECA).`
  );
  const basisLines = doc.splitTextToSize(basisText, contentWidth);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text(basisLines, marginX, cursorY);
  cursorY += basisLines.length * 3.8 + 4;

  // Section 4: Medidas Internas e Busca Ativa
  drawSectionBar('4. Medidas Internas e Esgotamento das Vias Escolares');
  const causeLabel =
    relatedCase?.primaryCause && CAUSE_LABELS[relatedCase.primaryCause]
      ? CAUSE_LABELS[relatedCase.primaryCause].label
      : null;

  const contactsSummary =
    relatedCase && relatedCase.contactAttempts.length > 0
      ? relatedCase.contactAttempts.map((a) => `${a.date} (${a.type}): ${a.notes}`).join(' | ')
      : 'Notificações via WhatsApp Oficial e tentativas de ligação realizadas sem reversão do quadro de infrequência.';

  const visitsSummary =
    relatedCase && relatedCase.homeVisits.length > 0
      ? relatedCase.homeVisits
          .map(
            (v) =>
              `Data: ${v.completedDate || v.scheduledDate} - Agente: ${v.agentName}. Relato: ${v.familyReport}`
          )
          .join(' | ')
      : 'Visita domiciliar incluída no plano de ação da equipe multidisciplinar.';

  const measuresBody: string[][] = [
    ['Contatos Telefônicos e Notificações Oficiais', sanitizePdfText(contactsSummary)],
    ['Visita Domiciliar / Busca Ativa de Campo', sanitizePdfText(visitsSummary)],
  ];
  if (causeLabel) {
    measuresBody.push(['Causa Raiz Preponderante Apurada', sanitizePdfText(causeLabel)]);
  }
  if (relatedCase?.externalReferralOrg) {
    measuresBody.push([
      'Órgão de Encaminhamento Externo',
      sanitizePdfText(
        `${relatedCase.externalReferralOrg}${
          relatedCase.externalReferralProtocol ? ` (Prot. ${relatedCase.externalReferralProtocol})` : ''
        }`
      ),
    ]);
  }

  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX },
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 7.8,
      cellPadding: 2,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
    },
    columnStyles: {
      0: { cellWidth: 58, fontStyle: 'bold', fillColor: [248, 250, 252] },
    },
    body: measuresBody,
  });
  cursorY = getLastTableFinalY(doc, cursorY + 20) + 5;

  // Section 5: Solicitação ao Conselho Tutelar
  drawSectionBar('5. Solicitação ao Conselho Tutelar / Rede de Proteção');
  const councilParagraph = sanitizePdfText(
    councilNotes?.trim() ||
      'Tendo em vista o esgotamento dos recursos pedagógicos e administrativos desta unidade escolar para assegurar a permanência do estudante, encaminha-se a presente ficha para que sejam aplicadas as medidas protetivas e de responsabilização previstas no ECA, com vistas à garantia do direito fundamental à educação e reintegração às atividades escolares.'
  );
  const councilLines = doc.splitTextToSize(councilParagraph, contentWidth);
  ensureSpace(councilLines.length * 3.8 + 38);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(51, 65, 85);
  doc.text(councilLines, marginX, cursorY, { maxWidth: contentWidth, align: 'justify' });
  cursorY += councilLines.length * 3.8 + 18;

  // Signatures (3 official positions: Diretor, Vice-Diretor, Coordenador)
  const sigColW = (contentWidth - 16) / 3;
  const signatories = [
    { name: sanitizePdfText(branding.directorName || ''), role: 'Diretor(a)' },
    { name: sanitizePdfText(branding.viceDirectorName || ''), role: 'Vice-Diretor(a)' },
    { name: sanitizePdfText(branding.coordinatorName || ''), role: 'Coordenação Pedagógica' },
  ];

  signatories.forEach((sig, i) => {
    const xLeft = marginX + i * (sigColW + 8);
    const xRight = xLeft + sigColW;
    const xCenter = xLeft + sigColW / 2;

    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(0.35);
    doc.line(xLeft, cursorY, xRight, cursorY);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(15, 23, 42);
    doc.text(sig.name || ' ', xCenter, cursorY + 4.2, {
      align: 'center',
      maxWidth: sigColW,
    });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(100, 116, 139);
    doc.text(sig.role, xCenter, cursorY + 8, { align: 'center' });
  });

  // Custom Footer across pages
  const totalPages = doc.getNumberOfPages();
  const nowDate = new Date().toLocaleDateString('pt-BR');
  const nowTime = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const customMainText = sanitizePdfText(
    footerConfig?.footerText?.trim() ||
      `${schoolDisplayName} · Ficha de Comunicação de Aluno Infrequente`
  );
  const customNoteText = sanitizePdfText(footerConfig?.footerNote?.trim() || '');
  const showTimestamp = footerConfig?.showTimestamp !== false;
  const stampText = sanitizePdfText(
    `Emitido em ${nowDate} às ${nowTime} · ${protocolNumber}`
  );
  const alignment = footerConfig?.alignment || 'center';

  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    const dividerY = customNoteText ? pageHeight - 17 : pageHeight - 13.5;
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.25);
    doc.line(marginX, dividerY, pageWidth - marginX, dividerY);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    doc.setTextColor(71, 85, 105);

    if (alignment === 'center') {
      doc.text(customMainText, pageWidth / 2, dividerY + 4, {
        align: 'center',
        maxWidth: contentWidth,
      });
      if (customNoteText) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.6);
        doc.setTextColor(100, 116, 139);
        doc.text(customNoteText, pageWidth / 2, dividerY + 7.6, {
          align: 'center',
          maxWidth: contentWidth,
        });
      }
      const bottomLineY = customNoteText ? dividerY + 11.2 : dividerY + 7.8;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.6);
      doc.setTextColor(148, 163, 184);
      const bottomCenterText = showTimestamp
        ? `${stampText} · Página ${p} de ${totalPages}`
        : `Página ${p} de ${totalPages}`;
      doc.text(bottomCenterText, pageWidth / 2, bottomLineY, { align: 'center' });
    } else {
      doc.text(customMainText, marginX, dividerY + 4, {
        maxWidth: contentWidth - 36,
      });
      if (customNoteText) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.6);
        doc.setTextColor(100, 116, 139);
        doc.text(customNoteText, marginX, dividerY + 7.6, {
          maxWidth: contentWidth - 36,
        });
      }
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.6);
      doc.setTextColor(148, 163, 184);
      const rightLabel =
        alignment === 'between' && showTimestamp
          ? `${stampText} · Pág. ${p}/${totalPages}`
          : `Página ${p} de ${totalPages}`;
      doc.text(rightLabel, pageWidth - marginX, dividerY + 4, { align: 'right' });
      if (alignment === 'left' && showTimestamp) {
        const tsY = customNoteText ? dividerY + 11 : dividerY + 7.6;
        doc.text(stampText, marginX, tsY);
      }
    }
  }

  const safeSlug = studentSnapshot.name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase()
    .slice(0, 32);
  const fileName = `ficai_oficial_${safeSlug || student.ra || 'aluno'}.pdf`;

  const pdfBlob = doc.output('blob');
  const blobUrl = URL.createObjectURL(pdfBlob);

  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = fileName;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  return {
    fileName,
    blobUrl,
    pageCount: totalPages,
    sizeKb: Math.max(1, Math.round(pdfBlob.size / 1024)),
  };
}
