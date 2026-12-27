import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import * as esbuild from "esbuild";

const EXTENSION_ROOT = path.resolve(import.meta.dirname, "..");
const DEFAULT_OUT_DIR = path.join(EXTENSION_ROOT, "dist");

function globToRegex(glob) {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, "[^/]*");
  return new RegExp(`^${escaped}$`);
}

function collectFilesRecursive(dir, baseDir = dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFilesRecursive(fullPath, baseDir));
    } else if (entry.isFile()) {
      results.push({
        fullPath,
        relPath: path.relative(baseDir, fullPath).split(path.sep).join("/"),
      });
    }
  }
  return results;
}

/**
 * Validates a built MV3 extension directory against manifest integrity,
 * web_accessible_resources coverage, and strict MV3 CSP (no eval/new Function/inline script).
 * @param {string} outDir
 * @returns {{ manifestTargetsChecked: number, contentFilesChecked: number, totalFilesScanned: number }}
 */
export function validateDistBundle(outDir = DEFAULT_OUT_DIR) {
  const manifestPath = path.join(outDir, "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Missing manifest.json in ${outDir}`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

  const requiredPaths = [];
  if (manifest.background?.service_worker) {
    requiredPaths.push(manifest.background.service_worker);
  }
  for (const cs of manifest.content_scripts ?? []) {
    for (const jsFile of cs.js ?? []) {
      requiredPaths.push(jsFile);
    }
  }
  if (manifest.action?.default_popup) {
    requiredPaths.push(manifest.action.default_popup);
  }
  for (const iconPath of Object.values(manifest.icons ?? {})) {
    requiredPaths.push(iconPath);
  }
  for (const iconPath of Object.values(manifest.action?.default_icon ?? {})) {
    requiredPaths.push(iconPath);
  }

  for (const relPath of requiredPaths) {
    const targetPath = path.join(outDir, relPath);
    if (!fs.existsSync(targetPath)) {
      throw new Error(`Manifest target missing in dist: ${relPath}`);
    }
  }

  const requiredGuidePaths = [
    "src/guide/guide.html",
    "src/guide/guide.js",
    "src/guide/guide.css",
  ];
  for (const relPath of requiredGuidePaths) {
    const targetPath = path.join(outDir, relPath);
    if (!fs.existsSync(targetPath)) {
      throw new Error(`Guide bundle target missing in dist: ${relPath}`);
    }
  }

  const warResources = (manifest.web_accessible_resources ?? []).flatMap((entry) => entry.resources ?? []);
  const warMatchers = warResources.map(globToRegex);
  const contentDir = path.join(outDir, "src", "content");
  const contentFiles = collectFilesRecursive(contentDir, outDir).filter((f) => f.relPath.endsWith(".js"));

  for (const file of contentFiles) {
    const matchesWar = warMatchers.some((re) => re.test(file.relPath));
    if (!matchesWar) {
      throw new Error(`Content bundle file not covered by web_accessible_resources: ${file.relPath}`);
    }
  }

  const swPath = path.join(outDir, manifest.background?.service_worker ?? "src/background/service-worker.js");
  const swCode = fs.readFileSync(swPath, "utf8");
  if (/\bimport\s*\(/.test(swCode)) {
    throw new Error("Dynamic import() detected in bundled service-worker.js");
  }
  if (/\bfrom\s*["']\.\.?\//.test(swCode) || /\bimport\s*["']\.\.?\//.test(swCode)) {
    throw new Error("External relative import detected in bundled service-worker.js");
  }

  const allFiles = collectFilesRecursive(outDir);
  let scanned = 0;
  for (const file of allFiles) {
    if (file.relPath.endsWith(".js")) {
      scanned++;
      const code = fs.readFileSync(file.fullPath, "utf8");
      if (/\beval\s*\(/.test(code)) {
        throw new Error(`CSP violation: eval() found in ${file.relPath}`);
      }
      if (/\bnew\s+Function\s*\(/.test(code)) {
        throw new Error(`CSP violation: new Function() found in ${file.relPath}`);
      }
    } else if (file.relPath.endsWith(".html")) {
      scanned++;
      const html = fs.readFileSync(file.fullPath, "utf8");
      if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(html)) {
        throw new Error(`CSP violation: inline <script> found in ${file.relPath}`);
      }
      if (/\son[a-z]+\s*=/i.test(html)) {
        throw new Error(`CSP violation: inline event handler found in ${file.relPath}`);
      }
    }
  }

  return {
    manifestTargetsChecked: requiredPaths.length,
    contentFilesChecked: contentFiles.length,
    totalFilesScanned: scanned,
  };
}

/**
 * Builds the Chrome MV3 production bundle into outDir using esbuild.
 * @param {{ outDir?: string, minify?: boolean, writeMetafile?: boolean }} [options]
 */
export async function buildExtension({
  outDir = DEFAULT_OUT_DIR,
  minify = true,
  writeMetafile = false,
} = {}) {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const src = (rel) => path.join(EXTENSION_ROOT, "src", rel);
  const out = (rel) => path.join(outDir, rel);

  const baseOptions = {
    bundle: true,
    platform: "browser",
    target: ["chrome112"],
    sourcemap: false,
    legalComments: "none",
    treeShaking: true,
    metafile: true,
    minify,
  };

  const [swRes, popupJsRes, popupCssRes, guideJsRes, guideCssRes, contentLoaderRes, contentMainRes] = await Promise.all([
    esbuild.build({
      ...baseOptions,
      entryPoints: [src("background/service-worker.js")],
      outfile: out("src/background/service-worker.js"),
      format: "esm",
      splitting: false,
    }),
    esbuild.build({
      ...baseOptions,
      entryPoints: [src("popup/popup.js")],
      outfile: out("src/popup/popup.js"),
      format: "esm",
      splitting: false,
    }),
    esbuild.build({
      ...baseOptions,
      entryPoints: [src("popup/popup.css")],
      outfile: out("src/popup/popup.css"),
    }),
    esbuild.build({
      ...baseOptions,
      entryPoints: [src("guide/guide.js")],
      outfile: out("src/guide/guide.js"),
      format: "esm",
      splitting: false,
    }),
    esbuild.build({
      ...baseOptions,
      entryPoints: [src("guide/guide.css")],
      outfile: out("src/guide/guide.css"),
    }),
    esbuild.build({
      ...baseOptions,
      entryPoints: [src("content/content.js")],
      outfile: out("src/content/content.js"),
      format: "iife",
      splitting: false,
    }),
    esbuild.build({
      ...baseOptions,
      entryPoints: [src("content/content-main.js")],
      outdir: out("src/content"),
      format: "esm",
      splitting: true,
      chunkNames: "[name]-[hash]",
    }),
  ]);

  fs.copyFileSync(path.join(EXTENSION_ROOT, "manifest.json"), out("manifest.json"));
  fs.mkdirSync(out("src/popup"), { recursive: true });
  fs.copyFileSync(src("popup/popup.html"), out("src/popup/popup.html"));
  fs.mkdirSync(out("src/guide"), { recursive: true });
  fs.copyFileSync(src("guide/guide.html"), out("src/guide/guide.html"));
  fs.cpSync(path.join(EXTENSION_ROOT, "public/icons"), out("public/icons"), { recursive: true });

  if (writeMetafile) {
    fs.writeFileSync(
      out("meta.json"),
      JSON.stringify(
        {
          serviceWorker: swRes.metafile,
          popupJs: popupJsRes.metafile,
          popupCss: popupCssRes.metafile,
          guideJs: guideJsRes.metafile,
          guideCss: guideCssRes.metafile,
          contentLoader: contentLoaderRes.metafile,
          contentMain: contentMainRes.metafile,
        },
        null,
        2
      )
    );
  }

  const validation = validateDistBundle(outDir);

  const sizes = {
    "src/background/service-worker.js": fs.statSync(out("src/background/service-worker.js")).size,
    "src/popup/popup.js": fs.statSync(out("src/popup/popup.js")).size,
    "src/popup/popup.css": fs.statSync(out("src/popup/popup.css")).size,
    "src/guide/guide.js": fs.statSync(out("src/guide/guide.js")).size,
    "src/guide/guide.css": fs.statSync(out("src/guide/guide.css")).size,
    "src/content/content.js": fs.statSync(out("src/content/content.js")).size,
    "src/content/content-main.js": fs.statSync(out("src/content/content-main.js")).size,
  };

  return { outDir, sizes, validation };
}

const entryHref = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : "";
if (import.meta.url === entryHref) {
  const result = await buildExtension();
  console.log("MV3 esbuild production bundle created:", result.outDir);
  for (const [label, bytes] of Object.entries(result.sizes)) {
    console.log(`  ${label}: ${(bytes / 1024).toFixed(2)} KB (${bytes} B)`);
  }
  console.log(
    `Validated ${result.validation.manifestTargetsChecked} manifest targets, ` +
      `${result.validation.contentFilesChecked} content JS files, ` +
      `${result.validation.totalFilesScanned} total JS/HTML files.`
  );
}
