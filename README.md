# MUGEN-web

A browser-based engine for MUGEN-format content. Static site: no build step, no server code.

**This repository contains no characters, stages, lifebars, screenpacks or other third-party content.**
Users load their own files locally; nothing is uploaded.

## Deploy
Any static host works. Upload this folder as-is.
- GitHub Pages: push to a repo, Settings > Pages > deploy from the main branch, root folder.
- Cloudflare Pages / Netlify: connect the repo (or drag-drop the folder); build command empty, output directory `/`.

## Local testing
    python3 -m http.server 8000
then open http://localhost:8000/
