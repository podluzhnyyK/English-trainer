export type Level = 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2';
export type WordStatus = 'new' | 'learning' | 'learned';
export type AnswerResult = 'correct' | 'almost' | 'wrong';
export type Mode = 'learn' | 'review';

export interface DictionaryEntry {
  id: string;
  word: string;
  pronunciation: string | null;
  translation: string;
  alternatives: string[];
  partOfSpeech: string;
  level: Level;
  example: string;
  exampleTranslation: string;
  acceptedAnswers: string[];
  notes?: string;
  sourceRow?: number;
  sourceColumn?: number;
}

export interface DictionaryDocument {
  schemaVersion: number;
  language: string;
  translationLanguage: string;
  source: unknown;
  entryCount: number;
  levelSummary: Record<string, number>;
  entries: DictionaryEntry[];
}

export interface WordProgress {
  id: string;
  status: WordStatus;
  successStreak: number;
  processedSessionIds: string[];
  firstCorrectCount: number;
  almostCount: number;
  incorrectCount: number;
  retryCount: number;
  lastAnsweredAt: string | null;
  learnedAt: string | null;
}

export interface AlignmentToken {
  char: string;
  kind: 'normal' | 'wrong' | 'missing';
}

const LEVELS: Level[] = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];

export function normalizeAnswer(value: string): string {
  return value
    .normalize('NFC')
    .trim()
    .toLocaleLowerCase('en-US')
    .replace(/[‘’ʼ`]/g, "'")
    .replace(/\s+/g, ' ');
}

export function validateDictionary(input: unknown): { ok: true; data: DictionaryDocument } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: ['Корень JSON должен быть объектом.'] };
  }
  const d = input as Record<string, unknown>;
  for (const key of ['schemaVersion', 'language', 'translationLanguage', 'source', 'entryCount', 'levelSummary', 'entries']) {
    if (!(key in d)) errors.push(`Отсутствует обязательное поле корневого объекта: ${key}.`);
  }
  if (!Number.isInteger(d.schemaVersion) || Number(d.schemaVersion) < 1) errors.push('Поле schemaVersion должно быть положительным целым числом.');
  if (typeof d.language !== 'string' || !d.language.trim()) errors.push('Поле language должно быть непустой строкой.');
  if (typeof d.translationLanguage !== 'string' || !d.translationLanguage.trim()) errors.push('Поле translationLanguage должно быть непустой строкой.');
  if (!Number.isInteger(d.entryCount) || Number(d.entryCount) < 0) errors.push('Поле entryCount должно быть неотрицательным целым числом.');
  if (!d.levelSummary || typeof d.levelSummary !== 'object' || Array.isArray(d.levelSummary)) errors.push('Поле levelSummary должно быть объектом.');
  if (!Array.isArray(d.entries)) errors.push('Поле entries должно быть массивом.');
  if (errors.length || !Array.isArray(d.entries)) return { ok: false, errors };

  if (d.entryCount !== d.entries.length) errors.push(`entryCount=${String(d.entryCount)}, но в entries найдено ${d.entries.length} записей.`);
  const ids = new Set<string>();
  const words = new Set<string>();
  d.entries.forEach((raw, index) => {
    const row = index + 1;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      errors.push(`Запись №${row}: ожидается объект.`);
      return;
    }
    const e = raw as Record<string, unknown>;
    const id = typeof e.id === 'string' ? e.id : `№${row}`;
    const requiredStrings = ['id', 'word', 'translation', 'partOfSpeech', 'example', 'exampleTranslation'];
    requiredStrings.forEach((field) => {
      if (typeof e[field] !== 'string' || !(e[field] as string).trim()) errors.push(`Запись ${id}: поле ${field} должно быть непустой строкой.`);
    });
    if (e.pronunciation !== null && typeof e.pronunciation !== 'string') errors.push(`Запись ${id}: поле pronunciation должно быть строкой или null.`);
    if (!Array.isArray(e.acceptedAnswers) || !e.acceptedAnswers.length || e.acceptedAnswers.some((v) => typeof v !== 'string' || !v.trim())) {
      errors.push(`Запись ${id}: поле acceptedAnswers должно быть непустым массивом строк.`);
    }
    if (!Array.isArray(e.alternatives) || e.alternatives.some((v) => typeof v !== 'string')) errors.push(`Запись ${id}: поле alternatives должно быть массивом строк.`);
    if (!LEVELS.includes(e.level as Level)) errors.push(`Запись ${id}: недопустимый уровень ${String(e.level)}.`);
    if (typeof e.id === 'string') {
      if (ids.has(e.id)) errors.push(`Запись ${id}: повторяется id.`);
      ids.add(e.id);
    }
    if (typeof e.word === 'string') {
      const key = normalizeAnswer(e.word);
      if (words.has(key)) errors.push(`Запись ${id}: повторяется английское слово ${e.word}.`);
      words.add(key);
    }
  });
  return errors.length ? { ok: false, errors } : { ok: true, data: input as DictionaryDocument };
}

function osaDistance(a: string, b: string): { distance: number; tokens: AlignmentToken[] } {
  const n = a.length;
  const m = b.length;
  const d: number[][] = Array.from({ length: n + 1 }, () => Array(m + 1).fill(0));
  for (let i = 0; i <= n; i++) d[i][0] = i;
  for (let j = 0; j <= m; j++) d[0][j] = j;
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(
        d[i - 1][j] + 1,
        d[i][j - 1] + 1,
        d[i - 1][j - 1] + cost,
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  const reversed: AlignmentToken[] = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && a[i - 1] === b[j - 1] && d[i][j] === d[i - 1][j - 1]) {
      reversed.push({ char: b[j - 1], kind: 'normal' }); i--; j--; continue;
    }
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1] && d[i][j] === d[i - 2][j - 2] + 1) {
      reversed.push({ char: b[j - 1], kind: 'wrong' }, { char: b[j - 2], kind: 'wrong' }); i -= 2; j -= 2; continue;
    }
    if (i > 0 && j > 0 && d[i][j] === d[i - 1][j - 1] + 1) {
      reversed.push({ char: b[j - 1], kind: 'wrong' }); i--; j--; continue;
    }
    if (i > 0 && d[i][j] === d[i - 1][j] + 1) {
      reversed.push({ char: a[i - 1], kind: 'missing' }); i--; continue;
    }
    if (j > 0) {
      reversed.push({ char: b[j - 1], kind: 'wrong' }); j--; continue;
    }
  }
  return { distance: d[n][m], tokens: reversed.reverse() };
}

export function diagnoseTypo(answer: string, expected: string): { distance: number; tokens: AlignmentToken[]; almost: boolean } {
  const a = normalizeAnswer(expected);
  const b = normalizeAnswer(answer);
  const result = osaDistance(a, b);
  const threshold = a.length <= 2 ? 0 : a.length <= 6 ? 1 : 2;
  return { ...result, almost: result.distance > 0 && result.distance <= threshold };
}

export function checkAnswer(
  answer: string,
  entry: DictionaryEntry,
  allEntries: DictionaryEntry[],
): { result: AnswerResult; expected: string; alignment: AlignmentToken[]; distance: number } {
  const normalized = normalizeAnswer(answer);
  const accepted = [entry.word, ...(entry.acceptedAnswers || [])].map(normalizeAnswer);
  if (accepted.includes(normalized)) return { result: 'correct', expected: entry.word, alignment: [...normalized].map((char) => ({ char, kind: 'normal' })), distance: 0 };

  // A different valid dictionary word is a semantic/selection error, not a typo.
  const knownWord = allEntries.some((item) => item.id !== entry.id && normalizeAnswer(item.word) === normalized);
  if (!knownWord) {
    const diagnosis = diagnoseTypo(answer, entry.word);
    if (diagnosis.almost) return { result: 'almost', expected: entry.word, alignment: diagnosis.tokens, distance: diagnosis.distance };
    return { result: 'wrong', expected: entry.word, alignment: diagnosis.tokens, distance: diagnosis.distance };
  }
  const diagnosis = diagnoseTypo(answer, entry.word);
  return { result: 'wrong', expected: entry.word, alignment: diagnosis.tokens, distance: diagnosis.distance };
}

export function createProgress(id: string): WordProgress {
  return { id, status: 'new', successStreak: 0, processedSessionIds: [], firstCorrectCount: 0, almostCount: 0, incorrectCount: 0, retryCount: 0, lastAnsweredAt: null, learnedAt: null };
}

export function applyFirstAnswer(
  previous: WordProgress,
  sessionId: string,
  mode: Mode,
  result: AnswerResult,
  answeredAt: string,
): WordProgress {
  const next: WordProgress = { ...previous, processedSessionIds: [...previous.processedSessionIds], lastAnsweredAt: answeredAt };
  const isFirstInSession = !next.processedSessionIds.includes(sessionId);
  if (result === 'correct') next.firstCorrectCount += 1;
  else if (result === 'almost') next.almostCount += 1;
  else next.incorrectCount += 1;

  if (mode === 'review') {
    if (result !== 'correct') {
      next.status = 'learning';
      next.successStreak = 0;
      next.learnedAt = null;
    }
  } else {
    if (next.status === 'new') next.status = 'learning';
    if (isFirstInSession) {
      next.processedSessionIds.push(sessionId);
      if (result === 'correct') {
        next.successStreak += 1;
        if (next.successStreak >= 3) {
          next.status = 'learned';
          next.learnedAt = answeredAt;
        }
      } else {
        next.successStreak = 0;
        next.learnedAt = null;
      }
    }
  }
  return next;
}

export function applyRetryAnswer(previous: WordProgress, result: AnswerResult, answeredAt: string): WordProgress {
  const next: WordProgress = { ...previous, lastAnsweredAt: answeredAt, retryCount: previous.retryCount + 1 };
  if (result === 'almost') next.almostCount += 1;
  if (result === 'wrong') next.incorrectCount += 1;
  // Additional repeats never increase the learned streak.
  return next;
}

export function shuffle<T>(items: T[], random: () => number = Math.random): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function buildMainQueue(entries: DictionaryEntry[], progress: Map<string, WordProgress>, mode: Mode, levels: Level[], random: () => number = Math.random): string[] {
  const eligible = entries.filter((e) => levels.includes(e.level) && (mode === 'learn'
    ? ['new', 'learning'].includes(progress.get(e.id)?.status || 'new')
    : (progress.get(e.id)?.status || 'new') === 'learned'));
  if (mode === 'review') return shuffle(eligible).map((e) => e.id);
  const learning = shuffle(eligible.filter((e) => (progress.get(e.id)?.status || 'new') === 'learning'));
  const fresh = shuffle(eligible.filter((e) => (progress.get(e.id)?.status || 'new') === 'new'));
  return [...learning, ...fresh].map((e) => e.id);
}

export function countsByLevel(entries: DictionaryEntry[], progress: Map<string, WordProgress>) {
  return LEVELS.map((level) => {
    const rows = entries.filter((e) => e.level === level);
    return {
      level,
      total: rows.length,
      new: rows.filter((e) => (progress.get(e.id)?.status || 'new') === 'new').length,
      learning: rows.filter((e) => (progress.get(e.id)?.status || 'new') === 'learning').length,
      learned: rows.filter((e) => (progress.get(e.id)?.status || 'new') === 'learned').length,
    };
  });
}
