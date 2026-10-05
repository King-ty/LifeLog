export function initialize(uuid: () => string, parseUrl: (text: string) => string): void;
export function prepare(snapshot: string, request: string): string;
export function view(snapshot: string, locale: string, zone: string): string;
