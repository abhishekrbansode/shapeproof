import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ command, isPreview }) => ({
  base: command === "serve" && !isPreview ? "/" : process.env.VITE_BASE ?? "/shapeproof/",
  plugins: [react()],
  worker: { format: "es" },
}));
