import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: [
      "src/server/booking.integration.test.ts",
      "src/server/events.integration.test.ts",
      "src/server/launch.integration.test.ts",
      "src/server/loyalty.integration.test.ts",
      "src/server/mobile/mobile.integration.test.ts",
      "src/server/ai-receptionist/ai-receptionist.integration.test.ts",
    ],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
