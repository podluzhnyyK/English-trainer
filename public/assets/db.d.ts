export declare const DB_NAME = "english-trainer-db";
export declare const DB_VERSION = 1;
declare const STORES: readonly ["settings", "wordProgress", "sessions", "attempts", "activeSession"];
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
export declare function openDatabase(): Promise<IDBDatabase>;
export declare function getItem<T>(store: StoreName, key: IDBValidKey): Promise<T | undefined>;
export declare function getAll<T>(store: StoreName): Promise<T[]>;
export declare function putItem(store: StoreName, value: any): Promise<void>;
export declare function deleteItem(store: StoreName, key: IDBValidKey): Promise<void>;
export declare function clearStore(store: StoreName): Promise<void>;
export declare function transactionDone(tx: IDBTransaction): Promise<void>;
export declare function persistAnswerBundle(progress: any, attempt: any, session: any, active: any): Promise<void>;
export declare function persistSession(session: any, active: any | null): Promise<void>;
export declare function saveSettings(settings: any): Promise<void>;
export declare function loadSnapshot(): Promise<{
    settings: any;
    wordProgress: any[];
    sessions: any[];
    attempts: any[];
    activeSession: any;
}>;
export declare function ensureProgress(ids: string[], current: any[]): Promise<any[]>;
export declare function exportBackup(): Promise<BackupDocument>;
export declare function validateBackup(raw: any): {
    ok: true;
    data: BackupDocument;
} | {
    ok: false;
    message: string;
};
export declare function importBackup(data: BackupDocument): Promise<void>;
export {};
