// script.js
document.addEventListener('DOMContentLoaded', () => {
  // ---------- Elements ----------
  const tabs = document.querySelectorAll('.tab');
  const panels = document.querySelectorAll('[data-panel]');
  const titleForm = document.getElementById('titleForm');
  const titleInput = document.getElementById('titleInput');
  const titleResults = document.getElementById('titleResults');
  const genreForm = document.getElementById('genreForm');
  const genreSelect = document.getElementById('genreSelect');
  const genreResults = document.getElementById('genreResults');
  const loadMoreBtn = document.getElementById('loadMoreBtn');
  const toggles = document.querySelectorAll('.toggle');
  const filterBar = document.getElementById('filterBar');
  const filtersBtn = document.getElementById('filtersBtn');
  const filterPanel = document.getElementById('filterPanel');
  const filterRating = document.getElementById('filterRating');
  const filterDecade = document.getElementById('filterDecade');
  const clearFiltersBtn = document.getElementById('clearFilters');

  let currentTab = 'title';

  // ---------- Helpers ----------
  const FRIENDLY = {
    offline: {
      heading: "Can't reach the movie service",
      message: 'Check your internet connection, then try again.'
    },
    rateLimit: {
      heading: 'Lots of searches right now',
      message: 'Please wait a minute, then try again.'
    },
    unavailable: {
      heading: 'The movie service is unavailable',
      message: "It isn't responding right now. Please try again in a few minutes."
    },
    generic: {
      heading: "Those results didn't load",
      message: 'Please try again in a moment.'
    }
  };

  async function apiGet(params) {
    // Every request goes to the serverless function at /api/movies, which holds the API keys.
    const url = new URL('/api/movies', window.location.origin);
    Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, value));

    let response;
    try {
      response = await fetch(url);
    } catch {
      const err = new Error(FRIENDLY.offline.message);
      err.friendly = FRIENDLY.offline;
      throw err;
    }

    if (!response.ok) {
      let kind = 'generic';
      if (response.status === 429) kind = 'rateLimit';
      else if (response.status >= 500 || response.status === 401 || response.status === 403) kind = 'unavailable';
      const err = new Error(FRIENDLY[kind].message);
      err.friendly = FRIENDLY[kind];
      err.status = response.status;
      throw err;
    }
    return response.json();
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeUrl(value) {
    return typeof value === 'string' && /^https?:\/\//i.test(value) ? value : '';
  }

  function formatRuntime(minutes) {
    if (!minutes) return '';
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    if (h === 0) return `${m} min`;
    return m ? `${h}h ${m}m` : `${h}h`;
  }

  const TYPE_LABEL = { free: 'Free', ads: 'Free with ads', addon: 'Add-on', rent: 'Rent', buy: 'Buy' };

  const showsById = new Map(); // every card's data, so its streaming chips can be upgraded later
  const linkCache = new Map(); // direct-link chips already fetched this visit
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

  function chipsHtml(options, fallbackLink) {
    const html = options.map(opt => {
      const link = safeUrl(opt.link) || safeUrl(fallbackLink);
      if (!link) return '';
      const label = TYPE_LABEL[opt.type];
      return `<a class="chip" href="${escapeHtml(link)}" target="_blank" rel="noopener">${escapeHtml(opt.name)}${label ? ` <small>${label}</small>` : ''}</a>`;
    }).join('');
    return html ? `<div class="chips">${html}</div>` : '';
  }

  const NOT_STREAMING = '<p class="not-streaming">Not streaming in the US right now.</p>';

  // Cards first show TMDB's list of services, which opens a general where-to-watch page. A moment
  // later each card is upgraded in the background with links straight to the title on each service.
  function whereToWatchHtml(show) {
    const options = Array.isArray(show.streaming) ? show.streaming : [];
    return chipsHtml(options, show.watchLink) || NOT_STREAMING;
  }

  // ---------- Direct links (loaded automatically) ----------
  const MAX_WORKERS = 3;
  const upgradeQueue = [];
  let activeWorkers = 0;
  let directLinksOff = false; // set when the daily limit is hit or the lookup isn't configured

  async function requestDirectLinks(imdbId) {
    const data = await apiGet({ action: 'streaming', imdb: imdbId });
    return chipsHtml(Array.isArray(data.streaming) ? data.streaming : [], '');
  }

  async function upgradeCard(item) {
    const { el, show } = item;
    let html = linkCache.get(show.imdbId);

    if (!html) {
      try {
        html = await requestDirectLinks(show.imdbId);
      } catch (err) {
        if (err.status === 429) {
          await sleep(1200); // might only be a per-second limit, so try once more
          try {
            html = await requestDirectLinks(show.imdbId);
          } catch (retryErr) {
            if (retryErr.status === 429 || retryErr.status === 503) {
              directLinksOff = true;
              upgradeQueue.length = 0;
            }
          }
        } else if (err.status === 503) {
          directLinksOff = true;
          upgradeQueue.length = 0;
        }
      }
      if (html) linkCache.set(show.imdbId, html);
    }

    // If anything went wrong the general links stay in place, so the card is never empty.
    if (html && el.isConnected) el.innerHTML = html;
  }

  async function runWorker() {
    while (upgradeQueue.length && !directLinksOff) {
      await upgradeCard(upgradeQueue.shift());
    }
    activeWorkers -= 1;
  }

  function queueDirectLinks(root) {
    if (directLinksOff) return;
    root.querySelectorAll('.where-body[data-show-id]:not([data-queued])').forEach(el => {
      if (el.closest('.card')?.hidden) return; // hidden cards are queued once they're shown again
      el.dataset.queued = '1';
      const show = showsById.get(el.dataset.showId);
      if (!show || !show.imdbId || !Array.isArray(show.streaming) || show.streaming.length === 0) return;
      upgradeQueue.push({ el, show });
    });
    while (activeWorkers < MAX_WORKERS && upgradeQueue.length) {
      activeWorkers += 1;
      runWorker();
    }
  }

  function cardHtml(show) {
    showsById.set(show.id, show);
    const title = show.title || 'Untitled';
    const year = show.year || '';
    const rating = typeof show.rating === 'number' ? `★ ${show.rating.toFixed(1)}` : 'No rating';
    const isSeries = show.mediaType === 'tv';

    let length = '';
    if (isSeries && show.seasons) {
      length = `${show.seasons} season${show.seasons === 1 ? '' : 's'}`;
    } else {
      length = formatRuntime(show.runtime);
    }

    const poster = safeUrl(show.poster);
    const posterHtml = poster
      ? `<img src="${escapeHtml(poster)}" alt="Poster for ${escapeHtml(title)}" loading="lazy" onerror="this.outerHTML='<div class=&quot;poster-fallback&quot;>No poster</div>'" />`
      : '<div class="poster-fallback">No poster</div>';

    return `
      <article class="card" data-type="${isSeries ? 'tv' : 'movie'}" data-rating="${typeof show.rating === 'number' ? show.rating : ''}" data-year="${escapeHtml(year)}">
        <div class="poster">${posterHtml}</div>
        <div class="card-body">
          <h3 class="card-title">${escapeHtml(title)}${year ? ` <span class="year">(${escapeHtml(year)})</span>` : ''}</h3>
          <p class="meta">
            <span class="rating">${rating}</span>
            ${length ? `<span>${escapeHtml(length)}</span>` : ''}
            <span>${isSeries ? 'TV Show' : 'Movie'}</span>
          </p>
          <div class="overview-wrap">
            <p class="overview">${escapeHtml(show.overview || 'No description available.')}</p>
            <button type="button" class="more-link" aria-expanded="false" hidden>Read more</button>
          </div>
          <div class="where">
            <span class="where-label">Where to watch</span>
            <div class="where-body" data-show-id="${escapeHtml(show.id)}">${whereToWatchHtml(show)}</div>
          </div>
        </div>
      </article>`;
  }

  // ---------- Loading, messages and errors ----------
  // Placeholder cards in the same grid as real results, so the page doesn't jump when they arrive.
  function showSkeleton(container, count = 6) {
    container.hidden = false;
    const cards = Array.from({ length: count }, () => `
      <div class="card card-skeleton" aria-hidden="true">
        <div class="poster skel"></div>
        <div class="card-body">
          <div class="skel skel-line w60"></div>
          <div class="skel skel-line w40"></div>
          <div class="skel skel-line w80"></div>
          <div class="skel skel-line"></div>
          <div class="skel skel-line w40"></div>
        </div>
      </div>`).join('');
    container.innerHTML = `<p class="sr-only">Loading results</p><div class="grid">${cards}</div>`;
  }

  function showMessage(container, heading, body) {
    container.hidden = false;
    container.innerHTML = `<div class="message"><h3>${escapeHtml(heading)}</h3><p>${escapeHtml(body)}</p></div>`;
  }

  // Shows a plain-language error with a Try again button. With append, the error is added below
  // existing results instead of replacing them (used when Load more fails).
  function showError(container, err, retry, { append = false } = {}) {
    const info = err.friendly || FRIENDLY.generic;
    const wrap = document.createElement('div');
    wrap.innerHTML = `<div class="message error">
        <h3>${escapeHtml(info.heading)}</h3>
        <p>${escapeHtml(err.message || info.message)}</p>
        ${retry ? '<button type="button" class="btn-secondary btn-small" data-retry>Try again</button>' : ''}
      </div>`;
    const node = wrap.firstElementChild;
    if (append) {
      container.querySelectorAll('.message.error').forEach(old => old.remove());
    } else {
      container.hidden = false;
      container.innerHTML = '';
    }
    container.appendChild(node);
    if (retry) node.querySelector('[data-retry]').addEventListener('click', retry);
  }

  // "Read more" only shows when a description is actually cut off, which depends on the card width,
  // so it is re-checked after results render, when the window resizes and when cards are shown again.
  function updateOverviewToggles(root = document) {
    root.querySelectorAll('.overview-wrap').forEach(wrap => {
      const text = wrap.querySelector('.overview');
      const button = wrap.querySelector('.more-link');
      if (text.classList.contains('expanded')) {
        button.hidden = false;
        return;
      }
      if (wrap.closest('.card')?.hidden) return;
      button.hidden = text.scrollHeight <= text.clientHeight + 1;
    });
  }

  document.addEventListener('click', e => {
    const button = e.target.closest('.more-link');
    if (button) {
      const text = button.closest('.overview-wrap').querySelector('.overview');
      const expanded = text.classList.toggle('expanded');
      button.setAttribute('aria-expanded', String(expanded));
      button.textContent = expanded ? 'Show less' : 'Read more';
      return;
    }
    if (e.target.closest('[data-clear-filters]')) clearFilters();
  });

  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => updateOverviewToggles(), 150);
  });
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => updateOverviewToggles());
  }

  // ---------- Summaries, filters and type toggles ----------
  function summaryText(count, forText, note) {
    return `${count} result${count === 1 ? '' : 's'} ${forText}${note}`;
  }

  function summaryHtml(count, forText, note = '') {
    return `<p class="results-summary" data-for="${escapeHtml(forText)}" data-note="${escapeHtml(note)}">${escapeHtml(summaryText(count, forText, note))}</p>`;
  }

  const DECADES = { '2020s': [2020, 2029], '2010s': [2010, 2019], '2000s': [2000, 2009], before2000: [1000, 1999] };
  const filters = { minRating: 0, decade: '' };

  function filtersActive() {
    return filters.minRating > 0 || filters.decade !== '';
  }

  function passesFilters(card) {
    if (filters.minRating) {
      const rating = parseFloat(card.dataset.rating);
      if (!(rating >= filters.minRating)) return false;
    }
    if (filters.decade) {
      const year = parseInt(card.dataset.year, 10);
      const [from, to] = DECADES[filters.decade];
      if (!(year >= from && year <= to)) return false;
    }
    return true;
  }

  function refreshSummary(container) {
    const summary = container.querySelector('.results-summary');
    if (!summary) return;
    const total = container.querySelectorAll('.card[data-type]').length;
    const visible = container.querySelectorAll('.card[data-type]:not([hidden])').length;

    if (total > 0 && visible === 0) {
      summary.innerHTML = filtersActive()
        ? `${escapeHtml('No titles match these filters.')} <button type="button" class="link-btn" data-clear-filters>Clear filters</button>`
        : escapeHtml('Nothing matches the selected filters. Turn Movies or TV Shows back on to see more.');
      return;
    }
    summary.textContent = summary.hasAttribute('data-trending')
      ? 'Trending now'
      : summaryText(visible, summary.dataset.for || '', summary.dataset.note || '');
  }

  // Shows the Filters button only when the visible tab has results.
  function updateFilterBar() {
    const container = currentTab === 'genre' ? genreResults : titleResults;
    filterBar.hidden = !container.querySelector('.card[data-type]');
    filtersBtn.dataset.active = String(filtersActive());
  }

  // Cards are hidden or shown from the type toggles and the filters together. Nothing is fetched
  // again, so changing a filter is instant.
  function applyTypeFilter() {
    document.querySelectorAll('.card[data-type]').forEach(card => {
      card.hidden = !selectedTypes[card.dataset.type] || !passesFilters(card);
    });
    [titleResults, genreResults].forEach(container => {
      refreshSummary(container);
      updateOverviewToggles(container);
      queueDirectLinks(container);
    });
    updateFilterBar();
  }

  function clearFilters() {
    filters.minRating = 0;
    filters.decade = '';
    filterRating.value = '0';
    filterDecade.value = '';
    applyTypeFilter();
  }

  filtersBtn.addEventListener('click', () => {
    const open = filterPanel.hidden;
    filterPanel.hidden = !open;
    filtersBtn.setAttribute('aria-expanded', String(open));
  });
  filterRating.addEventListener('change', () => {
    filters.minRating = Number(filterRating.value);
    applyTypeFilter();
  });
  filterDecade.addEventListener('change', () => {
    filters.decade = filterDecade.value;
    applyTypeFilter();
  });
  clearFiltersBtn.addEventListener('click', clearFilters);

  // A fetch of 'both' covers any selection; a fetch of one type only covers that type.
  function covers(fetchedType, wantedType) {
    return fetchedType === 'both' || fetchedType === wantedType;
  }

  // Narrowing the selection just hides cards. Widening it to a type that was never fetched (for
  // example searching Movies only, then turning TV Shows on) fetches again so those titles appear.
  function onTypesChanged() {
    applyTypeFilter();
    const wanted = currentType();
    if (lastTitleQuery && titleFetchedType && !covers(titleFetchedType, wanted)) {
      runTitleSearch(lastTitleQuery);
    }
    if (genreState.genre && genreState.type && !covers(genreState.type, wanted)) {
      loadGenreResults(true, true);
    }
  }

  // ---------- Movies / TV Shows toggles ----------
  // Both are on by default. The Title and Genre tabs share one selection, and at least one
  // option always stays on.
  const selectedTypes = { movie: true, tv: true };

  function currentType() {
    if (selectedTypes.movie && selectedTypes.tv) return 'both';
    return selectedTypes.movie ? 'movie' : 'series';
  }

  function syncToggles() {
    toggles.forEach(btn => {
      btn.setAttribute('aria-pressed', String(selectedTypes[btn.dataset.type]));
    });
  }

  toggles.forEach(btn => {
    btn.addEventListener('click', () => {
      const type = btn.dataset.type;
      const others = Object.keys(selectedTypes).filter(t => t !== type);
      if (selectedTypes[type] && !others.some(t => selectedTypes[t])) return; // keep one on
      selectedTypes[type] = !selectedTypes[type];
      syncToggles();
      renderGenreOptions();
      onTypesChanged();
    });
  });

  // ---------- Tabs ----------
  function selectTab(name) {
    currentTab = name;
    tabs.forEach(tab => {
      const active = tab.dataset.tab === name;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    });
    panels.forEach(panel => { panel.hidden = panel.dataset.panel !== name; });
    document.querySelectorAll('[data-results]').forEach(section => {
      const hasContent = section.innerHTML.trim() !== '';
      section.hidden = section.dataset.results !== name || !hasContent;
    });
    loadMoreBtn.hidden = !(name === 'genre' && genreState.hasMore);
    updateOverviewToggles();
    updateFilterBar();
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => selectTab(tab.dataset.tab));
    tab.addEventListener('keydown', e => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const next = tabs[(index + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      next.focus();
      selectTab(next.dataset.tab);
    });
  });

  // ---------- Trending (shown on load) ----------
  // Trending always fetches both movies and shows; the toggles decide what is visible, so changing
  // them never triggers a new request.
  async function loadTrending() {
    lastTitleQuery = '';
    titleFetchedType = 'both';
    showSkeleton(titleResults);
    try {
      const data = await apiGet({ action: 'trending' });
      if (!Array.isArray(data) || data.length === 0) {
        showMessage(titleResults, 'Trending titles are unavailable right now', 'Search above to find a movie or show.');
        return;
      }
      titleResults.innerHTML =
        '<p class="results-summary" data-trending>Trending now</p>' +
        `<div class="grid">${data.map(cardHtml).join('')}</div>`;
      applyTypeFilter();
    } catch (err) {
      showError(titleResults, err, loadTrending);
    }
  }

  // ---------- Title search ----------
  let lastTitleQuery = '';
  let titleFetchedType = null;

  async function runTitleSearch(query) {
    const type = currentType();
    lastTitleQuery = query;
    titleFetchedType = null;
    showSkeleton(titleResults);
    try {
      const data = await apiGet({ action: 'search', query, type });
      titleFetchedType = type;
      if (!Array.isArray(data) || data.length === 0) {
        const hint = type === 'both'
          ? 'Check the spelling and try again.'
          : 'Check the spelling, or turn on both Movies and TV Shows to search everything.';
        showMessage(titleResults, `No results for "${query}"`, hint);
        return;
      }

      titleResults.innerHTML =
        summaryHtml(data.length, `for "${query}"`) +
        `<div class="grid">${data.map(cardHtml).join('')}</div>`;
      applyTypeFilter();
    } catch (err) {
      showError(titleResults, err, () => runTitleSearch(query));
    }
  }

  titleForm.addEventListener('submit', e => {
    e.preventDefault();
    const query = titleInput.value.trim();
    if (!query) return;
    runTitleSearch(query);
  });

  // ---------- Genre browse ----------
  const genreState = {
    genre: '',
    type: '',
    label: '',
    page: 0,
    hasMore: false,
    seen: new Set()
  };

  // The genre list comes from the API route once. It lists which of Movies / TV Shows each genre
  // exists for, so the dropdown only offers genres that fit the current toggles.
  let allGenres = [];

  function renderGenreOptions() {
    const previous = genreSelect.value;
    genreSelect.innerHTML = '<option value="">Choose a genre</option>';
    allGenres
      .filter(genre => genre.types.some(type => selectedTypes[type]))
      .forEach(genre => {
        const option = document.createElement('option');
        option.value = genre.slug;
        option.textContent = genre.name;
        genreSelect.appendChild(option);
      });
    genreSelect.value = previous;
    if (genreSelect.value !== previous) genreSelect.value = '';
  }

  async function loadGenres() {
    try {
      allGenres = await apiGet({ action: 'genres' });
    } catch {
      genreSelect.innerHTML = '<option value="">Genres unavailable</option>';
      return;
    }
    renderGenreOptions();
  }

  // reset starts a fresh list; refresh does the same for the genre already on screen (used when
  // a toggle is switched on for a type the last fetch didn't include).
  async function loadGenreResults(reset, refresh = false) {
    if (reset) {
      if (!refresh) {
        genreState.genre = genreSelect.value;
        genreState.label = genreSelect.options[genreSelect.selectedIndex].textContent;
      }
      genreState.type = currentType();
      genreState.page = 0;
      genreState.hasMore = false;
      genreState.seen = new Set();
      loadMoreBtn.hidden = true;
      showSkeleton(genreResults);
    } else {
      loadMoreBtn.disabled = true;
      loadMoreBtn.textContent = 'Loading…';
    }

    try {
      const data = await apiGet({
        action: 'browse',
        type: genreState.type,
        genre: genreState.genre,
        page: genreState.page + 1
      });
      genreState.page = data.page || genreState.page + 1;
      genreState.hasMore = Boolean(data.hasMore);

      const shows = Array.isArray(data.results) ? data.results : [];
      const newShows = shows.filter(show => {
        if (genreState.seen.has(show.id)) return false;
        genreState.seen.add(show.id);
        return true;
      });

      // Some genres only exist for one type (Horror is movies only, Reality is TV only), so say so.
      const used = Array.isArray(data.types) ? data.types : [];
      const wanted = genreState.type === 'both' ? 2 : 1;
      const only = used.length > 0 && used.length < wanted
        ? ` (${used[0] === 'movie' ? 'movies' : 'TV shows'} only)`
        : '';
      const summary = summaryHtml(newShows.length, `for ${genreState.label}`, only);
      const grid = newShows.map(cardHtml).join('');
      if (reset) {
        genreResults.innerHTML = summary + (grid ? `<div class="grid">${grid}</div>` : '<p class="message">No results found.</p>');
      } else if (grid) {
        genreResults.querySelector('.grid').insertAdjacentHTML('beforeend', grid);
      }
      loadMoreBtn.hidden = !genreState.hasMore;
      applyTypeFilter();
    } catch (err) {
      if (reset) {
        showError(genreResults, err, () => loadGenreResults(true));
      } else {
        showError(genreResults, err, () => loadGenreResults(false), { append: true });
      }
    } finally {
      loadMoreBtn.disabled = false;
      loadMoreBtn.textContent = 'Load more';
    }
  }

  genreForm.addEventListener('submit', e => {
    e.preventDefault();
    loadGenreResults(true);
  });

  loadMoreBtn.addEventListener('click', () => loadGenreResults(false));
  loadGenres();
  loadTrending();
});
