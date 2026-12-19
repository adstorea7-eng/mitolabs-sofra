import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";

const pkg = JSON.parse(readFileSync("./package.json", "utf8"));
const appVersion = (process.env.APP_VERSION || pkg.version || "1.0.0").replace(
  /^v/i,
  "",
);

export default defineConfig(({ mode }) => ({
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
  },
  plugins: [
    react(),
    tailwindcss(),
    mode !== "android" &&
      VitePWA({
        registerType: "autoUpdate",
        manifest: {
          lang: "ar",
          dir: "rtl",
          name: "Mitolabs - Sofra",
          short_name: "Mitolabs",
          start_url: "/",
          display: "standalone",
          theme_color: "#115445",
          background_color: "#fafaf7",
          icons: [192, 512].map((s) => ({
            src: "/icon-" + s + ".png",
            sizes: s + "x" + s,
            type: "image/png",
          })),
        },
        workbox: {
          globPatterns: ["**/*.{html,js,css,woff2,png,webp}"],
          navigateFallback: "/index.html",
          cleanupOutdatedCaches: true,
        },
      }),
  ],
  build: {
    target: "es2020",
    rollupOptions: {
      output: {
        manualChunks: {
          react: ["react", "react-dom"],
          supabase: ["@supabase/supabase-js"],
        },
      },
    },
  },
}));
