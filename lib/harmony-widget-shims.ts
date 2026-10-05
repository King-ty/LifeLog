// Scoped esbuild injection: ArkJS supplies Intl; UUID and URL come from SDK
// APIs. These bindings never change globals in the Web/desktop implementations.
let uuid: () => string = () => {
  throw new Error('Native UUID unavailable');
};
let parseUrl: (text: string) => string = () => {
  throw new Error('Native URL unavailable');
};
export function configure(
  random: () => string,
  parse: (text: string) => string,
) {
  uuid = random;
  parseUrl = parse;
}
export const crypto = { randomUUID: () => uuid() };
// The persisted workspace and metadata are JSON values (including undefined
// optional fields). No dates, Maps, binary assets, or cyclic objects are stored.
export function structuredClone<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}
export class URL {
  constructor(text: string) {
    Object.assign(this, JSON.parse(parseUrl(text)));
  }
}
