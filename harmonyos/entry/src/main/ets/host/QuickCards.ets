import { fileIo as fs } from '@kit.CoreFileKit';
import { util } from '@kit.ArkTS';
import { withFileLock } from './FileLock';
import { i18n } from '@kit.LocalizationKit';
import { formBindingData, formProvider } from '@kit.FormKit';
import { HabitSnapshot, HabitRow, HabitRequest, HabitCommand, HabitCardData, HabitDisplay, habitCommands } from './HabitCards';

interface WidgetLabels { manual?: string; start: string; stop: string; note: string; quick: string; hint: string; }
export interface StatisticsRow { id: string; name: string; color: string; totalMs: number; fraction: number; duration: string; }
interface StatisticsLabels { title: string; unit: string; hint: string; empty: string; detail: string; }
export interface WidgetStatistics { date: string; timeZone: string; asOf: string; updated: string; totalText: string; totalMs: number; rows: StatisticsRow[]; labels: StatisticsLabels; }
export interface AgendaRow { id: string; title: string; color: string; time: string; badge: string; }
interface AgendaLabels { title: string; empty: string; calendar: string; newPlan: string; newTask: string; }
export interface WidgetAgenda { date: string; dateText: string; rows: AgendaRow[]; remaining: string; labels: AgendaLabels; }
interface NoteLabels { title: string; empty: string; write: string; }
export interface WidgetNote { text: string; timestamp: string; labels: NoteLabels; }
export interface WidgetView { revision?: number; locale?: string; habits?: HabitSnapshot; agenda?: WidgetAgenda; latestNote?: WidgetNote; statistics?: WidgetStatistics; workspaceId: string; entryId: string | null; startedAt: string | null; title: string; subtitle: string; color: string; labels: WidgetLabels; }
interface FormRegistration { id: string; kind?: string; workspaceId?: string; selected?: string[]; }
interface CardState { token: string; view: WidgetView; commands?: HabitCommand[]; }
export interface CardRequest extends HabitRequest {}
export interface CardData { error: string; formId: string; habitCard?: HabitCardData | null; agenda?: WidgetAgenda | null; latestNote?: WidgetNote | null; manual: string; statistics?: WidgetStatistics | null; token: string; title: string; subtitle: string; color: string; startedAt: number; primary: string; note: string; hint: string; }

