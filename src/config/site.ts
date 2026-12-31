export const analyticsTags = {
  ga4: 'G-FDGWTRC2MF',
  clarity: 'x1tz4iudu9',
  cloudflare: 'bd86586918aa4b80a07e8232ad74ba6a',
  gtm: 'GTM-5CJS3W7T',
  plausible: {
    src: 'https://plausible.shipsolo.io/js/script.js',
    domain: 'hermes101.dev',
  },
} as const;

export type AnalyticsTags = typeof analyticsTags;
