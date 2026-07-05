# Time-Series AutoML Studio — Fully Local (Client-Side) Execution Plan

Goal: the dataset never leaves the user's machine, and all EDA + training +
forecasting runs **in the browser**, using the user's own CPU/GPU. No backend
compute, no data upload.

---

## 1. Core Architecture Shift

| | Server-based plan (before) | Local-execution plan (this doc) |
|---|---|---|
| Where data lives | Redis/disk on your server | Browser memory + IndexedDB/OPFS on user's device |
| Where training runs | FastAPI + Celery workers | Web Worker(s) in the browser |
| Python libs (statsmodels, sklearn) | Native Python on server | **Pyodide** (Python compiled to WebAssembly) running in-browser |
| Deep learning | PyTorch/TensorFlow server-side | **TensorFlow.js** (WebGL/WebGPU backend) |
| Backend role | Does everything | Optional — only serves static files (can even be a static site, no backend at all) |

**Key idea:** instead of rewriting every Python model into JavaScript, run actual Python (`pandas`, `numpy`, `statsmodels`, `scikit-learn`) inside the browser via **Pyodide**. This preserves your original model choices (ARIMA/SARIMA/ETS, XGBoost-style boosting via sklearn) with almost no algorithm rewrite, while still executing 100% on the user's machine.

```
┌──────────────────────────────────────────────────────────────┐
│                     Browser (user's machine)                 │
│                                                              │
│  Main thread (UI)                                            │
│    - Next.js app, wizard steps, charts (Recharts/Plotly)     │
│    - postMessage() to workers, receives progress/results     │
│                                                              │
│  Web Worker #1: Pyodide runtime                              │
│    - pandas/numpy for EDA & preprocessing                    │
│    - statsmodels (ARIMA/SARIMA/ETS), scikit-learn (boosting) │
│                                                              │
│  Web Worker #2: TensorFlow.js runtime                        │
│    - LSTM/GRU training, WebGL/WebGPU accelerated             │
│                                                              │
│  Storage: IndexedDB / OPFS                                   │
│    - raw dataset, cleaned dataset, trained model artifacts   │
│    - persists across page reloads, never sent over network   │
└──────────────────────────────────────────────────────────────┘
```

No server round-trip is needed for any of steps 1–6. A backend, if you keep one at all, only serves the static frontend bundle.

---

## 2. Step-by-Step, Fully Local

### Step 1 — Enter the Dataset
- File input reads the CSV/XLSX/JSON **locally** via the File API (`FileReader` / `File.text()`), never uploaded anywhere.
- Parse with **danfo.js** (a pandas-like JS library) for a quick preview, or hand the raw bytes straight to the Pyodide worker and parse with real `pandas.read_csv` for full fidelity (recommended — keeps behavior identical to your original plan).
- Auto-detect datetime column and frequency inside the Pyodide worker (same logic as before: try `pd.to_datetime` per column, `pd.infer_freq`).
- Persist the parsed dataframe into IndexedDB/OPFS immediately (as Arrow/parquet bytes or pickled bytes) so a page refresh doesn't lose the session.

### Step 2 — EDA Config + Split
- All preprocessing options (missing-value strategy, outlier strategy, resampling, chronological split ratio) are sent as a message to the Pyodide worker, which runs the actual pandas/statsmodels code:
  - Missing values: `.ffill()`, `.bfill()`, `.interpolate()`, `.fillna(mean/median)`
  - Outliers: IQR/Z-score clip or removal via numpy
  - Decomposition: `statsmodels.tsa.seasonal_decompose` / STL — works fine in Pyodide
  - ADF/KPSS stationarity tests — also available via statsmodels in Pyodide
- Worker returns JSON-serializable chart data (arrays of numbers) via `postMessage`; main thread renders with Recharts/Plotly — same as the server plan, just the compute source changed.
- Chronological split is just array slicing — trivial and fast even for large series.

### Step 3 — Choose Model
Because everything runs locally, be realistic about what's fast enough on an average laptop:

| Model | Local engine | Notes |
|---|---|---|
| Naive / Seasonal Naive | Pyodide (numpy) | Instant |
| ARIMA / SARIMA | Pyodide (`statsmodels`) | Fine up to a few thousand points |
| Exponential Smoothing (ETS) | Pyodide (`statsmodels`) | Fast |
| Gradient boosting (sklearn `GradientBoostingRegressor` / `HistGradientBoostingRegressor`) | Pyodide (`scikit-learn`) | Use as XGBoost substitute — real XGBoost's WASM build is less mature; sklearn's boosting is pure-Python/Cython-compiled and ships in Pyodide's package index |
| LSTM / GRU | TensorFlow.js | Use WebGPU backend if available, fallback to WebGL; keep hidden units/epochs modest by default |
| Prophet | **Not recommended locally** | Prophet depends on compiled Stan (cmdstanpy), which does not run in Pyodide/WASM. Omit it from the local-only mode, or offer it only if you keep an optional server fallback. |

- Surface this in the UI: models are tagged "Runs locally" — no need for a toggle since *everything* is local now, but you may still want a "Prophet requires internet/server" disabled state with a tooltip if you want to keep it available as an opt-in exception.

