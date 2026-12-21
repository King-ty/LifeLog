import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import ts from 'typescript';
import { zhCN } from '../locales/zh-CN.ts';
import { en } from '../locales/en.ts';
import legacyOverrides from './i18n-legacy-overrides.json' with { type: 'json' };

// Keys are zh-CN source text. Legacy key/value overrides are frozen in
// scripts/i18n-legacy-overrides.json: never add entries, remove migrated ones.
export function assertKeyHygiene(catalog, legacy = legacyOverrides) {
  const allowed = new Set(legacy);
  for (const [key, source] of Object.entries(catalog)) {
    assert.ok(
      !key.includes('TimeFlow'),
      `i18n key still uses the old brand name: ${key}`,
    );
    if (key !== source)
      assert.ok(
        allowed.has(key),
        `New i18n keys must match their zh-CN text (or use LifeLog naming): ${key}`,
      );
  }
  for (const key of allowed)
    assert.ok(
      key in catalog && catalog[key] !== key,
      `Remove migrated or deleted key from scripts/i18n-legacy-overrides.json: ${key}`,
    );
}

export async function checkCatalogs() {
  assertKeyHygiene(zhCN);
  assert.deepEqual(
    Object.keys(en).sort((a, b) => a.localeCompare(b)),
    Object.keys(zhCN).sort((a, b) => a.localeCompare(b)),
    'Catalog keys must match',
  );
  const placeholders = (s) =>
    [...s.matchAll(/\{\{(\w+)\}\}/g)]
      .map((m) => m[1])
      .sort((a, b) => a.localeCompare(b));
  for (const [key, source] of Object.entries(zhCN)) {
    assert.ok(en[key].trim(), `Empty English translation: ${key}`);
    assert.deepEqual(
      placeholders(source),
      placeholders(en[key]),
      `Interpolation mismatch: ${key}`,
    );
    assert.ok(
      !/[\u3400-\u9fff]/u.test(en[key]),
      `Untranslated English: ${key}`,
    );
  }
  // Fail if newly added UI text bypasses the typed translator. These two
  // language-picker autonyms intentionally stay readable in either language.
  const autonyms = new Set(['Language / 语言', '简体中文']);
  const files = ['desktop/main.tsx', 'mobile/main.tsx'];
  for (const dir of ['components', 'hooks']) {
    files.push(
      ...(await readdir(new URL('../' + dir, import.meta.url)))
        .filter((f) => /\.tsx?$/.test(f))
        .map((f) => dir + '/' + f),
    );
  }
  for (const file of files) {
    const text = await readFile(new URL('../' + file, import.meta.url), 'utf8');
    const ast = ts.createSourceFile(
      file,
      text,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    const visit = (node) => {
      if (
        (ts.isStringLiteral(node) ||
          ts.isNoSubstitutionTemplateLiteral(node) ||
          ts.isJsxText(node) ||
          ts.isTemplateHead(node) ||
          ts.isTemplateMiddle(node) ||
          ts.isTemplateTail(node)) &&
        /[\u3400-\u9fff]/u.test(node.text) &&
        !autonyms.has(node.text)
      ) {
        let ancestor = node.parent,
          translated = false;
        while (
          ancestor &&
          !ts.isBlock(ancestor) &&
          !ts.isJsxElement(ancestor)
        ) {
          if (
            ts.isCallExpression(ancestor) &&
            /(?:^|\.)tr$/.test(ancestor.expression.getText(ast)) &&
            ancestor.arguments[0] &&
            node.pos >= ancestor.arguments[0].pos &&
            node.end <= ancestor.arguments[0].end
          )
            translated = true;
          ancestor = ancestor.parent;
        }
        assert.ok(
          translated,
          `Untranslated UI text in ${file}:${ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1}: ${node.text}`,
        );
      }
      ts.forEachChild(node, visit);
    };
    visit(ast);
  }
  return Object.keys(zhCN).length;
}
if (import.meta.url === new URL(process.argv[1], 'file:').href) {
  console.log(`i18n: ${await checkCatalogs()} messages checked (zh-CN, en)`);
}
