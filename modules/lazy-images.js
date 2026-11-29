const TRANSPARENT_PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';

let lazyImageObserver = null;

function getLazyImageObserver() {
  if (lazyImageObserver) return lazyImageObserver;
  lazyImageObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      loadLazyImage(entry.target);
    });
  }, { rootMargin: '200px 0px' });
  return lazyImageObserver;
}

export function registerLazyImage(img, src) {
  if (!img || !src) return;
  img.dataset.src = src;
  img.src = TRANSPARENT_PIXEL;
  img.loading = 'lazy';
  img.decoding = 'async';
  img.classList.add('is-loading');
  getLazyImageObserver().observe(img);
}

export function loadLazyImage(img) {
  if (!img || !img.dataset || !img.dataset.src) return;
  const actualSrc = img.dataset.src;
  delete img.dataset.src;

  const done = () => {
    img.classList.remove('is-loading');
  };
  img.addEventListener('load', done, { once: true });
  img.addEventListener('error', done, { once: true });
  img.src = actualSrc;

  if (img.complete && img.naturalWidth > 0) {
    done();
  }
  if (lazyImageObserver) {
    lazyImageObserver.unobserve(img);
  }
}
