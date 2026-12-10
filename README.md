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
  every tool can be tried without an image model. Add an API key (key icon in the editor's top
  bar) to draw real pictures; see [Real image generation](#real-image-generation).
- **Stories** are split into panels by a built-in planner.
- **Data** (accounts, workspaces, images, the credit ledger) is stored as files in `.data/`.
- New accounts start with 500 credits. Payments are not connected, so credits cannot be bought.

## Real image generation

OpenMangaCanvas calls four image services directly: **Replicate**, **fal.ai**, **Stability AI**
and **OpenAI** (GPT Image). One key for any of them is enough. [requirements.txt](requirements.txt)
lists every key, where to get it and what it unlocks.

A key can live in one of two places:

| Where | Who pays | In-app credits | How |
| --- | --- | --- | --- |
| **Your browser** (bring your own key) | You, billed by the service | None taken | Editor: key icon in the top bar. Dashboard: API keys. |
| **The server** | Whoever runs the server | Charged as usual | `REPLICATE_API_TOKEN`, `FAL_KEY`, `STABILITY_API_KEY` or `OPENAI_API_KEY` in `.env` |

Keys you add in the browser stay in that browser (session storage, or local storage when
"Remember on this device" is ticked). They are sent with each generation request in the
`x-omc-byok` header, used for that one request, and never stored or logged by the server; error
messages have them removed. The API keys panel has a Test button per key, shows which service
will draw each workflow, and the editor's prompt tab says who draws the next picture and whether
it costs credits. With no key anywhere the app falls back to placeholder pictures.

**Which service runs which workflow.** All four run text to image. Defaults below; swap any model
with `OMC_MODEL_<SERVICE>_<WORKFLOW>` (see `.env.example`).

| Workflow | Replicate | fal.ai | Stability AI | OpenAI |
| --- | --- | --- | --- | --- |
| Text to image | FLUX schnell / dev / 1.1 pro, Nano Banana 3 | `fal-ai/flux/schnell`, `fal-ai/flux/dev` | Stable Image Core (style presets), SD 3.5 Large | `gpt-image-2.5-sunburst` |
| With character references | FLUX.2 pro, Nano Banana 3 | `fal-ai/flux-2-pro/edit` | not used | image edits |
| Pose to character | `lucataco/sdxl-controlnet-openpose` | `fal-ai/z-image/turbo/controlnet` | Structure control (approximate) | skeleton as a reference picture |
| Sketch to image | FLUX Kontext pro | `fal-ai/z-image/turbo/controlnet` (edges) | Sketch control | sketch as a reference picture |
| Image to image | FLUX dev with strength | `fal-ai/flux/dev/image-to-image` | SD 3.5 image-to-image | image edits (no strength value) |
| Inpaint | FLUX Fill pro | `fal-ai/flux-pro/v1/fill` | Inpaint | image edits with a mask |
| Erase | `bria/eraser` | `fal-ai/bria/eraser` | Erase | image edits with a mask |
| Edit by instruction | FLUX Kontext pro | `fal-ai/flux-pro/kontext` | SD 3.5 image-to-image | image edits |
| Remove background | `bria/remove-background` | `fal-ai/birefnet/v2` | Remove background | no |
| Replace background | FLUX Kontext pro | `fal-ai/flux-pro/kontext` | Replace background and relight | image edits |
| Upscale 2x / 4x | Real-ESRGAN | `fal-ai/esrgan` | Fast upscaler | no |

When you let the app choose, it picks the first service you hold a key for that can run the
workflow (erasing prefers Stability AI, which has a dedicated model). You can also prefer one
service, or always use the server's setup.

The adapters are in `src/lib/server/providers/cloud`. Replicate and fal jobs are queued and
polled, show their progress, and are cancelled at the service if a job runs past its time
limit. A job keeps running when the browser disconnects, so its result can still be recovered.
Results are downloaded at once, since the services delete them after a while.

**The hosted demo stays a prototype.** https://openmangacanvas.onrender.com has no server keys, so
it draws placeholder pictures unless you add your own key in the browser.

## Other services

Copy `.env.example` to `.env`. Every setting is optional and explained there.

| Setting | What it turns on |
| --- | --- |
| `OMC_IMAGE_PROVIDER` | Which service draws for users without a key: `replicate`, `fal`, `stability`, `openai`, `http` or `placeholder`. |
| `OMC_ALLOW_USER_KEYS=0` | Ignore keys sent from browsers. |
| `OMC_IMAGE_API_URL`, `OMC_IMAGE_API_KEY` | Your own image server instead. Each job is one JSON `POST`; the request and reply are described in `.env.example` and `src/lib/server/providers/http.ts`. |
| `ANTHROPIC_API_KEY`, `OMC_STORY_MODEL` | Story planning by Claude. Any failure falls back to the built-in planner. Users can also add their own Anthropic key in the browser. |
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

- Payments (checkout answers 501), OAuth sign-in, video, LoRA training, community pages.
- LoRAs from the model list are not sent to the cloud services, which do not take them.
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
  A -->|"your key or the server's"| I["Replicate, fal.ai, Stability AI, OpenAI"]
  A -->|"one JSON POST per job"| H["Your image server (OMC_IMAGE_API_URL) or built-in placeholder"]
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
| POST | `/api/diffusion/txt2img` | Picture from a prompt; with `controlImage` and `controlType` (`pose` or `sketch`) it follows a pose skeleton or a sketch | session |
| POST | `/api/diffusion/img2img` | New picture from a picture, with a strength value | session |
| POST | `/api/diffusion/inpaint` | Repaints a masked area | session |
| POST | `/api/diffusion/erase` | Removes the masked area and fills the gap | session |
| POST | `/api/edit` | Changes a picture from a plain-words instruction | session |
| POST | `/api/background` | Removes or replaces the background | session |
| POST | `/api/upscale` | A 2x or 4x copy | session |
| GET | `/api/diffusion/recover?debit=` | The result of a job whose stream was cut off | session |
| POST | `/api/story_gen` | Splits a story into one plan per panel (prompt, description, characters, dialogue) | session |
| GET | `/api/models` | The model list and the LoRA list | session |

Every generation route, and `/api/story_gen`, reads the optional `x-omc-byok` header: base64 of
JSON `{ "provider": "auto" | "server" | "replicate" | "fal" | "stability" | "openai", "keys": { "<service>": "<key>" } }`.
A job drawn with the user's key costs 0 credits. A workflow the chosen service cannot run answers
400 with code `not_supported`.

**Image services**

| Method | Path | What it does | Auth |
| --- | --- | --- | --- |
| GET | `/api/providers` | Whether browser keys are allowed, which services the server holds keys for, and the server's default | session |
| POST | `/api/providers/check` | `{ service }` plus the `x-omc-byok` header: tests that key with a free, read-only call to the service | session |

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

To run your own model server instead of a cloud service, set `OMC_IMAGE_API_URL`.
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

Add one of the image service keys from [requirements.txt](requirements.txt) to draw real pictures
for every user (they spend credits), or leave them out so only users who bring their own key get
real pictures, as on the public demo.

## Layout of the code

| Path | What is there |
| --- | --- |
| `src/lib/engine` | Document model, layers, geometry, commands, panels, tails, rendering, text, image filters and masks, export. |
| `src/lib/engine/actions` | Everything that calls the server from the editor: generation jobs, story to page. |
| `src/lib/ml` | Face and pose detection. |
| `src/lib/api` | Typed client for the server, saving, local drafts. |
| `src/lib/server` | File store, sign-in, credits, image and story providers, signed image links. |
| `src/lib/server/providers/cloud` | Replicate, fal.ai, Stability AI and OpenAI adapters, key checks, model overrides. |
| `src/lib/api/providers.ts` | The services, the workflows each can run, and the routing rules (shared by browser and server). |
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
