import {
  committedSource,
  printFindings,
  scanSource,
  workingSource,
} from './source-privacy.mjs';

try {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length && args[0] !== '--committed'))
    throw new Error('Usage: npm run privacy:check -- [--committed]');
  const entries =
    args[0] === '--committed'
      ? committedSource(process.cwd()).entries
      : workingSource(process.cwd());
  const findings = scanSource(entries);
  if (findings.length) {
    printFindings(findings);
    process.exitCode = 1;
  } else {
    console.log(
      `Source privacy patterns passed: ${entries.length} files. History and semantic personal data require separate review.`,
    );
  }
} catch {
  // Filesystem/Git errors may contain personal paths or content. Fail closed.
  console.error(
    'Unable to check source safely. Check arguments, Git state, file types and size limits; no export is approved.',
  );
  process.exitCode = 1;
}