// UI and form processes share a locked mailbox. Operation receipts live in
// the atomic workspace transaction; a crash before acknowledgement is replay-safe.
export class QuickCards {
  private root: string;
  constructor(filesDir: string) {
    this.root = filesDir + '/lifelog-cards';
    if (!fs.accessSync(this.root)) fs.mkdirSync(this.root, true);
  }
  private locked<T>(work: () => T): T { return withFileLock(this.root + '/cards.lock', work); }
  locale(): string { return this.state()?.view.locale || 'zh-CN'; }
  private read(name: string): string | null {
    const path = this.root + '/' + name;
    return fs.accessSync(path) ? fs.readTextSync(path) : null;
  }
  private write(name: string, value: Object): void {
    const path = this.root + '/' + name, temp = path + '.' + util.generateRandomUUID(true) + '.tmp';
    const bytes = new util.TextEncoder().encodeInto(JSON.stringify(value));
    const file = fs.openSync(temp, fs.OpenMode.CREATE | fs.OpenMode.READ_WRITE | fs.OpenMode.TRUNC);
    try {
      let offset = 0;
      while (offset < bytes.length) {
        const count = fs.writeSync(file.fd, bytes.buffer.slice(offset), { offset });
        if (count <= 0) throw new Error('storage.write');
        offset += count;
      }
      fs.fsyncSync(file.fd);
    } catch (error) {
      fs.closeSync(file); try { fs.unlinkSync(temp); } catch (_) {} throw new Error('storage.write');
    }
    fs.closeSync(file);
    try { fs.renameSync(temp, path); }
    catch (error) { try { fs.unlinkSync(temp); } catch (_) {} throw new Error('storage.write'); }
  }
  private state(): CardState | null { const raw = this.read('view.json'); return raw ? JSON.parse(raw) as CardState : null; }
  data(formId: string = ''): CardData {
    const state = this.state();
    if (!state) return { error: '', formId, habitCard: null, agenda: null, latestNote: null, manual: '', statistics: null, token: '', title: 'LifeLog', subtitle: '', color: '#5B5FEF', startedAt: 0, primary: '', note: '', hint: '' };
    const view = state.view;
    return { error: this.read('error.txt') ? JSON.parse(this.read('error.txt')!) as string : '', formId, habitCard: this.habitData(formId, state), agenda: view.agenda || null, latestNote: view.latestNote || null, manual: view.labels.manual || '', statistics: view.statistics || null, token: state.token, title: view.title, subtitle: view.subtitle, color: view.color,
      startedAt: view.startedAt ? Date.parse(view.startedAt) : 0,
      primary: view.entryId ? view.labels.stop : view.labels.start, note: view.labels.note, hint: view.labels.hint };
  }
  private habitData(id: string, state: CardState): HabitCardData | null {
    const habits = state.view.habits;
    if (!habits) return null;
    const form = this.registration(id);
    let rows: HabitRow[] = habits.rows;
    if (form?.selected) {
      rows = [];
      if (form.workspaceId === state.view.workspaceId) {
        for (const key of form.selected) {
          const row = habits.rows.find((item: HabitRow) => item.id === key);
          if (row) rows.push(row);
        }
      }
    }
    const commands = state.commands || [];
    return { labels: habits.labels, rows: rows.slice(0, form?.kind === 'habit' ? 1 : 3).map((row: HabitRow) => ({ row,
      token: commands.find((c: HabitCommand) => c.request.habitId === row.id && c.request.kind === row.action)?.token || '',
      undoToken: commands.find((c: HabitCommand) => c.request.habitId === row.id && c.request.kind === 'habit-undo')?.token || '' } as HabitDisplay)) };
  }
  private registration(id: string): FormRegistration | null {
    if (!/^\d+$/.test(id)) return null;
    const raw = this.read('form-' + id + '.json'); return raw ? JSON.parse(raw) as FormRegistration : null;
  }
  configurable(id: string): boolean { return this.kind(id) === 'habit' || this.kind(id) === 'habits'; }
  choices(): HabitRow[] { return this.state()?.view.habits?.rows || []; }
  workspaceId(): string { return this.state()?.view.workspaceId || ''; }
  selected(id: string): string[] { const state = this.state(); return state ? this.habitData(id, state)?.rows.map((item: HabitDisplay) => item.row.id) || [] : []; }
  async configure(id: string, ids: string[], workspaceId: string): Promise<void> {
    this.locked((): void => {
    const form = this.registration(id), state = this.state();
    if (!form || !state || state.view.workspaceId !== workspaceId || !this.configurable(id)) throw new Error('storage.write');
    form.workspaceId = workspaceId;
    form.selected = ids.filter((key: string, index: number) => ids.indexOf(key) === index && this.choices().some((row: HabitRow) => row.id === key)).slice(0, form.kind === 'habit' ? 1 : 3);
    this.write('form-' + id + '.json', form);
    });
    await formProvider.updateForm(id, formBindingData.createFormBindingData(this.data(id)));
  }
  async publish(view: WidgetView): Promise<void> {
    this.locked((): void => {
    const previous = this.state();
    if (previous?.view.workspaceId === view.workspaceId && (previous.view.revision || 0) > (view.revision || 0)) return;
    const same = previous && previous.view.workspaceId === view.workspaceId && previous.view.entryId === view.entryId;
    this.write('view.json', { view, token: same ? previous!.token : util.generateRandomUUID(true), commands: habitCommands(view.workspaceId, view.habits, previous?.commands || []) } as CardState);
    });
    await this.refresh();
  }
  async refresh(): Promise<void> {
    const ids = fs.listFileSync(this.root).filter((name: string) => /^form-\d+\.json$/.test(name));
    for (const name of ids) {
      // The launcher may already have removed a registered card.
      try { await formProvider.updateForm(name.slice(5, -5), formBindingData.createFormBindingData(this.data(name.slice(5, -5)))); } catch (_) {}
    }
  }
  register(id: string, kind: string = 'timer'): void { this.locked((): void => { if (/^\d+$/.test(id) && !this.registration(id)) this.write('form-' + id + '.json', { id, kind } as FormRegistration); }); }
  kind(id: string): string { if (!/^\d+$/.test(id)) return 'timer'; const raw = this.read('form-' + id + '.json'); const kind = raw ? (JSON.parse(raw) as FormRegistration).kind : ''; return kind === 'statistics' || kind === 'schedule' || kind === 'note' || kind === 'habits' || kind === 'habit' ? kind : 'timer'; }
  remove(id: string): void { this.locked((): void => { if (/^\d+$/.test(id)) { try { fs.unlinkSync(this.root + '/form-' + id + '.json'); } catch (_) {} } }); }
  private queue(): CardRequest[] { return JSON.parse(this.read('pending.json') || '[]') as CardRequest[]; }
  accept(value: string): boolean { return this.locked((): boolean => this.acceptLocked(value)); }
  private acceptLocked(value: string): boolean {
    const state = this.state();
    let request: CardRequest;
    if (value === 'quick' || value === 'note' || value === 'statistics' || value === 'manual' || value === 'calendar' || value === 'new-plan' || value === 'new-task' || value === 'notes' || value === 'habits') {
      request = { id: util.generateRandomUUID(true), kind: value, workspaceId: '', entryId: '', at: '', timeZone: '' };
    } else if (value.startsWith('habit:')) {
      const command = state?.commands?.find((c: HabitCommand) => c.token === value.slice(6));
      if (!command) return false;
      const calendar = i18n.getCalendar('en', 'gregory');
      calendar.setTimeZone(command.request.timeZone); calendar.setTime(new Date());
      const day = String(calendar.get('year')).padStart(4, '0') + '-' + String(calendar.get('month') + 1).padStart(2, '0') + '-' + String(calendar.get('date')).padStart(2, '0');
      if (day !== command.date) return false;
      request = JSON.parse(JSON.stringify(command.request)) as CardRequest; request.id = command.token;
    } else {
      if (!state || value !== state.token) return false;
      request = { id: state.token, kind: state.view.entryId ? 'stop' : 'start', workspaceId: state.view.workspaceId, entryId: state.view.entryId || '', at: '', timeZone: '' };
    }
    const queue = this.queue();
    if (queue.some((item: CardRequest) => item.id === request.id)) return true;
    if (queue.length >= 8) throw new Error('storage.busy');
    request.at = new Date().toISOString(); if (!request.timeZone) request.timeZone = i18n.getTimeZone().getID();
    queue.push(request); this.write('pending.json', queue);
    return true;
  }
  peek(): CardRequest | null { return this.queue()[0] || null; }
  mutation(): CardRequest | null { return this.queue().find((r: CardRequest) => r.kind === 'start' || r.kind === 'stop' || r.kind.startsWith('habit-')) || null; }
  acknowledge(id: string): void { this.locked((): void => this.write('pending.json', this.queue().filter((item: CardRequest) => item.id !== id))); }
  setError(message: string): void { this.locked((): void => this.write('error.txt', message)); }

}
