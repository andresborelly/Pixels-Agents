/**
 * Generate core/src/messages.ts from core/asyncapi.yaml using @asyncapi/modelina.
 *
 * Pipeline:
 *  1. Parse yaml via Modelina's TypeScriptGenerator.
 *  2. Apply custom constraints.
 *  3. Filter unreferenced AnonymousSchema enums.
 *  4. Concatenate outputs into core/src/messages.ts.
 *  5. Run prettier + eslint.
 */
import { TypeScriptGenerator } from '@asyncapi/modelina';
import { execSync, execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

const REPO_ROOT = path.resolve(__dirname, '..');
const YAML_PATH = path.join(REPO_ROOT, 'core', 'asyncapi.yaml');
const OUTPUT_PATH = path.join(REPO_ROOT, 'core', 'src', 'messages.ts');

const HEADER = `/**
 * AUTO-GENERATED FROM core/asyncapi.yaml. DO NOT EDIT MANUALLY.
 *
 * Run \`npm run asyncapi:generate\` to regenerate.
 *
 * Source of truth: the yaml at core/asyncapi.yaml.
 * Editors and clients in any language can consume the spec directly.
 */
`;

async function main(): Promise<void> {
  if (!fs.existsSync(YAML_PATH)) {
    console.error(`[generate-messages] ${YAML_PATH} not found.`);
    process.exit(1);
  }

  const generator = new TypeScriptGenerator({
    modelType: 'interface',
    enumType: 'union',
    mapType: 'record',
    moduleSystem: 'ESM',
    useJavascriptReservedKeywords: false,
    constraints: {
      propertyKey: ({ objectPropertyModel }) =>
        objectPropertyModel.propertyName,
      constant: ({ constrainedMetaModel }) => {
        const constOptions = constrainedMetaModel.options?.const;
        return constOptions
          ? `'${String(constOptions.originalInput)}'`
          : undefined;
      },
    },
  });

  const yaml = fs.readFileSync(YAML_PATH, 'utf-8');
  const models = await generator.generate(yaml);

  const filtered = models.filter((m) => {
    const isAnon = m.modelName.startsWith('AnonymousSchema_');
    const isEnum = m.model.constructor.name === 'ConstrainedEnumModel';
    if (!isAnon || !isEnum) {
      return true;
    }
    const enumModel = m.model as { values?: unknown[] };
    return (enumModel.values?.length ?? 0) > 1;
  });

  const leakingAnon = filtered.filter((m) =>
    m.modelName.startsWith('AnonymousSchema_'),
  );
  if (leakingAnon.length > 0) {
    console.warn(
      `[generate-messages] WARNING: ${leakingAnon.length} anonymous schema(s) leaked into output: ` +
        leakingAnon.map((m) => m.modelName).join(', ') +
        '. Consider extracting them to named schemas in core/asyncapi.yaml.',
    );
  }

  const body = filtered.map((m) => exportify(m.result)).join('\n\n');
  fs.writeFileSync(OUTPUT_PATH, HEADER + body + '\n', 'utf-8');
  console.log(
    `[generate-messages] wrote ${OUTPUT_PATH} (${filtered.length} models)`,
  );

  // --- Prettier ---
  // On Windows, .cmd shims cannot be launched via execFileSync without shell:true
  // (Node 18.3+ changed spawnSync behaviour — EINVAL on .cmd without shell).
  // We resolve the actual JS binary when possible to avoid the shell altogether;
  // falling back to shell:true only when needed.
  try {
    const isWin = process.platform === 'win32';

    // Prefer the real JS entry-point so we never need shell:true
    const prettierJs = path.join(REPO_ROOT, 'node_modules', 'prettier', 'bin', 'prettier.cjs');
    const prettierJsFallback = path.join(REPO_ROOT, 'node_modules', 'prettier', 'bin-prettier.js');

    if (fs.existsSync(prettierJs)) {
      // node <prettier.cjs> --write <file>  — works on all platforms, no shell needed
      execFileSync(process.execPath, [prettierJs, '--write', OUTPUT_PATH], {
        cwd: REPO_ROOT,
        stdio: 'inherit',
      });
    } else if (fs.existsSync(prettierJsFallback)) {
      execFileSync(process.execPath, [prettierJsFallback, '--write', OUTPUT_PATH], {
        cwd: REPO_ROOT,
        stdio: 'inherit',
      });
    } else {
      // Last resort: use the .cmd shim with shell:true (Windows) or the plain bin (Unix)
      const shimName = isWin ? 'prettier.cmd' : 'prettier';
      const shimPath = path.join(REPO_ROOT, 'node_modules', '.bin', shimName);
      execFileSync(shimPath, ['--write', OUTPUT_PATH], {
        cwd: REPO_ROOT,
        stdio: 'inherit',
        shell: isWin, // required for .cmd files on Node 18.3+
      });
    }

    console.log('[generate-messages] prettier OK');
  } catch (err) {
    // Non-fatal: the file was written correctly; formatting is cosmetic.
    console.warn('[generate-messages] prettier failed (non-fatal):', err);
  }

  // --- ESLint ---
  // Use double-quotes for the path so it works on Windows (cmd.exe ignores single-quotes).
  // Forward-slashes are fine for eslint on all platforms.
  try {
    const relPath = path.relative(REPO_ROOT, OUTPUT_PATH).replace(/\\/g, '/');
    execSync(`npx eslint --fix "${relPath}"`, {
      cwd: REPO_ROOT,
      stdio: 'inherit',
    });
  } catch {
    console.warn('[generate-messages] eslint --fix reported issues (non-fatal).');
  }
}

function exportify(decl: string): string {
  const trimmed = decl.trimStart();
  if (trimmed.startsWith('export ')) {
    return decl;
  }
  return `export ${trimmed}`;
}

main().catch((err) => {
  console.error('[generate-messages] failed:', err);
  process.exit(1);
});