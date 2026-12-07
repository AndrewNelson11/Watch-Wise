# Watchwise

Watchwise helps you find what to watch and where to stream it. Search movies and TV shows by title, or browse by genre, and see each title's year, rating, runtime, description and the US streaming services that carry it.

**Live demo:** [watch-wise-gamma.vercel.app](https://watch-wise-gamma.vercel.app)

![Watchwise screenshot](screenshot.png)

## Features
- Search movies and TV shows together, or narrow results with the Movies and TV Shows toggles
- Browse by genre, with well-known titles that are streamable in the US and Load more pagination
- Direct links into each streaming service, listing subscription and free options first and rent or buy options last
- Trending titles on load, switching to popular free titles when the Free filter is on
- Filters for streaming service, minimum rating, release year, runtime and free titles, shown as removable chips above the results
- Free titles are confirmed against Watchmode's availability data, so a title only counts as free when a service is free to watch
- Compact, responsive layout with two columns of results on laptops and three on wide screens
- "Read more" on long descriptions, keyboard-accessible controls, skeleton loading states and plain-language error messages

## Tech stack
- HTML, CSS and vanilla JavaScript, with no framework or build step
- Vercel serverless function (Node.js) as an API proxy
- [TMDB API](https://www.themoviedb.org/documentation/api) for search, popularity ranking, details and artwork
- [Watchmode API](https://api.watchmode.com/) for where each title streams in the US, with direct links into each service
- Deployed on Vercel from GitHub

## How it works
The browser never calls the external APIs directly. `script.js` sends requests to `/api/movies`, a serverless function that adds the API keys from environment variables, queries TMDB and Watchmode, and returns results ready to display. This keeps the keys out of front-end code and out of the repository.

TMDB handles search, popularity and artwork. Watchmode supplies where each title streams in the US. Cards first show TMDB's list of services, then each card is updated in the background with Watchmode's direct links. Lookups load a few at a time and are cached in the browser and on the server. If a lookup fails or the monthly limit is reached, the card keeps TMDB's general where-to-watch link.

Other details:
- Title search scores each match by how well known it is (vote count and popularity), with a boost for exact title matches and for titles streamable in the US
- Genre browse uses TMDB's discover endpoint, sorted by popularity, with a minimum vote count so only well-known titles appear
- TMDB defines Horror, Thriller, Romance, History and Music only as movie genres, so TV shows in those genres are matched by TMDB keywords of the same name
- The serverless function fetches details and streaming providers for each result in parallel
- Results are HTML-escaped and links are checked before they are rendered
- Rate limits (429), rejected keys, empty results and network failures each show a clear message

## Project structure
```
index.html        page structure
style.css         all styling
script.js         search, rendering, filters and pagination
api/movies.js     serverless API proxy (must stay in api/)
logo.svg          logo and favicon
tmdb-logo.svg     TMDB attribution logo (from TMDB's logos page)
```

## Run locally
The app needs the serverless function, so opening `index.html` directly won't load any data. Use the Vercel CLI instead:

```
npm i -g vercel
printf "TMDB_ACCESS_TOKEN=your_token_here\nWATCHMODE_API_KEY=your_key_here\n" > .env
vercel dev
```

## Deploy
1. Push the repository to GitHub.
2. Import it in Vercel with the framework preset set to Other and no build command.
3. Add `TMDB_ACCESS_TOKEN` (your TMDB API Read Access Token) and `WATCHMODE_API_KEY` (your Watchmode API key) under Project Settings > Environment Variables, then redeploy.

## Notes on data and limits
Streaming availability comes from Watchmode's free tier, which has a monthly credit allowance. When the allowance runs low, the Free filter is hidden and the rest of the site continues to work normally. Availability data comes from third-party sources, so some links may occasionally be out of date.

## Attribution
This product uses the TMDB API but is not endorsed or certified by TMDB. Streaming availability data is provided by [Watchmode](https://www.watchmode.com/).
