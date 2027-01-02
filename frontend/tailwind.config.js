/** Shades that swap between the light and the dark theme. Their values are in globals.css. */
const themed = (color, ...shades) => Object.fromEntries(shades.map((shade) => [shade, `rgb(var(--${color}-${shade}) / <alpha-value>)`]));

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        // 900 is the page, 800 a card, 700 a border, 400 quiet text and 50 a heading
        gray: themed('gray', 50, 100, 200, 300, 400, 500, 600, 700, 800, 900),
        blue: themed('blue', 300, 400, 900),
        red: themed('red', 200, 300, 400, 900),
        green: themed('green', 200, 300, 400, 900),
        yellow: themed('yellow', 200, 300, 400, 900),
      },
    },
  },
  plugins: [],
};
