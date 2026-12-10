//! 应用内更新命令（薄包装，实现见 `lighttier-desktop`）。

#[tauri::command]
pub async fn launch_update_installer(
    app: tauri::AppHandle,
    installer: String,
    allow_single_source: Option<bool>,
    confirmed_digest: Option<String>,
    mirror_bases: Option<Vec<String>>,
) -> Result<(), String> {
    let mirror_bases = mirror_bases.unwrap_or_default();
    lighttier_desktop::update::launch_update_installer(
        &app,
        &installer,
        allow_single_source.unwrap_or(false),
        confirmed_digest.as_deref(),
        &mirror_bases,
    )
    .await
}