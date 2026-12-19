use clap::Parser;
use project_ktv_lib::cli::HeadlessConfig;
use project_ktv_lib::runtime;

fn main() {
    let config = HeadlessConfig::parse();
    runtime::run_headless(config);
}
