import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  validateDictionary, normalizeAnswer, checkAnswer, diagnoseTypo,
  createProgress, applyFirstAnswer, applyRetryAnswer, buildMainQueue, countsByLevel,
} from '../public/assets/logic.js';
import { validateBackup } from '../public/assets/db.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dictionary = JSON.parse(fs.readFileSync(path.join(root, 'public/data/dictionary.json'), 'utf8'));
const entries = dictionary.entries;
const byWord = (word) => entries.find((item) => item.word === word);

 test('исходный словарь проходит runtime-валидацию и содержит 1000 записей', () => {
  const result = validateDictionary(dictionary);
  assert.equal(result.ok, true);
  assert.equal(result.data.entries.length, 1000);
  assert.equal(result.data.entryCount, 1000);
});

test('валидатор находит несовпадение entryCount и не принимает пустой перевод', () => {
  const bad = structuredClone(dictionary);
  bad.entryCount = 999;
  bad.entries[5].translation = ' ';
  const result = validateDictionary(bad);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.includes('entryCount')));
  assert.ok(result.errors.some((e) => e.includes('translation')));
});

test('нормализация сохраняет значимые дефисы, апострофы и схлопывает пробелы', () => {
  assert.equal(normalizeAnswer('  DON’T   PANIC  '), "don't panic");
  assert.equal(normalizeAnswer('mother-in-law'), 'mother-in-law');
  assert.notEqual(normalizeAnswer('mother-in-law'), normalizeAnswer('mother in law'));
});

test('принимает только word или явные acceptedAnswers', () => {
  const entry = entries.find((e) => e.acceptedAnswers.length > 1);
  assert.ok(entry);
  for (const answer of [entry.word, ...entry.acceptedAnswers]) {
    assert.equal(checkAnswer(answer.toUpperCase(), entry, entries).result, 'correct');
  }
  const notListed = checkAnswer('some unrelated synonym', entry, entries);
  assert.equal(notListed.result, 'wrong');
});

test('совпадение с другим реальным словом словаря не трактуется как опечатка', () => {
  const source = byWord('apple');
  const other = byWord('apply');
  if (source && other) assert.equal(checkAnswer('apply', source, entries).result, 'wrong');
});

test('диагностика распознаёт замену, пропуск, лишний символ и перестановку', () => {
  assert.equal(diagnoseTypo('apxle', 'apple').almost, true);
  const missing = diagnoseTypo('aple', 'apple');
  assert.equal(missing.almost, true);
  assert.ok(missing.tokens.some((t) => t.kind === 'missing'));
  const extra = diagnoseTypo('appple', 'apple');
  assert.equal(extra.almost, true);
  assert.ok(extra.tokens.some((t) => t.kind === 'wrong'));
  const transpose = diagnoseTypo('appel', 'apple');
  assert.equal(transpose.almost, true);
  assert.equal(transpose.distance, 1);
});

test('короткие слова не получают fuzzy-классификацию', () => {
  assert.equal(diagnoseTypo('i', 'a').almost, false);
  assert.equal(diagnoseTypo('at', 'as').almost, false);
});

test('порог опечатки: до 6 символов — 1 операция, длиннее — 2', () => {
  assert.equal(diagnoseTypo('apxle', 'apple').almost, true);
  assert.equal(diagnoseTypo('apxxple', 'apple').almost, false);
  assert.equal(diagnoseTypo('compputer', 'computer').almost, true);
});

test('три точных первых ответа в разных сессиях переводят слово в Выучено', () => {
  let progress = createProgress('W-test');
  progress = applyFirstAnswer(progress, 'session-1', 'learn', 'correct', '2026-12-25T09:00:00.000Z');
  assert.equal(progress.status, 'learning');
  progress = applyFirstAnswer(progress, 'session-2', 'learn', 'correct', '2026-12-26T09:00:00.000Z');
  assert.equal(progress.successStreak, 2);
  progress = applyFirstAnswer(progress, 'session-3', 'learn', 'correct', '2026-12-27T09:00:00.000Z');
  assert.equal(progress.status, 'learned');
  assert.equal(progress.successStreak, 3);
});

test('одна сессия даёт слову не более одного шага прогресса', () => {
  let progress = createProgress('W-test');
  progress = applyFirstAnswer(progress, 'same-session', 'learn', 'correct', '2026-12-25T09:00:00.000Z');
  progress = applyFirstAnswer(progress, 'same-session', 'learn', 'correct', '2026-12-25T09:01:00.000Z');
  assert.equal(progress.successStreak, 1);
  assert.equal(progress.processedSessionIds.length, 1);
});

test('неточный первый ответ сбрасывает серию успешных сессий', () => {
  let progress = createProgress('W-test');
  progress = applyFirstAnswer(progress, 's1', 'learn', 'correct', '2026-12-25T09:00:00.000Z');
  progress = applyFirstAnswer(progress, 's2', 'learn', 'correct', '2026-12-26T09:00:00.000Z');
  progress = applyFirstAnswer(progress, 's3', 'learn', 'almost', '2026-12-27T09:00:00.000Z');
  assert.equal(progress.successStreak, 0);
  assert.equal(progress.status, 'learning');
});

