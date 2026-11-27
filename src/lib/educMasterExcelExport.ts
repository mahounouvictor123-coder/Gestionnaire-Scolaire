import * as XLSX from 'xlsx';
import { BulletinTemplate, Grade, SchoolClass, Student, Subject } from '../types';
import { calculateClassRanks, StudentRankResult, SubjectResult } from './gradingUtils';
import { deduplicateStudentsWithRemap, getCleanStudentNames } from './schoolUtils';

export interface EducMasterSubjectRow {
  studentId: string;
  matricule: string;
  fullName: string;
  moyenneInterrogation: number | null;
  devoir1: number | null;
  devoir2OuCompo: number | null;
}

export interface EducMasterSubjectSheetData {
  subjectId: string;
  subjectName: string;
  sheetName: string;
  rows: EducMasterSubjectRow[];
  gradedStudentsCount: number;
}

export interface EducMasterClassWorkbookData {
  schoolClass: SchoolClass;
  trimester: 1 | 2 | 3;
  academicYear: string;
  studentsCount: number;
  sheets: EducMasterSubjectSheetData[];
  totalGradedEntries: number;
}

const EXCEL_INVALID_SHEET_CHARS = /[\\/*?:[\]]/g;

function roundMark(value: number | undefined): number | null {
  if (value === undefined || value === null || Number.isNaN(value)) {
    return null;
  }
  return Math.round(value * 100) / 100;
}

/**
 * Cleanly converts a subject name into a valid, unique Excel worksheet tab name (<= 31 chars).
 */
export function sanitizeExcelSheetName(rawName: string, usedNamesLower: Set<string>): string {
  let cleaned = (rawName || 'Matiere')
    .replace(EXCEL_INVALID_SHEET_CHARS, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Keep long standard Benin names crisp and recognizable within Excel's 31-char limit
  if (cleaned.length > 31) {
    const normalized = cleaned
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    if (normalized.includes('pct') || (normalized.includes('physique') && normalized.includes('chimie'))) {
      cleaned = 'PCT';
    } else if (normalized.includes('sciences de la vie et de la terre')) {
      cleaned = 'SVT';
    } else if (normalized.includes('education physique')) {
      cleaned = 'EPS';
    } else if (normalized.includes('communication ecrite')) {
      cleaned = 'Communication écrite';
    } else {
      cleaned = cleaned.slice(0, 31).trim();
    }
  }

  if (!cleaned) {
    cleaned = 'Matiere';
  }

  let candidate = cleaned;
  let counter = 2;
  while (usedNamesLower.has(candidate.toLowerCase())) {
    const suffix = ` (${counter})`;
    candidate = `${cleaned.slice(0, Math.max(1, 31 - suffix.length)).trim()}${suffix}`;
    counter += 1;
  }

  usedNamesLower.add(candidate.toLowerCase());
  return candidate;
}

/**
 * Builds the exact EducMaster multi-sheet dataset for a single class,
 * directly synced with each student's official bulletin calculations.
 *
 * Columns per subject sheet (strictly):
 * - N° Matricule
 * - Nom et Prénoms
 * - Moyenne Interrogation
 * - 1er Devoir
 * - 2e Devoir / Composition
 */
export function buildEducMasterClassWorkbookData(params: {
  schoolClass: SchoolClass;
  students: Student[];
  grades: Grade[];
  subjects: Subject[];
  trimester: 1 | 2 | 3;
  academicYear: string;
  bulletinTemplate?: BulletinTemplate;
}): EducMasterClassWorkbookData {
  const {
    schoolClass,
    students,
    grades,
    subjects,
    trimester,
    academicYear,
    bulletinTemplate
  } = params;

  const rawClassStudents = students.filter(s => s.classId === schoolClass.id);
  const { students: classStudents, idRemap } = deduplicateStudentsWithRemap(rawClassStudents, grades);
  const normalizedGrades =
    idRemap.size > 0
      ? grades.map(g => (idRemap.has(g.studentId) ? { ...g, studentId: idRemap.get(g.studentId)! } : g))
      : grades;

  // Use the exact same calculation engine as every student's bulletin
  const summary = calculateClassRanks(
    classStudents,
    normalizedGrades,
    subjects,
    trimester,
    bulletinTemplate,
    schoolClass
  );

  // Sort students alphabetically by NOM then Prénoms for official EducMaster lists
  const sortedRankings: StudentRankResult[] = [...summary.rankings].sort((a, b) => {
    const cleanA = getCleanStudentNames(a.student);
    const cleanB = getCleanStudentNames(b.student);
    const lastCmp = (cleanA.lastName || a.student.lastName || '').localeCompare(
      cleanB.lastName || b.student.lastName || '',
      'fr',
      { sensitivity: 'base' }
    );
    if (lastCmp !== 0) return lastCmp;
    return (cleanA.firstName || a.student.firstName || '').localeCompare(
      cleanB.firstName || b.student.firstName || '',
      'fr',
      { sensitivity: 'base' }
    );
  });

  // Extract ordered subjects directly from the bulletin subjectResults
  const orderedSubjects: Subject[] = [];
  const seenSubjectIds = new Set<string>();

  sortedRankings.forEach(ranking => {
    ranking.subjectResults.forEach(sr => {
      if (!seenSubjectIds.has(sr.subject.id)) {
        seenSubjectIds.add(sr.subject.id);
        orderedSubjects.push(sr.subject);
      }
    });
  });

  const usedSheetNames = new Set<string>();
  let totalGradedEntries = 0;

  const sheets: EducMasterSubjectSheetData[] = orderedSubjects.map(subject => {
    const sheetName = sanitizeExcelSheetName(subject.name, usedSheetNames);
    let gradedStudentsCount = 0;

    const rows: EducMasterSubjectRow[] = sortedRankings.map(ranking => {
      const clean = getCleanStudentNames(ranking.student);
      const lastName = (clean.lastName || ranking.student.lastName || '').trim().toUpperCase();
      const firstName = (clean.firstName || ranking.student.firstName || '').trim();
      const fullName = `${lastName} ${firstName}`.trim();

      const sr: SubjectResult | undefined = ranking.subjectResults.find(
        item => item.subject.id === subject.id
      );

      const moyInterro = roundMark(
        sr?.interroAverage !== undefined ? sr.interroAverage : sr?.interro1
      );
      const devoir1 = roundMark(sr?.devoirMark);
      // 2nd Devoir or Composition directly matching the student's bulletin
      const devoir2OuCompo = roundMark(
        sr?.compoMark !== undefined ? sr.compoMark : sr?.devoir2Mark
      );

      if (moyInterro !== null || devoir1 !== null || devoir2OuCompo !== null) {
        gradedStudentsCount += 1;
        totalGradedEntries += 1;
      }

      return {
        studentId: ranking.student.id,
        matricule: (ranking.student.registrationNumber || '').trim(),
        fullName,
        moyenneInterrogation: moyInterro,
        devoir1,
        devoir2OuCompo
      };
    });

    return {
      subjectId: subject.id,
      subjectName: subject.name,
      sheetName,
      rows,
      gradedStudentsCount
    };
  });

  return {
    schoolClass,
    trimester,
    academicYear,
    studentsCount: sortedRankings.length,
    sheets,
    totalGradedEntries
  };
}

/**
 * Generates an XLSX Workbook object where each bottom tab is named after a subject
 * and contains strictly:
 * N° Matricule | Nom et Prénoms | Moyenne Interrogation | 1er Devoir | 2e Devoir / Composition
 */
export function createEducMasterNotesWorkbook(data: EducMasterClassWorkbookData): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  wb.Props = {
    Title: `EducMaster Notes ${data.schoolClass.name} T${data.trimester}`,
    Subject: `Relevé trimestriel des notes - ${data.academicYear}`,
    CreatedDate: new Date()
  };

  const headers = [
    'N° Matricule',
    'Nom et Prénoms',
    'Moyenne Interrogation',
    '1er Devoir',
    '2e Devoir / Composition'
  ];

  const sheetsToWrite = data.sheets.length > 0
    ? data.sheets
    : [{
        subjectId: 'default',
        subjectName: 'Notes',
        sheetName: 'Notes',
        rows: [],
        gradedStudentsCount: 0
      }];

  sheetsToWrite.forEach(sheetData => {
    const aoa: (string | number)[][] = [
      headers,
      ...sheetData.rows.map(row => [
        row.matricule,
        row.fullName,
        row.moyenneInterrogation !== null ? row.moyenneInterrogation : '',
        row.devoir1 !== null ? row.devoir1 : '',
        row.devoir2OuCompo !== null ? row.devoir2OuCompo : ''
      ])
    ];

    const ws = XLSX.utils.aoa_to_sheet(aoa);

    // Format numeric grade cells cleanly to 2 decimal places (0.00)
    for (let r = 1; r <= sheetData.rows.length; r += 1) {
      for (const colIdx of [2, 3, 4]) {
        const cellAddr = XLSX.utils.encode_cell({ r, c: colIdx });
        const cell = ws[cellAddr];
        if (cell && typeof cell.v === 'number') {
          cell.z = '0.00';
        }
      }
      // Ensure matricule stays text so leading zeros are never stripped by Excel
      const matAddr = XLSX.utils.encode_cell({ r, c: 0 });
      const matCell = ws[matAddr];
      if (matCell && matCell.v !== '') {
        matCell.t = 's';
      }
    }

    // Readable column widths
    const maxNameLen = sheetData.rows.reduce((max, row) => Math.max(max, row.fullName.length), 24);
    const maxMatLen = sheetData.rows.reduce((max, row) => Math.max(max, row.matricule.length), 14);
    ws['!cols'] = [
      { wch: Math.min(26, Math.max(15, maxMatLen + 2)) },
      { wch: Math.min(44, Math.max(26, maxNameLen + 3)) },
      { wch: 22 },
      { wch: 14 },
      { wch: 24 }
    ];

    XLSX.utils.book_append_sheet(wb, ws, sheetData.sheetName);
  });

  return wb;
}

function slugifyFileSegment(text: string): string {
  return (text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

/**
 * Generates and triggers download of an EducMaster Excel (.xlsx) workbook for a single class.
 */
export function downloadEducMasterClassNotesExcel(params: {
  schoolClass: SchoolClass;
  students: Student[];
  grades: Grade[];
  subjects: Subject[];
  trimester: 1 | 2 | 3;
  academicYear: string;
  schoolName?: string;
  bulletinTemplate?: BulletinTemplate;
}): {
  filename: string;
  studentsCount: number;
  sheetsCount: number;
  totalGradedEntries: number;
} {
  const data = buildEducMasterClassWorkbookData(params);
  const wb = createEducMasterNotesWorkbook(data);

  const classSlug = slugifyFileSegment(params.schoolClass.name) || 'Classe';
  const schoolSlug = slugifyFileSegment(params.schoolName || '');
  const yearSlug = slugifyFileSegment(params.academicYear || '2025-2026');
  const filename = schoolSlug
    ? `EducMaster_Notes_${classSlug}_T${params.trimester}_${schoolSlug}_${yearSlug}.xlsx`
    : `EducMaster_Notes_${classSlug}_T${params.trimester}_${yearSlug}.xlsx`;

  XLSX.writeFile(wb, filename);

  return {
    filename,
    studentsCount: data.studentsCount,
    sheetsCount: data.sheets.length,
    totalGradedEntries: data.totalGradedEntries
  };
}
