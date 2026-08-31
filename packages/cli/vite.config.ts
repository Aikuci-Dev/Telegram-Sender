import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: ["src/index.ts"],
    outDir: "dist",
    format: ["esm"],
    sourcemap: true,
    clean: true,
    tsconfig: "./tsconfig.build.json",
    banner: "#!/usr/bin/env node",
  },
});
