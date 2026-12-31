import type { analyticsTags } from '../settings';

type Tags = typeof analyticsTags;
type Params = Record<string, unknown>;
type Props = Record<string, string | number | boolean>;
type Tag = (...args: unknown[]) => void;

declare global {
  interface Window {
    __shipsiteEvents?: { name: string; path: string; at: string }[];
    __shipsiteProbe?: boolean | number;
    __shipsiteTrack?: (name: string, params: Params) => void;
    __hermes101_events?: { name: string; params: Params; ts: number }[];
    dataLayer?: unknown[];
    gtag?: Tag;
    plausible?: Tag;
    clarity?: Tag;
  }
}

// These are the guide's existing interaction names, not a simulated tool funnel.
const interactions = new Set([
  'start_install_click', 'start_quickstart_click', 'start_7days_click',
  'official_docs_click', 'product_referral_click', 'lead_intent_click',
  'github_click', 'homepage_faq_click', 'setup_success_click',
  'setup_checklist_complete', 'conversion_goal', 'doc_nav_click',
  'next_day_click', 'tutorial_day_click', 'resource_click',
  'language_switch_click', 'mobile_menu_toggle', 'faq_expand',
  'setup_tab_switch', 'setup_check_item_toggle', 'scroll_depth',
  'install_command_copy', 'setup_command_copy', 'first_chat_command_copy',
  'first_chat_prompt_copy', 'command_copy', 'command_copy_failed', 'export',
]);

function safely(action: () => void) {
  try { action(); } catch { /* Measurement must never interrupt the page. */ }
}

function queuedTag(): Tag {
  const q: unknown[][] = [];
  return Object.assign((...args: unknown[]) => { q.push(args); }, { q });
}

function loadScript(src: string, attributes: Record<string, string> = {}) {
  const script = document.createElement('script');
  script.async = true;
  script.src = src;
  for (const [key, value] of Object.entries(attributes)) script.setAttribute(key, value);
  document.head.appendChild(script);
}

function loadProviders(tags: Tags) {
  safely(() => {
    if (window.gtag) return;
    window.dataLayer ??= [];
    window.gtag = function () { window.dataLayer?.push(arguments); };
    window.gtag('js', new Date());
    // The shared tracker owns the GA page_view, including its entrance properties.
    window.gtag('config', tags.ga4, { send_page_view: false });
    loadScript(`https://www.googletagmanager.com/gtag/js?id=${tags.ga4}`);
  });
  safely(() => {
    if (window.plausible) return;
    window.plausible = queuedTag();
    loadScript(tags.plausible.src, { 'data-domain': tags.plausible.domain });
  });
  safely(() => {
    if (window.clarity) return;
    window.clarity = queuedTag();
    loadScript(`https://www.clarity.ms/tag/${tags.clarity}`);
  });
  safely(() => {
    if (!document.querySelector('script[data-cf-beacon]')) {
      loadScript('https://static.cloudflareinsights.com/beacon.min.js', {
        'data-cf-beacon': JSON.stringify({ token: tags.cloudflare }),
      });
    }
  });
}

function entranceProps(): Props {
  const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  if (navigation?.type === 'reload') return {};
  let referrer = '';
  if (document.referrer) {
    try { referrer = new URL(document.referrer).hostname; } catch { return {}; }
    if (referrer === location.hostname) return {};
  }
  const props: Props = { entrance: true };
  if (referrer && referrer.length <= 120) props.referrer = referrer;
  const query = new URLSearchParams(location.search);
  for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content']) {
    const value = query.get(key);
    if (!value || !/^[a-z0-9][a-z0-9_.-]{0,59}$/i.test(value)) continue;
    // Only compact placement codes, never click IDs or free-form ad content.
    if (key === 'utm_content' && (!/^[a-z][a-z0-9_-]{0,39}$/i.test(value) || /[a-f0-9]{16}|\d{8}/i.test(value))) continue;
    props[key] = value;
  }
  return props;
}

