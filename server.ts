import express from 'express';
import type { Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SERVER_BOOT_TIME = new Date().toISOString();
const DEFAULT_MODEL = 'gemini-4-hydrogen';

let cachedAiClient: GoogleGenAI | null = null;
let cachedApiKey: string | undefined = undefined;

function getAiClient(res: Response): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    res.status(503).json({
      error: 'GEMINI_API_KEY manquante. Veuillez configurer votre clé API dans Settings > Secrets.',
    });
    return null;
  }
  if (!cachedAiClient || cachedApiKey !== apiKey) {
    cachedAiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedApiKey = apiKey;
  }
  return cachedAiClient;
}

function handleGeminiError(res: Response, err: unknown, routeLabel: string) {
  console.error(`[Gemini Server Error - ${routeLabel}]:`, err);
  const anyErr = err as { status?: number; code?: number; message?: string };
  const statusCode =
    typeof anyErr?.status === 'number' && anyErr.status >= 400 && anyErr.status < 600
      ? anyErr.status
      : 500;

  let message = anyErr?.message || 'Erreur lors de la communication avec Gemini.';
  if (statusCode === 403 || statusCode === 400 || message.includes('API_KEY_INVALID')) {
    message = `Clé API Gemini invalide ou refusée (${statusCode}). Vérifiez votre clé dans Settings > Secrets. Détail : ${message}`;
  } else if (statusCode === 429 || message.includes('RESOURCE_EXHAUSTED')) {
    message = `Quota Gemini dépassé (429). Réessayez dans un instant ou vérifiez votre clé dans Settings > Secrets.`;
  }

  res.status(statusCode).json({
    error: message,
    details: anyErr?.message || String(err),
  });
}

function safeJsonParse<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    const cleaned = raw
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```$/i, '')
      .trim();
    try {
      return JSON.parse(cleaned) as T;
    } catch {
      return fallback;
    }
  }
}

function decodeDataUrlToPart(dataUrl: string): { inlineData?: { mimeType: string; data: string }; text?: string } | null {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const trimmed = dataUrl.trim();
  if (!trimmed.startsWith('data:')) return null;

  // Handle SVG data URLs by extracting text/XML content so Gemini can read them as text
  if (trimmed.startsWith('data:image/svg+xml')) {
    try {
      const commaIdx = trimmed.indexOf(',');
      if (commaIdx === -1) return null;
      const meta = trimmed.slice(0, commaIdx);
      const rawBody = trimmed.slice(commaIdx + 1);
      const decodedSvg = meta.includes(';base64')
        ? Buffer.from(rawBody, 'base64').toString('utf-8')
        : decodeURIComponent(rawBody);
      return { text: `[CONTENU DOCUMENT SVG]\n${decodedSvg}` };
    } catch {
      return null;
    }
  }

  const match = trimmed.match(/^data:([^;]+);base64,(.+)$/s);
  if (!match) return null;

  let mimeType = match[1].toLowerCase().trim();
  if (mimeType === 'image/jpg') mimeType = 'image/jpeg';

  const supportedMimes = [
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/gif',
    'application/pdf',
  ];
  if (!supportedMimes.includes(mimeType)) {
    return null;
  }

  return {
    inlineData: {
      mimeType,
      data: match[2].replace(/\s+/g, ''),
    },
  };
}

function buildMultimodalParts(opts: {
  images?: unknown;
  imageData?: unknown;
  textContent?: unknown;
  promptText: string;
}) {
  const parts: Array<{ inlineData?: { mimeType: string; data: string }; text?: string }> = [];
  const seen = new Set<string>();

  const candidates: string[] = [];
  if (Array.isArray(opts.images)) {
    for (const img of opts.images) {
      if (typeof img === 'string' && img.trim()) candidates.push(img);
    }
  }
  if (typeof opts.imageData === 'string' && opts.imageData.trim()) {
    candidates.push(opts.imageData);
  }

  for (const c of candidates) {
    if (seen.has(c)) continue;
    seen.add(c);
    const part = decodeDataUrlToPart(c);
    if (part) parts.push(part);
  }

  if (typeof opts.textContent === 'string' && opts.textContent.trim()) {
    parts.push({ text: `[CONTENU TEXTUEL FOURNI]\n${opts.textContent.trim()}` });
  }

  parts.push({ text: opts.promptText });
  return parts;
}

const app = express();
app.use(express.json({ limit: '25mb' }));

// 1. App Version & Health Check
app.get('/api/app-version', (_req: Request, res: Response) => {
  res.json({
    version: '3.8.4',
    bootTime: SERVER_BOOT_TIME,
    timestamp: Date.now(),
    status: 'ready',
  });
});

// 2. Platform Assistant & Autonomous Auditor / Editor
app.post('/api/ai/platform-assistant', async (req: Request, res: Response) => {
  const ai = getAiClient(res);
  if (!ai) return;

  try {
    const {
      prompt,
      query,
      currentSchool,
      students = [],
      teachers = [],
      classes = [],
      subjects = [],
      grades = [],
      payments = [],
      attendance = [],
      settings = {},
      stats = {},
    } = req.body || {};

    const userQuery = (prompt || query || '').toString().trim();
    if (!userQuery) {
      res.status(400).json({ error: 'Requête vide.' });
      return;
    }

    const compactContext = {
      school: currentSchool,
      settings,
      stats: {
        totalStudents: students.length || stats.totalStudents || 0,
        totalTeachers: teachers.length || stats.totalTeachers || 0,
        totalClasses: classes.length || stats.totalClasses || 0,
        totalGrades: grades.length || stats.totalGrades || 0,
        totalPayments: payments.length || stats.totalPayments || 0,
        totalAttendance: attendance.length || stats.totalAttendanceRecords || 0,
      },
      classes: Array.isArray(classes) ? classes.slice(0, 60) : [],
      subjects: Array.isArray(subjects) ? subjects.slice(0, 60) : [],
      teachers: Array.isArray(teachers) ? teachers.slice(0, 80) : [],
      students: Array.isArray(students) ? students.slice(0, 200) : [],
      gradesSample: Array.isArray(grades) ? grades.slice(0, 200) : [],
      paymentsSample: Array.isArray(payments) ? payments.slice(0, 150) : [],
      attendanceSample: Array.isArray(attendance) ? attendance.slice(0, 100) : [],
    };

    const response = await ai.models.generateContent({
      model: DEFAULT_MODEL,
      contents: `Demande de l'utilisateur : "${userQuery}"\n\nDonnées actuelles de l'établissement (JSON) :\n${JSON.stringify(compactContext)}`,
      config: {
        systemInstruction: `Tu es l'Assistant IA Central de la plateforme Gestionnaire Scolaire.
