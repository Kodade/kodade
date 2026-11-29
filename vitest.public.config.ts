import { defineConfig } from "vitest/config";
import packageJson from "./package.json";

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
    __KODADE_RELEASE_PROFILE__: JSON.stringify("public"),
    __KODADE_LICENSE_PUBLIC_KEY__: JSON.stringify(""),
  },
  test: {
    environment: "happy-dom",
    include: ["src/release/public-build.public.ts"],
    setupFiles: ["./src/test-setup.ts"],
  },
});
