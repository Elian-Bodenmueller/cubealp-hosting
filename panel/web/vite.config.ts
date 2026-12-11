import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
  },
  // @mc-hosting/shared is a CommonJS workspace package linked from outside
  // node_modules; include it so runtime values (not just types) can be imported.
  optimizeDeps: {
    include: ["@mc-hosting/shared"],
  },
  build: {
    commonjsOptions: {
      include: [/shared[\\/]dist/, /node_modules/],
    },
  },
});
