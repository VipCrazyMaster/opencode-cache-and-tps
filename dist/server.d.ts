import type { PluginModule } from "@opencode-ai/plugin";
declare const mod: PluginModule & {
    setup: () => Promise<void>;
};
export default mod;
