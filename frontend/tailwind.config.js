/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        obsidian: {
          950: '#060911',
          900: '#0B111E',
          850: '#0E1626',
          800: '#121C31',
          700: '#1B2844',
        },
        trust: {
          400: '#34D399',
          500: '#10B981',
          600: '#059669',
        },
        stellar: {
          400: '#38BDF8',
          500: '#0EA5E9',
        },
      },
      fontFamily: {
        sans: ['"Inter"', '"Plus Jakarta Sans"', 'system-ui', '-apple-system', 'sans-serif'],
        display: ['"Plus Jakarta Sans"', '"Inter"', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      boxShadow: {
        glass: '0 8px 32px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.06)',
        glow: '0 0 40px -10px rgba(16, 185, 129, 0.28)',
      },
    },
  },
  plugins: [],
};
