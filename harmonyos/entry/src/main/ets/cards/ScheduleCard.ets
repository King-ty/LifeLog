import { WidgetAgenda, AgendaRow } from '../host/QuickCards';
let storage: LocalStorage = new LocalStorage();
@Entry(storage)
@Component
struct ScheduleCard {
  @LocalStorageProp('agenda') agenda: WidgetAgenda | null = null;
  private open(action: string): void {
    postCardAction(this, { action: 'router', abilityName: 'EntryAbility', params: { lifelogQuick: action } });
  }
  build() {
    Column({ space: 5 }) {
      Row({ space: 7 }) {
        Text(this.agenda?.labels.title || $r('app.string.card_agenda_title')).fontSize(12).fontWeight(FontWeight.Medium).fontColor('#616780')
        Text(this.agenda?.dateText || '').fontSize(9).fontColor('#9A9FB2').layoutWeight(1).maxLines(1)
      }.width('100%').height(17).onClick(() => this.open('calendar'))
      Column({ space: 4 }) {
        if (this.agenda && this.agenda.rows.length > 0) {
          ForEach(this.agenda.rows, (row: AgendaRow) => {
            Row({ space: 8 }) {
              Column().width(3).height(22).borderRadius(2).backgroundColor(row.color)
              Text(row.time).fontSize(10).fontColor('#8B91A6').width(80).maxLines(2)
              Text(row.title).fontSize(12).fontColor('#666D86').layoutWeight(1).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
              if (row.badge) {
                Text(row.badge).fontSize(8).fontColor('#7778C5').padding({ left: 5, right: 5, top: 3, bottom: 3 }).backgroundColor('#EEEEFB').borderRadius(5).maxLines(1)
              }
            }.width('100%').height(26)
          }, (row: AgendaRow) => JSON.stringify(row))
        } else {
          Text(this.agenda?.labels.empty || $r('app.string.card_agenda_empty')).fontSize(12).fontColor('#9A9FB2').width('100%').layoutWeight(1).textAlign(TextAlign.Start)
        }
      }.width('100%').layoutWeight(1).justifyContent(FlexAlign.Center).onClick(() => this.open('calendar'))
      Row() {
        Text(this.agenda?.remaining || '').fontSize(9).fontColor('#9A9FB2').layoutWeight(1).maxLines(1)
        Text((this.agenda?.labels.calendar || $r('app.string.card_calendar'))).fontSize(9).fontColor('#8587B0')
        Text(' ›').fontSize(11).fontColor('#8587B0')
      }.width('100%').height(12).onClick(() => this.open('calendar'))
      Row({ space: 8 }) {
        Button() {
          Row({ space: 5 }) {
            Image($r('app.media.card_plus')).width(12).height(12)
            Text(this.agenda?.labels.newPlan || $r('app.string.card_new_plan')).fontSize(11).fontColor('#6566C2').maxLines(1)
          }
        }.layoutWeight(1).height(30).borderRadius(10).backgroundColor('#EEEEFB').onClick(() => this.open('new-plan'))
        Button() {
          Row({ space: 5 }) {
            Image($r('app.media.card_check')).width(12).height(12)
            Text(this.agenda?.labels.newTask || $r('app.string.card_new_task')).fontSize(11).fontColor('#6566C2').maxLines(1)
          }
        }.layoutWeight(1).height(30).borderRadius(10).backgroundColor('#EEEEFB').onClick(() => this.open('new-task'))
      }.width('100%')
    }.width('100%').height('100%').padding(12).borderRadius(24).backgroundColor('#FAFAFF')
  }
}
