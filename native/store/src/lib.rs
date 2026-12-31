//! Local workspace file store (snapshots, journaling, paged transfers, backups
//! and recording helpers) shared by the LifeLog GUI apps and the CLI. The
//! modules were moved verbatim out of `src-tauri/src`; they have no Tauri
//! dependency. Keep storage, journaling and file layout unchanged here.

pub mod archive_spool;
pub mod backups;
pub mod storage;

pub use backups::BackupInfo;
pub use storage::{
    CatalogRead, EntryPatch, FileSelection, ImportIndex, IndexPage, Snapshot, Store,
};
