**[简体中文](../zh-CN/WIDGETS.md)**

# Widgets and reminders

Add LifeLog from the home screen or desktop widget picker after opening your workspace in the app. Depending on your platform you can track time, check upcoming events, write a note, or check in on today's habits or a single habit. If LifeLog is missing, check [platform and signing requirements](INSTALL.md). The public Mac app offers a menu bar shortcut and a compact window.

## Track several activities

On Android and HarmonyOS, use the stats and recording card to switch between active timers. On iOS and macOS you can also add a dedicated running timers widget.

- Small, medium and large widgets show up to one, two and four timers. This limit only affects the display. Newer timers appear first. Pin an activity on the home screen to keep it first on this device. Tap the remaining count to see all of today's timers.
- Tap the stop button for one row to end just that activity, including one synced from another device. The button checks the workspace, record ID and original start time. Reordering cannot change its target. Stale buttons for edited, deleted or completed entries can't stop a different timer. Resolve conflicts in the app.
- Bind a template to start it with one tap. When a timer is active, a template marked **+** starts a parallel activity. Pins and bindings stay on this device. Allow time for a refresh after changing templates or workspaces.
- For timers shorter than a minute or a stop time earlier than the start, open the app to review the activity, device and times. The original tap time is kept, even after repeated taps on iOS. Confirm each pending stop separately.
- Choose full, concise or private display for notifications and widgets independently. Full details are the default and may show the source device name. Concise mode hides activity and note text. Private mode limits the display to generic status or duration. Check that the system has actually refreshed the widget or lock screen.

## How each platform updates

| Platform | Behavior |
| --- | --- |
| Android | AppWidget and RemoteViews save timer changes and check-ins through short background actions. Configuration and editing open the app. |
| HarmonyOS | ArkTS cards use shared transactions and durable action receipts. |
| macOS | WidgetKit queues actions in a bounded inbox. The host can launch in the background to commit them and request a refresh. |
| iOS 17+ | The extension uses JavaScriptCore, Rust and the shared App Group. It commits only against the expected version. Credentials remain in the app Keychain. The widget does not access Git or sync in the background. |

Apple systems schedule WidgetKit refreshes. Matching host and extension signing and App Groups are required. Unchanged snapshots avoid extra refresh requests. A saved start time lets the app calculate duration after reopening without continuous network or background activity. Displayed seconds can lag. The [monthly index](ARCHITECTURE.md#monthly-index) locates running timers and lets storage rebuild only damaged or missing months.

## If a reminder fails to appear

Check notification permission, Focus or Do Not Disturb, lock screen settings and vendor restrictions. Android exact, on-time and enhanced reminders require opt-in. HarmonyOS proxy reminders need the corresponding capability and signing. macOS and iOS use system notifications. Successful scheduling does not guarantee a visible banner. See [platform builds](BUILD.md).
