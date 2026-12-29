# SHADOW EDITS WORKFLOW — Studio OS

A single-file, zero-build dark-mode studio operating system for video editors and creative teams, ready for free hosting on **GitHub Pages** with **private GitHub Gist sync** (no Firebase or paid backend required).

## Deploy / Update on GitHub Pages
1. Open your `shadow-edits` repository on GitHub.
2. Click **Add file → Upload files**, drag in [`index.html`](./index.html) to replace the existing file, and click **Commit changes**.
3. Wait ~1 minute for GitHub Pages to publish.
4. On Android/iOS/Desktop Chrome or Safari, open your link and select **Add to Home Screen / Install App** to run it as a standalone app.

## Sync PC & Phone via Private GitHub Gist
1. Open **GitHub → Settings → Developer settings → Personal access tokens → Tokens (classic) → Generate new token (classic)**.
2. Name it `Shadow Edits Sync`, check **only** the `gist` scope, and click **Generate token**.
3. Open your live site on both PC and phone, click **Offline Cache**, paste the token, and click **Connect GitHub Sync**.
4. If both devices already contain data, choose **Merge Both (Recommended)** to combine records safely without losing anything.

## Key Upgrades in This Version
- **Hardened GitHub Sync**: Handles truncated Gists (`>1 MB`), offline dirty queue + auto-retry on reconnect, flush on tab close/hide, conflict resolution modal (`Merge` / `Cloud` / `Local`), HTTP 401/403/404 handling with 1-click Gist recreation, and deferred remote updates while typing.
- **Upgraded Billing Engine**: Multi-line invoice items, optional discount & GST/tax %, saved payment method, smart `Amount Received ↔ Status` auto-sync, 1-click **Mark Paid**, Duplicate, **Copy WhatsApp payment message**, Invoice status stamp toggle, reliable A4 PDF export, and CSV export.
- **Full CRUD & Productivity**: Inline reel editing/renaming inside Project Drawer, linked invoice financials, collapsible task groups with inline quick-add, Kanban `+` quick add and review badges, **Focus Timer** pill synced with Schedule blocks, visual 6 AM–11 PM day bar, **Auto-Fix Overlaps**, `+15m` nudge, transaction editing + expense category breakdown, and **Undo Toast** for deletes.
- **Theme & Mobile UX**: Dynamic accent presets (`Cyber Lime`, `Electric Cyan`, `Solar Amber`, `Signal Coral`, `Hyper Violet` + custom color picker), mobile bottom navigation bar with safe-area padding, persisted sidebar collapse, WCAG AA contrast tuning on mono labels, and keyboard-navigable `⌘K` / `/` Command Palette.
- **Backwards Compatibility**: Seamlessly reads existing v1 `localStorage` data, JSON backups, and GitHub Gists.
