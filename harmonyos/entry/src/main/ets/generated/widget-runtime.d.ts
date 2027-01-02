export function initialize(uuid: () => string, parseUrl: (text: string) => string): void;
export function prepare(snapshot: string, request: string, plan?: (message: string) => string): string;
export function view(snapshot: string, locale: string, zone: string, plan: (message:string)=>string): string;
export function timerBridge(call: (input: string) => string, request: string, locale: string, zone: string): string;
