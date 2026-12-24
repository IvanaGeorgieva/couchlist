# Couchlist

Everything on Netflix in your country, with the IMDb rating on each poster.
It is a plain website that also installs on a phone like an app. There is no server and nothing to pay for.

## Put it online (about 10 minutes, free)

1. **Get a TMDB key.** Create a free account at https://www.themoviedb.org, then open Settings > API and request a key for personal use. Copy the "API Key" or the "API Read Access Token"; either works.
2. **Create the repository.** On https://github.com make a new **public** repository called `couchlist`, with nothing in it.
3. **Upload the files.** Unzip this project. In the repository choose "uploading an existing file" and drag in everything **inside** the `couchlist` folder, then commit to `main`.
   The `.github` folder is hidden on Mac (press Cmd+Shift+. to show it). If it did not upload, choose Add file > Create new file, name it `.github/workflows/update.yml`, and paste in the contents of that file.
4. **Add the key.** Settings > Secrets and variables > Actions > New repository secret. Name: `TMDB_KEY`. Value: your key. Never put the key in a file.
5. **Turn on hosting.** Settings > Pages > Source: **GitHub Actions**.
6. **Start it.** Actions > Update and publish > Run workflow. The first run is the slowest, because it looks up every title once.

The site is then at `https://YOUR-NAME.github.io/couchlist/`. An earlier run that failed because the key was not there yet can be ignored.

**On your phone:** open that address, then "Add to Home Screen" (iPhone: Share menu; Android: browser menu).

## After that

The site refreshes itself every day. If a refresh fails, yesterday's version stays online.
GitHub pauses daily jobs in a public repository after 60 days without activity. If that happens, open Actions and enable the workflow again.

## Change things

Settings > Secrets and variables > Actions > **Variables**:

| Name | Default | Meaning |
|---|---|---|
| `REGIONS` | `MK` | Countries, such as `MK,US,DE`. With more than one, a country picker appears. |
| `LANGUAGE_CODE` | `en-US` | Language of titles and descriptions, where TMDB has them, such as `mk-MK`. |

## Run it on your own computer

Needs Node 22 or newer.

    TMDB_KEY=your-key node scripts/sync.mjs
    npx serve site

Without the first command you see the sample titles. `node --test` runs the test.

## Where the data comes from, and the limits

- **What is on Netflix:** TMDB, using JustWatch data. Netflix has no public catalogue feed, so a few titles can be missing or a day or more late.
- **Ratings:** IMDb's non-commercial dataset, refreshed daily. IMDb allows it for **individual personal use** only, not for publishing a film database. So keep the address to yourself, leave out ads, and don't promote the site. It already asks search engines not to list it, but anyone with the address can open it. For a public or commercial product you need a licence from IMDb.
- **TMDB** is free for non-commercial use. Its terms also ask for the TMDB logo next to the credit line; download it from TMDB's "Logos & Attribution" page and add it to the footer in `site/index.html`.
- The app shows information and links to Netflix. It does not play video.

## What is where

- `site/` the app itself
- `scripts/sync.mjs` fetches the catalogue and ratings
- `.github/workflows/update.yml` runs that daily and publishes the site
