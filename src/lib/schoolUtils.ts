import { EducMasterConfig, EducMasterCycleConfig, Grade, SchoolClass, Student, Subject } from '../types';

export type SchoolSection = 'MATERNELLE' | 'PRIMAIRE' | 'COLLEGE' | 'LYCEE';

/**
 * Détermine la section éducative (MATERNELLE, PRIMAIRE, COLLEGE, LYCEE)
 * d'une classe, d'un élève ou d'un objet descriptif.
 */
export function getClassSection(
  c?: SchoolClass | Student | { level?: string; name?: string; stream?: string; classId?: string; id?: string } | null
): SchoolSection {
  if (!c) return 'COLLEGE';

  const levelUpper = (c.level || '').trim().toUpperCase();
  const name = (
    ('name' in c && typeof c.name === 'string' ? c.name : '') ||
    ('className' in c && typeof (c as any).className === 'string' ? (c as any).className : '')
  ).trim().toLowerCase();
  const stream = ('stream' in c && typeof c.stream === 'string' ? c.stream : '').toLowerCase();

  // 1. Détection Maternelle
  if (
    levelUpper === 'MATERNELLE' ||
    levelUpper === 'NURSERY' ||
    levelUpper.includes('MATERNELLE') ||
    /\b(maternelle|petite section|moyenne section|grande section|crèche|creche|garderie)\b/i.test(name) ||
    name.includes('maternelle') ||
    stream.includes('maternelle')
  ) {
    return 'MATERNELLE';
  }

  // 2. Détection Primaire (CI à CM2)
  if (
    levelUpper === 'PRIMAIRE' ||
    levelUpper === 'PRIMARY' ||
    levelUpper.includes('PRIMAIRE') ||
    /^(ci|cp|cp1|cp2|ce|ce1|ce2|cm|cm1|cm2|sil)\b/i.test(name) ||
    /\b(ci|cp|cp1|cp2|ce1|ce2|cm1|cm2|sil)\b/i.test(name) ||
    name.includes('cours d\'initiation') ||
    name.includes('cours préparatoire') ||
    name.includes('cours élémentaire') ||
    name.includes('cours moyen') ||
    name.includes('primaire') ||
    stream.includes('primaire') ||
    stream.includes('cep')
  ) {
    return 'PRIMAIRE';
  }

  // 3. Détection Lycée & Formation Professionnelle (Secondaire 2nd Cycle: 2nde, 1ère, Terminale)
  if (
    levelUpper === 'LYCEE' ||
    levelUpper === 'FORMATION' ||
    levelUpper.includes('LYCEE') ||
    levelUpper.includes('FORMATION') ||
    /^(2nde|seconde|1ère|1ere|premiere|première|tle|terminale)\b/i.test(name) ||
    /\b(2nde|seconde|1ère|1ere|premiere|première|tle|terminale|bac|cap|g1|g2|g3|f1|f2|f3|f4)\b/i.test(name) ||
    name.includes('seconde') ||
    name.includes('terminale') ||
    name.includes('première') ||
    name.includes('premiere') ||
    stream.includes('lycée') ||
    stream.includes('lycee') ||
    stream.includes('technique') ||
    stream.includes('bac')
  ) {
    return 'LYCEE';
  }

  // 4. Par défaut : Collège (Secondaire 1er Cycle: 6ème à 3ème)
  return 'COLLEGE';
}

/**
 * Détermine si une classe appartient au cycle Primaire ou Maternelle.
 * Utilisé pour filtrer et exclure rigoureusement les classes du primaire de l'Espace Professeur (secondaire : collège & lycée).
 */
export function isPrimaryClass(c?: SchoolClass | Student | { level?: string; name?: string; stream?: string } | null): boolean {
  if (!c) return false;
  const section = getClassSection(c);
  return section === 'PRIMAIRE' || section === 'MATERNELLE';
}

