import { defineConfig } from "vitest/config";
import packageJson from "./package.json";

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
    __KODADE_RELEASE_PROFILE__: JSON.stringify("development"),
  },
  test: {
    environment: "happy-dom",
    include: ["src/**/*.test.{ts,tsx}", "cli/**/*.test.ts"],
    css: { include: [/styles\.css/] },
    setupFiles: ["./src/test-setup.ts"],
  },
});
