import { defineConfig } from "vitest/config";
import packageJson from "./package.json";

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
    __KODADE_RELEASE_PROFILE__: JSON.stringify("public"),
  },
  test: {
    environment: "happy-dom",
    include: ["src/release/public-build.public.ts"],
    setupFiles: ["./src/test-setup.ts"],
  },
});
