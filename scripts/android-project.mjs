// Refresh labels in existing generated projects without regenerating package IDs.
export function updateAndroidLabels(source, productName) {
  if (
    typeof productName !== 'string' ||
    !/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,79}$/u.test(productName)
  )
    throw new Error('Invalid Android display name');
  let result = source;
  for (const name of ['app_name', 'main_activity_title']) {
    const pattern = new RegExp(
      `(<string\\b[^>]*\\bname="${name}"[^>]*>)[\\s\\S]*?(</string>)`,
      'g',
    );
    if ([...result.matchAll(pattern)].length !== 1)
      throw new Error(`Unrecognized Android label: ${name}`);
    result = result.replace(
      pattern,
      (_, open, close) => `${open}"${productName}"${close}`,
    );
  }
  return result;
}
