/** @type {import('tailwindcss').Config} */

/**
 * Heabron CoopScore — design tokens.
 *
 * WHAT THIS REPLACED, AND WHY
 *
 * The previous theme was cream (#F5F4EE) + Fraunces serif display + harvest
 * gold + clay. Those four choices together are the single most common look a
 * generated design produces, which is why the portals read as templated: the
 * palette was not wrong so much as not anyone's. Alongside it, every page
 * carried a tracked ALL-CAPS eyebrow, every card had the same 16px radius and
 * the same soft grey shadow whatever it contained, and two global entrance
 * animations ran on load.
 *
 * THE ORGANISING IDEA
 *
 * These are adjudication screens. An administrator decides whether a record
 * can be trusted; a lender decides whether to lend on it. Every number has a
 * provenance — acreage is agent-measured or merely stated, a limit is earned
 * or withheld, consent was given or it was not — and the interface's job is
 * to make that visible at a glance.
 *
 * So colour carries state and nothing else. Green does not decorate: it means
 * verified. Amber means a person has to look. Rust means stop. Everything
 * structural is neutral, and the page is quiet enough that the one coloured
 * thing on it is the thing you are meant to read.
 *
 * Harvest gold survives as a brand asset — the mark, the signature — and is
 * deliberately not available as a UI state, because two golds competing
 * (brand and warning) is how a palette stops meaning anything.
 */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        /** Brand, and the semantic for "verified / complete". */
        forest: {
          50: '#EDF4EF',
          100: '#D4E6DA',
          200: '#A9CCB6',
          300: '#76AC8B',
          400: '#478A64',
          500: '#2C6B47', // primary
          600: '#225438',
          700: '#1A402B',
          800: '#122C1E',
          900: '#0A1A12',
        },

        /**
         * Brand gold. Logo, signature, the printed report's rule — not UI
         * state. `amber` below is the state colour; keeping them apart is
         * what stops a brand flourish reading as a warning.
         */
        harvest: {
          50: '#FDF6E3',
          100: '#F9E9BC',
          200: '#F2D483',
          300: '#E8BC4A',
          400: '#D4A227',
          500: '#A87F1E',
          600: '#7D5E16',
          700: '#523E0F',
          800: '#2E2208',
          900: '#171104',
        },

        /** Needs a person. Darkened from the old #E0A82E so it reads on white. */
        amber: {
          50: '#FDF4E7',
          100: '#F8E3C2',
          200: '#EFC685',
          300: '#DCA246',
          400: '#BF8420',
          500: '#A9701A',
          600: '#845615',
          700: '#5C3C0F',
        },

        /** Stop: an active default, a rejection, a destructive action. */
        rust: {
          50: '#FCEFED',
          100: '#F7D8D3',
          200: '#EDB0A7',
          300: '#DC7F72',
          400: '#C45546',
          500: '#A33327',
          600: '#82271D',
          700: '#5C1B14',
        },

        /**
         * Neutrals, cool rather than cream. A warm paper background tints
         * every greyscale element on top of it; a cool one lets forest green
         * stay the only hue with meaning.
         */
        paper: '#FBFCFB', // the page
        surface: '#FFFFFF', // anything raised off it
        ink: '#16211C', // primary text
        slate: {
          50: '#F4F6F5',
          100: '#E9EDEB',
          200: '#DCE2DF',
          300: '#C3CCC7',
          400: '#94A29B',
          500: '#6E7D76',
          600: '#5E6B64',
          700: '#45504A',
          800: '#2E3833',
        },

        // Kept so existing markup keeps rendering while pages are migrated.
        // Retuned to the new neutrals rather than left cream.
        bone: '#FBFCFB',
        smoke: '#5E6B64',
        whisper: '#E3E7E4',
        clay: '#8A6A52',
      },

      fontFamily: {
        /**
         * One family does the structural work. Archivo is a grotesque with
         * enough character to be recognisable and tabular figures good enough
         * for tables of naira — it reads as a register rather than a
         * brochure, which is what these screens are.
         */
        sans: ['Archivo', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        display: ['Archivo', 'system-ui', 'sans-serif'],
        /**
         * Reference codes only — public IDs (HB-FA-NAS-0042), registration
         * numbers, request references. These get read out over the phone and
         * compared character by character, and a monospace face is what makes
         * a transposed digit visible. Not for small labels generally.
         */
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },

      fontSize: {
        // A tightened scale: these are working screens, so the steps are
        // close together and the jumps happen at structural boundaries.
        micro: ['0.6875rem', { lineHeight: '1rem' }], // 11px
        meta: ['0.78125rem', { lineHeight: '1.125rem' }], // 12.5px
        base: ['0.875rem', { lineHeight: '1.55' }], // 14px — body
        lead: ['0.9375rem', { lineHeight: '1.5' }], // 15px
        section: ['1rem', { lineHeight: '1.4', letterSpacing: '-0.006em' }],
        title: ['1.5rem', { lineHeight: '1.2', letterSpacing: '-0.02em' }],
        figure: ['2.25rem', { lineHeight: '1', letterSpacing: '-0.03em' }],
        hero: ['3.25rem', { lineHeight: '0.95', letterSpacing: '-0.035em' }],
      },

      borderRadius: {
        // Two radii, not five. 6px for controls and cards, 3px for the small
        // status marks, full only for avatars.
        DEFAULT: '0.375rem',
        sm: '0.1875rem',
        md: '0.375rem',
        lg: '0.5rem',
      },

      boxShadow: {
        /**
         * Only things that genuinely float. The old theme put one soft shadow
         * under every card, which flattens hierarchy by giving a table and a
         * modal the same elevation.
         */
        pop: '0 4px 16px -4px rgba(22, 33, 28, 0.12), 0 1px 3px rgba(22, 33, 28, 0.06)',
        modal: '0 24px 60px -12px rgba(22, 33, 28, 0.28)',
      },

      keyframes: {
        // Motion answers an action — a menu opening, a drawer sliding. The
        // page-load fade and slide-up that used to run on every section are
        // gone: they announced the interface instead of showing a change.
        popIn: {
          '0%': { opacity: 0, transform: 'scale(0.97) translateY(-2px)' },
          '100%': { opacity: 1, transform: 'scale(1) translateY(0)' },
        },
        slideOver: {
          '0%': { transform: 'translateX(100%)' },
          '100%': { transform: 'translateX(0)' },
        },
      },
      animation: {
        'pop-in': 'popIn 120ms ease-out',
        'slide-over': 'slideOver 200ms cubic-bezier(0.22, 1, 0.36, 1)',
      },
    },
  },
  plugins: [],
};
