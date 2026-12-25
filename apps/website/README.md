# EKIP website

This package builds the public EKIP landing page and browser-side
documentation. It is separate from the signed-in application in
`apps/frontend`.

## Develop and build

Run from this directory:

```powershell
npm ci
npm run dev
npm run build
```

The production output is `dist/`. Vercel's project root is `apps/website`.
The public documentation source is in `docs/index.html` and is emitted under
`dist/docs/`.

## Demo assets

Replace `public/demo.mp4`, `public/demo.webm`, and `public/poster.jpg` to
update the landing-page video. The Google Drive logo asset follows the
[Google Drive branding guide](https://developers.google.com/workspace/drive/api/guides/branding).