// The legacy analytics payload contains URLs, labels and copied commands. Never
// forward that payload wholesale to the anonymous first-party endpoint.
function interactionProps(params: Params): Props {
  const props: Props = {};
  for (const key of ['outbound', 'open', 'checked', 'copy_success', 'retry']) {
    const value = params[key];
    if (typeof value === 'boolean') props[key] = value;
  }
  for (const key of ['percent', 'checked_items']) {
    const value = params[key];
    if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 1000) props[key] = value;
  }
  for (const key of ['tab', 'copy_method', 'copy_surface', 'intended_event', 'goal_name', 'source_event']) {
    const value = params[key];
    if (typeof value === 'string' && /^[a-z][a-z0-9_-]{0,39}$/i.test(value)) props[key] = value;
  }
  const path = params.link_path;
  if (params.outbound === false && typeof path === 'string' && /^\/(?:zh\/)?(?:setup|quickstart|resources|faq|migrate|privacy|terms|7-days(?:\/day-[1-7])?)?\/?$/.test(path)) {
    props.link_path = path;
  }
  return props;
}

function installSiteEvents() {
  if (window.__shipsiteTrack) return;
  const settings = document.getElementById('site_events')?.textContent;
  if (!settings) return;
  const { analyticsTags: tags } = JSON.parse(settings) as { analyticsTags: Tags };
  const production = location.hostname === tags.plausible.domain;
  const privacy = navigator as Navigator & { globalPrivacyControl?: boolean };
  const optedOut = privacy.globalPrivacyControl === true || navigator.doNotTrack === '1';
  let allowed = !optedOut;
  let providersLoaded = false;
  let viewed = false;

  function track(name: string, params: Params = {}) {
    if (!allowed) return;
    const pageView = name === 'page_view';
    const legacyView = name === 'tutorial_page_view';
    if (!pageView && !legacyView && !interactions.has(name)) return;
    const props = pageView ? params as Props : interactionProps(params);
    if (params.probe === 1 || window.__shipsiteProbe || navigator.webdriver) props.probe = 1;

    // tutorial_page_view remains a legacy provider/debug event, not a second
    // first-party page view. Aggregate measurement creates no browser IDs.
    if (!legacyView) {
      const path = location.pathname;
      safely(() => {
        (window.__shipsiteEvents ??= []).push({ name, path, at: new Date().toISOString() });
      });
      safely(() => {
        void fetch('/api/_site/events', {
          method: 'POST',
          mode: 'same-origin',
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          keepalive: true,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, path, props, sid: '' }),
        }).catch(() => {});
      });
    }

    if (!production) return;
    if (!providersLoaded) {
      providersLoaded = true;
      loadProviders(tags);
    }
    // Keep the existing paid-readiness provider contract separate from D1.
    const payload = pageView ? props : params;
    safely(() => window.gtag?.('event', name, payload));
    safely(() => window.plausible?.(name, { props: payload }));
    const clarityName = name === 'conversion_goal' ? `conversion_goal_${props.goal_name}` : name;
    safely(() => window.clarity?.('event', clarityName));
    if (!legacyView && name !== 'conversion_goal') {
      safely(() => window.clarity?.('set', 'funnel_step', name));
    }
  }

  function pageView(restored = false) {
    if (viewed || !allowed || (document as Document & { prerendering?: boolean }).prerendering) return;
    viewed = true;
    track('page_view', restored ? {} : entranceProps());
  }

  // The layout's inline interactions can run before this Astro module. Drain
  // its existing debug queue once, then receive new occurrences directly.
  window.__shipsiteTrack = (name, params) => {
    if (name !== 'page_view') safely(() => track(name, params));
  };
  window.addEventListener('shipsite:analytics-consent', (event) => {
    allowed = !optedOut && (event as CustomEvent<boolean>).detail === true;
    if (allowed) safely(() => pageView());
  });
  document.addEventListener('prerenderingchange', () => safely(() => pageView()), { once: true });
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    viewed = false;
    safely(() => pageView(true));
  });
  safely(() => pageView());
  for (const { name, params } of window.__hermes101_events ?? []) {
    window.__shipsiteTrack(name, params);
  }
}

safely(installSiteEvents);
