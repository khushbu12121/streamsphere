import type { Config } from 'tailwindcss';

export default {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: { 950: '#07070a', 900: '#0b0b10', 850: '#101016', 800: '#15151d', 700: '#1d1d27', 600: '#2a2a36', 500: '#3a3a48' },
        brand: { DEFAULT: '#e5484d', soft: '#f2777b', deep: '#b3262b' },
        gold: '#f5c26b',
      },
      fontFamily: {
        display: ['"Iowan Old Style"', '"Palatino Linotype"', 'Palatino', 'Georgia', 'ui-serif', 'serif'],
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', '"Segoe UI"', 'Roboto', 'sans-serif'],
      },
      boxShadow: { card: '0 10px 30px -10px rgba(0,0,0,0.7)' },
      keyframes: { shimmer: { '100%': { transform: 'translateX(100%)' } }, fadein: { from: { opacity: '0', transform: 'translateY(4px)' }, to: { opacity: '1', transform: 'none' } } },
      animation: { fadein: 'fadein .25s ease-out' },
    },
  },
  plugins: [],
} satisfies Config;
