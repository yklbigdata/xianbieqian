/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        zhBlue: "#1772F6",
        zhBlueSoft: "#EBF5FF",
        zhBg: "#F6F6F6",
        zhInk: "#191B1F",
        zhMuted: "#767E8C",
        redline: "#DC2626",
        amberWarn: "#D97706",
      },
    },
  },
  plugins: [],
};
