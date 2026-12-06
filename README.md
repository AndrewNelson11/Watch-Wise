# Watchwise

Find what to watch, and where to stream it. Search movies and TV shows by title, or browse by genre, and see each title's year, rating, runtime, description and the US streaming services that carry it.

**Live demo:** [watch-wise-gamma.vercel.app](https://watch-wise-gamma.vercel.app)

![Watchwise screenshot](screenshot.png)

## Features
- Search movies and TV shows together by default, or switch to just one with the Movies / TV Shows toggles
- Browse by genre: trending, well-known titles that are streamable in the US, with Load more pagination
- Direct links into each streaming service for every way to watch (subscription and free first, rent/buy last)
- Trending titles on load (switching to popular free titles when Free is on), with skeleton loading placeholders
- Choosing a genre searches straight away
- Filters popover beside the search button (streaming service, minimum rating, release year, runtime and free titles), shown as removable chips above the results. Free searches and genre browsing start from titles TMDB lists as free, and each one is then confirmed against Watchmode's availability data, so a title only counts as free when a service is free to watch, applied instantly to the results on screen
- Plain-language error messages with a Try again button
- Compact, responsive layout: two columns of results, three on wide screens, with a "Read more" control on long descriptions
- Keyboard-accessible tabs and toggles, loading and error states

## Tech stack
- HTML, CSS and vanilla JavaScript (no framework, no build step)
- Vercel serverless function (Node.js) as an API proxy
- [TMDB API](https://www.themoviedb.org/documentation/api) for search, popularity ranking, details and US availability
- [Watchmode API](https://api.watchmode.com/) for where each title streams in the US, with direct links into each service
- Deployed on Vercel from GitHub

## How it works
The browser never talks to the external APIs directly. `script.js` calls `/api/movies`, a serverless function that adds the API credentials from environment variables, queries TMDB and returns clean, ready-to-render results. This keeps the keys out of front-end code and out of the repo.

Two APIs split the work: TMDB handles search, popularity and artwork, and Watchmode supplies where each title streams in the US, with direct links into each service. Cards first show TMDB's list of services, then each card is upgraded in the background with Watchmode's links (loaded a few at a time, cached in the browser and on the server). If the lookup fails or the monthly limit is reached, the card keeps TMDB's general where-to-watch link.

Other details worth noting:
- Title search scores each match by how well known it is (vote count and popularity) plus a boost for exact title matches and for titles streamable in the US
- Genre browse uses TMDB's discover endpoint sorted by popularity, with a minimum vote count so only well-known titles appear, and filtered to titles available in the US
- TMDB only defines Horror, Thriller, Romance, History and Music as movie genres, so TV shows for those are matched through TMDB keywords of the same name
- The function fetches details and streaming providers for each result in parallel, so the browser makes a single request
- Results are HTML-escaped and links are validated before rendering
- Handles rate limiting (429), rejected keys, empty results and network failures with friendly messages

## Project structure
```
index.html        page structure
style.css         all styling
script.js         search, rendering and pagination
api/movies.js     serverless API proxy (must stay in api/)
logo.svg          logo and favicon
tmdb-logo.svg     TMDB attribution logo (downloaded from TMDB's logos page)
```

## Run locally
The app needs the serverless function, so opening `index.html` directly won't fetch data. Use the Vercel CLI instead:

```
npm i -g vercel
printf "TMDB_ACCESS_TOKEN=your_token_here\nWATCHMODE_API_KEY=your_key_here\n" > .env
vercel dev
```

## Deploy
1. Push the repo to GitHub.
2. Import it in Vercel with the framework preset set to Other and no build command.
3. Add `TMDB_ACCESS_TOKEN` (your TMDB API Read Access Token) and `WATCHMODE_API_KEY` (your Watchmode API key) under Project Settings > Environment Variables, then redeploy.

## Notes on data and limits
Streaming availability comes from Watchmode's free tier, which has a monthly credit allowance. When the allowance runs low, the Free filter is hidden and the rest of the site continues to work normally. Availability data comes from third-party sources, so some links may occasionally be out of date.


## Attribution
This product uses the TMDB API but is not endorsed or certified by TMDB. Streaming availability data is provided by Watchmode (https://www.watchmode.com/).
