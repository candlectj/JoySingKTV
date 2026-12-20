#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use clap::Parser;
use project_ktv_lib::cli::{has_headless_flag, HeadlessConfig};

fn main() {
    if has_headless_flag() {
        let config = HeadlessConfig::parse();
        project_ktv_lib::runtime::run_headless(config);
    } else {
        project_ktv_lib::run();
    }
}
