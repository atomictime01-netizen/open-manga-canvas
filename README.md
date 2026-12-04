# OpenMangaCanvas

An open-source comic and manga page editor for the browser. Pick a panel layout, describe the
story, get a lettered page, then move anything by hand: panel edges, bubbles, tails, text.

Built with SvelteKit, Svelte 5, TypeScript and Tailwind. The canvas engine in `src/lib/engine` is
plain TypeScript with no framework in it, so it can be lifted into other projects.

Released under the [MIT licence](LICENSE).

## The canvas in one minute

[![OpenMangaCanvas in one minute: layouts, panel edges, generating, importing, bubbles, poses, sketching, layers and export](docs/demo.gif)](docs/demo.mp4)

The GIF is a preview. Click it for the full video ([docs/demo.mp4](docs/demo.mp4), 59 seconds, no
sound). It was recorded on a local copy with the built-in placeholder image provider, so the
pictures are simple storyboard drawings.

## Run it

Built and tested with Node 24.

```sh
npm install
npm run dev
```

Open http://localhost:5273. With no `.env` file the app is fully usable on your own machine:

- **Sign-in** asks for an email and shows the six-digit code on the sign-in screen (and in the
  server console), because no email service is connected.
- **Images** come from a built-in placeholder provider that draws simple storyboard pictures, so
  every tool can be tried without an image model.
- **Stories** are split into panels by a built-in planner.
- **Data** (accounts, workspaces, images, the credit ledger) is stored as files in `.data/`.
- New accounts start with 500 credits. Payments are not connected, so credits cannot be bought.

## Connect real services

Copy `.env.example` to `.env`. Every setting is optional and explained there.

| Setting | What it turns on |
| --- | --- |
| `OMC_IMAGE_API_URL`, `OMC_IMAGE_API_KEY` | Your image service. Each job is one JSON `POST`; the request and reply are described in `.env.example` and `src/lib/server/providers/http.ts`. |
| `ANTHROPIC_API_KEY`, `OMC_STORY_MODEL` | Story planning by Claude. Any failure falls back to the built-in planner. |
| `OMC_EMAIL_WEBHOOK` | Sends sign-in codes by email instead of showing them on screen. |
| `OMC_DATA_DIR`, `OMC_SECRET` | Where the file store lives, and the key that signs image links. |

The model names, plans and prices in `src/lib/server/models.ts` and `src/lib/server/billing.ts`
are examples. Map each model id to a real model in your image service and set your own prices.

## Canvas functions

The quick list. The toolbar tools are on the number keys 1 to 8, in the order shown in the editor.

| Function | How |
| --- | --- |
| Pick a page layout | Layouts tab: 12 layouts, hover to preview, click to apply |
| Resize panels | Drag a panel edge or corner; neighbouring panels move with it and the gutters stay even |
| Draw or split a panel | Panel tool, or split a selected panel from the Layer tab |
| Generate a picture | Prompt tab: describe the panel, choose a model, press Generate (G) |
| Story to page | Write the whole story; it is split into panels with pictures and speech bubbles |
| Import an image | Drop a file on the canvas, paste it, or "Import image" on a selected panel; "Fit to panel" sizes it |
| Add text or a bubble | Text tool, click a panel; 13 bubble styles, drag the tail tip to aim it |
| Vertical text | Layer tab for a text layer: vertical Japanese writing, fonts, outline |
| Add a pose | Pose tool, click to place a figure, drag its joints; "Estimate pose" reads one from a picture |
| Sketch | Brush and Eraser tools on a sketch layer; generate a picture from the sketch |
| Repaint part of a picture | Select tool (box), Brush (mask) or Multi-pen (several areas), then Inpaint |
| Image tools | Variations, image to image, edit with an instruction, erase, enhance face, change background, upscale, outpaint to panel, filters |
| Arrange layers | Layer list, drag to reorder; F brings to front, B sends to back, Del deletes |
| Undo and redo | Ctrl+Z and Ctrl+Shift+Z, 100 steps per page |
| Pages | Add, duplicate and reorder pages in a comic workspace |
| Export | PNG, JPEG, WebP, a ZIP of all pages, or a layered PSD |

## What is in the editor

- Comic workspaces with pages, and infinite-canvas workspaces.
- Panel layouts with preview and apply, panel edges and corners that move their neighbours,
  splitting, borders, reading order.
- Story to page: panels, pictures and speech bubbles from one description, with bubbles aimed at
  the faces found in each picture.
- Text and bubbles: 13 bubble styles, tails, vertical Japanese text, fonts and outlines.
- Image tools: generate, variations, image to image, edit with an instruction, inpaint and erase
  (brush mask or selection box), enhance face, background, upscale, outpaint to panel, filters.
