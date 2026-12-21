import Schema from "@deepseek-ai/schemastery";
// src/index.ts
const name = "werden-science";
const Config = Schema.object({ emitLifecycleEvents: Schema.boolean().default(true).description("Emit lifecycle diagnostic events when the bundle mounts or disposes.") });
const BUNDLE_VERSION = "0.1.0";
function apply(ctx, config) {
	ctx.effect(() => {
		if (config.emitLifecycleEvents) ctx.emit("werden-science/bundle-ready", { version: BUNDLE_VERSION });
		return () => {
			if (config.emitLifecycleEvents) ctx.emit("werden-science/bundle-disposed");
		};
	});
}
export { BUNDLE_VERSION, Config, apply, name };

//# sourceMappingURL=index.js.map