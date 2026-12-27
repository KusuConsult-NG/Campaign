/** @type {import('tailwindcss').Config} */

// The brand ramp is measured, not picked by eye. Every pair the UI actually
// renders is asserted in apps/api/test/palette-contrast.spec.ts — change a
// value here and that test tells you which role stopped passing WCAG AA.
//
// The roles, and why the steps sit where they do:
//   600  solid fill under white text            4.94:1 on #fff  (AA normal)
//   700  hover/active fill, and brand text on a light surface
//   300  brand text on a dark surface          11.32:1 on surface-card
//   400  icons and borders on a dark surface
//   500  the original mark colour — decorative tints only, never under text
//
// Hover DARKENS (600 -> 700). The palette this replaced went the other way:
// `bg-[#558A02] hover:bg-[#74BA03] text-white` lifted the fill to #74BA03,
// where white text measures 2.40:1 — so every primary button in the app
// failed AA at the exact moment the pointer was on it, and failed it worse
// than at rest (4.18:1, itself under the 4.5 line).
const brand = {
  50: '#eef8f4',
  100: '#d5efe5',
  200: '#aee0cd',
  300: '#6ee7b7',
  400: '#34d399',
  500: '#10b981',
  600: '#0b6e4f',
  700: '#08543c',
  800: '#06402e',
  900: '#052e21',
  950: '#031c14',
};

// Deep neutral-emerald obsidian surfaces for dark mode.
const surface = {
  canvas: '#0b0f0e',
  card: '#111716',
  raised: '#17201e',
  border: '#232f2c',
  muted: '#2f3e3a',
};

module.exports = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        brand,
        surface,
        // `indigo`, `blue` and `purple` were each redefined to the ramp above.
        // That is deliberately NOT done any more. It made three semantic
        // families render as one green: scheduling draws booking chips blue
        // and reservation chips purple, so the two statuses were the same
        // colour on screen, and every `text-blue-600` in the app — toast
        // info icons, ticket references, focus rings — came out acid green.
        // Anything that genuinely means "the brand" names `brand-*`.
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
