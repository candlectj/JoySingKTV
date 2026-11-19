import fs from "node:fs";
import path from "node:path";

const enPath = path.resolve("src/i18n/locales/en.json");
const zhPath = path.resolve("src/i18n/locales/zh-TW.json");

const en = JSON.parse(fs.readFileSync(enPath, "utf8"));
const zh = JSON.parse(fs.readFileSync(zhPath, "utf8"));

function flattenKeys(obj, prefix = "") {
  const keys = [];
  for (const [key, value] of Object.entries(obj)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      keys.push(...flattenKeys(value, fullKey));
    } else {
      keys.push(fullKey);
    }
  }
  return keys.sort();
}

const enKeys = flattenKeys(en);
const zhKeys = flattenKeys(zh);

const missingInZh = enKeys.filter((k) => !zhKeys.includes(k));
const missingInEn = zhKeys.filter((k) => !enKeys.includes(k));

if (missingInZh.length > 0 || missingInEn.length > 0) {
  console.error("i18n key parity check failed!");
  if (missingInZh.length > 0) {
    console.error("Missing in zh-TW.json:", missingInZh);
  }
  if (missingInEn.length > 0) {
    console.error("Missing in en.json:", missingInEn);
  }
  process.exit(1);
}

console.log(`i18n key parity check passed (${enKeys.length} keys).`);