Tu analyses fidèlement les données réelles de l'établissement fournies en JSON (élèves, professeurs, classes, notes, paiements, absences, paramètres) et tu réponds en français clair et structuré (Markdown léger).
Si l'utilisateur demande explicitement de modifier des données (nom de l'école, ville, directeur, élève, professeur, classe, paramètres) ou de naviguer vers une vue, génère les actions correspondantes dans "actions".
Types d'actions valides :
- UPDATE_SCHOOL_NAME ou UPDATE_SCHOOL : payloadJson '{"schoolName":"...","motto":"...","city":"...","phone":"...","directorName":"..."}'
- UPDATE_STUDENT : payloadJson '{"id":"...","firstName":"...","lastName":"...","parentPhone":"...","status":"..."}'
- UPDATE_TEACHER : payloadJson '{"id":"...","name":"...","phone":"...","email":"..."}'
- UPDATE_SETTINGS : payloadJson '{"academicYear":"...","currentTrimester":1}'
- ADD_STUDENT : payloadJson '{"firstName":"...","lastName":"...","classId":"...","gender":"M"}'
- DELETE_STUDENT : payloadJson '{"id":"..."}'
- UPDATE_CLASS : payloadJson '{"id":"...","name":"...","tuitionFee":50000}'
- NAVIGATE : payloadJson '{"view":"students|teachers|classes|grades|payments|accounting|settings|timetable|epreuves"}'
Si aucune modification n'est demandée, laisse "actions" vide ([]).`,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            message: { type: Type.STRING },
            actions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  type: { type: Type.STRING },
                  payloadJson: { type: Type.STRING },
                  description: { type: Type.STRING },
                },
                required: ['type', 'payloadJson', 'description'],
              },
            },
            suggestedFollowUps: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
          },
          required: ['message', 'actions', 'suggestedFollowUps'],
        },
      },
    });

    const parsed = safeJsonParse<{
      message?: string;
      actions?: Array<{ type: string; payloadJson?: string; payload?: unknown; description?: string }>;
      suggestedFollowUps?: string[];
    }>(response.text, { message: response.text || 'Analyse effectuée.', actions: [], suggestedFollowUps: [] });

    const normalizedActions = (parsed.actions || []).map((a) => ({
      type: a.type,
      payload: a.payload ?? safeJsonParse<Record<string, unknown>>(a.payloadJson, {}),
      description: a.description,
    }));

    res.json({
      message: parsed.message || 'Analyse effectuée avec succès.',
      actions: normalizedActions,
      suggestedFollowUps: parsed.suggestedFollowUps || [],
    });
  } catch (err) {
    handleGeminiError(res, err, 'platform-assistant');
  }
});

// 3. Appreciation Generator
app.post('/api/ai/appreciation', async (req: Request, res: Response) => {
  const ai = getAiClient(res);
  if (!ai) return;

  try {
    const { studentName, classLevel, subject, mark, classAverage, conduct, remarks } = req.body || {};

    const response = await ai.models.generateContent({
      model: DEFAULT_MODEL,
      contents: `Rédige une appréciation de bulletin scolaire professionnelle, bienveillante et précise (2 à 3 phrases maximum, en français) pour :
- Élève : ${studentName || "L'élève"}
- Classe : ${classLevel || 'Secondaire'}
- Matière : ${subject || 'Général'}
- Note / Moyenne de l'élève : ${mark ?? 'N/A'}/20
- Moyenne de la classe : ${classAverage ?? 12}/20
- Conduite : ${conduct || 'Correcte'}
- Observations : ${remarks || 'Aucune'}`,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            appreciation: { type: Type.STRING },
          },
          required: ['appreciation'],
        },
      },
    });

    const parsed = safeJsonParse<{ appreciation?: string }>(response.text, {});
    res.json({
      appreciation: parsed.appreciation || response.text || 'Travail régulier, poursuivez vos efforts.',
    });
  } catch (err) {
    handleGeminiError(res, err, 'appreciation');
  }
});

// 4. Parent Assistant Chat (ScolaAI)
app.post('/api/ai/parent-assistant', async (req: Request, res: Response) => {
  const ai = getAiClient(res);
  if (!ai) return;

  try {
    const { message, childName, childClass, childGrades, childAbsences, unpaidFees } = req.body || {};

    const response = await ai.models.generateContent({
      model: DEFAULT_MODEL,
      contents: `Question du parent : "${message || ''}"
Informations connues sur l'enfant :
- Nom : ${childName || 'Élève'}
- Classe : ${childClass || 'Classe'}
- Notes récentes : ${JSON.stringify(childGrades || [])}
- Absences : ${childAbsences || '0'}
- Solde scolarité restant : ${unpaidFees || '0 FCFA'}`,
      config: {
        systemInstruction:
          "Tu es ScolaAI, l'assistant bienveillant et professionnel dédié aux parents d'élèves. Réponds en français de manière claire, rassurante et utile en t'appuyant sur les données fournies.",
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            response: { type: Type.STRING },
          },
          required: ['response'],
        },
      },
    });

    const parsed = safeJsonParse<{ response?: string }>(response.text, {});
    res.json({
      response: parsed.response || response.text || 'Nous restons à votre écoute pour le suivi de votre enfant.',
    });
  } catch (err) {
    handleGeminiError(res, err, 'parent-assistant');
  }
});

