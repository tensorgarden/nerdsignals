# NerdSignals

Automated Solana trading platform implementing a reverse-EMA mean-reversion strategy with continuous mathematical position sizing.

## Overview

NerdSignals is a backend trading engine plus a web dashboard for live market visibility. The system ingests Solana market data, computes signals against a configurable EMA-based strategy, and executes trades through Jupiter with optional JITO MEV-protected routing.

The execution model is **purely mathematical** — no hard-coded gates or threshold ladders. Position size, execution probability, and stop conditions all derive from continuous functions over the live signal distribution, which makes the strategy adapt smoothly to volatility regimes without manual retuning.

## Features

- **Reverse-EMA mean-reversion strategy** with adaptive position sizing
- **Multi-service architecture** — price ingestion, EMA calculation, volatility tracking, and a trading runner each run as independent processes
- **JITO block-engine integration** for MEV-resistant trade execution with regional endpoint selection
- **SQLite persistence layer** with WAL mode, connection pooling, and automatic cleanup
- **REST + WebSocket API** for live state, market data, and trade controls
- **React dashboard** with neural-network-style health visualization and live market views
- **Simulation mode** for backtesting and dry-running the strategy on historical or live data
- **Structured logging and error tracking** via Pino with a database-backed error store
- **PM2 process management** for production deploys

## Stack

| Layer | Tech |
|---|---|
| Runtime | Node.js 20+, TypeScript |
| Web server | Express, ws (WebSocket) |
| Database | better-sqlite3 (WAL mode) |
| Validation | Zod |
| Logging | Pino |
| Math | mathjs |
| Solana | @solana/web3.js, @solana/spl-token |
| Process management | PM2 |
| Frontend | React, Vite, Tailwind |
| Testing | Vitest |

## Repo layout

```
.
├── src/
│   ├── algorithm/       Strategy math: signals, sizing, stop logic
│   ├── api/             REST + WebSocket server
│   ├── cli/             Diagnostics and operational CLIs
│   ├── execution/       Jupiter swap + JITO submission
│   ├── lib/             Shared infrastructure (db, logger, error handling)
│   ├── scripts/         Database init, migration, backups, monitoring
│   ├── services/        Long-running services (price, EMA, volatility, runner)
│   └── types/           Type definitions
├── frontend/            React dashboard (separate Vite app)
├── tests/               Unit + integration + e2e (vitest)
└── dev-launcher.sh      Local multi-service launcher
```

## Quick start

### Prerequisites

- Node.js ≥ 20
- npm ≥ 10
- A Solana wallet keypair file
- An RPC endpoint URL (Helius, Triton, or self-hosted)

### Install

```bash
# Backend
npm install

# Frontend
cd frontend && npm install && cd ..

# Environment
cp .env.example .env
# Edit .env with your wallet path, RPC URL, and strategy parameters

# Initialize database
npm run db:init

# Build TypeScript
npm run build
```

### Develop

```bash
# All backend services in one terminal (auto-reload)
npm run dev:full

# Or launch the API server only
npm run dev:api

# Frontend
cd frontend && npm run dev
```

The dashboard is at `http://localhost:5173`. The backend API is at `http://localhost:3000`.

### Production

```bash
npm run build
npm run start:prod      # boots all services under PM2
npm run logs            # pm2 logs -f
npm run stop            # stop all
```

## Configuration

All runtime configuration is loaded through Zod-validated schemas. The primary surface is `.env`:

```
# Solana
RPC_ENDPOINT=https://...
WALLET_KEYPAIR_PATH=/path/to/keypair.json
JITO_ENDPOINT=https://mainnet.block-engine.jito.wtf

# Strategy
EMA_FAST=12
EMA_SLOW=26
RSI_PERIOD=14
POSITION_SIZE_MAX_SOL=1.0
VOLATILITY_LOOKBACK_MIN=60

# API
API_PORT=3000
API_HOST=0.0.0.0

# Database
DB_PATH=./data/nerdsignals.db
```

See `src/lib/config-loader.ts` for the full schema.

## Diagnostics

The system records every error, audit event, and execution detail to SQLite. A CLI surfaces that data without poking at the database directly:

```bash
npm run diagnostics                       # interactive
npm run diagnostics errors                # recent errors
npm run diagnostics errors -- --severity=CRITICAL
npm run diagnostics health                # service health check
npm run diagnostics audit                 # audit log
```

## Testing

```bash
npm run test              # full vitest run
npm run test:watch        # watch mode
npm run test:coverage     # with v8 coverage
npm run test:unit
npm run test:integration
npm run test:e2e
```

## License

MIT. See `LICENSE`.
