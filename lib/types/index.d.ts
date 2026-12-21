import type { Context } from '@deepseek-ai/cordis';
import Schema from '@deepseek-ai/schemastery';
declare module '@deepseek-ai/cordis' {
    interface Events {
        'werden-science/bundle-ready'(meta: {
            readonly version: string;
        }): void;
        'werden-science/bundle-disposed'(): void;
    }
}
export declare const name = "werden-science";
export interface Config {
    emitLifecycleEvents: boolean;
}
export declare const Config: Schema<Config>;
export declare const BUNDLE_VERSION = "0.1.0";
export declare function apply(ctx: Context, config: Config): void;
//# sourceMappingURL=index.d.ts.map