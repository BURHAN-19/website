/**
 * Optional Google Analytics 4 loader (externalized to satisfy strict CSP: no inline scripts).
 * Replace GA_MEASUREMENT_ID below with your real G-XXXXXXXXXX ID to enable tracking.
 */
(function () {
  'use strict';
  const GA_MEASUREMENT_ID = '';
  if (!GA_MEASUREMENT_ID || GA_MEASUREMENT_ID === 'G-XXXXXXXXXX') return;

  window.dataLayer = window.dataLayer || [];
  function gtag() { window.dataLayer.push(arguments); }
  window.gtag = gtag;
  gtag('js', new Date());
  gtag('config', GA_MEASUREMENT_ID);

  const s = document.createElement('script');
  s.async = true;
  s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GA_MEASUREMENT_ID)}`;
  document.head.appendChild(s);
})();
