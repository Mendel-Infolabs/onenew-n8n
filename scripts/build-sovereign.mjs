#!/usr/bin/env node
/**
 * Reproducible offline-first builder for Sovereign n8n (`ONENEW_N8N_DIR`).
 *
 * 1. Resolves the hash-pinned base n8n@2.50.6 engine in `~/.onenew-local/engines`.
 * 2. Symlinks root `node_modules` to the pinned engine's `node_modules` and mirrors
 *    nested `n8n/node_modules` overrides into `packages/cli/node_modules`.
 * 3. Seeds `packages/cli/dist` from the verified 2.50.6 dist baseline, then compiles
 *    all Sovereign `packages/cli/src` customizations (`abstract-server.ts`, `server.ts`,
 *    `load-nodes-and-credentials.ts`, `task-runner-module.ts`, `deprecation.service.ts`,
 *    `sovereign/sovereign-bootstrap.service.ts`) with TypeScript (`emitDecoratorMetadata`).
 * 4. Compiles `@onenew/n8n-nodes-sovereign` (`TriuneAi`, `OneMemDb`, `SovereignOps`) and
 *    links it into `packages/cli/node_modules/@onenew/n8n-nodes-sovereign`.
 */

import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

function findTypeScript() {
  const candidates = [
    process.env.ONENEW_TYPESCRIPT_PATH,
    path.resolve(repoRoot, '..', 'sovereign-server', 'node_modules', 'typescript'),
    path.resolve(repoRoot, '..', '..', 'node_modules', 'typescript'),
    'typescript',
  ].filter(Boolean);

  const req = createRequire(import.meta.url);
  for (const candidate of candidates) {
    try {
      return req(candidate);
    } catch {
      // try next
    }
  }
  throw new Error('Could not locate local `typescript` compiler module.');
}

function findPinnedEngineDir() {
  const enginesRoot = process.env.ONENEW_ENGINES_DIR || path.join(os.homedir(), '.onenew-local', 'engines');
  if (!existsSync(enginesRoot)) {
    throw new Error(`OneNew engines directory not found: ${enginesRoot}`);
  }
  const matches = readdirSync(enginesRoot)
    .filter((name) => name.startsWith('n8n-2.50.6-'))
    .map((name) => path.join(enginesRoot, name))
    .filter((dir) => existsSync(path.join(dir, 'node_modules', 'n8n', 'dist')));

  if (!matches.length) {
    throw new Error(`No installed n8n-2.50.6-* engine found in ${enginesRoot}. Run n8n-serve.sh --install-only first.`);
  }
  return matches.sort().at(-1);
}

function rewriteAtAliases(jsCode, outJsPath, distRoot) {
  return jsCode.replace(/(["'])@\/([^"']+)\1/g, (_full, quote, subPath) => {
    const targetAbs = path.join(distRoot, subPath);
    let rel = path.relative(path.dirname(outJsPath), targetAbs).replace(/\\/g, '/');
    if (!rel.startsWith('.')) rel = `./${rel}`;
    return `${quote}${rel}${quote}`;
  });
}

function transpileTsFile(ts, srcFile, outFile, { aliasDistRoot = null } = {}) {
  const source = readFileSync(srcFile, 'utf8');
  const transpiled = ts.transpileModule(source, {
    fileName: srcFile,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      useDefineForClassFields: false,
      experimentalDecorators: true,
      emitDecoratorMetadata: true,
      esModuleInterop: true,
      sourceMap: false,
    },
  });
  let code = transpiled.outputText;
  if (aliasDistRoot) {
    code = rewriteAtAliases(code, outFile, aliasDistRoot);
  }
  mkdirSync(path.dirname(outFile), { recursive: true });
  writeFileSync(outFile, code, 'utf8');
}

function walkTsFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkTsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
      results.push(full);
    }
  }
  return results;
}

