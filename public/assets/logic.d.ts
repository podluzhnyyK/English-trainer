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
export declare function normalizeAnswer(value: string): string;
export declare function validateDictionary(input: unknown): {
    ok: true;
    data: DictionaryDocument;
} | {
    ok: false;
    errors: string[];
};
export declare function diagnoseTypo(answer: string, expected: string): {
    distance: number;
    tokens: AlignmentToken[];
    almost: boolean;
};
export declare function checkAnswer(answer: string, entry: DictionaryEntry, allEntries: DictionaryEntry[]): {
    result: AnswerResult;
    expected: string;
    alignment: AlignmentToken[];
    distance: number;
};
export declare function createProgress(id: string): WordProgress;
export declare function applyFirstAnswer(previous: WordProgress, sessionId: string, mode: Mode, result: AnswerResult, answeredAt: string): WordProgress;
export declare function applyRetryAnswer(previous: WordProgress, result: AnswerResult, answeredAt: string): WordProgress;
export declare function shuffle<T>(items: T[], random?: () => number): T[];
export declare function buildMainQueue(entries: DictionaryEntry[], progress: Map<string, WordProgress>, mode: Mode, levels: Level[], random?: () => number): string[];
export declare function countsByLevel(entries: DictionaryEntry[], progress: Map<string, WordProgress>): {
    level: Level;
    total: number;
    new: number;
    learning: number;
    learned: number;
}[];