// 5. Student Risk Analysis
app.post('/api/ai/analyze-student', async (req: Request, res: Response) => {
  const ai = getAiClient(res);
  if (!ai) return;

  try {
    const { studentName, classLevel, grades, absences, conduct, previousAverage } = req.body || {};

    const response = await ai.models.generateContent({
      model: DEFAULT_MODEL,
      contents: `Analyse le profil scolaire de l'élève suivant et produis un diagnostic pédagogique structuré :
- Élève : ${studentName || 'Élève'}
- Classe : ${classLevel || 'Classe'}
- Notes : ${JSON.stringify(grades || [])}
- Absences : ${absences ?? 0}
- Conduite : ${conduct || 'RAS'}
- Moyenne précédente : ${previousAverage ?? 'Non renseignée'}`,
      config: {
        systemInstruction:
          "Tu es un conseiller pédagogique expert. Évalue le risque de décrochage scolaire (riskScore entre 0 et 100), indique le statut (EXCELLENT, STABLE, A_SURVEILLER, EN_DIFFICULTE), diagnostique les points forts et faibles, et propose 3 recommandations concrètes en français.",
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            status: { type: Type.STRING },
            riskScore: { type: Type.NUMBER },
            diagnosis: { type: Type.STRING },
            weakSubjects: { type: Type.ARRAY, items: { type: Type.STRING } },
            strongSubjects: { type: Type.ARRAY, items: { type: Type.STRING } },
            recommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: ['status', 'riskScore', 'diagnosis', 'weakSubjects', 'strongSubjects', 'recommendations'],
        },
      },
    });

    const parsed = safeJsonParse(response.text, {
      status: 'A_SURVEILLER',
      riskScore: 40,
      diagnosis: response.text || 'Analyse complétée.',
      weakSubjects: [],
      strongSubjects: [],
      recommendations: ['Assurer un suivi régulier des devoirs.'],
    });

    res.json(parsed);
  } catch (err) {
    handleGeminiError(res, err, 'analyze-student');
  }
});

// 6. Director Decision Strategic Report
app.post('/api/ai/director-decision', async (req: Request, res: Response) => {
  const ai = getAiClient(res);
  if (!ai) return;

  try {
    const {
      totalStudents,
      totalTeachers,
      totalClasses,
      totalRevenue,
      unpaidFees,
      attendanceRate,
      topWeakClasses,
    } = req.body || {};

    const response = await ai.models.generateContent({
      model: DEFAULT_MODEL,
      contents: `Rédige un rapport de pilotage stratégique synthétique pour le Directeur d'établissement avec les indicateurs suivants :
- Élèves inscrits : ${totalStudents ?? 0}
- Enseignants : ${totalTeachers ?? 0}
- Classes : ${totalClasses ?? 0}
- Recettes encaissées : ${totalRevenue || '0'}
- Reliquats impayés : ${unpaidFees || '0'}
- Taux de présence : ${attendanceRate || 'N/A'}
- Classes nécessitant un appui : ${topWeakClasses || 'Aucune signalée'}`,
      config: {
        systemInstruction:
          'Tu es un consultant en direction d’établissement scolaire en Afrique francophone. Produis un rapport concis, chiffré et orienté décisions concrètes (trésorerie, pédagogie, discipline).',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            report: { type: Type.STRING },
          },
          required: ['report'],
        },
      },
    });

    const parsed = safeJsonParse<{ report?: string }>(response.text, {});
    res.json({
      report: parsed.report || response.text || 'Rapport stratégique généré.',
    });
  } catch (err) {
    handleGeminiError(res, err, 'director-decision');
  }
});

// 7. Scan Student Roster (OCR Multimodal + Text)
app.post('/api/ai/scan-roster', async (req: Request, res: Response) => {
  const ai = getAiClient(res);
  if (!ai) return;

  try {
    const { imageData, textContent, targetClassName } = req.body || {};

    const parts = buildMultimodalParts({
      imageData,
      textContent,
      promptText: `Extrais la liste complète des élèves depuis l'image/document/texte fourni pour la classe "${targetClassName || 'Classe'}".
Pour chaque élève :
- lastName en MAJUSCULES
- firstName en casse Titre
- gender : "M" ou "F" (déduis du sexe inscrit ou du prénom si absent)
- registrationNumber / matricule : chaîne exacte si présente, sinon ""
- dateOfBirth : format YYYY-MM-DD si disponible, sinon "2012-05-15"
- placeOfBirth : ville si disponible, sinon "Cotonou"
- parentName, parentPhone, bloodGroup si disponibles.`,
    });

    const response = await ai.models.generateContent({
      model: DEFAULT_MODEL,
      contents: { parts },
      config: {
        systemInstruction:
          "Tu es un moteur OCR scolaire haute précision. Extrais chaque élève sans en inventer ni en omettre.",
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            detectedClassName: { type: Type.STRING },
            className: { type: Type.STRING },
            confidenceScore: { type: Type.NUMBER },
            summary: { type: Type.STRING },
            students: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  registrationNumber: { type: Type.STRING },
                  matricule: { type: Type.STRING },
                  lastName: { type: Type.STRING },
                  firstName: { type: Type.STRING },
                  gender: { type: Type.STRING },
                  dateOfBirth: { type: Type.STRING },
                  placeOfBirth: { type: Type.STRING },
                  parentName: { type: Type.STRING },
                  parentPhone: { type: Type.STRING },
                  bloodGroup: { type: Type.STRING },
                },
                required: ['lastName', 'firstName', 'gender'],
              },
            },
          },
          required: ['detectedClassName', 'confidenceScore', 'summary', 'students'],
        },
      },
    });

    const parsed = safeJsonParse(response.text, {
      detectedClassName: targetClassName || 'Classe',
      className: targetClassName || 'Classe',
      confidenceScore: 95,
      summary: 'Extraction terminée.',
      students: [],
    });

    res.json(parsed);
  } catch (err) {
    handleGeminiError(res, err, 'scan-roster');
  }
});

// 8. Scan Grades Sheet (OCR Multimodal + Roster Matching)
app.post('/api/ai/scan-grades', async (req: Request, res: Response) => {
  const ai = getAiClient(res);
  if (!ai) return;

  try {
    const { imageData, textContent, classRoster = [], subjectName, examType } = req.body || {};

    const parts = buildMultimodalParts({
      imageData,
      textContent,
      promptText: `Lis ce relevé de notes (${subjectName || 'Matière'} - ${examType || 'Évaluation'}) et associe chaque note sur 20 à l'élève correspondant dans la liste officielle de la classe :
Liste officielle (classRoster) : ${JSON.stringify(classRoster)}

Retourne uniquement les notes effectivement détectées sur le document. Associe "studentId" depuis classRoster quand le nom correspond.`,
    });

    const response = await ai.models.generateContent({
      model: DEFAULT_MODEL,
      contents: { parts },
      config: {
        systemInstruction:
          'Tu es un extracteur OCR de relevés de notes scolaires. Ne fabrique jamais de notes si elles sont absentes du document.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: { type: Type.STRING },
            confidenceScore: { type: Type.NUMBER },
            grades: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  studentId: { type: Type.STRING },
                  studentName: { type: Type.STRING },
                  mark: { type: Type.NUMBER },
                },
                required: ['studentName', 'mark'],
              },
            },
          },
          required: ['summary', 'confidenceScore', 'grades'],
        },
      },
    });

    const parsed = safeJsonParse(response.text, {
      summary: 'Notes extraites.',
      confidenceScore: 90,
      grades: [],
    });

    res.json(parsed);
  } catch (err) {
    handleGeminiError(res, err, 'scan-grades');
  }
});

