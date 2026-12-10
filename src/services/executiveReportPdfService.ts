import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  BuscaAtivaCase,
  Classroom,
  SchoolReportBranding,
  Student,
} from '../types';
import { CAUSE_LABELS } from '../data/mockData';

export interface ExecutiveReportVisitRow {
  caseId: string;
  studentName: string;
  grade: string;
  date: string;
  agentName: string;
  report: string;
  gps?: { lat: number; lng: number };
  cause?: string;
  agreedReturn?: string;
  status: string;
}

export interface ExecutiveReportContactRow {
  caseId: string;
  studentName: string;
  grade: string;
  date: string;
  type: string;
  notes: string;
  registeredBy: string;
  result: string;
}

export interface ExecutiveReportPdfParams {
  branding: SchoolReportBranding;
  fallbackSchoolName: string;
  selectedMonth: string;
  currentMonthLabel: string;
  schoolDaysInMonth: number;
  holidaysCountInMonth: number;
  totalSchoolDaysYear: number;
  filteredClassrooms: Classroom[];
  students: Student[];
  totalStudents: number;
  overallAttendance: string;
  criticalCount: number;
  minAttendanceThreshold: number;
  maxAbsencePercentBeforeRed: number;
  orangeThresholdRate: number;
  buscaCases: BuscaAtivaCase[];
  recoveredCasesCount: number;
  recoveryRate: number;
  criticalStudents: Student[];
  allContactAttempts: ExecutiveReportContactRow[];
  allHomeVisits: ExecutiveReportVisitRow[];
  showDetailedVisits: boolean;
}

