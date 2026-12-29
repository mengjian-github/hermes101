import type { APIRoute } from 'astro';

export const GET: APIRoute = ({ site }) => {
  const origin = site?.origin || 'https://hermes101.dev';
  const tutorials = [
    '/setup/',
    '/quickstart/',
    '/7-days/',
    '/agent-streaming/',
    '/signal-setup/'
  ];
  const urls = tutorials.map((path) => `  <url>\n    <loc>${origin}${path}</loc>\n  </url>`).join('\n');
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
  return new Response(body, {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
    },
  });
};