const ts = findTypeScript();
const engineDir = findPinnedEngineDir();
const engineNodeModules = path.join(engineDir, 'node_modules');
const engineCliRoot = path.join(engineNodeModules, 'n8n');

console.log(`[sovereign-n8n] Using TypeScript ${ts.version}`);
console.log(`[sovereign-n8n] Linking runtime modules from ${engineDir}`);

// 1. Root node_modules symlink -> pinned engine node_modules
const rootNodeModules = path.join(repoRoot, 'node_modules');
try {
  if (lstatSync(rootNodeModules)) rmSync(rootNodeModules, { recursive: true, force: true });
} catch {
  // did not exist
}
symlinkSync(engineNodeModules, rootNodeModules, 'dir');

// 2. Seed packages/cli/dist and nested packages/cli/node_modules
const cliRoot = path.join(repoRoot, 'packages', 'cli');
const cliDist = path.join(cliRoot, 'dist');
const cliSrc = path.join(cliRoot, 'src');
const cliNodeModules = path.join(cliRoot, 'node_modules');

const cleanBuild = process.argv.includes('--clean');
if (cleanBuild || !existsSync(path.join(cliDist, 'command-registry.js'))) {
  rmSync(cliDist, { recursive: true, force: true });
  cpSync(path.join(engineCliRoot, 'dist'), cliDist, { recursive: true });
}

if (cleanBuild || !existsSync(path.join(cliNodeModules, '.seeded'))) {
  rmSync(cliNodeModules, { recursive: true, force: true });
  mkdirSync(cliNodeModules, { recursive: true });
  if (existsSync(path.join(engineCliRoot, 'node_modules'))) {
    cpSync(path.join(engineCliRoot, 'node_modules'), cliNodeModules, { recursive: true });
  }
  writeFileSync(path.join(cliNodeModules, '.seeded'), 'ok\n', 'utf8');
}

chmodSync(path.join(cliRoot, 'bin', 'n8n'), 0o755);

// 3. Compile Sovereign CLI customizations into packages/cli/dist
const customizedCliFiles = [
  'abstract-server.ts',
  'server.ts',
  'load-nodes-and-credentials.ts',
  'task-runners/task-runner-module.ts',
  'deprecation/deprecation.service.ts',
  'sovereign/sovereign-bootstrap.service.ts',
];

for (const relTs of customizedCliFiles) {
  const srcFile = path.join(cliSrc, relTs);
  const outFile = path.join(cliDist, relTs.replace(/\.ts$/, '.js'));
  transpileTsFile(ts, srcFile, outFile, { aliasDistRoot: cliDist });
  console.log(`[sovereign-n8n] Compiled CLI module: ${relTs}`);
}

// 4. Compile @onenew/n8n-nodes-sovereign and install into packages/cli/node_modules
const sovereignPkgRoot = path.join(repoRoot, 'packages', 'nodes-onenew-sovereign');
const sovereignSrcRoot = path.join(sovereignPkgRoot, 'src');
const sovereignDistRoot = path.join(sovereignPkgRoot, 'dist');

rmSync(sovereignDistRoot, { recursive: true, force: true });
for (const srcFile of walkTsFiles(sovereignSrcRoot)) {
  const rel = path.relative(sovereignSrcRoot, srcFile);
  const outFile = path.join(sovereignDistRoot, rel.replace(/\.ts$/, '.js'));
  transpileTsFile(ts, srcFile, outFile);
  console.log(`[sovereign-n8n] Compiled Sovereign node module: ${rel}`);
}

const installedSovereignScope = path.join(cliNodeModules, '@onenew');
const installedSovereignPkg = path.join(installedSovereignScope, 'n8n-nodes-sovereign');
mkdirSync(installedSovereignScope, { recursive: true });
rmSync(installedSovereignPkg, { recursive: true, force: true });
symlinkSync(sovereignPkgRoot, installedSovereignPkg, 'dir');

console.log('[sovereign-n8n] Build complete: packages/cli/dist + @onenew/n8n-nodes-sovereign ready.');