test('дополнительный повтор не увеличивает серию успешных сессий', () => {
  let progress = createProgress('W-test');
  progress = applyFirstAnswer(progress, 's1', 'learn', 'correct', '2026-12-25T09:00:00.000Z');
  const retried = applyRetryAnswer(progress, 'correct', '2026-12-25T09:01:00.000Z');
  assert.equal(retried.successStreak, 1);
  assert.equal(retried.retryCount, 1);
});

test('ошибка в режиме повтора демотирует выученное слово', () => {
  let progress = createProgress('W-test');
  progress = { ...progress, status: 'learned', successStreak: 3, learnedAt: '2026-12-24T12:00:00.000Z' };
  const next = applyFirstAnswer(progress, 'review-1', 'review', 'wrong', '2026-12-25T09:00:00.000Z');
  assert.equal(next.status, 'learning');
  assert.equal(next.successStreak, 0);
  assert.equal(next.learnedAt, null);
});

test('основная очередь ставит Изучается раньше Новых', () => {
  const a = entries.find((e) => e.level === 'A1');
  const b = entries.find((e) => e.level === 'A1' && e.id !== a.id);
  const progress = new Map([[a.id, { ...createProgress(a.id), status: 'new' }], [b.id, { ...createProgress(b.id), status: 'learning' }]]);
  const queue = buildMainQueue([a, b], progress, 'learn', ['A1'], () => 0.5);
  assert.equal(queue[0], b.id);
  assert.equal(queue.length, 2);
});

test('разбивка по уровням включает C2 с нулевыми значениями', () => {
  const progress = new Map(entries.map((e) => [e.id, createProgress(e.id)]));
  const rows = countsByLevel(entries, progress);
  const c2 = rows.find((r) => r.level === 'C2');
  assert.deepEqual(c2, { level: 'C2', total: 0, new: 0, learning: 0, learned: 0 });
});

test('резервная копия валидируется по версии, настройкам и массивам', () => {
  const valid = {
    app: 'English Trainer', backupVersion: 1, createdAt: new Date().toISOString(),
    settings: { key: 'app', theme: 'light', mode: 'learn', levels: ['A1'], wordCount: 20 },
    wordProgress: [], sessions: [], attempts: [], activeSession: null,
  };
  assert.equal(validateBackup(valid).ok, true);
  assert.equal(validateBackup({ ...valid, backupVersion: 9 }).ok, false);
  assert.equal(validateBackup({ ...valid, settings: { ...valid.settings, wordCount: 15 } }).ok, false);
});

test('резервная копия отклоняет неизвестные уровни и некорректные счётчики прогресса', () => {
  const valid = {
    app: 'English Trainer', backupVersion: 1, createdAt: new Date().toISOString(),
    settings: { key: 'app', theme: 'light', mode: 'learn', levels: ['A1', 'B2'], wordCount: 20 },
    wordProgress: [{ id: 'W1', status: 'new', successStreak: 0, processedSessionIds: [], firstCorrectCount: 0, almostCount: 0, incorrectCount: 0, retryCount: 0 }],
    sessions: [], attempts: [], activeSession: null,
  };
  assert.equal(validateBackup(valid).ok, true);
  assert.equal(validateBackup({ ...valid, settings: { ...valid.settings, levels: ['A1', 'Z9'] } }).ok, false);
  assert.equal(validateBackup({ ...valid, wordProgress: [{ ...valid.wordProgress[0], successStreak: -1 }] }).ok, false);
});


test('резервная копия отклоняет повреждённое состояние незавершённой тренировки', () => {
  const valid = {
    app: 'English Trainer', backupVersion: 1, createdAt: new Date().toISOString(),
    settings: { key: 'app', theme: 'light', mode: 'learn', levels: ['A1'], wordCount: 10 },
    wordProgress: [], sessions: [], attempts: [],
    activeSession: {
      id: 'session-1', mode: 'learn', levels: ['A1'], plannedCount: 10,
      mainWordIds: Array.from({ length: 10 }, (_, i) => `W${i}`), mainIndex: 0,
      currentKind: 'main', currentWordId: 'W0', input: 'ap', checked: false,
      answeredQuestions: 0, answeredMainIds: [], retriesScheduled: [], retriesUsed: [],
      retryQueue: [], stats: { firstCorrect: 0, almost: 0, wrong: 0, retryCount: 0 },
      errors: [], alignment: [], status: 'paused',
    },
  };
  assert.equal(validateBackup(valid).ok, true);
  assert.equal(validateBackup({ ...valid, activeSession: { ...valid.activeSession, currentKind: 'unknown' } }).ok, false);
  assert.equal(validateBackup({ ...valid, activeSession: { ...valid.activeSession, mainWordIds: ['W1'] } }).ok, false);
  assert.equal(validateBackup({ ...valid, activeSession: { ...valid.activeSession, retryQueue: [{ wordId: 'W2', dueAfter: -1 }] } }).ok, false);
});
