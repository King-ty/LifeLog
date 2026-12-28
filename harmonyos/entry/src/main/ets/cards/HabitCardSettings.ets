import { MobileHost } from '../host/MobileHost';
import { HabitRow } from '../host/HabitCards';

@Component
export struct HabitCardSettings {
  @StorageLink('habitCardConfig') @Watch('loadConfiguration') formId: string = '';
  @State choices: HabitRow[] = [];
  @State selected: string[] = [];
  @State busy: boolean = false;
  @State error: boolean = false;
  private workspace: string = '';
  private limit: number = 3;
  aboutToAppear(): void { this.loadConfiguration(); }
  loadConfiguration(): void {
    const cards = MobileHost.current?.habitCards();
    this.choices = cards?.choices() || [];
    this.selected = cards?.selected(this.formId) || [];
    this.workspace = cards?.workspaceId() || '';
    this.limit = cards?.kind(this.formId) === 'habit' ? 1 : 3;
    this.error = false;
  }
  build() {
    Column({ space: 16 }) {
      Text($r('app.string.card_habit_config')).fontSize(22).fontWeight(FontWeight.Medium).fontColor($r('app.color.card_text')).width('100%')
      Text(this.limit === 1 ? $r('app.string.card_habit_choose_one') : $r('app.string.card_habit_choose_three')).fontSize(14).fontColor($r('app.color.card_muted')).width('100%')
      Scroll() {
        Column() {
          ForEach(this.choices, (row: HabitRow) => {
            Row({ space: 10 }) {
              Text('●').fontSize(12).fontColor(row.color)
              Text(row.name).fontSize(16).fontColor($r('app.color.card_text')).layoutWeight(1)
              Checkbox().select(this.selected.includes(row.id)).enabled(!this.busy && (this.limit === 1 || this.selected.includes(row.id) || this.selected.length < this.limit)).onChange((checked: boolean) => {
                if (!checked) this.selected = this.selected.filter((id: string) => id !== row.id);
                else if (this.limit === 1) this.selected = [row.id];
                else if (!this.selected.includes(row.id) && this.selected.length < this.limit) this.selected = this.selected.concat([row.id]);
              })
            }.width('100%').padding({ top: 8, bottom: 8 })
          }, (row: HabitRow) => row.id)
          if (!this.choices.length) { Text($r('app.string.card_habit_empty')).fontSize(14).fontColor($r('app.color.card_muted')) }
        }.width('100%')
      }.layoutWeight(1).width('100%')
      if (this.error) { Text($r('app.string.card_habit_retry')).fontSize(13).fontColor($r('app.color.card_danger')) }
      Row({ space: 12 }) {
        Button($r('app.string.card_habit_cancel')).layoutWeight(1).enabled(!this.busy).onClick(() => { this.formId = ''; })
        Button($r('app.string.card_habit_save')).layoutWeight(1).enabled(!this.busy).onClick(() => {
          this.busy = true;
          const id = this.formId;
          MobileHost.current?.habitCards().configure(id, this.selected, this.workspace).then(() => { if (this.formId === id) this.formId = ''; }).catch(() => { if (this.formId === id) this.error = true; }).finally(() => { this.busy = false; });
        })
      }.width('100%')
    }.padding(24).width('100%').height('100%').backgroundColor($r('app.color.card_bg'))
  }
}
