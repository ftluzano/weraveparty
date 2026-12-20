import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        ink: "#080b0a",
        panel: "#101512",
        accent: "#e1bd70",
      },
    },
  },
  plugins: [],
};

export default config;