- Sketch layers (brush, eraser, generate from sketch) and pose layers (estimate and re-pose).
- Layers list, undo and redo (100 steps per page), copy and paste, keyboard shortcuts.
- Touch support: pinch to zoom, finger-sized controls and handles, a phone layout with slide-up
  panels.
- Autosave every 10 seconds, a local draft that is restored after a crash, and a dialog when a
  newer copy was saved somewhere else.
- Export to PNG, WebP, JPEG, ZIP of all pages, and layered PSD.
- Dashboard: workspaces, gallery, characters, style presets, billing and credit history.

## Not built or not connected

- Payments (checkout answers 501), OAuth sign-in, video, LoRA training, community pages, API keys.
- Adding, removing and reordering pages cannot be undone.
- A picture does not re-fit when its panel is resized; use "Fit to panel" or "Outpaint".
- Face and pose detection use MediaPipe, which is trained on photos and is less reliable on drawn
  faces. Its model files are downloaded from Google's storage the first time they are needed.

Contributions toward any of these are welcome.

## Backend endpoints

Everything the browser calls lives under `src/routes/auth` and `src/routes/api`. The request and
reply types are in `src/lib/api/contract.ts`, and `src/lib/api` holds the typed client the editor
uses. Sign-in sets the `omc_session` cookie; every route marked "session" answers 401 without it.
Errors are JSON `{ error, code }`.

```mermaid
flowchart LR
  E["Editor in the browser"] -->|"cookie omc_session"| A["/auth and /api routes"]
  A --> S[("File store in OMC_DATA_DIR")]
  A --> C["Credit ledger"]
  A -->|"one JSON POST per job"| I["Image service (OMC_IMAGE_API_URL) or built-in placeholder"]
  A -->|"story planning"| L["Claude (ANTHROPIC_API_KEY) or built-in planner"]
  A -->|"sign-in codes"| W["OMC_EMAIL_WEBHOOK, or shown on screen"]
```

**Sign-in**

| Method | Path | What it does | Auth |
| --- | --- | --- | --- |
| POST | `/auth/login` | `{ email }`: makes a six-digit code and sends it | none |
| POST | `/auth/verify` | `{ email, code }`: checks the code, starts a session | none |
| POST | `/auth/logout` | Ends the session | optional |
| GET | `/api/session` | The signed-in user, or `user: null` | optional |

**Workspaces** (the saved documents)

| Method | Path | What it does | Auth |
| --- | --- | --- | --- |
| GET | `/api/workspace` | Your workspaces, most recently edited first | session |
| POST | `/api/workspace` | Creates one, empty unless a document is sent | session |
| GET | `/api/workspace/{id}` | One workspace with its document | session |
| PUT | `/api/workspace/{id}` | Saves the whole document; 409 when the stored copy is newer | session |
| PATCH | `/api/workspace/{id}` | `{ name }`: renames it | session |
| DELETE | `/api/workspace/{id}` | Deletes it | session |
| POST | `/api/workspace/{id}/duplicate` | Copies it as "name (copy)" | session |

**Image generation.** These reply with newline-delimited JSON (`StreamMessage` lines: queue
position, progress, preview frames, then the images or an error). The cost is charged before the
job starts and refunded if it fails; the `x-omc-cost` and `x-omc-debit` headers carry the cost and
the ledger id.

| Method | Path | What it does | Auth |
| --- | --- | --- | --- |
| POST | `/api/diffusion/txt2img` | Picture from a prompt | session |
| POST | `/api/diffusion/img2img` | New picture from a picture, a sketch or a pose | session |
| POST | `/api/diffusion/inpaint` | Repaints a masked area | session |
| POST | `/api/diffusion/erase` | Removes the masked area and fills the gap | session |
| POST | `/api/edit` | Changes a picture from a plain-words instruction | session |
| POST | `/api/background` | Removes or replaces the background | session |
| POST | `/api/upscale` | A 2x or 4x copy | session |
| GET | `/api/diffusion/recover?debit=` | The result of a job whose stream was cut off | session |
| POST | `/api/story_gen` | Splits a story into one plan per panel (prompt, description, characters, dialogue) | session |
| GET | `/api/models` | The model list and the LoRA list | session |

**Images**

| Method | Path | What it does | Auth |
| --- | --- | --- | --- |
| POST | `/api/image` | Uploads a PNG, JPEG or WebP up to 25 MB (multipart `file` or JSON `dataUrl`) | session |
| GET | `/api/image?ids=a,b` | Short-lived signed links for up to 40 of your images | session |
| GET | `/api/image/file/{id}?exp=&sig=` | The image bytes; the signature is the permission | signed link |
| GET | `/api/image/download?id=` | One image as a file download | session |
| GET | `/api/images?cursor=&limit=` | Your generated images, newest first | session |