// 9. Scan Timetable (OCR Multimodal + Matching Subjects & Teachers)
app.post('/api/ai/scan-timetable', async (req: Request, res: Response) => {
  const ai = getAiClient(res);
  if (!ai) return;

  try {
    const {
      imageData,
      textContent,
      targetClassName,
      targetClassLevel,
      availableSubjects = [],
      availableTeachers = [],
    } = req.body || {};

    const parts = buildMultimodalParts({
      imageData,
      textContent,
      promptText: `Extrais tous les créneaux de cours de cet emploi du temps pour la classe "${targetClassName || 'Classe'}" (${targetClassLevel || ''}).
Matières disponibles : ${JSON.stringify(availableSubjects)}
Enseignants disponibles : ${JSON.stringify(availableTeachers)}

Utilise les jours en français ("Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi") et des horaires comme "08h00" - "10h00". Associe subjectId et teacherId lorsque cela correspond.`,
    });

    const response = await ai.models.generateContent({
      model: DEFAULT_MODEL,
      contents: { parts },
      config: {
        systemInstruction:
          "Tu es un analyseur d'emplois du temps scolaires. Extrais fidèlement chaque plage horaire, matière, professeur et salle.",
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            detectedClassName: { type: Type.STRING },
            summary: { type: Type.STRING },
            confidenceScore: { type: Type.NUMBER },
            slots: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  dayOfWeek: { type: Type.STRING },
                  startTime: { type: Type.STRING },
                  endTime: { type: Type.STRING },
                  customSubject: { type: Type.STRING },
                  subjectId: { type: Type.STRING },
                  customTeacher: { type: Type.STRING },
                  teacherId: { type: Type.STRING },
                  room: { type: Type.STRING },
                  notes: { type: Type.STRING },
                },
                required: ['dayOfWeek', 'startTime', 'endTime', 'customSubject'],
              },
            },
          },
          required: ['detectedClassName', 'summary', 'confidenceScore', 'slots'],
        },
      },
    });

    const parsed = safeJsonParse(response.text, {
      detectedClassName: targetClassName || 'Classe',
      summary: 'Emploi du temps structuré.',
      confidenceScore: 90,
      slots: [],
    });

    res.json(parsed);
  } catch (err) {
    handleGeminiError(res, err, 'scan-timetable');
  }
});

// 10. Timetable AI Copilot (Modify Timetable)
app.post('/api/ai/modify-timetable', async (req: Request, res: Response) => {
  const ai = getAiClient(res);
  if (!ai) return;

  try {
    const {
      currentSlots = [],
      targetClassName,
      userInstruction,
      chatHistory = [],
      availableSubjects = [],
      availableTeachers = [],
    } = req.body || {};

    const response = await ai.models.generateContent({
      model: DEFAULT_MODEL,
      contents: `Classe : ${targetClassName || 'Classe'}
Consigne de l'utilisateur : "${userInstruction || ''}"
Créneaux actuels : ${JSON.stringify(currentSlots)}
Matières disponibles : ${JSON.stringify(availableSubjects)}
Enseignants disponibles : ${JSON.stringify(availableTeachers)}
Historique récent : ${JSON.stringify(chatHistory.slice(-6))}`,
      config: {
        systemInstruction:
          "Tu es le copilote d'emploi du temps scolaire. Applique exactement les consignes demandées sur la grille des créneaux (ajout, déplacement, suppression, changement d'horaire ou de professeur) et retourne la liste complète mise à jour dans updatedSlots.",
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            updatedSlots: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  id: { type: Type.STRING },
                  dayOfWeek: { type: Type.STRING },
                  startTime: { type: Type.STRING },
                  endTime: { type: Type.STRING },
                  customSubject: { type: Type.STRING },
                  subjectId: { type: Type.STRING },
                  customTeacher: { type: Type.STRING },
                  teacherId: { type: Type.STRING },
                  room: { type: Type.STRING },
                  notes: { type: Type.STRING },
                },
                required: ['dayOfWeek', 'startTime', 'endTime', 'customSubject'],
              },
            },
            aiMessage: { type: Type.STRING },
            aiExplanation: { type: Type.STRING },
          },
          required: ['updatedSlots', 'aiMessage'],
        },
      },
    });

    const parsed = safeJsonParse(response.text, {
      updatedSlots: currentSlots,
      aiMessage: 'Grille mise à jour.',
      aiExplanation: 'Grille mise à jour.',
    });

    res.json({
      updatedSlots: parsed.updatedSlots,
      aiMessage: parsed.aiMessage,
      aiExplanation: parsed.aiExplanation || parsed.aiMessage,
    });
  } catch (err) {
    handleGeminiError(res, err, 'modify-timetable');
  }
});

