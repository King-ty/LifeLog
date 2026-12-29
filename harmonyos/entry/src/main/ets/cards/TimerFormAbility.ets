import { FormExtensionAbility, formBindingData, formInfo, formProvider } from '@kit.FormKit';
import { Want } from '@kit.AbilityKit';
import { QuickCards } from '../host/QuickCards';
import { BackgroundCards } from '../host/BackgroundCards';

interface CardMessage { lifelogQuick?: string; params?: CardMessage; }

export default class TimerFormAbility extends FormExtensionAbility {
  onAddForm(want: Want): formBindingData.FormBindingData {
    const cards = new QuickCards(this.context.filesDir);
    const name = want.parameters?.[formInfo.FormParam.NAME_KEY];
    const kind = name === 'LifeLogHabits' ? 'habits' : name === 'LifeLogHabit' ? 'habit' : name === 'LifeLogSchedule' ? 'schedule' : name === 'LifeLogNote' ? 'note' : name === 'LifeLogStatistics' ? 'statistics' : 'timer';
    const id = String(want.parameters?.[formInfo.FormParam.IDENTITY_KEY] || '');
    const dimension = Number(want.parameters?.[formInfo.FormParam.DIMENSION_KEY]);
    cards.register(id, kind, dimension === formInfo.FormDimension.Dimension_2_2 ? 1 :
      dimension === formInfo.FormDimension.Dimension_4_4 ? 4 : 2);
    return formBindingData.createFormBindingData(cards.data(id));
  }
  onUpdateForm(formId: string): void {
    const cards = new QuickCards(this.context.filesDir);
    formProvider.updateForm(formId, formBindingData.createFormBindingData(cards.data(formId))).catch(() => {});
    new BackgroundCards(this.context.filesDir).run().catch(() => {});
  }
  onFormEvent(formId: string, message: string): void {
    try {
      const parsed = JSON.parse(message) as CardMessage;
      const value = parsed.lifelogQuick || parsed.params?.lifelogQuick || '';
      // Only opaque mutation tokens are accepted; arbitrary navigation cannot
      // start a UIAbility from a background card message.
      if (/^(habit:)?[0-9a-f-]{36}$/i.test(value))
        new BackgroundCards(this.context.filesDir).run(value).catch(() => {});
    } catch (_) {}
  }
  onRemoveForm(formId: string): void { new QuickCards(this.context.filesDir).remove(formId); }
}
