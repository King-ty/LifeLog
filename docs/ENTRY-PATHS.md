# 按日存放时间记录 · Daily entry files

每个有记录的 UTC 日期对应一个 `entries/YYYY/MM/DD.json`。文件内是按稳定 ID 排序的非空 JSON 数组，每条记录写在一行，不设条数阈值。以实际开始时刻为准，跨日记录只保存一次，显示和统计继续使用所选时区。其他集合保留原路径。开始时间应包含 `Z` 或明确的时区偏移。

Each UTC start date with entries has one `entries/YYYY/MM/DD.json` file. It contains a nonempty JSON array ordered by stable ID, one record per line, with no entry-count cutoff. An interval spanning midnight appears once. Display and reports still use the selected time zone. Other collections keep their paths. Include `Z` or an explicit offset in start times.

## 预览 · Preview

新版要求清单声明 `entry-days-v1`，日常读写不会转换旧目录。仅在旧版 `entries/YYYY/MM/<id>.json` 文件工作区上使用下列专用命令。先用旧端完成同步，解决冲突，关闭所有写入端并保留原始副本。先在副本上试跑。将 `DATA` 换成本机工作区目录。本机和已配置的 Git 分支是两个独立目标，各自预览、确认和核对。无远端时只处理本机。

Current clients require `entry-days-v1` in the manifest. The commands below explicitly convert the previous `entries/YYYY/MM/<id>.json` format. Finish syncing and resolving conflicts in the previous version, close all writers and keep an original copy. Rehearse on that copy. Replace `DATA` with the local workspace. Review and confirm the local directory and the configured Git branch separately. Offline users only need the local step.

```sh
timeflow --path DATA migrate-paths
timeflow --path DATA migrate-paths --git
```

查看 `moves` 中的新旧路径、`summary` 中的记录数、已删除数、计时器数和已结束的有效时长。若 `blocked` 为真，先核对 `duplicates` 中列出的所有版本。文件即便完全相同也不会自动删除。预览不写入记录或远端。

Review the paths in `moves` and the entry count, tombstones, running timers and elapsed milliseconds in `summary`. If `blocked` is true, inspect the paths in `duplicates`. Even byte-identical duplicates require review. Preview leaves records and the remote branch unchanged.

## 执行 · Apply

用同一次预览的 `version` 替换 `VERSION`。以下例子针对 Git 分支。处理本机目录时，使用本机预览的版本并去掉 `--git`。

Replace `VERSION` with the `version` from that preview. These examples target Git. For local files omit `--git` and use the local preview version.

```sh
timeflow --path DATA migrate-paths --git --apply --expect-review VERSION
```

加上 `--backup BEFORE.zip` 可先导出逻辑数据，保存失败就停止。转换时在 `.timeflow-local/path-backups/` 保存反向路径表和摘要，`backup` 为其标识。请将路径表和预览结果保留在本机。工具在临时浅仓库向原分支添加普通子提交，分支或工作区变化后必须重新预览。本机会核对旧的合并基线并保留未同步修改。旧提交对应的文件路径已经变化，下一次同步会重新核对远端。再次预览应显示零个移动，核对各目标的记录数和时长后，再用新版客户端恢复同步。

Optionally add `--backup BEFORE.zip` to export the logical data first. An export failure stops the operation. The local receipt under `.timeflow-local/path-backups/` contains paths and checksums. Keep the receipt, identified by `backup`, and preview output private. For Git, the tool creates a normal child commit from a temporary shallow checkout. Local conversion verifies the earlier merge base and preserves pending edits. The next sync rechecks the remote tree. Preview again after any change. Confirm zero remaining moves and matching counts and durations on each target. Resume syncing with upgraded clients.

## 回退 · Reverse

使用原执行结果的 `backup` 作为 `ID`。先预览反向操作，再用反向预览的版本确认。只有数据未变且能逐字节还原旧文件时才能回退。若旧文件曾手工调整排版，请保留原始副本。回退后需使用旧端。Git 历史保留。若异常中断后另有客户端改动文件，先保留工作区和反向路径表并核对变动，避免手动删除事务日志。

Use the original `backup` value as `ID`. Review the reversal and confirm with the new version. Reversal requires unchanged data and byte-for-byte reconstruction of the original files. Keep original copies of any hand-formatted files. A reversed workspace needs the previous client. It preserves Git history. If another client edits files during interrupted recovery, preserve both copies and inspect those edits before proceeding. Keep the recovery journal intact.

```sh
timeflow --path DATA migrate-paths --git --rollback ID
timeflow --path DATA migrate-paths --git --rollback ID --apply --expect-review REVERSE_VERSION
```
