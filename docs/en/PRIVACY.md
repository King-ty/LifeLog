**[简体中文](../zh-CN/PRIVACY.md)**

# Data and privacy

This guide describes the development version of LifeLog. Check the origin of third-party builds. See also the [app privacy policy in Chinese](../../public/privacy.html).

## What stays on your device

You can track time, plan, write notes, search and review without a LifeLog account. The web app uses browser site storage. Installed apps use local storage. The app includes no advertising, behavior tracking or developer-operated collection service. Browsers, operating systems, hosting providers and stores have their own logging and diagnostics policies.

A timer started while the app is checking records, restoring or downloading its first workspace stays on this device until the workspace is ready. Temporary timers are excluded from exports and sync until converted. Clearing site storage or uninstalling can remove them. A restored workspace stays offline until you reconnect.

Saved activity templates go into backups and configured sync repositories. Recommendations, hidden suggestions, pin order, widget bindings, layout and notification preferences stay local. An optional device name is a local setting, but new timers include that name in their data. It can travel in backups and sync. Clearing the setting leaves names on earlier records intact.

## What leaves your device

When you opt in to sync, the app sends the workspace to the GitHub or Gitee repository you select. The CLI uses your configured Git remote. Confirm the destination and visibility before uploading. The app checks provider metadata. Verify permissions yourself when visibility is unknown. Anyone with access can read records and notes. External help and configuration links open the relevant site.

**Workspace files, Git history and ZIP backups contain readable data.** LifeLog does not provide end-to-end encryption. Keep the data repository private, use device locks and disk protection, and store exported files safely.

## Agent access

The [LifeLog skill](AGENT-SKILL.md) uses the local CLI. Your agent and its model provider may receive conversations, command arguments and returned records. Review client permissions and provider policies. Authorize only the required directory, dates and actions. Ask for totals alone when possible.

An agent must ask before acting on a suggestion. Refusal, cancellation or silence means no write. The CLI trusts the caller's `confirmed` flag and cannot verify human consent. Keep command approvals enabled. The latest 128 successful request receipts stay in local transaction metadata. They include identifiers, a digest, operations, result IDs and relevant times, without record text. Receipts are excluded from Git and ZIP. Approved entries follow normal backup and sync settings.

## Credentials and caches

Native clients use platform credential storage. A browser saves a remembered token in site storage. Pages on the same origin can share that storage even under different paths. On shared origins, avoid remembering tokens or use a dedicated domain. Tokens are excluded from workspace JSON, full backups and Git data files.

Installed clients prefer HTTPS Git and can use provider APIs for visibility and fallback. Device caches may contain files, previous versions and pending uploads. Repository configuration contains no stored token. Clearing the app's Git cache preserves local work, pending changes and necessary merge data.

## Permissions

- Network access supports the sync service you configure. Recording works offline.
- Notifications and exact alarms deliver reminders you enable. Enhanced Android reminders are optional. Timing itself requires neither continuous recording from a microphone, location tracking nor a permanent background process.
- System file pickers let you choose import and export locations without scanning unrelated files.
- Widgets share local snapshots and queued actions with the host. Notifications and widgets show full details by default. Concise mode hides activity and note text. Private mode limits details to generic status or duration. Check for delayed refreshes on [widgets and lock screens](WIDGETS.md).

## Backups, deletion and support

A [full backup](INSTALL.md#backups) may also contain repository and branch identifiers, merge bases, deletion markers, conflict candidates and unconfirmed uploads. Review the destination before reconnecting after restore. Recover deleted items in Trash. Deleting a record does not erase earlier Git commits, exported copies or copies on other devices.

Disconnect in settings and remove saved tokens. Revoke access through the provider as well. Issues are public. Use synthetic records, redact private addresses and identifiers, and keep logs, credentials and personal backups private. For sensitive reports follow the [security policy](../../SECURITY.md).
