use serde::de::DeserializeOwned;
use serde_json::Value;
use tauri::{
    plugin::{PluginApi, PluginHandle},
    AppHandle, Runtime,
};

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_timeflow_mobile);

pub fn init<R: Runtime, C: DeserializeOwned>(
    _app: &AppHandle<R>,
    api: PluginApi<R, C>,
) -> crate::Result<TimeflowMobile<R>> {
    #[cfg(target_os = "android")]
    let handle = api.register_android_plugin("app.timeflow.mobilehost", "TimeFlowPlugin")?;
    #[cfg(target_os = "ios")]
    let handle = api.register_ios_plugin(init_plugin_timeflow_mobile)?;
    Ok(TimeflowMobile(handle))
}

pub struct TimeflowMobile<R: Runtime>(PluginHandle<R>);
impl<R: Runtime> TimeflowMobile<R> {
    pub fn perform(&self, payload: Value) -> crate::Result<Value> {
        self.0
            .run_mobile_plugin("perform", payload)
            .map_err(Into::into)
    }
}