**Library and account**

| Method | Path | What it does | Auth |
| --- | --- | --- | --- |
| GET, POST | `/api/characters` | List or create characters (name, description, reference images) | session |
| GET, PUT, PATCH, DELETE | `/api/characters/{id}` | Read, change or delete one | session |
| GET, POST | `/api/comic-presets` | Built-in style presets, then your own; create one | session |
| GET, PUT, PATCH, DELETE | `/api/comic-presets/{id}` | Read, change or delete one (built-in ones are read-only) | session |
| GET, POST | `/api/prompts` | List or save prompts | session |
| GET, PUT, PATCH, DELETE | `/api/prompts/{id}` | Read, change or delete one | session |
| GET | `/api/credits` | Balance and plan | session |
| GET | `/api/credit_history` | The newest 200 ledger rows | session |
| POST | `/api/billing/checkout` | Placeholder for payments; answers 501 until a provider is connected | session |

The image service behind the generation routes is the one outside connection that matters most.
`src/lib/server/providers/http.ts` sends it one JSON `POST` per job and expects images back; the
exact shape is documented there and in `.env.example`, so any model server can sit behind a small
adapter.

## Checks

```sh
npm run check        # svelte-check, types
npx vitest run       # unit tests
npm run build        # production build (Node adapter)
```

## Run the built server

PowerShell:

```powershell
npm run build
$env:BODY_SIZE_LIMIT = '40M'; $env:ORIGIN = 'http://localhost:3000'; node build
```

macOS or Linux:

```sh
npm run build
BODY_SIZE_LIMIT=40M ORIGIN=http://localhost:3000 node build
```

`BODY_SIZE_LIMIT` matters: the Node adapter refuses bodies over 512 KB by default, and saving a
workspace or uploading a picture needs more. In production, sign-in codes are never shown on
screen unless `OMC_ALLOW_DEV_CODE=1`, so set `OMC_EMAIL_WEBHOOK`.

## Host it

Any host that runs a long-lived Node process works. The file store needs a folder that survives
restarts, so serverless hosts (functions with a read-only or temporary disk) do not fit.

| Setting | Value |
| --- | --- |
| Build | `npm ci --include=dev && npm run build` |
| Start | `npm start` |
| `NODE_VERSION` | `24` |
| `BODY_SIZE_LIMIT` | `40M` |
| `ORIGIN` | The public address, for example `https://comics.example.com` |
| `OMC_DATA_DIR` | A folder on a persistent disk. Without one, accounts and workspaces are lost on every restart. |
| Sign-in | `OMC_EMAIL_WEBHOOK` to send codes by email, or `OMC_ALLOW_DEV_CODE=1` to show them on screen |

With `OMC_ALLOW_DEV_CODE=1` anyone who knows an email address can sign in as it, so use that
only for a demo that holds nothing private.

## Layout of the code

| Path | What is there |
| --- | --- |
| `src/lib/engine` | Document model, layers, geometry, commands, panels, tails, rendering, text, image filters and masks, export. |
| `src/lib/engine/actions` | Everything that calls the server from the editor: generation jobs, story to page. |
| `src/lib/ml` | Face and pose detection. |
| `src/lib/api` | Typed client for the server, saving, local drafts. |
| `src/lib/server` | File store, sign-in, credits, image and story providers, signed image links. |
| `src/lib/ui/editor` | The editor screen: canvas host, toolbar, sidebars, tabs, dialogs. |
| `src/lib/ui/site` | Landing, sign-in, pricing and dashboard components. |
| `src/routes` | Pages and the `/api` endpoints. |

Imports from routes use `#lib/...` (set up in `package.json`), not `$lib`.

In development the editor exposes its session as `window.__omc` for poking at it from the
browser console. It is not present in a production build.

The theme lives in `src/app.css` as Tailwind tokens (`bg-surface`, `text-muted`, `bg-brand` and
so on). Change the values there to restyle the whole app.

## About this project

OpenMangaCanvas is an independent project and is not affiliated with any comic or manga service.
Its behaviour was designed by studying how existing web comic editors work; it contains no code,
artwork, fonts or text from any of them. The logo, bubble art, layout thumbnails, placeholder
pictures and preset prompts were made for this project and are covered by the MIT licence.

## Third-party software

| Package | Licence |
| --- | --- |
| Comic Neue, Bangers, Patrick Hand, IBM Plex Sans, Noto Sans JP (via Fontsource) | SIL Open Font License 1.1 |
| MediaPipe Tasks Vision (including the files in `static/mediapipe`) | Apache 2.0 |
| Lucide icons | ISC |
| SvelteKit, Svelte, Tailwind CSS | MIT |
