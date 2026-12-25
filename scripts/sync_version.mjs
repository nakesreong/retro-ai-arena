#!/usr/bin/env node
// Single-source-of-truth version synchronizer, bumper & drift checker for Retro AI Console.
// Usage:
//   node scripts/sync_version.mjs              # sync all docs/manifests from package.json
//   node scripts/sync_version.mjs 39.0.0       # set package.json to 39.0.0 and sync all files
//   node scripts/sync_version.mjs --bump-minor # increment minor (X.(Y+1).0) and sync all files
//   node scripts/sync_version.mjs --bump-major # increment major ((X+1).0.0) and sync all files
//   node scripts/sync_version.mjs --bump-patch # increment patch (X.Y.(Z+1)) and sync all files
//   node scripts/sync_version.mjs --auto-ci    # CI mode: keep manual bump if pkg > last git tag,
//                                              # otherwise auto-increment minor from max(pkg, lastTag)
//   node scripts/sync_version.mjs --check      # verify zero version drift across repo (CI-safe)

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const args = process.argv.slice(2);
const checkOnly = args.includes("--check");
const autoCi = args.includes("--auto-ci");
const bumpMajor = args.includes("--bump-major");
const bumpMinor = args.includes("--bump-minor");
const bumpPatch = args.includes("--bump-patch");
const explicitVerArg = args.find((a) => !a.startsWith("-")) || null;

function parseSemver(ver) {
  const m = String(ver || "").trim().replace(/^v/i, "").match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

function formatSemver([maj, min, pat]) {
  return `${maj}.${min}.${pat}`;
}

function getLatestGitSemverTag() {
  try {
    const out = execFileSync("git", ["tag", "--list", "v*", "--sort=-v:refname"], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    });
    const tags = out
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const tag of tags) {
      const parsed = parseSemver(tag);
      if (parsed) return formatSemver(parsed);
    }
  } catch {
    // Git not available or no tags yet
  }
  return null;
}

const pkgPath = path.join(ROOT, "package.json");
const pkgRaw = fs.readFileSync(pkgPath, "utf8");
const pkgEol = pkgRaw.includes("\r\n") ? "\r\n" : "\n";
const pkg = JSON.parse(pkgRaw);
const currentPkgVer = formatSemver(parseSemver(pkg.version) || [1, 0, 0]);

let targetVer = currentPkgVer;
let reason = "sync";

if (explicitVerArg) {
  const parsed = parseSemver(explicitVerArg);
  if (!parsed) {
    console.error(`Invalid SemVer "${explicitVerArg}". Expected X.Y.Z (e.g. 39.0.0).`);
    process.exit(2);
  }
  targetVer = formatSemver(parsed);
  reason = "explicit";
} else if (bumpMajor) {
  const [maj] = parseSemver(currentPkgVer);
  targetVer = `${maj + 1}.0.0`;
  reason = "bump-major";
} else if (bumpMinor) {
  const [maj, min] = parseSemver(currentPkgVer);
  targetVer = `${maj}.${min + 1}.0`;
  reason = "bump-minor";
} else if (bumpPatch) {
  const [maj, min, pat] = parseSemver(currentPkgVer);
  targetVer = `${maj}.${min}.${pat + 1}`;
  reason = "bump-patch";
} else if (autoCi) {
  const lastTagVer = getLatestGitSemverTag();
  if (lastTagVer && compareSemver(currentPkgVer, lastTagVer) > 0) {
    // Manual major/minor bump was already committed in package.json — honor it without double-bumping!
    targetVer = currentPkgVer;
    reason = `manual-bump-above-tag(v${lastTagVer})`;
  } else {
    const baseVer = lastTagVer && compareSemver(lastTagVer, currentPkgVer) > 0 ? lastTagVer : currentPkgVer;
    const [maj, min] = parseSemver(baseVer);
    targetVer = `${maj}.${min + 1}.0`;
    reason = `auto-minor(from ${baseVer})`;
  }
}

const [maj, min, pat] = parseSemver(targetVer);
const shortVer = pat === 0 ? `v${maj}.${min}` : `v${targetVer}`;
const tagName = `v${targetVer}`;

if (!checkOnly && targetVer !== pkg.version) {
  pkg.version = targetVer;
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2).replace(/\n/g, pkgEol) + pkgEol, "utf8");
}

const targets = [
  {
    rel: "package-lock.json",
    transform: (txt) => {
      const eol = txt.includes("\r\n") ? "\r\n" : "\n";
      const json = JSON.parse(txt);
      json.version = targetVer;
      if (json.packages && json.packages[""]) json.packages[""].version = targetVer;
      return JSON.stringify(json, null, 2).replace(/\n/g, eol) + eol;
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

const drifted = [];
const updated = targetVer !== currentPkgVer && !checkOnly ? ["package.json"] : [];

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

if (process.env.GITHUB_OUTPUT && !checkOnly) {
  const ghOut = [
    `version=${targetVer}`,
    `short_version=${shortVer}`,
    `tag=${tagName}`,
    `reason=${reason}`
  ].join("\n") + "\n";
  fs.appendFileSync(process.env.GITHUB_OUTPUT, ghOut, "utf8");
}

if (checkOnly) {
  if (drifted.length > 0) {
    console.error(`Version drift detected against package.json (${targetVer} / ${shortVer}): ${drifted.join(", ")}`);
    process.exit(1);
  }
  console.log(`Version check OK: all files aligned to ${targetVer} (${shortVer}).`);
} else {
  console.log(
    updated.length > 0
      ? `Version ${targetVer} (${shortVer}) [${reason}] -> updated: ${updated.join(", ")}`
      : `All files already aligned to ${targetVer} (${shortVer}) [${reason}].`
  );
}
