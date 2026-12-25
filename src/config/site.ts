export interface AnalyticsTags {
  ga4?: string;
  clarity?: string;
  cloudflare?: string;
  gtm?: string;
  plausible?: {
    src?: string;
    domain?: string;
  };
}

export const siteConfig = {
  analyticsTags: {
    ga4: 'G-FDGWTRC2MF',
    clarity: 'x1tz4iudu9',
    cloudflare: 'bd86586918aa4b80a07e8232ad74ba6a',
    gtm: 'GTM-5CJS3W7T',
    plausible: {
      src: 'https://plausible.shipsolo.io/js/script.js',
      domain: 'hermes101.dev',
    },
  } satisfies AnalyticsTags,
} as const;

export default siteConfig;
