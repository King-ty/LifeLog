import { UIAbility, Want } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';
import { MobileHost } from '../host/MobileHost';

export default class EntryAbility extends UIAbility {
  onCreate(want: Want): void {
    MobileHost.initialize(this.context);
    if (typeof want.parameters?.['lifelogQuick'] === 'string') MobileHost.current?.quickOpened(want.parameters['lifelogQuick'] as string);
    if (want.parameters?.['timeflowOpenReminders'] === true) MobileHost.current?.notificationOpened();
  }
  onNewWant(want: Want): void {
    if (typeof want.parameters?.['lifelogQuick'] === 'string') MobileHost.current?.quickOpened(want.parameters['lifelogQuick'] as string);
    if (want.parameters?.['timeflowOpenReminders'] === true) MobileHost.current?.notificationOpened();
  }
  onWindowStageCreate(stage: window.WindowStage): void {
    MobileHost.initialize(this.context);
    stage.loadContent('pages/Index');
  }
  onForeground(): void { MobileHost.current?.foreground(); }
  onBackground(): void { MobileHost.current?.background(); }
  onDestroy(): void { MobileHost.current?.detach(); }
}
