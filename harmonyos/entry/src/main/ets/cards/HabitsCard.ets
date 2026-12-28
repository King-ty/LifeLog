import { HabitCardData, HabitDisplay } from '../host/HabitCards';
let storage: LocalStorage = new LocalStorage();
@Entry(storage)
@Component
struct HabitsCard {
  @LocalStorageProp('habitCard') card: HabitCardData | null = null;
  @LocalStorageProp('formId') formId: string = '';
  @LocalStorageProp('error') error: string = '';
  private act(action: string): void { postCardAction(this, { action: 'message', params: { lifelogQuick: action } }); }
  private open(action: string): void { postCardAction(this, { action: 'router', abilityName: 'EntryAbility', params: { lifelogQuick: action } }); }
  private undo(): string {
    const rows = this.card?.rows.filter((item: HabitDisplay) => item.undoToken !== '') || [];
    rows.sort((a: HabitDisplay, b: HabitDisplay) => (b.row.undoAt || '').localeCompare(a.row.undoAt || ''));
    return rows[0]?.undoToken || '';
  }
  build() {
    Column({ space: 3 }) {
      Row() {
        Text(this.card?.labels.title || $r('app.string.card_habits_name')).fontSize(11).fontColor($r('app.color.card_text')).fontWeight(FontWeight.Medium).layoutWeight(1).maxLines(1).onClick(() => this.open('habits'))
        Text('⚙').fontSize(12).fontColor($r('app.color.card_muted')).width(24).height(24).textAlign(TextAlign.End).accessibilityText($r('app.string.card_habit_config')).onClick(() => this.open('habit-config:' + this.formId))
      }.width('100%').height(20)
      if (!this.card?.rows.length) {
        Text($r('app.string.card_habit_empty')).fontSize(11).fontColor($r('app.color.card_muted')).layoutWeight(1).onClick(() => this.open('habits'))
      } else {
        ForEach(this.card.rows, (item: HabitDisplay) => {
          Row({ space: 5 }) {
            Text('').width(3).height(24).borderRadius(2).backgroundColor(item.row.color)
            Column({ space: 2 }) {
              Text(item.row.name).fontSize(11).fontColor($r('app.color.card_text')).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
              Text(item.row.blocked && item.row.status ? item.row.status : item.row.progress).fontSize(9).fontColor($r('app.color.card_muted')).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%')
            }.layoutWeight(1).alignItems(HorizontalAlign.Start).onClick(() => this.open('habits'))
            Button(item.row.actionLabel).fontSize(10).fontColor($r('app.color.card_accent')).backgroundColor($r('app.color.card_button_soft')).borderRadius(9).width(50).height(30).padding({ left: 4, right: 4 }).enabled(item.token !== '').accessibilityText(item.row.name + ' · ' + item.row.actionLabel).onClick(() => this.act('habit:' + item.token))
          }.width('100%').layoutWeight(1)
        }, (item: HabitDisplay) => JSON.stringify(item))
      }
      Row() {
        Text(this.error || 'LifeLog').maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).fontSize(9).fontColor($r('app.color.card_muted')).layoutWeight(1).onClick(() => this.open('habits'))
        if (this.undo()) { Text(this.card?.labels.undo || $r('app.string.card_habit_undo')).fontSize(10).fontColor($r('app.color.card_accent')).onClick(() => this.act('habit:' + this.undo())) }
      }.width('100%').height(16)
    }.width('100%').height('100%').padding(12).borderRadius(24).backgroundColor($r('app.color.card_bg'))
  }
}
