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
  const filterWraps = document.querySelectorAll('.filter-wrap');
  const filterRatingSelects = document.querySelectorAll('.filter-rating');
  const filterDecadeSelects = document.querySelectorAll('.filter-decade');
  const filterServiceSelects = document.querySelectorAll('.filter-service');
  const filterRuntimeSelects = document.querySelectorAll('.filter-runtime');
  const filterFreeButtons = document.querySelectorAll('.filter-free');
  const activeFilters = document.getElementById('activeFilters');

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

  // Sends a request to /api/movies and turns failed responses into friendly errors.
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

  // Escapes text before it is placed into HTML, so API data can't inject markup.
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

  // Builds the service chips for a card. Each chip links to the title on that service.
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
  // Each card's streaming data from Watchmode is the source of truth for the
  // Free filter. A card only counts as free once that data confirms a free option.
  const MAX_WORKERS = 3;
  const upgradeQueue = [];
  let activeWorkers = 0;
  let directLinksOff = false; // set when the monthly limit is reached or the lookup isn't configured

  // Fetches one title's streaming options from the server.
  async function requestDirectLinks(imdbId) {
    const data = await apiGet({ action: 'streaming', imdb: imdbId });
    const streaming = Array.isArray(data.streaming) ? data.streaming : [];
    return { html: chipsHtml(streaming, ''), streaming };
  }

  // Replaces a card's general links with direct links and records whether it is free.
  async function upgradeCard(item) {
    const { el, show } = item;
    const card = el.closest('.card');
    let result = linkCache.get(show.imdbId);

    if (!result) {
      try {
        result = await requestDirectLinks(show.imdbId);
      } catch (err) {
        if (err.status === 429) {
          await sleep(1200); // might only be a per-second limit, so try once more
          try {
            result = await requestDirectLinks(show.imdbId);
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
      if (result) linkCache.set(show.imdbId, result);
    }

    // If the lookup failed, the general links stay and the card stays unverified, so Free hides it.
    if (!result || !el.isConnected) return;
    el.innerHTML = result.html || NOT_STREAMING;
    if (card) {
      card.dataset.verified = 'true';
      card.dataset.free = result.streaming.some(opt => opt.type === 'free') ? 'true' : 'false';
    }
    if (filters.free) applyTypeFilter();
  }

  // Works through the direct-link queue, so only a few requests run at once.
  async function runWorker() {
    while (upgradeQueue.length && !directLinksOff) {
      await upgradeCard(upgradeQueue.shift());
    }
    activeWorkers -= 1;
  }

  // Cards are checked unless a toggle or other filter already hides them. Titles hidden only
  // because Free is waiting for their check are still checked.
  function queueDirectLinks(root) {
    if (directLinksOff) return;
    root.querySelectorAll('.where-body[data-show-id]:not([data-queued])').forEach(el => {
      const card = el.closest('.card');
      if (!card || !shouldVerify(card)) return;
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

  // Returns the HTML for one result card.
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

    const streaming = Array.isArray(show.streaming) ? show.streaming : [];
    const serviceNames = [...new Set(streaming.map(opt => normalizeService(opt.name)).filter(Boolean))];
    // "Free" means free to watch or free with ads. Subscription-only and rent/buy titles don't count.

    const poster = safeUrl(show.poster);
    const posterHtml = poster
      ? `<img src="${escapeHtml(poster)}" alt="Poster for ${escapeHtml(title)}" loading="lazy" onerror="this.outerHTML='<div class=&quot;poster-fallback&quot;>No poster</div>'" />`
      : '<div class="poster-fallback">No poster</div>';

    return `
      <article class="card" data-type="${isSeries ? 'tv' : 'movie'}" data-rating="${typeof show.rating === 'number' ? show.rating : ''}" data-year="${escapeHtml(year)}" data-runtime="${show.runtime || ''}" data-services="${escapeHtml(serviceNames.join('|'))}" data-free="false" data-verified="${streaming.length ? 'false' : 'true'}">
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
    syncSections();
  }

  // Shows a plain message (such as "no results") in place of the results.
  function showMessage(container, heading, body) {
    container.hidden = false;
    container.innerHTML = `<div class="message"><h3>${escapeHtml(heading)}</h3><p>${escapeHtml(body)}</p></div>`;
    syncSections();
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
    syncSections();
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

  // Builds the results line above a list, such as "12 results for ...".
  function summaryHtml(count, forText, note = '') {
    return `<p class="results-summary" data-for="${escapeHtml(forText)}" data-note="${escapeHtml(note)}">${escapeHtml(summaryText(count, forText, note))}</p>`;
  }

  const DECADES = { '2020s': [2020, 2029], '2010s': [2010, 2019], '2000s': [2000, 2009], before2000: [1000, 1999] };
  const filters = { minRating: 0, decade: '', service: '', runtime: '', free: false };
  const RUNTIME_RANGES = { short: [0, 89], medium: [90, 120], long: [121, Infinity] };

  function filtersActive() {
    return filters.minRating > 0 || filters.decade !== '' || filters.service !== ''
      || filters.runtime !== '' || filters.free;
  }

  // Merges service variants into one name, e.g. "Apple TV Store" and "Apple TV Amazon Channel"
  // both become "Apple TV", and "Amazon Prime Video" becomes "Prime Video".
  function normalizeService(raw) {
    const name = String(raw || '').trim();
    if (/^apple tv/i.test(name)) return 'Apple TV';
    if (/^(amazon )?prime video/i.test(name)) return 'Prime Video';
    return name
      .replace(/\s+(amazon channel|amazon store|store|channel)$/i, '')
      .replace(/\s+with ads$/i, '');
  }

  // Lists the streaming services of every loaded title, so the dropdown offers what's on screen.
  // It's only rebuilt when the list changes, so an open dropdown isn't disrupted.
  let serviceListKey = '';
  function rebuildServiceOptions() {
    const names = new Set();
    document.querySelectorAll('.card[data-services]').forEach(card => {
      card.dataset.services.split('|').filter(Boolean).forEach(name => names.add(name));
    });
    const sorted = [...names].sort((a, b) => a.localeCompare(b));
    const key = sorted.join('|');
    if (key === serviceListKey) return;
    serviceListKey = key;
    filterServiceSelects.forEach(select => {
      const current = select.value;
      select.innerHTML = '<option value="">Any service</option>' +
        sorted.map(name => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('');
      select.value = sorted.includes(current) ? current : '';
    });
  }

  // Applies the service, runtime, rating and year filters to one card.
  function passesOtherFilters(card) {
    if (filters.service) {
      const names = (card.dataset.services || '').split('|');
      if (!names.includes(filters.service)) return false;
    }
    if (filters.runtime) {
      if (card.dataset.type === 'tv') return false; // shows have no single runtime
      const minutes = parseInt(card.dataset.runtime, 10);
      if (!minutes) return false;
      const [from, to] = RUNTIME_RANGES[filters.runtime];
      if (minutes < from || minutes > to) return false;
    }
    if (filters.decade) {
      const year = parseInt(card.dataset.year, 10);
      const [from, to] = DECADES[filters.decade];
      if (!(year >= from && year <= to)) return false;
    }
    return true;
  }

  // With Free on, a title only shows once its live availability is checked and it is free.
  function passesFilters(card) {
    if (!passesOtherFilters(card)) return false;
    if (filters.free && !(card.dataset.verified === 'true' && card.dataset.free === 'true')) return false;
    return true;
  }

  // A card needs checking when no toggle or other filter hides it.
  function shouldVerify(card) {
    return Boolean(selectedTypes[card.dataset.type]) && passesOtherFilters(card);
  }

  function hasPendingChecks(container) {
    return [...container.querySelectorAll('.card[data-type]')]
      .some(card => card.dataset.verified !== 'true' && shouldVerify(card));
  }

  // Updates the results line to match what is visible, including the Free messages.
  function refreshSummary(container) {
    const summary = container.querySelector('.results-summary');
    if (!summary) return;
    const total = container.querySelectorAll('.card[data-type]').length;
    const visible = container.querySelectorAll('.card[data-type]:not([hidden])').length;

    if (total > 0 && visible === 0) {
      if (filters.free && directLinksOff) {
        summary.textContent = "Free titles can't be checked right now. Try again later.";
      } else if (filters.free && hasPendingChecks(container)) {
        summary.textContent = 'Checking which titles are free…';
      } else if (filtersActive()) {
        summary.innerHTML = `${escapeHtml('No titles match these filters.')} <button type="button" class="link-btn" data-clear-filters>Clear filters</button>`;
      } else {
        summary.textContent = 'Nothing matches the selected filters. Turn Movies or TV Shows back on to see more.';
      }
      return;
    }
    summary.textContent = summary.dataset.trending
      || summaryText(visible, summary.dataset.for || '', summary.dataset.note || '');
  }

  // Shows the Filters button only when the visible tab has results.
  function updateFilterBar() {
    filterWraps.forEach(wrap => {
      wrap.querySelector('.filters-btn').dataset.active = String(filtersActive());
    });
  }

  // Cards are hidden or shown from the type toggles and the filters together. Nothing is fetched
  // again, so changing a filter is instant.
  function applyTypeFilter() {
    document.querySelectorAll('.card[data-type]').forEach(card => {
      card.hidden = !selectedTypes[card.dataset.type] || !passesFilters(card);
    });
    rebuildServiceOptions();
    renderActiveFilters();
    [titleResults, genreResults].forEach(container => {
      refreshSummary(container);
      updateOverviewToggles(container);
      queueDirectLinks(container);
    });
    updateFilterBar();
    syncSections();
  }

  // Keeps the Title and Genre popovers showing the same choices.
  function syncFilterControls() {
    filterRatingSelects.forEach(select => { select.value = String(filters.minRating); });
    filterDecadeSelects.forEach(select => { select.value = filters.decade; });
    filterServiceSelects.forEach(select => { select.value = filters.service; });
    filterRuntimeSelects.forEach(select => { select.value = filters.runtime; });
    filterFreeButtons.forEach(button => button.setAttribute('aria-pressed', String(filters.free)));
    renderActiveFilters();
  }

  // Resets every filter and updates the results and the chips.
  function clearFilters() {
    filters.minRating = 0;
    filters.decade = '';
    filters.service = '';
    filters.runtime = '';
    const wasFree = filters.free;
    filters.free = false;
    syncFilterControls();
    if (wasFree) refetchForFree();
    else applyTypeFilter();
  }

  // Whether Free can be checked this month. When the Watchmode credits run out, the Free option is
  // hidden and the rest of the site keeps working.
  let freeAvailable = true;

  // Shows or hides the Free option based on whether Watchmode credits remain.
  function applyFreeAvailability(available) {
    if (available === freeAvailable) return;
    freeAvailable = available;
    filterFreeButtons.forEach(button => { button.parentElement.hidden = !available; });
    if (!available && filters.free) setFree(false);
  }

  async function loadFreeAvailability() {
    try {
      const data = await apiGet({ action: 'quota' });
      applyFreeAvailability(data.freeAvailable !== false);
    } catch {
      // Keep the current state if the check itself fails.
    }
  }

  // Which results are on screen. The tabs only switch the search form; the results stay until a
  // new title search or genre is loaded.
  let activeSection = 'title';

  // Background refreshes (Free or the type toggles changed) update the list without showing it.
  function refetchTitle(activate = false) {
    if (lastTitleQuery) runTitleSearch(lastTitleQuery, activate);
    else loadTrending({ activate });
  }

  // Turning Free on or off changes what the server returns, so the current search or genre is fetched again.
  function refetchForFree() {
    refetchTitle();
    if (genreState.genre) loadGenreResults(true, true);
  }

  // Turns the Free filter on or off, refetching results when the choice changes what the server returns.
  function setFree(value) {
    const changed = filters.free !== value;
    filters.free = value;
    syncFilterControls();
    if (changed) refetchForFree();
    else applyTypeFilter();
  }

  function setFilterPanel(wrap, open) {
    wrap.querySelector('.filter-panel').hidden = !open;
    wrap.querySelector('.filters-btn').setAttribute('aria-expanded', String(open));
  }

  // Only one popover is open at a time. Closing happens on the button, outside clicks and Escape.
  function closeFilterPanels(except) {
    filterWraps.forEach(wrap => {
      if (wrap !== except) setFilterPanel(wrap, false);
    });
  }

  filterWraps.forEach(wrap => {
    wrap.querySelector('.filters-btn').addEventListener('click', () => {
      const open = wrap.querySelector('.filter-panel').hidden;
      closeFilterPanels(wrap);
      setFilterPanel(wrap, open);
    });
  });

  // Each control reads its value into the shared filters, syncs the other popover, and reapplies.
  function bindFilter(selects, event, read) {
    selects.forEach(control => {
      control.addEventListener(event, () => {
        read(control);
        syncFilterControls();
        applyTypeFilter();
      });
    });
  }

  bindFilter(filterRatingSelects, 'change', c => { filters.minRating = Number(c.value); });
  bindFilter(filterDecadeSelects, 'change', c => { filters.decade = c.value; });
  bindFilter(filterServiceSelects, 'change', c => { filters.service = c.value; });
  bindFilter(filterRuntimeSelects, 'change', c => { filters.runtime = c.value; });
  filterFreeButtons.forEach(button => {
    button.addEventListener('click', () => setFree(!filters.free));
  });

  // Each active filter shows as a removable chip above the results.
  const FILTER_LABELS = {
    service: value => value,
    minRating: value => `${value}+ rating`,
    decade: value => ({ '2020s': '2020s', '2010s': '2010s', '2000s': '2000s', before2000: 'Before 2000' })[value],
    runtime: value => ({ short: 'Under 90 min', medium: '90 to 120 min', long: 'Over 2 hours' })[value],
    free: () => 'Free'
  };

  function activeFilterList() {
    const list = [];
    if (filters.service) list.push({ key: 'service', label: filters.service });
    if (filters.minRating) list.push({ key: 'minRating', label: FILTER_LABELS.minRating(filters.minRating) });
    if (filters.decade) list.push({ key: 'decade', label: FILTER_LABELS.decade(filters.decade) });
    if (filters.runtime) list.push({ key: 'runtime', label: FILTER_LABELS.runtime(filters.runtime) });
    if (filters.free) list.push({ key: 'free', label: FILTER_LABELS.free() });
    return list;
  }

  function renderActiveFilters() {
    const list = activeFilterList();
    activeFilters.hidden = list.length === 0;
    if (list.length === 0) {
      activeFilters.innerHTML = '';
      return;
    }
    activeFilters.innerHTML = list.map(item =>
      `<span class="active-chip">${escapeHtml(item.label)}<button type="button" class="chip-x" data-remove-filter="${item.key}" aria-label="Remove ${escapeHtml(item.label)} filter">×</button></span>`
    ).join('') + '<button type="button" class="link-btn" data-clear-filters>Clear all</button>';
  }

  // Removes one filter, used by the chip close buttons.
  function removeFilter(key) {
    if (key === 'service') filters.service = '';
    if (key === 'minRating') filters.minRating = 0;
    if (key === 'decade') filters.decade = '';
    if (key === 'runtime') filters.runtime = '';
    if (key === 'free') {
      setFree(false);
      return;
    }
    syncFilterControls();
    applyTypeFilter();
  }

  activeFilters.addEventListener('click', e => {
    const remove = e.target.closest('[data-remove-filter]');
    if (remove) removeFilter(remove.dataset.removeFilter);
  });

  document.addEventListener('click', e => {
    if (!e.target.closest('.filter-wrap')) closeFilterPanels(null);
  });

  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    const open = [...filterWraps].find(wrap => !wrap.querySelector('.filter-panel').hidden);
    if (!open) return;
    const button = open.querySelector('.filters-btn');
    closeFilterPanels(null);
    button.focus();
  });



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
      runTitleSearch(lastTitleQuery, false);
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

  // Shows whichever results were loaded last, and the Load more button for genre results.
  function syncSections() {
    const showGenre = activeSection === 'genre' && genreResults.innerHTML.trim() !== '';
    const showTitle = !showGenre && titleResults.innerHTML.trim() !== '';
    titleResults.hidden = !showTitle;
    genreResults.hidden = !showGenre;
    loadMoreBtn.hidden = !(showGenre && genreState.hasMore);
  }

  // ---------- Tabs ----------
  function selectTab(name) {
    currentTab = name;
    tabs.forEach(tab => {
      const active = tab.dataset.tab === name;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    });
    panels.forEach(panel => { panel.hidden = panel.dataset.panel !== name; });
    syncSections();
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
  // them never triggers a new request. With Free on, the list is popular free titles instead, so
  // every title shown is genuinely free to watch.
  async function loadTrending({ activate = false } = {}) {
    if (activate) activeSection = 'title';
    lastTitleQuery = '';
    titleFetchedType = 'both';
    const free = filters.free;
    const label = free ? 'Popular free titles' : 'Trending now';
    showSkeleton(titleResults);
    try {
      const data = await apiGet({ action: free ? 'popular' : 'trending' });
      if (!Array.isArray(data) || data.length === 0) {
        showMessage(titleResults, `${label} aren't available right now`, 'Search above to find a movie or show.');
        return;
      }
      titleResults.innerHTML =
        `<p class="results-summary" data-trending="${label}">${label}</p>` +
        `<div class="grid">${data.map(cardHtml).join('')}</div>`;
      applyTypeFilter();
    } catch (err) {
      showError(titleResults, err, () => loadTrending({ activate: true }));
    }
  }

  // ---------- Title search ----------
  let lastTitleQuery = '';
  let titleFetchedType = null;

  // A new title search replaces any genre search, and the genre dropdown goes back to its first option.
  function clearGenreSearch() {
    genreState.genre = '';
    genreSelect.value = '';
    genreResults.innerHTML = '';
    loadMoreBtn.hidden = true;
  }

  // Runs a title search. A search from the user clears any genre results.
  async function runTitleSearch(query, activate = true) {
    const type = currentType();
    if (activate) {
      activeSection = 'title';
      clearGenreSearch();
    }
    lastTitleQuery = query;
    titleFetchedType = null;
    showSkeleton(titleResults);
    try {
      const data = await apiGet({ action: 'search', query, type, free: filters.free ? '1' : '0' });
      titleFetchedType = type;
      if (!Array.isArray(data) || data.length === 0) {
        if (filters.free) {
          showMessage(titleResults, `No free matches for "${query}"`, 'Free means free to watch or free with ads in the US. Turn Free off to see subscription and rental options.');
          return;
        }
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

  // Fills the genre dropdown with genres that fit the Movies and TV Shows toggles.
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

  // Loads the genre list from the server once when the page starts.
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
        activeSection = 'genre';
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
        free: filters.free ? '1' : '0',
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
        genreResults.innerHTML = summary + (grid ? `<div class="grid">${grid}</div>` : (filters.free ? '<p class="message">No free titles found for this genre. Try another genre or turn Free off.</p>' : '<p class="message">No results found.</p>'));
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

  // Search on the By Genre tab reruns the chosen genre. With no genre chosen, there is nothing to run.
  genreForm.addEventListener('submit', e => {
    e.preventDefault();
    if (!genreSelect.value) return;
    loadGenreResults(true);
  });

  // Choosing a genre searches straight away. Choosing "Choose a genre" again clears the list.
  genreSelect.addEventListener('change', () => {
    if (genreSelect.value) {
      loadGenreResults(true);
      return;
    }
    genreState.genre = '';
    genreResults.innerHTML = '';
    loadMoreBtn.hidden = true;
    activeSection = 'title';
    syncSections();
  });

  loadMoreBtn.addEventListener('click', () => loadGenreResults(false));
  loadGenres();
  loadTrending({ activate: true });
  loadFreeAvailability();
  setInterval(loadFreeAvailability, 5 * 60 * 1000);
});
