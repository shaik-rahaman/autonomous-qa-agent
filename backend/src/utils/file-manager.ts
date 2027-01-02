/**
 * File Manager
 * Handles both Gherkin (.feature) and Playwright (.spec.ts) files with automatic overwriting
 * (No versioning - files are overwritten if they already exist)
 */

import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import { writeFileAtomically } from './atomic-write';
import { logger } from './logger';
import { FileMetadata } from '../types';
import { resolvePwAiAgentsGeneratedDir } from './repo-utils';
import { CodeValidator } from './code-validator';
import { isSafeSpecFileName } from './safe-names';

// Path to generated tests in pw-ai-agents/tests/ui/generated (canonical repo-resolved path)
const GENERATED_TESTS_DIR = resolvePwAiAgentsGeneratedDir(__dirname);

// Subdirectories for organized file storage (scripts subfolder is canonical for Playwright)
const GHERKIN_DIR = path.join(GENERATED_TESTS_DIR, 'gherkin');
const SCRIPTS_DIR = path.join(GENERATED_TESTS_DIR, 'scripts');

interface FileVersion {
  metadata: FileMetadata;
  code: string;
}

const checksum = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16);

const CHECKSUM_LINE = /^([\s\S]*\n)(?:\/\/|#) checksum: (\w+)\n$/;

/** Ends the file with a checksum, which shows later whether someone edited it. */
function withChecksum(content: string, comment: string): string {
  const text = `${content.trimEnd()}\n`;
  return `${text}${comment} checksum: ${checksum(text)}\n`;
}

/** Copies a file that differs from what was generated. The copy's name keeps Playwright from running it. */
function backUpIfEdited(filePath: string): string[] {
  if (!fs.existsSync(filePath)) return [];
  const saved = fs.readFileSync(filePath, 'utf-8');
  if (FileManager.isAsGenerated(saved)) return [];

  const backup = backUp(filePath);
  logger.warn(`${path.basename(filePath)} was edited. Kept as ${backup}`);
  return [backup];
}

function backUp(filePath: string): string {
  const name = `${filePath}.${new Date().toISOString().replace(/[:.]/g, '-')}`;
  // Two backups can fall into the same millisecond, and neither may replace the other
  for (let attempt = 1; ; attempt++) {
    const backup = `${name}${attempt > 1 ? `-${attempt}` : ''}.bak`;
    try {
      fs.copyFileSync(filePath, backup, fs.constants.COPYFILE_EXCL);
      return path.basename(backup);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
}

export class FileManager {
  /**
   * Ensure all required directories exist
   */
  static ensureDirectoriesExist(): void {
    const directories = [GENERATED_TESTS_DIR, GHERKIN_DIR, SCRIPTS_DIR];
    
    directories.forEach((dir) => {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
        logger.info(`Created directory: ${dir}`);
      }
    });
  }

  /**
   * Get next version number (always returns 1, files will be overwritten)
   * Kept for API compatibility but not actively used
   */
  static getNextVersion(baseName: string): number {
    return 1;
  }

  /**
   * Save Gherkin file (overwrites if exists)
   */
  static saveGherkinFile(fileName: string, gherkinContent: string): { fileName: string; filePath: string; version: number } {
    // Ensure directories exist
    this.ensureDirectoriesExist();

    const baseName = fileName.replace(/\.spec\.ts$/, '');
    const gherkinFileName = `${baseName}.feature`;
    const filePath = path.join(GHERKIN_DIR, gherkinFileName);

    // Save file with UTF-8 encoding (will overwrite if exists)
    fs.writeFileSync(filePath, gherkinContent.trim(), 'utf-8');
    logger.success(`Gherkin file saved (overwritten if existed)`, gherkinFileName);

    return {
      fileName: gherkinFileName,
      filePath: path.relative(process.cwd(), filePath),
      version: 1,
    };
  }

  /**
   * Save a script that has already been checked, with its Gherkin file.
   * Files of an earlier generation are replaced. A file edited since then is backed up first.
   */
  static saveCheckedTest(baseName: string, code: string, gherkin: string): { fileName: string; code: string; backups: string[] } {
    const fileName = `${baseName}.spec.ts`;
    if (!isSafeSpecFileName(fileName)) throw new Error(`Invalid test file name: ${fileName}`);
    this.ensureDirectoriesExist();

    const files = [
      { filePath: path.join(SCRIPTS_DIR, fileName), content: withChecksum(code, '//') },
      { filePath: path.join(GHERKIN_DIR, `${baseName}.feature`), content: withChecksum(gherkin, '#') },
    ];
    // Every backup is made before anything is replaced
    const backups = files.flatMap(({ filePath }) => backUpIfEdited(filePath));
    files.forEach(({ filePath, content }) => fs.writeFileSync(filePath, content, 'utf-8'));
    return { fileName, code: files[0].content, backups };
  }

  /** Reads the files written by saveCheckedTest. */
  static readCheckedTest(baseName: string): { fileName: string; code: string; gherkin: string } | undefined {
    const fileName = `${baseName}.spec.ts`;
    const scriptPath = path.join(SCRIPTS_DIR, fileName);
    const gherkinPath = path.join(GHERKIN_DIR, `${baseName}.feature`);
    if (!isSafeSpecFileName(fileName) || !fs.existsSync(scriptPath)) return undefined;
    return {
      fileName,
      code: fs.readFileSync(scriptPath, 'utf-8'),
      gherkin: fs.existsSync(gherkinPath) ? fs.readFileSync(gherkinPath, 'utf-8') : '',
    };
  }

  /** The saved script, or undefined when there is none. */
  static readScript(fileName: string): string | undefined {
    const filePath = path.join(SCRIPTS_DIR, fileName);
    if (!isSafeSpecFileName(fileName) || !fs.existsSync(filePath)) return undefined;
    return fs.readFileSync(filePath, 'utf-8');
  }

  /**
   * Replaces a saved script after backing it up, and returns the name of the backup.
   * Refuses when the script is no longer what the caller expects, so a manual edit is never lost.
   * The checksum line is left as it is: a later generation then sees an edited file and backs it up too.
   */
  static replaceScript(fileName: string, expected: string, replacement: string): string {
    if (this.readScript(fileName) !== expected) throw new Error('the script was changed in the meantime');
    const filePath = path.join(SCRIPTS_DIR, fileName);
    const backup = backUp(filePath);
    writeFileAtomically(filePath, replacement);
    return backup;
  }

  /** Saves a person's edit after backing up what it replaces. Files that stay the same are left alone. */
  static saveEdit(baseName: string, code: string, gherkin: string): { backups: string[] } {
    const files: [string, string][] = [[path.join(SCRIPTS_DIR, `${baseName}.spec.ts`), code], [path.join(GHERKIN_DIR, `${baseName}.feature`), gherkin]];
    const changed = files.filter(([filePath, content]) => (fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf-8') : '') !== content);
    const backups = changed.filter(([filePath]) => fs.existsSync(filePath)).map(([filePath]) => backUp(filePath));
    changed.forEach(([filePath, content]) => writeFileAtomically(filePath, content));
    return { backups };
  }

  /** Whether a saved file still is what was generated. */
  static isAsGenerated(content: string): boolean {
    const [, text, sum] = content.match(CHECKSUM_LINE) || [];
    return text !== undefined && checksum(text) === sum;
  }

  /** Scripts named after a Jira issue, with the time they were last written. */
  static listIssueScripts(): { key: string; modifiedAt: string }[] {
    if (!fs.existsSync(SCRIPTS_DIR)) return [];
    return fs
      .readdirSync(SCRIPTS_DIR)
      .filter((name) => /^[A-Z][A-Z0-9_]+-\d+\.spec\.ts$/.test(name))
      .map((name) => ({ key: name.replace('.spec.ts', ''), modifiedAt: fs.statSync(path.join(SCRIPTS_DIR, name)).mtime.toISOString() }));
  }

  /**
   * Save generated test script (overwrites if exists)
   * CRITICAL: Validates code before saving to ensure it's valid Playwright
   */
  static saveTestScript(
    fileName: string,
    code: string,
    testSteps: string,
    url: string
  ): FileMetadata & { scriptPath: string; code: string } {
    // Ensure directories exist
    this.ensureDirectoriesExist();

    logger.info('📝 Saving test script with validation...');

    // ===== LOG STAGE 1: RAW CODE FROM LLM =====
    logger.debug(`[STAGE 1 - RAW LLM CODE] Length: ${code.length} chars`);
    logger.debug(`[STAGE 1 - RAW LLM CODE] First 200 chars: ${code.substring(0, 200)}`);
    logger.debug(`[STAGE 1 - RAW LLM CODE] Last 100 chars: ${code.slice(-100)}`);

    // CRITICAL: Validate code before saving
    const validation = CodeValidator.validate(code);
    
    // ===== LOG STAGE 2: VALIDATION RESULT =====
    logger.debug(`[STAGE 2 - VALIDATION] Valid: ${validation.valid}`);
    if (!validation.valid) {
      logger.debug(`[STAGE 2 - VALIDATION] Errors found:`);
      validation.errors.forEach((err) => logger.debug(`  - ${err}`));
    }
    
    if (!validation.valid) {
      logger.error('❌ Code validation failed before saving:', {
        errors: validation.errors,
      });
      
      throw new Error(`Cannot save invalid Playwright test: ${validation.errors.join('; ')}`);
    } else if (validation.normalized) {
      // Use normalized version if available
      code = validation.normalized;
      logger.info('✓ Using normalized code');
      logger.debug(`[STAGE 2B - NORMALIZED CODE] Length: ${code.length} chars`);
    }

    // Clean code: Remove markdown code fences if present
    let cleanCode = code.trim();
    // Remove markdown code block fences (```ts, ```javascript, ```)
    cleanCode = cleanCode.replace(/^```(?:ts|tsx|typescript|javascript|js)?\n/, '');
    cleanCode = cleanCode.replace(/\n```$/, '');

    // ===== LOG STAGE 3: AFTER MARKDOWN CLEANUP =====
    logger.debug(`[STAGE 3 - MARKDOWN CLEANUP] Length: ${cleanCode.length} chars`);

    // Format code: Normalize quotes and syntax
    cleanCode = this.formatCode(cleanCode);
    
    // ===== LOG STAGE 4: AFTER FORMATTING =====
    logger.debug(`[STAGE 4 - FORMATTING] Length: ${cleanCode.length} chars`);
    logger.debug(`[STAGE 4 - FORMATTING] First 200 chars: ${cleanCode.substring(0, 200)}`);
    
    // Get base name without extension
    const baseName = fileName.replace(/\.spec\.ts$/, '');
    const now = new Date().toISOString();

    // Create file name without version suffix
    const actualFileName = `${baseName}.spec.ts`;
    const filePath = path.join(SCRIPTS_DIR, actualFileName);

    // Save file with cleaned code (will overwrite if exists)
    // Normalize test code: unwrap top-level `test.describe` blocks to avoid Playwright runner issues
    if (cleanCode.includes('test.describe')) {
      try {
        const importBlockMatch = cleanCode.match(/^(?:import[^\n]*\n)+/);
        const importBlock = importBlockMatch ? importBlockMatch[0] : '';

        const describeStart = cleanCode.indexOf('test.describe');
        const firstBrace = cleanCode.indexOf('{', describeStart);
        const lastClose = cleanCode.lastIndexOf('});');

        if (describeStart !== -1 && firstBrace !== -1 && lastClose !== -1 && lastClose > firstBrace) {
          const inner = cleanCode.substring(firstBrace + 1, lastClose).trim();
          cleanCode = `${importBlock}\n${inner}`;
          logger.info('Normalized test code: unwrapped test.describe block');
        }
      } catch (e) {
        logger.warn('Failed to normalize test.describe block, saving raw code');
      }
    }

    // FINAL VALIDATION: Ensure the file we're about to write is valid
    const finalValidation = CodeValidator.validate(cleanCode);
    
    // ===== LOG STAGE 5: FINAL VALIDATION =====
    logger.debug(`[STAGE 5 - FINAL VALIDATION] Valid: ${finalValidation.valid}`);
    if (!finalValidation.valid) {
      logger.debug(`[STAGE 5 - FINAL VALIDATION] Errors:`);
      finalValidation.errors.forEach((err) => logger.debug(`  - ${err}`));
    }
    
    if (!finalValidation.valid) {
      logger.error('❌ Final validation failed, cannot save:', {
        errors: finalValidation.errors,
      });
      throw new Error(`Cannot save invalid Playwright test: ${finalValidation.errors.join('; ')}`);
    }

    // ===== LOG STAGE 6: BEFORE FILE WRITE - LOG COMPLETE GENERATED SCRIPT =====
    logger.debug(`[STAGE 6 - BEFORE WRITE] File path: ${filePath}`);
    logger.debug(`[STAGE 6 - BEFORE WRITE] Code length: ${cleanCode.length} chars`);
    logger.info(`\n📝 [STAGE 6 - COMPLETE GENERATED SCRIPT] START\n${'='.repeat(80)}`);
    logger.info(cleanCode);
    logger.info(`${'='.repeat(80)}\n📝 [STAGE 6 - COMPLETE GENERATED SCRIPT] END\n`);

    // PATH DEBUG: show computed script directory and exact save path
    logger.info(`[PATH DEBUG] Scripts directory: ${SCRIPTS_DIR}`);
    logger.info(`[PATH DEBUG] Script save path: ${filePath}`);

    fs.writeFileSync(filePath, cleanCode, 'utf-8');
    logger.success(`Test script saved (overwritten if existed)`, actualFileName);

    // ===== LOG STAGE 7: AFTER FILE WRITE - READ BACK FROM DISK =====
    const savedCode = fs.readFileSync(filePath, 'utf-8');
    logger.debug(`[STAGE 7 - AFTER WRITE] File read back from disk`);
    logger.debug(`[STAGE 7 - AFTER WRITE] Length: ${savedCode.length} chars`);
    logger.debug(`[STAGE 7 - AFTER WRITE] Content matches: ${savedCode === cleanCode ? 'YES' : 'NO'}`);
    if (savedCode !== cleanCode) {
      logger.warn(`[STAGE 7 - AFTER WRITE] Content mismatch detected!`);
      logger.warn(`[STAGE 7 - AFTER WRITE] Expected length: ${cleanCode.length}, Actual: ${savedCode.length}`);
    }

    // Return file metadata WITH the cleaned code that was actually saved
    const metadata: FileMetadata & { scriptPath: string; code: string } = {
      fileName: actualFileName,
      version: 1,
      timestamp: now,
      testSteps,
      url,
      scriptPath: path.relative(process.cwd(), filePath),
      code: cleanCode, // Return the validated and normalized code
    };

    return metadata;
  }

  /**
   * Format code to ensure proper Playwright syntax
   * Converts deprecated methods and fixes selector quoting issues
   */
  private static formatCode(code: string): string {
    try {
      let formatted = code;

      // STEP 1: Remove any remaining Gherkin keywords
      const gherkinKeywords = ['Feature:', 'Scenario:', 'Given ', 'When ', 'Then ', 'And ', 'But '];
      gherkinKeywords.forEach((keyword) => {
        if (formatted.includes(keyword)) {
          logger.warn(`⚠️  Removing Gherkin keyword "${keyword}" from code`);
          formatted = formatted.split('\n').filter((line) => !line.includes(keyword)).join('\n');
        }
      });

      // STEP 1.5: CRITICAL FIX - Handle method chaining across lines BEFORE semicolon normalization
      // Join lines that are method continuations (start with .)
      // This fixes: await page.method()
      //             .chainMethod()
      const preLines = formatted.split('\n');
      const preFJoinedLines: string[] = [];
      let preIdx = 0;
      while (preIdx < preLines.length) {
        let current = preLines[preIdx];
        
        // If next line is a method chain (starts with .), join them
        while (preIdx + 1 < preLines.length && preLines[preIdx + 1].trim().startsWith('.')) {
          current = current.trimEnd() + preLines[preIdx + 1].trim();
          preIdx++;
        }
        
        preFJoinedLines.push(current);
        preIdx++;
      }
      formatted = preFJoinedLines.join('\n');

      // STEP 2: Ensure proper line endings with semicolons (SIMPLIFIED & RELIABLE)
      const lines = formatted.split('\n');
      const formattedLines = lines.map((line) => {
        const trimmed = line.trim();
        
        // Skip empty lines, comments, and docstring markers
        if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*') || trimmed.startsWith('*/')) {
          return line;
        }
        
        // Skip closing braces/brackets on their own line
        if (/^[\}\)\]];?$/.test(trimmed)) {
          return line;
        }
        
        // Line already has semicolon - do nothing
        if (trimmed.endsWith(';')) {
          return line;
        }
        
        // Skip structural line endings that should NOT have semicolons
        if (trimmed.endsWith('{') || trimmed.endsWith(',') || trimmed.endsWith('=>')) {
          return line;
        }
        
        // Skip lines that are opening brackets/parens (continuation)
        if (trimmed.endsWith('(') || trimmed.endsWith('[')) {
          return line;
        }
        
        // Skip closing brackets that close other lines
        if (trimmed.startsWith('}') || trimmed.startsWith(']') || trimmed.startsWith(')')) {
          return line;
        }
        
        // For method/function calls: ends with closing paren, needs semicolon
        // This covers: await func(), page.method(), expect().toBeVisible(), .click(), etc.
        if (trimmed.endsWith(')') && !trimmed.startsWith('if') && !trimmed.startsWith('while') && !trimmed.startsWith('for')) {
          return line + ';';
        }
        
        // For statements starting with keywords that always need semicolon
        if (/^(await|const|let|var|return|throw|break|continue|export|import)/.test(trimmed)) {
          return line + ';';
        }
        
        // For array/object indexing: ends with ]
        if (trimmed.endsWith(']')) {
          return line + ';';
        }
        
        return line;
      });
      formatted = formattedLines.join('\n');

      // STEP 3: Fix deprecated methods
      // Convert page.click("selector") to page.locator("selector").click()
      formatted = formatted.replace(
        /await\s+page\.click\("([^"]+)"\)/g,
        (match, selector) => {
          const unescaped = selector.replace(/\\"/g, '"');
          return `await page.locator("${unescaped}").click()`;
        }
      );

      // Convert page.fill("selector", "value") to page.locator("selector").fill("value")
      formatted = formatted.replace(
        /await\s+page\.fill\("([^"]+)",\s*"([^"]*)"\)/g,
        (match, selector, value) => {
          const unescapedSelector = selector.replace(/\\"/g, '"');
          const unescapedValue = value.replace(/\\"/g, '"');
          return `await page.locator("${unescapedSelector}").fill("${unescapedValue}")`;
        }
      );

      // STEP 4: Normalize string quotes to be consistent
      // Use double quotes for strings (Playwright standard)
      // But keep single quotes for object properties in selectors
      formatted = formatted.replace(/\bpage\.locator\('([^']*)'\)/g, 'page.locator("$1")');

      // STEP 5: Handle common quote escaping issues
      // Fix double-escaped quotes
      formatted = formatted.replace(/\\\\"/g, '\\"');

      // STEP 6: Ensure imports are at top
      const importLines = formatted.split('\n').filter((line) => line.trim().startsWith('import'));
      const nonImportLines = formatted.split('\n').filter((line) => !line.trim().startsWith('import'));
      if (importLines.length > 0) {
        formatted = importLines.join('\n') + '\n\n' + nonImportLines.join('\n');
      }

      logger.debug('Code formatting applied - syntax normalized, Gherkin removed');
      return formatted;
    } catch (error) {
      logger.warn('Failed to format code, returning original', error);
      return code;
    }
  }

  /**
   * Generate a meaningful test name from test steps
   */
  /**
   * List all generated tests
   */
  static listGeneratedTests(): FileVersion[] {
    if (!fs.existsSync(SCRIPTS_DIR)) {
      return [];
    }

    const specFiles = fs
      .readdirSync(SCRIPTS_DIR)
      .filter((f) => f.endsWith('.spec.ts'));

    return specFiles.map((fileName) => {
      const filePath = path.join(SCRIPTS_DIR, fileName);
      const code = fs.readFileSync(filePath, 'utf-8');
      
      // Create basic metadata from file info
      const metadata: FileMetadata = {
        fileName,
        version: 1,
        timestamp: fs.statSync(filePath).mtime.toISOString(),
        testSteps: '',
        url: '',
      };

      return { metadata, code };
    });
  }

  /**
   * Get specific test file
   */
  static getTestFile(fileName: string): FileVersion | null {
    if (!isSafeSpecFileName(fileName)) return null;
    const filePath = path.join(SCRIPTS_DIR, fileName);

    if (!fs.existsSync(filePath)) {
      return null;
    }

    const code = fs.readFileSync(filePath, 'utf-8');
    
    // Create basic metadata from file info
    const metadata: FileMetadata = {
      fileName,
      version: 1,
      timestamp: fs.statSync(filePath).mtime.toISOString(),
      testSteps: '',
      url: '',
    };

    return { metadata, code };
  }
}
