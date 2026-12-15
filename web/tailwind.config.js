/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          '"Inter"',
          '"PingFang SC"',
          '"Microsoft YaHei UI"',
          '"Microsoft YaHei"',
          '"Segoe UI"',
          "system-ui",
          "-apple-system",
          "sans-serif"
        ],
        mono: [
          '"Cascadia Mono"',
          '"Consolas"',
          '"SFMono-Regular"',
          '"Menlo"',
          '"Microsoft YaHei UI"',
          '"Microsoft YaHei"',
          "sans-serif"
        ]
      },
      colors: {
        canvas: "#151517",
        panel: "#1b1b1c",
        panelAlt: "#353638"
      }
    }
  },
  plugins: []
};
