// The site's look: a dark theme (the `face.*` colours, named for the face
// editor they came from) and Inter. scripts/build-dashboard.mjs runs Tailwind with this.
const defaultTheme = require('tailwindcss/defaultTheme')

/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [__dirname + '/src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', ...defaultTheme.fontFamily.sans],
      },
      colors: {
        // Semantic tokens, e.g. `text-face-muted`, `bg-face-panel`.
        face: {
          bg: '#0f1115',
          panel: '#161a22',
          'panel-2': '#1d222c',
          border: '#2a3140',
          text: '#e6e8ee',
          muted: '#8b93a7',
          accent: '#6ea8ff',
          good: '#58d68d',
          bad: '#ff7b7b',
          warn: '#fcd34d',
          canvas: '#0b0d12',
          hole: '#000000',
        },
      },
    },
  },
  plugins: [],
}
