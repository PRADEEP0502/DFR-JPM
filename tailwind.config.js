/** @type {import('tailwindcss').Config} */
// SF on Apple devices or where it is installed; Apple does not license it for other systems, so those get Inter, its closest match
const SF = ['"SF Pro Text"', '"SF Pro Display"', '-apple-system', 'Inter', '"Segoe UI"', 'Roboto', 'sans-serif'];

export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      screens: {
        '3xl': '1400px',
        // Room for the full-width bill tables. Phones and tablets, upright or sideways, get cards. Keep in step with useMedia.ts
        wide: { raw: '(min-width: 1401px), (min-width: 1024px) and (pointer: fine)' },
      },
      colors: {
        brand: {
          50: '#f0f7ff',
          100: '#e0effe',
          500: '#0284c7',
          600: '#0369a1',
          700: '#075985',
          900: '#0c4a6e',
        },
        ageing: {
          normal: '#10b981', // green
          a3: '#eab308',     // yellow
          a5: '#f59e0b',     // amber
          a10: '#ef4444',    // red critical
        }
      },
      fontFamily: { sans: SF, mono: SF, heading: SF },
      // The screens use the heaviest weights nearly everywhere; softer steps keep a clear hierarchy
      fontWeight: { bold: '600', extrabold: '700', black: '700' },
      borderRadius: { '3xl': '1.25rem' }
    },
  },
  plugins: [],
}
