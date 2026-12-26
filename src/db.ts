export const DB_NAME = 'english-trainer-db';
export const DB_VERSION = 1;

const STORES = ['settings', 'wordProgress', 'sessions', 'attempts', 'activeSession'] as const;
type StoreName = typeof STORES[number];

export interface BackupDocument {
  app: 'English Trainer';
  backupVersion: 1;
  createdAt: string;
  settings: any;
  wordProgress: any[];
  sessions: any[];
  attempts: any[];
  activeSession: any | null;
}

let dbPromise: Promise<IDBDatabase> | null = null;

export function openDatabase(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('Этот браузер не поддерживает IndexedDB. Используйте актуальную версию Chrome, Яндекс Браузера или Edge.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('wordProgress')) db.createObjectStore('wordProgress', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('sessions')) db.createObjectStore('sessions', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('attempts')) db.createObjectStore('attempts', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('activeSession')) db.createObjectStore('activeSession', { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Не удалось открыть локальную базу данных.'));
    request.onblocked = () => reject(new Error('Обновление локальной базы заблокировано другой вкладкой. Закройте лишние вкладки приложения и повторите попытку.'));
  });
  return dbPromise;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Ошибка чтения локальных данных.'));
  });
}

export async function getItem<T>(store: StoreName, key: IDBValidKey): Promise<T | undefined> {
  const db = await openDatabase();
  const tx = db.transaction(store, 'readonly');
  return requestResult(tx.objectStore(store).get(key)) as Promise<T | undefined>;
}

export async function getAll<T>(store: StoreName): Promise<T[]> {
  const db = await openDatabase();
  const tx = db.transaction(store, 'readonly');
  return requestResult(tx.objectStore(store).getAll()) as Promise<T[]>;
}

export async function putItem(store: StoreName, value: any): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).put(value);
  await transactionDone(tx);
}

export async function deleteItem(store: StoreName, key: IDBValidKey): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).delete(key);
  await transactionDone(tx);
}

export async function clearStore(store: StoreName): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).clear();
  await transactionDone(tx);
}

export function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Не удалось сохранить данные.'));
    tx.onabort = () => reject(tx.error || new Error('Сохранение данных отменено.'));
  });
}

export async function persistAnswerBundle(progress: any, attempt: any, session: any, active: any): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(['wordProgress', 'attempts', 'sessions', 'activeSession'], 'readwrite');
  tx.objectStore('wordProgress').put(progress);
  tx.objectStore('attempts').put(attempt);
  tx.objectStore('sessions').put(session);
  tx.objectStore('activeSession').put({ key: 'active', value: active });
  await transactionDone(tx);
}

export async function persistSession(session: any, active: any | null): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(['sessions', 'activeSession'], 'readwrite');
  tx.objectStore('sessions').put(session);
  if (active) tx.objectStore('activeSession').put({ key: 'active', value: active });
  else tx.objectStore('activeSession').delete('active');
  await transactionDone(tx);
}

export async function saveSettings(settings: any): Promise<void> {
  await putItem('settings', { ...settings, key: 'app' });
}

export async function loadSnapshot() {
  const [settings, wordProgress, sessions, attempts, activeRecord] = await Promise.all([
    getItem<any>('settings', 'app'),
    getAll<any>('wordProgress'),
    getAll<any>('sessions'),
    getAll<any>('attempts'),
    getItem<any>('activeSession', 'active'),
  ]);
  return { settings: settings || null, wordProgress, sessions, attempts, activeSession: activeRecord?.value || null };
}

export async function ensureProgress(ids: string[], current: any[]): Promise<any[]> {
  const byId = new Map(current.map((item) => [item.id, item]));
  const db = await openDatabase();
  const tx = db.transaction('wordProgress', 'readwrite');
  const store = tx.objectStore('wordProgress');
  for (const id of ids) {
    if (!byId.has(id)) {
      const item = { id, status: 'new', successStreak: 0, processedSessionIds: [], firstCorrectCount: 0, almostCount: 0, incorrectCount: 0, retryCount: 0, lastAnsweredAt: null, learnedAt: null };
      store.put(item);
      byId.set(id, item);
    }
  }
  await transactionDone(tx);
  return Array.from(byId.values());
}