// 11. Scan Exam Paper (OCR / Transcription & Structuring)
app.post('/api/ai/scan-exam-paper', async (req: Request, res: Response) => {
  const ai = getAiClient(res);
  if (!ai) return;

  try {
    const { images, imageData, textContent, targetSubject, targetClass, examType, schoolName } =
      req.body || {};

    const parts = buildMultimodalParts({
      images,
      imageData,
      textContent,
      promptText: `Transcris et structure fidèlement cette épreuve scolaire pour l'établissement "${schoolName || 'Établissement'}".
Matière cible : ${targetSubject || 'Matière'}
Classe cible : ${targetClass || 'Classe'}
Type d'évaluation : ${examType || 'DEVOIR'}

Règles :
- Transcris mot à mot tout le contenu s'il est fourni (image, PDF ou texte), sans omettre aucun exercice ni formule mathématique.
- Utilise la notation claire pour les maths (ex: √(x+1), fractions (a)/(b), puissances ^2, et éventuellement un <svg> propre uniquement si une figure géométrique est présente sur le document).
- Si l'épreuve est longue (2 pages), insère "[--- PAGE 2 / VERSO ---]" au point de coupure logique.`,
    });

    const response = await ai.models.generateContent({
      model: DEFAULT_MODEL,
      contents: { parts },
      config: {
        systemInstruction:
          "Tu es un expert en numérisation et mise en forme d'épreuves d'examens scolaires francophones.",
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            subjectName: { type: Type.STRING },
            className: { type: Type.STRING },
            duration: { type: Type.STRING },
            coefficient: { type: Type.NUMBER },
            instructions: { type: Type.STRING },
            content: { type: Type.STRING },
          },
          required: ['title', 'subjectName', 'className', 'duration', 'coefficient', 'instructions', 'content'],
        },
      },
    });

    const parsed = safeJsonParse(response.text, {
      title: `${examType || 'DEVOIR'} - ${(targetSubject || 'MATIÈRE').toUpperCase()}`,
      subjectName: targetSubject || 'Matière',
      className: targetClass || 'Classe',
      duration: '02 Heures',
      coefficient: 2,
      instructions: 'Rédiger avec soin et clarté.',
      content: textContent || '',
    });

    res.json(parsed);
  } catch (err) {
    handleGeminiError(res, err, 'scan-exam-paper');
  }
});

// 12. Sync Exam Paper with Scanned Image
app.post('/api/ai/sync-exam-paper', async (req: Request, res: Response) => {
  const ai = getAiClient(res);
  if (!ai) return;

  try {
    const { images, imageData, currentPaper, targetSubject, targetClass } = req.body || {};

    const parts = buildMultimodalParts({
      images,
      imageData,
      promptText: `Compare minutieusement l'épreuve transcrite actuelle avec les images scannées originales et corrige toute coquille, oubli, chiffre ou formule mal lue.
Matière : ${targetSubject || currentPaper?.subjectName || 'Matière'}
Classe : ${targetClass || currentPaper?.className || 'Classe'}
Transcription actuelle (JSON) : ${JSON.stringify(currentPaper || {})}`,
    });

    const response = await ai.models.generateContent({
      model: DEFAULT_MODEL,
      contents: { parts },
      config: {
        systemInstruction:
          "Tu vérifies la conformité mot à mot d'une transcription d'épreuve avec son scan original et indiques le nombre de corrections effectuées (correctionsCount).",
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            subjectName: { type: Type.STRING },
            className: { type: Type.STRING },
            duration: { type: Type.STRING },
            coefficient: { type: Type.NUMBER },
            instructions: { type: Type.STRING },
            content: { type: Type.STRING },
            correctionsCount: { type: Type.NUMBER },
          },
          required: ['title', 'subjectName', 'className', 'duration', 'coefficient', 'instructions', 'content', 'correctionsCount'],
        },
      },
    });

    const parsed = safeJsonParse(response.text, {
      ...(currentPaper || {}),
      correctionsCount: 0,
    });

    res.json({
      ...parsed,
      synchronized: true,
    });
  } catch (err) {
    handleGeminiError(res, err, 'sync-exam-paper');
  }
});

// 13. Modify Exam Paper via Copilot Chat
app.post('/api/ai/modify-exam-paper', async (req: Request, res: Response) => {
  const ai = getAiClient(res);
  if (!ai) return;

  try {
    const { currentPaper, userInstruction, chatHistory = [] } = req.body || {};

    const response = await ai.models.generateContent({
      model: DEFAULT_MODEL,
      contents: `Épreuve actuelle (JSON) : ${JSON.stringify(currentPaper || {})}
Consigne du professeur : "${userInstruction || ''}"
Historique récent : ${JSON.stringify(chatHistory.slice(-6))}`,
      config: {
        systemInstruction:
          "Tu es un copilote pédagogique expert en rédaction d'épreuves scolaires. Applique exactement les modifications demandées par le professeur tout en préservant la structure du sujet (y compris [--- PAGE 2 / VERSO ---] s'il est présent ou demandé).",
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            updatedPaper: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                subjectName: { type: Type.STRING },
                className: { type: Type.STRING },
                duration: { type: Type.STRING },
                coefficient: { type: Type.NUMBER },
                instructions: { type: Type.STRING },
                content: { type: Type.STRING },
              },
              required: ['title', 'subjectName', 'className', 'duration', 'coefficient', 'instructions', 'content'],
            },
            aiMessage: { type: Type.STRING },
          },
          required: ['updatedPaper', 'aiMessage'],
        },
      },
    });

    const parsed = safeJsonParse<{ updatedPaper?: Record<string, unknown>; aiMessage?: string }>(
      response.text,
      {}
    );

    res.json({
      updatedPaper: {
        ...(currentPaper || {}),
        ...(parsed.updatedPaper || {}),
      },
      aiMessage: parsed.aiMessage || "L'épreuve a été mise à jour selon vos consignes.",
    });
  } catch (err) {
    handleGeminiError(res, err, 'modify-exam-paper');
  }
});

