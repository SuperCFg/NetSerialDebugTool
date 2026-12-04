#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const version = process.argv[2];
if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
  console.error("Usage: node scripts/set-version.mjs X.Y.Z");
  process.exit(2);
}

const root = process.cwd();
const filePath = (relative) => join(root, relative);
const read = (relative) => readFileSync(filePath(relative), "utf8");
const write = (relative, content) => {
  writeFileSync(filePath(relative), content, "utf8");
  console.log("  " + relative);
};
const replaceOne = (text, pattern, replacement, label) => {
  if (!pattern.test(text)) throw new Error("version field not found: " + label);
  return text.replace(pattern, replacement);
};

const configFile = "build/config.yml";
write(configFile, replaceOne(
  read(configFile),
  /(^\s+version:\s*")[^"]*(")/m,
  "$1" + version + "$2",
  configFile + " info.version",
));

const windowsFile = "build/windows/info.json";
const windowsInfo = JSON.parse(read(windowsFile));
if (!windowsInfo.fixed || !windowsInfo.info) {
  throw new Error("unexpected structure: " + windowsFile);
}
windowsInfo.fixed.file_version = version;
windowsInfo.fixed.product_version = version;
for (const locale of Object.values(windowsInfo.info)) {
  locale.FileVersion = version;
  locale.ProductVersion = version;
}
write(windowsFile, JSON.stringify(windowsInfo, null, 2) + "\n");

for (const plistFile of ["build/darwin/Info.plist", "build/darwin/Info.dev.plist"]) {
  if (!existsSync(filePath(plistFile))) continue;
  let plist = read(plistFile);
  plist = replaceOne(
    plist,
    /(<key>CFBundleVersion<\/key>\s*<string>)[^<]*(<\/string>)/,
    "$1" + version + "$2",
    plistFile + " CFBundleVersion",
  );
  plist = replaceOne(
    plist,
    /(<key>CFBundleShortVersionString<\/key>\s*<string>)[^<]*(<\/string>)/,
    "$1" + version + "$2",
    plistFile + " CFBundleShortVersionString",
  );
  write(plistFile, plist);
}

const nfpmFile = "build/linux/nfpm/nfpm.yaml";
if (existsSync(filePath(nfpmFile))) {
  write(nfpmFile, replaceOne(
    read(nfpmFile),
    /(^\s*version:\s*")[^"]*(")/m,
    "$1" + version + "$2",
    nfpmFile + " version",
  ));
}

console.log("Version set to " + version);
