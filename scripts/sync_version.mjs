#!/usr/bin/env node
// Single-source-of-truth version synchronizer & drift checker for Retro AI Console.
// Usage:
//   node scripts/sync_version.mjs            # sync all docs/manifests from package.json
//   node scripts/sync_version.mjs 38.7.0     # bump package.json to 38.7.0 and sync all files
//   node scripts/sync_version.mjs --check    # verify zero version drift across repo (CI-safe)

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const args = process.argv.slice(2);
const checkOnly = args.includes("--check");
const newVerArg = args.find((a) => !a.startsWith("-")) || null;

const pkgPath = path.join(ROOT, "package.json");
const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));

if (newVerArg) {
  if (!/^\d+\.\d+\.\d+$/.test(newVerArg)) {
    console.error(`Invalid SemVer "${newVerArg}". Expected X.Y.Z (e.g. 38.6.0).`);
    process.exit(2);
  }
  if (!checkOnly) {
    pkg.version = newVerArg;
    fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n", "utf8");
  }
}

const fullVer = newVerArg || pkg.version;
const [maj, min, pat] = fullVer.split(".");
const shortVer = pat === "0" ? `v${maj}.${min}` : `v${fullVer}`;

const targets = [
  {
    rel: "package-lock.json",
    transform: (txt) => {
      const json = JSON.parse(txt);
      json.version = fullVer;
      if (json.packages && json.packages[""]) json.packages[""].version = fullVer;
      return JSON.stringify(json, null, 2) + "\n";
    }
  },
  {
    rel: "public/index.html",
    transform: (txt) =>
      txt.replace(
        /(<span id="app-version-badge"[^>]*>)v[\d.]+(<\/span>)/,
        `$1${shortVer}$2`
      )
  },
  {
    rel: "README.md",
    transform: (txt) =>
      txt.replace(
        /^(# Retro AI Console \(`)v[\d.]+(`\))/m,
        `$1${shortVer}$2`
      )
  },
  {
    rel: "agent_skill/SKILL.md",
    transform: (txt) =>
      txt.replace(
        /^(# Retro AI Arena — Live AI Partner Skill \()v[\d.]+/m,
        `$1${shortVer}`
      )
  },
  {
    rel: "agent_skill/FAST_PILOT_SKILL.md",
    transform: (txt) =>
      txt.replace(
        /^(# Fast Sensory & Reflex Pilot Skill \([^)]*— )v[\d.]+(\))/m,
        `$1${shortVer}$2`
      )
  },
  {
    rel: ".agents/AGENTS.md",
    transform: (txt) =>
      txt.replace(
        /^(# Retro AI Console — Workspace Agent Guide \()v[\d.]+/m,
        `$1${shortVer}`
      )
  }
];

let drifted = [];
let updated = [];

for (const t of targets) {
  const fullPath = path.join(ROOT, t.rel);
  if (!fs.existsSync(fullPath)) continue;
  const before = fs.readFileSync(fullPath, "utf8");
  const after = t.transform(before);
  if (after !== before) {
    if (checkOnly) {
      drifted.push(t.rel);
    } else {
      fs.writeFileSync(fullPath, after, "utf8");
      updated.push(t.rel);
    }
  }
}

if (checkOnly) {
  if (drifted.length > 0) {
    console.error(`Version drift detected against package.json (${fullVer} / ${shortVer}): ${drifted.join(", ")}`);
    process.exit(1);
  }
  console.log(`Version check OK: all files aligned to ${fullVer} (${shortVer}).`);
} else {
  console.log(
    updated.length > 0
      ? `Synced version ${fullVer} (${shortVer}) -> updated: ${updated.join(", ")}`
      : `All files already aligned to ${fullVer} (${shortVer}).`
  );
}