// 14. Scan Bulletin Template
app.post('/api/ai/scan-bulletin-template', async (req: Request, res: Response) => {
  const ai = getAiClient(res);
  if (!ai) return;

  try {
    const { imageData } = req.body || {};

    const parts = buildMultimodalParts({
      imageData,
      promptText: `Analyse cette image de modèle de bulletin scolaire et détermine :
- templateName : nom descriptif du modèle
- calculationFormula : une valeur parmi "INTERRO_DEVOIR_COMPO", "PRIMARY_SIMPLE_AVERAGE", "WEIGHTED_COEFFICIENTS"
- headerTitle : titre principal du bulletin
- honorRollThreshold, encouragementThreshold, passingThreshold (seuils sur 20)
- columns : booléens pour les colonnes visibles sur le modèle (showInterroAverage, showInterro1, showInterro2, showDevoirMark, showCompoMark, showCoefficients, showWeightedAverage, showSubjectRank, showTeacherAppreciation).`,
    });

    const response = await ai.models.generateContent({
      model: DEFAULT_MODEL,
      contents: { parts },
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            templateName: { type: Type.STRING },
            calculationFormula: { type: Type.STRING },
            headerTitle: { type: Type.STRING },
            honorRollThreshold: { type: Type.NUMBER },
            encouragementThreshold: { type: Type.NUMBER },
            passingThreshold: { type: Type.NUMBER },
            columns: {
              type: Type.OBJECT,
              properties: {
                showInterroAverage: { type: Type.BOOLEAN },
                showInterro1: { type: Type.BOOLEAN },
                showInterro2: { type: Type.BOOLEAN },
                showDevoirMark: { type: Type.BOOLEAN },
                showCompoMark: { type: Type.BOOLEAN },
                showCoefficients: { type: Type.BOOLEAN },
                showWeightedAverage: { type: Type.BOOLEAN },
                showSubjectRank: { type: Type.BOOLEAN },
                showTeacherAppreciation: { type: Type.BOOLEAN },
              },
            },
          },
          required: ['templateName', 'calculationFormula', 'headerTitle', 'columns'],
        },
      },
    });

    const parsed = safeJsonParse(response.text, {
      templateName: 'Modèle Analysé par Gemini',
      calculationFormula: 'INTERRO_DEVOIR_COMPO',
      headerTitle: "BULLETIN TRIMESTRIEL D'ÉVALUATIONS",
      honorRollThreshold: 14,
      encouragementThreshold: 12,
      passingThreshold: 10,
      columns: {
        showInterroAverage: true,
        showInterro1: true,
        showInterro2: true,
        showDevoirMark: true,
        showCompoMark: true,
        showCoefficients: true,
        showWeightedAverage: true,
        showSubjectRank: true,
        showTeacherAppreciation: true,
      },
    });

    res.json(parsed);
  } catch (err) {
    handleGeminiError(res, err, 'scan-bulletin-template');
  }
});

// 15. Grade Quiz Week Submission (Text or Scanned Copy vs Official Answer Key)
app.post('/api/ai/grade-quiz-week', async (req: Request, res: Response) => {
  const ai = getAiClient(res);
  if (!ai) return;

  try {
    const {
      quizTitle,
      subjectName,
      className,
      exerciseContent,
      officialAnswerKey,
      gradingScale,
      teacherAiInstructions,
      totalPoints = 20,
      submissionType,
      directAnswer,
      scannedFileUrl,
      studentName,
    } = req.body || {};

    const maxPts = Number(totalPoints) || 20;

    const parts = buildMultimodalParts({
      imageData: scannedFileUrl,
      textContent: directAnswer,
      promptText: `Corrige et note la copie de l'élève "${studentName || 'Élève'}" (${className || 'Classe'}) pour le devoir "${quizTitle || 'Quiz Week'}" en ${subjectName || 'Matière'}.
Barème total : ${maxPts} points.
Énoncé des exercices : ${exerciseContent || 'Non fourni'}
Corrigé type officiel : ${officialAnswerKey || 'Non fourni'}
Barème détaillé : ${gradingScale || 'Standard'}
Consignes expresses du professeur : ${teacherAiInstructions || 'Corriger avec pédagogie et valoriser les démarches exactes.'}
Type de soumission : ${submissionType || 'DIRECT'}

Attribue une note juste sur ${maxPts} (aiScore entre 0 et ${maxPts}), rédige un feedback encourageant, des observations précises sur les réponses de l'élève, ses points forts, ses axes d'amélioration et le détail du barème.`,
    });

    const response = await ai.models.generateContent({
      model: DEFAULT_MODEL,
      contents: { parts },
      config: {
        systemInstruction:
          "Tu es un professeur correcteur rigoureux et bienveillant. Compare réellement la copie de l'élève avec le corrigé officiel et les consignes du professeur.",
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            aiScore: { type: Type.NUMBER },
            aiFeedback: { type: Type.STRING },
            aiObservations: { type: Type.STRING },
            aiStrengths: { type: Type.ARRAY, items: { type: Type.STRING } },
            aiAreasForImprovement: { type: Type.ARRAY, items: { type: Type.STRING } },
            aiBreakdown: { type: Type.STRING },
          },
          required: [
            'aiScore',
            'aiFeedback',
            'aiObservations',
            'aiStrengths',
            'aiAreasForImprovement',
            'aiBreakdown',
          ],
        },
      },
    });

    const parsed = safeJsonParse<{
      aiScore?: number;
      aiFeedback?: string;
      aiObservations?: string;
      aiStrengths?: string[];
      aiAreasForImprovement?: string[];
      aiBreakdown?: string;
    }>(response.text, {});

    const clampedScore = Math.min(maxPts, Math.max(0, Number(parsed.aiScore ?? 0)));

    res.json({
      success: true,
      aiScore: clampedScore,
      aiFeedback: parsed.aiFeedback || 'Copie corrigée avec attention.',
      aiObservations: parsed.aiObservations || 'Analyse effectuée par rapport au corrigé type.',
      aiStrengths: Array.isArray(parsed.aiStrengths) ? parsed.aiStrengths : [],
      aiAreasForImprovement: Array.isArray(parsed.aiAreasForImprovement) ? parsed.aiAreasForImprovement : [],
      aiBreakdown: parsed.aiBreakdown || `Score : ${clampedScore} / ${maxPts}`,
      aiEvaluatedAt: new Date().toISOString(),
    });
  } catch (err) {
    handleGeminiError(res, err, 'grade-quiz-week');
  }
});