export async function exportBackup(): Promise<BackupDocument> {
  const snap = await loadSnapshot();
  return {
    app: 'English Trainer', backupVersion: 1, createdAt: new Date().toISOString(),
    settings: snap.settings || { key: 'app', theme: 'light', mode: 'learn', levels: ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'], wordCount: 20 },
    wordProgress: snap.wordProgress,
    sessions: snap.sessions,
    attempts: snap.attempts,
    activeSession: snap.activeSession,
  };
}

export function validateBackup(raw: any): { ok: true; data: BackupDocument } | { ok: false; message: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, message: 'Файл резервной копии должен содержать JSON-объект.' };
  if (raw.app !== 'English Trainer') return { ok: false, message: 'Это резервная копия другого приложения.' };
  if (raw.backupVersion !== 1) return { ok: false, message: `Неподдерживаемая версия резервной копии: ${String(raw.backupVersion)}.` };
  if (!raw.settings || !Array.isArray(raw.wordProgress) || !Array.isArray(raw.sessions) || !Array.isArray(raw.attempts)) {
    return { ok: false, message: 'В резервной копии отсутствуют обязательные разделы данных.' };
  }
  const allowedLevels = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
  if (!['light', 'dark'].includes(raw.settings.theme) || !['learn', 'review'].includes(raw.settings.mode) || !Array.isArray(raw.settings.levels) || raw.settings.levels.some((level: unknown) => !allowedLevels.includes(String(level))) || new Set(raw.settings.levels).size !== raw.settings.levels.length || ![10, 20, 30].includes(raw.settings.wordCount)) {
    return { ok: false, message: 'Настройки в резервной копии имеют неверный формат.' };
  }
  const ids = new Set<string>();
  for (const row of raw.wordProgress) {
    const counters = ['successStreak', 'firstCorrectCount', 'almostCount', 'incorrectCount', 'retryCount'];
    const validCounters = row && counters.every((key) => Number.isInteger(row[key]) && row[key] >= 0) && row.successStreak <= 3;
    if (!row || typeof row.id !== 'string' || ids.has(row.id) || !['new', 'learning', 'learned'].includes(row.status) || !Array.isArray(row.processedSessionIds) || row.processedSessionIds.some((value: unknown) => typeof value !== 'string') || !validCounters) {
      return { ok: false, message: 'Раздел прогресса содержит некорректную или повторяющуюся запись.' };
    }
    ids.add(row.id);
  }
  for (const row of raw.sessions) if (!row || typeof row.id !== 'string' || !['active', 'paused', 'interrupted', 'completed'].includes(row.status)) return { ok: false, message: 'Раздел истории содержит некорректную запись.' };
  for (const row of raw.attempts) if (!row || typeof row.id !== 'string' || typeof row.sessionId !== 'string' || typeof row.wordId !== 'string' || !['main', 'retry'].includes(row.kind) || !['correct', 'almost', 'wrong'].includes(row.result)) return { ok: false, message: 'Раздел попыток содержит некорректную запись.' };
  if (raw.activeSession !== null) {
    const active = raw.activeSession;
    const levelsValid = Array.isArray(active?.levels) && active.levels.length > 0 && active.levels.every((level: unknown) => allowedLevels.includes(String(level))) && new Set(active.levels).size === active.levels.length;
    const stringArray = (value: any) => Array.isArray(value) && value.every((item: unknown) => typeof item === 'string');
    const counters = ['firstCorrect', 'almost', 'wrong', 'retryCount'];
    const statsValid = active?.stats && counters.every((key) => Number.isInteger(active.stats[key]) && active.stats[key] >= 0);
    const retryQueueValid = Array.isArray(active?.retryQueue) && active.retryQueue.every((item: any) => item && typeof item.wordId === 'string' && Number.isInteger(item.dueAfter) && item.dueAfter >= 0);
    const validActive = active && typeof active.id === 'string' && active.id.length > 0
      && ['learn', 'review'].includes(active.mode) && levelsValid
      && [10, 20, 30].includes(active.plannedCount)
      && Array.isArray(active.mainWordIds) && active.mainWordIds.length === active.plannedCount
      && active.mainWordIds.every((id: unknown) => typeof id === 'string')
      && new Set(active.mainWordIds).size === active.mainWordIds.length
      && Number.isInteger(active.mainIndex) && active.mainIndex >= 0 && active.mainIndex <= active.plannedCount
      && ['main', 'retry'].includes(active.currentKind)
      && typeof active.currentWordId === 'string' && typeof active.input === 'string'
      && typeof active.checked === 'boolean' && Number.isInteger(active.answeredQuestions) && active.answeredQuestions >= 0
      && stringArray(active.answeredMainIds) && stringArray(active.retriesScheduled) && stringArray(active.retriesUsed)
      && retryQueueValid && statsValid && Array.isArray(active.errors) && Array.isArray(active.alignment)
      && ['active', 'paused'].includes(active.status);
    if (!validActive) return { ok: false, message: 'Данные незавершённой тренировки имеют неверный формат или содержат несовместимые значения.' };
  }
  return { ok: true, data: raw as BackupDocument };
}

export async function importBackup(data: BackupDocument): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction([...STORES], 'readwrite');
  for (const name of STORES) tx.objectStore(name).clear();
  tx.objectStore('settings').put({ ...data.settings, key: 'app' });
  for (const row of data.wordProgress) tx.objectStore('wordProgress').put(row);
  for (const row of data.sessions) tx.objectStore('sessions').put(row);
  for (const row of data.attempts) tx.objectStore('attempts').put(row);
  if (data.activeSession) tx.objectStore('activeSession').put({ key: 'active', value: data.activeSession });
  await transactionDone(tx);
}
