# 迁移旧记录目录 · Entry path migration

LifeLog 保留已有目录。新增记录按开始时刻对应的 UTC 月份存放，界面仍按所选时区显示。修改一条记录的开始月份只移动这一条。需要整理更早的目录时，可单独运行以下命令。

LifeLog keeps existing paths. New entries use the UTC month of the recorded start time. Changing the display time zone leaves files in place. Use this optional command to organize older directories.

## 预览 · Preview

先让连接同一仓库的设备都升级到能读取两种目录的版本，完成同步并解决冲突。退出旧客户端，在备份副本上先试一次。把 `DATA` 换为本机数据工作区的目录。第一条命令只查看本机，第二条查看这个工作区配置的 Git 分支。每个目标都要单独预览。

Update devices that share the repository to a version that reads both layouts. Finish pending sync work, resolve conflicts, close older clients and rehearse on a copy. Replace `DATA` with the local data workspace. The first command inspects local files. The second inspects the configured Git branch. Review each target separately.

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

执行前请核对预览。加上 `--backup BEFORE.zip` 会先导出到一个新文件，保存失败就停止。不加时直接执行。工具会在 `.timeflow-local/path-backups/` 保存校验过的反向路径表和摘要，不复制记录内容。输出的 `backup` 沿用此前的回退标识。Git 在临时浅仓库复用原文件对象，以普通子提交更新原分支。工作区版本或分支已变化时，请重新预览。再次预览应显示零个移动。其他设备正常同步即可读取新路径。

A verified snapshot is stored in `.timeflow-local/path-backups/`. The output field `backup` identifies its filename without the `.json` extension. Keep this private, as it contains full records. Git reuses the original blobs in a temporary shallow repository and adds a normal child commit. Preview again if the workspace or branch changes. A second preview should show zero moves. Other devices pick up the new paths through regular sync.

## 回退 · Reverse

使用原执行结果的 `backup` 作为 `ID`。先预览反向操作，再用反向预览的版本确认。若业务数据已有变化，工具拒绝回退，以免覆盖新记录。Git 历史保留。若异常中断后另有客户端改动文件，先保留工作区和反向路径表并核对变动，避免手动删除事务日志。

Use the original `backup` value as `ID`. Review the reversal and confirm with the new version. Reversal stops if record content has changed. It preserves Git history. If another client edits files during interrupted recovery, preserve both copies and inspect those edits before proceeding. Keep the recovery journal intact.

```sh
timeflow --path DATA migrate-paths --git --rollback ID
timeflow --path DATA migrate-paths --git --rollback ID --apply --expect-review REVERSE_VERSION
```