export interface ExecutiveReportPdfResult {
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
        const pngDataUrl = canvas.toDataURL('image/png');
        resolve({ dataUrl: pngDataUrl, width: w, height: h });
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

function getLastTableFinalY(doc: jsPDF, fallbackY: number): number {
  const internalDoc = doc as unknown as { lastAutoTable?: { finalY?: number } };
  return internalDoc.lastAutoTable?.finalY ?? fallbackY;
}

export async function generateMonthlyExecutiveReportPdf(
  params: ExecutiveReportPdfParams
): Promise<ExecutiveReportPdfResult> {
  const {
    branding,
    fallbackSchoolName,
    selectedMonth,
    currentMonthLabel,
    schoolDaysInMonth,
    holidaysCountInMonth,
    totalSchoolDaysYear,
    filteredClassrooms,
    students,
    totalStudents,
    overallAttendance,
    criticalCount,
    minAttendanceThreshold,
    maxAbsencePercentBeforeRed,
    buscaCases,
    recoveredCasesCount,
    recoveryRate,
    criticalStudents,
    allContactAttempts,
    allHomeVisits,
    showDetailedVisits,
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

  const schoolDisplayName = sanitizePdfText(
    branding.schoolName || fallbackSchoolName || 'Unidade Escolar'
  );
  const maintainerOrg = sanitizePdfText(branding.maintainerOrg || '');
  const lineDocInfo = sanitizePdfText(
    [branding.cnpjOrInep, branding.address].filter(Boolean).join(' · ')
  );
  const lineContactInfo = sanitizePdfText(
    [branding.phone, branding.contactEmail].filter(Boolean).join(' · ')
  );

  const ensureSpace = (neededHeightMm: number) => {
    if (cursorY + neededHeightMm > bottomLimit) {
      doc.addPage();
      cursorY = 16;
    }
  };

  // =========================================================================
  // 1. CABEÇALHO INSTITUCIONAL (TIMBRE BANNER OU LOGO + DADOS)
  // =========================================================================
  const loadedLogo = branding.logoDataUrl
    ? await loadNormalizedPngImage(branding.logoDataUrl)
    : null;

  if (branding.headerMode === 'timbre_banner' && loadedLogo) {
    const maxW = contentWidth;
    const maxH = 28;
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

    if (maintainerOrg) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(71, 85, 105);
      doc.text(maintainerOrg.toUpperCase(), pageWidth / 2, cursorY, { align: 'center' });
      cursorY += 4;
    }
    if (schoolDisplayName) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10.5);
      doc.setTextColor(15, 23, 42);
      doc.text(schoolDisplayName.toUpperCase(), pageWidth / 2, cursorY, { align: 'center' });
      cursorY += 4;
    }
    if (lineDocInfo) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(71, 85, 105);
      doc.text(lineDocInfo, pageWidth / 2, cursorY, { align: 'center', maxWidth: contentWidth });
      cursorY += 3.8;
    }
    if (lineContactInfo) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(71, 85, 105);
      doc.text(lineContactInfo, pageWidth / 2, cursorY, { align: 'center', maxWidth: contentWidth });
      cursorY += 4;
    }
  } else if (loadedLogo) {
    const maxW = 34;
    const maxH = 19;
    const ratio = Math.min(maxW / loadedLogo.width, maxH / loadedLogo.height);
    const drawW = loadedLogo.width * ratio;
    const drawH = loadedLogo.height * ratio;
    doc.addImage(loadedLogo.dataUrl, 'PNG', marginX, cursorY, drawW, drawH);

    const textStartX = marginX + drawW + 5;
    const textMaxW = contentWidth - drawW - 5;
    let textY = cursorY + 3.5;

    if (maintainerOrg) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(71, 85, 105);
      doc.text(maintainerOrg.toUpperCase(), textStartX, textY, { maxWidth: textMaxW });
      textY += 4;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text(schoolDisplayName.toUpperCase(), textStartX, textY, { maxWidth: textMaxW });
    textY += 4.5;

    if (lineDocInfo) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(71, 85, 105);
      doc.text(lineDocInfo, textStartX, textY, { maxWidth: textMaxW });
      textY += 3.8;
    }
    if (lineContactInfo) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(71, 85, 105);
      doc.text(lineContactInfo, textStartX, textY, { maxWidth: textMaxW });
      textY += 3.8;
    }

    cursorY = Math.max(cursorY + drawH, textY) + 3;
  } else {
    if (maintainerOrg) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(71, 85, 105);
      doc.text(maintainerOrg.toUpperCase(), pageWidth / 2, cursorY + 2, { align: 'center' });
      cursorY += 5.5;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.setTextColor(15, 23, 42);
    doc.text(schoolDisplayName.toUpperCase(), pageWidth / 2, cursorY + 2, { align: 'center' });
    cursorY += 6;

    if (lineDocInfo) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(71, 85, 105);
      doc.text(lineDocInfo, pageWidth / 2, cursorY + 1, { align: 'center', maxWidth: contentWidth });
      cursorY += 4.2;
    }
    if (lineContactInfo) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(71, 85, 105);
      doc.text(lineContactInfo, pageWidth / 2, cursorY + 1, { align: 'center', maxWidth: contentWidth });
      cursorY += 4.2;
    }
    cursorY += 2;
  }

  // Divider below institutional header
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.6);
  doc.line(marginX, cursorY, pageWidth - marginX, cursorY);
  cursorY += 5;

  // Report title + legal basis
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(
    'RELATÓRIO CONSOLIDADO MENSAL DE GESTÃO DE FREQUÊNCIA E BUSCA ATIVA',
    pageWidth / 2,
    cursorY,
    { align: 'center', maxWidth: contentWidth }
  );
  cursorY += 5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(71, 85, 105);
  const subtitleLines = doc.splitTextToSize(
    'Instrumento de Gestão Pedagógica, Monitoramento da LDBEN nº 9.394/1996 (Art. 12, VII e Art. 24, VI) e Prestação de Contas Intersetorial do Programa Pé-de-Meia (Lei nº 14.818/2024).',
    contentWidth - 8
  );
  doc.text(subtitleLines, pageWidth / 2, cursorY, { align: 'center' });
  cursorY += subtitleLines.length * 3.5 + 2.5;

  // Metadata strip (4 columns)
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.25);
  doc.line(marginX, cursorY, pageWidth - marginX, cursorY);
  cursorY += 4;

  const metaCols = [
    { label: 'Mês de Competência', value: sanitizePdfText(currentMonthLabel), sub: '' },
    {
      label: 'Dias Letivos Apurados',
      value: `${schoolDaysInMonth} dias`,
      sub: `${holidaysCountInMonth > 0 ? `${holidaysCountInMonth} feriado(s) · ` : ''}${totalSchoolDaysYear}d/ano`,
    },
    { label: 'Estudantes Matriculados', value: `${totalStudents} alunos`, sub: '' },
    {
      label: 'Protocolo de Registro',
      value: `REL-DIR-${selectedMonth.replace('-', '/')}-DR`,
      sub: '',
    },
  ];
  const metaColW = contentWidth / 4;
  metaCols.forEach((col, i) => {
    const cx = marginX + metaColW * i + metaColW / 2;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(col.label, cx, cursorY, { align: 'center' });
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text(col.value, cx, cursorY + 4, { align: 'center', maxWidth: metaColW - 2 });
    if (col.sub) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.8);
      doc.setTextColor(100, 116, 139);
      doc.text(col.sub, cx, cursorY + 7.5, { align: 'center' });
    }
  });
  cursorY += 10.5;
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.45);
  doc.line(marginX, cursorY, pageWidth - marginX, cursorY);
  cursorY += 5.5;

  // =========================================================================
  // 2. KPI EXECUTIVE SUMMARY CARDS
  // =========================================================================
  const kpiGap = 3;
  const kpiW = (contentWidth - kpiGap * 3) / 4;
  const kpiH = 19;
  const kpiCards = [
    {
      title: 'FREQUÊNCIA MÉDIA',
      value: `${overallAttendance}%`,
      sub: 'Meta LDB: >= 75% | IDEB: 85%',
      bg: [248, 250, 252] as [number, number, number],
      border: [203, 213, 225] as [number, number, number],
      valueColor: [15, 23, 42] as [number, number, number],
      subColor: [4, 120, 87] as [number, number, number],
    },
    {
      title: 'RISCO CRÍTICO',
      value: String(criticalCount),
      sub: `< ${minAttendanceThreshold}% freq. (> ${maxAbsencePercentBeforeRed}% faltas)`,
      bg: [255, 241, 242] as [number, number, number],
      border: [254, 205, 211] as [number, number, number],
      valueColor: [190, 18, 60] as [number, number, number],
      subColor: [190, 18, 60] as [number, number, number],
    },
    {
      title: 'CASOS EM BUSCA ATIVA',
      value: String(buscaCases.length),
      sub: 'Acompanhados pela equipe',
      bg: [239, 246, 255] as [number, number, number],
      border: [191, 219, 254] as [number, number, number],
      valueColor: [30, 58, 138] as [number, number, number],
      subColor: [29, 78, 216] as [number, number, number],
    },
    {
      title: 'VÍNCULOS RECUPERADOS',
      value: `${recoveryRate}%`,
      sub: `${recoveredCasesCount} casos reintegrados`,
      bg: [236, 253, 245] as [number, number, number],
      border: [167, 243, 208] as [number, number, number],
      valueColor: [4, 120, 87] as [number, number, number],
      subColor: [6, 95, 70] as [number, number, number],
    },
  ];

  kpiCards.forEach((card, i) => {
    const x = marginX + i * (kpiW + kpiGap);
    doc.setFillColor(...card.bg);
    doc.setDrawColor(...card.border);
    doc.setLineWidth(0.3);
    doc.roundedRect(x, cursorY, kpiW, kpiH, 1.5, 1.5, 'FD');

    const cx = x + kpiW / 2;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(71, 85, 105);
    doc.text(card.title, cx, cursorY + 4.8, { align: 'center' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13.5);
    doc.setTextColor(...card.valueColor);
    doc.text(card.value, cx, cursorY + 11.8, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.4);
    doc.setTextColor(...card.subColor);
    doc.text(sanitizePdfText(card.sub), cx, cursorY + 16.4, {
      align: 'center',
      maxWidth: kpiW - 2,
    });
  });

  cursorY += kpiH + 7;

  // Helper for section heading
  const drawSectionHeading = (title: string, rightLabel?: string) => {
    ensureSpace(16);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.text(sanitizePdfText(title.toUpperCase()), marginX, cursorY);
    if (rightLabel) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(100, 116, 139);
      doc.text(sanitizePdfText(rightLabel), pageWidth - marginX, cursorY, { align: 'right' });
    }
    cursorY += 1.8;
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.3);
    doc.line(marginX, cursorY, pageWidth - marginX, cursorY);
    cursorY += 3;
  };

  // =========================================================================
  // 3. SEÇÃO 1: DEMONSTRATIVO DE FREQUÊNCIA MÉDIA POR TURMA
  // =========================================================================
  drawSectionHeading(
    '1. Demonstrativo de Frequência Média por Turma',
    `Base: ${filteredClassrooms.length} turmas apuradas`
  );

  const classroomRows =
    filteredClassrooms.length > 0
      ? filteredClassrooms.map((c) => {
          const classCritical = students.filter(
            (s) => s.classId === c.id && s.alertLevel === 'red'
          ).length;
          const legalStatus =
            c.currentAttendanceRate >= 85
              ? 'Adequado (Acima Meta)'
              : c.currentAttendanceRate >= 75
              ? 'Atenção Preventiva'
              : 'Crítico (Abaixo LDB)';
          return [
            sanitizePdfText(`${c.name}\n${c.grade}`),
            sanitizePdfText(c.shift),
            sanitizePdfText(c.leadTeacher),
            String(c.totalStudents),
            `${c.currentAttendanceRate}%`,
            classCritical > 0 ? `${classCritical} aluno${classCritical > 1 ? 's' : ''}` : '0',
            legalStatus,
          ];
        })
      : [['Nenhuma turma encontrada neste filtro.', '-', '-', '-', '-', '-', '-']];

  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX },
    head: [
      [
        'Turma / Série',
        'Turno',
        'Docente Titular / Regente',
        'Matr.',
        'Freq. Média',
        'Risco Crítico',
        'Status Legal LDB',
      ],
    ],
    body: classroomRows,
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 7.5,
      cellPadding: 2,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
      valign: 'middle',
    },
    headStyles: {
      fillColor: [241, 245, 249],
      textColor: [51, 65, 85],
      fontStyle: 'bold',
      fontSize: 7.2,
    },
    columnStyles: {
      3: { halign: 'center', cellWidth: 13 },
      4: { halign: 'center', fontStyle: 'bold', cellWidth: 20 },
      5: { halign: 'center', cellWidth: 21 },
      6: { halign: 'right', cellWidth: 34 },
    },
    didParseCell: (data) => {
      if (data.section === 'body' && filteredClassrooms.length > 0) {
        const c = filteredClassrooms[data.row.index];
        if (!c) return;
        if (data.column.index === 4) {
          data.cell.styles.textColor =
            c.currentAttendanceRate >= 85
              ? [4, 120, 87]
              : c.currentAttendanceRate >= 75
              ? [180, 83, 9]
              : [190, 18, 60];
        }
        if (data.column.index === 6) {
          data.cell.styles.fontStyle = 'bold';
          data.cell.styles.textColor =
            c.currentAttendanceRate >= 85
              ? [6, 95, 70]
              : c.currentAttendanceRate >= 75
              ? [146, 64, 14]
              : [159, 18, 57];
        }
      }
    },
  });

  cursorY = getLastTableFinalY(doc, cursorY + 20) + 3.5;

  // Pedagogical diagnostic box
  let diagText = 'Nenhuma turma cadastrada neste filtro para análise consolidada.';
  if (filteredClassrooms.length > 0) {
    const sorted = [...filteredClassrooms].sort(
      (a, b) => a.currentAttendanceRate - b.currentAttendanceRate
    );
    const first = sorted[0];
    const second = sorted[1];
    diagText =
      `Diagnóstico da Coordenação Pedagógica: A turma ${first.name} (${first.currentAttendanceRate.toFixed(1)}%)` +
      (second ? ` e a turma ${second.name} (${second.currentAttendanceRate.toFixed(1)}%)` : '') +
      ' requerem maior atenção preventiva no acompanhamento de frequência e busca ativa neste período letivo.';
  }
  const diagLines = doc.splitTextToSize(sanitizePdfText(diagText), contentWidth - 6);
  const diagBoxH = diagLines.length * 3.5 + 4;
  ensureSpace(diagBoxH + 4);
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(marginX, cursorY, contentWidth, diagBoxH, 1, 1, 'FD');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(51, 65, 85);
  doc.text(diagLines, marginX + 3, cursorY + 4);
  cursorY += diagBoxH + 6.5;

  // =========================================================================
  // 4. SEÇÃO 2: RANKING DE ESTUDANTES EM RISCO DE EVASÃO
  // =========================================================================
  drawSectionHeading(
    '2. Ranking de Estudantes em Risco de Evasão (Semáforo Crítico & Pedagógico)',
    'Ordenado por índice de risco preditivo e ausências'
  );

  const rankedStudents = criticalStudents.slice(0, 15);
  const riskRows =
    rankedStudents.length > 0
      ? rankedStudents.map((std, idx) => {
          const bCase = buscaCases.find((c) => c.studentId === std.id);
          const causeInfo = bCase?.primaryCause ? CAUSE_LABELS[bCase.primaryCause] : null;
          return [
            String(idx + 1),
            sanitizePdfText(`${std.name}\nRA: ${std.ra} · Resp: ${std.guardianName}`),
            sanitizePdfText(std.grade),
            `${std.attendanceRate}%\n(${std.totalAbsences} faltas)`,
            `${std.monthlyAbsences} dias${std.consecutiveAbsences >= 3 ? `\n(${std.consecutiveAbsences} seg.)` : ''}`,
            `${std.dropoutProbability}%`,
            sanitizePdfText(causeInfo ? causeInfo.label : 'Triagem em andamento'),
            std.attendanceRate < 80 ? 'Bloqueio Iminente' : 'Elegível',
          ];
        })
      : [
          [
            '-',
            'Nenhum estudante em risco crítico ou alerta laranja neste recorte.',
            '-',
            '-',
            '-',
            '-',
            '-',
            '-',
          ],
        ];

  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX },
    head: [
      [
        '#',
        'Estudante / RA',
        'Turma',
        'Freq. Acum.',
        'Faltas Mês',
        'Risco',
        'Causa Raiz Diagnosticada',
        'Pé-de-Meia',
      ],
    ],
    body: riskRows,
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 7.2,
      cellPadding: 1.9,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
      valign: 'middle',
    },
    headStyles: {
      fillColor: [241, 245, 249],
      textColor: [51, 65, 85],
      fontStyle: 'bold',
      fontSize: 7,
    },
    columnStyles: {
      0: { halign: 'center', cellWidth: 7, fontStyle: 'bold' },
      2: { cellWidth: 19 },
      3: { halign: 'center', cellWidth: 19, fontStyle: 'bold' },
      4: { halign: 'center', cellWidth: 17 },
      5: { halign: 'center', cellWidth: 13, fontStyle: 'bold' },
      7: { halign: 'right', cellWidth: 25 },
    },
    didParseCell: (data) => {
      if (data.section === 'body' && rankedStudents.length > 0) {
        const std = rankedStudents[data.row.index];
        if (!std) return;
        if (data.column.index === 3 && std.attendanceRate < minAttendanceThreshold) {
          data.cell.styles.textColor = [190, 18, 60];
        }
        if (data.column.index === 5 && std.dropoutProbability >= 70) {
          data.cell.styles.textColor = [190, 18, 60];
        }
        if (data.column.index === 7) {
          data.cell.styles.fontStyle = 'bold';
          data.cell.styles.textColor = std.attendanceRate < 80 ? [159, 18, 57] : [6, 95, 70];
        }
      }
    },
  });

  cursorY = getLastTableFinalY(doc, cursorY + 20) + 6.5;

  // =========================================================================
  // 5. SEÇÃO 3: HISTÓRICO DE INTERVENÇÕES DA BUSCA ATIVA
  // =========================================================================
  drawSectionHeading(
    '3. Histórico de Intervenções e Atendimentos da Busca Ativa (Período)',
    `Total de ações registradas: ${allContactAttempts.length + allHomeVisits.length}`
  );

  ensureSpace(18);
  const externalReferralCount = buscaCases.filter(
    (c) => c.columnId === 'external_referral'
  ).length;
  const intW = (contentWidth - 9) / 4;
  const intCards = [
    { label: 'Ligações / WhatsApp', value: `${allContactAttempts.length} contatos` },
    { label: 'Visitas Domiciliares', value: `${allHomeVisits.length} visitas` },
    { label: 'Conselho / CRAS', value: `${externalReferralCount} casos` },
    { label: 'Retornos com Sucesso', value: `${recoveredCasesCount} alunos` },
  ];
  intCards.forEach((item, i) => {
    const x = marginX + i * (intW + 3);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(x, cursorY, intW, 13, 1, 1, 'FD');
    const cx = x + intW / 2;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(100, 116, 139);
    doc.text(item.label, cx, cursorY + 4.5, { align: 'center' });
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text(item.value, cx, cursorY + 9.8, { align: 'center' });
  });
  cursorY += 16;

  if (showDetailedVisits) {
    const interventionRows: string[][] = [];
    allHomeVisits.forEach((vis) => {
      const retNote = vis.agreedReturn
        ? `\nRetorno pactuado: ${new Date(vis.agreedReturn).toLocaleDateString('pt-BR')}`
        : '';
      interventionRows.push([
        sanitizePdfText(vis.date),
        sanitizePdfText(`${vis.studentName}\n${vis.grade}`),
        'Visita em Campo',
        sanitizePdfText(vis.agentName),
        sanitizePdfText(`${vis.report}${retNote}`),
        vis.gps ? 'GPS Validado' : 'Presencial',
      ]);
    });
    allContactAttempts.slice(0, 6).forEach((att) => {
      interventionRows.push([
        sanitizePdfText(att.date),
        sanitizePdfText(`${att.studentName}\n${att.grade}`),
        att.type === 'whatsapp' ? 'WhatsApp Oficial' : 'Contato Telefônico',
        sanitizePdfText(att.registeredBy),
        sanitizePdfText(att.notes),
        'Registrado',
      ]);
    });

    if (interventionRows.length > 0) {
      autoTable(doc, {
        startY: cursorY,
        margin: { left: marginX, right: marginX },
        head: [
          [
            'Data / Hora',
            'Estudante',
            'Tipo de Ação',
            'Agente Responsável',
            'Relato Sucinto & Desfecho',
            'Validação',
          ],
        ],
        body: interventionRows,
        theme: 'grid',
        styles: {
          font: 'helvetica',
          fontSize: 7.2,
          cellPadding: 1.9,
          textColor: [30, 41, 59],
          lineColor: [226, 232, 240],
          lineWidth: 0.2,
          valign: 'middle',
        },
        headStyles: {
          fillColor: [241, 245, 249],
          textColor: [51, 65, 85],
          fontStyle: 'bold',
          fontSize: 7,
        },
        columnStyles: {
          0: { cellWidth: 23 },
          2: { cellWidth: 26 },
          3: { cellWidth: 27 },
          5: { halign: 'right', cellWidth: 20 },
        },
      });
      cursorY = getLastTableFinalY(doc, cursorY + 20) + 6.5;
    }
  }

  // =========================================================================
  // 6. SEÇÃO 4: PARECER CONCLUSIVO & HOMOLOGAÇÃO DAS ASSINATURAS
  // =========================================================================
  const legalParagraph = sanitizePdfText(
    `Atestamos para os devidos fins de direito, cumprimento dos dispositivos da Lei de Diretrizes e Bases da Educação Nacional (Lei nº 9.394/1996, Art. 12, VII e Art. 24, VI) e do Estatuto da Criança e do Adolescente (Lei nº 8.069/1990, Art. 56), que todas as medidas pedagógicas preventivas, registros de chamada diária, contatos com as famílias e visitas de Busca Ativa foram rigorosamente efetuadas no corrente mês de ${currentMonthLabel}. Os casos que atingiram infrequência crítica e não responderam às medidas intraescolares foram formalmente encaminhados ao Conselho Tutelar e à Promotoria de Justiça da Infância e Juventude via Ficha FICAI.`
  );
  const legalLines = doc.splitTextToSize(legalParagraph, contentWidth);
  const neededForSignatures = 12 + legalLines.length * 3.8 + 30;
  ensureSpace(neededForSignatures);

  drawSectionHeading('4. Parecer Conclusivo da Gestão Escolar & Termo de Homologação');

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(51, 65, 85);
  doc.text(legalLines, marginX, cursorY, { maxWidth: contentWidth, align: 'justify' });
  cursorY += legalLines.length * 3.8 + 18;

  // 3 Official Signature Lines
  const sigColW = (contentWidth - 16) / 3;
  const signatories = [
    { name: sanitizePdfText(branding.directorName || ''), role: 'Diretor(a)' },
    { name: sanitizePdfText(branding.viceDirectorName || ''), role: 'Vice-Diretor(a)' },
    { name: sanitizePdfText(branding.coordinatorName || ''), role: 'Coordenador(a)' },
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

  // =========================================================================
  // 7. RODAPÉ DIGITAL EM TODAS AS PÁGINAS
  // =========================================================================
  const totalPages = doc.getNumberOfPages();
  const nowDate = new Date().toLocaleDateString('pt-BR');
  const nowTime = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const footerStamp = sanitizePdfText(
    `${schoolDisplayName} · Gerado eletronicamente em ${nowDate} às ${nowTime} · Protocolo REL-DIR-${selectedMonth}-8942`
  );

  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.25);
    doc.line(marginX, pageHeight - 13, pageWidth - marginX, pageHeight - 13);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(148, 163, 184);
    doc.text(footerStamp, marginX, pageHeight - 8.5, { maxWidth: contentWidth - 26 });
    doc.text(`Página ${p} de ${totalPages}`, pageWidth - marginX, pageHeight - 8.5, {
      align: 'right',
    });
  }

  // Output Blob and trigger deterministic download (works cleanly inside sandboxed iframes)
  const fileName = `relatorio_direcao_${selectedMonth}.pdf`;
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
