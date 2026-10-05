use tauri::{
    plugin::{Builder, TauriPlugin},
    Manager, Runtime,
};
mod error;
mod mobile;
pub use error::{Error, Result};
pub use mobile::TimeflowMobile;

pub trait TimeflowMobileExt<R: Runtime> {
    fn timeflow_mobile(&self) -> &TimeflowMobile<R>;
}
impl<R: Runtime, T: Manager<R>> TimeflowMobileExt<R> for T {
    fn timeflow_mobile(&self) -> &TimeflowMobile<R> {
        self.state::<TimeflowMobile<R>>().inner()
    }
}
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("timeflow-mobile")
        .setup(|app, api| {
            app.manage(mobile::init(app, api)?);
            Ok(())
        })
        .build()
}