### Step 4 — Choose Hyperparameters
- Same forms as before, but validate ranges more conservatively since compute is user-device-bound:
  - Cap ARIMA search space for auto-tuning (`pmdarima`'s `auto_arima` does run in Pyodide, but grid search is slower on WASM than native — reduce `max_p`, `max_q` search ranges by default).
  - Cap LSTM epochs/units with a visible "this may take longer on lower-end devices" note, and expose a live epoch counter so it doesn't feel frozen.
- Detect device capability up front (e.g., check `navigator.hardwareConcurrency`, check WebGPU/WebGL availability) and adjust default hyperparameters accordingly — smaller LSTM by default on a device with few cores.

### Step 5 — Train Model
- Dispatch to the appropriate worker (Pyodide for classical/ML, TensorFlow.js worker for DL). Both run **off the main thread** so the UI stays responsive.
- Stream progress back via `postMessage`: for statsmodels fits this is just start/done; for sklearn boosting you can report per-tree progress; for TensorFlow.js use the `onEpochEnd` callback to report per-epoch loss live.
- Multiple models can train **in parallel** using multiple Web Workers (browsers typically allow several), so the "train several models and compare" UX still works — just bounded by the user's core count instead of your server's.
- On completion, serialize the trained model:
  - statsmodels/sklearn models → pickle bytes via Pyodide's `pickle` module, stored in IndexedDB.
  - TensorFlow.js models → `model.save('indexeddb://model-name')`, TF.js's built-in local storage adapter.

### Step 6 — Metrics, Selection & Forecast
- Compute MAE/RMSE/MAPE/sMAPE inside whichever worker trained the model, return just the numbers + predicted-vs-actual arrays to the main thread for the comparison table and overlay chart.
- User picks a model → enters forecast horizon → the same worker that holds the trained model runs `.forecast()`/`.predict()`.
- Confidence intervals: statsmodels' ARIMA/SARIMA/ETS give these natively even inside Pyodide; for TensorFlow.js models, use MC Dropout or bootstrapped residuals computed locally.
- Final chart + a "Download forecast CSV" button that just writes a `Blob` locally (`URL.createObjectURL`) — no server involved.

---

## 3. Local Persistence Strategy

| Data | Storage | Why |
|---|---|---|
| Raw uploaded file | OPFS (Origin Private File System) or IndexedDB as Blob | Survives reload, large-file friendly |
| Cleaned dataframe | IndexedDB (as Arrow/parquet bytes) | Avoid re-running EDA prep on every reload |
| Trained model artifacts | IndexedDB (`tf.js` has a native `indexeddb://` adapter; pickle bytes for Pyodide models) | Re-use trained models without retraining |
| Wizard step state | `localStorage` or in-memory Zustand store with periodic snapshot | Resume the wizard where the user left off |

Add a clear **"Clear local data"** button — since nothing goes to a server, the user needs an explicit way to reset storage.

---

## 4. Tech Stack Summary

- **Frontend shell:** Next.js (can even be `next export`'d to a fully static site since there's no required backend).
- **Python-in-browser:** [Pyodide](https://pyodide.org) — loads `pandas`, `numpy`, `scikit-learn`, `statsmodels` via `micropip`/Pyodide's package index, run inside a Web Worker.
- **Deep learning:** `@tensorflow/tfjs` with WebGPU backend (`@tensorflow/tfjs-backend-webgpu`) and WebGL fallback.
- **Charts:** Recharts or Plotly.js, fed plain JSON from the workers.
- **Local storage:** IndexedDB (via `idb` helper library) + OPFS for large files.
- **Worker orchestration:** `comlink` (simplifies Worker `postMessage` into normal async function calls — highly recommended, removes a lot of boilerplate).

---

## 5. Tradeoffs to Set Expectations On

- **First-load cost:** Pyodide's runtime + packages are a multi-MB download (roughly 10–30MB depending on packages included) and take a few seconds to initialize. Show a clear loading state ("Setting up the local Python engine...") on first use; cache it via the browser's HTTP cache / service worker so repeat visits are instant.
- **Performance ceiling:** WASM Python is slower than native Python — fine for datasets up to roughly tens of thousands of rows and moderate model complexity; large datasets or heavy grid search will feel slow on low-end devices. Consider a soft dataset-size warning ("Datasets over X rows may run slowly on this device").
- **No Prophet** (compiled Stan dependency doesn't run in WASM) — either drop it from the model list in local mode, or clearly label it as needing a server fallback if you ever add one back.
- **Mobile devices:** WebGPU support and raw compute are much weaker; default to smaller models/epoch counts, or disable DL training on mobile with a message.
- **Multi-tab/session:** if the user opens the app in two tabs, IndexedDB is shared, so guard against two tabs writing to the same session simultaneously (e.g., lock via `BroadcastChannel`).

---

## 6. Suggested Build Order

1. Static Next.js shell + file upload + Pyodide worker bootstrap (verify `pandas` loads and can parse a CSV entirely client-side).
2. EDA step: preprocessing options → Pyodide → chart JSON → Recharts rendering.
3. One classical model end-to-end (ARIMA via statsmodels-in-Pyodide) with metrics + forecast, fully local.
4. Add sklearn boosting model as the "ML" option.
5. Add TensorFlow.js LSTM path in its own worker, with epoch-level progress.
6. Add IndexedDB/OPFS persistence + "resume session" + "clear local data".
7. Add device-capability detection to tune default hyperparameters.
8. Polish: parallel multi-model training, comparison table, confidence intervals, CSV export.
