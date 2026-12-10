'use strict';

for (const img of document.querySelectorAll('img[data-poster-fallback]')) {
  function fallback() {
    const next = img.dataset.posterFallback;
    if (!next) return;
    if (next === '/assets/storefront-fallback.svg') delete img.dataset.posterFallback;
    else img.dataset.posterFallback = '/assets/storefront-fallback.svg';
    img.src = next;
    const figure = img.closest('figure');
    figure.dataset.imageStatus = 'FALLBACK';
    const credit = figure.querySelector('[data-poster-credit]');
    if (credit) credit.textContent = 'Poster pengganti TIKUM';
  }
  img.addEventListener('error', fallback);
  if (img.complete && !img.naturalWidth) fallback();
}