export function isEspagnolSubject(sbj: Pick<Subject, 'code' | 'name'>): boolean {
  const code = (sbj.code || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  const name = (sbj.name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  return code === 'esp' || name.includes('espagnol') || name.includes('spanish');
}

/**
 * Détermine si une classe (ou un élève) est en 6ème ou 5ème (premier sous-cycle du Collège).
 */
export function isSixthOrFifthClass(
  c?: SchoolClass | Student | { level?: string; name?: string; stream?: string; className?: string; classId?: string; id?: string; firstName?: string } | null
): boolean {
  if (!c) return false;
  if (getClassSection(c) !== 'COLLEGE') return false;

  const isStudentObj = 'firstName' in c && typeof (c as any).firstName === 'string';
  const classId = (
    (isStudentObj ? (c as Student).classId : ('id' in c ? c.id : '')) ||
    ('classId' in c && typeof c.classId === 'string' ? c.classId : '') ||
    ''
  ).trim().toLowerCase();

  if (classId === 'cls-6' || classId === 'cls-5') return true;

  const rawName = (
    ('name' in c && typeof c.name === 'string' ? c.name : '') ||
    ('className' in c && typeof (c as any).className === 'string' ? (c as any).className : '')
  )
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

  if (!rawName) return false;
  return (
    /(?:^|[^0-9])6\s*e(?:me)?(?:[^a-z]|$)|sixieme/i.test(rawName) ||
    /(?:^|[^0-9])5\s*e(?:me)?(?:[^a-z]|$)|cinquieme/i.test(rawName)
  );
}

/**
 * Détermine si une matière appartient au bulletin d'une classe donnée.
 * Règle d'or : Toute matière ajoutée dans une section (Maternelle, Primaire, Collège, Lycée)
 * s'ajoute directement et automatiquement sur les bulletins de toutes les classes de cette section,
 * à l'exception d'Espagnol qui ne figure pas sur les bulletins de 6ème et 5ème.
 */
export function isSubjectForClass(
  sbj: Subject,
  clsOrStudent?: SchoolClass | Student | { level?: string; name?: string; stream?: string; classId?: string; id?: string } | null,
  allSubjects: Subject[] = []
): boolean {
  if (!clsOrStudent) return true;

  const targetSection = getClassSection(clsOrStudent);
  const classId = ('id' in clsOrStudent ? clsOrStudent.id : ('classId' in clsOrStudent ? clsOrStudent.classId : '')) || '';

  // Espagnol n'est pas enseigné en 6ème ni en 5ème (uniquement à partir de la 4ème / 3ème / Lycée)
  if (targetSection === 'COLLEGE' && isSixthOrFifthClass(clsOrStudent) && isEspagnolSubject(sbj)) {
    return false;
  }

  // 1. Si la matière a été ciblée sur des classes spécifiques
  if (sbj.classIds && Array.isArray(sbj.classIds) && sbj.classIds.length > 0) {
    return classId ? sbj.classIds.includes(classId) : false;
  }

  // 2. Section Maternelle
  if (targetSection === 'MATERNELLE') {
    return sbj.level === 'MATERNELLE' || sbj.id.startsWith('sbj-mat-');
  }

  // 3. Section Primaire
  if (targetSection === 'PRIMAIRE') {
    return (
      (sbj.level === 'PRIMAIRE' || sbj.id.startsWith('sbj-p-') || sbj.id.startsWith('sbj-prim-')) &&
      sbj.level !== 'MATERNELLE' &&
      !sbj.id.startsWith('sbj-mat-')
    );
  }

  // 4. Section Collège (6ème à 3ème)
  if (targetSection === 'COLLEGE') {
    // Si la matière a été explicitement créée pour le collège
    if (sbj.level === 'COLLEGE') return true;

    const hasCollegeFrenchSplit = allSubjects.some(
      s =>
        s.level === 'COLLEGE' &&
        (s.code === 'CE' ||
          s.code === 'LECT' ||
          s.name.toLowerCase().includes('communication') ||
          s.name.toLowerCase().includes('lecture'))
    );

    // Matières de base du secondaire partagées entre Collège et Lycée (initialData hérité)
    const sharedSecondaryCodes = hasCollegeFrenchSplit
      ? ['MATH', 'PCT', 'PC', 'SPCT', 'SVT', 'INFO', 'EPS']
      : ['MATH', 'PCT', 'PC', 'SPCT', 'FRAN', 'SVT', 'INFO', 'EPS'];
    if (sbj.level === 'LYCEE' && sharedSecondaryCodes.includes((sbj.code || '').toUpperCase())) {
      return true;
    }

    // Exclure les matières spécifiques au Lycée (Philo, G2 Compta, Eco, etc.) et Primaire/Maternelle
    return false;
  }

  // 5. Section Lycée (2nde à Terminale)
  if (targetSection === 'LYCEE') {
    // Si la matière a été explicitement créée pour le lycée ou formation
    if (sbj.level === 'LYCEE' || sbj.level === 'FORMATION') return true;

    // Matières de base du secondaire partagées entre Collège et Lycée (initialData hérité)
    const sharedSecondaryCodes = ['PCT', 'PC', 'SPCT', 'HIST', 'ANG'];
    if (sbj.level === 'COLLEGE' && sharedSecondaryCodes.includes((sbj.code || '').toUpperCase())) {
      return true;
    }

    return false;
  }

  return sbj.level === targetSection;
}

/**
 * Supprime tout numéro d'ordre, indice ou préfixe matricule pouvant apparaître
 * devant un nom ou prénom d'élève (ex: "1. KOFFI", "01 - KOFFI", "2361077 KOFFI").
 */
export function cleanPersonName(raw?: string | null): string {
  if (!raw) return '';
  let cleaned = String(raw).replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';

  for (let i = 0; i < 3; i++) {
    const prev = cleaned;
    // Préfixes explicites N°, #, Mat:, Matricule:
    cleaned = cleaned.replace(/^(?:(?:n°|no|#)\s*\d+[a-z0-9\-\/]*[\.\)\-:\s]*|(?:matricule|mat\.?)\s*[:=\-]?\s*[a-z0-9\-\/_]+[\.\)\-:\s]+)/i, '').trim();
    // Préfixes codes alphanumériques type MAT-042, 2025-COL-001
    cleaned = cleaned.replace(/^(?:[A-Z]{2,5}-\d{2,}[A-Z0-9\-]*|\d{4}-[A-Z0-9\-]{2,})[\.\)\-:\s]+/i, '').trim();
    // Nombres seuls ou suivis de ., ), -, : devant le nom (ex: "1. ADANLETE", "02 ADANLETE", "2361077 ADANLETE")
    cleaned = cleaned.replace(/^\d+[\.\)\-:\s]+/, '').trim();
    if (cleaned === prev) break;
  }

  // Si la valeur restante n'est composée que de chiffres/ponctuation (aucune lettre), l'ignorer
  if (/^[\d\s\.\-\/_,;:]+$/.test(cleaned)) {
    return '';
  }

  return cleaned.replace(/\s+/g, ' ').trim();
}

/**
 * Retourne exclusivement le nom et les prénoms propres d'un élève,
 * sans aucun numéro ou matricule devant le nom.
 */
export function getCleanStudentNames(
  student?: { lastName?: string | null; firstName?: string | null } | null
): { lastName: string; firstName: string; fullName: string } {
  if (!student) return { lastName: '', firstName: '', fullName: '' };
  let last = cleanPersonName(student.lastName);
  let first = cleanPersonName(student.firstName);

  if (!last && first) {
    const parts = first.split(/\s+/).filter(Boolean);
    last = parts[0] || '';
    first = parts.slice(1).join(' ');
  }

  const fullName = [last ? last.toUpperCase() : '', first].filter(Boolean).join(' ').trim();
  return { lastName: last, firstName: first, fullName };
}

function normalizeNameForMatch(value?: string | null): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’`_.,\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getNormalizedNameParts(student?: { lastName?: string | null; firstName?: string | null } | null) {
  const clean = getCleanStudentNames(student);
  const last = normalizeNameForMatch(clean.lastName);
  const first = normalizeNameForMatch(clean.firstName);
  const full = [last, first].filter(Boolean).join(' ').trim();
  const swapped = [first, last].filter(Boolean).join(' ').trim();
  const tokens = full.split(' ').filter(Boolean);
  const sorted = [...tokens].sort().join(' ');
  return { last, first, full, swapped, tokens, sorted };
}

/**
 * Recherche un élève existant correspondant au nom/prénom fourni
 * (insensible aux accents, tirets, casse et ordre Nom/Prénom),
 * afin de remplacer automatiquement son ancien numéro matricule sans créer de doublon.
 */
export function findMatchingExistingStudent(
  candidate: { lastName?: string | null; firstName?: string | null; classId?: string | null },
  existingStudents: Student[],
  preferredClassId?: string
): Student | undefined {
  if (!existingStudents || existingStudents.length === 0) return undefined;
  const cand = getNormalizedNameParts(candidate);
  if (!cand.full) return undefined;

  const targetClassId = preferredClassId || candidate.classId || undefined;

  const findExactInPool = (pool: Student[]): Student | undefined => {
    const exactFullMatches: Student[] = [];
    const exactVariantMatches: Student[] = [];

    for (const s of pool) {
      const ex = getNormalizedNameParts(s);
      if (!ex.full) continue;
      if (cand.full === ex.full) {
        exactFullMatches.push(s);
      } else if (
        cand.full === ex.swapped ||
        (cand.tokens.length >= 2 && ex.tokens.length === cand.tokens.length && cand.sorted === ex.sorted)
      ) {
        exactVariantMatches.push(s);
      }
    }

    if (exactFullMatches.length === 1) return exactFullMatches[0];
    if (exactFullMatches.length === 0 && exactVariantMatches.length === 1) return exactVariantMatches[0];
    return undefined;
  };

  if (targetClassId) {
    const classPool = existingStudents.filter(s => s.classId === targetClassId);
    const exactClassMatch = findExactInPool(classPool);
    if (exactClassMatch) return exactClassMatch;

    // Correspondance souple dans la même classe uniquement (ex: prénom composé partiel ou nom seul si unique)
    const softMatches: Student[] = [];
    for (const s of classPool) {
      const ex = getNormalizedNameParts(s);
      if (!ex.full) continue;

      if (!cand.first && cand.last && ex.last === cand.last) {
        softMatches.push(s);
        continue;
      }

      if (cand.tokens.length >= 2 && ex.tokens.length >= 2) {
        const candInEx = cand.tokens.every(ct =>
          ex.tokens.some(et => et === ct || (ct.length >= 3 && et.startsWith(ct)))
        );
        const exInCand = ex.tokens.every(et =>
          cand.tokens.some(ct => ct === et || (et.length >= 3 && ct.startsWith(et)))
        );
        if ((candInEx || exInCand) && (ex.last === cand.last || ex.tokens[0] === cand.tokens[0])) {
          softMatches.push(s);
        }
      }
    }
    if (softMatches.length === 1) return softMatches[0];
  }

  // Recherche sur tout l'établissement uniquement si correspondance exacte et strictement unique
  return findExactInPool(existingStudents);
}

/**
 * Détermine si l'élève est redoublant (priorité au choix explicite coché sur le bulletin).
 */
export function getStudentRepeaterStatus(student?: Student | null): boolean {
  if (!student) return false;
  if (typeof student.isRepeater === 'boolean') {
    return student.isRepeater;
  }
  return student.status === 'TRANSFERE' || Boolean(student.medicalNotes && student.medicalNotes.toLowerCase().includes('redoubl'));
}

function isAutoGeneratedMatricule(reg?: string | null): boolean {
  const clean = (reg || '').trim().toUpperCase();
  if (!clean) return true;
  if (clean === 'N/A' || clean === 'MAT-N/A' || clean.startsWith('MAT-SPEC')) return true;
  return /^\d{4}-(COL|PRI|MAT|LYC|GEN|SEC)-\d{2,4}$/.test(clean);
}

function isRealCustomPhoto(url?: string | null): boolean {
  return Boolean(url && url.trim().startsWith('data:image/'));
}

/**
 * Fusionne et dédoublonne une liste d'élèves (même ID, même nom/prénoms dans la même classe,
 * ou même matricule officiel dans la même classe) sans perdre aucune note, photo ou matricule.
 */
export function deduplicateStudentsWithRemap(
  list: Student[],
  grades: Grade[] = []
): {
  students: Student[];
  idRemap: Map<string, string>;
  removedCount: number;
} {
  if (!Array.isArray(list) || list.length <= 1) {
    return {
      students: Array.isArray(list) ? list : [],
      idRemap: new Map(),
      removedCount: 0
    };
  }

  const gradeCountByStudentId = new Map<string, number>();
  for (const g of grades) {
    if (g?.studentId) {
      gradeCountByStudentId.set(g.studentId, (gradeCountByStudentId.get(g.studentId) || 0) + 1);
    }
  }

  const scoreStudent = (s: Student): number => {
    let score = 0;
    const gCount = gradeCountByStudentId.get(s.id) || 0;
    if (gCount > 0) score += 1000 + Math.min(gCount, 500) * 150;
    if (isRealCustomPhoto(s.photoUrl)) score += 120;
    if (s.registrationNumber && !isAutoGeneratedMatricule(s.registrationNumber)) score += 80;
    else if (s.registrationNumber && s.registrationNumber.trim().length > 0) score += 20;
    if (s.bulletinCouncilDecisions && Object.keys(s.bulletinCouncilDecisions).length > 0) score += 40;
    if (s.parentPhone && s.parentPhone.trim().length > 0) score += 15;
    if (s.dateOfBirth && s.dateOfBirth.trim().length > 0) score += 10;
    return score;
  };

  const mergeTwoStudents = (primary: Student, secondary: Student): Student => {
    const primaryMat = (primary.registrationNumber || '').trim();
    const secondaryMat = (secondary.registrationNumber || '').trim();
    const bestMatricule =
      (!isAutoGeneratedMatricule(primaryMat) && primaryMat)
        ? primaryMat
        : (!isAutoGeneratedMatricule(secondaryMat) && secondaryMat)
        ? secondaryMat
        : (primaryMat || secondaryMat);

    const bestPhoto = isRealCustomPhoto(primary.photoUrl)
      ? primary.photoUrl
      : isRealCustomPhoto(secondary.photoUrl)
      ? secondary.photoUrl
      : (primary.photoUrl || secondary.photoUrl);

    const mergedDecisions =
      primary.bulletinCouncilDecisions || secondary.bulletinCouncilDecisions
        ? {
            ...(secondary.bulletinCouncilDecisions || {}),
            ...(primary.bulletinCouncilDecisions || {})
          }
        : undefined;

    return {
      ...secondary,
      ...primary,
      id: primary.id,
      registrationNumber: bestMatricule,
      photoUrl: bestPhoto,
      parentName: primary.parentName || secondary.parentName,
      parentPhone: primary.parentPhone || secondary.parentPhone,
      parentEmail: primary.parentEmail || secondary.parentEmail,
      dateOfBirth: primary.dateOfBirth || secondary.dateOfBirth,
      placeOfBirth: primary.placeOfBirth || secondary.placeOfBirth,
      address: primary.address || secondary.address,
      isRepeater: typeof primary.isRepeater === 'boolean' ? primary.isRepeater : secondary.isRepeater,
      ...(mergedDecisions ? { bulletinCouncilDecisions: mergedDecisions } : {})
    };
  };

  const result: Student[] = [];
  const indexById = new Map<string, number>();
  const indexByClassAndName = new Map<string, number>();
  const indexByClassAndReg = new Map<string, number>();
  const idRemap = new Map<string, string>();
  let removedCount = 0;

  const registerKeys = (st: Student, idx: number) => {
    const clsKey = (st.classId || '').trim().toLowerCase();
    indexById.set(st.id, idx);

    const parts = getNormalizedNameParts(st);
    if (parts.full) {
      indexByClassAndName.set(`${clsKey}|full:${parts.full}`, idx);
      if (parts.swapped && parts.swapped !== parts.full) {
        indexByClassAndName.set(`${clsKey}|full:${parts.swapped}`, idx);
      }
      if (parts.tokens.length >= 2 && parts.sorted) {
        indexByClassAndName.set(`${clsKey}|sorted:${parts.sorted}`, idx);
      }
    }

    const reg = (st.registrationNumber || '').trim().toUpperCase();
    if (reg && !isAutoGeneratedMatricule(reg)) {
      indexByClassAndReg.set(`${clsKey}|reg:${reg}`, idx);
    }
  };

  for (const st of list) {
    if (!st || !st.id) continue;
    const clsKey = (st.classId || '').trim().toLowerCase();
    const parts = getNormalizedNameParts(st);
    const reg = (st.registrationNumber || '').trim().toUpperCase();

    let matchIdx: number | undefined = indexById.get(st.id);
    if (matchIdx === undefined && parts.full) {
      matchIdx = indexByClassAndName.get(`${clsKey}|full:${parts.full}`);
      if (matchIdx === undefined && parts.swapped) {
        matchIdx = indexByClassAndName.get(`${clsKey}|full:${parts.swapped}`);
      }
      if (matchIdx === undefined && parts.tokens.length >= 2 && parts.sorted) {
        matchIdx = indexByClassAndName.get(`${clsKey}|sorted:${parts.sorted}`);
      }
    }
    if (matchIdx === undefined && reg && !isAutoGeneratedMatricule(reg)) {
      matchIdx = indexByClassAndReg.get(`${clsKey}|reg:${reg}`);
    }

    if (matchIdx === undefined) {
      const nextIdx = result.length;
      result.push(st);
      registerKeys(st, nextIdx);
    } else {
      removedCount += 1;
      const existing = result[matchIdx];
      const existingScore = scoreStudent(existing);
      const incomingScore = scoreStudent(st);

      const primary = incomingScore > existingScore ? st : existing;
      const secondary = incomingScore > existingScore ? existing : st;
      const merged = mergeTwoStudents(primary, secondary);

      result[matchIdx] = merged;
      if (secondary.id !== primary.id) {
        idRemap.set(secondary.id, primary.id);
        // Update any prior remap pointing to secondary.id so chains resolve directly
        idRemap.forEach((targetId, oldId) => {
          if (targetId === secondary.id) {
            idRemap.set(oldId, primary.id);
          }
        });
      }
      registerKeys(merged, matchIdx);
    }
  }

  return {
    students: sortStudentsAlphabetically(result),
    idRemap,
    removedCount
  };
}

/**
 * Compare deux élèves selon l'ordre alphabétique officiel (Nom A→Z, puis Prénoms A→Z).
 */
export function compareStudentsAlphabetically(
  a?: Pick<Student, 'id' | 'lastName' | 'firstName' | 'registrationNumber'> | null,
  b?: Pick<Student, 'id' | 'lastName' | 'firstName' | 'registrationNumber'> | null
): number {
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;

  const cleanA = getCleanStudentNames(a);
  const cleanB = getCleanStudentNames(b);

  const lastA = (cleanA.lastName || a.lastName || '').trim();
  const lastB = (cleanB.lastName || b.lastName || '').trim();
  const lastCmp = lastA.localeCompare(lastB, 'fr', { sensitivity: 'base' });
  if (lastCmp !== 0) return lastCmp;

  const firstA = (cleanA.firstName || a.firstName || '').trim();
  const firstB = (cleanB.firstName || b.firstName || '').trim();
  const firstCmp = firstA.localeCompare(firstB, 'fr', { sensitivity: 'base' });
  if (firstCmp !== 0) return firstCmp;

  const regA = (a.registrationNumber || '').trim();
  const regB = (b.registrationNumber || '').trim();
  const regCmp = regA.localeCompare(regB, 'fr', { sensitivity: 'base' });
  if (regCmp !== 0) return regCmp;

  return (a.id || '').localeCompare(b.id || '', 'fr');
}

/**
 * Trie une liste d'élèves par ordre alphabétique strict (Nom puis Prénoms) sans muter le tableau source.
 */
export function sortStudentsAlphabetically<T extends Pick<Student, 'id' | 'lastName' | 'firstName' | 'registrationNumber'>>(
  list: T[]
): T[] {
  if (!Array.isArray(list) || list.length <= 1) {
    return Array.isArray(list) ? [...list] : [];
  }
  return [...list].sort(compareStudentsAlphabetically);
}

export function hasEducMasterData(cfg?: EducMasterConfig | null): boolean {
  if (!cfg) return false;
  return Boolean(
    (cfg.primaire?.portalUrl && cfg.primaire.portalUrl.trim().length > 0) ||
    (cfg.college?.portalUrl && cfg.college.portalUrl.trim().length > 0) ||
    (cfg.primaire?.schoolCode && cfg.primaire.schoolCode.trim().length > 0) ||
    (cfg.college?.schoolCode && cfg.college.schoolCode.trim().length > 0) ||
    (Array.isArray(cfg.customLinks) && cfg.customLinks.length > 0) ||
    (Array.isArray(cfg.transmissionLogs) && cfg.transmissionLogs.length > 0)
  );
}

function mergeCycleConfig(
  a?: EducMasterCycleConfig,
  b?: EducMasterCycleConfig
): EducMasterCycleConfig {
  const empty: EducMasterCycleConfig = { portalUrl: '', schoolCode: '', accountEmail: '', notes: '' };
  if (!a && !b) return empty;
  if (!a) return { ...empty, ...b };
  if (!b) return { ...empty, ...a };

  const timeA = a.updatedAt ? Date.parse(a.updatedAt) : 0;
  const timeB = b.updatedAt ? Date.parse(b.updatedAt) : 0;
  const validTimeA = Number.isNaN(timeA) ? 0 : timeA;
  const validTimeB = Number.isNaN(timeB) ? 0 : timeB;

  const hasUrlA = Boolean(a.portalUrl && a.portalUrl.trim().length > 0);
  const hasUrlB = Boolean(b.portalUrl && b.portalUrl.trim().length > 0);

  // An explicit timestamped save always beats an untimestamped default/empty object.
  let winner = a;
  let fallback = b;
  if (validTimeB > validTimeA) {
    winner = b;
    fallback = a;
  } else if (validTimeA === validTimeB && !hasUrlA && hasUrlB) {
    winner = b;
    fallback = a;
  }

  // Never let an empty untimestamped state wipe out a saved URL
  const winnerHasTimestamp = (winner === a ? validTimeA : validTimeB) > 0;
  const resolvedUrl =
    winner.portalUrl && winner.portalUrl.trim().length > 0
      ? winner.portalUrl
      : winnerHasTimestamp && !(fallback === a ? validTimeA : validTimeB)
      ? winner.portalUrl || ''
      : fallback.portalUrl || winner.portalUrl || '';

  return {
    portalUrl: resolvedUrl,
    schoolCode: winner.schoolCode || fallback.schoolCode || '',
    accountEmail: winner.accountEmail || fallback.accountEmail || '',
    notes: winner.notes || fallback.notes || '',
    updatedAt: winner.updatedAt || fallback.updatedAt
  };
}

/**
 * Fusionne sans perte deux configurations EducMaster afin qu'un appareil neuf
 * (Directeur, Secrétaire, etc.) ne puisse jamais effacer les liens déjà enregistrés.
 */
export function mergeEducMasterConfigs(
  base?: EducMasterConfig | null,
  incoming?: EducMasterConfig | null
): EducMasterConfig | undefined {
  if (!base && !incoming) return undefined;
  if (!base) return incoming || undefined;
  if (!incoming) return base || undefined;

  const customLinkMap = new Map<string, NonNullable<EducMasterConfig['customLinks']>[number]>();
  [...(base.customLinks || []), ...(incoming.customLinks || [])].forEach(link => {
    if (link && link.url) {
      const key = link.id || link.url.trim().toLowerCase();
      if (!customLinkMap.has(key)) {
        customLinkMap.set(key, link);
      }
    }
  });

  const logMap = new Map<string, NonNullable<EducMasterConfig['transmissionLogs']>[number]>();
  [...(base.transmissionLogs || []), ...(incoming.transmissionLogs || [])].forEach(log => {
    if (log && log.id && !logMap.has(log.id)) {
      logMap.set(log.id, log);
    }
  });

  const mergedLogs = Array.from(logMap.values())
    .sort((x, y) => (y.exportedAt || '').localeCompare(x.exportedAt || ''))
    .slice(0, 40);

  return {
    primaire: mergeCycleConfig(base.primaire, incoming.primaire),
    college: mergeCycleConfig(base.college, incoming.college),
    customLinks: Array.from(customLinkMap.values()),
    transmissionLogs: mergedLogs
  };
}



