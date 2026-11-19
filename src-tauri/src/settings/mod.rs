use std::path::PathBuf;

/// Returns the default media directory for downloaded karaoke videos.
pub fn default_media_dir(app_data_dir: &PathBuf) -> PathBuf {
    app_data_dir.join("media")
}