// 16. Tuition Fee Reminder Generator
app.post('/api/ai/fee-reminder', async (req: Request, res: Response) => {
  const ai = getAiClient(res);
  if (!ai) return;

  try {
    const {
      studentName,
      parentName,
      classLevel,
      trancheName,
      trancheAmountDue,
      amountPaid,
      remainingBalance,
      dueDate,
      channel,
      tone,
      schoolName,
      mobileMoneyNumber,
    } = req.body || {};

    const response = await ai.models.generateContent({
      model: DEFAULT_MODEL,
      contents: `Rédige un message de rappel de frais de scolarité adapté au canal "${channel || 'WHATSAPP'}" et au ton "${tone || 'RAPPEL_COURTOIS'}" :
- École : ${schoolName || "L'établissement"}
- Parent : ${parentName || 'Cher parent'}
- Élève : ${studentName || 'Élève'} (${classLevel || 'Classe'})
- Tranche : ${trancheName || 'Scolarité'}
- Montant exigible : ${trancheAmountDue ?? 0} FCFA
- Déjà versé : ${amountPaid ?? 0} FCFA
- Solde restant : ${remainingBalance ?? 0} FCFA
- Échéance : ${dueDate || 'prochainement'}
- Numéro Mobile Money : ${mobileMoneyNumber || ''}

Si canal = SMS, reste très court (<= 300 caractères). Si WHATSAPP, utilise une mise en forme claire avec *gras*.`,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            message: { type: Type.STRING },
          },
          required: ['message'],
        },
      },
    });

    const parsed = safeJsonParse<{ message?: string }>(response.text, {});
    res.json({
      message: parsed.message || response.text || 'Rappel de scolarité prêt.',
    });
  } catch (err) {
    handleGeminiError(res, err, 'fee-reminder');
  }
});

// 17. Grades & Bulletin WhatsApp Dispatch Assistant
app.post('/api/ai/grades-bulletin-assistant', async (req: Request, res: Response) => {
  const ai = getAiClient(res);
  if (!ai) return;

  try {
    const {
      prompt = '',
      schoolContext = {},
      selectedClassName = 'Toutes les classes',
      timeframe = 'Trimestre en cours',
      students = [],
      grades = [],
      subjects = [],
      baseUrl = '',
    } = req.body || {};

    const subjectNameMap = new Map<string, string>();
    if (Array.isArray(subjects)) {
      for (const sb of subjects) {
        if (sb?.id) subjectNameMap.set(sb.id, sb.name || 'Matière');
      }
    }

    // Pre-compute deterministic averages & grades per student
    const studentSummaries = (Array.isArray(students) ? students : []).map((st: any) => {
      const stGrades = (Array.isArray(grades) ? grades : []).filter((g: any) => g.studentId === st.id);
      const recentGrades = stGrades.slice(0, 6).map((g: any) => ({
        subject: g.subjectName || subjectNameMap.get(g.subjectId) || 'Matière',
        mark: Number(g.mark) || 0,
        maxMark: Number(g.maxMark) || 20,
        type: g.type || g.examType || 'Évaluation',
        date: g.date || '',
      }));

      const avg =
        recentGrades.length > 0
          ? recentGrades.reduce((sum: number, r: any) => sum + (r.mark / (r.maxMark || 20)) * 20, 0) /
            recentGrades.length
          : 0;

      const mention =
        recentGrades.length === 0
          ? 'En attente'
          : avg >= 16
          ? 'Très Bien'
          : avg >= 14
          ? 'Bien'
          : avg >= 12
          ? 'Assez Bien'
          : avg >= 10
          ? 'Passable'
          : 'À encourager';

      return {
        studentId: st.id,
        studentName: `${st.firstName || ''} ${st.lastName || ''}`.trim(),
        registrationNumber: st.registrationNumber || '',
        className: st.className || 'Classe',
        parentName: st.parentName || `Parents de ${st.firstName || ''}`,
        parentPhone: st.parentPhone || '',
        recentGrades,
        average: Number(avg.toFixed(2)),
        mention,
      };
    });

    const response = await ai.models.generateContent({
      model: DEFAULT_MODEL,
      contents: `Contexte école : ${JSON.stringify(schoolContext)}
Classe ciblée : ${selectedClassName}
Période : ${timeframe}
Consigne de la direction : "${prompt}"
Résumés des élèves (${studentSummaries.length}) : ${JSON.stringify(
        studentSummaries.slice(0, 60).map((s) => ({
          studentId: s.studentId,
          studentName: s.studentName,
          average: s.average,
          mention: s.mention,
          gradesCount: s.recentGrades.length,
        }))
      )}

Génère :
- summary : résumé global pour la direction
- periodTitle : titre court pour l'envoi (ex: "Notes du 1er Trimestre")
- globalAdvice : conseil pédagogique général pour les parents
- remarks : tableau { studentId, suggestedRemark } personnalisé selon la moyenne de chaque élève.`,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: { type: Type.STRING },
            periodTitle: { type: Type.STRING },
            globalAdvice: { type: Type.STRING },
            remarks: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  studentId: { type: Type.STRING },
                  suggestedRemark: { type: Type.STRING },
                },
                required: ['studentId', 'suggestedRemark'],
              },
            },
          },
          required: ['summary', 'periodTitle', 'globalAdvice', 'remarks'],
        },
      },
    });

    const parsed = safeJsonParse<{
      summary?: string;
      periodTitle?: string;
      globalAdvice?: string;
      remarks?: Array<{ studentId: string; suggestedRemark: string }>;
    }>(response.text, {});

    const remarksMap = new Map<string, string>();
    for (const r of parsed.remarks || []) {
      if (r.studentId) remarksMap.set(r.studentId, r.suggestedRemark);
    }

    const schoolName = schoolContext.schoolName || 'Établissement Scolaire';
    const trimester = schoolContext.currentTrimester || 1;
    const schoolId = schoolContext.schoolId || 'default-school';
    const publicBase = typeof baseUrl === 'string' ? baseUrl.replace('ais-dev-', 'ais-pre-') : '';

    const dispatches = studentSummaries.map((st) => {
      const digits = (st.parentPhone || '').replace(/[^\d]/g, '');
      const hasValidPhone = digits.length >= 8;
      const remark =
        remarksMap.get(st.studentId) ||
        (st.average >= 12 ? 'Bonne progression générale.' : 'Un soutien régulier est recommandé.');
      const bulletinUrl = publicBase
        ? `${publicBase}/?school_id=${encodeURIComponent(schoolId)}&view=student-portal&student_id=${encodeURIComponent(st.studentId)}&trimester=${trimester}`
        : '';

      const gradesLines =
        st.recentGrades.length > 0
          ? st.recentGrades
              .map((r: any) => `• *${r.subject}* : *${r.mark}/${r.maxMark}* (${r.type}${r.date ? ' du ' + r.date : ''})`)
              .join('\n')
          : `• Aucune note enregistrée pour cette période.`;

      const whatsappMessage = `🏫 *${schoolName.toUpperCase()}*\n📍 *${parsed.periodTitle || 'Notification des Notes Scolaires'}*\n\nBonjour cher(e) *${st.parentName}*,\nVoici le point des évaluations de votre enfant *${st.studentName}* (*${st.className}*) :\n\n${gradesLines}\n\n📊 *Moyenne* : *${st.average.toFixed(2)} / 20* (*${st.mention}*)\n💬 *Observation IA* : _${remark}_\n\n💡 *Conseil* : ${parsed.globalAdvice || 'Continuez à encourager votre enfant.'}${bulletinUrl ? `\n\n🔗 *Bulletin en ligne* : ${bulletinUrl}` : ''}`;

      const smsMessage = `${schoolName}: Notes de ${st.studentName} (${st.className}): Moy ${st.average.toFixed(2)}/20 (${st.mention}). ${remark}`;

      return {
        ...st,
        hasValidPhone,
        whatsappMessage,
        smsMessage,
        suggestedRemark: remark,
      };
    });

    res.json({
      summary: parsed.summary || `Analyse Gemini terminée pour ${dispatches.length} élève(s).`,
      periodTitle: parsed.periodTitle || 'Nouvelles Notes Scolaires',
      dispatches,
    });
  } catch (err) {
    handleGeminiError(res, err, 'grades-bulletin-assistant');
  }
});

