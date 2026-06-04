# NerdSignals Frontend

React + TypeScript + Tailwind CSS dashboard for the NerdSignals trading system.

## Features

- **Real-time dashboard** — live market data, positions, and performance metrics
- **Trade history** — paginated trade log with detail view
- **System controls** — pause/resume trading, set position targets
- **Configuration viewer** — surface the running configuration
- **System status** — service health, error monitor, and state inspection
- **WebSocket integration** — live updates streamed from the backend
- **Responsive design** — desktop, tablet, mobile

## Stack

- React 18
- TypeScript 5
- Vite 5
- Tailwind CSS 3
- React Router 6
- TanStack Query (React Query)
- Recharts

## Develop

```bash
npm install
npm run dev
```

Default URL: `http://localhost:5173`.

The dev server proxies `/api` and `/ws` to the backend on `http://localhost:3000`. Update `vite.config.ts` if your backend listens elsewhere.

## Build

```bash
npm run build
npm run preview
```

## Environment

```
VITE_API_URL=http://localhost:3000
VITE_WS_URL=ws://localhost:3000
```
