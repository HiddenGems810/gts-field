# GTS Field

A mobile-first local concept for the surveillance-installation workflow: field checks and evidence, project-manager review, correction requests, approval, and a print-ready closeout record.

## Run locally

```sh
npm install
npm run dev
```

Open `http://127.0.0.1:3000`. Run `npm run typecheck`, `npm test` and `npm run build` for the available code checks.

## Demo boundary

This is a synthetic, browser-local prototype. It has no sign-in, server, sync, notifications, customer data, or live GTS integration. The demo work order, site, staff, and review activity are fictional. Text and uploaded photos are stored in this browser's IndexedDB. The active page can continue to save locally while offline; loading the app offline is not supported. Use **Reset local demo record** to clear the stored record and its photos.

The closeout screen is a print layout; use the browser's print dialog to save it as PDF. It does not create or transmit an official project document.

## Inherited project patterns

The app follows AXIOM's lean Next.js App Router / React / TypeScript setup and avoids a UI kit. The layout owns metadata; the interactive field console is a client boundary. Native form controls and IndexedDB handle the workflow and draft data. GTS's dark green, high-visibility green and operational vocabulary ground the product styling; AXIOM's orange and graphite palette is not carried over.
