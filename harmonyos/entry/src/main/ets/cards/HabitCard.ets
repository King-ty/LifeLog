import { HabitCardData, HabitDisplay } from '../host/HabitCards';
let storage: LocalStorage = new LocalStorage();
@Entry(storage)
@Component
struct HabitCard {
  @LocalStorageProp('habitCard') card: HabitCardData | null = null;
  @LocalStorageProp('formId') formId: string = '';
  @LocalStorageProp('error') error: string = '';
  private act(action: string): void { postCardAction(this, { action: 'message', params: { lifelogQuick: action } }); }
  private open(action: string): void { postCardAction(this, { action: 'router', abilityName: 'EntryAbility', params: { lifelogQuick: action } }); }
  build() {
    Column({ space: 3 }) {
      if (!this.card?.rows.length) {
        Row() {
          Text('LifeLog').fontSize(11).fontColor($r('app.color.card_text')).layoutWeight(1).onClick(() => this.open('habits'))
          Text('⚙').fontSize(12).fontColor($r('app.color.card_muted')).width(22).height(20).textAlign(TextAlign.End).accessibilityText($r('app.string.card_habit_config')).onClick(() => this.open('habit-config:' + this.formId))
        }.width('100%').height(20)
        Text($r('app.string.card_habit_empty')).fontSize(11).fontColor($r('app.color.card_muted')).layoutWeight(1).onClick(() => this.open('habits'))
      } else {
        ForEach(this.card.rows, (item: HabitDisplay) => {
          Row({ space: 4 }) {
            Text('●').fontSize(8).fontColor(item.row.color)
            Text(item.row.name).fontSize(11).fontColor($r('app.color.card_text')).fontWeight(FontWeight.Medium).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).layoutWeight(1).onClick(() => this.open('habits'))
            Text('⚙').fontSize(12).fontColor($r('app.color.card_muted')).width(22).height(20).textAlign(TextAlign.End).accessibilityText($r('app.string.card_habit_config')).onClick(() => this.open('habit-config:' + this.formId))
          }.width('100%').height(20)
          Row({ space: 4 }) {
            Text(String(item.row.value)).fontSize(26).minFontSize(18).maxFontSize(26).fontColor($r('app.color.card_accent')).fontWeight(FontWeight.Bold).maxLines(1).height(34).layoutWeight(1)
            Text(item.row.unit).fontSize(10).fontColor($r('app.color.card_muted')).maxLines(1)
          }.width('100%').constraintSize({ minHeight: 34 }).layoutWeight(1)
          Text(this.error || (item.row.blocked && item.row.status ? item.row.status : item.row.progress)).fontSize(9).fontColor($r('app.color.card_muted')).width('100%').height(13).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          Progress({ value: Math.min(100, item.row.value / Math.max(1, item.row.target) * 100), total: 100, type: ProgressType.Linear }).color($r('app.color.card_accent')).backgroundColor($r('app.color.card_button_soft')).width('100%').height(4)
          Row({ space: 6 }) {
            Button(item.row.actionLabel).fontSize(11).fontColor($r('app.color.card_accent')).backgroundColor($r('app.color.card_button_soft')).borderRadius(9).layoutWeight(1).height(28).enabled(item.token !== '').onClick(() => this.act('habit:' + item.token))
            if (item.undoToken) { Text(this.card?.labels.undo || $r('app.string.card_habit_undo')).fontSize(10).fontColor($r('app.color.card_accent')).width(30).height(28).textAlign(TextAlign.Center).onClick(() => this.act('habit:' + item.undoToken)) }
          }.width('100%').height(28)
        }, (item: HabitDisplay) => JSON.stringify(item))
      }
      Text('LifeLog').fontSize(8).fontColor($r('app.color.card_muted')).height(11).width('100%').onClick(() => this.open('habits'))
    }.width('100%').height('100%').padding(10).borderRadius(24).backgroundColor($r('app.color.card_bg'))
  }
}
