/** @type {import('tailwindcss').Config} */
const v = (name) => `rgb(var(--${name}) / <alpha-value>)`

export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        canvas: v('canvas'),
        frame: v('frame'),
        surface: v('surface'),
        subtle: v('subtle'),
        line: v('line'),
        ink: v('ink'),
        ink2: v('ink2'),
        muted: v('muted'),
        accent: v('accent'),
        ember: v('ember'),
        ember2: v('ember-2'),
        'accent-soft': v('accent-soft'),
        // green brand (reference design); 600 is the AA-contrast button/link colour on white
        brand: Object.fromEntries([50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950].map((n) => [n, v(`brand-${n}`)])),
        lime: { 300: '#E9E46B', 400: '#DCD443', 500: '#C9C02A' },
      },
      // SF Pro on Apple devices; everywhere else Inter (bundled, works offline), the closest open equivalent
      fontFamily: { sans: ['"SF Pro Display"', '"SF Pro Text"', '-apple-system', 'BlinkMacSystemFont', '"Inter Variable"', 'Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'] },
      borderRadius: { '4xl': '2rem' },
      boxShadow: {
        card: '0 1px 1px rgb(16 24 20 / .02), 0 2px 6px -2px rgb(16 24 20 / .05), 0 14px 32px -14px rgb(16 24 20 / .12)',
        pop: '0 18px 40px -12px rgb(12 20 16 / .25), 0 2px 6px rgb(12 20 16 / .06)',
        glow: '0 10px 24px -8px rgb(var(--brand-600) / .5)',
        button: 'inset 0 1px 0 rgb(255 255 255 / .22), 0 1px 2px rgb(12 20 16 / .12), 0 8px 18px -8px rgb(var(--brand-600) / .6)',
      },
      keyframes: {
        progress: { '0%': { transform: 'translateX(-100%)' }, '100%': { transform: 'translateX(250%)' } },
        fadein: { '0%': { opacity: 0, transform: 'translateY(6px)' }, '100%': { opacity: 1, transform: 'none' } },
        slidein: { '0%': { transform: 'translateX(100%)' }, '100%': { transform: 'none' } },
        pop: { '0%': { opacity: 0, transform: 'scale(.97)' }, '100%': { opacity: 1, transform: 'none' } },
      },
      animation: {
        progress: 'progress 1.4s ease-in-out infinite',
        fadein: 'fadein .35s ease-out both',
        slidein: 'slidein .28s cubic-bezier(.2,.8,.2,1) both',
        pop: 'pop .18s ease-out both',
      },
    },
  },
  plugins: [],
}