// 18. Promoter AI Copilot Remote Network Commands
app.post('/api/ai/promoter-command', async (req: Request, res: Response) => {
  const ai = getAiClient(res);
  if (!ai) return;

  try {
    const { promoterInstruction, schools = [], currentSettings = {}, history = [] } = req.body || {};

    const compactSchools = (Array.isArray(schools) ? schools : []).map((s: any) => ({
      id: s.id,
      officialCode: s.officialCode,
      name: s.name,
      city: s.city,
      isBlocked: !!s.isBlocked,
      isValidatedByPromoter: s.isValidatedByPromoter !== false,
      isPasswordProtected: s.isPasswordProtected !== false,
      dailyAccessPaidUntil: s.dailyAccessPaidUntil,
      createdAt: s.createdAt,
      totalStudentsCount: s.totalStudentsCount || 0,
    }));

    const response = await ai.models.generateContent({
      model: DEFAULT_MODEL,
      contents: `Ordre du Promoteur Général : "${promoterInstruction || ''}"
Date du jour : ${new Date().toISOString().split('T')[0]}
Écoles du réseau : ${JSON.stringify(compactSchools)}
Paramètres globaux : ${JSON.stringify(currentSettings)}
Historique récent : ${JSON.stringify(Array.isArray(history) ? history.slice(-6) : [])}`,
      config: {
        systemInstruction: `Tu es le Commandant IA de supervision réseau pour le Promoteur Général.
Analyse l'ordre du Promoteur et produis :
- aiMessage : compte rendu clair en français
- executiveSummary : résumé exécutif court
- actionsToExecute : tableau d'ordres techniques parmi les actionType valides :
  - BLOCK_SCHOOL (paramsJson: '{"reason":"..."}')
  - UNBLOCK_SCHOOL (paramsJson: '{}')
  - GRANT_VIP_ACCESS (paramsJson: '{"days":30}')
  - EXTEND_TRIAL (paramsJson: '{"days":7}')
  - SET_PASSWORD_PROTECTION (paramsJson: '{"isProtected":true}')
  - SET_CUSTOM_PASSWORD (paramsJson: '{"newPassword":"..."}')
  - BROADCAST_ALERT (paramsJson: '{"alertMessage":"..."}')
  Utilise schoolIds: [] pour cibler toutes les écoles, ou les IDs exacts des écoles concernées.
  Si l'ordre est uniquement un audit/question d'analyse, laisse actionsToExecute vide ([]).
- affectedSchoolsSummary : résumé par école affectée
- suggestedNextCommands : 2 à 3 suggestions pertinentes.`,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            aiMessage: { type: Type.STRING },
            executiveSummary: { type: Type.STRING },
            actionsToExecute: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  actionType: { type: Type.STRING },
                  schoolIds: { type: Type.ARRAY, items: { type: Type.STRING } },
                  paramsJson: { type: Type.STRING },
                },
                required: ['actionType', 'schoolIds', 'paramsJson'],
              },
            },
            affectedSchoolsSummary: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  id: { type: Type.STRING },
                  name: { type: Type.STRING },
                  city: { type: Type.STRING },
                  actionApplied: { type: Type.STRING },
                  detail: { type: Type.STRING },
                },
              },
            },
            suggestedNextCommands: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
          },
          required: ['aiMessage', 'executiveSummary', 'actionsToExecute', 'affectedSchoolsSummary', 'suggestedNextCommands'],
        },
      },
    });

    const parsed = safeJsonParse<{
      aiMessage?: string;
      executiveSummary?: string;
      actionsToExecute?: Array<{ actionType: string; schoolIds: string[]; paramsJson?: string; params?: unknown }>;
      affectedSchoolsSummary?: Array<Record<string, unknown>>;
      suggestedNextCommands?: string[];
    }>(response.text, {
      aiMessage: 'Analyse réseau terminée.',
      executiveSummary: 'Supervision active.',
      actionsToExecute: [],
      affectedSchoolsSummary: [],
      suggestedNextCommands: [],
    });

    const normalizedActions = (parsed.actionsToExecute || []).map((a) => ({
      actionType: a.actionType,
      schoolIds: Array.isArray(a.schoolIds) ? a.schoolIds : [],
      params: a.params ?? safeJsonParse<Record<string, unknown>>(a.paramsJson, {}),
    }));

    res.json({
      aiMessage: parsed.aiMessage || 'Ordre traité avec succès.',
      executiveSummary: parsed.executiveSummary || '',
      actionsToExecute: normalizedActions,
      affectedSchoolsSummary: parsed.affectedSchoolsSummary || [],
      suggestedNextCommands: parsed.suggestedNextCommands || [],
    });
  } catch (err) {
    handleGeminiError(res, err, 'promoter-command');
  }
});

// JSON 404 for unmatched /api/* routes
app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'Endpoint API introuvable.' });
});

async function startServer() {
  const PORT = 3000;

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.use((_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Gestionnaire Scolaire] Serveur full-stack prêt sur http://0.0.0.0:${PORT}`);
  });
}

startServer();
