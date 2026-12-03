import { spawnSync } from "node:child_process";
import path from "node:path";

const extraArgs = process.argv.slice(2);

if (extraArgs.includes("--help") || extraArgs.includes("-h")) {
  console.log(`Usage: node scripts/trivy-scan.mjs [trivy-fs-options...]

Runs a Trivy filesystem scan (vulnerabilities, secrets, misconfigurations)
against the repository root, skipping build and dependency cache directories.

Environment variables:
  TRIVY_SCANNERS   Comma-separated scanners (default: "vuln,secret,misconfig")
  TRIVY_SEVERITY   Comma-separated severities (default: "HIGH,CRITICAL")
  TRIVY_EXIT_CODE  Exit code when findings are detected (default: "1")

Examples:
  npm run scan:trivy
  npm run scan:trivy -- --severity MEDIUM,HIGH,CRITICAL
  npm run scan:trivy -- --format sarif --output trivy-results.sarif
`);
  process.exit(0);
}

const versionCheck = spawnSync("trivy", ["--version"], { stdio: "ignore" });
if (versionCheck.error) {
  if (versionCheck.error.code === "ENOENT") {
    console.error("Error: 'trivy' CLI was not found on PATH.");
    console.error("Install Trivy and try again:");
    console.error("  Windows: winget install AquaSecurity.Trivy  (or: scoop install trivy / choco install trivy)");
    console.error("  macOS:   brew install trivy");
    console.error("  Linux:   https://trivy.dev/latest/getting-started/installation/");
  } else {
    console.error(`Error: Failed to execute 'trivy': ${versionCheck.error.message}`);
  }
  process.exit(1);
}

const scanners = process.env.TRIVY_SCANNERS || "vuln,secret,misconfig";
const severity = process.env.TRIVY_SEVERITY || "HIGH,CRITICAL";
const exitCode = process.env.TRIVY_EXIT_CODE || "1";

const skipDirs = ["node_modules", "src-tauri/target", "dist", ".git"];

const args = [
  "fs",
  "--scanners",
  scanners,
  "--severity",
  severity,
  "--exit-code",
  exitCode,
  ...skipDirs.flatMap((dir) => ["--skip-dirs", dir]),
  ...extraArgs,
  path.resolve("."),
];

console.log(`Running: trivy ${args.join(" ")}`);
const result = spawnSync("trivy", args, { stdio: "inherit" });

if (result.error) {
  console.error(`Error running trivy: ${result.error.message}`);
  process.exit(1);
}

process.exit(result.status ?? 1);
