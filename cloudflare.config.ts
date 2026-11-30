import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "my-bot",
		compatibilityDate: "2026-11-19",
		entrypoint,
		env: {
			BOT_TOKEN: bindings.secret(),
			WEBHOOK_SECRET: bindings.secret(),
			CITY_KV: bindings.kv({ id: "600811bbfc6d4905a6ad683c099dc9cb" }),
		},
	},
});
