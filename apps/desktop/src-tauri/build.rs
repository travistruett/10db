fn main() {
    // An app manifest makes every app command ACL-checked, so each window's capability names the
    // commands it may call; the preview's remote capability may call only the pick channel's.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "daemon_connection",
            "host_state",
            "save_host",
            "select_host",
            "reject_host_token",
            "remove_host",
            "startup_status",
            "open_sidecar_log",
            "retry_daemon_start",
            "update_tray",
            "open_app_page",
            "dictation_start",
            "dictation_stop",
            "dictation_cancel",
            "open_web_link",
            "pick_files_or_folders",
            "read_picked_file",
            "open_preview",
            "drop_preview_picks",
            "flash_preview_pick",
            "close_preview",
            "preview_copies",
            "preview_target",
            "add_pick",
            "remove_pick",
            "show_composer",
            "preview_dictation",
            "tidied_preview_words",
        ]),
    ))
    .expect("the Tauri build step failed");
}
