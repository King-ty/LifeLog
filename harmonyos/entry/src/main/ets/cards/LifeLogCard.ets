import { WidgetStatistics, StatisticsRow, TimerCardData, TimerDisplay } from '../host/QuickCards';
let storage: LocalStorage = new LocalStorage();

@Entry(storage)
@Component
struct LifeLogCard {
  @LocalStorageProp('statistics') @Watch('paint') statistics: WidgetStatistics | null = null;
  @LocalStorageProp('timerCard') timerCard: TimerCardData | null = null;
  @State now: number = Date.now();
  private timerClock: TextTimerController = new TextTimerController();
  @LocalStorageProp('token') token: string = '';
  @LocalStorageProp('error') error: string = '';
  private act(token: string = this.token): void {
    if (token) postCardAction(this, { action: 'message', params: { lifelogQuick: token } });
    else this.open('timers');
  }
  private duration(startedAt: number): string {
    const seconds = Math.floor((this.now - startedAt) / 1000);
    if (!Number.isFinite(seconds) || seconds < 0) return '—';
    return String(Math.floor(seconds / 3600)) + ':' + String(Math.floor(seconds / 60) % 60).padStart(2, '0') +
      ':' + String(seconds % 60).padStart(2, '0');
  }
  @LocalStorageProp('primary') primary: string = '';
  @LocalStorageProp('manual') manual: string = '';
  @LocalStorageProp('startedAt') startedAt: number = 0;
  private context: CanvasRenderingContext2D = new CanvasRenderingContext2D(new RenderingContextSettings(true));
  private ready: boolean = false;
  private readonly ringSize: number = 112;
  private readonly ringWidth: number = 11;
  private paint(): void {
    if (!this.ready) return;
    const c = this.context, size = Math.min(c.width, c.height), center = size / 2, radius = center - (this.ringWidth + 1) / 2;
    c.clearRect(0, 0, c.width, c.height);
    c.lineWidth = this.ringWidth;
    let start = -Math.PI / 2;
    if (!this.statistics) return;
    this.statistics.rows.forEach((row: StatisticsRow) => {
      const end = start + Math.max(0, Math.min(1, row.fraction)) * Math.PI * 2;
      const gap = this.statistics && this.statistics.rows.length > 1 ? Math.min(0.02, (end - start) / 4) : 0;
      c.strokeStyle = row.color; c.beginPath(); c.arc(center, center, radius, start + gap, end - gap); c.stroke(); start = end;
    });
  }
  @Builder
  private colorDot(color: string, size: number) {
    Row().width(size).height(size).borderRadius(size / 2).backgroundColor(color)
  }
  private open(action: string): void {
    postCardAction(this, { action: 'router', abilityName: 'EntryAbility', params: { lifelogQuick: action } });
  }
  @Builder
  private timerRow(row: TimerDisplay, compact: boolean) {
    Row({ space: 6 }) {
      Column({ space: 2 }) {
        Row({ space: 3 }) {
          if (row.pinned) { Text('★').fontSize(11).fontColor($r('app.color.card_accent')) }
          else { this.colorDot(row.color, 6) }
          Text(row.title).fontWeight(FontWeight.Medium).fontSize(14).fontColor($r('app.color.card_text'))
            .layoutWeight(1).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        }.width('100%')
        if (row.device) {
          Text(row.device).fontSize(11).fontColor($r('app.color.card_muted')).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        }
        if (compact) {
          Text(this.duration(row.startedAt)).fontSize(15).fontColor($r('app.color.card_accent')).maxLines(1)
        }
      }.layoutWeight(1).alignItems(HorizontalAlign.Start).onClick(() => this.open('timers'))
      if (!compact) {
        Text(this.duration(row.startedAt)).fontSize(15).fontColor($r('app.color.card_accent')).maxLines(1)
      }
      Button(row.token ? $r('app.string.card_timer_stop') : $r('app.string.card_timer_open'))
        .fontSize(13).width(54).height(40).borderRadius(12)
        .fontColor(row.token ? $r('app.color.card_on_accent') : $r('app.color.card_accent'))
        .backgroundColor(row.token ? $r('app.color.card_accent_fill') : $r('app.color.card_button_soft'))
        .onClick(() => this.act(row.token))
    }.width('100%').layoutWeight(1)
  }
  @Builder
  private timers(data: TimerCardData) {
    Column({ space: 4 }) {
      Row({ space: 6 }) {
        Text(this.error || data.remaining || $r('app.string.card_timer_title'))
          .fontColor($r('app.color.card_accent')).fontSize(13).minFontSize(10).maxFontSize(13).maxLines(1)
          .layoutWeight(1).onClick(() => this.open('timers'))
        if (!data.compact) {
          if (data.startToken && data.rows.length > 0) {
            Button('＋' + data.startLabel).fontSize(12).fontColor($r('app.color.card_accent'))
              .backgroundColor($r('app.color.card_button_soft')).height(30).width(84)
              .onClick(() => this.act(data.startToken))
          }
          Text($r('app.string.card_timer_stats')).fontSize(12).fontColor($r('app.color.card_text')).onClick(() => this.open('statistics'))
          Text(this.manual || $r('app.string.card_manual')).fontSize(12).fontColor($r('app.color.card_text')).onClick(() => this.open('manual'))
        }
      }.width('100%')
      if (data.rows.length) {
        ForEach(data.rows, (row: TimerDisplay) => {
          this.timerRow(row, data.compact)
        }, (row: TimerDisplay) => JSON.stringify(row))
        // One visible-lifetime native clock drives all rows. Read the actual
        // instant on each tick so suspension never accumulates drift.
        TextTimer({ controller: this.timerClock }).format('ss').width(1).height(1).opacity(0)
          .onTimer(() => { this.now = Date.now(); }).onAppear(() => { this.timerClock.start(); })
          .onDisAppear(() => { this.timerClock.pause(); })
      } else {
        Blank()
        Text(this.statistics?.totalText || '—').fontSize(27).fontWeight(FontWeight.Medium).fontColor($r('app.color.card_accent'))
          .onClick(() => this.open('statistics'))
        Blank()
      }
      if (data.startToken && (data.compact || !data.rows.length)) {
        Button((data.rows.length ? '＋' : '') + data.startLabel).fontSize(13).height(36).width('100%')
          .fontColor($r('app.color.card_accent')).backgroundColor($r('app.color.card_button_soft'))
          .onClick(() => this.act(data.startToken))
      }
    }.width('100%').height('100%').padding(12).borderRadius(24).backgroundColor($r('app.color.card_bg'))
  }
  build() {
    if (this.timerCard && (this.timerCard.compact || this.timerCard.rows.length > 0)) {
      this.timers(this.timerCard)
    } else {
      this.combined()
    }
  }
  @Builder
  private combined() {
    Row({ space: 10 }) {
      Row({ space: 8 }) {
        Stack() {
          // Use the form's theme for the track, inset half a pixel just like the arcs.
          Row().width(this.ringSize - 1).height(this.ringSize - 1)
            .border({ width: this.ringWidth, color: $r('app.color.card_track'), radius: this.ringSize / 2 })
          Canvas(this.context).width(this.ringSize).height(this.ringSize).onReady(() => { this.ready = true; this.paint(); })
          Column({ space: 3 }) {
            Text(this.statistics?.totalText || '—').fontSize(27).minFontSize(12).maxFontSize(27).fontColor($r('app.color.card_accent')).fontWeight(FontWeight.Medium).maxLines(1).width('100%').textAlign(TextAlign.Center)
            Text(this.statistics?.labels.unit || $r('app.string.card_stats_unit')).fontSize(9).fontColor($r('app.color.card_muted')).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          }.width(86)
        }.width(this.ringSize).height(this.ringSize)
        Column({ space: 7 }) {
          if (this.statistics && this.statistics.rows.length > 0) {
            ForEach(this.statistics.rows, (row: StatisticsRow) => {
              Row({ space: 4 }) {
                this.colorDot(row.color, 5)
                Text(row.name).fontSize(12).fontColor($r('app.color.card_text')).layoutWeight(1).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
              }.width('100%').height(20)
            }, (row: StatisticsRow) => JSON.stringify(row))
          } else {
            Text(this.statistics?.labels.empty || $r('app.string.card_stats_empty')).fontSize(10).fontColor($r('app.color.card_muted')).maxLines(3)
          }
        }.layoutWeight(1).alignItems(HorizontalAlign.Start)
      }.layoutWeight(1).onClick(() => this.open('statistics'))
      Column({ space: 10 }) {
        Button() {
          Row({ space: 4 }) {
            Image(this.startedAt > 0 ? $r('app.media.card_stop') : $r('app.media.card_play')).width(16).height(16)
            Text(this.error || this.primary || $r('app.string.card_start')).fontSize(14).minFontSize(11).maxFontSize(14).fontColor($r('app.color.card_on_accent')).maxLines(1).layoutWeight(1)
          }.padding({ left: 9, right: 7 }).width('100%')
        }.width('100%').height(48).backgroundColor($r('app.color.card_accent_fill')).borderRadius(12).onClick(() => this.act())
        Button() {
          Row({ space: 5 }) {
            Image($r('app.media.card_clock')).width(16).height(16)
            Text(this.manual || $r('app.string.card_manual')).fontSize(14).minFontSize(11).maxFontSize(14).fontColor($r('app.color.card_accent')).maxLines(1)
          }
        }.width('100%').height(44).backgroundColor($r('app.color.card_button_soft')).borderRadius(12).onClick(() => this.open('manual'))
      }.width(104)
    }.width('100%').height('100%').padding(12).borderRadius(24).backgroundColor($r('app.color.card_bg'))
  }
}
