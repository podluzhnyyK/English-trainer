import { validateDictionary, normalizeAnswer, checkAnswer, createProgress, applyFirstAnswer, applyRetryAnswer, buildMainQueue, countsByLevel } from './logic.js';
import { openDatabase, saveSettings, loadSnapshot, ensureProgress, persistAnswerBundle, persistSession, exportBackup, validateBackup, importBackup } from './db.js';
const h = React.createElement;
const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
const DEFAULT_SETTINGS = { theme: 'light', mode: 'learn', levels: [...LEVELS], wordCount: 20 };
function uid() {
    return (window.crypto && 'randomUUID' in window.crypto) ? window.crypto.randomUUID() : `s-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
function nowIso() { return new Date().toISOString(); }
function formatDate(value) {
    if (!value)
        return '—';
    return new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(value));
}
function statusLabel(status) { return status === 'learned' ? 'Выучено' : status === 'learning' ? 'Изучается' : 'Новое'; }
function modeLabel(mode) { return mode === 'review' ? 'Повтор изученного' : 'Изучение'; }
function resultLabel(result) { return result === 'correct' ? 'Правильно' : result === 'almost' ? 'Почти правильно' : 'Неправильно'; }
function escapeText(v) { return String(v ?? ''); }
function makeMap(rows) { return Object.fromEntries(rows.map((row) => [row.id, row])); }
function downloadJson(name, value) {
    const blob = new Blob([JSON.stringify(value, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
}
class App extends React.Component {
    constructor() {
        super(...arguments);
        this.state = {
            loading: true, bootError: '', entries: [], settings: DEFAULT_SETTINGS, progress: {}, archivedProgressCount: 0,
            sessions: [], attempts: [], active: null, page: 'learn', resumePrompt: false,
            query: '', levelFilter: 'all', statusFilter: 'all', expanded: {}, selectedHistory: null,
            notice: '', noticeType: 'info', importInputKey: 0,
        };
        this.textSaveTimer = null;
        this.noticeTimer = null;
        this.inputRef = null;
        this.answerInFlight = false;
        this.nextInFlight = false;
        this.startInFlight = false;
        this.onBeforeUnload = () => {
            if (this.state.active && this.state.active.status !== 'completed' && this.state.active.status !== 'interrupted') {
                persistSession({ ...this.sessionRecord(this.state.active), status: 'active' }, { ...this.state.active, status: 'active' }).catch(() => { });
            }
        };
    }
    componentDidMount() {
        this.loadApp();
        window.addEventListener('beforeunload', this.onBeforeUnload);
    }
    componentWillUnmount() {
        window.removeEventListener('beforeunload', this.onBeforeUnload);
        if (this.textSaveTimer)
            clearTimeout(this.textSaveTimer);
        if (this.noticeTimer)
            clearTimeout(this.noticeTimer);
    }
    async loadApp() {
        try {
            await openDatabase();
            const response = await fetch('/data/dictionary.json', { cache: 'no-store' });
            if (!response.ok)
                throw new Error(`Не удалось загрузить dictionary.json (HTTP ${response.status}). Проверьте наличие файла public/data/dictionary.json.`);
            let raw;
            try {
                raw = await response.json();
            }
            catch {
                throw new Error('Файл dictionary.json содержит некорректный JSON. Исправьте его вручную и перезагрузите приложение.');
            }
            const validation = validateDictionary(raw);
            if (!validation.ok)
                throw new Error(`Словарь не прошёл проверку:\n${validation.errors.slice(0, 12).join('\n')}${validation.errors.length > 12 ? `\n…и ещё ${validation.errors.length - 12} ошибок.` : ''}`);
            const snapshot = await loadSnapshot();
            const progressRows = await ensureProgress(validation.data.entries.map((e) => e.id), snapshot.wordProgress);
            const currentIds = new Set(validation.data.entries.map((e) => e.id));
            const archivedProgressCount = progressRows.filter((item) => !currentIds.has(item.id)).length;
            const settings = { ...DEFAULT_SETTINGS, ...(snapshot.settings || {}) };
            if (!snapshot.settings)
                await saveSettings(settings);
            const active = snapshot.activeSession ? { ...snapshot.activeSession, status: 'paused' } : null;
            if (active) {
                const session = { ...this.sessionRecord(active), status: 'paused' };
                await persistSession(session, active);
            }
            this.setState({
                loading: false, entries: validation.data.entries, settings, progress: makeMap(progressRows), archivedProgressCount,
                sessions: snapshot.sessions.sort((a, b) => (b.startedAt || '').localeCompare(a.startedAt || '')),
                attempts: snapshot.attempts, active, resumePrompt: !!active,
            }, () => this.applyTheme());
        }
        catch (error) {
            this.setState({ loading: false, bootError: error?.message || 'Не удалось инициализировать приложение.' });
        }
    }
    applyTheme() {
        document.documentElement.dataset.theme = this.state.settings.theme || 'light';
    }
    notify(message, type = 'info') {
        if (this.noticeTimer)
            clearTimeout(this.noticeTimer);
        this.setState({ notice: message, noticeType: type });
        this.noticeTimer = setTimeout(() => this.setState({ notice: '' }), 3600);
    }
    entryById(id) { return this.state.entries.find((e) => e.id === id); }
    progressFor(id) { return this.state.progress[id] || createProgress(id); }
    availableCount(mode = this.state.settings.mode, levels = this.state.settings.levels) {
        return this.state.entries.filter((entry) => levels.includes(entry.level) && (mode === 'learn'
            ? ['new', 'learning'].includes(this.progressFor(entry.id).status)
            : this.progressFor(entry.id).status === 'learned')).length;
    }
    async updateSettings(patch) {
        const next = { ...this.state.settings, ...patch };
        this.setState({ settings: next }, () => this.applyTheme());
        try {
            await saveSettings(next);
        }
        catch (e) {
            this.notify(e.message || 'Не удалось сохранить настройки.', 'error');
        }
    }
    toggleLevel(level) {
        const current = this.state.settings.levels;
        const levels = current.includes(level) ? current.filter((v) => v !== level) : [...current, level];
        this.updateSettings({ levels: LEVELS.filter((v) => levels.includes(v)) });
    }
    async startTraining() {
        if (this.startInFlight)
            return;
        if (this.state.active && this.state.active.status === 'paused') {
            this.notify('Сначала продолжите или завершите приостановленную тренировку.', 'error');
            return;
        }
        this.startInFlight = true;
        const { mode, levels, wordCount } = this.state.settings;
        const progressMap = new Map(Object.entries(this.state.progress));
        const queue = buildMainQueue(this.state.entries, progressMap, mode, levels);
        if (queue.length < wordCount) {
            this.startInFlight = false;
            this.notify(`Доступно только ${queue.length} слов. Измените уровни, режим или количество.`, 'error');
            return;
        }
        const mainWordIds = queue.slice(0, wordCount);
        const id = uid();
        const startedAt = nowIso();
        const active = {
            id, startedAt, mode, levels: [...levels], plannedCount: wordCount, mainWordIds,
            mainIndex: 0, currentKind: 'main', currentWordId: mainWordIds[0], input: '', checked: false,
            answerResult: null, expected: '', alignment: [], inputError: '', retryQueue: [], retriesScheduled: [],
            retriesUsed: [], answeredMainIds: [], answeredQuestions: 0,
            stats: { firstCorrect: 0, almost: 0, wrong: 0, retryCount: 0 }, errors: [], status: 'active',
        };
        try {
            const session = this.sessionRecord(active);
            await persistSession(session, active);
            this.setState({ active, page: 'training', resumePrompt: false }, () => {
                this.focusInput();
            });
        }
        catch (e) {
            this.notify(e.message || 'Не удалось начать тренировку.', 'error');
        }
        finally {
            this.startInFlight = false;
        }
    }
    sessionRecord(active) {
        return {
            id: active.id, startedAt: active.startedAt, endedAt: active.endedAt || null,
            mode: active.mode, levels: active.levels, plannedCount: active.plannedCount,
            actualMainCount: active.answeredMainIds?.length || 0, answeredQuestions: active.answeredQuestions || 0,
            stats: active.stats || { firstCorrect: 0, almost: 0, wrong: 0, retryCount: 0 },
            errors: active.errors || [], status: active.status || 'active',
        };
    }
    focusInput() { setTimeout(() => { if (this.inputRef && !this.state.active?.checked)
        this.inputRef.focus(); }, 60); }
    setTrainingInput(value) {
        const active = { ...this.state.active, input: value, inputError: '' };
        this.setState({ active });
        if (this.textSaveTimer)
            clearTimeout(this.textSaveTimer);
        this.textSaveTimer = setTimeout(() => {
            if (this.state.active?.id === active.id)
                persistSession(this.sessionRecord(this.state.active), this.state.active).catch(() => { });
        }, 240);
    }
    async submitAnswer() {
        const active = this.state.active;
        if (!active || active.checked || this.answerInFlight)
            return;
        const answer = active.input;
        if (!normalizeAnswer(answer)) {
            this.setState({ active: { ...active, inputError: 'Введите ответ перед проверкой.' } });
            this.focusInput();
            return;
        }
        this.answerInFlight = true;
        const entry = this.entryById(active.currentWordId);
        if (!entry) {
            this.answerInFlight = false;
            this.notify('Текущего слова нет в словаре. Тренировка приостановлена.', 'error');
            return;
        }
        const verdict = checkAnswer(answer, entry, this.state.entries);
        const at = nowIso();
        const oldProgress = this.progressFor(entry.id);
        const isMain = active.currentKind === 'main';
        const nextProgress = isMain
            ? applyFirstAnswer(oldProgress, active.id, active.mode, verdict.result, at)
            : applyRetryAnswer(oldProgress, verdict.result, at);
        let nextActive = { ...active, checked: true, answerResult: verdict.result, expected: verdict.expected, alignment: verdict.alignment, inputError: '', answeredQuestions: active.answeredQuestions + 1 };
        if (isMain) {
            const stats = { ...active.stats };
            if (verdict.result === 'correct')
                stats.firstCorrect += 1;
            else if (verdict.result === 'almost')
                stats.almost += 1;
            else
                stats.wrong += 1;
            const answeredMainIds = active.answeredMainIds.includes(entry.id) ? active.answeredMainIds : [...active.answeredMainIds, entry.id];
            nextActive.answeredMainIds = answeredMainIds;
            nextActive.stats = stats;
            if (verdict.result !== 'correct') {
                nextActive.errors = [...active.errors, { wordId: entry.id, word: entry.word, answer, expected: entry.word, result: verdict.result, kind: 'main' }];
                if (active.mode === 'learn' && !active.retriesScheduled.includes(entry.id)) {
                    const delay = 3 + Math.floor(Math.random() * 3);
                    nextActive.retryQueue = [...active.retryQueue, { wordId: entry.id, dueAfter: answeredMainIds.length + delay }];
                    nextActive.retriesScheduled = [...active.retriesScheduled, entry.id];
                }
            }
        }
        else {
            nextActive.stats = { ...active.stats, retryCount: active.stats.retryCount + 1 };
            if (verdict.result !== 'correct')
                nextActive.errors = [...active.errors, { wordId: entry.id, word: entry.word, answer, expected: entry.word, result: verdict.result, kind: 'retry' }];
        }
        const attempt = {
            id: uid(), sessionId: active.id, wordId: entry.id, kind: active.currentKind,
            result: verdict.result, answer, expected: entry.word, at, isFirst: isMain,
            becameLearned: oldProgress.status !== 'learned' && nextProgress.status === 'learned',
        };
        try {
            const session = this.sessionRecord(nextActive);
            await persistAnswerBundle(nextProgress, attempt, session, nextActive);
            this.setState((prev) => ({
                progress: { ...prev.progress, [entry.id]: nextProgress },
                attempts: [...prev.attempts, attempt], sessions: [session, ...prev.sessions.filter((s) => s.id !== session.id)], active: nextActive,
            }), () => { if (this.inputRef)
                this.inputRef.focus(); });
        }
        catch (e) {
            this.notify(e.message || 'Не удалось сохранить ответ.', 'error');
        }
        finally {
            this.answerInFlight = false;
        }
    }
    async nextQuestion() {
        const active = this.state.active;
        if (!active || !active.checked || this.nextInFlight)
            return;
        this.nextInFlight = true;
        let mainIndex = active.mainIndex + (active.currentKind === 'main' ? 1 : 0);
        const retryQueue = [...active.retryQueue];
        let retryIndex = retryQueue.findIndex((item) => item.dueAfter <= active.answeredMainIds.length);
        if (retryIndex < 0 && mainIndex >= active.plannedCount && retryQueue.length)
            retryIndex = 0;
        let currentKind = null;
        let currentWordId = null;
        let retriesUsed = [...active.retriesUsed];
        if (retryIndex >= 0) {
            const [retry] = retryQueue.splice(retryIndex, 1);
            currentKind = 'retry';
            currentWordId = retry.wordId;
            retriesUsed.push(retry.wordId);
        }
        else if (mainIndex < active.plannedCount) {
            currentKind = 'main';
            currentWordId = active.mainWordIds[mainIndex];
        }
        if (!currentWordId) {
            await this.completeTraining({ ...active, mainIndex, retryQueue, retriesUsed });
            this.nextInFlight = false;
            return;
        }
        const nextActive = {
            ...active, mainIndex, retryQueue, retriesUsed, currentKind, currentWordId,
            input: '', checked: false, answerResult: null, expected: '', alignment: [], inputError: '', status: 'active',
        };
        try {
            await persistSession(this.sessionRecord(nextActive), nextActive);
            this.setState({ active: nextActive }, this.focusInput);
        }
        catch (e) {
            this.notify(e.message || 'Не удалось перейти к следующему слову.', 'error');
        }
        finally {
            this.nextInFlight = false;
        }
    }
    async completeTraining(active) {
        const finished = { ...active, status: 'completed', endedAt: nowIso(), currentKind: null, currentWordId: null };
        const session = this.sessionRecord(finished);
        try {
            await persistSession(session, null);
            this.setState((prev) => ({ active: finished, page: 'result', resumePrompt: false, sessions: [session, ...prev.sessions.filter((s) => s.id !== session.id)] }));
        }
        catch (e) {
            this.notify(e.message || 'Не удалось сохранить результат тренировки.', 'error');
        }
    }
    async pauseTraining() {
        const active = this.state.active;
        if (!active)
            return;
        const paused = { ...active, status: 'paused' };
        try {
            await persistSession({ ...this.sessionRecord(paused), status: 'paused' }, paused);
            this.setState({ active: paused, page: 'learn', resumePrompt: false });
            this.notify('Тренировка сохранена. Её можно продолжить с того же места.', 'success');
        }
        catch (e) {
            this.notify(e.message || 'Не удалось сохранить тренировку.', 'error');
        }
    }
    async resumeTraining() {
        const active = this.state.active;
        if (!active)
            return;
        const resumed = { ...active, status: 'active' };
        try {
            await persistSession({ ...this.sessionRecord(resumed), status: 'active' }, resumed);
            this.setState({ active: resumed, page: 'training', resumePrompt: false }, this.focusInput);
        }
        catch (e) {
            this.notify(e.message || 'Не удалось восстановить тренировку.', 'error');
        }
    }
    async interruptTraining() {
        const active = this.state.active;
        if (!active) {
            this.setState({ resumePrompt: false });
            return;
        }
        const interrupted = { ...active, status: 'interrupted', endedAt: nowIso() };
        const session = this.sessionRecord(interrupted);
        try {
            await persistSession(session, null);
            this.setState((prev) => ({ active: null, page: 'learn', resumePrompt: false, sessions: [session, ...prev.sessions.filter((s) => s.id !== session.id)] }));
            this.notify('Тренировка отмечена как прерванная. Ответы и прогресс сохранены.', 'success');
        }
        catch (e) {
            this.notify(e.message || 'Не удалось завершить тренировку.', 'error');
        }
    }
    changePage(page) {
        if (this.state.active?.status === 'active' && this.state.page === 'training' && page !== 'training') {
            this.notify('Сначала приостановите тренировку, чтобы не потерять текущий вопрос.', 'info');
            return;
        }
        this.setState({ page, selectedHistory: null });
    }
    renderHeader() {
        const { page, settings, active } = this.state;
        return h('header', { className: 'topbar' }, h('div', { className: 'brand' }, h('div', { className: 'brand-mark' }, 'ET'), h('div', null, h('div', { className: 'brand-name' }, 'English Trainer'), h('div', { className: 'brand-caption' }, 'Личный словарный тренажёр'))), h('nav', { className: 'main-nav', 'aria-label': 'Основная навигация' }, [['learn', 'Обучение'], ['dictionary', 'Мой словарь'], ['stats', 'Статистика']].map(([key, label]) => h('button', { key, className: `nav-link ${page === key || (key === 'learn' && ['training', 'result'].includes(page)) ? 'active' : ''}`, onClick: () => this.changePage(key), disabled: page === 'training' }, label))), h('div', { className: 'top-actions' }, active && active.status === 'paused' ? h('span', { className: 'paused-indicator' }, 'Есть пауза') : null, h('button', { className: 'icon-button theme-toggle', onClick: () => this.updateSettings({ theme: settings.theme === 'light' ? 'dark' : 'light' }), title: settings.theme === 'light' ? 'Включить тёмную тему' : 'Включить светлую тему', 'aria-label': 'Переключить тему' }, settings.theme === 'light' ? '☾' : '☼')));
    }
    renderLoading() { return h('div', { className: 'screen-center' }, h('div', { className: 'loader' }), h('p', null, 'Загружаем словарь и локальные данные…')); }
    renderError() {
        return h('main', { className: 'boot-error wrap' }, h('div', { className: 'error-symbol' }, '!'), h('p', { className: 'eyebrow' }, 'НЕ УДАЛОСЬ ЗАПУСТИТЬ ПРИЛОЖЕНИЕ'), h('h1', null, 'Нужно проверить данные'), h('pre', { className: 'error-details' }, this.state.bootError), h('p', { className: 'muted' }, 'Словарь не был заменён пустой или демонстрационной базой. Исправьте источник ошибки и обновите страницу.'), h('button', { className: 'button primary', onClick: () => location.reload() }, 'Повторить загрузку'));
    }
    renderLearn() {
        const settings = this.state.settings;
        const available = this.availableCount();
        const availableByLevel = LEVELS.map((level) => ({ level, count: this.state.entries.filter((e) => e.level === level && settings.levels.includes(level) && (settings.mode === 'learn' ? ['new', 'learning'].includes(this.progressFor(e.id).status) : this.progressFor(e.id).status === 'learned')).length }));
        return h('main', { className: 'page wrap' }, h('section', { className: 'welcome-row' }, h('div', null, h('p', { className: 'eyebrow' }, 'ПРАКТИКА АНГЛИЙСКОЙ ЛЕКСИКИ'), h('h1', null, 'Слова запоминаются\nчерез практику.'), h('p', { className: 'lead' }, 'Вспоминайте английское слово по русской подсказке. Тренажёр отслеживает точность и постепенно переводит знакомые слова в выученные.')), h('div', { className: 'dictionary-total' }, h('span', { className: 'total-number' }, this.state.entries.length.toLocaleString('ru-RU')), h('span', null, 'слов в словаре'), h('div', { className: 'level-mini' }, ['A1', 'A2', 'B1', 'B2', 'C1'].map((level) => h('span', { key: level }, level))))), this.state.active && this.state.active.status === 'paused' ? h('section', { className: 'resume-card' }, h('div', { className: 'resume-icon' }, 'Ⅱ'), h('div', { className: 'resume-copy' }, h('strong', null, 'Тренировка приостановлена'), h('span', null, `${this.state.active.answeredMainIds.length} из ${this.state.active.plannedCount} основных слов пройдено · ${modeLabel(this.state.active.mode)}`)), h('div', { className: 'resume-actions' }, h('button', { className: 'button primary', onClick: () => this.resumeTraining() }, 'Продолжить'), h('button', { className: 'button ghost', onClick: () => this.interruptTraining() }, 'Завершить'))) : null, h('section', { className: 'panel training-setup' }, h('div', { className: 'panel-heading' }, h('div', null, h('p', { className: 'eyebrow' }, 'НАСТРОЙКИ'), h('h2', null, 'Новая тренировка')), h('span', { className: 'panel-step' }, '01 / 03')), h('div', { className: 'setup-grid' }, h('div', { className: 'setup-section' }, h('label', { className: 'field-label' }, 'Режим'), h('div', { className: 'segmented' }, h('button', { className: settings.mode === 'learn' ? 'selected' : '', onClick: () => this.updateSettings({ mode: 'learn' }) }, 'Изучение'), h('button', { className: settings.mode === 'review' ? 'selected' : '', onClick: () => this.updateSettings({ mode: 'review' }) }, 'Повтор изученного')), h('p', { className: 'field-note' }, settings.mode === 'learn' ? 'Новые слова и слова, которые ещё закрепляются.' : 'Только слова со статусом «Выучено». Ошибка вернёт слово в изучение.')), h('div', { className: 'setup-section' }, h('label', { className: 'field-label' }, 'Количество основных слов'), h('div', { className: 'count-options' }, [10, 20, 30].map((n) => h('button', { key: n, className: `count-option ${settings.wordCount === n ? 'selected' : ''}`, disabled: available < n, onClick: () => this.updateSettings({ wordCount: n }) }, h('strong', null, n), h('span', null, 'слов')))), h('p', { className: 'field-note' }, 'Дополнительные повторы не входят в это количество.'))), h('div', { className: 'setup-section levels-section' }, h('div', { className: 'field-row' }, h('label', { className: 'field-label' }, 'Уровни английского'), h('button', { className: 'text-button', onClick: () => this.updateSettings({ levels: [...LEVELS] }) }, 'Выбрать все')), h('div', { className: 'level-options' }, LEVELS.map((level) => {
            const count = this.state.entries.filter((e) => e.level === level).length;
            const chosen = settings.levels.includes(level);
            return h('button', { key: level, className: `level-chip ${chosen ? 'selected' : ''} ${count === 0 ? 'empty' : ''}`, onClick: () => this.toggleLevel(level), 'aria-pressed': chosen }, h('strong', null, level), h('span', null, `${count} слов`));
        })), h('div', { className: 'setup-footer' }, h('div', { className: 'availability' }, h('span', { className: 'availability-dot' }), h('div', null, h('strong', null, `${available} доступно`), h('span', null, availableByLevel.filter((v) => settings.levels.includes(v.level)).map((v) => `${v.level}: ${v.count}`).join(' · ') || 'Выберите хотя бы один уровень'))), h('button', { className: 'button primary start-button', onClick: () => this.startTraining(), disabled: available < settings.wordCount || !settings.levels.length || this.startInFlight || this.state.active?.status === 'paused' }, 'Начать тренировку', h('span', { className: 'button-arrow' }, '→'))), available < settings.wordCount ? h('p', { className: 'form-warning' }, `Для тренировки на ${settings.wordCount} слов нужно выбрать другие уровни или уменьшить количество. Сейчас доступно: ${available}.`) : null)), h('div', { className: 'tip-row' }, h('div', { className: 'tip-icon' }, '↵'), h('p', null, h('strong', null, 'Управление с клавиатуры'), ' — Enter проверяет ответ, а после проверки переводит к следующему слову.')));
    }
    renderAlignment(tokens) {
        return h('span', { className: 'alignment' }, tokens.map((item, index) => item.kind === 'missing'
            ? h('span', { key: index, className: 'missing-char', title: 'Пропущенная буква' }, item.char)
            : h('span', { key: index, className: item.kind === 'wrong' ? 'wrong-char' : '' }, item.char)));
    }
    renderTraining() {
        const active = this.state.active;
        const entry = active && this.entryById(active.currentWordId);
        if (!active || !entry)
            return h('main', { className: 'page wrap' }, h('p', null, 'Активная тренировка не найдена.'), h('button', { onClick: () => this.setState({ page: 'learn' }) }, 'К обучению'));
        const answered = active.answeredMainIds.length;
        const pct = Math.round((answered / active.plannedCount) * 100);
        return h('main', { className: 'page wrap training-page' }, h('div', { className: 'training-topline' }, h('div', null, h('p', { className: 'eyebrow' }, modeLabel(active.mode).toUpperCase()), h('h1', null, 'Тренировка')), h('button', { className: 'button ghost', onClick: () => this.setState({ confirmPause: true }) }, 'Ⅱ  Пауза')), h('div', { className: 'progress-panel' }, h('div', { className: 'progress-meta' }, h('span', null, `Основная часть · ${answered} из ${active.plannedCount}`), h('strong', null, `${pct}%`)), h('div', { className: 'progress-track' }, h('div', { className: 'progress-value', style: { width: `${pct}%` } })), h('div', { className: 'progress-bottom' }, h('span', null, `Вопрос ${active.answeredQuestions + 1}`), active.currentKind === 'retry' ? h('span', { className: 'retry-tag' }, 'Дополнительный повтор') : h('span', null, `${entry.level} · ${entry.partOfSpeech}`))), h('section', { className: 'exercise-card' }, h('div', { className: 'exercise-top' }, h('span', { className: 'exercise-label' }, active.currentKind === 'retry' ? 'ПОВТОРИТЕ СЛОВО' : 'ВСПОМНИТЕ АНГЛИЙСКОЕ СЛОВО'), h('span', { className: 'level-badge' }, entry.level)), h('div', { className: 'translation-prompt' }, entry.translation), h('p', { className: 'exercise-hint' }, 'Введите английское слово в правильной форме.'), h('div', { className: `answer-input-wrap ${active.checked ? `checked ${active.answerResult}` : ''} ${active.inputError ? 'has-error' : ''}` }, h('input', { ref: (node) => { this.inputRef = node; }, className: 'answer-input', type: 'text', value: active.input, readOnly: active.checked, 'aria-disabled': active.checked, onChange: (e) => this.setTrainingInput(e.target.value), onKeyDown: (e) => { if (e.key === 'Enter') {
                e.preventDefault();
                active.checked ? this.nextQuestion() : this.submitAnswer();
            } }, placeholder: 'Ваш ответ…', autoComplete: 'off', autoCapitalize: 'none', spellCheck: false, 'aria-label': 'Английское слово' }), active.checked ? h('span', { className: `input-result-icon ${active.answerResult}` }, active.answerResult === 'correct' ? '✓' : '×') : h('span', { className: 'input-shortcut' }, 'ENTER')), active.inputError ? h('p', { className: 'input-error' }, active.inputError) : null, !active.checked ? h('button', { className: 'button primary check-button', onClick: () => this.submitAnswer() }, 'Проверить ответ', h('span', { className: 'button-arrow' }, '→')) : h('div', { className: `answer-feedback ${active.answerResult}` }, h('div', { className: 'feedback-heading' }, h('span', { className: 'feedback-icon' }, active.answerResult === 'correct' ? '✓' : '!'), h('strong', null, resultLabel(active.answerResult))), active.answerResult !== 'correct' ? h('div', { className: 'diagnosis-line' }, h('span', { className: 'diagnosis-caption' }, 'Ваш ответ'), this.renderAlignment(active.alignment), h('span', { className: 'diagnosis-arrow' }, '→'), h('strong', { className: 'correct-spelling' }, entry.word)) : h('div', { className: 'correct-note' }, 'Точное совпадение с допустимым вариантом ответа.'), h('div', { className: 'word-details' }, entry.pronunciation ? h('span', { className: 'pronunciation' }, entry.pronunciation) : null, h('span', { className: 'part-of-speech' }, entry.partOfSpeech), h('span', { className: 'answer-translation' }, entry.translation), entry.alternatives?.length ? h('span', { className: 'alternatives' }, entry.alternatives.join(' · ')) : null), entry.example ? h('div', { className: 'example-block' }, h('p', null, entry.example), h('span', null, entry.exampleTranslation)) : null, h('button', { className: 'button primary next-button', onClick: () => this.nextQuestion() }, 'Следующее слово', h('span', { className: 'button-arrow' }, '→')))), h('div', { className: 'keyboard-tip' }, h('span', null, '↵'), ' Enter — ', active.checked ? 'следующее слово' : 'проверить ответ'));
    }
    renderResult() {
        const active = this.state.active;
        if (!active)
            return this.renderLearn();
        const stats = active.stats;
        const mainCount = active.plannedCount;
        const accuracy = mainCount ? Math.round((stats.firstCorrect / mainCount) * 100) : 0;
        const errors = active.errors;
        return h('main', { className: 'page wrap result-page' }, h('div', { className: 'result-head' }, h('div', { className: 'result-icon' }, '✓'), h('p', { className: 'eyebrow' }, 'СЕССИЯ ЗАВЕРШЕНА'), h('h1', null, 'Хорошая работа.'), h('p', { className: 'lead' }, 'Результаты сохранены. Продолжайте практику, чтобы закрепить слова.')), h('section', { className: 'result-summary' }, h('div', { className: 'result-primary-stat' }, h('span', null, 'Точность первых ответов'), h('strong', null, `${accuracy}%`), h('div', { className: 'progress-track' }, h('div', { className: 'progress-value', style: { width: `${accuracy}%` } }))), h('div', { className: 'result-stat-grid' }, [[stats.firstCorrect, 'Правильно'], [stats.almost, 'Почти правильно'], [stats.wrong, 'Неправильно'], [stats.retryCount, 'Доп. повторы']].map(([num, label], i) => h('div', { key: label, className: 'result-stat' }, h('strong', null, num), h('span', null, label))))), h('div', { className: 'result-subline' }, h('span', null, `${mainCount} основных слов`), h('span', null, `${active.answeredQuestions} вопросов всего`), h('span', null, modeLabel(active.mode))), errors.length ? h('section', { className: 'panel mistakes-panel' }, h('div', { className: 'panel-heading' }, h('div', null, h('p', { className: 'eyebrow' }, 'ЧТО ПОВТОРИТЬ'), h('h2', null, 'Слова с ошибками')), h('span', { className: 'muted' }, `${errors.length} слов`)), errors.map((item, i) => h('div', { key: `${item.wordId}-${i}`, className: 'mistake-row' }, h('div', null, h('strong', null, item.word), h('span', null, this.entryById(item.wordId)?.translation || ''), h('small', { className: 'mistake-kind' }, item.kind === 'retry' ? 'Дополнительный повтор' : 'Основной вопрос')), h('div', { className: 'mistake-answer' }, h('span', { className: 'wrong-answer' }, item.answer), h('span', null, '→'), h('strong', null, item.expected), h('small', { className: `status-text ${item.result}` }, resultLabel(item.result)))))) : h('section', { className: 'success-empty' }, h('span', null, '✦'), h('strong', null, 'Все первые ответы точные'), h('p', null, 'В этой тренировке ошибок не было.')), h('div', { className: 'result-actions' }, h('button', { className: 'button secondary', onClick: () => { this.setState({ active: null, page: 'learn' }); } }, 'Вернуться к обучению'), h('button', { className: 'button primary', onClick: () => { this.setState({ active: null, page: 'learn' }, () => this.startTraining()); } }, 'Начать ещё одну', h('span', { className: 'button-arrow' }, '→'))));
    }
    renderDictionary() {
        const query = normalizeAnswer(this.state.query);
        const rows = this.state.entries.filter((entry) => {
            const p = this.progressFor(entry.id);
            const matchQuery = !query || normalizeAnswer(entry.word).includes(query) || normalizeAnswer(entry.translation).includes(query) || entry.alternatives.some((v) => normalizeAnswer(v).includes(query));
            return matchQuery && (this.state.levelFilter === 'all' || entry.level === this.state.levelFilter) && (this.state.statusFilter === 'all' || p.status === this.state.statusFilter);
        }).slice(0, 250);
        const totalFiltered = this.state.entries.filter((entry) => {
            const p = this.progressFor(entry.id);
            const matchQuery = !query || normalizeAnswer(entry.word).includes(query) || normalizeAnswer(entry.translation).includes(query) || entry.alternatives.some((v) => normalizeAnswer(v).includes(query));
            return matchQuery && (this.state.levelFilter === 'all' || entry.level === this.state.levelFilter) && (this.state.statusFilter === 'all' || p.status === this.state.statusFilter);
        }).length;
        return h('main', { className: 'page wrap' }, h('div', { className: 'page-heading' }, h('div', null, h('p', { className: 'eyebrow' }, 'СПРАВОЧНИК'), h('h1', null, 'Мой словарь'), h('p', { className: 'lead' }, 'Все слова из исходной базы и ваш прогресс по каждому из них.')), h('span', { className: 'heading-count' }, `${this.state.entries.length} слов`)), h('section', { className: 'panel dictionary-tools' }, h('div', { className: 'search-box' }, h('span', null, '⌕'), h('input', { type: 'search', placeholder: 'Поиск по английскому слову или переводу…', value: this.state.query, onChange: (e) => this.setState({ query: e.target.value }), 'aria-label': 'Поиск словаря' }), this.state.query ? h('button', { className: 'clear-search', onClick: () => this.setState({ query: '' }), 'aria-label': 'Очистить поиск' }, '×') : null), h('div', { className: 'filter-row' }, h('label', null, 'Уровень', h('select', { value: this.state.levelFilter, onChange: (e) => this.setState({ levelFilter: e.target.value }) }, h('option', { value: 'all' }, 'Все уровни'), LEVELS.map((v) => h('option', { key: v, value: v }, v)))), h('label', null, 'Статус', h('select', { value: this.state.statusFilter, onChange: (e) => this.setState({ statusFilter: e.target.value }) }, h('option', { value: 'all' }, 'Все статусы'), h('option', { value: 'new' }, 'Новое'), h('option', { value: 'learning' }, 'Изучается'), h('option', { value: 'learned' }, 'Выучено'))), h('span', { className: 'results-count' }, `${totalFiltered} найдено`))), h('div', { className: 'word-list' }, rows.map((entry) => {
            const p = this.progressFor(entry.id);
            const open = !!this.state.expanded[entry.id];
            return h('article', { key: entry.id, className: `word-row ${open ? 'open' : ''}` }, h('button', { className: 'word-row-main', onClick: () => this.setState((prev) => ({ expanded: { ...prev.expanded, [entry.id]: !prev.expanded[entry.id] } })), 'aria-expanded': open }, h('div', { className: 'word-level' }, entry.level), h('div', { className: 'word-core' }, h('strong', null, entry.word), h('span', null, entry.translation)), h('span', { className: `status-pill ${p.status}` }, statusLabel(p.status)), h('span', { className: `chevron ${open ? 'up' : ''}` }, '⌄')), open ? h('div', { className: 'word-expanded' }, entry.pronunciation ? h('div', { className: 'word-pronunciation' }, entry.pronunciation) : null, h('p', { className: 'word-pos' }, entry.partOfSpeech), entry.alternatives?.length ? h('p', { className: 'word-alternatives' }, h('span', null, 'Дополнительные значения: '), entry.alternatives.join(' · ')) : null, h('div', { className: 'word-example' }, h('strong', null, entry.example), h('span', null, entry.exampleTranslation)), h('div', { className: 'word-metrics' }, [[p.firstCorrectCount, 'Точных первых ответов'], [p.almostCount, 'Почти правильно'], [p.incorrectCount, 'Ошибок'], [p.retryCount, 'Повторов'], [p.successStreak, 'Серия сессий']].map(([v, label]) => h('span', { key: label }, h('strong', null, v), label)))) : null);
        })), totalFiltered > rows.length ? h('p', { className: 'list-limit-note' }, `Показаны первые ${rows.length} из ${totalFiltered} результатов. Уточните поиск, чтобы увидеть остальные.`) : null, !rows.length ? h('div', { className: 'empty-state' }, h('span', null, '⌕'), h('strong', null, 'Ничего не найдено'), h('p', null, 'Попробуйте изменить запрос или фильтры.')) : null);
    }
    renderStats() {
        const entries = this.state.entries;
        const progressRows = entries.map((e) => this.progressFor(e.id));
        const learned = progressRows.filter((p) => p.status === 'learned').length;
        const learning = progressRows.filter((p) => p.status === 'learning').length;
        const fresh = progressRows.filter((p) => p.status === 'new').length;
        const firstAttempts = this.state.attempts.filter((a) => a.kind === 'main');
        const correct = firstAttempts.filter((a) => a.result === 'correct').length;
        const almost = firstAttempts.filter((a) => a.result === 'almost').length;
        const wrong = firstAttempts.filter((a) => a.result === 'wrong').length;
        const retryCount = this.state.attempts.filter((a) => a.kind === 'retry').length;
        const accuracy = firstAttempts.length ? Math.round(correct / firstAttempts.length * 100) : 0;
        const levelRows = countsByLevel(entries, new Map(Object.entries(this.state.progress)));
        const daily = new Map();
        this.state.attempts.filter((a) => a.becameLearned).forEach((a) => {
            const d = new Date(a.at);
            const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
            daily.set(key, (daily.get(key) || 0) + 1);
        });
        const days = [...daily.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-14);
        const maxDay = Math.max(1, ...days.map((v) => v[1]));
        const completedSessions = this.state.sessions.filter((s) => s.status === 'completed').length;
        return h('main', { className: 'page wrap' }, h('div', { className: 'page-heading' }, h('div', null, h('p', { className: 'eyebrow' }, 'ВАШ ПРОГРЕСС'), h('h1', null, 'Статистика'), h('p', { className: 'lead' }, 'Накопительные результаты и история тренировок.'))), this.state.archivedProgressCount ? h('div', { className: 'archive-notice', role: 'status' }, `Сохранён прогресс для ${this.state.archivedProgressCount} слов, которых больше нет в текущем словаре. Эти записи оставлены в архиве и не удалены.`) : null, h('div', { className: 'stats-overview' }, [[entries.length, 'Всего слов', 'neutral'], [learned, 'Выучено', 'positive'], [learning, 'Изучается', 'accent'], [fresh, 'Новое', 'neutral'], [completedSessions, 'Тренировок', 'neutral']].map(([v, label, type]) => h('div', { className: `stat-card ${type}`, key: label }, h('strong', null, v), h('span', null, label)))), h('section', { className: 'panel progress-detail-panel' }, h('div', { className: 'panel-heading' }, h('div', null, h('p', { className: 'eyebrow' }, 'РАСПРЕДЕЛЕНИЕ'), h('h2', null, 'Прогресс по уровням')), h('div', { className: 'legend-inline' }, h('span', { className: 'legend-dot fresh' }, 'Новое'), h('span', { className: 'legend-dot learning' }, 'Изучается'), h('span', { className: 'legend-dot learned' }, 'Выучено'))), h('div', { className: 'level-table' }, h('div', { className: 'level-table-head' }, ['Уровень', 'Всего', 'Новое', 'Изучается', 'Выучено'].map((s) => h('span', { key: s }, s))), levelRows.map((row) => h('div', { className: 'level-table-row', key: row.level }, h('strong', null, row.level), h('span', null, row.total), h('span', null, row.new), h('span', null, row.learning), h('span', null, row.learned))))), h('div', { className: 'stats-columns' }, h('section', { className: 'panel accuracy-panel' }, h('p', { className: 'eyebrow' }, 'КАЧЕСТВО ОТВЕТОВ'), h('h2', null, 'Точность первых ответов'), h('div', { className: 'accuracy-number' }, `${accuracy}%`), h('div', { className: 'progress-track' }, h('div', { className: 'progress-value', style: { width: `${accuracy}%` } })), h('div', { className: 'answer-stats' }, h('span', null, h('b', { className: 'dot correct' }), `${correct} правильно`), h('span', null, h('b', { className: 'dot almost' }), `${almost} почти`), h('span', null, h('b', { className: 'dot wrong' }), `${wrong} неправильно`), h('span', null, h('b', { className: 'dot retry' }), `${retryCount} повторов`)), h('p', { className: 'field-note' }, 'Точность считается только по первым ответам на основные вопросы.')), h('section', { className: 'panel chart-panel' }, h('p', { className: 'eyebrow' }, 'ДИНАМИКА'), h('h2', null, 'Новые выученные слова'), days.length ? h('div', { className: 'bar-chart' }, days.map(([date, value]) => h('div', { className: 'bar-item', key: date }, h('div', { className: 'bar-value' }, value), h('div', { className: 'bar-track' }, h('div', { className: 'bar-fill', style: { height: `${Math.max(7, value / maxDay * 100)}%` } })), h('span', null, date.slice(5).replace('-', '.'))))) : h('div', { className: 'chart-empty' }, 'Данные появятся, когда слова будут переходить в статус «Выучено».'), h('p', { className: 'field-note' }, 'Показываются переходы, зафиксированные первыми точными ответами.'))), h('section', { className: 'panel history-panel' }, h('div', { className: 'panel-heading' }, h('div', null, h('p', { className: 'eyebrow' }, 'ЖУРНАЛ'), h('h2', null, 'История тренировок')), h('span', { className: 'muted' }, `${this.state.sessions.length} записей`)), this.state.sessions.length ? this.state.sessions.slice(0, 30).map((s) => h('button', { key: s.id, className: 'history-row', onClick: () => this.setState({ selectedHistory: s }) }, h('div', { className: 'history-date' }, h('strong', null, formatDate(s.startedAt)), h('span', null, modeLabel(s.mode))), h('div', { className: 'history-progress' }, `${s.actualMainCount || 0} / ${s.plannedCount || 0} слов`), h('span', { className: `history-status ${s.status}` }, s.status === 'completed' ? 'Завершена' : s.status === 'interrupted' ? 'Прервана' : 'Пауза'), h('span', { className: 'history-arrow' }, '→'))) : h('div', { className: 'chart-empty' }, 'Вы ещё не завершали тренировки. Начните с раздела «Обучение».')), h('section', { className: 'panel backup-panel' }, h('div', null, h('p', { className: 'eyebrow' }, 'БЕЗОПАСНОСТЬ ДАННЫХ'), h('h2', null, 'Резервная копия'), h('p', { className: 'field-note' }, 'В копию входят настройки, прогресс, попытки, история и незавершённая тренировка. Словарь не включается.')), h('div', { className: 'backup-actions' }, h('button', { className: 'button secondary', onClick: () => this.handleExport() }, '↓  Экспортировать'), h('label', { className: 'button secondary import-button' }, '↑  Импортировать', h('input', { key: this.state.importInputKey, type: 'file', accept: 'application/json,.json', onChange: (e) => this.handleImportFile(e) })))));
    }
    async handleExport() {
        try {
            const backup = await exportBackup();
            downloadJson(`english-trainer-backup-${new Date().toISOString().slice(0, 10)}.json`, backup);
            this.notify('Резервная копия подготовлена.', 'success');
        }
        catch (e) {
            this.notify(e.message || 'Ошибка экспорта резервной копии.', 'error');
        }
    }
    async handleImportFile(event) {
        const file = event.target.files?.[0];
        if (!file)
            return;
        try {
            const raw = JSON.parse(await file.text());
            const result = validateBackup(raw);
            if (!result.ok) {
                this.notify(result.message, 'error');
                this.setState({ importInputKey: this.state.importInputKey + 1 });
                return;
            }
            if (!window.confirm('Импорт заменит текущий прогресс, настройки, историю и незавершённую тренировку. Продолжить?')) {
                this.setState({ importInputKey: this.state.importInputKey + 1 });
                return;
            }
            await importBackup(result.data);
            this.notify('Резервная копия восстановлена. Перезагружаем приложение…', 'success');
            setTimeout(() => location.reload(), 600);
        }
        catch (e) {
            this.notify(e.message || 'Не удалось прочитать файл резервной копии.', 'error');
        }
        finally {
            this.setState({ importInputKey: this.state.importInputKey + 1 });
        }
    }
    renderHistoryModal() {
        const s = this.state.selectedHistory;
        if (!s)
            return null;
        return h('div', { className: 'modal-backdrop', onMouseDown: (e) => { if (e.target === e.currentTarget)
                this.setState({ selectedHistory: null }); } }, h('section', { className: 'modal-card history-modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'history-title' }, h('button', { className: 'modal-close', onClick: () => this.setState({ selectedHistory: null }), 'aria-label': 'Закрыть' }, '×'), h('p', { className: 'eyebrow' }, 'ПОДРОБНОСТИ'), h('h2', { id: 'history-title' }, modeLabel(s.mode)), h('p', { className: 'muted' }, `${formatDate(s.startedAt)} · ${s.status === 'completed' ? 'Завершена' : 'Прервана'}`), h('div', { className: 'history-modal-stats' }, h('span', null, h('strong', null, `${s.actualMainCount || 0}/${s.plannedCount || 0}`), ' основных слов'), h('span', null, h('strong', null, s.stats?.firstCorrect || 0), ' точных'), h('span', null, h('strong', null, s.stats?.almost || 0), ' почти'), h('span', null, h('strong', null, s.stats?.wrong || 0), ' ошибок'), h('span', null, h('strong', null, s.stats?.retryCount || 0), ' повторов')), s.errors?.length ? h('div', { className: 'history-errors' }, h('strong', null, 'Ответы с ошибками'), s.errors.map((e, i) => h('div', { key: i }, h('b', null, e.word), h('span', null, `${e.answer} → ${e.expected}`)))) : h('p', { className: 'success-empty' }, 'Ошибок в этой тренировке не было.'), h('button', { className: 'button primary modal-done', onClick: () => this.setState({ selectedHistory: null }) }, 'Готово')));
    }
    renderResumeModal() {
        if (!this.state.resumePrompt || !this.state.active)
            return null;
        const a = this.state.active;
        return h('div', { className: 'modal-backdrop' }, h('section', { className: 'modal-card', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'resume-title' }, h('div', { className: 'modal-symbol' }, 'Ⅱ'), h('p', { className: 'eyebrow' }, 'НЕЗАВЕРШЁННАЯ ТРЕНИРОВКА'), h('h2', { id: 'resume-title' }, 'Продолжить занятие?'), h('p', { className: 'muted' }, `${a.answeredMainIds.length} из ${a.plannedCount} основных слов уже пройдено. Восстановятся текущий вопрос, ответ и очередь повторов.`), h('div', { className: 'modal-actions' }, h('button', { className: 'button primary', onClick: () => this.resumeTraining() }, 'Продолжить'), h('button', { className: 'button secondary', onClick: () => this.interruptTraining() }, 'Завершить и выйти'))));
    }
    renderPauseModal() {
        if (!this.state.confirmPause)
            return null;
        return h('div', { className: 'modal-backdrop' }, h('section', { className: 'modal-card', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'pause-title' }, h('div', { className: 'modal-symbol' }, 'Ⅱ'), h('p', { className: 'eyebrow' }, 'ПРИОСТАНОВКА'), h('h2', { id: 'pause-title' }, 'Сохранить текущее занятие?'), h('p', { className: 'muted' }, 'Текущий вопрос и введённый текст будут сохранены. Вы сможете продолжить в любой момент.'), h('div', { className: 'modal-actions' }, h('button', { className: 'button primary', onClick: () => this.setState({ confirmPause: false }) }, 'Вернуться к тренировке'), h('button', { className: 'button secondary', onClick: () => { this.setState({ confirmPause: false }, () => this.pauseTraining()); } }, 'Приостановить и выйти'))));
    }
    render() {
        if (this.state.loading)
            return this.renderLoading();
        if (this.state.bootError)
            return this.renderError();
        return h('div', { className: 'app-shell' }, this.renderHeader(), this.state.page === 'learn' ? this.renderLearn() : this.state.page === 'training' ? this.renderTraining() : this.state.page === 'result' ? this.renderResult() : this.state.page === 'dictionary' ? this.renderDictionary() : this.renderStats(), this.state.notice ? h('div', { className: `toast ${this.state.noticeType}`, role: 'status' }, this.state.notice) : null, this.renderResumeModal(), this.renderPauseModal(), this.renderHistoryModal(), h('footer', { className: 'footer wrap' }, h('span', null, 'English Trainer · локальное приложение'), h('span', null, 'Данные остаются на этом устройстве')));
    }
}
ReactDOM.render(h(App), document.getElementById('root'));
