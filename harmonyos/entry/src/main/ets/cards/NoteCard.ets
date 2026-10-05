import { WidgetNote } from '../host/QuickCards';
let storage: LocalStorage = new LocalStorage();
@Entry(storage)
@Component
struct NoteCard {
  @LocalStorageProp('latestNote') latestNote: WidgetNote | null = null;
  private open(action: string): void {
    postCardAction(this, { action: 'router', abilityName: 'EntryAbility', params: { lifelogQuick: action } });
  }
  build() {
    Column({ space: 6 }) {
      Row() {
        Text(this.latestNote?.labels.title || $r('app.string.card_note_title')).fontSize(12).fontWeight(FontWeight.Medium).fontColor('#616780').layoutWeight(1).maxLines(1)
        Text('LifeLog').fontSize(9).fontColor('#9294B0')
      }.width('100%').height(16).onClick(() => this.open('notes'))
      Text(this.latestNote?.text || this.latestNote?.labels.empty || $r('app.string.card_note_empty')).fontSize(12).fontColor('#858B9F').maxLines(3).textOverflow({ overflow: TextOverflow.Ellipsis }).width('100%').layoutWeight(1).align(Alignment.TopStart).onClick(() => this.open('notes'))
      Text(this.latestNote?.timestamp || '').fontSize(9).fontColor('#A0A5B7').width('100%').height(12).onClick(() => this.open('notes'))
      Button() {
        Row({ space: 6 }) {
          Image($r('app.media.card_plus')).width(12).height(12)
          Text(this.latestNote?.labels.write || $r('app.string.card_write')).fontSize(11).fontColor('#6566C2').maxLines(1)
        }
      }.width('100%').height(30).borderRadius(10).backgroundColor('#EEEEFB').onClick(() => this.open('note'))
    }.width('100%').height('100%').padding(12).borderRadius(24).backgroundColor('#FAFAFF')
  }
}
